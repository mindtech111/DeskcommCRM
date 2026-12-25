import type { Metadata } from "next";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { linkDoGuia } from "@/lib/campanhas/guia";

import { ListaDeCampanhas } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campanhas" };

export default async function CampanhasPage() {
  // A lista carrega pela API, que confere o papel `manager` por conta própria.
  // Aqui só se decide se o botão do guia aparece; quem baixa é a rota.
  const org = await resolveActiveOrg(await requireAuth());
  return <ListaDeCampanhas temGuia={org !== null && (await linkDoGuia(org.orgId)) !== null} />;
}
