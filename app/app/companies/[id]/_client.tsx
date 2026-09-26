"use client";
/**
 * Ficha da empresa-cliente (SempreCRM, migration 9001): dados, contatos
 * (uma principal por contato) e negócios da empresa.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { CaretLeft, Check, PencilSimple, Plus, Trash } from "@/lib/ui/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SeletorDeContato } from "@/components/kanban/SeletorDeContato";
import { CompanyFormDialog } from "@/components/empresas/CompanyFormDialog";
import { formatarCnpj } from "@/lib/empresas/cnpj";
import { formatarCep } from "@/lib/empresas/cep";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { formatCents } from "@/lib/money";
import type { Contact } from "@/lib/types/contacts";
import {
  useApagarEmpresa,
  useDesvincularContato,
  useEmpresa,
  useTornarPrincipal,
  useVincularContato,
} from "@/hooks/empresas/useEmpresas";

export function CompanyDetailClient({ companyId }: { companyId: string }) {
  const t = useT();
  const router = useRouter();
  const q = useEmpresa(companyId);
  const [editando, setEditando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [vinculando, setVinculando] = useState(false);
  const [escolhido, setEscolhido] = useState<Contact | null>(null);
  const [principal, setPrincipal] = useState(false);

  const apagar = useApagarEmpresa(companyId);
  const vincular = useVincularContato(companyId);
  const tornarPrincipal = useTornarPrincipal();
  const desvincular = useDesvincularContato();

  if (q.isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return <div className="p-6 text-sm text-error-fg">{t("Erro ao carregar empresa.")}</div>;
  }

  const { company: c, contacts, leads } = q.data;
  const dados: Array<[string, string | null]> = [
    ["CNPJ", c.cnpj ? formatarCnpj(c.cnpj) : null],
    [t("Razão social ou nome"), c.name],
    [t("Atividade"), c.main_activity],
    [t("Email"), c.email],
    [t("Telefone"), c.phone],
    [t("Site"), c.website],
    [t("Endereço"), [c.address_line, [c.city, c.state].filter(Boolean).join("/"), c.postal_code ? `CEP ${formatarCep(c.postal_code)}` : null].filter(Boolean).join(" · ") || null],
  ];

  async function confirmarVinculo() {
    if (!escolhido) return;
    await vincular.mutateAsync({ contact_id: escolhido.id, is_primary: principal });
    toast.success(t("Contato vinculado"));
    setVinculando(false);
    setEscolhido(null);
    setPrincipal(false);
  }

  async function confirmarApagar() {
    await apagar.mutateAsync();
    toast.success(t("Empresa apagada"));
    router.push("/app/companies");
  }

  return (
    <div className="space-y-4 p-6">
      <Link href="/app/companies" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <CaretLeft size={14} aria-hidden />
        {t("Empresas")}
      </Link>

      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{c.trade_name || c.name}</h1>
          {c.trade_name && <p className="text-sm text-muted-foreground">{c.name}</p>}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" onClick={() => setEditando(true)}>
            <PencilSimple size={16} aria-hidden />
            <span>{t("Editar")}</span>
          </Button>
          <Button variant="outline" onClick={() => setApagando(true)}>
            <Trash size={16} aria-hidden />
            <span>{t("Apagar")}</span>
          </Button>
        </div>
      </header>

      <Card className="p-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          {dados.map(([rotulo, valor]) => (
            <div key={rotulo}>
              <dt className="text-xs uppercase text-muted-foreground">{rotulo}</dt>
              <dd className="mt-1 break-words">{valor || "—"}</dd>
            </div>
          ))}
          {c.notes && (
            <div className="sm:col-span-2">
              <dt className="text-xs uppercase text-muted-foreground">{t("Observações")}</dt>
              <dd className="mt-1 whitespace-pre-wrap">{c.notes}</dd>
            </div>
          )}
        </dl>
      </Card>

      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">{t("Contatos da empresa")}</h2>
          <Button size="sm" variant="outline" onClick={() => setVinculando(true)}>
            <Plus size={14} aria-hidden />
            <span>{t("Vincular contato")}</span>
          </Button>
        </div>
        {contacts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("Nenhum contato vinculado. Vincule quem fala por esta empresa.")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {contacts.map((ct) => (
              <li key={ct.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <Link href={`/app/contacts/${ct.id}`} className="font-medium hover:underline">
                    {rotuloDoContato(ct, t)}
                  </Link>
                  {ct.is_primary && (
                    <Badge variant="secondary" className="ml-2">
                      {t("Empresa principal do contato")}
                    </Badge>
                  )}
                  <p className="truncate text-xs text-muted-foreground">
                    {[ct.phone_number ? phoneForDisplay(ct.phone_number) : null, ct.email].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {!ct.is_primary && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={tornarPrincipal.isPending}
                      onClick={() => tornarPrincipal.mutate({ companyId, contactId: ct.id })}
                    >
                      <Check size={14} aria-hidden />
                      <span>{t("Tornar principal")}</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={desvincular.isPending}
                    onClick={() => desvincular.mutate({ companyId, contactId: ct.id })}
                  >
                    {t("Desvincular")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="mb-3 font-semibold">{t("Negócios da empresa")}</h2>
        {leads.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("Nenhum negócio ligado a esta empresa. Escolha a empresa ao criar ou editar um negócio no funil.")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {leads.map((l) => (
              <li key={l.id}>
                <Link href={`/app/leads/${l.id}`} className="flex items-center justify-between gap-2 py-2 hover:underline">
                  <span className="truncate">{l.title}</span>
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {l.value_cents != null ? formatCents(l.value_cents, l.currency ?? "BRL") : "—"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editando && <CompanyFormDialog open={editando} onOpenChange={setEditando} empresa={c} />}

      <Dialog open={vinculando} onOpenChange={setVinculando}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Vincular contato")}</DialogTitle>
            <DialogDescription>{t("Busque um contato para vinculá-lo a esta empresa.")}</DialogDescription>
          </DialogHeader>
          <SeletorDeContato escolhido={escolhido} onEscolher={setEscolhido} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={principal} onChange={(e) => setPrincipal(e.target.checked)} />
            {t("Tornar esta a empresa principal do contato")}
          </label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setVinculando(false)}>
              {t("Cancelar")}
            </Button>
            <Button disabled={!escolhido || vincular.isPending} onClick={confirmarVinculo}>
              {t("Vincular")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={apagando} onOpenChange={setApagando}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Apagar esta empresa?")}</DialogTitle>
            <DialogDescription>
              {t("Os contatos e os negócios continuam no sistema; só deixam de estar ligados a esta empresa.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setApagando(false)}>
              {t("Cancelar")}
            </Button>
            <Button variant="destructive" disabled={apagar.isPending} onClick={confirmarApagar}>
              {t("Apagar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
