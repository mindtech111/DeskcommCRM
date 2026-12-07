"use client";
import { useState, type MouseEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

/**
 * O aviso no card GANHO quando a pessoa voltou a escrever dentro da janela.
 *
 * A ação não inventa caminho: `POST /api/v1/leads/{id}/retomar` é o mesmo
 * que o diálogo de retomada e a ferramenta do agente usam. O ganho não é
 * reaberto — nasce um negócio novo no começo do funil, com o mesmo contato,
 * e o original fica como está. Quem não pode mover card vê o aviso e não
 * o botão: a rota recusaria do mesmo jeito.
 */
export function VoltouAEscrever({ leadId, pipelineId }: { leadId: string; pipelineId: string }) {
  const t = useT();
  const pode = usePermission("pipeline.move_card");
  const qc = useQueryClient();
  const [abrindo, setAbrindo] = useState(false);

  const abrir = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (abrindo) return;
    setAbrindo(true);
    try {
      await apiClient.post(`/api/v1/leads/${leadId}/retomar`, {});
      await qc.invalidateQueries({ queryKey: chaveDoQuadro(pipelineId) });
    } catch (erro) {
      if (erro instanceof ApiError) showApiError(erro);
      else throw erro;
    } finally {
      setAbrindo(false);
    }
  };

  return (
    <div className="mt-1.5 flex items-center justify-between gap-2" data-testid="voltou-a-escrever">
      <span className="truncate text-[11px] font-medium text-warning-fg">
        {t("Voltou a escrever")}
      </span>
      {pode ? (
        <button
          type="button"
          disabled={abrindo}
          onClick={(e) => void abrir(e)}
          className="shrink-0 rounded-md bg-accent/10 px-1.5 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20 disabled:opacity-50"
        >
          {abrindo ? t("Abrindo…") : t("Abrir nova oportunidade")}
        </button>
      ) : null}
    </div>
  );
}
