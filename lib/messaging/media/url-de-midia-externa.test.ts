import { afterEach, describe, expect, it } from "vitest";

import { env } from "@/lib/env";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";

describe("assertUrlDeMidiaSegura", () => {
  const originalEnv = {
    STORAGE_BACKEND: process.env.STORAGE_BACKEND,
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    S3_WHATSAPP_MEDIA_BUCKET: process.env.S3_WHATSAPP_MEDIA_BUCKET,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("aceita a URL assinada pelo Storage desta instalação, sem consultar DNS", async () => {
    await expect(
      assertUrlDeMidiaSegura(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/sign/propostas/o/p.pdf?token=t`),
    ).resolves.toBeUndefined();
  });

  it("aceita URL pré-assinada do R2/S3 (path-style e virtual-hosted) quando STORAGE_BACKEND=s3", async () => {
    process.env.STORAGE_BACKEND = "s3";
    process.env.S3_ENDPOINT = "https://acct123.r2.cloudflarestorage.com";
    process.env.S3_WHATSAPP_MEDIA_BUCKET = "whatsapp-media";

    await expect(
      assertUrlDeMidiaSegura(
        "https://acct123.r2.cloudflarestorage.com/whatsapp-media/org/conv/a.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef",
      ),
    ).resolves.toBeUndefined();

    await expect(
      assertUrlDeMidiaSegura(
        "https://whatsapp-media.acct123.r2.cloudflarestorage.com/org/conv/a.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef",
      ),
    ).resolves.toBeUndefined();
  });

  it("recusa URL do endpoint S3 sem assinatura SigV4, de outro bucket, ou quando STORAGE_BACKEND=supabase", async () => {
    process.env.STORAGE_BACKEND = "s3";
    process.env.S3_ENDPOINT = "http://127.0.0.1:9000";
    process.env.S3_WHATSAPP_MEDIA_BUCKET = "whatsapp-media";

    // Sem X-Amz-Signature
    await expect(
      assertUrlDeMidiaSegura("http://127.0.0.1:9000/whatsapp-media/org/conv/a.pdf"),
    ).rejects.toThrow("unsafe_url:private_host");

    // Outro bucket
    await expect(
      assertUrlDeMidiaSegura(
        "http://127.0.0.1:9000/outro-bucket/org/conv/a.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc",
      ),
    ).rejects.toThrow("unsafe_url:private_host");

    // Com STORAGE_BACKEND=supabase não herda exceção S3
    process.env.STORAGE_BACKEND = "supabase";
    await expect(
      assertUrlDeMidiaSegura(
        "http://127.0.0.1:9000/whatsapp-media/org/conv/a.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc",
      ),
    ).rejects.toThrow("unsafe_url:private_host");
  });

  it.each([
    ["metadata da nuvem", "http://169.254.169.254/latest/meta-data/", "unsafe_url:private_host"],
    ["IP privado do compose", "http://10.0.0.7:8080/x", "unsafe_url:private_host"],
    ["CGNAT (só a guarda por IP pega)", "https://100.64.0.1/x", "unsafe_url:private_ip"],
    ["esquema que não é http", "file:///etc/passwd", "unsafe_url:scheme"],
    ["lixo", "não é url", "unsafe_url:invalid"],
    // Parece Storage, mas não é a origem DESTA instalação: não herda a exceção.
    ["Storage de outra origem", "http://127.0.0.1:54321/storage/v1/object/sign/x?token=t", "unsafe_url:private_host"],
  ])("recusa %s", async (_nome, url, motivo) => {
    await expect(assertUrlDeMidiaSegura(url)).rejects.toThrow(motivo);
  });
});
