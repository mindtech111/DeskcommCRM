import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { numerosInternosDe } from "@/lib/contatos/interno";
import { createClient } from "@/lib/supabase/server";

import { ListaDeNumerosInternos } from "./_client";

export const metadata = { title: "Números internos" };
export const dynamic = "force-dynamic";

export default async function PaginaDeNumerosInternos() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  return <ListaDeNumerosInternos iniciais={numerosInternosDe(data?.settings)} />;
}
