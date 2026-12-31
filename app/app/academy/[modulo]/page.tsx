import Link from "next/link";
import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { moduloDoAcademy } from "@/lib/academy/aulas";
import { podeEstudar } from "@/lib/academy/filtro";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export default async function ModuloDoAcademyPage({ params }: { params: Promise<{ modulo: string }> }) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const modulo = await moduloDoAcademy((await params).modulo);
  const aulas = modulo?.licoes.filter(
    (l) =>
      (user.is_platform_admin && !user.support) || podeEstudar(activeOrg?.role ?? null, l.papel),
  );
  if (!modulo || !aulas?.length) notFound();
  const t = (texto: string) => traduzir(texto, user.idioma);

  return (
    <div className="flex h-full max-w-3xl flex-col gap-8 p-6">
      <header className="space-y-3">
        <Link href="/app/academy" className="text-sm text-muted-foreground underline underline-offset-4">
          {t("Voltar ao Academy")}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight" lang="pt-BR">
          {modulo.titulo}
        </h1>
        <p className="text-sm text-muted-foreground" lang="pt-BR">
          {modulo.resumo}
        </p>
        <Button asChild>
          <Link href={modulo.tela}>{t("Abrir esta tela")}</Link>
        </Button>
        <p className="text-sm text-muted-foreground">
          {t(
            "As aulas foram escritas sobre uma empresa de exemplo, a Clínica Bem Viver. Os nomes, os números e as fotos citados são dela; na sua tela aparecem os seus dados.",
          )}
          {user.idioma !== "pt-BR" && user.idioma !== "pt-PT" && ` ${t("As aulas estão em português.")}`}
        </p>
      </header>

      {aulas.length > 1 && (
        <nav aria-label={t("Nesta página")}>
          <ul className="space-y-1.5 text-sm" lang="pt-BR">
            {aulas.map((l) => (
              <li key={l.id}>
                <a href={`#${l.id}`} className="underline underline-offset-4">
                  {l.titulo}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {aulas.map((l) => (
        <article key={l.id} id={l.id} className="scroll-mt-6 space-y-4 border-t pt-6" lang="pt-BR">
          <header className="space-y-1">
            <h2 className="text-lg font-semibold">{l.titulo}</h2>
            <p className="text-sm text-muted-foreground">{l.objetivo}</p>
          </header>
          <ol className="list-decimal space-y-4 pl-5 text-sm leading-relaxed">
            {l.passos.map((p) => (
              <li key={p.id}>
                <h3 className="font-medium">{p.titulo}</h3>
                <p className="mt-1">{p.texto}</p>
                {p.dica && <p className="mt-1 text-muted-foreground">{p.dica}</p>}
              </li>
            ))}
          </ol>
        </article>
      ))}
    </div>
  );
}
