import { PRIMEIROS_PASSOS, conferirPrimeirosPassos } from "@/lib/academy/primeiros-passos";
import { indiceDoAcademy } from "@/lib/academy/aulas";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { roleAtLeast } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { AulasPorArea } from "./_aulas";
import { PrimeirosPassos } from "./_primeiros-passos";

export const dynamic = "force-dynamic";

export default async function AcademyPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const t = (texto: string) => traduzir(texto, user.idioma);

  // Os passos mexem em chave, número e agente: só quem administra consegue fazê-los.
  const feitos =
    activeOrg && roleAtLeast(activeOrg.role, "admin")
      ? await conferirPrimeirosPassos(await createClient(), activeOrg.orgId)
      : null;

  return (
    <div className="flex h-full max-w-5xl flex-col gap-10 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Academy")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Aprenda a configurar e a usar o sistema no seu tempo.")}
        </p>
      </header>
      {feitos && (
        <PrimeirosPassos t={t} passos={PRIMEIROS_PASSOS.map((p) => ({ ...p, feito: feitos[p.id] }))} />
      )}
      <AulasPorArea areas={await indiceDoAcademy()} />
    </div>
  );
}
