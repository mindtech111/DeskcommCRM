/** A categoria de cada modelo (marketing, utilidade), que decide o preço da mensagem. */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function categoriasDosModelos(
  db: SupabaseClient,
  organizationId: string,
  nomes: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const procurados = [...new Set(nomes.filter((n): n is string => !!n))];
  if (procurados.length === 0) return new Map();
  const { data } = await db
    .from("meta_templates")
    .select("name, category")
    .eq("organization_id", organizationId)
    .in("name", procurados)
    // Nome repetido em duas contas: vale o sincronizado por último (o Map guarda o fim).
    .order("synced_at", { ascending: true, nullsFirst: true });
  return new Map(
    ((data ?? []) as Array<{ name: string; category: string | null }>)
      .filter((l) => l.category)
      .map((l) => [l.name, l.category!]),
  );
}
