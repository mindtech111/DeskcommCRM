import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import {
  createS3WhatsappMediaStorage,
  createSupabaseWhatsappMediaStorage,
  getS3WhatsappMediaConfig,
  getStorageBackend,
  MAX_S3_PRESIGN_SECONDS,
  type S3ClientLike,
  type S3WhatsappMediaConfig,
} from "@/lib/storage/whatsapp-media";

const TEST_CONFIG: S3WhatsappMediaConfig = {
  endpoint: "https://acct123.r2.cloudflarestorage.com",
  region: "auto",
  accessKeyId: "test-key",
  secretAccessKey: "test-secret",
  bucket: "whatsapp-media",
  forcePathStyle: true,
};

describe("getStorageBackend", () => {
  it("usa supabase por padrão quando ausente ou vazio", () => {
    expect(getStorageBackend(undefined)).toBe("supabase");
    expect(getStorageBackend("")).toBe("supabase");
    expect(getStorageBackend("   ")).toBe("supabase");
    expect(getStorageBackend("supabase")).toBe("supabase");
  });

  it("retorna s3 quando configurado", () => {
    expect(getStorageBackend("s3")).toBe("s3");
    expect(getStorageBackend("  S3  ")).toBe("s3");
  });

  it("cai para supabase em valor desconhecido (fail-safe)", () => {
    expect(getStorageBackend("gcs")).toBe("supabase");
  });
});

describe("getS3WhatsappMediaConfig", () => {
  it("lê configuração válida com defaults para region, bucket e forcePathStyle", () => {
    const cfg = getS3WhatsappMediaConfig({
      S3_ENDPOINT: "https://acct123.r2.cloudflarestorage.com/",
      S3_ACCESS_KEY_ID: "ak",
      S3_SECRET_ACCESS_KEY: "sk",
      S3_REGION: "",
      S3_WHATSAPP_MEDIA_BUCKET: "",
      S3_FORCE_PATH_STYLE: "",
    });
    expect(cfg).toEqual({
      endpoint: "https://acct123.r2.cloudflarestorage.com",
      region: "auto",
      accessKeyId: "ak",
      secretAccessKey: "sk",
      bucket: "whatsapp-media",
      forcePathStyle: true,
    });
  });

  it("permite sobrescrever bucket, region e forcePathStyle=false", () => {
    const cfg = getS3WhatsappMediaConfig({
      S3_ENDPOINT: "https://acct123.r2.cloudflarestorage.com",
      S3_REGION: "us-east-1",
      S3_ACCESS_KEY_ID: "ak",
      S3_SECRET_ACCESS_KEY: "sk",
      S3_WHATSAPP_MEDIA_BUCKET: "nortia-media",
      S3_FORCE_PATH_STYLE: "false",
    });
    expect(cfg.region).toBe("us-east-1");
    expect(cfg.bucket).toBe("nortia-media");
    expect(cfg.forcePathStyle).toBe(false);
  });

  it("lança erro claro quando faltam variáveis obrigatórias", () => {
    expect(() => getS3WhatsappMediaConfig({})).toThrow(
      "STORAGE_BACKEND=s3 requer as variáveis: S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY",
    );
  });
});

describe("createS3WhatsappMediaStorage", () => {
  it("faz upload com PutObjectCommand e aplica IfNoneMatch='*' quando upsert=false", async () => {
    const sent: unknown[] = [];
    const client: S3ClientLike = {
      send: vi.fn(async (cmd) => {
        sent.push(cmd);
        return {};
      }),
    };
    const storage = createS3WhatsappMediaStorage(TEST_CONFIG, { client });
    const body = Buffer.from("hello");

    const res1 = await storage.upload("org/conv/msg.jpg", body, {
      contentType: "image/jpeg",
      upsert: false,
    });
    expect(res1.error).toBeNull();
    expect(sent[0]).toBeInstanceOf(PutObjectCommand);
    expect((sent[0] as PutObjectCommand).input).toMatchObject({
      Bucket: "whatsapp-media",
      Key: "org/conv/msg.jpg",
      ContentType: "image/jpeg",
      IfNoneMatch: "*",
    });

    const res2 = await storage.upload("org/avatars/c1.jpg", body, {
      contentType: "image/jpeg",
      upsert: true,
    });
    expect(res2.error).toBeNull();
    expect((sent[1] as PutObjectCommand).input.IfNoneMatch).toBeUndefined();
  });

  it("mapeia 412 PreconditionFailed para statusCode 409 already exists", async () => {
    const err = Object.assign(new Error("PreconditionFailed"), {
      name: "PreconditionFailed",
      $metadata: { httpStatusCode: 412 },
    });
    const client: S3ClientLike = { send: vi.fn(async () => Promise.reject(err)) };
    const storage = createS3WhatsappMediaStorage(TEST_CONFIG, { client });

    const res = await storage.upload("org/conv/dup.jpg", Buffer.from("x"), {
      contentType: "image/jpeg",
      upsert: false,
    });
    expect(res.error).toEqual({ message: "The resource already exists", statusCode: "409" });
  });

  it("faz download devolvendo Blob com bytes e contentType", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const client: S3ClientLike = {
      send: vi.fn(async (cmd) => {
        expect(cmd).toBeInstanceOf(GetObjectCommand);
        return {
          ContentType: "application/pdf",
          Body: { transformToByteArray: async () => bytes },
        };
      }),
    };
    const storage = createS3WhatsappMediaStorage(TEST_CONFIG, { client });

    const res = await storage.download("org/conv/doc.pdf");
    expect(res.error).toBeNull();
    expect(res.data).toBeInstanceOf(Blob);
    expect(res.data?.type).toBe("application/pdf");
    expect(new Uint8Array(await res.data!.arrayBuffer())).toEqual(bytes);
  });

  it("gera signed URL e limita TTL ao teto SigV4 de 7 dias", async () => {
    const presign = vi.fn(async (_client, cmd: GetObjectCommand, opts: { expiresIn: number }) => {
      return `https://acct123.r2.cloudflarestorage.com/${cmd.input.Bucket}/${cmd.input.Key}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=${opts.expiresIn}&X-Amz-Signature=abc`;
    });
    const client: S3ClientLike = { send: vi.fn() };
    const storage = createS3WhatsappMediaStorage(TEST_CONFIG, { client, presign });

    const normal = await storage.createSignedUrl("org/conv/a.png", 3600);
    expect(normal.error).toBeNull();
    expect(normal.data?.signedUrl).toContain("X-Amz-Expires=3600");

    const hugeTtl = 5 * 365 * 24 * 60 * 60;
    const clamped = await storage.createSignedUrl("org/templates/h.png", hugeTtl);
    expect(clamped.error).toBeNull();
    expect(clamped.data?.signedUrl).toContain(`X-Amz-Expires=${MAX_S3_PRESIGN_SECONDS}`);
  });

  it("remove 1 arquivo via DeleteObjectCommand e vários via DeleteObjectsCommand", async () => {
    const sent: unknown[] = [];
    const client: S3ClientLike = {
      send: vi.fn(async (cmd) => {
        sent.push(cmd);
        return { Errors: [] };
      }),
    };
    const storage = createS3WhatsappMediaStorage(TEST_CONFIG, { client });

    expect((await storage.remove([])).error).toBeNull();
    expect(sent).toHaveLength(0);

    expect((await storage.remove(["org/conv/1.jpg"])).error).toBeNull();
    expect(sent[0]).toBeInstanceOf(DeleteObjectCommand);

    expect((await storage.remove(["org/conv/1.jpg", "org/conv/2.jpg"])).error).toBeNull();
    expect(sent[1]).toBeInstanceOf(DeleteObjectsCommand);
  });

  it("lista chaves por prefixo com paginação", async () => {
    const client: S3ClientLike = {
      send: vi.fn(async (cmd) => {
        expect(cmd).toBeInstanceOf(ListObjectsV2Command);
        return {
          Contents: [{ Key: "org1/c1/a.jpg" }, { Key: "org1/avatars/u1.jpg" }],
          IsTruncated: true,
          NextContinuationToken: "tok-2",
        };
      }),
    };
    const storage = createS3WhatsappMediaStorage(TEST_CONFIG, { client });

    const res = await storage.listByPrefix("org1/");
    expect(res).toEqual({
      keys: ["org1/c1/a.jpg", "org1/avatars/u1.jpg"],
      nextContinuationToken: "tok-2",
      error: null,
    });
  });
});

describe("createSupabaseWhatsappMediaStorage", () => {
  it("delega upload, download, createSignedUrl e remove ao bucket whatsapp-media do Supabase", async () => {
    const upload = vi.fn(async () => ({ error: null }));
    const download = vi.fn(async () => ({ data: new Blob(["ok"]), error: null }));
    const createSignedUrl = vi.fn(async () => ({
      data: { signedUrl: "https://supa.local/storage/v1/object/sign/whatsapp-media/a.jpg?token=t" },
      error: null,
    }));
    const remove = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ upload, download, createSignedUrl, remove }));
    const fakeAdmin = { storage: { from } } as unknown as SupabaseClient;

    const storage = createSupabaseWhatsappMediaStorage(fakeAdmin);
    expect(storage.backend).toBe("supabase");

    await storage.upload("org/c/a.jpg", Buffer.from("x"), { contentType: "image/jpeg", upsert: false });
    await storage.download("org/c/a.jpg");
    const signed = await storage.createSignedUrl("org/c/a.jpg", 600);
    await storage.remove(["org/c/a.jpg"]);

    expect(from).toHaveBeenCalledWith("whatsapp-media");
    expect(upload).toHaveBeenCalledWith("org/c/a.jpg", expect.any(Buffer), {
      contentType: "image/jpeg",
      upsert: false,
    });
    expect(download).toHaveBeenCalledWith("org/c/a.jpg");
    expect(signed.data?.signedUrl).toContain("/storage/v1/object/sign/whatsapp-media/a.jpg");
    expect(remove).toHaveBeenCalledWith(["org/c/a.jpg"]);
  });
});
