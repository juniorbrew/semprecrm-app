"use client";
/**
 * Lista de empresas-clientes (SempreCRM, migration 9001): busca por nome,
 * fantasia ou CNPJ, e o número de contatos de cada uma.
 */
import { useEffect, useState } from "react";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { MagnifyingGlass, Plus, Storefront } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty";
import { CompanyFormDialog } from "@/components/empresas/CompanyFormDialog";
import { formatarCnpj } from "@/lib/empresas/cnpj";
import { useEmpresas } from "@/hooks/empresas/useEmpresas";

const LIMITE = 100;

export function CompaniesListClient() {
  const t = useT();
  const [termo, setTermo] = useState("");
  const [busca, setBusca] = useState("");
  const [criando, setCriando] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setBusca(termo.trim()), 250);
    return () => clearTimeout(id);
  }, [termo]);

  const q = useEmpresas(busca, LIMITE);
  const empresas = q.data?.data ?? [];
  const total = q.data?.meta?.total ?? empresas.length;

  return (
    <div className="space-y-4 p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Empresas")}</h1>
          <p className="text-sm text-muted-foreground">{t("Clientes pessoa jurídica e os contatos de cada um.")}</p>
        </div>
        <Button className="shrink-0" onClick={() => setCriando(true)}>
          <Plus size={16} weight="bold" aria-hidden />
          <span>{t("Nova empresa")}</span>
        </Button>
      </header>

      <div className="rounded-lg border border-border bg-surface p-2">
        <div className="relative w-full sm:w-80">
          <MagnifyingGlass
            size={16}
            className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            placeholder={t("Buscar por nome, fantasia ou CNPJ…")}
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            className="h-9 w-full pl-8"
          />
        </div>
      </div>

      {q.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : q.isError ? (
        <Card className="p-6 text-sm text-error-fg">{t("Erro ao carregar empresas.")}</Card>
      ) : empresas.length === 0 ? (
        <EmptyState
          icon={Storefront}
          headline={busca ? t("Nenhuma empresa encontrada.") : t("Nenhuma empresa ainda.")}
          subcopy={busca ? undefined : t("Cadastre a primeira para agrupar os contatos de um mesmo cliente.")}
          primary={busca ? undefined : { label: t("Nova empresa"), onClick: () => setCriando(true) }}
        />
      ) : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-border">
            {empresas.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/app/companies/${e.id}`}
                  className="flex flex-col gap-1 px-4 py-3 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{e.trade_name || e.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[e.trade_name ? e.name : null, e.cnpj ? formatarCnpj(e.cnpj) : null]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-4 text-sm text-muted-foreground">
                    <span>{[e.city, e.state].filter(Boolean).join("/") || "—"}</span>
                    <span>
                      {e.contacts_count} {e.contacts_count === 1 ? t("contato") : t("contatos")}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {total > empresas.length && (
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {empresas.length} {t("carregadas — há mais resultados")}
            </p>
          )}
        </Card>
      )}

      {criando && <CompanyFormDialog open={criando} onOpenChange={setCriando} />}
    </div>
  );
}
