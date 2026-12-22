/** O período do Inbox: dias locais na tela, instantes na API, e a MESMA régua na lista e no badge. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";
import { filtrosAuxiliaresAtivos } from "@/lib/inbox/filtros-ativos";
import { aplicarPeriodo, instantesDoPeriodo } from "@/lib/inbox/periodo-da-conversa";
import { listConversationsQuerySchema } from "@/lib/schemas";

function consulta() {
  const chamadas: string[][] = [];
  const q = {
    gte: (c: string, v: string) => (chamadas.push(["gte", c, v]), q),
    lt: (c: string, v: string) => (chamadas.push(["lt", c, v]), q),
  };
  return { q: q as never, chamadas };
}

describe("período do Inbox", () => {
  it("os dois dias entram inteiros: o fim é a meia-noite do dia seguinte", () => {
    expect(instantesDoPeriodo("2026-12-01", "2026-12-31")).toEqual({
      last_message_since: new Date(2026, 11, 1).toISOString(),
      last_message_before: new Date(2027, 0, 1).toISOString(),
    });
  });

  it("um lado só, e sem período não há filtro", () => {
    expect(Object.keys(instantesDoPeriodo("2026-12-01", undefined))).toEqual(["last_message_since"]);
    expect(instantesDoPeriodo(undefined, undefined)).toEqual({});
    expect(instantesDoPeriodo("0026-12-01", undefined)).toEqual({});
  });

  it("recorta pela última mensagem, início inclusivo e fim exclusivo", () => {
    const { q, chamadas } = consulta();
    aplicarPeriodo(q, { last_message_since: "A", last_message_before: "B" });
    expect(chamadas).toEqual([["gte", "last_message_at", "A"], ["lt", "last_message_at", "B"]]);
    const vazio = consulta();
    aplicarPeriodo(vazio.q, {});
    expect(vazio.chamadas).toEqual([]);
  });

  it("o schema aceita o que a tela manda e recusa texto solto", () => {
    expect(listConversationsQuerySchema.safeParse(instantesDoPeriodo("2026-12-01", "2026-12-02")).success).toBe(true);
    expect(listConversationsQuerySchema.safeParse({ last_message_since: "ontem" }).success).toBe(false);
  });

  it("lista e contagens aplicam a mesma régua, e a tela nomeia o filtro", () => {
    for (const f of ["_handler.ts", "counts/route.ts"]) {
      expect(readFileSync(`app/api/v1/conversations/${f}`, "utf8")).toMatch(/= aplicarPeriodo\(/);
    }
    expect(filtrosAuxiliaresAtivos({ last_message_since: "x" } as ConversationsFilters)).toEqual(["Período"]);
  });
});
