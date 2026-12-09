"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { ResumoDeCompras } from "@/lib/contacts/compras";

interface Resposta {
  data: ResumoDeCompras;
}

export function useComprasDoContato(contactId: string) {
  return useQuery({
    queryKey: ["contact", contactId, "compras"],
    enabled: !!contactId,
    queryFn: async () => {
      try {
        return await apiClient.get<Resposta>(`/api/v1/contacts/${contactId}/compras`);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
