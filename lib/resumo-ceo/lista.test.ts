import { describe, expect, it } from "vitest";

import { emailsValidos, semEsteEmail } from "./lista";

describe("lista do resumo do CEO", () => {
  it("lista vazia, nula ou só com lixo não tem destinatário", () => {
    expect(emailsValidos([])).toEqual([]);
    expect(emailsValidos(null)).toEqual([]);
    expect(emailsValidos(["nao-e-email", " ", "sem-arroba"])).toEqual([]);
  });

  it("tira o e-mail sem distinguir maiúsculas e preserva o resto", () => {
    expect(semEsteEmail(["Ana@Clinica.com", "b@x.com"], "ana@clinica.com")).toEqual(["b@x.com"]);
    expect(semEsteEmail(["a@x.com"], "outro@x.com")).toEqual(["a@x.com"]);
    expect(semEsteEmail([], "a@x.com")).toEqual([]);
    expect(semEsteEmail(null, "a@x.com")).toEqual([]);
  });
});
