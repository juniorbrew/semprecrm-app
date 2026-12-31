"use client";

import { useState } from "react";
import Link from "next/link";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { filtrarAreas, podeEstudar, type AreaDoAcademy } from "@/lib/academy/filtro";
import { destinosDaInterface } from "@/lib/navigation/interface";

export function AulasPorArea({ areas }: { areas: AreaDoAcademy[] }) {
  const t = useT();
  const { user, activeOrg } = useAuth();
  const [busca, setBusca] = useState("");
  const plataforma = user.is_platform_admin && !user.support;
  const role = activeOrg?.role ?? null;
  // A mesma régua do menu: aula de tela que a pessoa não abre só atrapalha.
  const telas = new Set(
    destinosDaInterface(
      activeOrg?.interface_settings,
      plataforma,
      role,
      activeOrg?.modulos_ligados ?? [],
      activeOrg?.capacidades_ligadas ?? [],
    ).map((d) => d.href),
  );
  const visiveis = filtrarAreas(
    areas,
    telas,
    (papel) => plataforma || podeEstudar(role, papel),
    busca,
  );

  return (
    <section aria-labelledby="aulas-por-assunto" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="aulas-por-assunto" className="text-lg font-semibold">
          {t("Aulas por assunto")}
        </h2>
        <div className="w-full sm:w-72">
          <Label htmlFor="busca-de-aula">{t("Buscar aula")}</Label>
          <Input
            id="busca-de-aula"
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="mt-1"
          />
        </div>
      </div>

      <p role="status" className="text-sm text-muted-foreground">
        {visiveis.length === 0 && t("Nenhuma aula encontrada. Tente outra palavra.")}
      </p>

      {visiveis.map((area) => (
        <section key={area.titulo} className="grid gap-x-8 gap-y-2 border-t pt-5 md:grid-cols-[12rem_1fr]">
          <h3 className="text-sm font-semibold">{t(area.titulo)}</h3>
          <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {area.modulos.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/app/academy/${m.id}`}
                  data-testid={`academy-modulo-${m.id}`}
                  lang="pt-BR"
                  className="text-sm font-medium underline-offset-4 hover:underline"
                >
                  {m.titulo}
                </Link>
                {busca.trim() ? (
                  <ul className="mt-1 space-y-1 text-sm" lang="pt-BR">
                    {m.aulas.map((a) => (
                      <li key={a.id}>
                        <Link href={`/app/academy/${m.id}#${a.id}`} className="underline underline-offset-4">
                          {a.titulo}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground" lang="pt-BR">
                    {m.resumo}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
