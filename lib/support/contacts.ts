import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { normalizeEmail } from "./threading";

export interface UpsertSupportContactInput {
  organizationId: string;
  email: string;
  name?: string | null;
  source: "in_app" | "email" | "manual";
}

/**
 * Finds or creates a contact in public.contacts scoped to organization_id by normalized email.
 * Respects LGPD anonymized contacts (does not overwrite anonymized records) and merged contacts.
 */
export async function upsertSupportContact(
  supabase: SupabaseClient,
  input: UpsertSupportContactInput,
): Promise<string | null> {
  const normalized = normalizeEmail(input.email);
  if (!normalized || !normalized.includes("@")) return null;

  const { data: existing, error: lookupErr } = await supabase
    .from("contacts")
    .select("id, name, display_name, is_anonymized, is_merged_into")
    .eq("organization_id", input.organizationId)
    .eq("email_normalized", normalized)
    .is("is_merged_into", null)
    .limit(1)
    .maybeSingle();

  if (lookupErr) {
    logger.warn("[support.contacts] lookup failed", { error: lookupErr.message });
    return null;
  }

  if (existing) {
    if (!existing.is_anonymized && input.name?.trim() && !existing.name) {
      await supabase
        .from("contacts")
        .update({
          name: input.name.trim(),
          // Mantém o display_name já gravado (inclusive um pushName técnico, que
          // `nomeDoContato`/`rotuloDoContato` descartam só na EXIBIÇÃO); só
          // preenche com o nome informado quando ele está vazio.
          display_name: existing.display_name?.trim() ? existing.display_name : input.name.trim(),
          last_activity_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .eq("organization_id", input.organizationId);
    }
    return existing.id as string;
  }

  const cleanName = input.name?.trim() || null;
  const contactSource =
    input.source === "email"
      ? "support_email"
      : input.source === "in_app"
        ? "support_in_app"
        : "support_manual";

  const { data: inserted, error: insertErr } = await supabase
    .from("contacts")
    .insert({
      organization_id: input.organizationId,
      email: normalized,
      name: cleanName,
      display_name: cleanName || normalized,
      source: contactSource,
      last_activity_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (insertErr) {
    // Handle concurrent insert race gracefully
    const { data: retry } = await supabase
      .from("contacts")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("email_normalized", normalized)
      .is("is_merged_into", null)
      .limit(1)
      .maybeSingle();
    if (retry?.id) return retry.id as string;
    logger.warn("[support.contacts] insert failed", { error: insertErr.message });
    return null;
  }

  return (inserted?.id as string) ?? null;
}
