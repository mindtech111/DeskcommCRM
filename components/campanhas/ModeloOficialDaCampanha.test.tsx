import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const modelo = vi.hoisted(() => ({
  name: "boas_festas",
  language: "pt_BR",
  status: "APPROVED",
  category: "MARKETING",
  slots: [
    { key: "1", expects: "image", onde: "cabeçalho", valueKey: "header:1" },
    { key: "1", expects: "text", onde: "corpo", valueKey: "1" },
  ],
  previews: [],
  savedValues: {},
  components: [
    { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://exemplo.test/a.png"] } },
    { type: "BODY", text: "Olá, {{1}}! Boas festas.", example: { body_text: [["Ana"]] } },
    { type: "FOOTER", text: "Responda SAIR para não receber" },
    { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Quero agendar" }] },
  ],
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/channels/useTemplates", () => ({
  useTemplates: () => ({ data: { data: { templates: [modelo] } }, isLoading: false }),
}));

import { ModeloOficialDaCampanha } from "./ModeloOficialDaCampanha";

const mostrar = (valores: Record<string, string>) =>
  render(
    <ModeloOficialDaCampanha
      fonte={"meta" as never}
      nome="boas_festas"
      idioma="pt_BR"
      valores={valores}
      onNome={vi.fn()}
      onValor={vi.fn()}
    />,
  );

describe("prévia da mensagem ao montar a campanha", () => {
  beforeEach(() => vi.clearAllMocks());

  it("mostra texto, rodapé, botão e imagem como a pessoa recebe", () => {
    mostrar({ "header:1": "https://exemplo.test/foto.png", "1": "{{primeiro_nome}}" });
    const previa = screen.getByTestId("previa-da-campanha");
    expect(previa).toHaveTextContent("Olá, Maria! Boas festas.");
    expect(previa).toHaveTextContent("Responda SAIR para não receber");
    expect(previa).toHaveTextContent("Quero agendar");
    expect(previa.querySelector("img")?.getAttribute("src")).toBe("https://exemplo.test/foto.png");
  });

  it("campo vazio e imagem sem link aparecem como pendência, e não como texto do modelo", () => {
    mostrar({});
    const previa = screen.getByTestId("previa-da-campanha");
    expect(previa).toHaveTextContent("Olá, [preencher 1]!");
    expect(previa).toHaveTextContent("[Imagem: falta o link]");
    expect(previa.querySelector("img")).toBeNull();
  });
});
