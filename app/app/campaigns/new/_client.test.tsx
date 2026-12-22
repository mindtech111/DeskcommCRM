// app/app/campaigns/new/_client.test.tsx
/**
 * O AVISO DO TETO NA PRÉVIA (#2402, #2404).
 *
 * `buscarCandidatos` devolve `truncado` quando o recorte bate o teto de 20.000
 * linhas de negócio; a tela é o ÚNICO lugar onde esse recibo vira informação
 * para o operador. Sem este teste o campo viaja do banco até aqui sem ninguém
 * conferir a última ponta — e a prévia volta a cortar calada.
 */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NovaCampanha } from "./_client";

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

const url = vi.hoisted(() => ({ params: new URLSearchParams() }));
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/campanhas/useRelatorioDeCampanhas", () => ({
  useRelatorioDeCampanhas: () => ({ data: [], isLoading: false }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => url.params,
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCriarCampanha: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviaDaAudiencia: () => previa,
  // A lista de campanhas anteriores alimenta "Copiar o público de uma campanha".
  useCampanhas: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [], isLoading: false }),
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

describe("prévia da nova campanha: o aviso do teto de 20.000", () => {
  beforeEach(() => {
    previa.data.truncado = false;
    previa.isPending = false;
  });

  it("recorte truncado: o operador VÊ o aviso na prévia", () => {
    previa.data.truncado = true;
    render(<NovaCampanha />);
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("recorte inteiro: nenhum aviso — o campo não vira ruído", () => {
    render(<NovaCampanha />);
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
});

describe("aplicar a segmentação de uma campanha importada", () => {
  it("lê o histórico, e não a campanha do CRM, e preenche o público", async () => {
    url.params = new URLSearchParams("copiar_importada=abc");
    api.get.mockResolvedValue({
      data: {
        audience_filter: {
          limite: 250,
          selecao_aleatoria: true,
          excluir_quem_recebeu_modelos: ["ja_imaginou"],
          min_dias_desde_ultima_campanha: 14,
          min_dias_desde_ultima_compra: 21,
        },
      },
    });
    render(<NovaCampanha />);
    expect(await screen.findByDisplayValue("ja_imaginou")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/api/v1/campaigns/imported/abc");
    expect(screen.getByLabelText("Mínimo de dias desde a última campanha")).toHaveValue(14);
    expect(screen.getByLabelText("Mínimo de dias desde a última compra")).toHaveValue(21);
    expect(screen.getByLabelText("Máximo de contatos nesta campanha")).toHaveValue(250);
    url.params = new URLSearchParams();
  });
});
