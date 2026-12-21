import { describe, expect, it } from "vitest";

import { filtroDeAudienciaSchema } from "./audiencia";
import { custoEstimadoDaCampanha } from "./disparo-oficial";
import { classificarAudiencia, type CandidatoDaAudiencia } from "./elegibilidade";
import { celula, linhasDoCsv, motivoDoBloqueio } from "./exportacao";

function candidato(contactId: string, telefone: string): CandidatoDaAudiencia {
  return {
    contactId,
    nome: "Ana",
    telefone,
    bloqueado: false,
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

describe("paridade Revi — pular quem já recebeu o modelo", () => {
  it("filtro antigo sem a chave nova continua válido e vem vazio", () => {
    const r = filtroDeAudienciaSchema.safeParse({ com_alguma_tag: ["vip"] });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.excluir_quem_recebeu_modelos).toEqual([]);
  });

  it("quem já recebeu o modelo sai com o motivo próprio; o resto entra", () => {
    const linhas = classificarAudiencia(
      [candidato("c1", "+5511999990001"), candidato("c2", "+5511999990002")],
      { ...ctx, modeloJaRecebido: new Set(["c1"]) },
    );
    expect(linhas.map((l) => [l.candidato.contactId, l.elegivel, l.motivo])).toEqual([
      ["c1", false, "modelo_ja_recebido"],
      ["c2", true, null],
    ]);
  });

  it("sem o conjunto, ninguém sai por esse motivo", () => {
    const linhas = classificarAudiencia([candidato("c1", "+5511999990001")], ctx);
    expect(linhas[0]!.elegivel).toBe(true);
  });
});

describe("paridade Revi — custo e exportação", () => {
  it("custo estimado = entregues × R$ 0,3217", () => {
    expect(custoEstimadoDaCampanha(906)).toBe(291.46);
    expect(custoEstimadoDaCampanha(0)).toBe(0);
    expect(custoEstimadoDaCampanha(-3)).toBe(0);
  });

  it("célula com vírgula ou aspas vai entre aspas; fórmula vira texto; telefone + fica", () => {
    expect(celula('a,"b"')).toBe('"a,""b"""');
    expect(celula("=SOMA(A1)")).toBe("'=SOMA(A1)");
    expect(celula("+5511999990001")).toBe("+5511999990001");
  });

  it("CSV de erros traduz o 131049 e põe o código ao lado", () => {
    const csv = linhasDoCsv(
      "erros",
      [
        {
          status: "failed",
          recipient_address: "+5511999990001",
          last_error_code: "meta_131049",
          last_error_detail: null,
          last_attempt_at: "2026-12-17T11:35:00Z",
          contacts: { name: "Margareth" },
        },
      ],
      { modelo: "novo_modelo_de_acompanhamento", traduzir: (t) => t, tagDeIdioma: "pt-BR" },
    );
    const [cab, linha] = csv.trim().split("\r\n");
    expect(cab).toBe("Data de envio,Cliente,Telefone,Razão do erro,Código,Modelo");
    expect(linha).toContain("Margareth,+5511999990001,");
    expect(linha).toContain(",131049,novo_modelo_de_acompanhamento");
  });

  it("motivo do bloqueio: opt-out e exclusão da prévia", () => {
    expect(motivoDoBloqueio({ status: "opted_out" })).toBe("Pediu para não receber mais");
    expect(motivoDoBloqueio({ status: "skipped", exclusion_reason: "telefone_invalido" })).toBe(
      "Telefone fora do formato de envio",
    );
    expect(motivoDoBloqueio({ status: "skipped", exclusion_reason: "modelo_ja_recebido" })).toBe(
      "Já recebeu este modelo de mensagem",
    );
  });
});
