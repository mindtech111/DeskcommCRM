"use client";
/**
 * Quando a campanha começa sozinha.
 *
 * A hora digitada é a do fuso da ORGANIZAÇÃO, e não a do computador de quem
 * agenda: "9h" combinado com a equipe é 9h na clínica, mesmo para quem está
 * viajando.
 */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFusoDaOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { instanteDe, partesNoFuso } from "@/lib/agenda/fuso";
import { FUSOS_OFERECIDOS } from "@/lib/tempo/fusos";

const CAMPO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

/** `2026-12-28T09:00` no fuso dado → o instante. `null` = campo vazio ou incompleto. */
export function instanteDoCampo(valor: string, fuso: string): Date | null {
  const m = valor.match(CAMPO);
  if (!m) return null;
  const [ano, mes, dia, hora, minuto] = m.slice(1).map(Number) as [number, number, number, number, number];
  return instanteDe({ ano, mes, dia, hora, minuto }, fuso);
}

/** Amanhã às 9h, no fuso da organização: sugestão que nunca cai no passado. */
function sugestao(agora: Date, fuso: string): string {
  const p = partesNoFuso(new Date(agora.getTime() + 24 * 60 * 60 * 1000), fuso);
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}T09:00`;
}

export function AgendarCampanha({
  quantos,
  onAgendar,
  onCancelar,
  enviando,
}: {
  quantos: number;
  onAgendar: (quandoIso: string) => void;
  onCancelar: () => void;
  enviando: boolean;
}) {
  const t = useT();
  const fuso = useFusoDaOrg();
  const [valor, setValor] = useState(() => sugestao(new Date(), fuso));
  const [erro, setErro] = useState(false);
  const cidade = FUSOS_OFERECIDOS.find((f) => f.codigo === fuso)?.rotulo ?? fuso;

  return (
    <Card className="space-y-3 border-warning-fg p-4">
      <h2 className="font-medium">{t("Agendar envio")}</h2>
      <p className="text-sm">
        {t("Pessoas na lista")}: <strong>{quantos}</strong>.{" "}
        {t("O envio começa sozinho na data escolhida, dentro do horário permitido do número.")}
      </p>
      <div className="space-y-2">
        <Label htmlFor="agendar-para">{t("Começar em")}</Label>
        <Input
          id="agendar-para"
          type="datetime-local"
          className="w-60"
          value={valor}
          onChange={(e) => {
            setValor(e.target.value);
            setErro(false);
          }}
        />
        <p className="text-sm text-muted-foreground">
          {t("Horário de")} {cidade}
        </p>
        {erro && <p className="text-sm text-error-fg">{t("Escolha uma data e uma hora no futuro.")}</p>}
      </div>
      <div className="flex gap-2">
        <Button
          disabled={enviando}
          onClick={() => {
            const quando = instanteDoCampo(valor, fuso);
            if (!quando || quando.getTime() <= Date.now()) setErro(true);
            else onAgendar(quando.toISOString());
          }}
        >
          {t("Agendar")}
        </Button>
        <Button variant="outline" onClick={onCancelar}>
          {t("Voltar")}
        </Button>
      </div>
    </Card>
  );
}
