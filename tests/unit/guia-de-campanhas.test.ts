/**
 * O guia dos disparos mostra telas de uma organização: baixar exige o papel, e o
 * arquivo pedido é sempre o da organização da sessão.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireRole: vi.fn(), assinar: vi.fn(), bucket: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: m.requireRole }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: (b: string) => (m.bucket(b), { createSignedUrl: m.assinar }) },
  }),
}));

import { GET } from "@/app/api/v1/campaigns/guide/route";

beforeEach(() => {
  vi.clearAllMocks();
  m.requireRole.mockResolvedValue({ ok: true, user: { id: "u", idioma: "pt" }, org: { orgId: "org-1" } });
  m.assinar.mockResolvedValue({ data: { signedUrl: "https://arquivos.exemplo/guia" }, error: null });
});

describe("GET /api/v1/campaigns/guide", () => {
  it("leva ao arquivo privado da organização da sessão", async () => {
    const r = await GET();
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://arquivos.exemplo/guia");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(m.bucket).toHaveBeenCalledWith("internal-media");
    expect(m.assinar).toHaveBeenCalledWith(
      "org-1/campanhas/guia-de-uso.pdf",
      60,
      expect.objectContaining({ download: expect.stringMatching(/\.pdf$/) }),
    );
  });

  it("sem o papel, nenhum link é assinado", async () => {
    m.requireRole.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await GET()).status).toBe(403);
    expect(m.assinar).not.toHaveBeenCalled();
  });

  it("sem guia cadastrado, responde 404", async () => {
    m.assinar.mockResolvedValue({ data: null, error: { message: "Object not found" } });
    expect((await GET()).status).toBe(404);
  });
});
