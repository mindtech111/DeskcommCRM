import { describe, expect, it } from "vitest";
import type { Lead } from "@/lib/types/leads";
import {
  applyFilters,
  diaDeEntrada,
  diaDoFiltro,
  filtersFromParams,
  filtersToParams,
  periodoDoMes,
} from "@/lib/kanban/filters";

const lead = (id: string, created_at: string): Lead =>
  ({
    id,
    title: id,
    description: null,
    status: "open",
    tags: [],
    owner_user_id: null,
    owner_agent_id: null,
    expected_close_date: null,
    value_cents: 0,
    currency: null,
    lost_reason: null,
    created_at,
  }) as unknown as Lead;

// Instantes montados no fuso local, para o teste valer em qualquer máquina.
const local = (a: number, m: number, d: number, h = 12) => new Date(a, m - 1, d, h).toISOString();

describe("filtro do funil por período de entrada", () => {
  const leads = [
    lead("nov-noite", local(2026, 11, 30, 22)),
    lead("dez-1", local(2026, 12, 1, 0)),
    lead("dez-21", local(2026, 12, 21, 9)),
    lead("jan", local(2027, 1, 2)),
  ];

  it("o dia de entrada é o dia local, não o dia UTC", () => {
    expect(diaDeEntrada(leads[0]!)).toBe("2026-11-30");
  });

  it("mês inteiro, limites inclusivos", () => {
    const f = { createdFrom: "2026-12-01", createdTo: "2026-12-31" };
    expect(applyFilters(leads, f).map((l) => l.id)).toEqual(["dez-1", "dez-21"]);
  });

  it("um lado só", () => {
    expect(applyFilters(leads, { createdFrom: "2026-12-21" }).map((l) => l.id)).toEqual([
      "dez-21",
      "jan",
    ]);
    expect(applyFilters(leads, { createdTo: "2026-11-30" }).map((l) => l.id)).toEqual([
      "nov-noite",
    ]);
  });

  it("sem período, nada some", () => {
    expect(applyFilters(leads, {})).toHaveLength(4);
  });

  it("atalhos de mês, inclusive a virada de ano", () => {
    const ref = new Date(2026, 11, 21);
    expect(periodoDoMes(0, ref)).toEqual({ createdFrom: "2026-12-01", createdTo: "2026-12-31" });
    expect(periodoDoMes(-1, ref)).toEqual({ createdFrom: "2026-11-01", createdTo: "2026-11-30" });
    expect(periodoDoMes(-1, new Date(2027, 0, 5))).toEqual({
      createdFrom: "2026-12-01",
      createdTo: "2026-12-31",
    });
  });

  it("vai e volta pela URL, e lixo na URL vira sem limite", () => {
    const qs = filtersToParams({ createdFrom: "2026-12-01", createdTo: "2026-12-31" });
    expect(qs).toBe("de=2026-12-01&ate=2026-12-31");
    const volta = filtersFromParams(new URLSearchParams(qs));
    expect(volta.createdFrom).toBe("2026-12-01");
    expect(volta.createdTo).toBe("2026-12-31");
    expect(filtersFromParams(new URLSearchParams("de=ontem")).createdFrom).toBeUndefined();
    expect(diaDoFiltro("2026-12-01")).toBe("2026-12-01");
  });
});
