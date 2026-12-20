import { describe, expect, it } from "vitest";

import { mapHeader, mapLinha } from "@/lib/contacts/csv";

import { compraDentroDaJanela, compraMaisRecente } from "./compra-recente";

const AGORA = new Date("2026-12-20T12:00:00.000Z");

describe("última compra para o filtro da campanha", () => {
  it("vence a data mais recente entre ganho do CRM e last_purchase_at do contato", () => {
    const ultima = compraMaisRecente(
      ["2026-11-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z"],
      "2026-12-10T00:00:00.000Z",
    );
    expect(ultima?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
  });

  it("só o ganho do CRM, sem last_purchase_at, ainda conta", () => {
    const ultima = compraMaisRecente(["2026-12-15T00:00:00.000Z"], null);
    expect(compraDentroDaJanela(ultima, 30, AGORA)).toBe(true);
  });

  it("só last_purchase_at, sem ganho no funil da clínica, ainda exclui quem comprou há pouco", () => {
    const ultima = compraMaisRecente([], "2026-12-18T00:00:00.000Z");
    expect(compraDentroDaJanela(ultima, 7, AGORA)).toBe(true);
    expect(compraDentroDaJanela(ultima, 1, AGORA)).toBe(false);
  });

  it("quem nunca comprou não tem data e entra no recorte", () => {
    expect(compraMaisRecente([], null)).toBeNull();
    expect(compraDentroDaJanela(null, 30, AGORA)).toBe(false);
  });
});

describe("CSV importa a data da última compra", () => {
  it.each(["ultima_compra", "data_ultima_compra", "last_purchase_at"] as const)(
    "reconhece a coluna %s",
    (coluna) => {
      const { indices, motivo } = mapHeader(["nome", "telefone", coluna]);
      expect(motivo).toBeNull();
      expect(indices.last_purchase_at).toBe(2);
      const { contato, motivo: motivoLinha } = mapLinha(
        ["Ana", "+5511999998888", "15/12/2026"],
        indices,
      );
      expect(motivoLinha).toBeNull();
      expect(contato.last_purchase_at).toBe("2026-12-15");
    },
  );
});
