/**
 * Abstração de storage para o bucket `whatsapp-media`.
 *
 * Controlada por `STORAGE_BACKEND`:
 *   - `supabase` (padrão): delega integralmente ao Supabase Storage, preservando
 *     100% do comportamento original (zero regressão em instalações existentes).
 *   - `s3`: armazena e serve `whatsapp-media` em qualquer bucket S3-compatível
 *     (ex.: Cloudflare R2), preservando exatamente as mesmas chaves
 *     (`{org}/{conversa}/...`, `{org}/avatars/...`, `{org}/templates/...`)
 *     e as mesmas colunas do banco (`messages.media_storage_path`,
 *     `contacts.avatar_storage_path`, `message_templates.midias`).
 *
 * Os demais buckets (`internal-media`, `catalog-photos`, `brand-logos`,
 * `org-sounds`, `ai-policy`, `skill-assets`, `lgpd-exports`, `propostas`)
 * continuam no Supabase Storage sem alteração.
 */

import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const WHATSAPP_MEDIA_BUCKET = "whatsapp-media";

/** Limite máximo do AWS Signature V4 para URLs pré-assinadas (7 dias). */
export const MAX_S3_PRESIGN_SECONDS = 7 * 24 * 60 * 60;

export type StorageBackend = "supabase" | "s3";

export interface StorageError {
  message: string;
  statusCode?: string;
}

export interface WhatsappMediaUploadOptions {
  contentType: string;
  upsert?: boolean;
}

export interface WhatsappMediaListOptions {
  continuationToken?: string;
  maxKeys?: number;
}

export interface WhatsappMediaListResult {
  keys: string[];
  nextContinuationToken?: string;
  error: StorageError | null;
}

export interface WhatsappMediaStorage {
  readonly backend: StorageBackend;
  upload(
    path: string,
    body: Buffer | Uint8Array,
    opts: WhatsappMediaUploadOptions,
  ): Promise<{ error: StorageError | null }>;
  download(path: string): Promise<{ data: Blob | null; error: StorageError | null }>;
  createSignedUrl(
    path: string,
    expiresInSeconds: number,
  ): Promise<{ data: { signedUrl: string } | null; error: StorageError | null }>;
  remove(paths: readonly string[]): Promise<{ error: StorageError | null }>;
  listByPrefix(prefix: string, opts?: WhatsappMediaListOptions): Promise<WhatsappMediaListResult>;
}

export interface S3WhatsappMediaConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  forcePathStyle: boolean;
}

/**
 * Normaliza `STORAGE_BACKEND`. Qualquer valor vazio ou desconhecido cai para
 * `supabase` (fail-safe: nunca derruba o boot nem muda comportamento sem
 * configuração explícita).
 */
export function getStorageBackend(rawValue: string | undefined = process.env.STORAGE_BACKEND): StorageBackend {
  const normalized = (rawValue ?? "").trim().toLowerCase();
  if (normalized === "s3") return "s3";
  if (normalized && normalized !== "supabase") {
    logger.warn("[storage] STORAGE_BACKEND desconhecido; usando supabase", { valor: normalized });
  }
  return "supabase";
}

export function isS3WhatsappMediaEnabled(rawValue?: string): boolean {
  return getStorageBackend(rawValue) === "s3";
}

export function getS3WhatsappMediaConfig(
  source: Record<string, string | undefined> = process.env,
): S3WhatsappMediaConfig {
  const endpoint = (source.S3_ENDPOINT || "").trim().replace(/\/+$/, "");
  const region = (source.S3_REGION || "").trim() || "auto";
  const accessKeyId = (source.S3_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (source.S3_SECRET_ACCESS_KEY || "").trim();
  const bucket = (source.S3_WHATSAPP_MEDIA_BUCKET || "").trim() || WHATSAPP_MEDIA_BUCKET;
  const forcePathStyleRaw = (source.S3_FORCE_PATH_STYLE || "").trim().toLowerCase();
  const forcePathStyle = forcePathStyleRaw === "" ? true : forcePathStyleRaw !== "false" && forcePathStyleRaw !== "0";

  const missing: string[] = [];
  if (!endpoint) missing.push("S3_ENDPOINT");
  if (!accessKeyId) missing.push("S3_ACCESS_KEY_ID");
  if (!secretAccessKey) missing.push("S3_SECRET_ACCESS_KEY");
  if (missing.length > 0) {
    throw new Error(`STORAGE_BACKEND=s3 requer as variáveis: ${missing.join(", ")}`);
  }

  return {
    endpoint,
    region,
    accessKeyId,
    secretAccessKey,
    bucket,
    forcePathStyle,
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function errorStatusCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const meta = (err as { $metadata?: { httpStatusCode?: number } }).$metadata;
  if (typeof meta?.httpStatusCode === "number") return String(meta.httpStatusCode);
  const code = (err as { statusCode?: string | number }).statusCode;
  if (code !== undefined) return String(code);
  return undefined;
}

export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

export type S3Presigner = (
  client: S3Client,
  command: GetObjectCommand,
  options: { expiresIn: number },
) => Promise<string>;

export function createS3WhatsappMediaStorage(
  config: S3WhatsappMediaConfig,
  deps?: { client?: S3ClientLike; presign?: S3Presigner },
): WhatsappMediaStorage {
  const s3Config: S3ClientConfig = {
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  };
  const client: S3ClientLike = deps?.client ?? new S3Client(s3Config);
  const presign: S3Presigner = deps?.presign ?? getSignedUrl;

  return {
    backend: "s3",

    async upload(path, body, opts) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: config.bucket,
            Key: path,
            Body: body,
            ContentType: opts.contentType,
            ...(opts.upsert === false ? { IfNoneMatch: "*" } : {}),
          }),
        );
        return { error: null };
      } catch (err) {
        const statusCode = errorStatusCode(err);
        const name = err instanceof Error ? err.name : "";
        // R2/S3 devolve 412 PreconditionFailed quando If-None-Match: * encontra objeto existente.
        if (statusCode === "412" || name === "PreconditionFailed") {
          return { error: { message: "The resource already exists", statusCode: "409" } };
        }
        return { error: { message: errorMessage(err), statusCode } };
      }
    },

    async download(path) {
      try {
        const res = (await client.send(
          new GetObjectCommand({
            Bucket: config.bucket,
            Key: path,
          }),
        )) as {
          Body?: { transformToByteArray?: () => Promise<Uint8Array> };
          ContentType?: string;
        };
        if (!res.Body?.transformToByteArray) {
          return { data: null, error: { message: "empty_s3_body" } };
        }
        const bytes = await res.Body.transformToByteArray();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], {
          type: res.ContentType || "application/octet-stream",
        });
        return { data: blob, error: null };
      } catch (err) {
        return {
          data: null,
          error: { message: errorMessage(err), statusCode: errorStatusCode(err) },
        };
      }
    },

    async createSignedUrl(path, expiresInSeconds) {
      try {
        const clamped = Math.min(Math.max(1, Math.floor(expiresInSeconds)), MAX_S3_PRESIGN_SECONDS);
        if (expiresInSeconds > MAX_S3_PRESIGN_SECONDS) {
          logger.warn("[storage] TTL da URL assinada S3 limitado ao teto SigV4 de 7 dias", {
            solicitado_s: expiresInSeconds,
            aplicado_s: clamped,
          });
        }
        const signedUrl = await presign(
          client as S3Client,
          new GetObjectCommand({
            Bucket: config.bucket,
            Key: path,
          }),
          { expiresIn: clamped },
        );
        return { data: { signedUrl }, error: null };
      } catch (err) {
        return {
          data: null,
          error: { message: errorMessage(err), statusCode: errorStatusCode(err) },
        };
      }
    },

    async remove(paths) {
      if (paths.length === 0) return { error: null };
      try {
        if (paths.length === 1) {
          await client.send(
            new DeleteObjectCommand({
              Bucket: config.bucket,
              Key: paths[0]!,
            }),
          );
          return { error: null };
        }
        // S3 DeleteObjects aceita no máximo 1000 chaves por chamada.
        const BATCH = 1000;
        for (let i = 0; i < paths.length; i += BATCH) {
          const chunk = paths.slice(i, i + BATCH);
          const res = (await client.send(
            new DeleteObjectsCommand({
              Bucket: config.bucket,
              Delete: {
                Objects: chunk.map((Key) => ({ Key })),
                Quiet: true,
              },
            }),
          )) as { Errors?: Array<{ Key?: string; Message?: string; Code?: string }> };
          const realErrors = (res.Errors ?? []).filter(
            (e) => e.Code !== "NoSuchKey" && !/nots+found|no such/i.test(e.Message ?? ""),
          );
          if (realErrors.length > 0) {
            return {
              error: {
                message: realErrors.map((e) => `${e.Key ?? ""}: ${e.Message ?? e.Code ?? "delete_failed"}`).join("; "),
              },
            };
          }
        }
        return { error: null };
      } catch (err) {
        return { error: { message: errorMessage(err), statusCode: errorStatusCode(err) } };
      }
    },

    async listByPrefix(prefix, opts = {}) {
      try {
        const res = (await client.send(
          new ListObjectsV2Command({
            Bucket: config.bucket,
            Prefix: prefix,
            ContinuationToken: opts.continuationToken,
            MaxKeys: opts.maxKeys ?? 1000,
          }),
        )) as {
          Contents?: Array<{ Key?: string }>;
          NextContinuationToken?: string;
          IsTruncated?: boolean;
        };
        const keys = (res.Contents ?? [])
          .map((item) => item.Key)
          .filter((k): k is string => typeof k === "string" && k.length > 0);
        return {
          keys,
          nextContinuationToken: res.IsTruncated ? res.NextContinuationToken : undefined,
          error: null,
        };
      } catch (err) {
        return {
          keys: [],
          error: { message: errorMessage(err), statusCode: errorStatusCode(err) },
        };
      }
    },
  };
}

export function createSupabaseWhatsappMediaStorage(admin: SupabaseClient): WhatsappMediaStorage {
  const bucket = admin.storage.from(WHATSAPP_MEDIA_BUCKET);

  return {
    backend: "supabase",

    async upload(path, body, opts) {
      const { error } = await bucket.upload(path, body, {
        contentType: opts.contentType,
        upsert: opts.upsert ?? false,
      });
      if (!error) return { error: null };
      const statusCode = (error as { statusCode?: string | number }).statusCode;
      return {
        error: {
          message: error.message,
          ...(statusCode !== undefined ? { statusCode: String(statusCode) } : {}),
        },
      };
    },

    async download(path) {
      const { data, error } = await bucket.download(path);
      if (error || !data) {
        return { data: null, error: { message: error?.message ?? "no_data" } };
      }
      return { data, error: null };
    },

    async createSignedUrl(path, expiresInSeconds) {
      const { data, error } = await bucket.createSignedUrl(path, expiresInSeconds);
      if (error || !data?.signedUrl) {
        return { data: null, error: { message: error?.message ?? "no_url" } };
      }
      return { data: { signedUrl: data.signedUrl }, error: null };
    },

    async remove(paths) {
      if (paths.length === 0) return { error: null };
      const { error } = await bucket.remove([...paths]);
      if (!error) return { error: null };
      return { error: { message: error.message } };
    },

    async listByPrefix(prefix, opts = {}) {
      const { data, error } = await bucket.list(prefix, { limit: opts.maxKeys ?? 1000 });
      if (error) return { keys: [], error: { message: error.message } };
      const cleanPrefix = prefix.replace(/\/+$/, "");
      const keys = (data ?? [])
        .filter((item) => item.name)
        .map((item) => (cleanPrefix ? `${cleanPrefix}/${item.name}` : item.name));
      return { keys, error: null };
    },
  };
}

let cachedS3Storage: { key: string; storage: WhatsappMediaStorage } | null = null;

/**
 * Resolve o backend configurado para o bucket `whatsapp-media`.
 *
 * Em modo `supabase` (padrão), reaproveita o `admin` passado (importante
 * para testes unitários que injetam mock do SupabaseClient) ou cria um via
 * `createAdminClient()`.
 *
 * Em modo `s3`, mantém o `S3Client` em cache por configuração efetiva para
 * reaproveitar o pool HTTP entre requisições.
 */
export function getWhatsappMediaStorage(admin?: SupabaseClient): WhatsappMediaStorage {
  if (getStorageBackend() === "s3") {
    const config = getS3WhatsappMediaConfig();
    const cacheKey = `${config.endpoint}|${config.region}|${config.bucket}|${config.accessKeyId}|${config.forcePathStyle}`;
    if (cachedS3Storage?.key === cacheKey) {
      return cachedS3Storage.storage;
    }
    const storage = createS3WhatsappMediaStorage(config);
    cachedS3Storage = { key: cacheKey, storage };
    return storage;
  }

  return createSupabaseWhatsappMediaStorage(admin ?? createAdminClient());
}
