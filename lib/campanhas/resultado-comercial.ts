/**
 * Consultas e vendas DEPOIS do disparo — o que a taxa de resposta sozinha
 * não diz.
 *
 * Consulta = compromisso da agenda (`calendar_appointments`) marcado ou
 * cumprido para um contato que RECEBEU a campanha, com data de criação
 * depois do envio daquela pessoa. Cancelado e falta não entram: a campanha
 * não "gerou consulta" se a pessoa desmarcou.
 *
 * Venda = negócio GANHO do mesmo contato, fechado depois do envio. A
 * receita soma `value_cents`. Sem valor, a venda conta e a receita não
 * inventa número.
 */

export const STATUS_DE_CONSULTA_CONTADA = ["pending", "confirmed", "completed"] as const;

export interface DestinatarioEnviado {
  contact_id: string;
  sent_at: string;
}

export interface ConsultaAtribuivel {
  contact_id: string | null;
  status: string;
  created_at: string;
}

export interface VendaAtribuivel {
  contact_id: string | null;
  status: string;
  closed_at: string | null;
  value_cents: number | null;
}

export interface ResultadoComercial {
  consultas: number;
  vendas: number;
  receita_cents: number;
}

function depoisDoEnvio(quando: string, enviadoEm: string): boolean {
  const a = new Date(quando).getTime();
  const b = new Date(enviadoEm).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return a >= b;
}

export function agregarResultadoComercial(
  enviados: readonly DestinatarioEnviado[],
  consultas: readonly ConsultaAtribuivel[],
  vendas: readonly VendaAtribuivel[],
): ResultadoComercial {
  const envioPorContato = new Map<string, string>();
  for (const linha of enviados) {
    const atual = envioPorContato.get(linha.contact_id);
    if (!atual || linha.sent_at < atual) envioPorContato.set(linha.contact_id, linha.sent_at);
  }

  const consultasContadas = new Set<string>();
  let nConsultas = 0;
  for (const c of consultas) {
    if (!c.contact_id) continue;
    const enviadoEm = envioPorContato.get(c.contact_id);
    if (!enviadoEm) continue;
    if (!(STATUS_DE_CONSULTA_CONTADA as readonly string[]).includes(c.status)) continue;
    if (!depoisDoEnvio(c.created_at, enviadoEm)) continue;
    const chave = `${c.contact_id}:${c.created_at}:${c.status}`;
    if (consultasContadas.has(chave)) continue;
    consultasContadas.add(chave);
    nConsultas += 1;
  }

  let nVendas = 0;
  let receita = 0;
  for (const v of vendas) {
    if (!v.contact_id || v.status !== "won" || !v.closed_at) continue;
    const enviadoEm = envioPorContato.get(v.contact_id);
    if (!enviadoEm) continue;
    if (!depoisDoEnvio(v.closed_at, enviadoEm)) continue;
    nVendas += 1;
    receita += v.value_cents ?? 0;
  }

  return { consultas: nConsultas, vendas: nVendas, receita_cents: receita };
}
