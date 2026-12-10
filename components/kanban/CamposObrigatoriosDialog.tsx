"use client";
import { useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { parseReaisToCents } from "@/lib/money";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { RecusaDeCampos } from "@/hooks/kanban/useMoveCard";
import { hojeNoFuso } from "@/lib/leads/data-da-venda";
import { CampoDataDaVenda } from "./CampoDataDaVenda";

/**
 * O DIAGNÓGICO EM FORMULÁRIO — o outro lado do 422 `required_fields_missing`
 * (issue #1536).
 *
 * ─── Por que diálogo e não toast ───────────────────────────────────────────
 *
 * O quadro pedia para mover o card; o servidor recusou dizendo QUAIS campos
 * faltam (`details.faltando`, chave + rótulo + tipo). Um toast jogaria essa
 * lista fora: a pessoa veria "deu errado" sem caminho, fecharia o card e
 * perderia a posição que arrastou. Este diálogo é o mesmo formato da janela de
 * perder (`LoseLeadDialog`), com uma diferença de contrato: ele NÃO grava nada
 * sozinho — ele devolve os valores para o `useMoveCard` reenviar o MESMO move
 * com `custom_fields` junto, e a etapa e os campos saem numa escrita só.
 *
 * ─── O que ele não faz ─────────────────────────────────────────────────────
 *
 * Não valida vocabulário (o servidor é quem sabe a lista do funil), não
 * grava antes de mover (a janela entre dois writes é o defeito da #917) e não
 * adivinha o tipo: o que vem em `tipo` é o que o funil declarou, e tipo
 * desconhecido vira texto — erro de leitura não pode virar input ilegível.
 */
interface CamposObrigatoriosDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A recusa que abriu este diálogo — argumentos originais + o que falta. */
  recusa: RecusaDeCampos | null;
  /** Envia o move de novo, com os valores coletados na MESMA escrita. */
  onConfirmar: (valores: {
    customFields: Record<string, unknown>;
    wonReason?: string;
    dataVenda?: string;
    valueCents?: number;
  }) => void;
  /** Enquanto o reenvio não responde, o botão fica travado. */
  isPending?: boolean;
  /** Fuso da organização. Sem ele, o dia padrão é o de São Paulo. */
  fuso?: string;
  /** Relógio injetável, para o teste não depender do dia do CI. */
  agora?: Date;
}

/** `won_reason` NÃO é campo do funil: sai como parâmetro próprio do move. */
const CHAVE_DO_MOTIVO_DE_GANHO = "won_reason";

function inputHtmlParaTipo(tipo: string | undefined): string {
  switch (tipo) {
    case "date":
      return "date";
    case "number":
      return "number";
    case "currency":
      return "text";
    case "email":
      return "email";
    case "phone":
      return "tel";
    case "url":
      return "url";
    default:
      return "text";
  }
}

export function CamposObrigatoriosDialog({
  open,
  onOpenChange,
  recusa,
  onConfirmar,
  isPending = false,
  fuso = "America/Sao_Paulo",
  agora,
}: CamposObrigatoriosDialogProps) {
  const t = useT();
  const [valores, setValores] = useState<Record<string, string>>({});
  const [dataVenda, setDataVenda] = useState("");
  const [valorReais, setValorReais] = useState("");
  const relogio = agora ?? new Date();

  // Troca de recusa zera o formulário: um diálogo reaproveitado com os valores
  // do card anterior pediria ao operador para confirmar dados que não são dele.
  // A data nasce em hoje, ou no dia que a tentativa anterior já tinha escolhido.
  useEffect(() => {
    if (open) {
      setValores({});
      setValorReais("");
      setDataVenda(recusa?.args.dataVenda ?? hojeNoFuso(fuso, agora ?? new Date()));
    }
  }, [open, recusa, fuso, agora]);

  if (!recusa) return null;

  const campos = recusa.faltando;
  const pedeData = recusa.pedeDataDaVenda === true;
  const pedeValor = recusa.pedeValor === true;
  const centavos = pedeValor ? parseReaisToCents(valorReais) : null;
  const soAData = pedeData && !pedeValor && campos.length === 0;

  const valido = campos.every((campo) => {
    if (campo.tipo === "boolean") return true;
    const valor = (valores[campo.chave] ?? "").trim();
    if (valor.length === 0) return false;
    if (campo.tipo === "number" && Number.isNaN(Number(valor))) return false;
    if (campo.tipo === "currency" && parseReaisToCents(valor.replace(/^R\$\s*/i, "")) === null) return false;
    if (campo.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor)) return false;
    if (campo.tipo === "url") {
      try {
        new URL(valor);
      } catch {
        return false;
      }
    }
    return true;
  }) && (!pedeData || /^\d{4}-\d{2}-\d{2}$/.test(dataVenda)) && (!pedeValor || (centavos !== null && centavos > 0));

  const confirmar = () => {
    if (!valido || isPending) return;
    const customFields: Record<string, unknown> = {};
    let wonReason: string | undefined;
    for (const campo of campos) {
      const bruto = valores[campo.chave] ?? "";
      const valor = bruto.trim();
      if (campo.tipo === "boolean") {
        customFields[campo.chave] = bruto === "true";
        continue;
      }
      if (campo.tipo === "number") {
        customFields[campo.chave] = Number(valor);
        continue;
      }
      if (campo.tipo === "currency") {
        customFields[campo.chave] = (parseReaisToCents(valor.replace(/^R\$\s*/i, "")) ?? 0) / 100;
        continue;
      }
      if (campo.chave === CHAVE_DO_MOTIVO_DE_GANHO) {
        wonReason = valor;
        continue;
      }
      customFields[campo.chave] = valor;
    }
    onConfirmar({
      customFields,
      ...(wonReason !== undefined ? { wonReason } : {}),
      ...(pedeData ? { dataVenda } : {}),
      ...(pedeValor && centavos !== null && centavos > 0 ? { valueCents: centavos } : {}),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{soAData ? t("Data da venda") : t("Campos obrigatórios")}</DialogTitle>
          <DialogDescription>
            {pedeValor
              ? t("Informe o valor da venda, maior que zero, para marcar como ganho.")
              : soAData
                ? t("Confirme o dia em que a venda aconteceu. O padrão é hoje.")
                : t(
                    "Este funil exige alguns dados antes de mover o negócio. Preencha o que falta para continuar.",
                  )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {pedeValor && (
            <div className="space-y-1">
              <Label htmlFor="valor-do-ganho">{t("Valor da venda")}</Label>
              <Input
                id="valor-do-ganho"
                inputMode="decimal"
                placeholder="0,00"
                value={valorReais}
                onChange={(e) => setValorReais(e.target.value)}
              />
            </div>
          )}
          {pedeData && (
            <CampoDataDaVenda
              value={dataVenda}
              onChange={setDataVenda}
              fuso={fuso}
              agora={relogio}
            />
          )}
          {campos.map((campo) => {
            const nome = campo.chave === "won_reason" ? t("Motivo do ganho") : campo.rotulo;
            const rotuloCampo = `${nome}${campo.tipo === "boolean" ? "" : " *"}`;
            if (campo.tipo === "boolean") {
              return (
                <div key={campo.chave} className="flex items-center gap-2">
                  <input
                    id={`campo-${campo.chave}`}
                    type="checkbox"
                    className="checkbox"
                    checked={(valores[campo.chave] ?? "") === "true"}
                    onChange={(e) =>
                      setValores((v) => ({
                        ...v,
                        [campo.chave]: e.target.checked ? "true" : "false",
                      }))
                    }
                  />
                  <Label htmlFor={`campo-${campo.chave}`} className="text-sm">
                    {rotuloCampo}
                  </Label>
                </div>
              );
            }
            if (campo.tipo === "select" && campo.opcoes && campo.opcoes.length > 0) {
              return (
                <div key={campo.chave} className="space-y-1">
                  <Label className="text-xs">{rotuloCampo}</Label>
                  <Select
                    value={valores[campo.chave] ?? ""}
                    onValueChange={(valor) => setValores((v) => ({ ...v, [campo.chave]: valor }))}
                  >
                    <SelectTrigger aria-label={nome}>
                      <SelectValue placeholder={t("Selecione…")} />
                    </SelectTrigger>
                    <SelectContent>
                      {campo.opcoes.map((opcao) => (
                        <SelectItem key={opcao.value} value={opcao.value}>
                          {opcao.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            }
            if (campo.tipo === "textarea") {
              return (
                <div key={campo.chave} className="space-y-1">
                  <Label className="text-xs">{rotuloCampo}</Label>
                  <Textarea
                    aria-label={nome}
                    value={valores[campo.chave] ?? ""}
                    onChange={(e) => setValores((v) => ({ ...v, [campo.chave]: e.target.value }))}
                  />
                </div>
              );
            }
            return (
              <div key={campo.chave} className="space-y-1">
                <Label className="text-xs">{rotuloCampo}</Label>
                <Input
                  aria-label={nome}
                  type={inputHtmlParaTipo(campo.tipo)}
                  inputMode={campo.tipo === "currency" ? "decimal" : undefined}
                  placeholder={campo.tipo === "currency" ? "R$ 1.250,00" : undefined}
                  value={valores[campo.chave] ?? ""}
                  onChange={(e) => setValores((v) => ({ ...v, [campo.chave]: e.target.value }))}
                />
              </div>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
            {t("Cancelar")}
          </Button>
          <Button onClick={confirmar} disabled={!valido || isPending}>
            {isPending ? t("Salvando…") : t("Mover agora")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
