import type { Metadata } from "next";

import { CampanhaImportada } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campanha" };

export default async function CampanhaImportadaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampanhaImportada id={id} />;
}
