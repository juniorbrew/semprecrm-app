"use client";
/**
 * As empresas-clientes do contato, na ficha dele (SempreCRM, migration 9001).
 * Um contato pode estar em várias empresas; uma é a principal.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { Check, Plus, Storefront } from "@/lib/ui/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CompanyFormDialog } from "@/components/empresas/CompanyFormDialog";
import { formatarCnpj } from "@/lib/empresas/cnpj";
import {
  useDesvincularContato,
  useEmpresas,
  useEmpresasDoContato,
  useTornarPrincipal,
  type Company,
} from "@/hooks/empresas/useEmpresas";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useQueryClient } from "@tanstack/react-query";

export function EmpresasDoContato({ contactId }: { contactId: string }) {
  const t = useT();
  const qc = useQueryClient();
  const q = useEmpresasDoContato(contactId);
  const tornarPrincipal = useTornarPrincipal();
  const desvincular = useDesvincularContato();
  const [vinculando, setVinculando] = useState(false);
  const [criando, setCriando] = useState(false);
  const [termo, setTermo] = useState("");
  const [busca, setBusca] = useState("");
  const [principal, setPrincipal] = useState(false);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setBusca(termo.trim()), 250);
    return () => clearTimeout(id);
  }, [termo]);

  const lista = useEmpresas(busca, 8);
  const empresas = q.data ?? [];
  const jaLigadas = new Set(empresas.map((e) => e.company_id));
  const opcoes = (lista.data?.data ?? []).filter((e) => !jaLigadas.has(e.id));

  async function vincular(companyId: string) {
    setSalvando(true);
    try {
      await apiClient.post(`/api/v1/companies/${companyId}/contacts`, { contact_id: contactId, is_primary: principal });
      qc.invalidateQueries({ queryKey: ["contact", contactId, "companies"] });
      qc.invalidateQueries({ queryKey: ["company", companyId] });
      qc.invalidateQueries({ queryKey: ["companies"] });
      toast.success(t("Contato vinculado"));
      setVinculando(false);
      setTermo("");
      setPrincipal(false);
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <Storefront size={18} aria-hidden />
          {t("Empresas")}
        </h2>
        <Button size="sm" variant="outline" onClick={() => setVinculando(true)}>
          <Plus size={14} aria-hidden />
          <span>{t("Vincular empresa")}</span>
        </Button>
      </div>

      {q.isLoading ? null : empresas.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Este contato ainda não está em nenhuma empresa.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {empresas.map((e) => (
            <li key={e.company_id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <Link href={`/app/companies/${e.company_id}`} className="font-medium hover:underline">
                  {e.trade_name || e.name}
                </Link>
                {e.is_primary && (
                  <Badge variant="secondary" className="ml-2">
                    {t("Principal")}
                  </Badge>
                )}
                <p className="truncate text-xs text-muted-foreground">
                  {[e.cnpj ? formatarCnpj(e.cnpj) : null, [e.city, e.state].filter(Boolean).join("/") || null]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                {!e.is_primary && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={tornarPrincipal.isPending}
                    onClick={() => tornarPrincipal.mutate({ companyId: e.company_id, contactId })}
                  >
                    <Check size={14} aria-hidden />
                    <span>{t("Tornar principal")}</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={desvincular.isPending}
                  onClick={() => desvincular.mutate({ companyId: e.company_id, contactId })}
                >
                  {t("Desvincular")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={vinculando} onOpenChange={setVinculando}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Vincular empresa")}</DialogTitle>
            <DialogDescription>{t("Busque a empresa deste contato ou cadastre uma nova.")}</DialogDescription>
          </DialogHeader>
          <Input
            type="search"
            autoFocus
            placeholder={t("Buscar por nome, fantasia ou CNPJ…")}
            value={termo}
            onChange={(ev) => setTermo(ev.target.value)}
          />
          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border">
            {opcoes.length === 0 ? (
              <li className="px-3 py-2 text-sm text-muted-foreground">{t("Nenhuma empresa encontrada.")}</li>
            ) : (
              opcoes.map((o: Company) => (
                <li key={o.id}>
                  <button
                    type="button"
                    disabled={salvando}
                    onClick={() => vincular(o.id)}
                    className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted/50"
                  >
                    <span className="font-medium">{o.trade_name || o.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {[o.cnpj ? formatarCnpj(o.cnpj) : null, [o.city, o.state].filter(Boolean).join("/") || null]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={principal} onChange={(ev) => setPrincipal(ev.target.checked)} />
            {t("Tornar esta a empresa principal do contato")}
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCriando(true)}>
              {t("Nova empresa…")}
            </Button>
            <Button variant="ghost" onClick={() => setVinculando(false)}>
              {t("Cancelar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {criando && (
        <CompanyFormDialog
          open={criando}
          onOpenChange={setCriando}
          onCriada={(nova) => {
            setCriando(false);
            void vincular(nova.id);
          }}
        />
      )}
    </Card>
  );
}
