"use client";
/**
 * A empresa-cliente do negócio, no dossiê (SempreCRM, migration 9001):
 * mostra, troca e tira. Grava pelo mesmo PATCH do lead (`company_id`), com
 * o hook que já atualiza o quadro.
 */
import { useState } from "react";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { useEmpresa } from "@/hooks/empresas/useEmpresas";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import { SeletorDeEmpresa, type EmpresaEscolhida } from "./SeletorDeEmpresa";

interface Props {
  leadId: string;
  pipelineId: string;
  companyId: string | null;
}

export function EmpresaDoNegocio({ leadId, pipelineId, companyId }: Props) {
  const t = useT();
  const [trocando, setTrocando] = useState(false);
  const empresa = useEmpresa(companyId ?? "");
  const editar = useEditLead(pipelineId);

  async function gravar(escolhida: EmpresaEscolhida | null) {
    await editar.mutateAsync({ leadId, patch: { company_id: escolhida?.id ?? null } });
    setTrocando(false);
  }

  if (trocando || !companyId) {
    return (
      <div className="space-y-2">
        <SeletorDeEmpresa
          escolhida={null}
          onEscolher={(e) => {
            if (e) void gravar(e);
          }}
          // Sem `contatoId`: a sugestão automática do seletor gravaria o
          // negócio só por abrir o dossiê. Aqui a empresa entra por escolha.
          contatoId={null}
        />
        {trocando && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setTrocando(false)}>
            {t("Cancelar")}
          </Button>
        )}
      </div>
    );
  }

  const nome = empresa.data ? empresa.data.company.trade_name || empresa.data.company.name : "…";
  return (
    <div className="flex items-center justify-between gap-2">
      <Link href={`/app/companies/${companyId}`} className="truncate text-sm font-medium hover:underline">
        {nome}
      </Link>
      <div className="flex shrink-0 gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => setTrocando(true)}>
          {t("Trocar")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={editar.isPending} onClick={() => gravar(null)}>
          {t("Tirar")}
        </Button>
      </div>
    </div>
  );
}
