import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn(async () => ({ data: {} })));
const permissao = vi.hoisted(() => vi.fn((_chave: string) => true));

vi.mock("@/lib/api/client", () => ({ apiClient: { post } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (chave: string) => permissao(chave),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { VoltouAEscrever } from "./VoltouAEscrever";

function tela() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <VoltouAEscrever leadId="11111111-1111-4111-8111-111111111111" pipelineId="p-1" />
    </QueryClientProvider>,
  );
}

describe("card ganho — voltou a escrever", () => {
  beforeEach(() => {
    post.mockClear();
    permissao.mockReset();
    permissao.mockImplementation((chave: string) => chave === "pipeline.move_card");
  });

  it("mostra o aviso e abre oportunidade nova pelo retomar, sem stage no corpo", async () => {
    tela();
    expect(screen.getByText("Voltou a escrever")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Abrir nova oportunidade" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(
      "/api/v1/leads/11111111-1111-4111-8111-111111111111/retomar",
      {},
    );
    expect(permissao).toHaveBeenCalledWith("pipeline.move_card");
  });

  it("quem não move card vê o aviso e não o botão", () => {
    permissao.mockReturnValue(false);
    tela();
    expect(screen.getByText("Voltou a escrever")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir nova oportunidade" })).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});
