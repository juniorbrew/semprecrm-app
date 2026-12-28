"use client";

import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { ConversaDaEmpresa, NegocioDaEmpresa } from "@/lib/crm-b2b/empresa-do-contato";
import { formatCents, MOEDA_PADRAO } from "@/lib/money";

/** Os mesmos nomes do cabeçalho da conversa: tudo que não terminou é "Aberta". */
const STATUS_DA_CONVERSA: Record<string, string> = {
  resolved: "Resolvida",
  closed: "Fechada",
  archived: "Arquivada",
};
const STATUS_DO_NEGOCIO: Record<string, string> = { open: "Aberto", won: "Ganho", lost: "Perdido" };

/**
 * SempreCRM: as conversas e os negócios de todos os contatos da empresa, num
 * lugar só. Cada pessoa da equipe vê aqui só o que já podia abrir.
 */
export function HistoricoDaEmpresa({ companyId }: { companyId: string }) {
  const t = useT();
  const locale = useLocaleDeData();
  const consulta = useQuery({
    queryKey: ["historico-da-empresa", companyId],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { conversas: ConversaDaEmpresa[]; negocios: NegocioDaEmpresa[] } }>(
          `/api/v1/companies/${companyId}/historico`,
        )
      ).data,
  });
  const dia = (iso: string | null) => (iso ? format(new Date(iso), "P", { locale }) : null);

  function bloco(titulo: string, vazio: string, itens: ReactNode[]) {
    return (
      <Card className="space-y-2 p-4">
        <h2 className="font-medium">{titulo}</h2>
        {consulta.isPending ? (
          <Skeleton className="h-14 w-full" />
        ) : consulta.isError ? (
          <div className="space-y-2 text-sm">
            <p className="text-error-fg">{t("Não consegui ler o histórico da empresa.")}</p>
            <Button size="sm" variant="outline" onClick={() => void consulta.refetch()}>
              {t("Tentar de novo")}
            </Button>
          </div>
        ) : itens.length === 0 ? (
          <p className="text-sm text-muted-foreground">{vazio}</p>
        ) : (
          <>
            <ul className="space-y-2 text-sm">{itens}</ul>
            {itens.length >= 20 ? (
              <p className="text-xs text-muted-foreground">{t("Mostrando os 20 mais recentes.")}</p>
            ) : null}
          </>
        )}
      </Card>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {bloco(
        t("Conversas da empresa"),
        t("Nenhuma conversa dos contatos desta empresa."),
        (consulta.data?.conversas ?? []).map((c) => (
          <li key={c.id} className="border-b pb-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link href={`/app/inbox?id=${c.id}`} className="font-medium hover:underline">
                {rotuloDoContato(c.contato, t)}
              </Link>
              <span className="text-xs text-muted-foreground">
                {[t(STATUS_DA_CONVERSA[c.status] ?? "Aberta"), dia(c.last_message_at)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            {c.last_message_preview ? (
              <p className="line-clamp-1 text-muted-foreground wrap-anywhere">{c.last_message_preview}</p>
            ) : null}
          </li>
        )),
      )}
      {bloco(
        t("Negócios da empresa"),
        t("Nenhum negócio dos contatos desta empresa."),
        (consulta.data?.negocios ?? []).map((n) => (
          <li key={n.id} className="border-b pb-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link href={`/app/leads/${n.id}`} className="font-medium wrap-anywhere hover:underline">
                {n.title || rotuloDoContato(n.contato, t)}
              </Link>
              {n.value_cents ? <span>{formatCents(n.value_cents, n.currency ?? MOEDA_PADRAO)}</span> : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {[
                rotuloDoContato(n.contato, t),
                n.etapa,
                t(STATUS_DO_NEGOCIO[n.status] ?? n.status),
                dia(n.updated_at),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </li>
        )),
      )}
    </div>
  );
}
