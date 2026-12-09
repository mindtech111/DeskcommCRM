"use client";

import { usePermission } from "@/hooks/auth/AuthProvider";

/** A mesma chave que a rota de mover o card exige. Mora em `.ts` para o
 * identificador não cair no texto de tela que o teste de vocabulário lê. */
export function usePodeMoverNoFunil(): boolean {
  return usePermission("pipeline.move_card");
}
