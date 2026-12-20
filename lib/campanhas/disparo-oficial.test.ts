import { describe, expect, it } from "vitest";

import {
  classificarFalhaDeDisparo,
  codigoDaFalha,
  FUSO_DO_LIMITE_DIARIO,
  idiomaDoTemplate,
  interpolarValoresDoTemplate,
  LIMITE_DIARIO_PADRAO,
  limiteDiarioEfetivo,
  proximaMeiaNoiteDoLimite,
} from "./disparo-oficial";
import { dayStartInTz } from "@/lib/agent-engine/pacing/engine";

describe("limite diário em America/Sao_Paulo", () => {
  it("o padrão do disparo por modelo é 250 quando nada foi configurado", () => {
    expect(
      limiteDiarioEfetivo({ dailyLimit: null, volumeDiario: null, exigeTemplate: true }),
    ).toBe(LIMITE_DIARIO_PADRAO);
    expect(LIMITE_DIARIO_PADRAO).toBe(250);
  });

  it("texto livre sem teto próprio continua sem limite diário de campanha", () => {
    expect(
      limiteDiarioEfetivo({ dailyLimit: null, volumeDiario: null, exigeTemplate: false }),
    ).toBeNull();
  });

  it("respeita daily_limit e volume_diario, ficando com o mais apertado", () => {
    expect(
      limiteDiarioEfetivo({ dailyLimit: 250, volumeDiario: 80, exigeTemplate: true }),
    ).toBe(80);
    expect(
      limiteDiarioEfetivo({ dailyLimit: 40, volumeDiario: null, exigeTemplate: true }),
    ).toBe(40);
  });

  it("21h30 em São Paulo ainda é o mesmo dia — o teto não zera às 21h UTC", () => {
    const vinteUmaETrinta = new Date("2026-09-19T00:30:00.000Z");
    expect(dayStartInTz(vinteUmaETrinta, FUSO_DO_LIMITE_DIARIO).toISOString()).toBe(
      "2026-09-18T03:00:00.000Z",
    );
  });

  it("depois do teto, a próxima tentativa é a meia-noite seguinte em São Paulo", () => {
    const tarde = new Date("2026-09-18T18:00:00.000Z"); // 15h em SP
    expect(proximaMeiaNoiteDoLimite(tarde).toISOString()).toBe("2026-09-19T03:00:00.000Z");
  });
});

describe("interpolação das variáveis do modelo", () => {
  it("troca nome, primeiro nome e telefone nos parâmetros do corpo", () => {
    const r = interpolarValoresDoTemplate(
      { "1": "{{primeiro_nome}}", "2": "{{telefone}}", "3": "Olá {{nome}}" },
      { nome: "Maria da Glória", telefone: "5531999990000" },
    );
    expect(r.values).toEqual({
      "1": "Maria",
      "2": "5531999990000",
      "3": "Olá Maria da Glória",
    });
    expect(r.faltando).toEqual([]);
  });

  it("valor sem variável segue literal — o montador da Graph recebe o texto final", () => {
    const r = interpolarValoresDoTemplate({ "1": "promoção de setembro" }, { nome: "Ana" });
    expect(r.values["1"]).toBe("promoção de setembro");
  });

  it("variável sem dado no cadastro volta em faltando, para a pessoa ser pulada", () => {
    const r = interpolarValoresDoTemplate({ "1": "{{nome}}" }, { nome: "  " });
    expect(r.faltando).toEqual(["nome"]);
  });

  it("idioma vazio assume pt_BR", () => {
    expect(idiomaDoTemplate(null)).toBe("pt_BR");
    expect(idiomaDoTemplate("en_US")).toBe("en_US");
  });
});

describe("códigos de recusa da plataforma", () => {
  it("lê o código no formato meta_131049 da mensagem de erro", () => {
    expect(codigoDaFalha("meta_131049: healthy ecosystem")).toBe("131049");
    expect(codigoDaFalha("130429")).toBe("130429");
  });

  it("131049 adia só aquele contato, sem falhar a campanha", () => {
    const f = classificarFalhaDeDisparo("meta_131049", "frequency cap");
    expect(f.classe).toBe("limite_por_contato");
    expect(f.motivo).toMatch(/próximo dia/);
  });

  it("130429 e 80007 pausam o lote e deixam o restante pendente", () => {
    expect(classificarFalhaDeDisparo("meta_130429", null).classe).toBe("ritmo_da_plataforma");
    expect(classificarFalhaDeDisparo("80007", null).classe).toBe("ritmo_da_plataforma");
  });

  it("131026 e modelo inexistente falham o destinatário com motivo em português", () => {
    const numero = classificarFalhaDeDisparo("meta_131026", "undeliverable");
    expect(numero.classe).toBe("permanente");
    expect(numero.motivo).toMatch(/Número inválido/);
    const modelo = classificarFalhaDeDisparo("template_missing", null);
    expect(modelo.classe).toBe("permanente");
    expect(modelo.motivo).toMatch(/Modelo não encontrado/);
  });
});
