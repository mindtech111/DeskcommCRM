import { describe, expect, it } from "vitest";

import { agregarResultadoComercial } from "./resultado-comercial";

const ENVIADOS = [
  { contact_id: "c1", sent_at: "2026-12-10T12:00:00.000Z" },
  { contact_id: "c2", sent_at: "2026-12-10T12:00:00.000Z" },
];

describe("consultas e vendas da campanha", () => {
  it("conta consulta marcada ou cumprida depois do disparo, e ignora cancelada e anterior", () => {
    const r = agregarResultadoComercial(
      ENVIADOS,
      [
        { contact_id: "c1", status: "confirmed", created_at: "2026-12-11T10:00:00.000Z" },
        { contact_id: "c1", status: "completed", created_at: "2026-12-12T10:00:00.000Z" },
        { contact_id: "c2", status: "cancelled", created_at: "2026-12-11T10:00:00.000Z" },
        { contact_id: "c2", status: "confirmed", created_at: "2026-12-09T10:00:00.000Z" },
        { contact_id: "outro", status: "confirmed", created_at: "2026-12-11T10:00:00.000Z" },
      ],
      [],
    );
    expect(r.consultas).toBe(2);
    expect(r.vendas).toBe(0);
    expect(r.receita_cents).toBe(0);
  });

  it("conta ganho depois do disparo e soma a receita em centavos", () => {
    const r = agregarResultadoComercial(
      ENVIADOS,
      [],
      [
        {
          contact_id: "c1",
          status: "won",
          closed_at: "2026-12-15T00:00:00.000Z",
          value_cents: 15000,
        },
        {
          contact_id: "c2",
          status: "won",
          closed_at: "2026-12-16T00:00:00.000Z",
          value_cents: 5000,
        },
        {
          contact_id: "c1",
          status: "won",
          closed_at: "2026-12-01T00:00:00.000Z",
          value_cents: 99999,
        },
        {
          contact_id: "c2",
          status: "open",
          closed_at: null,
          value_cents: 1000,
        },
      ],
    );
    expect(r.vendas).toBe(2);
    expect(r.receita_cents).toBe(20000);
  });
});
