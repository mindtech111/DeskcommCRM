/**
 * Campanhas do dashboard comercial: junta os leads do período (por `ad_id`,
 * vindo de `fn_painel_comercial_v2`) ao gasto por anúncio lido da Meta, e
 * agrupa por CAMPANHA — que é o nível em que a gestão decide verba.
 *
 * Puro (sem rede) para ser testável; a leitura da Meta fica em
 * `lerGastoComCache`, com cache curto em memória para a tela não gastar cota a
 * cada refetch de 2 minutos.
 */
import { lerGastoPorAnuncio, type GastoDoAnuncio } from "@/lib/plataformas-de-anuncio/meta/insights";

export interface LinhaPorAnuncioId {
  ad_id: string;
  anuncio: string | null;
  leads: number;
  agendamentos: number | null;
  vendas: number;
  valor_cents: number;
}

export interface LinhaRotulada {
  anuncio: string;
  canal: string;
  leads: number;
  agendamentos: number | null;
  vendas: number;
  valor_cents: number;
}

export interface CampanhaDoDashboard {
  chave: string;
  nome: string;
  canal: string;
  leads: number;
  agendamentos: number | null;
  vendas: number;
  valor_cents: number;
  /** Gasto do período na Meta; nulo = não medido (canal sem gasto ligado). */
  investido_cents: number | null;
}

const somaNula = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

export function montarCampanhas(
  porAnuncioId: LinhaPorAnuncioId[],
  rotuladas: LinhaRotulada[],
  gastos: GastoDoAnuncio[] | null,
): CampanhaDoDashboard[] {
  const campanhaDoAnuncio = new Map<string, { id: string; nome: string }>();
  const investido = new Map<string, number>();
  for (const g of gastos ?? []) {
    if (!g.campaign_id) continue;
    if (g.ad_id) campanhaDoAnuncio.set(g.ad_id, { id: g.campaign_id, nome: g.campaign_name ?? g.campaign_id });
    const cents = Math.round(Number(g.spend ?? 0) * 100);
    if (Number.isFinite(cents)) investido.set(g.campaign_id, (investido.get(g.campaign_id) ?? 0) + cents);
  }

  const saida = new Map<string, CampanhaDoDashboard>();
  const acumular = (chave: string, base: Omit<CampanhaDoDashboard, "leads" | "agendamentos" | "vendas" | "valor_cents">, l: LinhaPorAnuncioId | LinhaRotulada) => {
    const atual = saida.get(chave) ?? { ...base, leads: 0, agendamentos: null, vendas: 0, valor_cents: 0 };
    atual.leads += l.leads;
    atual.agendamentos = somaNula(atual.agendamentos, l.agendamentos);
    atual.vendas += l.vendas;
    atual.valor_cents += l.valor_cents;
    saida.set(chave, atual);
  };

  for (const l of porAnuncioId) {
    const c = campanhaDoAnuncio.get(l.ad_id);
    if (c) {
      acumular(`meta:${c.id}`, { chave: `meta:${c.id}`, nome: c.nome, canal: "Meta Ads", investido_cents: investido.get(c.id) ?? 0 }, l);
    } else {
      const nome = (l.anuncio ?? `Anúncio ${l.ad_id}`).replace(/^Anúncio: /, "");
      acumular(`anuncio:${nome}`, { chave: `anuncio:${nome}`, nome, canal: "Meta Ads", investido_cents: null }, l);
    }
  }

  // Campanhas com gasto no período e nenhum lead: aparecem (é dinheiro gasto).
  if (gastos) {
    const nomes = new Map<string, string>();
    for (const g of gastos) if (g.campaign_id) nomes.set(g.campaign_id, g.campaign_name ?? g.campaign_id);
    for (const [id, cents] of investido) {
      const chave = `meta:${id}`;
      if (!saida.has(chave) && cents > 0) {
        saida.set(chave, {
          chave,
          nome: nomes.get(id) ?? id,
          canal: "Meta Ads",
          leads: 0,
          agendamentos: 0,
          vendas: 0,
          valor_cents: 0,
          investido_cents: cents,
        });
      }
    }
  }

  // Os outros canais (UTM, disparos): rótulo da 0694, sem gasto ligado.
  for (const r of rotuladas) {
    if (r.canal === "Meta Ads") continue;
    acumular(`rotulo:${r.anuncio}`, { chave: `rotulo:${r.anuncio}`, nome: r.anuncio.replace(/^Anúncio: /, ""), canal: r.canal, investido_cents: null }, r);
  }

  return [...saida.values()].sort(
    (a, b) => b.valor_cents - a.valor_cents || b.leads - a.leads || (b.investido_cents ?? 0) - (a.investido_cents ?? 0),
  );
}

const TEMAS: Array<[RegExp, string]> = [
  [/tricolog|capilar|cabel/i, "Tricologia"],
  [/nutrolog/i, "Nutrologia"],
  [/lipedema/i, "Lipedema"],
  [/emagrec|metab/i, "Emagrecimento"],
  [/\bspa\b|relax|massag/i, "SPA"],
  [/soro/i, "Soroterapia"],
  [/hormon|endocrin/i, "Saúde hormonal"],
  [/longevidade|performance/i, "Longevidade"],
];

/** Interesse inferido do tema da campanha ou do título do anúncio de origem. */
export function interesseDaOrigem(...textos: Array<string | null | undefined>): string | null {
  for (const t of textos) {
    if (!t) continue;
    for (const [re, tema] of TEMAS) if (re.test(t)) return tema;
  }
  return null;
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { em: number; dados: GastoDoAnuncio[] }>();

export async function lerGastoComCache(
  chaveOrg: string,
  token: string,
  conta: string,
  de: string,
  ate: string,
): Promise<{ ok: true; dados: GastoDoAnuncio[] } | { ok: false; falha: string }> {
  const chave = `${chaveOrg}|${conta}|${de}|${ate}`;
  const hit = cache.get(chave);
  if (hit && Date.now() - hit.em < CACHE_MS) return { ok: true, dados: hit.dados };
  const r = await lerGastoPorAnuncio(token, conta, de, ate);
  if (!r.ok) return { ok: false, falha: r.falha };
  cache.set(chave, { em: Date.now(), dados: r.dados });
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  return { ok: true, dados: r.dados };
}
