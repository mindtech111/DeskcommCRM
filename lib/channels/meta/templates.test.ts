import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({}),
}));

vi.mock("./credentials", () => ({
  resolveMetaCreds: vi.fn(async () => ({
    phoneNumberId: "1555",
    token: "tok-oficial",
    graphVersion: "v22.0",
    source: "session",
  })),
}));

vi.mock("./session", () => ({
  metaSessionForOrg: vi.fn(async () => ({
    id: "sess-1",
    organizationId: "org-1",
    wabaId: "waba-1",
    phoneNumberId: "1555",
  })),
}));

vi.mock("./graph-base", () => ({
  graphBaseUrl: (versao?: string) => `https://graph.facebook.com/${versao ?? "v22.0"}`,
}));

import { metaCloudTemplateOps } from "./templates";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function json(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("adapter meta_cloud — gestão de templates", () => {
  it("cria pela Graph oficial em POST /{waba_id}/message_templates", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        id: "tpl-1",
        name: "aviso",
        language: "pt_BR",
        status: "PENDING",
        category: "UTILITY",
      }),
    );
    const criado = await metaCloudTemplateOps.create({
      organizationId: "org-1",
      sessionRef: "1555",
      draft: {
        name: "aviso",
        language: "pt_BR",
        category: "UTILITY",
        components: [{ type: "BODY", text: "Olá" }],
      },
    });
    expect(criado.name).toBe("aviso");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/waba-1/message_templates");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toContain("aviso");
  });

  it("edita a variante pelo id, depois de achar nome+idioma", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ data: [{ id: "tpl-9", name: "aviso", language: "pt_BR" }] }))
      .mockResolvedValueOnce(json({ id: "tpl-9", name: "aviso", status: "PENDING" }));
    const editado = await metaCloudTemplateOps.update({
      organizationId: "org-1",
      sessionRef: "1555",
      name: "aviso",
      language: "pt_BR",
      patch: { components: [{ type: "BODY", text: "Olá de novo" }] },
    });
    expect(editado.language).toBe("pt_BR");
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain("name=aviso");
    expect(urls[1]).toContain("/tpl-9");
  });

  it("apaga UMA variante com name e hsm_id — nunca o nome sozinho", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ data: [{ id: "tpl-9", name: "aviso", language: "pt_BR" }] }))
      .mockResolvedValueOnce(json({ success: true }));
    await metaCloudTemplateOps.remove({
      organizationId: "org-1",
      sessionRef: "1555",
      name: "aviso",
      language: "pt_BR",
    });
    const del = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(del[1].method).toBe("DELETE");
    expect(del[0]).toContain("name=aviso");
    expect(del[0]).toContain("hsm_id=tpl-9");
  });

  it("erro da Meta sobe com a mensagem dela", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ error: { message: "Invalid parameter", error_user_msg: "Nome inválido" } }, 400),
    );
    await expect(
      metaCloudTemplateOps.create({
        organizationId: "org-1",
        sessionRef: "1555",
        draft: {
          name: "Nome Ruim",
          language: "pt_BR",
          category: "UTILITY",
          components: [{ type: "BODY", text: "Olá" }],
        },
      }),
    ).rejects.toThrow(/Nome inválido/);
  });
});
