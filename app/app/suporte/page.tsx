import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { SuporteClient } from "./_components/SuporteClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Suporte" };

export default async function SuportePage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const isPlatformFull = user.is_platform_admin && !user.support;
  const podeResponder = isPlatformFull || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const podeGerenciarInboxes = isPlatformFull || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  return (
    <SuporteClient
      podeResponder={podeResponder}
      podeGerenciarInboxes={podeGerenciarInboxes}
    />
  );
}
