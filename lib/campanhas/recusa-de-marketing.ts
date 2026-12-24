/**
 * A pessoa pediu AO WHATSAPP para não receber marketing da empresa (131050).
 *
 * Vira recusa registrada no contato, a mesma que a preparação e o envio já
 * respeitam. Sem isto a próxima campanha insistiria com quem disse não. O
 * atendimento segue livre: só o disparo deixa de alcançar a pessoa.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const CODIGO_RECUSA_DE_MARKETING = "131050";

export async function registrarRecusaDeMarketing(
  admin: SupabaseClient,
  entrada: { organizationId: string; contactId: string; agora: Date },
): Promise<void> {
  const { data } = await admin
    .from("contacts")
    .select("consent")
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.contactId)
    .maybeSingle();
  if (!data) return;
  const bruto = (data as { consent?: unknown }).consent;
  const consent = bruto && typeof bruto === "object" ? (bruto as Record<string, unknown>) : {};
  const marketing =
    consent.marketing && typeof consent.marketing === "object"
      ? (consent.marketing as Record<string, unknown>)
      : {};
  await admin
    .from("contacts")
    .update({
      consent: {
        ...consent,
        marketing: { ...marketing, declined_at: entrada.agora.toISOString(), source: "whatsapp" },
      },
    })
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.contactId);
}
