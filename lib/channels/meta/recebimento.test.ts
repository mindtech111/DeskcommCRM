import { afterEach, describe, expect, it, vi } from "vitest";

import { metaEntregaMensagens } from "./recebimento";

const entrada = { wabaId: "waba", token: "tok-canal", appSecret: "seg" };
const inscrito = { data: [{ whatsapp_business_api_data: { id: "app1" } }] };
const assinatura = (fields: unknown[], active = true) => ({
  data: [{ object: "whatsapp_business_account", active, fields }],
});

function graph(daConta: unknown, doApp: unknown, app: unknown = { id: "app1" }) {
  const f = vi.fn(async (url: string, _init?: RequestInit) => {
    const corpo = url.includes("/subscribed_apps") ? daConta : url.includes("/subscriptions") ? doApp : app;
    return { ok: corpo !== null, json: async () => corpo } as Response;
  });
  vi.stubGlobal("fetch", f);
  return f;
}
afterEach(() => vi.unstubAllGlobals());

describe("metaEntregaMensagens", () => {
  it("assinado nas duas pontas: entrega, com os campos em qualquer dos dois formatos", async () => {
    graph(inscrito, assinatura([{ name: "messages", version: "v25.0" }]));
    expect(await metaEntregaMensagens(entrada)).toBe(true);
    graph(inscrito, assinatura(["messages"]));
    expect(await metaEntregaMensagens(entrada)).toBe(true);
  });

  it("assinatura removida, sem o campo, inativa ou conta sem o app: não entrega", async () => {
    for (const [conta, app] of [
      [inscrito, { data: [] }],
      [inscrito, assinatura([{ name: "message_template_status_update" }])],
      [inscrito, assinatura(["messages"], false)],
      [{ data: [] }, assinatura(["messages"])],
    ]) {
      graph(conta, app);
      expect(await metaEntregaMensagens(entrada)).toBe(false);
    }
  });

  it("resposta que não veio é dúvida, nunca alarme", async () => {
    graph(inscrito, null);
    expect(await metaEntregaMensagens(entrada)).toBeNull();
    graph(null, assinatura(["messages"]));
    expect(await metaEntregaMensagens(entrada)).toBeNull();
    graph(inscrito, assinatura(["messages"]), null);
    expect(await metaEntregaMensagens(entrada)).toBeNull();
  });

  it("nem o token nem o segredo vão na URL", async () => {
    const f = graph(inscrito, assinatura(["messages"]));
    await metaEntregaMensagens(entrada);
    for (const [url] of f.mock.calls) expect(url).not.toMatch(/tok-canal|seg/);
  });
});
