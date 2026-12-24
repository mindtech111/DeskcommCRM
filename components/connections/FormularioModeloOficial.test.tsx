import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TemplateView } from "@/hooks/channels/useTemplates";

import { FormularioModeloOficial } from "./FormularioModeloOficial";

const escrever = (rotulo: string, valor: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });
const enviar = () => screen.getByRole("button", { name: /Enviar para revisão|Salvar edição/ }) as HTMLButtonElement;

describe("formulário do modelo oficial", () => {
  const onSalvar = vi.fn();
  beforeEach(() => onSalvar.mockClear());

  it("só envia com categoria escolhida e dentro das regras, e manda tudo que foi escrito", () => {
    render(<FormularioModeloOficial salvando={false} onSalvar={onSalvar} />);
    escrever("Nome do modelo", "Convite de Janeiro");
    escrever("Corpo do modelo", "Olá, {{1}}");
    expect(enviar().disabled).toBe(true);
    expect(screen.getByTestId("problemas-do-modelo").textContent).toMatch(/começar nem terminar/);

    escrever("Corpo do modelo", "Olá, {{1}}, temos um convite para você.");
    escrever("Exemplo do valor 1", "Ana");
    expect(screen.queryByTestId("problemas-do-modelo")).toBeNull();
    expect(enviar().disabled).toBe(true);
    escrever("Categoria", "MARKETING");
    escrever("Rodapé", "Clínica");
    fireEvent.click(screen.getByRole("button", { name: /Adicionar botão/ }));
    escrever("Texto do botão 1", "Quero saber mais");
    fireEvent.click(enviar());

    expect(onSalvar).toHaveBeenCalledWith({
      name: "convite_de_janeiro",
      language: "pt_BR",
      category: "MARKETING",
      imagemUrl: null,
      components: [
        {
          type: "BODY",
          text: "Olá, {{1}}, temos um convite para você.",
          example: { body_text: [["Ana"]] },
        },
        { type: "FOOTER", text: "Clínica" },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Quero saber mais" }] },
      ],
    });
  });

  it("editar só o texto mantém rodapé e botões, que a Meta apagaria se faltassem", () => {
    const modelo = {
      name: "aviso",
      language: "pt_BR",
      category: "UTILITY",
      components: [
        { type: "BODY", text: "Texto antigo do aviso." },
        { type: "FOOTER", text: "Clínica" },
        { type: "BUTTONS", buttons: [{ type: "URL", text: "Ver", url: "https://exemplo.com.br" }] },
      ],
    } as unknown as TemplateView;
    render(<FormularioModeloOficial modelo={modelo} salvando={false} onSalvar={onSalvar} />);
    escrever("Corpo do modelo", "Texto novo do aviso.");
    fireEvent.click(enviar());
    expect(onSalvar.mock.calls[0]![0].components).toEqual([
      { type: "BODY", text: "Texto novo do aviso." },
      { type: "FOOTER", text: "Clínica" },
      { type: "BUTTONS", buttons: [{ type: "URL", text: "Ver", url: "https://exemplo.com.br" }] },
    ]);
  });

  it("modelo com imagem pede a imagem de novo antes de salvar", () => {
    const modelo = {
      name: "promo",
      language: "pt_BR",
      category: "MARKETING",
      components: [
        { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://x"] } },
        { type: "BODY", text: "Texto da promoção." },
      ],
    } as unknown as TemplateView;
    render(<FormularioModeloOficial modelo={modelo} salvando={false} onSalvar={onSalvar} />);
    expect(screen.getByTestId("problemas-do-modelo").textContent).toMatch(/imagem do cabeçalho/);
    expect(enviar().disabled).toBe(true);
  });
});
