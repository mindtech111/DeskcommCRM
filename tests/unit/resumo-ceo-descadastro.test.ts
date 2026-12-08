/**
 * GET não tira ninguém da lista. POST com o botão, ou o one-click do RFC 8058,
 * tira. Token adulterado não grava.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { assinarDescadastro } from "@/lib/resumo-ceo/token";

const ORG = "33333333-3333-4333-8333-333333333333";
const SEGREDO = "0123456789abcdef";

const mocks = vi.hoisted(() => ({
  lista: ["ceo@exemplo.com", "outro@exemplo.com"] as string[],
  updates: [] as string[][],
  permitido: true,
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: mocks.permitido, count: 1, limit: 10, window_sec: 600 }),
}));
vi.mock("@/lib/resumo-ceo/token", async () => {
  const real = await vi.importActual<Record<string, unknown>>("@/lib/resumo-ceo/token");
  return { ...real, segredoDoResumo: () => SEGREDO };
});
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.update = (payload: { resumo_ceo_emails: string[] }) => {
        mocks.updates.push(payload.resumo_ceo_emails);
        return c;
      };
      c.maybeSingle = async () => ({ data: { resumo_ceo_emails: mocks.lista }, error: null });
      c.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve);
      return c;
    },
  }),
}));

import { GET, POST } from "@/app/resumo-ceo/descadastro/route";

const token = () => assinarDescadastro(ORG, "ceo@exemplo.com", SEGREDO) as string;

beforeEach(() => {
  mocks.lista = ["ceo@exemplo.com", "outro@exemplo.com"];
  mocks.updates = [];
  mocks.permitido = true;
});

describe("descadastro do resumo", () => {
  it("GET confirma e não remove", async () => {
    const res = await GET(
      new Request(`http://localhost/resumo-ceo/descadastro?t=${token()}`) as never,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Deixar de receber o resumo diário");
    expect(mocks.updates).toEqual([]);
  });

  it("POST sem confirmação não remove", async () => {
    const res = await POST(
      new Request("http://localhost/resumo-ceo/descadastro", {
        method: "POST",
        body: `t=${encodeURIComponent(token())}`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }) as never,
    );
    expect(res.status).toBe(400);
    expect(mocks.updates).toEqual([]);
  });

  it("POST do botão tira só aquele e-mail", async () => {
    const res = await POST(
      new Request("http://localhost/resumo-ceo/descadastro", {
        method: "POST",
        body: `t=${encodeURIComponent(token())}&confirmar=sim`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }) as never,
    );
    expect(res.status).toBe(200);
    expect(mocks.updates).toEqual([["outro@exemplo.com"]]);
  });

  it("POST one-click do RFC 8058 também tira", async () => {
    const res = await POST(
      new Request(`http://localhost/resumo-ceo/descadastro?t=${encodeURIComponent(token())}`, {
        method: "POST",
        body: "List-Unsubscribe=One-Click",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }) as never,
    );
    expect(res.status).toBe(200);
    expect(mocks.updates).toEqual([["outro@exemplo.com"]]);
  });

  it("token adulterado não grava", async () => {
    const ruim = `${token()}x`;
    const res = await POST(
      new Request("http://localhost/resumo-ceo/descadastro", {
        method: "POST",
        body: `t=${encodeURIComponent(ruim)}&confirmar=sim`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }) as never,
    );
    expect(res.status).toBe(400);
    expect(mocks.updates).toEqual([]);
  });
});
