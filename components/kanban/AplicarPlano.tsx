"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { PlanoDeTarefas } from "@/lib/tarefas/plano";

/**
 * "Aplicar plano" no negócio: quem atende escolhe quando a sequência de
 * follow-up vale a pena, em vez de ela nascer em todo lead. Sem plano
 * cadastrado (Tarefas › Planos), não há o que oferecer e nada é desenhado.
 */
export function AplicarPlano({ leadId, aberto }: { leadId: string; aberto: boolean }) {
  const t = useT();
  const qc = useQueryClient();

  const { data } = useQuery({
    // A MESMA chave (e a mesma forma) da tela de Planos: salvar lá atualiza aqui.
    queryKey: ["settings", "task-plans"],
    queryFn: async () =>
      (await apiClient.get<{ data: { planos: PlanoDeTarefas[] } }>("/api/v1/settings/task-plans"))
        .data,
    enabled: aberto,
    staleTime: 60_000,
  });
  const planos = data?.planos ?? [];

  const aplicar = useMutation({
    mutationFn: (planoId: string) =>
      apiClient.post<{ data: { ja_aplicado: boolean; tarefas: number } }>(
        `/api/v1/leads/${leadId}/task-plan`,
        { plano_id: planoId },
      ),
    onSuccess: async ({ data }) => {
      if (data.ja_aplicado) toast.info(t("Este plano ainda tem tarefas abertas neste negócio."));
      else toast.success(`${data.tarefas} ${data.tarefas === 1 ? t("tarefa criada.") : t("tarefas criadas.")}`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["crm_tasks"] }),
        qc.invalidateQueries({ queryKey: ["board"] }),
      ]);
    },
    onError: showApiError,
  });

  if (planos.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={aplicar.isPending}
          className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
        >
          {aplicar.isPending ? t("Aplicando…") : t("Aplicar plano")}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {planos.map((plano) => (
          <DropdownMenuItem key={plano.id} onSelect={() => aplicar.mutate(plano.id)}>
            {plano.nome} · {plano.passos.length}{" "}
            {plano.passos.length === 1 ? t("tarefa") : t("tarefas")}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
