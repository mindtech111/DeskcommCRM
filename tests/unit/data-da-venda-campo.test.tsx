import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { CampoDataDaVenda } from "@/components/kanban/CampoDataDaVenda";

const AGORA = new Date("2026-12-09T15:00:00.000Z");
const FUSO = "America/Sao_Paulo";

describe("CampoDataDaVenda", () => {
  it("mostra o dia e avisa quando ele cai no mês anterior", () => {
    render(<CampoDataDaVenda value="2026-11-25" onChange={vi.fn()} fuso={FUSO} agora={AGORA} />);

    const campo = screen.getByLabelText("Data da venda");
    expect(campo).toHaveValue("2026-11-25");
    expect(campo).toHaveAttribute("max", "2026-12-09");
    expect(campo).toHaveAttribute("min", "2026-11-01");
    expect(
      screen.getByText("Esta venda vai contar no mês anterior e alterar números já reportados."),
    ).toBeInTheDocument();
  });

  it("o mês corrente não avisa", () => {
    render(<CampoDataDaVenda value="2026-12-09" onChange={vi.fn()} fuso={FUSO} agora={AGORA} />);

    expect(screen.queryByText(/mês anterior/)).not.toBeInTheDocument();
  });

  it("para quem não é gerente o campo é só leitura", () => {
    const mudou = vi.fn();
    render(
      <CampoDataDaVenda value="2026-11-25" onChange={mudou} fuso={FUSO} agora={AGORA} readOnly />,
    );

    const campo = screen.getByLabelText("Data da venda");
    expect(campo).toBeDisabled();
    fireEvent.change(campo, { target: { value: "2026-12-01" } });
    expect(mudou).not.toHaveBeenCalled();
  });
});
