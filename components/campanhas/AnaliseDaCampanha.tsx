"use client";
/**
 * A análise de uma campanha: vendas, engajamento, quem bloqueou e o que falhou,
 * mais a gaveta com o público usado e a mensagem no celular.
 *
 * Serve às duas origens. Na campanha do CRM as abas de bloqueio e erro listam
 * pessoas; no histórico importado só existe o total, e a aba diz isso em vez de
 * mostrar uma lista vazia, que se leria como "ninguém bloqueou".
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";

import { CartaoDeNumero, inteiro, nomeDaOrigem, porcento, reais } from "@/components/campanhas/numeros";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDestinatarios } from "@/hooks/campanhas/useCampanhas";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useFusoDaOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { classificarFalhaDeDisparo } from "@/lib/campanhas/disparo-oficial";
import {
  bounce,
  DIAS_DE_ATRIBUICAO,
  engajamento,
  razao,
  type AnaliseDaCampanha as Analise,
  type EtapaDoFunilDaCampanha,
} from "@/lib/campanhas/relatorio";
import { copyToClipboard } from "@/lib/clipboard";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  ChartBar,
  ChatCircle,
  CheckCircle,
  CurrencyDollar,
  Eye,
  PaperPlaneTilt,
  ShoppingCart,
  Warning,
} from "@/lib/ui/icons";

/** Três matizes validados para daltonismo no fundo claro e no escuro. */
const COR = { lidas: "#2a78d6", cliques: "#c2661b", respostas: "#12a594" } as const;

const ROTULO_DA_ETAPA: Record<EtapaDoFunilDaCampanha["etapa"], string> = {
  recebido: "Recebido",
  lido: "Lido",
  engajado: "Engajado",
};

export function AbasDaAnalise({
  analise,
  por,
  onPor,
  envio,
}: {
  analise: Analise;
  por: "dia" | "hora";
  onPor: (por: "dia" | "hora") => void;
  /** A operação da campanha do CRM (lista, ritmo, mensagem). Ausente no histórico. */
  envio?: ReactNode;
}) {
  const t = useT();
  const { resumo } = analise;
  // Quem ainda não saiu não tem o que analisar: abre na operação.
  const inicial = envio && resumo.enviada_em === null ? "envio" : "vendas";
  return (
    <Tabs defaultValue={inicial} className="space-y-4">
      <TabsList>
        {envio ? <TabsTrigger value="envio">{t("Envio e lista")}</TabsTrigger> : null}
        <TabsTrigger value="vendas">{t("Performance de vendas")}</TabsTrigger>
        <TabsTrigger value="engajamento">{t("Engajamento da campanha")}</TabsTrigger>
        <TabsTrigger value="bloqueados">{t("Clientes bloqueados")}</TabsTrigger>
        <TabsTrigger value="erros">{t("Erros de envio")}</TabsTrigger>
      </TabsList>
      {envio ? (
        <TabsContent value="envio" className="space-y-4">
          {envio}
        </TabsContent>
      ) : null}
      <TabsContent value="vendas" className="space-y-4">
        <Vendas analise={analise} />
      </TabsContent>
      <TabsContent value="engajamento" className="space-y-4">
        <Engajamento analise={analise} por={por} onPor={onPor} />
      </TabsContent>
      <TabsContent value="bloqueados">
        {resumo.origem === "crm" ? (
          <ListaDePessoas id={resumo.id} tipo="bloqueados" />
        ) : (
          <SoTotal origem={resumo.origem} total={resumo.opt_out} texto={t("clientes ficaram bloqueados: pediram para sair ou têm número inválido.")} />
        )}
      </TabsContent>
      <TabsContent value="erros">
        {resumo.origem === "crm" ? (
          <ListaDePessoas id={resumo.id} tipo="erros" />
        ) : (
          <SoTotal origem={resumo.origem} total={resumo.erros} texto={t("mensagens não foram entregues.")} />
        )}
      </TabsContent>
    </Tabs>
  );
}

function Vendas({ analise }: { analise: Analise }) {
  const t = useT();
  const { resumo: r, funil } = analise;
  const topo = funil[0]?.pessoas ?? 0;
  const roi = (receita: number | null) => {
    if (receita === null) return "—";
    const x = razao(receita, r.custo_centavos);
    return x === null ? "—" : `${x.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}x`;
  };
  return (
    <>
      <Card className="space-y-4 p-4">
        <div>
          <h2 className="font-medium">{t("Performance de vendas")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Considera compras fechadas em até")} {DIAS_DE_ATRIBUICAO} {t("dias depois do envio.")}
          </p>
        </div>
        <ol className="space-y-3">
          {funil.map((e) => {
            const parte = razao(e.pessoas, topo);
            return (
              <li key={e.etapa} className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                  <span className="font-medium">{t(ROTULO_DA_ETAPA[e.etapa])}</span>
                  <span className="tabular-nums text-text-muted">
                    {inteiro(e.pessoas)} · {porcento(parte)} · {reais(e.receita_centavos)} · {inteiro(e.pedidos)}{" "}
                    {t("pedidos")} · ROI {roi(e.receita_centavos)}
                  </span>
                </div>
                <div className="h-6 overflow-hidden rounded-md bg-surface-elevated">
                  <div
                    className="h-full rounded-r-md"
                    style={{ width: `${Math.min(100, (parte ?? 0) * 100)}%`, backgroundColor: COR.lidas }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </Card>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <CartaoDeNumero
          rotulo={t("Faturamento")}
          ajuda={t("Soma das vendas fechadas em até 7 dias depois do envio.")}
          valor={reais(r.receita_centavos)}
          Icone={CurrencyDollar}
        />
        <CartaoDeNumero
          rotulo={t("Custo total")}
          ajuda={
            r.origem === "crm"
              ? t("Estimativa: mensagens entregues vezes o preço de marketing da Meta no Brasil.")
              : t("O custo que a ferramenta de origem cobrou por esta campanha.")
          }
          valor={reais(r.custo_centavos)}
          Icone={PaperPlaneTilt}
        />
        <CartaoDeNumero
          rotulo={t("ROI estimado")}
          ajuda={t("Faturamento dividido pelo custo.")}
          valor={roi(r.receita_centavos)}
          Icone={ChartBar}
        />
        <CartaoDeNumero
          rotulo={t("Taxa de conversão")}
          ajuda={t("Pedidos divididos pelas mensagens enviadas.")}
          valor={porcento(razao(r.pedidos, r.enviadas))}
          Icone={ShoppingCart}
        />
        <CartaoDeNumero
          rotulo={t("Ticket médio")}
          ajuda={t("Faturamento dividido pelos pedidos.")}
          valor={reais(r.pedidos > 0 ? r.receita_centavos / r.pedidos : null)}
          Icone={CurrencyDollar}
        />
        <CartaoDeNumero
          rotulo={t("Engajamento")}
          ajuda={t("Respostas e cliques divididos pelas mensagens enviadas.")}
          valor={porcento(engajamento(r))}
          Icone={ChatCircle}
        />
      </div>
    </>
  );
}

function rotuloDoMomento(momento: string): string {
  const [dia = "", hora] = momento.split("T");
  const [, m, d] = dia.split("-");
  return hora ? `${d}/${m} ${hora}` : `${d}/${m}`;
}

function Engajamento({
  analise,
  por,
  onPor,
}: {
  analise: Analise;
  por: "dia" | "hora";
  onPor: (por: "dia" | "hora") => void;
}) {
  const t = useT();
  const { resumo: r, serie } = analise;
  const nomes: Record<string, string> = { lidas: t("Lidas"), cliques: t("Cliques"), respostas: t("Respostas") };
  return (
    <>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-medium">{t("Engajamento da campanha")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Acompanhe a evolução das leituras, cliques e respostas.")}
            </p>
          </div>
          {analise.tem_por_hora ? (
            <select
              className="h-9 rounded-md border border-border bg-surface px-2 text-sm"
              value={por}
              onChange={(e) => onPor(e.target.value === "hora" ? "hora" : "dia")}
              aria-label={t("Agrupar por")}
            >
              <option value="dia">{t("Por dia")}</option>
              <option value="hora">{t("Por hora")}</option>
            </select>
          ) : null}
        </div>
        {serie.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {t("Ainda não há leituras nem respostas.")}
          </p>
        ) : (
          <>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={serie} barGap={2} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-border)" />
                  <XAxis
                    dataKey="momento"
                    tickFormatter={rotuloDoMomento}
                    tick={{ fontSize: 12, fill: "var(--color-text-muted)" }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    width={44}
                    tick={{ fontSize: 12, fill: "var(--color-text-muted)" }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--color-surface-elevated)" }}
                    contentStyle={{
                      background: "var(--color-surface)",
                      border: "1px solid var(--color-border)",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(m) => {
                      const p = serie.find((x) => x.momento === m);
                      return `${rotuloDoMomento(String(m))} · ${t("vendas")} ${reais(p?.receita_centavos ?? 0)}`;
                    }}
                    formatter={(v, nome) => [inteiro(Number(v)), nomes[String(nome)] ?? String(nome)]}
                  />
                  <Legend
                    verticalAlign="top"
                    height={28}
                    formatter={(nome) => (
                      <span className="text-xs text-text-muted">{nomes[String(nome)] ?? String(nome)}</span>
                    )}
                  />
                  <Bar dataKey="lidas" fill={COR.lidas} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="cliques" fill={COR.cliques} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="respostas" fill={COR.respostas} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer text-text-muted">{t("Ver em tabela")}</summary>
              <Table className="mt-2">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Data")}</TableHead>
                    <TableHead className="text-right">{t("Lidas")}</TableHead>
                    <TableHead className="text-right">{t("Cliques")}</TableHead>
                    <TableHead className="text-right">{t("Respostas")}</TableHead>
                    <TableHead className="text-right">{t("Total em vendas")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {serie.map((p) => (
                    <TableRow key={p.momento}>
                      <TableCell>{rotuloDoMomento(p.momento)}</TableCell>
                      <TableCell className="text-right tabular-nums">{inteiro(p.lidas)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.cliques === null ? "—" : inteiro(p.cliques)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{inteiro(p.respostas)}</TableCell>
                      <TableCell className="text-right tabular-nums">{reais(p.receita_centavos)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </details>
          </>
        )}
      </Card>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <CartaoDeNumero
          rotulo={t("Disparos")}
          ajuda={t("Pessoas para quem a campanha tentou enviar.")}
          valor={inteiro(r.destinatarios)}
          Icone={PaperPlaneTilt}
        />
        <CartaoDeNumero
          rotulo={t("Disparos entregues")}
          ajuda={t("Mensagens que chegaram no celular da pessoa.")}
          valor={inteiro(r.entregues)}
          Icone={CheckCircle}
        />
        <CartaoDeNumero
          rotulo={t("Lidas")}
          ajuda={t("Quem desligou a confirmação de leitura não aparece aqui.")}
          valor={inteiro(r.lidas)}
          detalhe={porcento(razao(r.lidas, r.entregues))}
          Icone={Eye}
        />
        <CartaoDeNumero
          rotulo={t("Cliques")}
          ajuda={t("Toques em link ou botão da mensagem. Traço quer dizer que não foi medido.")}
          valor={inteiro(r.cliques)}
          Icone={ChartBar}
        />
        <CartaoDeNumero
          rotulo={t("Respostas")}
          ajuda={t("Pessoas que responderam à mensagem.")}
          valor={inteiro(r.respostas)}
          detalhe={porcento(razao(r.respostas, r.enviadas))}
          Icone={ChatCircle}
        />
        <CartaoDeNumero
          rotulo={t("Bounce rate")}
          ajuda={t("Mensagens com erro divididas pelos destinatários.")}
          valor={porcento(bounce(r))}
          Icone={Warning}
        />
      </div>
    </>
  );
}

function SoTotal({ origem, total, texto }: { origem: string; total: number; texto: string }) {
  const t = useT();
  return (
    <Card className="p-6 text-center">
      <p className="text-3xl font-semibold tabular-nums">{inteiro(total)}</p>
      <p className="mt-1 text-sm">{texto}</p>
      <p className="mt-3 text-sm text-muted-foreground">
        {t("O CRM guarda só o total desta campanha. A lista de pessoas continua em")} {nomeDaOrigem(origem)}.
      </p>
    </Card>
  );
}

function ListaDePessoas({ id, tipo }: { id: string; tipo: "bloqueados" | "erros" }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const fuso = useFusoDaOrg();
  const q = useDestinatarios(id, { status: tipo === "erros" ? "failed" : "opted_out" });
  const linhas = q.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{tipo === "erros" ? t("Erros de envio") : t("Clientes bloqueados")}</h2>
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/v1/campaigns/${id}/recipients/export?tipo=${tipo}`}>{t("Exportar")}</a>
        </Button>
      </div>
      {q.isError ? (
        <p className="text-sm text-error-fg">{t("Não foi possível carregar a lista.")}</p>
      ) : linhas.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {q.isLoading
            ? t("Carregando…")
            : tipo === "erros"
              ? t("Nenhum erro de envio.")
              : t("Ninguém pediu para parar de receber.")}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("Data")}</TableHead>
              <TableHead>{t("Cliente")}</TableHead>
              <TableHead>{t("Razão")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {linhas.map((d) => {
              // Em "bloqueados" a data é a do PEDIDO, não a do disparo que o motivou.
              const quando =
                (tipo === "bloqueados" ? d.opted_out_at : null) ?? d.sent_at ?? d.created_at;
              return (
                <TableRow key={d.id}>
                  <TableCell className="whitespace-nowrap">
                    {quando ? new Date(quando).toLocaleString(tag, { dateStyle: "short", timeStyle: "short", timeZone: fuso }) : "—"}
                  </TableCell>
                  <TableCell>{rotuloDoContato(d.contacts, t)}</TableCell>
                  <TableCell>
                    {tipo === "erros"
                      ? t(classificarFalhaDeDisparo(d.last_error_code ?? null, null).motivo)
                      : t("Pediu para não receber mais")}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {q.hasNextPage ? (
        <Button variant="outline" size="sm" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {t("Carregar mais")}
        </Button>
      ) : null}
    </Card>
  );
}

/** O botão "Ver detalhes da campanha" e a gaveta que ele abre. */
export function DetalhesDaCampanha({ analise }: { analise: Analise }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const fuso = useFusoDaOrg();
  const [aberta, setAberta] = useState(false);
  const { resumo: r, segmentacao, mensagem } = analise;
  const copiar = async () => {
    const texto = segmentacao.map((f) => `${t(f.filtro)}: ${t(f.valor)}`).join("\n");
    if (await copyToClipboard(texto)) toast.success(t("Filtros copiados."));
    else toast.error(t("Não foi possível copiar."));
  };
  return (
    <>
      <Button variant="outline" onClick={() => setAberta(true)}>
        <Eye size={16} aria-hidden />
        <span>{t("Ver detalhes da campanha")}</span>
      </Button>
      <Sheet open={aberta} onOpenChange={setAberta}>
        <SheetContent className="w-full space-y-5 overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{t("Detalhes da campanha")}</SheetTitle>
            <SheetDescription>{r.nome}</SheetDescription>
          </SheetHeader>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="min-w-0">
              <dt className="text-text-muted">{t("Nome do template")}</dt>
              <dd className="break-words font-medium">{r.modelo ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-text-muted">{t("Data de envio")}</dt>
              <dd className="font-medium">
                {r.enviada_em
                  ? new Date(r.enviada_em).toLocaleString(tag, { dateStyle: "short", timeStyle: "short", timeZone: fuso })
                  : "—"}
              </dd>
            </div>
          </dl>
          <section className="space-y-3">
            <h3 className="font-medium">{t("Segmentação utilizada")}</h3>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link
                  href={`/app/campaigns/new?${r.origem === "crm" ? "copiar" : "copiar_importada"}=${r.id}`}
                >
                  {t("Aplicar segmentação")}
                </Link>
              </Button>
              <Button size="sm" variant="outline" onClick={() => void copiar()} disabled={segmentacao.length === 0}>
                {t("Copiar filtros")}
              </Button>
            </div>
            {segmentacao.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("Nenhum filtro registrado.")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Filtro")}</TableHead>
                    <TableHead>{t("Valor")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {segmentacao.map((f) => (
                    <TableRow key={f.filtro}>
                      <TableCell>{t(f.filtro)}</TableCell>
                      <TableCell className="break-all">{t(f.valor)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
          <section className="space-y-2">
            <h3 className="font-medium">{t("Mensagem")}</h3>
            <PreviaNoCelular texto={mensagem} />
          </section>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** A mensagem como a pessoa viu: balão dentro de um celular. */
function PreviaNoCelular({ texto }: { texto: string | null }) {
  const t = useT();
  return (
    <div className="mx-auto w-full max-w-xs overflow-hidden rounded-[2rem] border-8 border-neutral-900 bg-surface-elevated">
      <div className="bg-accent-700 px-4 py-3 text-sm font-medium text-white">WhatsApp</div>
      <div className="min-h-64 p-3">
        <div className="rounded-lg rounded-tl-none bg-surface p-3 text-sm shadow-sm">
          <p className="whitespace-pre-wrap break-words">{texto?.trim() || t("Mensagem não registrada.")}</p>
        </div>
      </div>
    </div>
  );
}
