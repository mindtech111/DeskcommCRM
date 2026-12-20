import { describe, expect, it, vi } from "vitest";

import { fecharPorOptOut } from "./resposta";

describe("opt-out tira o contato das campanhas em andamento", () => {
  it("quem está bloqueado tem as linhas pendentes marcadas opted_out", async () => {
    const updates: Array<Record<string, unknown>> = [];
    const admin = {
      from(tabela: string) {
        if (tabela === "contacts") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { is_blocked: true }, error: null }),
                }),
              }),
            }),
          };
        }
        const cadeia: Record<string, unknown> = {};
        const self = () => cadeia;
        cadeia.update = (payload: Record<string, unknown>) => {
          updates.push(payload);
          return cadeia;
        };
        cadeia.eq = self;
        cadeia.in = self;
        cadeia.select = async () => ({ data: [{ id: "r1" }, { id: "r2" }], error: null });
        return cadeia;
      },
    };

    const n = await fecharPorOptOut(admin as never, "org-1", "contato-1", new Date("2026-12-20T12:00:00Z"));
    expect(n).toBe(2);
    expect(updates[0]).toMatchObject({ status: "opted_out", exclusion_reason: "opt_out" });
  });

  it("contato que não pediu para sair não mexe na fila", async () => {
    const admin = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { is_blocked: false }, error: null }),
              }),
            }),
          }),
          update: vi.fn(),
        };
      },
    };
    const n = await fecharPorOptOut(admin as never, "org-1", "contato-1", new Date());
    expect(n).toBe(0);
  });
});
