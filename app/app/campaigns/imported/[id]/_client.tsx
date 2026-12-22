"use client";
/**
 * Uma campanha do histórico importado. Só leitura: não tem botão que envie,
 * duplique ou edite, porque ela não aconteceu aqui.
 */
import Link from "next/link";

import { AbasDaAnalise, DetalhesDaCampanha } from "@/components/campanhas/AnaliseDaCampanha";
import { EstadoDaCampanha } from "@/components/campanhas/EstadoDaCampanha";
import { nomeDaOrigem } from "@/components/campanhas/numeros";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAnaliseDaCampanha } from "@/hooks/campanhas/useRelatorioDeCampanhas";
import { useT } from "@/hooks/i18n/useT";
import { ArrowBendUpLeft } from "@/lib/ui/icons";

export function CampanhaImportada({ id }: { id: string }) {
  const t = useT();
  const q = useAnaliseDaCampanha("importada", id, "dia");
  return (
    <div className="space-y-4 p-6">
      <Link
        href="/app/campaigns"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
      >
        <ArrowBendUpLeft size={14} aria-hidden />
        {t("Campanhas")}
      </Link>
      {q.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : q.isError || !q.data ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Não foi possível carregar a campanha.")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => q.refetch()}>
            {t("Tentar novamente")}
          </Button>
        </Card>
      ) : (
        <>
          <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h1 className="break-words text-2xl font-semibold tracking-tight">
                {t("Análise")}: {q.data.resumo.nome}
              </h1>
              <div className="flex flex-wrap gap-2">
                <EstadoDaCampanha status={q.data.resumo.status} />
                <Badge variant="neutral">
                  {t("Importada da")} {nomeDaOrigem(q.data.resumo.origem)}
                </Badge>
              </div>
            </div>
            <DetalhesDaCampanha analise={q.data} />
          </header>
          <AbasDaAnalise analise={q.data} por="dia" onPor={() => undefined} />
        </>
      )}
    </div>
  );
}
