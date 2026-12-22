"use client";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { diaDoFiltro } from "@/lib/kanban/filters";

/**
 * Campo de data de FILTRO: só propaga o dia quando ele está completo.
 *
 * O `<input type="date">` dispara `change` a cada dígito do ano: quem digita
 * 2026 passa por 0002, 0020 e 0202, todas datas "válidas" para o navegador.
 * Ligado direto ao filtro, cada uma virava filtro aplicado e, no funil, ia para
 * a URL; o valor voltava com atraso e reescrevia o campo no meio da digitação,
 * deixando o ano em "0026". O rascunho mora aqui, e o filtro só ouve o que
 * `diaDoFiltro` aceita (ou o campo vazio, que é "sem limite").
 */
export function CampoDeDia({
  value,
  onChange,
  min,
  max,
  className,
}: {
  value: string | undefined;
  onChange: (dia: string | undefined) => void;
  min?: string;
  max?: string;
  className?: string;
}) {
  const [rascunho, setRascunho] = useState(value ?? "");
  // O último valor que ESTE campo mandou. Valor de fora diferente dele veio de
  // outro controle ("Este mês", "Limpar filtros") e o campo o adota.
  const propagado = useRef(value);
  useEffect(() => {
    if (value !== propagado.current) {
      propagado.current = value;
      setRascunho(value ?? "");
    }
  }, [value]);

  return (
    <Input
      type="date"
      value={rascunho}
      min={min}
      max={max}
      className={className}
      onChange={(e) => {
        const digitado = e.target.value;
        setRascunho(digitado);
        const dia = diaDoFiltro(digitado);
        if (digitado !== "" && dia === undefined) return;
        if (dia === propagado.current) return;
        propagado.current = dia;
        onChange(dia);
      }}
    />
  );
}
