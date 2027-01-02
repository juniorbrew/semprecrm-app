import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { PRIMEIROS_PASSOS } from "@/lib/academy/primeiros-passos";
import { CheckCircle, Circle } from "@/lib/ui/icons";

type Passo = (typeof PRIMEIROS_PASSOS)[number] & { feito: boolean | null };

export function PrimeirosPassos({
  passos,
  t,
}: {
  passos: readonly Passo[];
  t: (texto: string) => string;
}) {
  const prontos = passos.filter((p) => p.feito).length;
  const proximo = passos.find((p) => p.feito === false)?.id;

  return (
    <section aria-labelledby="primeiros-passos">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="primeiros-passos" className="text-lg font-semibold">
          {t("Primeiros passos")}
        </h2>
        <p className="text-sm text-muted-foreground" data-testid="academy-progresso">
          {t("{feitos} de {total} prontos")
            .replace("{feitos}", String(prontos))
            .replace("{total}", String(passos.length))}
        </p>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("Siga na ordem. O sistema marca cada passo sozinho quando ele fica pronto.")}
      </p>

      <ol className="mt-4 divide-y rounded-lg border bg-surface">
        {passos.map((p) => (
          <li key={p.id} data-testid={`academy-passo-${p.id}`} data-feito={String(p.feito)}>
            <details open={p.id === proximo} className="group">
              <summary className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-3 text-sm">
                {p.feito ? (
                  <CheckCircle size={20} weight="fill" className="shrink-0 text-success-fg" aria-hidden />
                ) : (
                  <Circle size={20} className="shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="flex-1 font-medium">{t(p.titulo)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {p.feito === null ? t("Não deu para conferir") : p.feito ? t("Pronto") : t("Falta fazer")}
                </span>
              </summary>
              <div className="space-y-4 pb-5 pl-4 pr-4 text-sm sm:pl-12">
                <p className="text-muted-foreground">{t(p.motivo)}</p>
                <ol className="list-decimal space-y-1.5 pl-5">
                  {p.como.map(t).map((linha) => (
                    <li key={linha}>{linha}</li>
                  ))}
                </ol>
                <div className="flex flex-wrap items-center gap-4">
                  <Button asChild>
                    <Link href={p.href}>{t(p.abrir)}</Link>
                  </Button>
                  <Link href={`/app/academy/${p.aula}`} className="underline underline-offset-4">
                    {t("Ver a aula completa")}
                  </Link>
                </div>
              </div>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}
