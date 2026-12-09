/**
 * O bloco «Contatos feitos ontem» do resumo comercial das 8h.
 *
 * A conta mora em `fn_contatos_feitos` (0700). Aqui só se desenha o que a
 * função devolve: pessoa da equipe e número da clínica, nunca o contato.
 */

export interface LinhaDeUsuario {
  usuario_id: string;
  nome: string;
  mensagens: number;
  contatos: number;
}

export interface LinhaDeNumero {
  sessao_id: string;
  nome: string;
  numero: string;
  mensagens: number;
  contatos: number;
}

export interface TotalDaEquipe {
  mensagens: number;
  contatos: number;
}

export interface ContatosFeitos {
  /** CRM e celular juntos. O contato alcançado pelos dois conta uma vez. */
  total: TotalDaEquipe;
  /** Só o que saiu pelo CRM (`sent_via = user`). */
  por_usuario: LinhaDeUsuario[];
  /** CRM e celular, por número conectado. */
  por_numero: LinhaDeNumero[];
}

export const CONTATOS_FEITOS_VAZIO: ContatosFeitos = {
  total: { mensagens: 0, contatos: 0 },
  por_usuario: [],
  por_numero: [],
};

function numero(valor: unknown): number {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : 0;
}

function texto(valor: unknown, reserva: string): string {
  return typeof valor === "string" && valor.trim() ? valor.trim().slice(0, 80) : reserva;
}

/** O jsonb da função, no formato que o e-mail desenha. Lixo vira lista vazia. */
export function leContatosFeitos(bruto: unknown): ContatosFeitos | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const raiz = bruto as {
    erro?: unknown;
    total?: unknown;
    por_usuario?: unknown;
    por_numero?: unknown;
  };
  if (raiz.erro) return null;
  const totalBruto =
    raiz.total && typeof raiz.total === "object" && !Array.isArray(raiz.total)
      ? (raiz.total as Partial<TotalDaEquipe>)
      : null;
  if (!totalBruto) return null;
  const usuarios = Array.isArray(raiz.por_usuario) ? raiz.por_usuario : [];
  const numeros = Array.isArray(raiz.por_numero) ? raiz.por_numero : [];
  return {
    total: {
      mensagens: numero(totalBruto.mensagens),
      contatos: numero(totalBruto.contatos),
    },
    por_usuario: usuarios.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const linha = item as Partial<LinhaDeUsuario>;
      if (typeof linha.usuario_id !== "string") return [];
      return [
        {
          usuario_id: linha.usuario_id,
          nome: texto(linha.nome, "Sem nome"),
          mensagens: numero(linha.mensagens),
          contatos: numero(linha.contatos),
        },
      ];
    }),
    por_numero: numeros.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const linha = item as Partial<LinhaDeNumero>;
      if (typeof linha.sessao_id !== "string") return [];
      return [
        {
          sessao_id: linha.sessao_id,
          nome: texto(linha.nome, "Número sem nome"),
          numero: texto(linha.numero, ""),
          mensagens: numero(linha.mensagens),
          contatos: numero(linha.contatos),
        },
      ];
    }),
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

function linhas(
  itens: Array<{ rotulo: string; mensagens: number; contatos: number }>,
  vazio: string,
  formatar: (n: number) => string,
): string {
  if (itens.length === 0) return `<tr><td style="padding:4px 0;color:#666">${esc(vazio)}</td></tr>`;
  return itens
    .map(
      (item) =>
        `<tr><td style="padding:4px 12px 4px 0">${esc(item.rotulo)}</td>` +
        `<td style="text-align:right;padding-right:12px">${formatar(item.mensagens)}</td>` +
        `<td style="text-align:right;color:#666">${formatar(item.contatos)} contatos</td></tr>`,
    )
    .join("");
}

/** HTML do bloco. Não há coluna de contato: o tipo nem carrega esse campo. */
export function htmlContatosFeitos(dados: ContatosFeitos, formatar: (n: number) => string): string {
  const pessoas = dados.por_usuario.map((linha) => ({
    rotulo: linha.nome,
    mensagens: linha.mensagens,
    contatos: linha.contatos,
  }));
  const numeros = dados.por_numero.map((linha) => ({
    rotulo:
      linha.numero && linha.numero !== linha.nome ? `${linha.nome} (${linha.numero})` : linha.nome,
    mensagens: linha.mensagens,
    contatos: linha.contatos,
  }));
  return [
    `<h3 style="font-size:14px;margin:16px 0 6px">Contatos feitos ontem</h3>`,
    `<p style="margin:0 0 8px"><strong>Total da equipe:</strong> ${formatar(dados.total.mensagens)} mensagens, ${formatar(dados.total.contatos)} contatos</p>`,
    `<p style="margin:0 0 4px;font-size:13px">Enviadas pelo CRM</p>`,
    `<table style="border-collapse:collapse">${linhas(pessoas, "Nenhuma mensagem pelo CRM.", formatar)}</table>`,
    `<p style="margin:10px 0 4px;font-size:13px">Por número (CRM e celular)</p>`,
    `<table style="border-collapse:collapse">${linhas(numeros, "Nenhuma mensagem por número.", formatar)}</table>`,
  ].join("");
}

export function textoContatosFeitos(dados: ContatosFeitos): string[] {
  const pessoas =
    dados.por_usuario.length === 0
      ? ["Enviadas pelo CRM: nenhuma"]
      : dados.por_usuario.map(
          (linha) => `- ${linha.nome}: ${linha.mensagens} mensagens, ${linha.contatos} contatos`,
        );
  const numeros =
    dados.por_numero.length === 0
      ? ["Por número (CRM e celular): nenhuma"]
      : dados.por_numero.map((linha) => {
          const rotulo =
            linha.numero && linha.numero !== linha.nome
              ? `${linha.nome} (${linha.numero})`
              : linha.nome;
          return `- ${rotulo}: ${linha.mensagens} mensagens, ${linha.contatos} contatos`;
        });
  return [
    "Contatos feitos ontem",
    `Total da equipe: ${dados.total.mensagens} mensagens, ${dados.total.contatos} contatos`,
    "Enviadas pelo CRM",
    ...pessoas,
    "Por número (CRM e celular)",
    ...numeros,
  ];
}
