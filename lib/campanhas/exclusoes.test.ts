import { describe, expect, it } from "vitest";

import { enderecoValido, finalDoEndereco, hashDoEndereco } from "./exclusoes";

describe("lista de exclusão reconhece o telefone como a pessoa digita", () => {
  const cadastro = hashDoEndereco("+5511988887777");

  it.each([
    ["com espaço, traço e parêntese", "+55 (11) 98888-7777"],
    ["sem o +", "5511988887777"],
    ["sem o 55", "11988887777"],
    ["sem o 55, formatado", "(11) 98888-7777"],
    ["sem o nono dígito", "+551188887777"],
    ["sem o + e sem o nono dígito", "551188887777"],
    ["sem o 55 e sem o nono dígito", "1188887777"],
    ["com o zero de discagem", "(011) 98888-7777"],
  ])("%s casa com o contato", (_nome, digitado) => {
    expect(enderecoValido(digitado)).toBe(true);
    expect(hashDoEndereco(digitado)).toBe(cadastro);
    expect(finalDoEndereco(digitado)).toBe("7777");
  });

  it("fixo não ganha nono dígito", () => {
    expect(hashDoEndereco("1132345678")).toBe(hashDoEndereco("+551132345678"));
    expect(hashDoEndereco("1132345678")).not.toBe(hashDoEndereco("+5511932345678"));
  });

  it("número de outro país fica como foi digitado", () => {
    expect(hashDoEndereco("12025551234")).toBe(hashDoEndereco("+12025551234"));
    expect(hashDoEndereco("+12025551234")).not.toBe(hashDoEndereco("+5512025551234"));
    expect(hashDoEndereco("+351912345678")).toBe(hashDoEndereco("351912345678"));
  });

  it("pessoas diferentes continuam diferentes", () => {
    expect(hashDoEndereco("11988887777")).not.toBe(hashDoEndereco("21988887777"));
    expect(hashDoEndereco("11988887777")).not.toBe(hashDoEndereco("11988887778"));
  });

  it("vazio e curto não são telefone", () => {
    expect(enderecoValido("")).toBe(false);
    expect(enderecoValido("8888")).toBe(false);
  });
});
