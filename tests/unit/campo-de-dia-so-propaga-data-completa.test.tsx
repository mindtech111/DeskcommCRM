/**
 * O "0026" do filtro do funil. O navegador emite uma data válida a cada dígito
 * do ano (0002, 0020, 0202, 2026); nenhuma das parciais pode virar filtro nem
 * mexer no que está escrito no campo.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { CampoDeDia } from "@/components/filtros/CampoDeDia";
import { diaDoFiltro } from "@/lib/kanban/filters";

afterEach(cleanup);
const campo = (c: HTMLElement) => c.querySelector("input")!;

describe("CampoDeDia", () => {
  it("digitar o ano propaga uma vez só, com a data completa", () => {
    const onChange = vi.fn();
    const { container } = render(<CampoDeDia value={undefined} onChange={onChange} />);
    for (const v of ["0002-12-01", "0020-12-01", "0202-12-01"]) {
      fireEvent.change(campo(container), { target: { value: v } });
      expect(campo(container).value).toBe(v);
    }
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(campo(container), { target: { value: "2026-12-01" } });
    expect(onChange.mock.calls).toEqual([["2026-12-01"]]);
  });

  it("limpar o campo tira o limite", () => {
    const onChange = vi.fn();
    const { container } = render(<CampoDeDia value="2026-12-01" onChange={onChange} />);
    fireEvent.change(campo(container), { target: { value: "" } });
    expect(onChange.mock.calls).toEqual([[undefined]]);
  });

  it("adota o valor que veio de fora (atalho de mês, limpar filtros)", () => {
    const { container, rerender } = render(<CampoDeDia value="2026-12-01" onChange={vi.fn()} />);
    rerender(<CampoDeDia value="2026-11-01" onChange={vi.fn()} />);
    expect(campo(container).value).toBe("2026-11-01");
    rerender(<CampoDeDia value={undefined} onChange={vi.fn()} />);
    expect(campo(container).value).toBe("");
  });

  it("ano pela metade num link salvo vira sem limite", () => {
    expect(diaDoFiltro("0026-12-01")).toBeUndefined();
    expect(diaDoFiltro("2026-12-01")).toBe("2026-12-01");
  });
});
