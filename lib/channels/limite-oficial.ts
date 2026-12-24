/**
 * Quantas pessoas a conta oficial ainda pode chamar nas últimas 24 horas.
 *
 * O limite da Meta não é por campanha nem por dia do calendário: conta pessoas
 * diferentes que receberam modelo nas últimas 24 horas CORRIDAS, somando todos
 * os números do portfólio. Aqui somam todos os números oficiais da organização
 * e também os modelos enviados pela conversa. O que sai por OUTRO sistema no
 * mesmo portfólio não é visível daqui; se passar, a recusa vem da Meta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { CHANNEL_PROVIDER_META } from "./capabilities";
import type { ConsultaSql } from "./linha-do-espelho";
import { qualidadeDosNumerosOficiais } from "./qualidade-dos-numeros";

/** O nível de um portfólio novo. Vale também quando não dá para ler o nível. */
export const LIMITE_DE_CONTA_NOVA = 250;

const DIA_MS = 24 * 60 * 60 * 1000;
const VALIDADE_DO_NIVEL_MS = 10 * 60 * 1000;

/**
 * `TIER_250`, `TIER_2K`, `TIER_UNLIMITED` → pessoas por 24 h. `null` = sem
 * limite; `undefined` = não reconhecido (quem chama usa o de conta nova).
 */
export function limiteDaConta(nivel: string | null | undefined): number | null | undefined {
  const texto = (nivel ?? "").toUpperCase();
  const m = texto.match(/^TIER_(\d+)(K?)$/);
  if (m) return Number(m[1]) * (m[2] ? 1000 : 1);
  return texto === "TIER_UNLIMITED" ? null : undefined;
}

const niveis = new Map<string, { limite: number | null; ate: number }>();

/** Só para teste. */
export function esquecerNiveis(): void {
  niveis.clear();
}

async function limiteAtual(
  admin: SupabaseClient,
  organizationId: string,
  sessionId: string,
  agora: Date,
): Promise<number | null> {
  const guardado = niveis.get(sessionId);
  if (guardado && guardado.ate > agora.getTime()) return guardado.limite;
  const lidos = await qualidadeDosNumerosOficiais(admin, organizationId).catch(() => []);
  const lido = limiteDaConta(lidos.find((n) => n.channel_session_id === sessionId)?.limite);
  // Nível não lido usa o de conta nova: mandar de menos se corrige sozinho na
  // próxima leitura, mandar de mais gasta a reputação do número.
  const limite = lido === undefined ? LIMITE_DE_CONTA_NOVA : lido;
  niveis.set(sessionId, { limite, ate: agora.getTime() + VALIDADE_DO_NIVEL_MS });
  return limite;
}

export interface FolgaDaConta {
  /** `null` = sem limite, ou canal que não tem esta regra. */
  limite: number | null;
  usadas: number;
  /** Quando a primeira pessoa sai da conta das 24 horas. `null` = há folga. */
  liberaEm: Date | null;
}

export async function folgaDaContaOficial(
  admin: SupabaseClient,
  pool: ConsultaSql,
  entrada: { organizationId: string; channelSessionId: string; provider: string | null | undefined; agora: Date },
): Promise<FolgaDaConta> {
  if (entrada.provider !== CHANNEL_PROVIDER_META) return { limite: null, usadas: 0, liberaEm: null };
  const limite = await limiteAtual(admin, entrada.organizationId, entrada.channelSessionId, entrada.agora);
  if (limite === null) return { limite, usadas: 0, liberaEm: null };

  const { rows } = await pool.query<{ pessoas: string | number; primeira: Date | string | null }>(
    `select count(*) as pessoas, min(ultima) as primeira
       from (select m.contact_id, max(m.created_at) as ultima
               from messages m
               join channel_sessions s
                 on s.id = m.channel_session_id and s.organization_id = m.organization_id
              where m.organization_id = $1
                and s.provider = $2
                and m.direction = 'outbound'
                and m.type = 'template'
                and m.status <> 'failed'
                and m.created_at > $3
              group by m.contact_id) p`,
    [entrada.organizationId, CHANNEL_PROVIDER_META, new Date(entrada.agora.getTime() - DIA_MS)],
  );
  const usadas = Number(rows[0]?.pessoas ?? 0);
  if (usadas < limite) return { limite, usadas, liberaEm: null };
  const primeira = rows[0]?.primeira ? new Date(rows[0].primeira) : entrada.agora;
  return { limite, usadas, liberaEm: new Date(primeira.getTime() + DIA_MS + 60_000) };
}
