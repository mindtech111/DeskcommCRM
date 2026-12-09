import { describe, expect, it } from "vitest";

import {
  MENSAGEM_VALOR_DO_GANHO,
  recusaValorDoGanho,
  valorDoGanhoValido,
} from "./valor-do-ganho";

describe("valor do ganho", () => {
  it("aceita só centavos maiores que zero", () => {
    expect(valorDoGanhoValido(1)).toBe(true);
    expect(valorDoGanhoValido(15000)).toBe(true);
    expect(valorDoGanhoValido(0)).toBe(false);
    expect(valorDoGanhoValido(null)).toBe(false);
    expect(valorDoGanhoValido(undefined)).toBe(false);
    expect(valorDoGanhoValido(-10)).toBe(false);
  });

  it("negócio que já tem valor entra na etapa de ganho sem pedir de novo", () => {
    expect(
      recusaValorDoGanho({ entrandoEmGanho: true, valorAtual: 25000 }),
    ).toBeNull();
  });

  it("ganho novo sem valor pede o valor, em português", () => {
    expect(recusaValorDoGanho({ entrandoEmGanho: true, valorAtual: null })).toEqual({
      codigo: "valor_do_ganho_obrigatorio",
      mensagem: MENSAGEM_VALOR_DO_GANHO,
    });
    expect(recusaValorDoGanho({ entrandoEmGanho: true, valorAtual: 0 })).not.toBeNull();
    expect(MENSAGEM_VALOR_DO_GANHO).toMatch(/maior que zero/);
  });

  it("o valor enviado na mesma escrita vale, mesmo se o card estava vazio", () => {
    expect(
      recusaValorDoGanho({
        entrandoEmGanho: true,
        valorAtual: null,
        valorProposto: 9900,
      }),
    ).toBeNull();
  });

  it("propor zero no lugar de um valor que existia não fecha a venda", () => {
    expect(
      recusaValorDoGanho({
        entrandoEmGanho: true,
        valorAtual: 5000,
        valorProposto: 0,
      }),
    ).not.toBeNull();
  });

  it("mover para etapa que não é ganho não pede valor", () => {
    expect(recusaValorDoGanho({ entrandoEmGanho: false, valorAtual: null })).toBeNull();
  });
});
