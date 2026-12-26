#!/usr/bin/env tsx
/**
 * Migra objetos do bucket `whatsapp-media` do Supabase Storage para um bucket
 * S3-compatível (Cloudflare R2), preservando exatamente as mesmas chaves
 * (`{org}/{conversa}/...`, `{org}/avatars/...`, `{org}/templates/...`).
 *
 * Idempotente: antes de baixar/subir cada objeto, consulta `HeadObject` no R2
 * e pula quando o objeto já existe com o mesmo `ContentLength`.
 *
 * Uso:
 *   npx tsx scripts/migrate-whatsapp-media-to-r2.ts [--dry-run] [--prefix <orgId>/] [--concurrency 6]
 *
 * Variáveis obrigatórias:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   S3_ENDPOINT
 *   S3_ACCESS_KEY_ID
 *   S3_SECRET_ACCESS_KEY
 *
 * Opcionais:
 *   S3_REGION (padrão: auto)
 *   S3_WHATSAPP_MEDIA_BUCKET (padrão: whatsapp-media)
 *   S3_FORCE_PATH_STYLE (padrão: true)
 */

import {
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SOURCE_BUCKET = "whatsapp-media";

interface SourceObject {
  key: string;
  size: number | null;
  contentType: string;
}

function parseArgs(argv: string[]) {
  let dryRun = false;
  let prefix = "";
  let concurrency = 6;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--prefix" && argv[i + 1]) prefix = argv[++i]!.replace(/^\/+/, "");
    else if (arg === "--concurrency" && argv[i + 1]) {
      const n = Number.parseInt(argv[++i]!, 10);
      if (Number.isFinite(n) && n >= 1 && n <= 32) concurrency = n;
    }
  }
  return { dryRun, prefix, concurrency };
}

function requireEnv(name: string): string {
  const val = (process.env[name] || "").trim();
  if (!val) {
    throw new Error(`Variável obrigatória ausente: ${name}`);
  }
  return val;
}

async function listSupabaseObjectsRecursive(
  supabase: SupabaseClient,
  folder: string,
  out: SourceObject[],
): Promise<void> {
  const PAGE = 1000;
  let offset = 0;
  for (;;) {
    const { data, error } = await supabase.storage.from(SOURCE_BUCKET).list(folder, {
      limit: PAGE,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) {
      throw new Error(`Falha ao listar Supabase Storage em '${folder}': ${error.message}`);
    }
    const items = data ?? [];
    for (const item of items) {
      if (!item.name) continue;
      const fullPath = folder ? `${folder}/${item.name}` : item.name;
      // No Supabase Storage, pastas virtuais vêm com id === null e metadata === null.
      if (item.id === null) {
        await listSupabaseObjectsRecursive(supabase, fullPath, out);
      } else {
        const meta = (item.metadata ?? {}) as { size?: number; mimetype?: string };
        out.push({
          key: fullPath,
          size: typeof meta.size === "number" ? meta.size : null,
          contentType: typeof meta.mimetype === "string" && meta.mimetype ? meta.mimetype : "application/octet-stream",
        });
      }
    }
    if (items.length < PAGE) break;
    offset += PAGE;
  }
}

async function headR2Size(s3: S3Client, bucket: string, key: string): Promise<number | null> {
  try {
    const res = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return typeof res.ContentLength === "number" ? res.ContentLength : 0;
  } catch (err) {
    const code = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    const name = err instanceof Error ? err.name : "";
    if (code === 404 || name === "NotFound" || name === "NoSuchKey") return null;
    throw err;
  }
}

async function verifyR2Summary(
  s3: S3Client,
  bucket: string,
  prefix: string,
): Promise<{ count: number; totalBytes: number }> {
  let count = 0;
  let totalBytes = 0;
  let continuationToken: string | undefined;
  for (;;) {
    const res = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix || undefined,
        ContinuationToken: continuationToken,
        MaxKeys: 1000,
      }),
    );
    for (const item of res.Contents ?? []) {
      count++;
      totalBytes += item.Size ?? 0;
    }
    if (!res.IsTruncated || !res.NextContinuationToken) break;
    continuationToken = res.NextContinuationToken;
  }
  return { count, totalBytes };
}

async function main() {
  const { dryRun, prefix, concurrency } = parseArgs(process.argv.slice(2));

  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const endpoint = requireEnv("S3_ENDPOINT").replace(/\/+$/, "");
  const accessKeyId = requireEnv("S3_ACCESS_KEY_ID");
  const secretAccessKey = requireEnv("S3_SECRET_ACCESS_KEY");
  const region = (process.env.S3_REGION || "").trim() || "auto";
  const destBucket = (process.env.S3_WHATSAPP_MEDIA_BUCKET || "").trim() || SOURCE_BUCKET;
  const forcePathStyleRaw = (process.env.S3_FORCE_PATH_STYLE || "").trim().toLowerCase();
  const forcePathStyle = forcePathStyleRaw === "" ? true : forcePathStyleRaw !== "false" && forcePathStyleRaw !== "0";

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const s3 = new S3Client({
    region,
    endpoint,
    forcePathStyle,
    credentials: { accessKeyId, secretAccessKey },
  });

  console.info(`[migrate-r2] Listando objetos em Supabase/${SOURCE_BUCKET} (prefix='${prefix}', dryRun=${dryRun})...`);
  const cleanFolder = prefix.replace(/\/+$/, "");
  const objects: SourceObject[] = [];
  await listSupabaseObjectsRecursive(supabase, cleanFolder, objects);

  const sourceTotalBytes = objects.reduce((acc, o) => acc + (o.size ?? 0), 0);
  console.info(`[migrate-r2] Encontrados ${objects.length} objetos (${(sourceTotalBytes / 1024 / 1024).toFixed(2)} MB).`);

  let copied = 0;
  let skipped = 0;
  let failed = 0;
  let copiedBytes = 0;
  let idx = 0;

  async function worker() {
    for (;;) {
      const current = idx++;
      if (current >= objects.length) return;
      const obj = objects[current]!;
      try {
        const existingSize = await headR2Size(s3, destBucket, obj.key);
        if (existingSize !== null && (obj.size === null || existingSize === obj.size)) {
          skipped++;
          continue;
        }
        if (dryRun) {
          copied++;
          copiedBytes += obj.size ?? 0;
          continue;
        }
        const { data: blob, error: dlErr } = await supabase.storage.from(SOURCE_BUCKET).download(obj.key);
        if (dlErr || !blob) {
          throw new Error(`download falhou: ${dlErr?.message ?? "no_data"}`);
        }
        const bytes = Buffer.from(await blob.arrayBuffer());
        await s3.send(
          new PutObjectCommand({
            Bucket: destBucket,
            Key: obj.key,
            Body: bytes,
            ContentType: blob.type || obj.contentType,
          }),
        );
        copied++;
        copiedBytes += bytes.byteLength;
        if ((copied + skipped) % 100 === 0) {
          console.info(`[migrate-r2] Progresso: ${copied + skipped}/${objects.length} (copiados=${copied}, pulados=${skipped}, falhas=${failed})`);
        }
      } catch (err) {
        failed++;
        console.error(`[migrate-r2] ERRO em ${obj.key}:`, err instanceof Error ? err.message : String(err));
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  console.info("\n=== RESUMO DA MIGRAÇÃO ===");
  console.info(`Origem (Supabase/${SOURCE_BUCKET}): ${objects.length} objetos, ${sourceTotalBytes} bytes`);
  console.info(`Copiados: ${copied} (${copiedBytes} bytes) | Pulados (já iguais): ${skipped} | Falhas: ${failed}`);

  if (!dryRun) {
    const dest = await verifyR2Summary(s3, destBucket, prefix);
    console.info(`Destino (R2/${destBucket}): ${dest.count} objetos, ${dest.totalBytes} bytes`);
    if (dest.count < objects.length || failed > 0) {
      console.error("[migrate-r2] VERIFICAÇÃO FALHOU: contagem no destino menor que a origem ou houve falhas.");
      process.exitCode = 1;
    } else {
      console.info("[migrate-r2] Verificação concluída com sucesso.");
    }
  }
}

main().catch((err) => {
  console.error("[migrate-r2] Falha fatal:", err);
  process.exit(1);
});
