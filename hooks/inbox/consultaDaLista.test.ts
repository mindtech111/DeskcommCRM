import { describe, expect, it } from "vitest";

import { cursorDaConversa, paramsDaListaDeConversas } from "./consultaDaLista";

describe("cursor da lista de conversas", () => {
  it("repete o cursor da Fila: awaiting_since + id, base64url", () => {
    const cursor = cursorDaConversa(
      {
        id: "aaaaaaaa-5000-4000-8000-000000000001",
        awaiting_since: "2026-12-28T12:00:00.000Z",
        last_message_at: "2026-12-28T13:00:00.000Z",
      },
      { comando: ["aguardando"] },
    );
    const json = Buffer.from(cursor, "base64url").toString("utf8");
    expect(JSON.parse(json)).toEqual({
      sort: "2026-12-28T12:00:00.000Z",
      id: "aaaaaaaa-5000-4000-8000-000000000001",
    });
  });

  it("nas demais visões o sort é last_message_at", () => {
    const cursor = cursorDaConversa(
      {
        id: "aaaaaaaa-5000-4000-8000-000000000002",
        awaiting_since: "2026-12-28T12:00:00.000Z",
        last_message_at: "2026-12-28T13:00:00.000Z",
      },
      {},
    );
    const json = Buffer.from(cursor, "base64url").toString("utf8");
    expect(JSON.parse(json)).toEqual({
      sort: "2026-12-28T13:00:00.000Z",
      id: "aaaaaaaa-5000-4000-8000-000000000002",
    });
  });
});

describe("params da lista", () => {
  it("a página da tela continua pedindo 50", () => {
    const qs = paramsDaListaDeConversas({}, undefined, 50);
    expect(qs.get("limit")).toBe("50");
  });
});
