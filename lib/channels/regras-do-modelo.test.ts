import { describe, expect, it } from "vitest";

import { traduzir } from "@/lib/i18n/dicionario";

import { cabeNoFormulario, estadoEditavel, problemasDoModelo } from "./regras-do-modelo";
import { montarComponents } from "./template-conteudo";

const corpo = (text: string, amostras?: string[]) => ({
  type: "BODY",
  text,
  ...(amostras ? { example: { body_text: [amostras] } } : {}),
});

describe("regras da Meta conferidas antes da revisão", () => {
  it("o modelo que a Meta aprovou não tem problema", () => {
    expect(problemasDoModelo([corpo("Olá! Este é um teste do novo canal de mensagens.")])).toEqual([]);
    expect(
      problemasDoModelo([
        { type: "HEADER", format: "TEXT", text: "Oi, {{1}}", example: { header_text: ["Ana"] } },
        corpo("Olá, {{1}}! Sua avaliação é dia {{2}}. Até lá.", ["Ana", "12/01"]),
        { type: "FOOTER", text: "Clínica" },
        {
          type: "BUTTONS",
          buttons: [
            { type: "QUICK_REPLY", text: "Confirmar" },
            { type: "URL", text: "Ver endereço", url: "https://exemplo.com.br/mapa" },
            { type: "PHONE_NUMBER", text: "Ligar", phone_number: "+55 11 99999-9999" },
          ],
        },
      ]),
    ).toEqual([]);
  });

  it.each([
    ["variável no começo", corpo("{{1}}, tudo bem?", ["Ana"]), /começar nem terminar/],
    ["variável no fim", corpo("Tudo bem, {{1}}", ["Ana"]), /começar nem terminar/],
    ["variáveis coladas", corpo("Oi {{1}} {{2}} tudo bem?", ["a", "b"]), /coladas/],
    ["numeração com buraco", corpo("Oi {{1}}, dia {{3}} ok", ["a", "b", "c"]), /em ordem/],
    ["sem exemplo", corpo("Oi, {{1}}, tudo bem?"), /exemplo para cada variável/],
    ["variável com nome", corpo("Oi, {{nome}}, tudo bem?"), /numeradas/],
    ["corpo longo", corpo("a".repeat(1025)), /1024/],
    ["corpo vazio", corpo("  "), /Escreva o texto/],
  ])("%s", (_nome, componente, frase) => {
    expect(problemasDoModelo([componente]).join(" ")).toMatch(frase);
    // A tela mostra no idioma de quem usa.
    for (const f of problemasDoModelo([componente])) expect(traduzir(f, "es")).not.toBe(f);
  });

  it("cabeçalho, rodapé e botões", () => {
    const com = (c: unknown) => problemasDoModelo([corpo("Olá, tudo bem?"), c]).join(" ");
    const botoes = (...b: unknown[]) => com({ type: "BUTTONS", buttons: b });
    expect(com({ type: "HEADER", format: "TEXT", text: "a".repeat(61) })).toMatch(/60/);
    expect(com({ type: "HEADER", format: "TEXT", text: "Oi *você*" })).toMatch(/formatação/);
    expect(com({ type: "HEADER", format: "TEXT", text: "Oi {{1}}" })).toMatch(/variável do cabeçalho/);
    expect(com({ type: "HEADER", format: "IMAGE" })).toMatch(/imagem/);
    expect(com({ type: "FOOTER", text: "Oi {{1}}" })).toMatch(/rodapé/);
    expect(botoes({ type: "QUICK_REPLY", text: "a".repeat(41) })).toMatch(/40/);
    expect(botoes({ type: "URL", text: "Ver", url: "exemplo.com" })).toMatch(/https/);
    expect(botoes({ type: "PHONE_NUMBER", text: "Ligar", phone_number: "123" })).toMatch(/código do país/);
    expect(
      botoes(
        { type: "QUICK_REPLY", text: "A" },
        { type: "URL", text: "B", url: "https://a.com" },
        { type: "QUICK_REPLY", text: "C" },
      ),
    ).toMatch(/juntos/);
  });

  it("semCompletar deixa a lacuna à vista em vez de inventar exemplo ou engolir botão", () => {
    const partes = montarComponents({
      body: "Oi, {{1}}, tudo bem?",
      exemplos: [],
      botoes: [{ tipo: "url", texto: "Ver" }],
      semCompletar: true,
    });
    const problemas = problemasDoModelo(partes).join(" ");
    expect(problemas).toMatch(/exemplo para cada variável/);
    expect(problemas).toMatch(/botão de link/);
  });

  it("só abre para edição o que o formulário devolve inteiro", () => {
    expect(cabeNoFormulario([corpo("Oi"), { type: "HEADER", format: "IMAGE" }], "POSITIONAL")).toBe(true);
    expect(cabeNoFormulario([corpo("Oi"), { type: "HEADER", format: "VIDEO" }], "POSITIONAL")).toBe(false);
    expect(cabeNoFormulario([corpo("Oi"), { type: "CAROUSEL", cards: [] }], "POSITIONAL")).toBe(false);
    expect(cabeNoFormulario([corpo("Oi")], "NAMED")).toBe(false);
    expect(estadoEditavel("PENDING")).toBe(false);
    expect(estadoEditavel("PAUSED")).toBe(true);
  });
});
