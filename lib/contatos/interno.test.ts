import { describe, expect, it } from "vitest";

import { contatoEInterno, normalizarNumerosInternos, numerosInternosDe } from "./interno";

describe("contato interno", () => {
  it("a marca no contato basta, mesmo sem lista", () => {
    expect(contatoEInterno({ is_internal: true, phone_number: null }, [])).toBe(true);
  });

  it("o telefone da lista casa com e sem o nono dígito", () => {
    const lista = ["+5511987654321"];
    expect(contatoEInterno({ phone_number: "+551187654321" }, lista)).toBe(true);
    expect(contatoEInterno({ phone_number: "+5511987654321" }, lista)).toBe(true);
  });

  it("telefone de paciente não é interno", () => {
    expect(
      contatoEInterno({ is_internal: false, phone_number: "+5511911112222" }, ["+5511987654321"]),
    ).toBe(false);
  });

  it("contato ausente não é interno — negócio sem contato continua no painel", () => {
    expect(contatoEInterno(null, ["+5511987654321"])).toBe(false);
  });

  it("a lista do admin vira E.164 e recusa texto que não é telefone", () => {
    expect(normalizarNumerosInternos(["(11) 98765-4321", "11987654321"])).toEqual({
      ok: true,
      numeros: ["+5511987654321"],
    });
    expect(normalizarNumerosInternos(["não é número"]).ok).toBe(false);
    expect(normalizarNumerosInternos([]).ok).toBe(true);
  });

  it("lista torta no settings não derruba a leitura", () => {
    expect(numerosInternosDe(null)).toEqual([]);
    expect(numerosInternosDe({ numeros_internos: ["+5511", 1, ""] })).toEqual(["+5511"]);
  });
});
