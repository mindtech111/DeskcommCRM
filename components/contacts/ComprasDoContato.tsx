"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useComprasDoContato } from "@/hooks/contacts/useComprasDoContato";
import { useT } from "@/hooks/i18n/useT";
import { dataDaCompra, type LinhaDeCompra, type ResumoDeCompras } from "@/lib/contacts/compras";
import { formatValorDoNegocio } from "@/lib/money";

function textoDoIntervalo(dias: number | null, t: (texto: string) => string): string {
  if (dias === null) return "—";
  if (dias === 0) return t("mesmo dia");
  return `${dias} ${dias === 1 ? t("dia") : t("dias")}`;
}

function textoDaMedia(media: number | null, t: (texto: string) => string): string {
  if (media === null) return "—";
  const n = Number.isInteger(media) ? String(media) : media.toFixed(1).replace(".", ",");
  return `${n} ${media === 1 ? t("dia") : t("dias")}`;
}

function valorDaLinha(compra: LinhaDeCompra): string {
  if (compra.value_cents == null) return "—";
  return formatValorDoNegocio(compra.value_cents, compra.currency);
}

export function PainelDeCompras({ resumo }: { resumo: ResumoDeCompras }) {
  const t = useT();

  if (resumo.quantidade === 0) {
    return (
      <Card className="space-y-1 p-6 text-sm" data-testid="compras-vazio">
        <p className="font-medium">{t("Nenhuma compra registrada.")}</p>
        <p className="text-muted-foreground">
          {t("Negócios em aberto ou perdidos não entram nesta lista.")}
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4" data-testid="compras-do-contato">
      <Card className="p-4">
        <dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-5">
          <div>
            <dt className="text-xs text-muted-foreground uppercase">{t("Total comprado")}</dt>
            <dd className="mt-1 font-semibold" data-testid="compras-total">
              {resumo.totais.length === 0
                ? "—"
                : resumo.totais.map((total) => (
                    <span key={total.currency} className="block">
                      {formatValorDoNegocio(total.value_cents, total.currency)}
                    </span>
                  ))}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground uppercase">{t("Número de compras")}</dt>
            <dd className="mt-1 font-semibold" data-testid="compras-quantidade">
              {resumo.quantidade}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground uppercase">{t("Primeira compra")}</dt>
            <dd className="mt-1" data-testid="compras-primeira">
              {dataDaCompra(resumo.primeira_em) ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground uppercase">{t("Última compra")}</dt>
            <dd className="mt-1" data-testid="compras-ultima">
              {dataDaCompra(resumo.ultima_em) ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground uppercase">{t("Intervalo médio")}</dt>
            <dd className="mt-1" data-testid="compras-media">
              {textoDaMedia(resumo.media_dias, t)}
            </dd>
          </div>
        </dl>
      </Card>

      {resumo.truncado && (
        <p className="text-xs text-muted-foreground" data-testid="compras-truncado">
          {t("Há compras mais antigas do que esta lista mostra. Os totais são só das que aparecem.")}
        </p>
      )}

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("Compras deste contato")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground uppercase">
              <th className="px-4 py-2 font-medium">{t("Data")}</th>
              <th className="px-4 py-2 font-medium">{t("Negócio")}</th>
              <th className="px-4 py-2 font-medium">{t("Tipo de compra")}</th>
              <th className="px-4 py-2 font-medium">{t("Valor")}</th>
              <th className="px-4 py-2 font-medium">{t("Funil")}</th>
              <th className="px-4 py-2 font-medium">{t("Desde a anterior")}</th>
            </tr>
          </thead>
          <tbody>
            {resumo.compras.map((compra) => (
              <tr
                key={compra.id}
                className="border-b border-border last:border-0"
                data-testid={`compra-${compra.id}`}
              >
                <td className="px-4 py-3 whitespace-nowrap">
                  {dataDaCompra(compra.closed_at) ?? "—"}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <Link
                      href={compra.href}
                      className="font-medium text-accent underline-offset-2 hover:underline"
                    >
                      {compra.title.trim() || "—"}
                    </Link>
                    {compra.possivel_duplicata && (
                      <Badge variant="warning" data-testid={`compra-duplicata-${compra.id}`}>
                        {t("Possível venda duplicada")}
                      </Badge>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3">{compra.tipo ?? "—"}</td>
                <td className="px-4 py-3 whitespace-nowrap">{valorDaLinha(compra)}</td>
                <td className="px-4 py-3">{compra.pipeline_name || "—"}</td>
                <td
                  className="px-4 py-3 whitespace-nowrap"
                  data-testid={`compra-intervalo-${compra.id}`}
                >
                  {textoDoIntervalo(compra.dias_desde_anterior, t)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

export function ComprasDoContato({ contactId }: { contactId: string }) {
  const t = useT();
  const q = useComprasDoContato(contactId);

  if (q.isLoading) return <Skeleton className="h-32 w-full" />;
  if (q.isError || !q.data) {
    return (
      <Card className="p-6 text-center text-sm text-error-fg">
        {t("Erro ao carregar as compras.")}
      </Card>
    );
  }
  return <PainelDeCompras resumo={q.data.data} />;
}
