"use client";
/**
 * O relatório de campanhas: os cartões do período e a lista com os números de
 * cada uma — no desenho que a equipe já usava na ferramenta anterior.
 *
 * Os cartões somam o que está NA LISTA (mesmo período, busca e situação). Total
 * de um recorte ao lado da lista de outro é o tipo de número que ninguém
 * consegue conferir.
 */
import Link from "next/link";
import { useMemo, useState } from "react";

import { EstadoDaCampanha, rotuloDoEstado } from "@/components/campanhas/EstadoDaCampanha";
import { CartaoDeNumero, inteiro, nomeDaOrigem, porcento, reais } from "@/components/campanhas/numeros";
import { EmptyState } from "@/components/empty";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useQualidadeDosNumeros } from "@/hooks/campanhas/useCampanhas";
import { useRelatorioDeCampanhas } from "@/hooks/campanhas/useRelatorioDeCampanhas";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useFusoDaOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { celula } from "@/lib/campanhas/exportacao";
import {
  bounce,
  engajamento,
  filtrarRelatorio,
  razao,
  totaisDoRelatorio,
  type LinhaDoRelatorio,
} from "@/lib/campanhas/relatorio";
import { STATUS_DA_CAMPANHA } from "@/lib/campanhas/tipos";
import {
  ArrowsClockwise,
  BookOpen,
  ChatCircle,
  CurrencyDollar,
  DownloadSimple,
  Eye,
  Megaphone,
  PaperPlaneTilt,
  Phone,
  Plus,
  ShoppingCart,
  Warning,
} from "@/lib/ui/icons";

const ROTULO_DA_QUALIDADE: Record<string, string> = {
  GREEN: "Alta",
  YELLOW: "Média",
  RED: "Baixa",
  UNKNOWN: "Sem classificação ainda",
};

const POR_PAGINA = 20;
/** Mais que isto não cabe lado a lado numa tela de notebook. */
const MAXIMO_NA_COMPARACAO = 4;

const caminho = (l: LinhaDoRelatorio) =>
  l.origem === "crm" ? `/app/campaigns/${l.id}` : `/app/campaigns/imported/${l.id}`;

export function ListaDeCampanhas({ temGuia = false }: { temGuia?: boolean }) {
  const t = useT();
  // A data segue quem está lendo, não o idioma de quem escreveu a tela.
  const tag = useTagDeIdioma();
  const fuso = useFusoDaOrg();
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [busca, setBusca] = useState("");
  const [status, setStatus] = useState("");
  const [pagina, setPagina] = useState(0);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [comparando, setComparando] = useState(false);

  const q = useRelatorioDeCampanhas();
  const qualidade = useQualidadeDosNumeros();
  const todas = useMemo(() => q.data ?? [], [q.data]);
  const linhas = useMemo(
    () => filtrarRelatorio(todas, { de, ate, busca, status }),
    [todas, de, ate, busca, status],
  );
  const totais = useMemo(() => totaisDoRelatorio(linhas), [linhas]);
  const paginas = Math.max(1, Math.ceil(linhas.length / POR_PAGINA));
  const atual = Math.min(pagina, paginas - 1);
  const visiveis = linhas.slice(atual * POR_PAGINA, (atual + 1) * POR_PAGINA);
  const comparadas = todas.filter((l) => marcadas.includes(l.id));

  const data = (l: LinhaDoRelatorio) =>
    l.enviada_em
      ? new Date(l.enviada_em).toLocaleString(tag, { dateStyle: "short", timeStyle: "short", timeZone: fuso })
      : t("Ainda não enviada");
  const mudar = (f: () => void) => {
    f();
    setPagina(0);
  };

  function exportar() {
    const cabecalho = [
      "Data de envio", "Campanha", "Template", "Origem", "Destinatários", "Enviadas", "Entregues", "Lidas",
      "Cliques", "Respostas", "Erros", "Receita (R$)", "Custo (R$)", "Situação",
    ].map((c) => t(c));
    const valor = (centavos: number) => (centavos / 100).toFixed(2).replace(".", ",");
    const corpo = linhas.map((l) => [
      l.enviada_em ? data(l) : "", l.nome, l.modelo ?? "", l.origem === "crm" ? "CRM" : nomeDaOrigem(l.origem),
      l.destinatarios, l.enviadas, l.entregues, l.lidas, l.cliques ?? "", l.respostas, l.erros,
      valor(l.receita_centavos), valor(l.custo_centavos), t(rotuloDoEstado(l.status)),
    ]);
    const csv = [cabecalho, ...corpo].map((r) => r.map(celula).join(";")).join("\r\n") + "\r\n";
    // BOM: o Excel em português abre UTF-8 sem acento quebrado.
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "campanhas.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const numeros = qualidade.data ?? [];
  const primeiro = numeros[0];
  const valorDaQualidade = !primeiro
    ? "—"
    : primeiro.erro
      ? t("não foi possível ler")
      : t(ROTULO_DA_QUALIDADE[primeiro.qualidade ?? ""] ?? primeiro.qualidade ?? "—");
  const detalheDaQualidade = !primeiro
    ? t("nenhum número oficial conectado")
    : [
        primeiro.telefone,
        primeiro.limite ? `${t("limite")} ${primeiro.limite}` : null,
        numeros.length > 1 ? `+${numeros.length - 1}` : null,
      ]
        .filter(Boolean)
        .join(" · ");

  return (
    <div className="space-y-4 p-6">
      {/* `flex-wrap`: sem espaço, a barra de botões desce inteira; antes ela quebrava no meio. */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Relatórios de Campanhas")}</h1>
          {temGuia ? (
            <a
              href="/api/v1/campaigns/guide"
              download
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              <BookOpen size={16} aria-hidden />
              <span>{t("Baixar guia de uso")}</span>
            </a>
          ) : null}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="rel-de" className="text-xs">{t("De")}</Label>
            <Input id="rel-de" type="date" className="h-9 w-36" value={de} max={ate || undefined} onChange={(e) => mudar(() => setDe(e.target.value))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rel-ate" className="text-xs">{t("Até")}</Label>
            <Input id="rel-ate" type="date" className="h-9 w-36" value={ate} min={de || undefined} onChange={(e) => mudar(() => setAte(e.target.value))} />
          </div>
          <Button variant="outline" disabled={comparadas.length < 2} onClick={() => setComparando(true)}>
            {t("Comparar")} ({comparadas.length})
          </Button>
          <Button variant="outline" disabled={linhas.length === 0} onClick={exportar}>
            <DownloadSimple size={16} aria-hidden />
            <span>{t("Exportar")}</span>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/app/campaigns/settings">{t("Configuração")}</Link>
          </Button>
          <Button asChild>
            <Link href="/app/campaigns/new">
              <Plus size={16} weight="bold" aria-hidden />
              <span>{t("Nova campanha")}</span>
            </Link>
          </Button>
        </div>
      </header>

      {q.isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : q.isError ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Erro ao carregar as campanhas.")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => q.refetch()}>
            {t("Tentar novamente")}
          </Button>
        </Card>
      ) : todas.length === 0 ? (
        <Card className="p-2">
          <EmptyState
            icon={Megaphone}
            headline={t("Nenhuma campanha ainda.")}
            subcopy={t(
              "Uma campanha fala com uma lista de contatos que você escolhe, no ritmo do número — nunca em rajada.",
            )}
            primary={{ label: t("Nova campanha"), href: "/app/campaigns/new" }}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <CartaoDeNumero
              rotulo={t("Qualidade do nº")}
              ajuda={t("Como a Meta classifica o número oficial hoje. Qualidade baixa reduz quanto dá para enviar por dia.")}
              valor={valorDaQualidade}
              detalhe={detalheDaQualidade}
              Icone={Phone}
            />
            <CartaoDeNumero
              rotulo={t("Total de receita")}
              ajuda={t("Soma das vendas fechadas em até 7 dias depois do envio.")}
              valor={reais(totais.receita_centavos)}
              Icone={CurrencyDollar}
            />
            <CartaoDeNumero
              rotulo={t("Total de investimento")}
              ajuda={t("Quanto custou enviar. Nas campanhas do CRM é uma estimativa pela tabela da Meta.")}
              valor={reais(totais.custo_centavos)}
              Icone={ShoppingCart}
            />
            <CartaoDeNumero
              rotulo={t("Total de campanhas")}
              ajuda={t("Campanhas que já começaram a enviar. Rascunho não conta.")}
              valor={inteiro(totais.campanhas)}
              Icone={Megaphone}
            />
            <CartaoDeNumero
              rotulo={t("Total de disparos")}
              ajuda={t("Mensagens enviadas, sem contar as que deram erro.")}
              valor={inteiro(totais.enviadas)}
              detalhe={`${inteiro(totais.destinatarios)} ${t("destinatários")}`}
              Icone={PaperPlaneTilt}
            />
            <CartaoDeNumero
              rotulo={t("Engajamento")}
              ajuda={t("Respostas e cliques divididos pelas mensagens enviadas.")}
              valor={porcento(totais.engajamento)}
              Icone={ChatCircle}
            />
            <CartaoDeNumero
              rotulo={t("Bounce rate")}
              ajuda={t("Mensagens com erro divididas pelos destinatários.")}
              valor={porcento(totais.bounce)}
              Icone={Warning}
            />
            <CartaoDeNumero
              rotulo={t("Taxa de reativação")}
              ajuda={t("Pedidos em até 7 dias divididos pelas mensagens enviadas.")}
              valor={porcento(totais.reativacao)}
              detalhe={`${t("média")}: ${
                totais.reativacao_media === null
                  ? "—"
                  : totais.reativacao_media.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              }/${t("campanha")}`}
              Icone={ArrowsClockwise}
            />
          </div>

          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-medium">{t("Listagem de Campanhas")}</h2>
                <p className="text-sm text-muted-foreground">
                  {t("Mostrando")} {linhas.length} {linhas.length === 1 ? t("resultado em WhatsApp") : t("resultados em WhatsApp")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="h-9 rounded-md border border-border bg-surface px-2 text-sm"
                  value={status}
                  onChange={(e) => mudar(() => setStatus(e.target.value))}
                  aria-label={t("Situação")}
                >
                  <option value="">{t("Todas")}</option>
                  {STATUS_DA_CAMPANHA.map((s) => (
                    <option key={s} value={s}>
                      {t(rotuloDoEstado(s))}
                    </option>
                  ))}
                </select>
                <Input
                  className="h-9 w-56"
                  type="search"
                  value={busca}
                  onChange={(e) => mudar(() => setBusca(e.target.value))}
                  placeholder={t("Buscar campanha")}
                  aria-label={t("Buscar campanha")}
                />
              </div>
            </div>

            {linhas.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("Nenhuma campanha com esses filtros.")}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="text-xs uppercase">
                    <TableHead className="w-8"><span className="sr-only">{t("Comparar")}</span></TableHead>
                    <TableHead>{t("Data de envio")}</TableHead>
                    <TableHead>{t("Template")}</TableHead>
                    <TableHead className="text-right">{t("Destinatários")}</TableHead>
                    <TableHead className="text-right">{t("Enviadas")}</TableHead>
                    <TableHead className="text-right">{t("Lidas")}</TableHead>
                    <TableHead className="text-right">{t("Cliques")}</TableHead>
                    <TableHead className="text-right">{t("Respostas")}</TableHead>
                    <TableHead className="text-right">{t("Erros")}</TableHead>
                    <TableHead>{t("Situação")}</TableHead>
                    <TableHead className="text-right">{t("Ações")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visiveis.map((l) => {
                    const marcada = marcadas.includes(l.id);
                    return (
                      <TableRow key={`${l.origem}:${l.id}`}>
                        <TableCell>
                          <input
                            type="checkbox"
                            checked={marcada}
                            disabled={!marcada && marcadas.length >= MAXIMO_NA_COMPARACAO}
                            onChange={() =>
                              setMarcadas((m) => (marcada ? m.filter((x) => x !== l.id) : [...m, l.id]))
                            }
                            aria-label={`${t("Comparar")} ${l.nome} ${data(l)}`}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{data(l)}</TableCell>
                        <TableCell className="max-w-72">
                          <Link href={caminho(l)} className="block truncate font-medium hover:underline" title={l.nome}>
                            {l.nome}
                          </Link>
                          {l.origem !== "crm" ? (
                            <Badge variant="neutral" className="mt-1">
                              {t("Importada da")} {nomeDaOrigem(l.origem)}
                            </Badge>
                          ) : l.modelo && l.modelo !== l.nome ? (
                            <span className="block truncate text-xs text-text-muted">{l.modelo}</span>
                          ) : null}
                        </TableCell>
                        {[l.destinatarios, l.enviadas, l.lidas, l.cliques, l.respostas, l.erros].map((v, i) => (
                          <TableCell key={i} className="text-right tabular-nums">{inteiro(v)}</TableCell>
                        ))}
                        <TableCell className="whitespace-nowrap"><EstadoDaCampanha status={l.status} /></TableCell>
                        <TableCell className="text-right">
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={caminho(l)} aria-label={`${t("Ver análise de")} ${l.nome} ${data(l)}`}>
                              <Eye size={18} aria-hidden />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}

            {linhas.length > 0 ? (
              <div className="flex items-center justify-between gap-3 text-sm text-text-muted">
                <span>
                  {atual * POR_PAGINA + 1}–{Math.min(linhas.length, (atual + 1) * POR_PAGINA)} {t("de")} {linhas.length}{" "}
                  {t("campanhas")}
                </span>
                {paginas > 1 ? (
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={atual === 0} onClick={() => setPagina(atual - 1)}>
                      {t("Anterior")}
                    </Button>
                    <Button size="sm" variant="outline" disabled={atual >= paginas - 1} onClick={() => setPagina(atual + 1)}>
                      {t("Próxima")}
                    </Button>
                  </span>
                ) : null}
              </div>
            ) : null}
          </Card>
        </>
      )}

      <Dialog open={comparando} onOpenChange={setComparando}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t("Comparar campanhas")}</DialogTitle>
            <DialogDescription>{t("Os números das campanhas marcadas, lado a lado.")}</DialogDescription>
          </DialogHeader>
          <Comparacao linhas={comparadas} data={data} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Comparacao({ linhas, data }: { linhas: LinhaDoRelatorio[]; data: (l: LinhaDoRelatorio) => string }) {
  const t = useT();
  const medidas: Array<[string, (l: LinhaDoRelatorio) => string]> = [
    [t("Destinatários"), (l) => inteiro(l.destinatarios)],
    [t("Enviadas"), (l) => inteiro(l.enviadas)],
    [t("Lidas"), (l) => `${inteiro(l.lidas)} (${porcento(razao(l.lidas, l.entregues))})`],
    [t("Cliques"), (l) => inteiro(l.cliques)],
    [t("Respostas"), (l) => inteiro(l.respostas)],
    [t("Engajamento"), (l) => porcento(engajamento(l))],
    [t("Erros"), (l) => inteiro(l.erros)],
    [t("Bounce rate"), (l) => porcento(bounce(l))],
    [t("Receita"), (l) => reais(l.receita_centavos)],
    [t("Custo total"), (l) => reais(l.custo_centavos)],
  ];
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead />
          {linhas.map((l) => (
            <TableHead key={l.id} className="text-right align-bottom">
              <span className="block break-all">{l.nome}</span>
              <span className="block text-xs font-normal">{data(l)}</span>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {medidas.map(([rotulo, valor]) => (
          <TableRow key={rotulo}>
            <TableCell className="text-text-muted">{rotulo}</TableCell>
            {linhas.map((l) => (
              <TableCell key={l.id} className="text-right tabular-nums">{valor(l)}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
