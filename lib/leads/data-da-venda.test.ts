import { describe, expect, it } from "vitest";

import { diaLocalISO, partesNoFuso } from "@/lib/agenda/fuso";
import { instanteDe } from "@/lib/agenda/fuso";

import {
  DATA_VENDA_ANTIGA,
  DATA_VENDA_FUTURA,
  DATA_VENDA_INVALIDA,
  dataDaVendaLegivel,
  hojeNoFuso,
  instanteAoMeioDia,
  janelaDaDataDaVenda,
  primeiroDiaDoMesAnterior,
  validarDataDaVenda,
  vendaNoMesAnterior,
} from "./data-da-venda";

const SAO_PAULO = "America/Sao_Paulo";
/**
 * 9 de dezembro de 2026, meio-dia em São Paulo (UTC-3). O aceite pede
 * `data_venda=2026-11-25` contando em novembro — novembro é o mês anterior
 * deste instante, e outubro já ficou para trás.
 */
const MEIO_DIA_9_DEZ = new Date("2026-12-09T15:00:00.000Z");

describe("instanteAoMeioDia", () => {
  it("2026-11-25 vira 12:00 em America/Sao_Paulo (15:00 UTC)", () => {
    const instante = instanteAoMeioDia("2026-11-25", SAO_PAULO);
    expect(instante?.toISOString()).toBe("2026-11-25T15:00:00.000Z");
    expect(partesNoFuso(instante!, SAO_PAULO)).toMatchObject({
      ano: 2026,
      mes: 11,
      dia: 25,
      hora: 12,
      minuto: 0,
    });
  });

  it("meio-dia local cai dentro de novembro quando o painel corta o mês em São Paulo", () => {
    const closed = instanteAoMeioDia("2026-11-25", SAO_PAULO)!;
    const inicioNovembro = instanteDe({ ano: 2026, mes: 11, dia: 1 }, SAO_PAULO);
    const inicioDezembro = instanteDe({ ano: 2026, mes: 12, dia: 1 }, SAO_PAULO);
    expect(closed.getTime()).toBeGreaterThanOrEqual(inicioNovembro.getTime());
    expect(closed.getTime()).toBeLessThan(inicioDezembro.getTime());
  });

  it("horário de verão: 12:00 em São Paulo em 2018-11-05 é 14:00 UTC (UTC-2)", () => {
    // Em 2018 o Brasil ainda adiantava o relógio. 5 de novembro já estava em
    // UTC-2; um helper que subtraísse 3 horas o ano inteiro gravaria 15:00 UTC
    // e a parede leria 13:00.
    const instante = instanteAoMeioDia("2018-11-05", SAO_PAULO);
    expect(instante?.toISOString()).toBe("2018-11-05T14:00:00.000Z");
    expect(partesNoFuso(instante!, SAO_PAULO).hora).toBe(12);
  });

  it("Lisboa no verão (UTC+1) e no inverno (UTC+0) não usam o mesmo offset", () => {
    expect(instanteAoMeioDia("2026-07-15", "Europe/Lisbon")?.toISOString()).toBe(
      "2026-07-15T11:00:00.000Z",
    );
    expect(instanteAoMeioDia("2026-01-15", "Europe/Lisbon")?.toISOString()).toBe(
      "2026-01-15T12:00:00.000Z",
    );
  });

  it("29 de fevereiro de ano não bissexto e 31 de fevereiro não existem", () => {
    expect(instanteAoMeioDia("2026-02-29", SAO_PAULO)).toBeNull();
    expect(instanteAoMeioDia("2026-02-31", SAO_PAULO)).toBeNull();
    expect(instanteAoMeioDia("2024-02-29", SAO_PAULO)?.toISOString()).toBe(
      "2024-02-29T15:00:00.000Z",
    );
  });

  it("fuso inutilizável não lança: cai no padrão e ainda devolve meio-dia", () => {
    const instante = instanteAoMeioDia("2026-11-25", "Não/Existe");
    expect(instante?.toISOString()).toBe("2026-11-25T15:00:00.000Z");
  });
});

describe("validarDataDaVenda — janela no fuso da organização", () => {
  it("aceita hoje e o primeiro dia do mês anterior", () => {
    expect(validarDataDaVenda("2026-12-09", SAO_PAULO, MEIO_DIA_9_DEZ)).toMatchObject({
      ok: true,
      closedAt: "2026-12-09T15:00:00.000Z",
    });
    expect(validarDataDaVenda("2026-11-01", SAO_PAULO, MEIO_DIA_9_DEZ)).toMatchObject({
      ok: true,
      closedAt: "2026-11-01T15:00:00.000Z",
    });
    expect(primeiroDiaDoMesAnterior("2026-12-09")).toBe("2026-11-01");
  });

  it("rejeita o dia seguinte e o último dia do mês antes do anterior", () => {
    expect(validarDataDaVenda("2026-12-10", SAO_PAULO, MEIO_DIA_9_DEZ)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_FUTURA,
    });
    expect(validarDataDaVenda("2026-10-31", SAO_PAULO, MEIO_DIA_9_DEZ)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_ANTIGA,
    });
  });

  it("a virada do dia é a do fuso, não a de UTC", () => {
    // 09/12 02:30 UTC ainda é 08/12 23:30 em São Paulo. "Hoje" é dia 8:
    // dia 9 é futuro, e o piso é 1º de novembro — não 1º de dezembro.
    const aindaDia8 = new Date("2026-12-09T02:30:00.000Z");
    expect(hojeNoFuso(SAO_PAULO, aindaDia8)).toBe("2026-12-08");
    expect(diaLocalISO(aindaDia8, "UTC")).toBe("2026-12-09");
    expect(validarDataDaVenda("2026-12-09", SAO_PAULO, aindaDia8).ok).toBe(false);
    expect(validarDataDaVenda("2026-12-08", SAO_PAULO, aindaDia8)).toMatchObject({ ok: true });
    expect(janelaDaDataDaVenda(SAO_PAULO, aindaDia8)).toEqual({
      min: "2026-11-01",
      max: "2026-12-08",
    });
  });

  it("a virada do mês é a do fuso: 1º/03 02:30 UTC ainda é fevereiro em São Paulo", () => {
    const aindaFevereiro = new Date("2026-03-01T02:30:00.000Z");
    expect(hojeNoFuso(SAO_PAULO, aindaFevereiro)).toBe("2026-02-28");
    expect(validarDataDaVenda("2026-03-01", SAO_PAULO, aindaFevereiro)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_FUTURA,
    });
    expect(validarDataDaVenda("2026-01-01", SAO_PAULO, aindaFevereiro)).toMatchObject({ ok: true });
    expect(validarDataDaVenda("2025-12-31", SAO_PAULO, aindaFevereiro)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_ANTIGA,
    });
  });

  it("fuso à frente de UTC: 08/12 23:30 UTC já é dia 9 em Tóquio", () => {
    const jaDia9EmToquio = new Date("2026-12-08T23:30:00.000Z");
    expect(hojeNoFuso("Asia/Tokyo", jaDia9EmToquio)).toBe("2026-12-09");
    expect(validarDataDaVenda("2026-12-09", "Asia/Tokyo", jaDia9EmToquio)).toMatchObject({
      ok: true,
    });
    expect(validarDataDaVenda("2026-12-08", "Asia/Tokyo", jaDia9EmToquio)).toMatchObject({
      ok: true,
    });
    expect(janelaDaDataDaVenda("Asia/Tokyo", jaDia9EmToquio).min).toBe("2026-11-01");
    // Meio-dia em Tóquio (UTC+9) é 03:00 UTC.
    expect(validarDataDaVenda("2026-12-09", "Asia/Tokyo", jaDia9EmToquio)).toMatchObject({
      closedAt: "2026-12-09T03:00:00.000Z",
    });
  });

  it("janeiro olha dezembro do ano anterior", () => {
    const janeiro = new Date("2026-01-15T15:00:00.000Z");
    expect(primeiroDiaDoMesAnterior(hojeNoFuso(SAO_PAULO, janeiro))).toBe("2025-12-01");
    expect(validarDataDaVenda("2025-12-01", SAO_PAULO, janeiro)).toMatchObject({ ok: true });
    expect(validarDataDaVenda("2025-11-30", SAO_PAULO, janeiro)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_ANTIGA,
    });
  });

  it("data que não existe é 422 de validade, não de janela", () => {
    expect(validarDataDaVenda("2026-02-31", SAO_PAULO, MEIO_DIA_9_DEZ)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_INVALIDA,
    });
    expect(validarDataDaVenda("não-é-data", SAO_PAULO, MEIO_DIA_9_DEZ)).toEqual({
      ok: false,
      mensagem: DATA_VENDA_INVALIDA,
    });
  });
});

describe("vendaNoMesAnterior", () => {
  it("novembro avisa; dezembro, no mesmo instante, não", () => {
    expect(vendaNoMesAnterior("2026-11-25", SAO_PAULO, MEIO_DIA_9_DEZ)).toBe(true);
    expect(vendaNoMesAnterior("2026-12-01", SAO_PAULO, MEIO_DIA_9_DEZ)).toBe(false);
    expect(vendaNoMesAnterior("2026-12-09", SAO_PAULO, MEIO_DIA_9_DEZ)).toBe(false);
  });

  it("texto vazio ou torto não acende o aviso", () => {
    expect(vendaNoMesAnterior("", SAO_PAULO, MEIO_DIA_9_DEZ)).toBe(false);
    expect(vendaNoMesAnterior("25/11/2026", SAO_PAULO, MEIO_DIA_9_DEZ)).toBe(false);
  });
});

describe("dataDaVendaLegivel", () => {
  it("lê o closed_at de volta como o dia no fuso, não como a data UTC", () => {
    // 2026-12-01 02:30 UTC é 30/11 23:30 em São Paulo.
    expect(dataDaVendaLegivel("2026-12-01T02:30:00.000Z", SAO_PAULO)).toBe("2026-11-30");
    expect(dataDaVendaLegivel(null, SAO_PAULO)).toBe("sem data");
  });
});
