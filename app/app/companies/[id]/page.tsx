import { notFound, redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { CompanyDetailClient } from "./_client";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ficha da empresa-cliente (SempreCRM, migration 9001). */
export default async function CompanyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  // Filtra a org ATIVA, não só a RLS (molde da ficha do contato): quem é membro
  // de duas organizações não abre a empresa da que não está selecionada.
  const { data: empresa } = await supabase
    .from("companies")
    .select("id")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!empresa) notFound();
  return <CompanyDetailClient companyId={id} />;
}
