"use client";

import { Label } from "@/components/ui/label";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useT } from "@/hooks/i18n/useT";

export function AtribuicaoHumanaDaResposta({
  modo,
  atendenteId,
  pool,
  onModo,
  onAtendente,
  onPool,
}: {
  modo: "" | "specific" | "round_robin";
  atendenteId: string;
  pool: string[];
  onModo: (modo: "" | "specific" | "round_robin") => void;
  onAtendente: (id: string) => void;
  onPool: (ids: string[]) => void;
}) {
  const t = useT();
  const membros = useAssignableMembers(true);
  const lista = membros.data ?? [];

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="atribuicao-resposta">{t("Quem recebe as respostas")}</Label>
        <select
          id="atribuicao-resposta"
          className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
          value={modo}
          onChange={(e) => onModo(e.target.value as "" | "specific" | "round_robin")}
        >
          <option value="">{t("Regra do número (padrão)")}</option>
          <option value="specific">{t("Uma pessoa específica")}</option>
          <option value="round_robin">{t("Rodízio entre a equipe")}</option>
        </select>
        <p className="text-sm text-muted-foreground">
          {t(
            "Quando o contato responde, a conversa e o card vão para quem você escolher aqui. Em branco, segue o atendimento do número.",
          )}
        </p>
      </div>

      {modo === "specific" && (
        <div className="space-y-2">
          <Label htmlFor="atendente-resposta">{t("Pessoa que recebe as respostas")}</Label>
          <select
            id="atendente-resposta"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={atendenteId}
            onChange={(e) => onAtendente(e.target.value)}
          >
            <option value="">{t("Escolha alguém da equipe")}</option>
            {lista.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name ?? m.user_id.slice(0, 8)}
              </option>
            ))}
          </select>
        </div>
      )}

      {modo === "round_robin" && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Pessoas do rodízio")}</legend>
          {lista.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("Ninguém da equipe disponível.")}</p>
          )}
          {lista.map((m) => {
            const marcado = pool.includes(m.user_id);
            return (
              <label key={m.user_id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={marcado}
                  onChange={() =>
                    onPool(marcado ? pool.filter((id) => id !== m.user_id) : [...pool, m.user_id])
                  }
                />
                {m.full_name ?? m.user_id.slice(0, 8)}
              </label>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}
