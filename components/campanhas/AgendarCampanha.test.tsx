import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useFusoDaOrg: () => "America/Sao_Paulo" }));

import { AgendarCampanha, instanteDoCampo } from "./AgendarCampanha";

describe("agendar a campanha", () => {
  it("a hora digitada é a da organização, seja qual for o relógio do computador", () => {
    expect(instanteDoCampo("2026-12-28T09:00", "America/Sao_Paulo")!.toISOString()).toBe("2026-12-28T12:00:00.000Z");
    expect(instanteDoCampo("2026-12-28T09:00", "America/Manaus")!.toISOString()).toBe("2026-12-28T13:00:00.000Z");
    expect(instanteDoCampo("", "America/Sao_Paulo")).toBeNull();
  });

  it("recusa data no passado e envia o instante certo no futuro", () => {
    const onAgendar = vi.fn();
    render(<AgendarCampanha quantos={3} enviando={false} onCancelar={vi.fn()} onAgendar={onAgendar} />);
    const campo = screen.getByLabelText("Começar em");
    fireEvent.change(campo, { target: { value: "2020-01-01T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Agendar" }));
    expect(onAgendar).not.toHaveBeenCalled();
    expect(screen.getByText("Escolha uma data e uma hora no futuro.")).toBeInTheDocument();
    fireEvent.change(campo, { target: { value: "2090-01-02T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Agendar" }));
    expect(onAgendar).toHaveBeenCalledWith("2090-01-02T12:00:00.000Z");
  });
});
