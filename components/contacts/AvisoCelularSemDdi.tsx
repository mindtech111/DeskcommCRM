"use client";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";

/**
 * Pergunta antes de gravar um celular brasileiro digitado sem o 55.
 *
 * `+43999990000` é DDD 43 sem o 55, mas também é um número válido da Áustria:
 * só quem digitou sabe. Trocar sozinho erraria com o contato estrangeiro; não
 * avisar manda a campanha para um desconhecido (24/12/2026).
 */
export function AvisoCelularSemDdi({
  sugestao,
  temMais,
  onUsar,
  onManter,
}: {
  /** O número com o 55. `null` = nada a perguntar. */
  sugestao: string | null;
  /** Sem o `+`, manter como está seria recusado: só cabe a sugestão. */
  temMais: boolean;
  onUsar: (telefone: string) => void;
  onManter: () => void;
}) {
  const t = useT();
  if (!sugestao) return null;
  return (
    <div role="alert" className="space-y-2 rounded-md border border-border p-3 text-sm">
      <p>{t("Parece um celular do Brasil sem o 55. Escolha antes de salvar.")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => onUsar(sugestao)}>
          {t("Usar")} {sugestao}
        </Button>
        {temMais && (
          <Button type="button" size="sm" variant="outline" onClick={onManter}>
            {t("É de outro país")}
          </Button>
        )}
      </div>
    </div>
  );
}
