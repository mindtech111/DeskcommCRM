import { describe, expect, it } from "vitest";

import { assinarDescadastro, urlDeDescadastro, verificarDescadastro } from "./token";

const SEGREDO = "0123456789abcdef";
const ORG = "11111111-1111-4111-8111-111111111111";

describe("token do descadastro", () => {
  it("assina e confere, com o e-mail em minúsculas", () => {
    const token = assinarDescadastro(ORG, "CEO@Exemplo.com", SEGREDO);
    expect(token).toBeTruthy();
    expect(verificarDescadastro(token as string, SEGREDO)).toEqual({
      orgId: ORG,
      email: "ceo@exemplo.com",
    });
  });

  it("rejeita assinatura trocada, payload trocado e segredo errado", () => {
    const token = assinarDescadastro(ORG, "ceo@exemplo.com", SEGREDO) as string;
    const [payload, sig] = token.split(".");
    expect(verificarDescadastro(`${payload}.${sig}x`, SEGREDO)).toBeNull();
    const outro = Buffer.from(
      JSON.stringify({ v: 1, o: ORG, e: "outro@exemplo.com" }),
      "utf8",
    ).toString("base64url");
    expect(verificarDescadastro(`${outro}.${sig}`, SEGREDO)).toBeNull();
    expect(verificarDescadastro(token, "fedcba9876543210")).toBeNull();
    expect(verificarDescadastro(token, "")).toBeNull();
    expect(verificarDescadastro("sem-ponto", SEGREDO)).toBeNull();
  });

  it("não assina e-mail inválido, id que não é uuid, nem segredo curto", () => {
    expect(assinarDescadastro(ORG, "nao-e-email", SEGREDO)).toBeNull();
    expect(assinarDescadastro("org", "ceo@exemplo.com", SEGREDO)).toBeNull();
    expect(assinarDescadastro(ORG, "ceo@exemplo.com", "curto")).toBeNull();
  });

  it("monta a URL absoluta do CRM", () => {
    expect(urlDeDescadastro("https://crm.exemplo.com/", "abc.def")).toBe(
      "https://crm.exemplo.com/resumo-ceo/descadastro?t=abc.def",
    );
  });
});
