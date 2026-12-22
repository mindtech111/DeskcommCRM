/**
 * "Aplicar plano" no negócio: a pessoa escolhe, em vez de a sequência nascer em
 * todo lead. A regra mora em `lib/tarefas/plano.test.ts`; aqui, a porta (papel,
 * visibilidade do negócio, recusa legível) e o botão.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/v1/leads/[id]/task-plan/route";
import { AplicarPlano } from "@/components/kanban/AplicarPlano";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { aplicarPlanoDeTarefas } from "@/lib/tarefas/plano";

const { get, post, toast } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: { info: vi.fn(), success: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post } }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/tarefas/plano", () => ({ aplicarPlanoDeTarefas: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const EU = "11111111-1111-4111-8111-111111111111";
const LEAD = "44444444-4444-4444-8444-444444444444";

const filtros: unknown[][] = [];
function negocioVisivel(sim: boolean) {
  const cadeia = {
    select: () => cadeia,
    eq: (...args: unknown[]) => {
      filtros.push(args);
      return cadeia;
    },
    maybeSingle: async () => ({ data: sim ? { id: LEAD } : null, error: null }),
  };
  vi.mocked(createClient).mockResolvedValue({ from: () => cadeia } as never);
}
const chamar = (corpo: unknown, id = LEAD) =>
  POST(
    new NextRequest("http://local/x", { method: "POST", body: JSON.stringify(corpo) }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  filtros.length = 0;
  negocioVisivel(true);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: EU, idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as never);
});

describe("POST /api/v1/leads/[id]/task-plan", () => {
  it("aplica com quem apertou como autor, na organização da sessão", async () => {
    vi.mocked(aplicarPlanoDeTarefas).mockResolvedValue({
      ok: true,
      ja_aplicado: false,
      tarefa_ids: ["a", "b"],
    });
    const res = await chamar({ plano_id: "cadencia" });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ ja_aplicado: false, tarefas: 2 });
    expect(filtros).toContainEqual(["organization_id", ORG]);
    expect(vi.mocked(aplicarPlanoDeTarefas).mock.calls[0]?.[1]).toMatchObject({
      organizationId: ORG,
      leadId: LEAD,
      planoId: "cadencia",
      porUsuario: EU,
    });
  });

  it("negócio que o usuário não enxerga é 404, e nada é aplicado", async () => {
    negocioVisivel(false);
    expect((await chamar({ plano_id: "cadencia" })).status).toBe(404);
    expect(aplicarPlanoDeTarefas).not.toHaveBeenCalled();
  });

  it("exige `agent`, e a recusa do papel para tudo", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "não", 403),
    } as never);
    expect((await chamar({ plano_id: "cadencia" })).status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(aplicarPlanoDeTarefas).not.toHaveBeenCalled();
  });

  it("corpo ou id inválido é 422", async () => {
    expect((await chamar({})).status).toBe(422);
    expect((await chamar({ plano_id: "x" }, "nao-e-uuid")).status).toBe(422);
  });

  it("recusa de configuração diz o que fazer; falha de infra é 500", async () => {
    vi.mocked(aplicarPlanoDeTarefas).mockResolvedValueOnce({ ok: false, codigo: "sem_dono" });
    const semDono = await chamar({ plano_id: "cadencia" });
    expect(semDono.status).toBe(422);
    expect((await semDono.json()).error.message).toContain("Defina um responsável");

    vi.mocked(aplicarPlanoDeTarefas).mockResolvedValueOnce({ ok: false, codigo: "falha" });
    expect((await chamar({ plano_id: "cadencia" })).status).toBe(500);
  });
});

describe("AplicarPlano", () => {
  const abrir = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AplicarPlano leadId={LEAD} aberto />
      </QueryClientProvider>,
    );
  const PLANO = { id: "cadencia", nome: "Cadência SDR", passos: [{}, {}, {}] };

  it("lista os planos, aplica o escolhido e conta as tarefas criadas", async () => {
    get.mockResolvedValue({ data: { planos: [PLANO] } });
    post.mockResolvedValue({ data: { ja_aplicado: false, tarefas: 3 } });
    abrir();
    await userEvent.click(await screen.findByRole("button", { name: "Aplicar plano" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Cadência SDR · 3 tarefas" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("3 tarefas criadas."));
    expect(post).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/task-plan`, { plano_id: "cadencia" });
  });

  it("plano ainda aberto avisa, sem dizer que criou", async () => {
    get.mockResolvedValue({ data: { planos: [PLANO] } });
    post.mockResolvedValue({ data: { ja_aplicado: true, tarefas: 0 } });
    abrir();
    await userEvent.click(await screen.findByRole("button", { name: "Aplicar plano" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Cadência SDR/ }));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("sem plano cadastrado, não desenha nada", async () => {
    get.mockResolvedValue({ data: { planos: [] } });
    const { container } = abrir();
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
