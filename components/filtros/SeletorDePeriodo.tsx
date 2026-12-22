"use client";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { CampoDeDia } from "@/components/filtros/CampoDeDia";
import { useT } from "@/hooks/i18n/useT";
import { periodoDoMes } from "@/lib/kanban/filters";

/** Dias `AAAA-MM-DD` no fuso de quem olha, os dois inclusivos. */
export interface Periodo {
  de?: string;
  ate?: string;
}

/** `AAAA-MM-DD` como data local (meia-noite daqui, não UTC). */
function dataLocal(dia: string): Date {
  const [a = 1970, m = 1, d = 1] = dia.split("-").map(Number);
  return new Date(a, m - 1, d);
}

function doMes(meses: number, referencia?: Date): Periodo {
  const { createdFrom, createdTo } = periodoDoMes(meses, referencia);
  return { de: createdFrom, ate: createdTo };
}

/**
 * O rótulo do período: o mês inteiro vira "dez. de 2026"; qualquer outro
 * recorte, "01/12 – 21/12". Um lado só: "desde 01/12" / "até 21/12".
 */
export function rotuloDoPeriodo(
  { de, ate }: Periodo,
  tag: string,
  t: (s: string) => string,
): string {
  if (!de && !ate) return t("Todo o período");
  const curto = new Intl.DateTimeFormat(tag, { day: "2-digit", month: "2-digit" });
  if (de && ate) {
    const mesInteiro = doMes(0, dataLocal(de));
    if (mesInteiro.de === de && mesInteiro.ate === ate) {
      return new Intl.DateTimeFormat(tag, { month: "short", year: "numeric" }).format(
        dataLocal(de),
      );
    }
    return `${curto.format(dataLocal(de))} – ${curto.format(dataLocal(ate))}`;
  }
  return de
    ? `${t("desde")} ${curto.format(dataLocal(de))}`
    : `${t("até")} ${curto.format(dataLocal(ate!))}`;
}

/** Atalhos de mês + dois campos de data. O gatilho é de quem usa. */
export function SeletorDePeriodo({
  value,
  onChange,
  ajuda,
  children,
}: {
  value: Periodo;
  onChange: (periodo: Periodo) => void;
  /** O que o período recorta NESTA tela, já traduzido. */
  ajuda: string;
  /** O gatilho: `<PopoverTrigger asChild>` com o botão da tela. */
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Popover>
      {children}
      <PopoverContent align="start" className="w-72 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => onChange(doMes(0))}>
            {t("Este mês")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onChange(doMes(-1))}>
            {t("Mês passado")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onChange({})}>
            {t("Todo o período")}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">
            <span>{t("De")}</span>
            <CampoDeDia
              value={value.de}
              max={value.ate}
              onChange={(de) => onChange({ ...value, de })}
              className="h-9"
            />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            <span>{t("Até")}</span>
            <CampoDeDia
              value={value.ate}
              min={value.de}
              onChange={(ate) => onChange({ ...value, ate })}
              className="h-9"
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">{ajuda}</p>
      </PopoverContent>
    </Popover>
  );
}
