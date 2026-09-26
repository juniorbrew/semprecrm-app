"use client";
/**
 * "Não rodou, e por quê" — as regras que a frequência segurou (SempreCRM,
 * migration 9002). Sem isto, a aba Atividade não mostrava nada quando a
 * boas-vindas deixava de responder a segunda mensagem do cliente, e "não
 * apareceu nada" parecia defeito.
 */
import { formatDistanceToNowStrict } from "date-fns";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useRegrasIgnoradas, type RegraIgnorada } from "@/hooks/automacao/useIgnoradas";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";

function motivo(escopo: string): string {
  if (escopo.startsWith("atendimento:")) return "já tinha rodado neste atendimento";
  if (escopo === "intervalo") return "ainda dentro do intervalo entre execuções";
  return "já tinha rodado para este contato";
}

export function IgnoradasPelaFrequencia() {
  const t = useT();
  const locale = useLocaleDeData();
  const { data } = useRegrasIgnoradas();
  const linhas: RegraIgnorada[] = data?.data ?? [];
  if (linhas.length === 0) return null;

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle className="text-sm">{t("Não rodaram pela frequência")}</CardTitle>
        <p className="text-xs text-muted-foreground">
          {t("A regra casou, mas a frequência escolhida para ela já tinha sido cumprida para o contato.")}
        </p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border text-sm">
          {linhas.map((l) => (
            <li key={`${l.rule_id}:${l.contact_id}:${l.scope_key}`} className="py-2">
              <p className="font-medium">
                {l.automation_rules?.name ?? t("Automação removida")} · {rotuloDoContato(l.contacts, t)}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(motivo(l.scope_key))} ·{" "}
                {l.skipped_count === 1
                  ? t("ignorada 1 vez")
                  : t("ignorada {n} vezes").replace("{n}", String(l.skipped_count))}
                {l.last_skipped_at
                  ? ` · ${formatDistanceToNowStrict(new Date(l.last_skipped_at), { addSuffix: true, locale })}`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
