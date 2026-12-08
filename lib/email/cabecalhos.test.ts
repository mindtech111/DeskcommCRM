import { describe, expect, it } from "vitest";

import { cabecalhosSeguros } from "./cabecalhos";

describe("cabeçalhos de e-mail", () => {
  it("mantém o List-Unsubscribe e descarta quebra de linha", () => {
    const limpos = cabecalhosSeguros({
      "List-Unsubscribe": "<https://crm.exemplo.com/resumo-ceo/descadastro?t=abc>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "X-Injecao": "valor\r\nBcc: vitima@y.com",
      "nome invalido": "x",
    });
    expect(limpos).toEqual({
      "List-Unsubscribe": "<https://crm.exemplo.com/resumo-ceo/descadastro?t=abc>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("ausência continua ausência — quem já enviava sem cabeçalho não ganha chave", () => {
    expect(cabecalhosSeguros(undefined)).toBeUndefined();
    expect(cabecalhosSeguros({})).toBeUndefined();
  });
});
