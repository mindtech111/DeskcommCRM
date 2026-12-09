/**
 * O nome da etapa de destino do encerrar ciclo.
 *
 * Arquivo sem cliente de banco de propósito: a tela importa só isto. O módulo
 * que executa a ação puxa auditoria e sessão, e um componente que o importasse
 * levaria `next/headers` para o browser.
 */
export const ETAPA_PADRAO_DO_CICLO = "Follow-up de eventos";

/** O nome que a organização escolheu, ou o padrão quando o bloco não existe. */
export function nomeDaEtapaDoCiclo(settings: unknown): string {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as { encerrar_ciclo?: { etapa?: unknown } }).encerrar_ciclo
      : null;
  const nome = typeof raiz?.etapa === "string" ? raiz.etapa.trim() : "";
  return nome || ETAPA_PADRAO_DO_CICLO;
}

export function etapaDoCicloPersonalizada(settings: unknown): boolean {
  return nomeDaEtapaDoCiclo(settings) !== ETAPA_PADRAO_DO_CICLO;
}
