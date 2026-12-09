"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ETAPA_PADRAO_DO_CICLO } from "@/lib/leads/etapa-do-ciclo";
import type { Lead } from "@/lib/types/leads";

interface Props {
  open: boolean;
  onOpenChange: (aberto: boolean) => void;
  lead: Lead;
  pipelineId: string;
}

/**
 * Confirma o encerramento do ciclo. Não confirmar é continuar: o botão de
 * desistir não grava nada.
 */
export function EncerrarCicloDialog({ open, onOpenChange, lead, pipelineId }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);

  const config = useQuery({
    queryKey: ["settings", "encerrar-ciclo"],
    enabled: open,
    queryFn: async () =>
      (await apiClient.get<{ data: { etapa: string } }>("/api/v1/settings/encerrar-ciclo")).data,
  });
  const etapa = config.data?.etapa?.trim() || ETAPA_PADRAO_DO_CICLO;

  const encerrar = useMutation({
    mutationFn: async () =>
      apiClient.post<{ data: Lead }>(`/api/v1/leads/${lead.id}/encerrar-ciclo`, {
        expected_updated_at: lead.updated_at,
      }),
    onSuccess: (res) => {
      setErro(null);
      onOpenChange(false);
      if (res?.data) {
        qc.setQueryData<{ leads: Lead[] } | undefined>(["board", pipelineId], (atual) =>
          atual
            ? {
                ...atual,
                leads: atual.leads.map((item) =>
                  item.id === lead.id ? { ...item, ...res.data } : item,
                ),
              }
            : atual,
        );
      }
      void qc.invalidateQueries({ queryKey: ["board", pipelineId] });
      void qc.invalidateQueries({ queryKey: ["timeline", lead.id] });
      void qc.invalidateQueries({ queryKey: ["crm_tasks"] });
    },
    onError: (e: Error) => {
      setErro(e.message);
      showApiError(e);
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(proximo) => {
        if (!proximo) setErro(null);
        onOpenChange(proximo);
      }}
    >
      <AlertDialogContent onClick={(e) => e.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Encerrar ciclo?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              "As tarefas pendentes criadas pela cadência deste negócio serão marcadas como Cancelada. Tarefas feitas à mão continuam.",
            )}{" "}
            {t("O negócio vai para a etapa")} {etapa}. {t("Não confirmar mantém o ciclo.")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {erro ? (
          <p role="alert" className="text-sm text-error-fg">
            {erro}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={encerrar.isPending}>
            {t("Continuar ciclo")}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={encerrar.isPending}
            onClick={(e) => {
              e.preventDefault();
              encerrar.mutate();
            }}
          >
            {encerrar.isPending ? t("Encerrando…") : t("Encerrar ciclo")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
