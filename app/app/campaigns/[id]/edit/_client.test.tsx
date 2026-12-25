// app/app/campaigns/[id]/edit/_client.test.tsx
/**
 * O AVISO DO TETO NA PRÉVIA DA EDIÇÃO (#2402, #2404).
 *
 * A mesma ponta da tela de criação, com a carga real por trás: o `truncado`
 * de `buscarCandidatos` só protege o operador se a edição — que é onde uma
 * campanha grande é conferida de novo — também mostrar o recibo.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EditarCampanha } from "./_client";

const previa = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn(),
  data: {
    total: 20_001,
    elegiveis: 500,
    excluidos: 0,
    motivos: {} as Record<string, number>,
    truncado: false,
    amostra: [] as Array<{ nome: string | null; motivo: string | null }>,
    legenda: {} as Record<string, string>,
  },
}));

const salvar = vi.hoisted(() => vi.fn(async (_corpo: Record<string, unknown>) => undefined));

const CAMPANHA: Record<string, unknown> = {
  id: "c1",
  name: "Reativação de clientes parados",
  status: "draft",
  channel_session_id: "",
  base_legal: "consent",
  lia_ref: null,
  audience_filter: { com_alguma_tag: ["vip"], limite: 100 },
  message_body: "Oi {{nome}}",
  pipeline_id: null,
  stage_id: null,
  agent_id: null,
};

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCampanha: () => ({ data: CAMPANHA, isLoading: false }),
  useEditarCampanha: () => ({ mutateAsync: salvar, isPending: false }),
  usePreviaDaAudiencia: () => previa,
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({
    data: [{ id: "oficial", display_name: "Número oficial", requires_templates: true, templates_fonte: "meta" }],
    isLoading: false,
  }),
  channelLabel: (c: { display_name?: string | null }) => c.display_name ?? "Número sem nome",
}));
vi.mock("@/hooks/campanhas/useDestinoDaCampanha", () => ({
  useFunis: () => ({ data: [], isLoading: false }),
  useEtapas: () => ({ data: [], isLoading: false }),
  useAgentesPublicados: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/channels/useTemplates", () => ({
  useTemplates: () => ({ data: { data: { templates: [] } }, isLoading: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [], isLoading: false }),
}));

const AVISO = /bateu o teto de 20\.000 negócios desta prévia/;

describe("prévia da edição de campanha: o aviso do teto de 20.000", () => {
  beforeEach(() => {
    previa.data.truncado = false;
    previa.isPending = false;
  });

  it("recorte truncado: a edição mostra o aviso", async () => {
    previa.data.truncado = true;
    render(<EditarCampanha id="c1" />);
    expect(await screen.findByText(AVISO)).toBeInTheDocument();
  });

  it("recorte inteiro: nenhum aviso", async () => {
    render(<EditarCampanha id="c1" />);
    expect(await screen.findByDisplayValue("Reativação de clientes parados")).toBeInTheDocument();
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
});

describe("salvar a edição", () => {
  beforeEach(() => salvar.mockClear());

  const salvarCom = async (mudancas: Record<string, unknown>) => {
    const antes = { ...CAMPANHA };
    Object.assign(CAMPANHA, mudancas);
    try {
      render(<EditarCampanha id="c1" />);
      await screen.findByDisplayValue("Reativação de clientes parados");
      fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
      await waitFor(() => expect(salvar).toHaveBeenCalled());
      return salvar.mock.calls[0]![0];
    } finally {
      for (const chave of Object.keys(CAMPANHA)) delete CAMPANHA[chave];
      Object.assign(CAMPANHA, antes);
    }
  };

  it("mantém os filtros que a tela não mostra: sem eles a lista cresceria em silêncio", async () => {
    const escondidos = {
      funis: ["f1"],
      etapas: ["e1"],
      excluir_quem_recebeu_modelos: ["modelo_a"],
      excluir_contatos: ["p1"],
    };
    const corpo = await salvarCom({
      channel_session_id: "oficial",
      meta_template_name: "modelo_a",
      meta_template_language: "pt_BR",
      // Só funil e etapa já é um público válido.
      audience_filter: { ...escondidos, com_alguma_tag: [], limite: 100 },
    });
    expect(corpo.audience_filter).toMatchObject(escondidos);
  });

  it("no número oficial fica um limite por dia só, o menor dos que estavam gravados", async () => {
    const corpo = await salvarCom({
      channel_session_id: "oficial",
      meta_template_name: "modelo_a",
      meta_template_language: "pt_BR",
      daily_limit: 250,
      teto_diario: 120,
      audience_filter: { com_alguma_tag: ["vip"], limite: 100, volume_diario: 80 },
    });
    expect(corpo).toMatchObject({ daily_limit: 80, teto_diario: null });
    expect((corpo.audience_filter as { volume_diario: unknown }).volume_diario).toBeNull();
  });
});
