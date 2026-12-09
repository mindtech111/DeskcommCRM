/**
 * Histórico de compras de um contato — leitura dos negócios JÁ GANHOS.
 *
 * A clínica (e qualquer operação que fecha a venda como negócio ganho) grava
 * cada compra como um `crm_leads` com `status = 'won'`, `value_cents` e
 * `closed_at` na data da venda. Esta função só lê esse recorte: não move
 * etapa, não emite evento e não entra na conta do painel comercial nem do
 * resumo do CEO — esses continuam nas funções de métrica do banco.
 *
 * O tipo da compra mora no `custom_fields` do negócio. A definição é a do
 * funil (`crm_pipelines.settings.fields`), a mesma que o dossiê já edita.
 * Sem migration: quem administra acrescenta o campo pelo botão do funil
 * (`garantirTipoDeCompra`) e salva. Sem o campo, a lista segue inteira e a
 * coluna de tipo fica vazia.
 */
import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import { customFieldSchema, type CustomFieldDef } from "@/lib/schemas/settings";

export const CHAVE_TIPO_DE_COMPRA = "tipo_de_compra";

/** Dois ganhos com o mesmo valor dentro desta janela (dias de calendário, inclusive). */
export const JANELA_DE_DUPLICATA_DIAS = 60;

/** Teto da lista. Acima disso a rota avisa e os totais são só do que coube. */
export const LIMITE_DE_COMPRAS = 1000;

export const OPCOES_TIPO_DE_COMPRA = [
  { value: "consulta", label: "Consulta" },
  { value: "exame", label: "Exame" },
  { value: "pacote", label: "Pacote/Acompanhamento" },
  { value: "soroterapia", label: "Soroterapia/Injetável" },
  { value: "outro", label: "Outro" },
] as const;

const ROTULO_PELO_VALOR = new Map<string, string>(
  OPCOES_TIPO_DE_COMPRA.map((o) => [o.value, o.label]),
);

/** A definição pronta para gravar em `pipelines.settings.fields`. */
export function definicaoTipoDeCompra(): CustomFieldDef {
  const definicao: CustomFieldDef = {
    key: CHAVE_TIPO_DE_COMPRA,
    label: "Tipo de compra",
    type: "select",
    options: OPCOES_TIPO_DE_COMPRA.map((o) => ({ value: o.value, label: o.label })),
  };
  return customFieldSchema.parse(definicao);
}

function ehTipoDeCompra(campo: CustomFieldDef): boolean {
  return (
    campo.key === CHAVE_TIPO_DE_COMPRA ||
    (campo.type === "select" && campo.label.trim().toLowerCase() === "tipo de compra")
  );
}

/**
 * Acrescenta o campo à lista do editor, sem duplicar e sem passar de 50
 * (o teto de `pipelineConfigPatchSchema`). Não grava: quem grava é o save
 * do funil, o mesmo caminho de qualquer outro campo.
 */
export function garantirTipoDeCompra(fields: readonly CustomFieldDef[]): CustomFieldDef[] {
  if (fields.some(ehTipoDeCompra) || fields.length >= 50) return [...fields];
  return [...fields, definicaoTipoDeCompra()];
}

export interface NegocioParaCompra {
  id: string;
  title: string;
  status: string;
  value_cents: number | null;
  currency: string | null;
  closed_at: string | null;
  pipeline_id: string;
  pipeline_name: string;
  custom_fields: unknown;
  pipeline_settings?: unknown;
}

export interface TotalPorMoeda {
  currency: string;
  value_cents: number;
}

export interface LinhaDeCompra {
  id: string;
  title: string;
  closed_at: string | null;
  tipo: string | null;
  value_cents: number | null;
  currency: string;
  pipeline_id: string;
  pipeline_name: string;
  /** Dias de calendário desde a compra anterior com data. A primeira é `null`. */
  dias_desde_anterior: number | null;
  possivel_duplicata: boolean;
  href: string;
}

export interface ResumoDeCompras {
  totais: TotalPorMoeda[];
  quantidade: number;
  primeira_em: string | null;
  ultima_em: string | null;
  /** Média dos intervalos consecutivos, uma casa. `null` com menos de duas datas. */
  media_dias: number | null;
  truncado: boolean;
  compras: LinhaDeCompra[];
}

function mapaDeCampos(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
  return valor as Record<string, unknown>;
}

function definicoes(settings: unknown): CustomFieldDef[] {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return [];
  return camposDoFunil(settings as Record<string, unknown>);
}

/**
 * O rótulo que a lista mostra. Lê a chave canônica e, na falta dela, um
 * select do funil cujo rótulo é "Tipo de compra" — para quem criou o campo
 * à mão com outra chave. Valor desconhecido aparece como foi gravado.
 */
export function rotuloDoTipo(customFields: unknown, settings: unknown): string | null {
  const mapa = mapaDeCampos(customFields);
  const defs = definicoes(settings);
  const candidatos = [
    defs.find((f) => f.key === CHAVE_TIPO_DE_COMPRA),
    defs.find((f) => f.type === "select" && f.label.trim().toLowerCase() === "tipo de compra"),
  ].filter((f): f is CustomFieldDef => Boolean(f));
  const chaves = [...new Set([CHAVE_TIPO_DE_COMPRA, ...candidatos.map((f) => f.key)])];

  for (const chave of chaves) {
    const bruto = mapa[chave];
    if (typeof bruto !== "string" || bruto.trim() === "") continue;
    const valor = bruto.trim();
    const def = candidatos.find((f) => f.key === chave);
    const opcao = def?.options?.find((o) => o.value === valor || o.label === valor);
    if (opcao) return opcao.label;
    return ROTULO_PELO_VALOR.get(valor) ?? valor;
  }
  return null;
}

/** Moeda do negócio. Ausente conta como BRL — a moeda em que o valor ×100 nasceu. */
export function moedaDoNegocio(currency: string | null): string {
  const limpa = currency?.trim();
  return limpa ? limpa.toUpperCase() : "BRL";
}

function instante(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Dias de calendário em UTC entre duas datas, sinal de `b − a`.
 *
 * UTC de propósito, pelo mesmo motivo da data de nascimento na ficha: meia-noite
 * em UTC formatada no fuso da tela anda um dia para trás. A conta e a data
 * escrita usam o mesmo calendário, então "12 dias" e "13/11 → 25/11" não divergem.
 */
export function diasDeCalendario(isoA: string, isoB: string): number | null {
  const a = instante(isoA);
  const b = instante(isoB);
  if (a === null || b === null) return null;
  const da = new Date(a);
  const db = new Date(b);
  const ua = Date.UTC(da.getUTCFullYear(), da.getUTCMonth(), da.getUTCDate());
  const ub = Date.UTC(db.getUTCFullYear(), db.getUTCMonth(), db.getUTCDate());
  return Math.round((ub - ua) / 86_400_000);
}

/** `dd/MM/yyyy` no calendário UTC. `null` quando não há data aproveitável. */
export function dataDaCompra(iso: string | null): string | null {
  const ms = instante(iso);
  if (ms === null) return null;
  const d = new Date(ms);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

function mesmoValor(a: NegocioParaCompra, b: NegocioParaCompra): boolean {
  if (a.value_cents == null || b.value_cents == null) return false;
  return (
    a.value_cents === b.value_cents && moedaDoNegocio(a.currency) === moedaDoNegocio(b.currency)
  );
}

/**
 * Totais, intervalos e o aviso de duplicata. Negócio que não está `won`
 * sai antes de qualquer conta — aberto e perdido não são compra.
 */
export function agregarCompras(
  negocios: readonly NegocioParaCompra[],
  opcoes: { truncado?: boolean } = {},
): ResumoDeCompras {
  const ganhos = negocios.filter((n) => n.status === "won");

  const datados = ganhos
    .map((n) => ({ n, ms: instante(n.closed_at) }))
    .filter((x): x is { n: NegocioParaCompra; ms: number } => x.ms !== null)
    .sort((a, b) => a.ms - b.ms || a.n.id.localeCompare(b.n.id));
  const semData = ganhos
    .filter((n) => instante(n.closed_at) === null)
    .sort((a, b) => a.id.localeCompare(b.id));

  const duplicatas = new Set<string>();
  for (let i = 0; i < datados.length; i++) {
    const atual = datados[i]!;
    for (let j = i + 1; j < datados.length; j++) {
      const outro = datados[j]!;
      const dias = diasDeCalendario(atual.n.closed_at!, outro.n.closed_at!);
      if (dias === null || dias > JANELA_DE_DUPLICATA_DIAS) break;
      if (mesmoValor(atual.n, outro.n)) {
        duplicatas.add(atual.n.id);
        duplicatas.add(outro.n.id);
      }
    }
  }

  const porMoeda = new Map<string, number>();
  for (const n of ganhos) {
    if (n.value_cents == null) continue;
    const moeda = moedaDoNegocio(n.currency);
    porMoeda.set(moeda, (porMoeda.get(moeda) ?? 0) + n.value_cents);
  }

  let media: number | null = null;
  if (datados.length >= 2) {
    let soma = 0;
    for (let i = 1; i < datados.length; i++) {
      soma += diasDeCalendario(datados[i - 1]!.n.closed_at!, datados[i]!.n.closed_at!) ?? 0;
    }
    media = Math.round((soma / (datados.length - 1)) * 10) / 10;
  }

  const ordenados = [...datados.map((x) => x.n), ...semData];
  const compras: LinhaDeCompra[] = ordenados.map((n, indice) => {
    const anterior = indice > 0 ? ordenados[indice - 1]! : null;
    const dias =
      anterior && instante(anterior.closed_at) !== null && instante(n.closed_at) !== null
        ? diasDeCalendario(anterior.closed_at!, n.closed_at!)
        : null;
    return {
      id: n.id,
      title: n.title,
      closed_at: instante(n.closed_at) === null ? null : n.closed_at,
      tipo: rotuloDoTipo(n.custom_fields, n.pipeline_settings),
      value_cents: n.value_cents,
      currency: moedaDoNegocio(n.currency),
      pipeline_id: n.pipeline_id,
      pipeline_name: n.pipeline_name,
      dias_desde_anterior: dias,
      possivel_duplicata: duplicatas.has(n.id),
      href: `/app/pipelines/${n.pipeline_id}?lead=${n.id}`,
    };
  });

  return {
    totais: [...porMoeda.entries()]
      .map(([currency, value_cents]) => ({ currency, value_cents }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    quantidade: ganhos.length,
    primeira_em: datados[0]?.n.closed_at ?? null,
    ultima_em: datados[datados.length - 1]?.n.closed_at ?? null,
    media_dias: media,
    truncado: opcoes.truncado === true,
    compras,
  };
}
