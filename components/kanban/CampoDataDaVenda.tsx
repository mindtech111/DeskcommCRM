"use client";

import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hojeNoFuso, janelaDaDataDaVenda, vendaNoMesAnterior } from "@/lib/leads/data-da-venda";
import { parseReaisToCents } from "@/lib/money";

/**
 * O dia da venda. O servidor é quem recusa futuro e o que é mais antigo que o
 * mês anterior; o `min`/`max` só evita o clique que já sabemos que volta 422.
 * O aviso aparece quando o dia escolhido cai num mês anterior — esse ganho
 * muda o número que o painel daquele mês já mostrou.
 */
export function CampoDataDaVenda({
  value,
  onChange,
  fuso,
  agora = new Date(),
  readOnly = false,
  id = "data_venda",
}: {
  value: string;
  onChange?: (valor: string) => void;
  fuso: string;
  /** Relógio injetável: o teste não pode depender do dia em que o CI roda. */
  agora?: Date;
  readOnly?: boolean;
  id?: string;
}) {
  const t = useT();
  const janela = janelaDaDataDaVenda(fuso, agora);
  const aviso = vendaNoMesAnterior(value, fuso, agora);
  const avisoId = `${id}-aviso`;

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {t("Data da venda")}
      </Label>
      <Input
        id={id}
        type="date"
        aria-label={t("Data da venda")}
        aria-describedby={aviso ? avisoId : undefined}
        value={value}
        min={janela.min}
        max={janela.max}
        readOnly={readOnly}
        disabled={readOnly}
        onChange={(e) => {
          if (readOnly) return;
          onChange?.(e.target.value);
        }}
      />
      {aviso && (
        <p id={avisoId} role="status" className="text-xs text-warning-fg">
          {t("Esta venda vai contar no mês anterior e alterar números já reportados.")}
        </p>
      )}
    </div>
  );
}

/**
 * "Marcar como ganho" pede o dia antes de fechar. O padrão é hoje; quem
 * registra a venda depois escolhe o dia real. Quem confirma é o chamador
 * (`useWinLead`) — este diálogo não grava sozinho.
 */
export function DataDaVendaDialog({
  open,
  onOpenChange,
  fuso,
  pending = false,
  onConfirmar,
  agora,
  pedeValor = false,
}: {
  open: boolean;
  onOpenChange: (aberto: boolean) => void;
  fuso: string;
  pending?: boolean;
  onConfirmar: (dataVenda: string, valorCents: number | null) => void;
  agora?: Date;
  /** O negócio ainda não tem valor maior que zero. */
  pedeValor?: boolean;
}) {
  const t = useT();
  const relogio = agora ?? new Date();
  // O estado nasce no dia de hoje. Quem abre de novo remonta o diálogo
  // (`key` no chamador), então não há efeito sincronizando o valor.
  const [dataVenda, setDataVenda] = useState(() => hojeNoFuso(fuso, relogio));
  const [valorReais, setValorReais] = useState("");
  const centavos = pedeValor ? parseReaisToCents(valorReais) : null;

  const valido =
    /^\d{4}-\d{2}-\d{2}$/.test(dataVenda) && (!pedeValor || (centavos !== null && centavos > 0));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Marcar como ganho")}</DialogTitle>
          <DialogDescription>
            {pedeValor
              ? t("Informe o valor da venda, maior que zero, para marcar como ganho.")
              : t("Confirme o dia em que a venda aconteceu. O padrão é hoje.")}
          </DialogDescription>
        </DialogHeader>
        {pedeValor ? (
          <div className="space-y-1">
            <label htmlFor="valor-ganho-card" className="block text-sm font-medium">
              {t("Valor da venda")}
            </label>
            <input
              id="valor-ganho-card"
              inputMode="decimal"
              placeholder="0,00"
              className="flex h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
              value={valorReais}
              onChange={(e) => setValorReais(e.target.value)}
            />
          </div>
        ) : null}
        <CampoDataDaVenda
          id="data-venda-ganho"
          value={dataVenda}
          onChange={setDataVenda}
          fuso={fuso}
          agora={relogio}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {t("Cancelar")}
          </Button>
          <Button
            onClick={() => {
              if (!valido || pending) return;
              onConfirmar(dataVenda, pedeValor ? centavos : null);
            }}
            disabled={!valido || pending}
          >
            {pending ? t("Salvando…") : t("Confirmar")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
