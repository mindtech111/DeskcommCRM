import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const papel = vi.hoisted(() => ({ role: "agent" as string, admin: false }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({
    orgId: "org-1",
    currency: "BRL",
    timezone: "America/Sao_Paulo",
    role: papel.role,
  }),
  useAuth: () => ({
    user: { is_platform_admin: papel.admin, support: null },
    activeOrg: { orgId: "org-1", role: papel.role, timezone: "America/Sao_Paulo" },
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
const api = vi.hoisted(() => ({
  get: vi.fn(async () => ({ data: [] })),
  post: vi.fn(async () => ({ data: {} })),
  patch: vi.fn(async (_url: string, _body: Record<string, unknown>) => ({ data: {} })),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LeadFieldsForm } from "@/components/kanban/LeadFieldsForm";
import type { Lead } from "@/lib/types/leads";

const GANHO = {
  id: "l-1",
  title: "Pacote Lisboa",
  description: null,
  value_cents: 15000,
  currency: "BRL",
  tags: [],
  expected_close_date: null,
  custom_fields: {},
  status: "won",
  closed_at: "2026-11-25T15:00:00.000Z",
} as unknown as Lead;

function montar(lead: Lead = GANHO) {
  const c = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={c}>
      <LeadFieldsForm lead={lead} pipelineId="p-1" />
    </QueryClientProvider>,
  );
}

describe("Data da venda no formulário do negócio", () => {
  it("negócio aberto não mostra o campo", () => {
    papel.role = "manager";
    montar({ ...GANHO, status: "open", closed_at: null } as Lead);
    expect(screen.queryByLabelText("Data da venda")).not.toBeInTheDocument();
  });

  it("agente vê a data e não edita", () => {
    papel.role = "agent";
    papel.admin = false;
    montar();
    const campo = screen.getByLabelText("Data da venda");
    expect(campo).toHaveValue("2026-11-25");
    expect(campo).toBeDisabled();
  });

  it("gerente edita e o salvamento manda data_venda", async () => {
    papel.role = "manager";
    papel.admin = false;
    api.patch.mockClear();
    montar();
    const campo = screen.getByLabelText("Data da venda");
    expect(campo).toBeEnabled();
    fireEvent.change(campo, { target: { value: "2026-12-01" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls.at(-1)?.[1]).toMatchObject({ data_venda: "2026-12-01" });
  });

  it("salvar sem mexer na data não reenvia data_venda", async () => {
    papel.role = "manager";
    api.patch.mockClear();
    montar();
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls.at(-1)?.[1]).not.toHaveProperty("data_venda");
  });
});
