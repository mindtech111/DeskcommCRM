import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { textoDoModelo } from "./texto-do-modelo";

function banco(linha: unknown): SupabaseClient {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: linha, error: null });
  return { from: () => q } as unknown as SupabaseClient;
}
const modelo = { organizationId: "o", channelSessionId: "s", nome: "oferta", idioma: "pt_BR", valores: { "1": "Ana" } };

describe("textoDoModelo", () => {
  it("devolve o que a pessoa lê, com as variáveis preenchidas", async () => {
    const db = banco({
      components: [{ type: "HEADER", format: "TEXT", text: "Inauguração" }, { type: "BODY", text: "Olá, {{1}}!" }],
      parameter_format: "POSITIONAL",
    });
    expect(await textoDoModelo(db, modelo)).toBe("Inauguração\n\nOlá, Ana!");
  });

  it("sem modelo, fora do espelho ou banco com defeito: null, sem lançar", async () => {
    expect(await textoDoModelo(banco(null), modelo)).toBeNull();
    expect(await textoDoModelo(banco(null), { ...modelo, nome: null })).toBeNull();
    expect(await textoDoModelo({} as SupabaseClient, modelo)).toBeNull();
  });
});
