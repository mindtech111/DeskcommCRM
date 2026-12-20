import { describe, expect, it } from "vitest";

import { FILTRO_VAZIO, embaralhar, filtroDeAudienciaSchema } from "./audiencia";
import { classificarAudiencia, type CandidatoDaAudiencia } from "./elegibilidade";

function candidato(over: Partial<CandidatoDaAudiencia> = {}): CandidatoDaAudiencia {
  return {
    contactId: over.contactId ?? "c1",
    nome: "Ana",
    telefone: "+5548999990000",
    bloqueado: over.bloqueado ?? false,
    pessoal: false,
    anonimizado: false,
    recusouMarketing: false,
  };
}

const ctx = {
  excluidosAMao: new Set<string>(),
  jaEmCampanha: new Set<string>(),
  suprimidos: new Set<string>(),
  hashDoEndereco: (e: string) => `h:${e}`,
  renderizar: () => ({ texto: "Oi", faltando: [] as string[] }),
};

describe("filtro de audiência — critérios novos", () => {
  it("aceita filtro antigo sem as chaves novas", () => {
    const r = filtroDeAudienciaSchema.safeParse({
      com_alguma_tag: ["vip"],
      limite: 100,
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.min_dias_desde_ultima_campanha).toBeNull();
    expect(r.data.min_dias_desde_ultima_compra).toBeNull();
    expect(r.data.selecao_aleatoria).toBe(false);
    expect(r.data.volume_diario).toBeNull();
  });

  it("mínimo de dias desde a última campanha sozinho já é recorte", () => {
    const r = filtroDeAudienciaSchema.safeParse({
      ...FILTRO_VAZIO,
      min_dias_desde_ultima_campanha: 7,
    });
    expect(r.success).toBe(true);
  });

  it("mínimo de dias desde a última compra sozinho já é recorte", () => {
    const r = filtroDeAudienciaSchema.safeParse({
      ...FILTRO_VAZIO,
      min_dias_desde_ultima_compra: 30,
    });
    expect(r.success).toBe(true);
  });

  it("seleção aleatória e volume diário sozinhos NÃO são recorte", () => {
    const r = filtroDeAudienciaSchema.safeParse({
      ...FILTRO_VAZIO,
      selecao_aleatoria: true,
      volume_diario: 50,
    });
    expect(r.success).toBe(false);
  });

  it("recusa dias negativos e volume zero", () => {
    expect(
      filtroDeAudienciaSchema.safeParse({
        ...FILTRO_VAZIO,
        com_alguma_tag: ["vip"],
        min_dias_desde_ultima_campanha: -1,
      }).success,
    ).toBe(false);
    expect(
      filtroDeAudienciaSchema.safeParse({
        ...FILTRO_VAZIO,
        com_alguma_tag: ["vip"],
        volume_diario: 0,
      }).success,
    ).toBe(false);
  });
});

describe("classificação — recência, bloqueio e lista de exclusão", () => {
  it("tira quem recebeu campanha há pouco", () => {
    const linhas = classificarAudiencia([candidato({ contactId: "recente" })], {
      ...ctx,
      campanhaRecente: new Set(["recente"]),
    });
    expect(linhas[0]?.elegivel).toBe(false);
    expect(linhas[0]?.motivo).toBe("campanha_recente");
  });

  it("tira quem comprou há pouco e deixa quem nunca comprou", () => {
    const linhas = classificarAudiencia(
      [candidato({ contactId: "comprou" }), candidato({ contactId: "nunca" })],
      { ...ctx, compraRecente: new Set(["comprou"]) },
    );
    expect(linhas.find((l) => l.candidato.contactId === "comprou")?.motivo).toBe("compra_recente");
    expect(linhas.find((l) => l.candidato.contactId === "nunca")?.elegivel).toBe(true);
  });

  it("bloqueado e suprimido continuam de fora, mesmo com os filtros novos", () => {
    const linhas = classificarAudiencia(
      [candidato({ contactId: "bloq", bloqueado: true }), candidato({ contactId: "sup" })],
      {
        ...ctx,
        campanhaRecente: new Set(),
        compraRecente: new Set(),
        suprimidos: new Set(["h:+5548999990000"]),
      },
    );
    expect(linhas.find((l) => l.candidato.contactId === "bloq")?.motivo).toBe("opt_out");
    expect(linhas.find((l) => l.candidato.contactId === "sup")?.motivo).toBe("suprimido");
  });
});

describe("seleção aleatória", () => {
  it("embaralha sem perder ninguém e sem mutar a lista original", () => {
    const original = ["a", "b", "c", "d", "e"];
    let i = 0;
    const rng = () => {
      const seq = [0.9, 0.1, 0.5, 0.2];
      return seq[i++ % seq.length]!;
    };
    const misturado = embaralhar(original, rng);
    expect(original).toEqual(["a", "b", "c", "d", "e"]);
    expect([...misturado].sort()).toEqual([...original].sort());
    expect(misturado).not.toEqual(original);
  });
});
