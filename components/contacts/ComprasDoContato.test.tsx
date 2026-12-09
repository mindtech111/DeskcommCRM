import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { agregarCompras, type NegocioParaCompra } from "@/lib/contacts/compras";

import { PainelDeCompras } from "./ComprasDoContato";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const FUNIL = "11111111-1111-4111-8111-111111111111";

function negocio(
  parcial: Partial<NegocioParaCompra> & Pick<NegocioParaCompra, "id">,
): NegocioParaCompra {
  return {
    title: "Negócio",
    status: "won",
    value_cents: 0,
    currency: "BRL",
    closed_at: null,
    pipeline_id: FUNIL,
    pipeline_name: "Atendimento",
    custom_fields: {},
    ...parcial,
  };
}

function semEspacoDuro(texto: string | null | undefined): string {
  return (texto ?? "").replace(/\u00a0/g, " ");
}

describe("PainelDeCompras", () => {
  it("mostra o total, as duas compras e os 12 dias entre elas", () => {
    const resumo = agregarCompras([
      negocio({
        id: "consulta",
        title: "Consulta inicial",
        value_cents: 39_500,
        closed_at: "2026-11-13T12:00:00.000Z",
        custom_fields: { tipo_de_compra: "consulta" },
      }),
      negocio({
        id: "programa",
        title: "Programa 6 meses",
        value_cents: 1_980_000,
        closed_at: "2026-11-25T12:00:00.000Z",
        custom_fields: { tipo_de_compra: "pacote" },
        pipeline_name: "Programas",
      }),
    ]);

    render(<PainelDeCompras resumo={resumo} />);

    expect(semEspacoDuro(screen.getByTestId("compras-total").textContent)).toContain("20.195,00");
    expect(screen.getByTestId("compras-quantidade")).toHaveTextContent("2");
    expect(screen.getByTestId("compras-primeira")).toHaveTextContent("13/11/2026");
    expect(screen.getByTestId("compras-ultima")).toHaveTextContent("25/11/2026");
    expect(screen.getByTestId("compras-media")).toHaveTextContent("12 dias");
    expect(screen.getByTestId("compra-intervalo-programa")).toHaveTextContent("12 dias");
    expect(screen.getByRole("link", { name: "Consulta inicial" })).toHaveAttribute(
      "href",
      `/app/pipelines/${FUNIL}?lead=consulta`,
    );
    expect(screen.getByTestId("compra-consulta").textContent).toContain("Consulta");
    expect(screen.getByTestId("compra-programa").textContent).toContain("Pacote/Acompanhamento");
    expect(screen.getByTestId("compra-programa").textContent).toContain("Programas");
    expect(semEspacoDuro(screen.getByTestId("compra-consulta").textContent)).toContain("395,00");
    expect(screen.queryByText("Possível venda duplicada")).toBeNull();
  });

  it("contato sem compra mostra o estado vazio", () => {
    render(<PainelDeCompras resumo={agregarCompras([])} />);
    expect(screen.getByTestId("compras-vazio").textContent).toContain("Nenhuma compra registrada.");
    expect(screen.queryByTestId("compras-total")).toBeNull();
  });

  it("avisa duplicata só nas linhas do mesmo valor", () => {
    const resumo = agregarCompras([
      negocio({
        id: "a",
        title: "Consulta A",
        value_cents: 39_500,
        closed_at: "2026-11-01T00:00:00.000Z",
      }),
      negocio({
        id: "b",
        title: "Consulta B",
        value_cents: 39_500,
        closed_at: "2026-11-20T00:00:00.000Z",
      }),
      negocio({
        id: "c",
        title: "Pacote",
        value_cents: 1_980_000,
        closed_at: "2026-11-25T00:00:00.000Z",
      }),
    ]);
    render(<PainelDeCompras resumo={resumo} />);
    expect(screen.getByTestId("compra-duplicata-a")).toHaveTextContent("Possível venda duplicada");
    expect(screen.getByTestId("compra-duplicata-b")).toBeTruthy();
    expect(screen.queryByTestId("compra-duplicata-c")).toBeNull();
  });
});
