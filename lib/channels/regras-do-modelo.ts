/**
 * As regras da Meta para um modelo, conferidas ANTES do envio para revisão.
 *
 * Fonte: documentação oficial de componentes e de revisão de modelos, lida em
 * 24/12/2026. A tela e a rota usam esta mesma lista: a tela para avisar enquanto
 * se escreve, a rota para nenhuma outra porta mandar algo que já se sabe que
 * volta. O que a Meta decide por conta própria (proporção entre variáveis e
 * texto, política, texto repetido) segue vindo dela, com o motivo na tela.
 *
 * Devolve frases fixas em português: cada uma é chave do dicionário.
 */
import { LIMITE_CORPO, LIMITE_RODAPE } from "./template-conteudo";

export const LIMITE_CABECALHO = 60;
export const LIMITE_TEXTO_DO_BOTAO = 40;
export const LIMITE_LINK = 2000;

type Bruto = Record<string, unknown>;
const texto = (v: unknown): string => (typeof v === "string" ? v : "");
const lista = (v: unknown): Bruto[] => (Array.isArray(v) ? (v as Bruto[]) : []);

function numerosDasVariaveis(t: string): number[] {
  return [...t.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
}

function problemasDoCorpo(c: Bruto): string[] {
  const corpo = texto(c.text).trim();
  if (corpo === "") return ["Escreva o texto da mensagem."];
  const saida: string[] = [];
  if (corpo.length > LIMITE_CORPO) saida.push("O texto da mensagem passa de 1024 caracteres.");
  if (/^\{\{[^}]*\}\}/.test(corpo) || /\{\{[^}]*\}\}$/.test(corpo)) {
    saida.push("O texto não pode começar nem terminar com uma variável. Escreva algo antes e depois dela.");
  }
  if (/\}\}\s*\{\{/.test(corpo)) saida.push("Duas variáveis não podem ficar coladas. Escreva algo entre elas.");
  const numeros = [...new Set(numerosDasVariaveis(corpo))].sort((a, b) => a - b);
  if (numeros.some((n, i) => n !== i + 1)) {
    saida.push("Numere as variáveis em ordem, sem pular: {{1}}, {{2}}, {{3}}.");
  }
  if (numeros.length > 0) {
    const amostras = lista((c.example as Bruto | undefined)?.body_text)[0] as unknown;
    const dadas = Array.isArray(amostras) ? amostras : [];
    if (numeros.some((_, i) => texto(dadas[i]).trim() === "")) {
      saida.push("Dê um exemplo para cada variável. A Meta recusa modelo sem exemplo.");
    }
  }
  return saida;
}

function problemasDoCabecalho(c: Bruto): string[] {
  const exemplo = (c.example ?? {}) as Bruto;
  if (texto(c.format).toUpperCase() !== "TEXT") {
    return texto((exemplo.header_handle as unknown[] | undefined)?.[0]).trim() === ""
      ? ["Envie a imagem do cabeçalho."]
      : [];
  }
  const t = texto(c.text).trim();
  const saida: string[] = [];
  if (t.length > LIMITE_CABECALHO) saida.push("O cabeçalho passa de 60 caracteres.");
  if (/[*_~`]/.test(t.replace(/\{\{[^}]*\}\}/g, ""))) {
    saida.push("O cabeçalho não aceita formatação (asterisco, sublinhado, til ou crase).");
  }
  const variaveis = numerosDasVariaveis(t);
  if (variaveis.length > 1 || variaveis.some((n) => n !== 1)) {
    saida.push("O cabeçalho aceita só uma variável, a {{1}}.");
  } else if (variaveis.length === 1 && texto((exemplo.header_text as unknown[] | undefined)?.[0]).trim() === "") {
    saida.push("Dê um exemplo para a variável do cabeçalho.");
  }
  return saida;
}

function problemasDosBotoes(botoes: Bruto[]): string[] {
  const saida = new Set<string>();
  const tipos = botoes.map((b) => texto(b.type).toUpperCase());
  for (const b of botoes) {
    const tipo = texto(b.type).toUpperCase();
    const rotulo = texto(b.text).trim();
    // Copiar código e outros tipos especiais têm texto fixo da Meta.
    if (["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(tipo)) {
      if (rotulo === "") saida.add("Escreva o texto de todos os botões.");
      if (rotulo.length > LIMITE_TEXTO_DO_BOTAO) saida.add("O texto de um botão passa de 40 caracteres.");
    }
    if (tipo === "URL") {
      const url = texto(b.url).trim();
      if (!/^https?:\/\/[^\s/]+/i.test(url)) saida.add("O botão de link precisa de um endereço completo, com https://.");
      if (url.length > LIMITE_LINK) saida.add("O endereço de um botão passa de 2000 caracteres.");
      if (url.includes("{{") && !b.example) saida.add("Link com variável precisa ser criado no Gerenciador do WhatsApp.");
    }
    if (tipo === "PHONE_NUMBER" && !/^\+?\d{8,15}$/.test(texto(b.phone_number).replace(/[\s()-]/g, ""))) {
      saida.add("O botão de ligar precisa do telefone com código do país, como +5511999999999.");
    }
  }
  if (tipos.filter((t) => t === "URL").length > 2) saida.add("Use no máximo dois botões de link.");
  if (tipos.filter((t) => t === "PHONE_NUMBER").length > 1) saida.add("Use no máximo um botão de ligar.");
  // Respostas rápidas todas juntas: uma troca de grupo no máximo.
  const grupos = tipos.map((t) => t === "QUICK_REPLY");
  if (grupos.filter((g, i) => i > 0 && g !== grupos[i - 1]).length > 1) {
    saida.add("Deixe os botões de resposta rápida juntos, antes ou depois dos outros.");
  }
  return [...saida];
}

/** `traduzir` é o `t` da tela; a rota usa o dela. Sem ele, sai em português. */
export function problemasDoModelo(
  components: unknown,
  traduzir: (frase: string) => string = (frase) => frase,
): string[] {
  const partes = lista(components);
  const tipo = (c: Bruto) => texto(c.type).toUpperCase();
  const saida: string[] = [];
  const corpo = partes.find((c) => tipo(c) === "BODY");
  saida.push(...(corpo ? problemasDoCorpo(corpo) : ["Escreva o texto da mensagem."]));
  if (partes.some((c) => /\{\{\s*[^\d\s}][^}]*\}\}/.test(texto(c.text)))) {
    saida.push("Use variáveis numeradas, como {{1}}. O nome do contato entra depois, na campanha.");
  }
  for (const c of partes) {
    if (tipo(c) === "HEADER") saida.push(...problemasDoCabecalho(c));
    if (tipo(c) === "FOOTER") {
      if (texto(c.text).trim().length > LIMITE_RODAPE) saida.push("O rodapé passa de 60 caracteres.");
      if (texto(c.text).includes("{{")) saida.push("O rodapé não aceita variável.");
    }
    if (tipo(c) === "BUTTONS") saida.push(...problemasDosBotoes(lista(c.buttons)));
  }
  return [...new Set(saida)].map((frase) => traduzir(frase));
}

/**
 * O formulário do CRM dá conta deste modelo sem perder nada?
 *
 * Editar na Meta SUBSTITUI o modelo inteiro: o que o formulário não conhece
 * (carrossel, vídeo, copiar código, quarto botão) sumiria ao salvar.
 */
export function cabeNoFormulario(components: unknown, parameterFormat: string): boolean {
  if (parameterFormat === "NAMED") return false;
  return lista(components).every((c) => {
    const tipo = texto(c.type).toUpperCase();
    if (tipo === "BODY" || tipo === "FOOTER") return true;
    if (tipo === "HEADER") return ["TEXT", "IMAGE"].includes(texto(c.format).toUpperCase());
    if (tipo !== "BUTTONS") return false;
    const botoes = lista(c.buttons);
    return (
      botoes.length <= 3 &&
      botoes.every(
        (b) =>
          ["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(texto(b.type).toUpperCase()) &&
          !texto(b.url).includes("{{"),
      )
    );
  });
}

/** A Meta só aceita edição nestes três estados. */
export function estadoEditavel(status: string): boolean {
  return ["APPROVED", "REJECTED", "PAUSED"].includes(status);
}
