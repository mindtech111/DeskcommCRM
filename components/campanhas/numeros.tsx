"use client";
/** As peças de número do relatório de campanhas: cartão com ajuda e formatos. */
import type { ComponentType, ReactNode } from "react";

import { Card } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/hooks/i18n/useT";
import { Question } from "@/lib/ui/icons";

const INTEIRO = new Intl.NumberFormat("pt-BR");
const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const inteiro = (n: number | null): string => (n === null ? "—" : INTEIRO.format(n));
export const reais = (centavos: number | null): string => (centavos === null ? "—" : BRL.format(centavos / 100));
export const porcento = (r: number | null): string =>
  r === null
    ? "—"
    : `${(r * 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

/** De onde veio a campanha, como a pessoa conhece. Nome próprio, não se traduz. */
const NOME_DA_ORIGEM: Record<string, string> = { revi: "Revi" };
export const nomeDaOrigem = (origem: string): string => NOME_DA_ORIGEM[origem] ?? origem;

export function CartaoDeNumero({
  rotulo,
  ajuda,
  valor,
  detalhe,
  Icone,
}: {
  rotulo: string;
  ajuda: string;
  valor: ReactNode;
  detalhe?: string;
  Icone: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
}) {
  const t = useT();
  return (
    <Card className="flex min-w-0 flex-col items-center gap-2 p-4 text-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent-soft text-accent">
        <Icone size={18} aria-hidden />
      </span>
      <p className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-text-muted">
        <span>{rotulo}</span>
        <TooltipProvider delayDuration={150}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label={`${t("O que é")}: ${rotulo}`} className="text-text-subtle">
                <Question size={14} aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent className="normal-case tracking-normal">{ajuda}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </p>
      <p className="text-2xl font-semibold tabular-nums text-text">{valor}</p>
      {detalhe ? <p className="text-xs text-text-muted">{detalhe}</p> : null}
    </Card>
  );
}
