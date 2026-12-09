"use client";

/**
 * Dashboard comercial — estrutura do mockup da gestão comercial da Inochi
 * (cards com variação, funil, canais, campanhas, oportunidades e a faixa de
 * ticket/pipeline/previsão/meta), no tema da instalação. Tudo vem de
 * `fn_dashboard_comercial` (0695); nada aqui é dado de exemplo.
 *
 * Regras de leitura que a tela mantém:
 *  - o funil é POR SAFRA (dos leads do período, até onde cada um chegou);
 *  - "Vendas" e "Faturamento" contam o que FECHOU no período;
 *  - vendido ≠ recebido; investimento e ROI vêm do gasto por anúncio lido
 *    da Meta (só leitura) e ficam "—" onde não há gasto ligado.
 */
import { useT } from "@/hooks/i18n/useT";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useBulkConversations } from "@/hooks/inbox/useBulkConversations";
import { useQueryClient } from "@tanstack/react-query";
import { useDashboardComercial, type ConversaAguardando, type RespostaDashboard } from "@/hooks/metrics/useDashboardComercial";
import {
  ArrowDown,
  ArrowUp,
  CalendarBlank,
  CalendarCheck,
  CurrencyCircleDollar,
  Funnel,
  CaretRight,
  Receipt,
  CalendarX,
  UserCircle,
  ChatCircle,
  Info,
  Megaphone,
  Target,
  ShoppingBag,
  UserCheck,
  UsersThree,
} from "@/lib/ui/icons";

type Atalho = "mes" | "7d" | "30d" | "90d" | "livre";

function hojeSP(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}
function menosDias(d: string, n: number): string {
  const dt = new Date(`${d}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - n);
  return dt.toISOString().slice(0, 10);
}
function janelaDoAtalho(a: Exclude<Atalho, "livre">): { inicio: string; fim: string } {
  const hoje = hojeSP();
  if (a === "mes") return { inicio: `${hoje.slice(0, 7)}-01`, fim: hoje };
  const n = a === "7d" ? 6 : a === "30d" ? 29 : 89;
  return { inicio: menosDias(hoje, n), fim: hoje };
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const INT = new Intl.NumberFormat("pt-BR");
const reais = (c: number | null | undefined) => (c == null ? "—" : BRL.format(c / 100));
function pct(n: number | null | undefined, d: number | null | undefined, casas = 1): string {
  if (n == null || !d) return "—";
  return `${((n / d) * 100).toLocaleString("pt-BR", { maximumFractionDigits: casas })}%`;
}
function ddmm(iso: string): string {
  const d = iso.slice(0, 10).split("-");
  return `${d[2]}/${d[1]}`;
}
/** Dia civil de São Paulo de um instante ISO (o fim da janela anterior é exclusivo). */
function diaSP(iso: string, menosUmSegundo = false): string {
  const t = new Date(iso).getTime() - (menosUmSegundo ? 1000 : 0);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(t));
}

const CORES_CANAL: Record<string, string> = {
  "Meta Ads": "#2a6ae9",
  "WhatsApp (orgânico)": "#1f9254",
  "Vitaminas Brasil": "#c6a16a",
  "Google Ads": "#e0a100",
  Site: "#7a5af8",
  Indicação: "#e5487a",
  "Base importada": "#8a8d93",
};
const corDoCanal = (c: string) => CORES_CANAL[c] ?? "#b4b7bd";

/* ── peças ─────────────────────────────────────────────────────────────── */

function Variacao({ atual, anterior, neutro = false }: { atual: number | null; anterior: number | null; neutro?: boolean }) {
  if (atual == null || anterior == null) return null;
  if (anterior === 0) {
    return atual > 0 ? <span className="text-xs font-medium text-text-subtle">novo</span> : null;
  }
  const v = (atual - anterior) / anterior;
  const sobe = v >= 0;
  const Icone = sobe ? ArrowUp : ArrowDown;
  return (
    <span
      className={`inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium tabular-nums ${
        neutro ? "text-text-muted" : sobe ? "text-success-fg" : "text-error-fg"
      }`}
    >
      <Icone size={11} weight="bold" />
      {Math.abs(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
    </span>
  );
}

function CardKpi({
  rotulo,
  valor,
  icone: Icone,
  atual,
  anterior,
  anteriorTexto,
  rotuloAnterior,
  comparar,
  rodape,
  dica,
  neutro,
}: {
  rodape?: React.ReactNode;
  dica?: string;
  /** Variação sem juízo de bom/ruim (ex.: gasto): cinza em vez de verde/vermelho. */
  neutro?: boolean;
  rotulo: string;
  valor: string;
  icone: React.ComponentType<{ size?: number; weight?: "regular" | "bold" }>;
  atual: number | null;
  anterior: number | null;
  anteriorTexto: string;
  rotuloAnterior: string;
  comparar: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="truncate pt-0.5 text-[13px] font-medium text-text-muted" title={dica ?? rotulo}>
          {rotulo}
        </p>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border bg-surface-elevated text-text-muted">
          <Icone size={18} />
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <p className="whitespace-nowrap text-[1.75rem] font-semibold leading-none tabular-nums tracking-tight text-text">
          {valor}
        </p>
        {comparar ? <Variacao atual={atual} anterior={anterior} neutro={neutro} /> : null}
      </div>
      {rodape ? <p className="mt-2 truncate text-xs text-text-muted">{rodape}</p> : null}
      {comparar ? (
        <p className="mt-3 truncate text-xs text-text-subtle" title={`${rotuloAnterior} | ${anteriorTexto}`}>
          vs {rotuloAnterior} <span className="text-border-strong">|</span> {anteriorTexto}
        </p>
      ) : null}
    </div>
  );
}

function Cartao({
  titulo,
  info,
  acao,
  rodape,
  children,
}: {
  titulo: string;
  info?: string;
  acao?: React.ReactNode;
  rodape?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col rounded-lg border border-border bg-surface">
      <header className="flex min-h-12 items-center justify-between gap-3 px-4 pt-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-text">
          {titulo}
          {info ? (
            <span title={info} aria-label={info} className="cursor-help text-text-subtle">
              <Info size={14} />
            </span>
          ) : null}
        </h2>
        {acao}
      </header>
      <div className="flex flex-1 flex-col pb-2">{children}</div>
      {rodape ? <div className="border-t border-border px-4 py-2.5 text-xs">{rodape}</div> : null}
    </section>
  );
}

const TH = "px-2 py-2 text-[11px] font-medium text-text-muted first:pl-4 last:pr-4";
const TD = "px-2 py-2.5 first:pl-4 last:pr-4";

/** Do verde-escuro ao laranja, como na referência da gestão comercial. */
const PALETA_FUNIL = ["#1d4d33", "#2c6b3d", "#4a8a45", "#78a650", "#a8be57", "#d6c556", "#ebb54c", "#e59d3c", "#d9862f"];
function corDaFaixa(i: number, n: number): string {
  if (n <= 1) return PALETA_FUNIL[0] as string;
  const idx = Math.round((i / (n - 1)) * (PALETA_FUNIL.length - 1));
  return PALETA_FUNIL[idx] as string;
}

/** Funil em trapézio: faixas com afunilamento fixo (forma), números reais na lista ao lado. */
function FunilVisual({ etapas }: { etapas: RespostaDashboard["funil"] }) {
  const n = etapas.length || 1;
  const altura = 28;
  const h = n * altura;
  const larg = 200;
  return (
    <div className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)] items-center pl-4">
      <svg
        viewBox={`0 0 ${larg} ${h}`}
        preserveAspectRatio="none"
        style={{ height: h }}
        className="w-full"
        role="img"
        aria-label="Funil comercial"
      >
        {etapas.map((e, i) => {
          const topo = 4 + (i / n) * (larg / 2 - 30);
          const base = 4 + ((i + 1) / n) * (larg / 2 - 30);
          const y = i * altura;
          return (
            <polygon
              key={e.etapa_id}
              points={`${topo},${y + 1.5} ${larg - topo},${y + 1.5} ${larg - base},${y + altura - 1.5} ${base},${y + altura - 1.5}`}
              fill={corDaFaixa(i, n)}
            />
          );
        })}
      </svg>
      <ul className="min-w-0 text-[13px]">
        {etapas.map((e) => (
          <li
            key={e.etapa_id}
            className="grid grid-cols-[1.25rem_minmax(0,1fr)_2.5rem_3rem] items-center gap-2"
            style={{ height: altura }}
          >
            <span className="h-px w-full bg-border-strong" aria-hidden />
            <span className="truncate text-text" title={e.nome}>
              {e.nome}
            </span>
            <span className="text-right font-semibold tabular-nums text-text">{INT.format(e.chegaram)}</span>
            <span className="text-right text-xs tabular-nums text-text-muted">{pct(e.chegaram, etapas[0]?.chegaram)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Foto de perfil do WhatsApp quando existe; senão (ou se falhar), as iniciais. */
function AvatarDoContato({ nome, contatoId, temFoto }: { nome: string; contatoId?: string | null; temFoto?: boolean }) {
  const partes = nome.replace(/[^\p{L}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const ini = ((partes[0]?.[0] ?? "") + (partes.length > 1 ? (partes[partes.length - 1]?.[0] ?? "") : "")).toUpperCase() || "·";
  return (
    <Avatar className="h-8 w-8 shrink-0">
      {/* Só pede a rota quando há arquivo: evita um 404 por contato sem foto. */}
      {temFoto && contatoId ? <AvatarImage src={`/api/v1/contacts/${contatoId}/avatar`} alt="" className="object-cover" /> : null}
      <AvatarFallback className="bg-surface-elevated text-[11px] font-semibold text-text-muted">{ini}</AvatarFallback>
    </Avatar>
  );
}

/* ── tela ──────────────────────────────────────────────────────────────── */

export function DashboardComercial() {
  const t = useT();
  const [atalho, setAtalho] = useState<Atalho>("mes");
  const [livre, setLivre] = useState(() => janelaDoAtalho("30d"));
  const [funil, setFunil] = useState<string | null>(null);
  const [comparar, setComparar] = useState(true);
  const [verFiltros, setVerFiltros] = useState(false);
  const [filtroCampanha, setFiltroCampanha] = useState<"todas" | "meta" | "outros">("todas");
  const janela = atalho === "livre" ? livre : janelaDoAtalho(atalho);
  const { data, isLoading, isError, refetch, isFetching } = useDashboardComercial({ ...janela, pipeline: funil });
  const r = data?.data;

  const rotuloAnterior = useMemo(
    () => (r ? `${ddmm(diaSP(r.anterior.inicio))} - ${ddmm(diaSP(r.anterior.fim, true))}` : ""),
    [r],
  );
  const ticket = r && r.kpis.vendas_com_valor > 0 ? r.kpis.faturamento_cents / r.kpis.vendas_com_valor : null;
  const ticketAnt =
    r && r.anterior.kpis.vendas_com_valor > 0 ? r.anterior.kpis.faturamento_cents / r.anterior.kpis.vendas_com_valor : null;
  // Custo por lead: investimento da Meta ÷ leads que vieram de anúncio da Meta.
  const cpl =
    r && r.meta_ads.investido_cents != null && (r.meta_ads.leads_de_anuncio ?? 0) > 0
      ? r.meta_ads.investido_cents / (r.meta_ads.leads_de_anuncio as number)
      : null;
  const cplAnterior =
    r && r.meta_ads.investido_anterior_cents != null && (r.anterior.leads_de_anuncio ?? 0) > 0
      ? r.meta_ads.investido_anterior_cents / (r.anterior.leads_de_anuncio as number)
      : null;
  const topo = r?.funil[0]?.chegaram ?? 0;
  const fim = r?.funil[r.funil.length - 1]?.chegaram ?? 0;
  const meta = r?.extra.meta_mensal_cents ?? null;
  const progressoMeta = meta && r ? Math.min(100, (r.extra.vendas_mes.valor_cents / meta) * 100) : null;

  const ATALHOS: Array<[Atalho, string]> = [
    ["mes", "Este mês"],
    ["7d", "7 dias"],
    ["30d", "30 dias"],
    ["90d", "90 dias"],
    ["livre", "Período"],
  ];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-text">Dashboard comercial</h1>
          <p className="mt-0.5 text-sm text-text-muted">
            {t("Visão geral do desempenho comercial")}
            {r ? ` · funil ${r.pipeline.nome}` : ""}
            {isFetching && r ? " · atualizando" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-9 items-center gap-1 rounded-md border border-border bg-surface pl-2.5 pr-1">
            <CalendarBlank size={15} className="text-text-muted" />
            <span className="px-1 text-xs tabular-nums text-text">
              {janela.inicio.split("-").reverse().join("/")} - {janela.fim.split("-").reverse().join("/")}
            </span>
            <div className="ml-1 flex h-7 items-center rounded-md bg-surface-elevated p-0.5">
              {ATALHOS.map(([k, rot]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAtalho(k)}
                  aria-pressed={atalho === k}
                  className={`h-full rounded-md px-2 text-[11px] font-medium transition-colors ${
                    atalho === k ? "bg-surface text-text shadow-xs" : "text-text-muted hover:text-text"
                  }`}
                >
                  {rot}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setComparar((v) => !v)}
            aria-pressed={comparar}
            className={`h-9 rounded-md border px-3 text-xs font-medium transition-colors ${
              comparar ? "border-border-strong bg-surface text-text" : "border-border bg-surface text-text-muted"
            }`}
          >
            {comparar ? "✓ " : ""}{t("Comparar com período anterior")}
          </button>
          <button
            type="button"
            onClick={() => setVerFiltros((v) => !v)}
            aria-expanded={verFiltros}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text"
          >
            <Funnel size={14} />
            Filtros{funil ? " · 1" : ""}
          </button>
        </div>
      </div>

      {verFiltros || atalho === "livre" ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs text-text-muted">
          <label className="flex items-center gap-2">
            Funil
            <select
              className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-text"
              value={funil ?? ""}
              onChange={(e) => setFunil(e.target.value || null)}
            >
              <option value="">{t("Funil padrão")}</option>
              {r?.pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </label>
          {atalho === "livre" ? (
            <label className="flex items-center gap-2">
              De
              <input
                type="date"
                className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-text"
                value={livre.inicio}
                max={livre.fim}
                onChange={(e) => setLivre((v) => ({ ...v, inicio: e.target.value }))}
              />
              {t("até")}
              <input
                type="date"
                className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-text"
                value={livre.fim}
                min={livre.inicio}
                onChange={(e) => setLivre((v) => ({ ...v, fim: e.target.value }))}
              />
            </label>
          ) : null}
        </div>
      ) : null}

      {isError ? (
        <div className="flex items-center gap-3 rounded-lg border border-border p-4 text-sm">
          {t("Não consegui carregar o dashboard.")}
          <Button size="sm" variant="secondary" onClick={() => void refetch()}>
            Tentar de novo
          </Button>
        </div>
      ) : isLoading || !r ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="ds-esqueleto h-32 rounded-lg" />
          ))}
        </div>
      ) : (
        <>
          <FazerAgora r={r} />

          <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
            <CardKpi
              rotulo="Leads recebidos"
              valor={INT.format(r.kpis.leads)}
              icone={UsersThree}
              atual={r.kpis.leads}
              anterior={r.anterior.kpis.leads}
              anteriorTexto={INT.format(r.anterior.kpis.leads)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
            />
            <CardKpi
              rotulo="Agendamentos"
              dica="Negócios que entraram no período e passaram pela etapa de agendamento, pelo histórico de mudança de etapa. Não é a etapa mais alta que o negócio alcançou."
              valor={r.kpis.agendamentos == null ? "—" : INT.format(r.kpis.agendamentos)}
              icone={CalendarCheck}
              atual={r.kpis.agendamentos}
              anterior={r.anterior.kpis.agendamentos}
              anteriorTexto={r.anterior.kpis.agendamentos == null ? "—" : INT.format(r.anterior.kpis.agendamentos)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
            />
            <CardKpi
              rotulo="Comparecimentos"
              dica="Negócios que entraram no período e passaram pela etapa de comparecimento, pelo histórico. A taxa é sobre quem passou pelo agendamento, não sobre a etapa mais alta."
              rodape={
                r.kpis.agendamentos
                  ? `${pct(r.kpis.comparecimentos, r.kpis.agendamentos, 0)} de quem passou pelo agendamento`
                  : undefined
              }
              valor={r.kpis.comparecimentos == null ? "—" : INT.format(r.kpis.comparecimentos)}
              icone={UserCheck}
              atual={r.kpis.comparecimentos}
              anterior={r.anterior.kpis.comparecimentos}
              anteriorTexto={r.anterior.kpis.comparecimentos == null ? "—" : INT.format(r.anterior.kpis.comparecimentos)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
            />
            <CardKpi
              rotulo="Vendas"
              valor={INT.format(r.kpis.vendas)}
              icone={ShoppingBag}
              atual={r.kpis.vendas}
              anterior={r.anterior.kpis.vendas}
              anteriorTexto={INT.format(r.anterior.kpis.vendas)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
            />
            <CardKpi
              rotulo="Investimento"
              dica="Investimento em tráfego: gasto na Meta Ads no período (lido da conta de anúncios). Outros canais pagos ainda não estão ligados."
              valor={r.meta_ads.investido_cents == null ? "—" : reais(r.meta_ads.investido_cents)}
              icone={Megaphone}
              atual={r.meta_ads.investido_cents}
              anterior={r.meta_ads.investido_anterior_cents}
              anteriorTexto={r.meta_ads.investido_anterior_cents == null ? "—" : reais(r.meta_ads.investido_anterior_cents)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
              neutro
              rodape={
                r.meta_ads.investido_cents == null
                  ? r.meta_ads.conectado
                    ? "Meta indisponível agora"
                    : "Meta Ads não conectada"
                  : `${reais(r.meta_ads.investido_cents / Math.max(1, r.meta_ads.dias_medidos))}/dia · ${reais(
                      (r.meta_ads.investido_cents / Math.max(1, r.meta_ads.dias_medidos)) * 7,
                    )}/semana`
              }
            />
            <CardKpi
              rotulo="Custo por lead"
              dica="Investimento da Meta no período dividido pelos leads que chegaram por um anúncio da Meta. Leads de outros canais não entram na conta."
              valor={cpl == null ? "—" : reais(cpl)}
              icone={Target}
              atual={cpl}
              anterior={cplAnterior}
              anteriorTexto={cplAnterior == null ? "—" : reais(cplAnterior)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
              neutro
              rodape={
                r.meta_ads.investido_cents == null
                  ? t("Depende do investimento da Meta")
                  : `${INT.format(r.meta_ads.leads_de_anuncio ?? 0)} ${t("leads de anúncio")}`
              }
            />
            <CardKpi
              rotulo="Faturamento"
              valor={reais(r.kpis.faturamento_cents)}
              icone={CurrencyCircleDollar}
              atual={r.kpis.faturamento_cents}
              anterior={r.anterior.kpis.faturamento_cents}
              anteriorTexto={reais(r.anterior.kpis.faturamento_cents)}
              rotuloAnterior={rotuloAnterior}
              comparar={comparar}
            />
          </div>


          <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <Cartao
              titulo="Funil comercial"
              info="Dos negócios que entraram no período, quantos passaram de fato por cada etapa (histórico de mudança de etapa, ou a etapa em que estão agora). Chegar numa etapa posterior não conta as anteriores."
            >
              <div className="grid h-full grid-cols-1 items-center gap-4 pb-2 md:grid-cols-[minmax(0,1fr)_10.5rem] md:pr-4">
                <FunilVisual etapas={r.funil} />
                <div className="mx-4 flex flex-col justify-center gap-4 rounded-lg bg-surface-elevated p-4 md:mx-0">
                  <div>
                    <p className="text-xs font-medium text-text-muted">{t("Taxa de conversão")}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums text-text">{pct(fim, topo)}</p>
                    <p className="text-[11px] text-text-subtle">de lead a venda</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-text-muted">{t("Tempo médio do ciclo")}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums text-text">
                      {r.extra.ciclo_medio_dias == null
                        ? "—"
                        : `${r.extra.ciclo_medio_dias.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`}
                    </p>
                    <p className="text-[11px] text-text-subtle">{t("da criação do lead até a venda")}</p>
                  </div>
                </div>
              </div>
            </Cartao>

            <Cartao titulo="Leads por canal de origem" info="Leads que entraram no período, pela origem registrada no CRM.">
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col />
                  <col className="w-14" />
                  <col className="w-16" />
                  <col className="w-[5.5rem]" />
                  <col className="w-14" />
                  <col className="w-[4.75rem]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className={TH}>Canal</th>
                    <th className={`${TH} text-right`}>Leads</th>
                    <th className={`${TH} text-right`}>%</th>
                    <th className={`${TH} text-right`}>Agendam.</th>
                    <th className={`${TH} text-right`}>Vendas</th>
                    <th className={`${TH} text-right`}>{t("Conversão")}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.canais.map((c) => (
                    <tr key={c.canal} className="border-b border-border/60">
                      <td className={TD}>
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: corDoCanal(c.canal) }} />
                          <span className="truncate text-text" title={c.canal}>
                            {c.canal}
                          </span>
                        </span>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>{INT.format(c.leads)}</td>
                      <td className={`${TD} text-right tabular-nums text-text-muted`}>{pct(c.leads, r.kpis.leads)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{c.agendamentos ?? "—"}</td>
                      <td className={`${TD} text-right tabular-nums`}>{c.vendas}</td>
                      <td className={`${TD} text-right tabular-nums`}>{pct(c.vendas, c.leads)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="text-sm font-medium text-text">
                    <td className={TD}>Total</td>
                    <td className={`${TD} text-right tabular-nums`}>{INT.format(r.kpis.leads)}</td>
                    <td className={`${TD} text-right`}>100%</td>
                    <td className={`${TD} text-right tabular-nums`}>{r.kpis.agendamentos ?? "—"}</td>
                    <td className={`${TD} text-right tabular-nums`}>{r.canais.reduce((s, c) => s + c.vendas, 0)}</td>
                    <td className={`${TD} text-right tabular-nums`}>
                      {pct(r.canais.reduce((s, c) => s + c.vendas, 0), r.kpis.leads)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </Cartao>
          </div>

          {r.extra.tempos_etapas && r.extra.tempos_etapas.length > 0 ? (
            <Cartao
              titulo="Tempo até cada etapa"
              info="Dos leads que entraram no período: tempo da criação do lead até a primeira vez que ele chegou a cada etapa. Média e mediana; o histórico de etapas existe desde 20/10/2026."
            >
              <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 xl:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]">
                {r.extra.tempos_etapas.map((e) => (
                  <li key={e.stage_id} className="flex min-w-0 flex-col gap-1 bg-surface px-3 py-3">
                    <span className="truncate text-xs text-text-muted" title={e.nome}>
                      {e.nome}
                    </span>
                    <span className="text-xl font-semibold leading-none tabular-nums text-text">{duracaoEmDias(e.media_dias)}</span>
                    <span className="truncate text-[11px] text-text-subtle">
                      {e.leads > 0
                        ? `${t("mediana")} ${duracaoEmDias(e.mediana_dias)} · ${INT.format(e.leads)} ${e.leads === 1 ? t("lead") : t("leads")}`
                        : t("nenhum lead chegou")}
                    </span>
                  </li>
                ))}
              </ul>
            </Cartao>
          ) : null}

          <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <Cartao
              titulo="Desempenho por campanha"
              info="Leads do período casados com a campanha pelo anúncio de origem. Investimento lido da Meta (só leitura); ROI = faturamento ÷ investimento."
              acao={
                <select
                  aria-label={t("Filtrar campanhas")}
                  className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-text"
                  value={filtroCampanha}
                  onChange={(e) => setFiltroCampanha(e.target.value as typeof filtroCampanha)}
                >
                  <option value="todas">{t("Todas as campanhas")}</option>
                  <option value="meta">Meta Ads</option>
                  <option value="outros">Outros canais</option>
                </select>
              }
              rodape={
                <span className="flex flex-wrap items-center justify-between gap-2 text-text-muted">
                  <span>
                    {r.meta_ads.investido_cents != null
                      ? `Investido na Meta no período: ${reais(r.meta_ads.investido_cents)}`
                      : r.meta_ads.conectado
                        ? t("Gasto da Meta indisponível agora")
                        : t("Meta Ads não conectada: sem investimento e ROI")}
                    {` · ${INT.format(r.sem_anuncio)} leads sem campanha`}
                  </span>
                  <Link href="/app/ads/meta" className="rounded-sm font-medium text-text underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 focus-visible:ring-offset-bg">
                    {t("Ver todas as campanhas")}
                    <CaretRight size={12} className="ml-0.5 inline align-[-1px]" aria-hidden />
                  </Link>
                </span>
              }
            >
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col />
                  <col className="w-[5.75rem]" />
                  <col className="w-12" />
                  <col className="w-[3.75rem]" />
                  <col className="w-[3.25rem]" />
                  <col className="w-[5.5rem]" />
                  <col className="w-[5.25rem]" />
                  <col className="w-[3.25rem]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className={TH}>{t("Campanha")}</th>
                    <th className={TH}>Canal</th>
                    <th className={`${TH} text-right`}>Leads</th>
                    <th className={`${TH} text-right`}>Agend.</th>
                    <th className={`${TH} text-right`}>Vendas</th>
                    <th className={`${TH} text-right`}>Faturamento</th>
                    <th className={`${TH} text-right`}>Investido</th>
                    <th className={`${TH} text-right`}>ROI</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const linhas = r.campanhas.filter((c) =>
                      filtroCampanha === "todas" ? true : filtroCampanha === "meta" ? c.canal === "Meta Ads" : c.canal !== "Meta Ads",
                    );
                    if (linhas.length === 0) {
                      return (
                        <tr>
                          <td className={`${TD} text-text-muted`} colSpan={8}>
                            {t("Nenhuma campanha no período.")}
                          </td>
                        </tr>
                      );
                    }
                    return linhas.slice(0, 8).map((c) => {
                      // Venda fechada sem valor no CRM: ROI seria 0x falso, então fica "—".
                      const vendaSemValor = c.vendas > 0 && c.valor_cents === 0;
                      const roi =
                        c.investido_cents && c.investido_cents > 0 && !vendaSemValor
                          ? c.valor_cents / c.investido_cents
                          : null;
                      return (
                        <tr key={c.chave} className="border-b border-border/60 last:border-0">
                          <td className={TD} title={c.nome}>
                            <span className="line-clamp-2 break-words text-[13px] leading-snug text-text">{c.nome}</span>
                          </td>
                          <td className={`${TD} truncate text-text-muted`} title={c.canal}>
                            {c.canal}
                          </td>
                          <td className={`${TD} text-right tabular-nums`}>{c.leads}</td>
                          <td className={`${TD} text-right tabular-nums`}>{c.agendamentos ?? "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{c.vendas}</td>
                          <td className={`${TD} text-right tabular-nums`}>{c.valor_cents ? reais(c.valor_cents) : "—"}</td>
                          <td
                            className={`${TD} text-right tabular-nums text-text-muted`}
                            title={c.investido_cents && c.leads ? `Custo por lead: ${reais(c.investido_cents / c.leads)}` : undefined}
                          >
                            {c.investido_cents == null ? "—" : reais(c.investido_cents)}
                          </td>
                          <td
                            className={`${TD} text-right font-medium tabular-nums ${
                              roi == null ? "text-text-subtle" : roi >= 1 ? "text-success-fg" : "text-text-muted"
                            }`}
                          >
                            <span title={vendaSemValor ? "Há venda sem valor preenchido no CRM" : undefined}>
                              {roi == null ? "—" : `${roi.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}x`}
                            </span>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </Cartao>

            <Cartao
              titulo="Oportunidades com maior chance de fechamento"
              info="Abertas, ordenadas por valor × chance da etapa. Interesse: campo do lead, tag ou tema da campanha de origem."
              rodape={
                <Link href={`/app/pipelines/${r.pipeline.id}`} className="rounded-sm font-medium text-text underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 focus-visible:ring-offset-bg">
                  {t("Ver todas as oportunidades")}
                  <CaretRight size={12} className="ml-0.5 inline align-[-1px]" aria-hidden />
                </Link>
              }
            >
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col />
                  <col className="w-[5.5rem]" />
                  <col className="w-[4.5rem]" />
                  <col className="w-[5.25rem]" />
                  <col className="w-[9rem]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className={TH}>Lead</th>
                    <th className={TH}>Interesse</th>
                    <th className={`${TH} text-right`}>Valor</th>
                    <th className={TH}>Nota</th>
                    <th className={TH}>{t("Próxima ação")}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.prioridades.slice(0, 6).map((o) => {
                    const nome = o.contato ?? o.titulo ?? "—";
                    const acao = o.proxima_tarefa?.titulo ?? null;
                    const quando = o.proxima_tarefa?.quando ? ddmm(o.proxima_tarefa.quando) : null;
                    return (
                      <tr key={o.lead_id} className="border-b border-border/60 last:border-0">
                        <td className={TD}>
                          <span className="flex min-w-0 items-center gap-2">
                            <AvatarDoContato nome={nome} contatoId={o.contato_id} temFoto={o.tem_foto} />
                            <span className="min-w-0">
                              <span className="block truncate text-text" title={nome}>
                                {nome}
                              </span>
                              <span className="block truncate text-[11px] text-text-subtle" title={o.motivos.join(" · ")}>
                                {o.motivos.slice(0, 2).join(" · ") || (o.etapa ?? "—")}
                              </span>
                            </span>
                          </span>
                        </td>
                        <td className={`${TD} truncate text-text-muted`} title={o.interesse ?? ""}>
                          {o.interesse ?? "—"}
                        </td>
                        <td className={`${TD} text-right tabular-nums`}>{o.valor_cents ? reais(o.valor_cents) : "—"}</td>
                        <td className={TD}>
                          <span className="flex flex-col items-start gap-0.5" title={`Por quê: ${o.motivos.join(" · ")}`}>
                            <NotaBadge nota={o.nota} />
                            <span className="text-[11px] tabular-nums text-text-subtle">
                              {o.probabilidade != null ? `${o.probabilidade}% etapa` : ""}
                            </span>
                          </span>
                        </td>
                        <td className={TD}>
                          <span className="flex min-w-0 items-start gap-1.5">
                            <CalendarBlank size={14} className="mt-0.5 shrink-0 text-text-subtle" />
                            <span className="min-w-0">
                              <span className="block truncate text-xs text-text" title={acao ?? "Sem tarefa"}>
                                {acao ?? t("Sem tarefa")}
                              </span>
                              <span className="block truncate text-[11px] text-text-subtle">
                                {quando ?? (o.dias_sem_contato != null ? `sem contato há ${o.dias_sem_contato}d` : "")}
                              </span>
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Cartao>
          </div>

          <PorAtendente equipe={r.equipe} semDono={r.equipe_leads_sem_responsavel ?? 0} />

          <div className="grid grid-cols-2 divide-border overflow-hidden rounded-lg border border-border bg-surface md:grid-cols-3 md:divide-x xl:grid-cols-6">
            {[
              { r: t("Ticket médio"), v: ticket == null ? "—" : reais(ticket), s: comparar && ticketAnt != null ? `vs ${reais(ticketAnt)}` : t("vendas com valor") },
              { r: "Em aberto no funil", v: reais(r.kpis.pipeline_aberto_cents), s: `${r.kpis.abertos_com_valor} com valor` },
              { r: t("Previsão de fechamento"), v: reais(r.kpis.previsao_cents), s: "valor × chance da etapa" },
              { r: "Oportunidades abertas", v: INT.format(r.kpis.abertos), s: `${INT.format(r.kpis.abertos_sem_responsavel)} sem responsável` },
              {
                r: t("Vendas este mês (até hoje)"),
                v: reais(r.extra.vendas_mes.valor_cents),
                s: `${r.extra.vendas_mes.quantidade} vendas`,
              },
            ].map((c) => (
              <div key={c.r} className="min-w-0 border-b border-border px-4 py-3 text-center xl:border-b-0">
                <p className="truncate text-xs font-medium text-text-muted" title={c.r}>
                  {c.r}
                </p>
                <p className="mt-1 whitespace-nowrap text-xl font-semibold tabular-nums text-text">{c.v}</p>
                <p className="truncate text-[11px] text-text-subtle">{c.s}</p>
              </div>
            ))}
            <div className="min-w-0 px-4 py-3">
              <p className="truncate text-xs font-medium text-text-muted">Meta mensal</p>
              {meta ? (
                <>
                  <p className="mt-1 whitespace-nowrap text-sm font-semibold tabular-nums text-text">{reais(meta)}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 rounded-full bg-surface-elevated">
                      <div className="h-1.5 rounded-full" style={{ width: `${progressoMeta ?? 0}%`, background: "var(--inochi-ouro, var(--color-accent))" }} />
                    </div>
                    <span className="text-[11px] tabular-nums text-text-muted">
                      {(progressoMeta ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-1 text-sm font-semibold text-text-muted">{t("Não definida")}</p>
                  <Link href="/app/painel" className="text-[11px] text-text underline underline-offset-2">
                    Definir no Painel
                  </Link>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

/* ── Fazer agora, nota e equipe ────────────────────────────────────────── */

function FazerAgora({ r }: { r: RespostaDashboard }) {
  const t = useT();
  const [esperandoAberto, setEsperandoAberto] = useState(false);
  const p = r.extra.pendencias;
  if (!p) return null;
  const despedidas = p.sem_resposta_despedida ?? 0;
  const lista = r.extra.aguardando ?? null;
  const extraResposta = [
    p.sem_resposta_24h > 0 ? `${INT.format(p.sem_resposta_24h)} ${t("há mais de 24h")}` : p.sem_resposta > 0 ? t("todas recentes") : null,
    despedidas > 0 ? `${INT.format(despedidas)} ${despedidas === 1 ? t("só agradeceu") : t("só agradeceram")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const itens = [
    {
      n: p.sem_resposta,
      mostrar: p.sem_resposta + despedidas > 0,
      rotulo: t("Conversas esperando resposta"),
      extra: extraResposta,
      href: "/app/inbox",
      // Com a lista na resposta, o card abre o painel para responder ou fechar dali.
      abrir: lista ? () => setEsperandoAberto(true) : undefined,
      tom: "text-error-fg bg-error-bg",
      Icone: ChatCircle,
    },
    { n: p.sem_responsavel, mostrar: p.sem_responsavel > 0, rotulo: t("Oportunidades sem responsável"), extra: t("abertas no funil"), href: `/app/pipelines/${r.pipeline.id}`, abrir: undefined, tom: "text-warning-fg bg-warning-bg", Icone: UserCircle },
    { n: p.tarefas_vencidas, mostrar: p.tarefas_vencidas > 0, rotulo: t("Tarefas vencidas"), extra: p.tarefas_hoje > 0 ? `+ ${INT.format(p.tarefas_hoje)} ${t("para hoje")}` : t("nenhuma para hoje"), href: "/app/tasks", abrir: undefined, tom: "text-error-fg bg-error-bg", Icone: CalendarX },
    { n: p.vendas_sem_valor, mostrar: p.vendas_sem_valor > 0, rotulo: t("Vendas sem valor"), extra: t("faturamento incompleto"), href: `/app/pipelines/${r.pipeline.id}`, abrir: undefined, tom: "text-warning-fg bg-warning-bg", Icone: Receipt },
  ].filter((i) => i.mostrar);
  if (itens.length === 0) return null;
  const classeDoItem =
    "group flex h-full w-full items-center gap-3 rounded-md border border-border px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 focus-visible:ring-offset-bg";
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-text">{t("Fazer agora")}</h2>
      {/* Colunas iguais ao número de itens: 3 ou 4 cards sempre ocupam a linha toda. */}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none">
        {itens.map((i) => {
          const miolo = (
            <>
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-md ${i.tom}`} aria-hidden>
                <i.Icone size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-text-muted">{i.rotulo}</span>
                <span className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold leading-none tabular-nums text-text">{INT.format(i.n)}</span>
                  <span className="truncate text-xs text-text-subtle" title={i.extra}>{i.extra}</span>
                </span>
              </span>
              <CaretRight size={16} className="shrink-0 text-text-subtle group-hover:text-text" aria-hidden />
            </>
          );
          return (
            <li key={i.rotulo}>
              {i.abrir ? (
                <button type="button" onClick={i.abrir} className={classeDoItem}>
                  {miolo}
                </button>
              ) : (
                <Link href={i.href} className={classeDoItem}>
                  {miolo}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {lista ? <EsperandoResposta aberto={esperandoAberto} aoMudar={setEsperandoAberto} lista={lista} /> : null}
    </section>
  );
}

const ROTULO_DO_TIPO: Record<string, string> = {
  audio: "Áudio",
  image: "Imagem",
  video: "Vídeo",
  document: "Documento",
  sticker: "Figurinha",
  reaction: "Reação",
};

/** Dias (fração) em texto curto: abaixo de 1 dia, em horas. */
function duracaoEmDias(v: number | null): string {
  if (v == null) return "—";
  if (v < 1) return `${Math.max(0, Math.round(v * 24))} h`;
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} d`;
}

function haQuanto(iso: string): string {
  const h = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000));
  if (h < 1) return "agora";
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/**
 * Painel do "Fazer agora": quem precisa de resposta e, à parte, quem só
 * agradeceu (0697). Abrir leva à conversa no Inbox; Fechar encerra a conversa
 * pela mesma rota em lote do Inbox. Uma mensagem nova do cliente reabre (0396).
 */
function EsperandoResposta({
  aberto,
  aoMudar,
  lista,
}: {
  aberto: boolean;
  aoMudar: (v: boolean) => void;
  lista: ConversaAguardando[];
}) {
  const t = useT();
  const qc = useQueryClient();
  const lote = useBulkConversations();
  const [fechadas, setFechadas] = useState<Set<string>>(() => new Set());
  const visiveis = lista.filter((c) => !fechadas.has(c.conversation_id));
  const pendentes = visiveis.filter((c) => !c.despedida);
  const despedidas = visiveis.filter((c) => c.despedida);

  const fechar = (ids: string[]) => {
    if (ids.length === 0) return;
    lote.mutate(
      { action: "close", ids },
      {
        onSuccess: (res) => {
          const feitos = res.data.resultados.filter((x) => x.feito).map((x) => x.id);
          setFechadas((s) => new Set([...s, ...feitos]));
          void qc.invalidateQueries({ queryKey: ["metrics", "dashboard"] });
        },
      },
    );
  };

  const linha = (c: ConversaAguardando) => (
    <li key={c.conversation_id} className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-text">{c.nome}</p>
        <p className="truncate text-xs text-text-muted">
          {c.previa ? c.previa : t(ROTULO_DO_TIPO[c.tipo ?? ""] ?? "Mensagem")}
        </p>
      </div>
      <span className="shrink-0 text-xs tabular-nums text-text-subtle">{t(haQuanto(c.last_inbound_at))}</span>
      <Button asChild size="sm" variant="outline">
        <Link href={`/app/inbox?id=${encodeURIComponent(c.conversation_id)}`}>{t("Abrir")}</Link>
      </Button>
      <Button size="sm" variant="ghost" disabled={lote.isPending} onClick={() => fechar([c.conversation_id])}>
        {t("Fechar")}
      </Button>
    </li>
  );

  return (
    <Sheet open={aberto} onOpenChange={aoMudar}>
      <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t("Conversas esperando resposta")}</SheetTitle>
          <SheetDescription>
            {t("A última mensagem é do cliente. Feche as que já terminaram: se o cliente escrever de novo, a conversa volta a abrir.")}
          </SheetDescription>
        </SheetHeader>

        <section>
          <h3 className="text-sm font-semibold text-text">
            {t("Precisam de resposta")} <span className="font-normal tabular-nums text-text-muted">{INT.format(pendentes.length)}</span>
          </h3>
          {pendentes.length === 0 ? (
            <p className="py-3 text-sm text-text-muted">{t("Nenhuma conversa esperando resposta.")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {pendentes.map(linha)}
            </ul>
          )}
        </section>

        {despedidas.length > 0 ? (
          <section>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-text">
                {t("Só agradeceram")} <span className="font-normal tabular-nums text-text-muted">{INT.format(despedidas.length)}</span>
              </h3>
              <Button
                size="sm"
                variant="outline"
                disabled={lote.isPending}
                onClick={() => fechar(despedidas.map((c) => c.conversation_id))}
              >
                {t("Fechar todas")}
              </Button>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              {t("A última mensagem foi um agradecimento, um ok ou uma figurinha. Não contam como esperando resposta.")}
            </p>
            <ul className="divide-y divide-border">
              {despedidas.map(linha)}
            </ul>
          </section>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function NotaBadge({ nota }: { nota: "quente" | "morno" | "frio" }) {
  const v = nota === "quente" ? "success" : nota === "morno" ? "warning" : "neutral";
  const t = nota === "quente" ? "Quente" : nota === "morno" ? "Morno" : "Frio";
  return <Badge variant={v}>{t}</Badge>;
}

function tempo(seg: number | null): string {
  if (seg == null) return "—";
  if (seg < 60) return `${Math.round(seg)}s`;
  if (seg < 3600) return `${Math.round(seg / 60)} min`;
  if (seg < 86400) return `${(seg / 3600).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
  return `${(seg / 86400).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} d`;
}

function PorAtendente({ equipe, semDono }: { equipe: RespostaDashboard["equipe"]; semDono: number }) {
  const t = useT();
  return (
    <Cartao
      titulo="Desempenho por atendente"
      rodape={
        semDono > 0 ? (
          <span className="text-warning-fg">
            {INT.format(semDono)} {t("leads do período estão sem responsável e não entram na conta de ninguém.")}
          </span>
        ) : undefined
      }
      info="Leads: recebidos no período como responsável. Conversão: vendas ÷ leads. Tempo de resposta: mediana entre a primeira mensagem do cliente numa conversa nova e a primeira resposta humana."
    >
      {equipe == null ? (
        <p className="px-4 py-3 text-sm text-text-muted">{t("Não consegui ler a equipe agora.")}</p>
      ) : equipe.length === 0 ? (
        <p className="px-4 py-3 text-sm text-text-muted">{t("Sem atividade de atendentes no período.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className={TH}>Atendente</th>
                <th className={`${TH} text-right`}>Leads</th>
                <th className={`${TH} text-right`}>Agend.</th>
                <th className={`${TH} text-right`}>Vendas</th>
                <th className={`${TH} text-right`}>{t("Conversão")}</th>
                <th className={`${TH} text-right`}>Tempo de resposta</th>
                <th className={`${TH} text-right`}>Mensagens</th>
              </tr>
            </thead>
            <tbody>
              {equipe.map((p) => (
                <tr key={p.user_id} className="border-b border-border/60 last:border-0">
                  <td className={TD}>
                    <span className="flex min-w-0 items-center gap-2">
                      <AvatarDoContato nome={p.nome ?? "?"} />
                      <span className="truncate text-text">{p.nome ?? t("Sem nome")}</span>
                    </span>
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{INT.format(p.leads)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{INT.format(p.agendamentos)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{INT.format(p.vendas)}</td>
                  <td className={`${TD} text-right tabular-nums`}>
                    {p.conversao == null ? "—" : `${(p.conversao * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}
                  </td>
                  <td className={`${TD} text-right tabular-nums`} title={`${p.amostra_resposta} conversas medidas`}>
                    {tempo(p.resposta_p50_segundos)}
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{INT.format(p.mensagens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Cartao>
  );
}
