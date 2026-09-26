"use client";
/**
 * Criar/editar empresa-cliente (SempreCRM, migration 9001). O CNPJ pode
 * preencher o resto: "Buscar dados" consulta a BrasilAPI e preenche razão
 * social, fantasia, endereço, contato e atividade — a pessoa confere antes
 * de salvar. Se a organização já tem a empresa, o diálogo leva até ela em
 * vez de deixar criar outra.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CircleNotch, MagnifyingGlass } from "@/lib/ui/icons";
import { ApiError } from "@/lib/api/types";
import { cnpjValido, formatarCnpj } from "@/lib/empresas/cnpj";
import { cepValido, formatarCep, linhaDoEndereco, soDigitosCep } from "@/lib/empresas/cep";
import { companyCreateSchema, companyPatchSchema } from "@/lib/empresas/schemas";
import {
  useConsultarCep,
  useConsultarCnpj,
  useCriarEmpresa,
  useEditarEmpresa,
  type Company,
} from "@/hooks/empresas/useEmpresas";

type Campos = {
  name: string;
  trade_name: string;
  cnpj: string;
  email: string;
  phone: string;
  website: string;
  address_line: string;
  city: string;
  state: string;
  postal_code: string;
  main_activity: string;
  notes: string;
};

const VAZIO: Campos = {
  name: "",
  trade_name: "",
  cnpj: "",
  email: "",
  phone: "",
  website: "",
  address_line: "",
  city: "",
  state: "",
  postal_code: "",
  main_activity: "",
  notes: "",
};

function camposDe(c?: Company | null): Campos {
  if (!c) return VAZIO;
  return {
    name: c.name,
    trade_name: c.trade_name ?? "",
    cnpj: c.cnpj ? formatarCnpj(c.cnpj) : "",
    email: c.email ?? "",
    phone: c.phone ?? "",
    website: c.website ?? "",
    address_line: c.address_line ?? "",
    city: c.city ?? "",
    state: c.state ?? "",
    postal_code: c.postal_code ? formatarCep(c.postal_code) : "",
    main_activity: c.main_activity ?? "",
    notes: c.notes ?? "",
  };
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Presente = editar; ausente = criar. */
  empresa?: Company | null;
  /** Recebe a empresa criada (quem abriu no meio de outro fluxo segue com ela). */
  onCriada?: (empresa: Company) => void;
}

export function CompanyFormDialog({ open, onOpenChange, empresa, onCriada }: Props) {
  const t = useT();
  const router = useRouter();
  const editando = Boolean(empresa);
  const [campos, setCampos] = useState<Campos>(() => camposDe(empresa));
  const [origem, setOrigem] = useState<"manual" | "cnpj">("manual");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; empresaId?: string } | null>(null);

  const criar = useCriarEmpresa();
  const editar = useEditarEmpresa(empresa?.id ?? "");
  const consultar = useConsultarCnpj();
  const consultarCep = useConsultarCep();
  const [erroCep, setErroCep] = useState<string | null>(null);
  const [avisoCep, setAvisoCep] = useState<string | null>(null);
  const enderecoRef = useRef<HTMLInputElement>(null);
  // O CEP cujo endereço já está no formulário (do cadastro, do CNPJ ou de uma
  // consulta). Só um CEP DIFERENTE consulta de novo e troca o endereço: passar
  // pelo campo sem mudar nada não apaga número e complemento já digitados.
  const cepConsultado = useRef<string | null>(soDigitosCep(empresa?.postal_code ?? "") || null);
  // O CEP que está no campo agora: resposta que chega depois de a pessoa ter
  // trocado o CEP é descartada, em vez de trazer o endereço antigo de volta.
  const cepAtual = useRef<string>(soDigitosCep(empresa?.postal_code ?? ""));
  // A última linha de endereço que o SISTEMA escreveu (CNPJ ou CEP). Um CEP novo
  // só troca o endereço se ele estiver vazio ou ainda for essa linha: o que a
  // pessoa digitou (número, sala, complemento) nunca é apagado.
  const linhaAutomatica = useRef<string | null>(null);
  // O formulário como está AGORA, para a decisão tomada depois do `await`.
  const camposAgora = useRef(campos);
  useEffect(() => {
    camposAgora.current = campos;
  }, [campos]);

  // Cada abertura do diálogo parte do que está no formulário naquele momento.
  useEffect(() => {
    if (!open) return;
    const cep = soDigitosCep(campos.postal_code);
    cepConsultado.current = cep || null;
    cepAtual.current = cep;
    linhaAutomatica.current = null;
    // Só na abertura: `campos` muda a cada tecla e não deve reiniciar isto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const salvando = criar.isPending || editar.isPending;

  const set = (k: keyof Campos) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setCampos((c) => ({ ...c, [k]: e.target.value }));

  async function buscarCnpj() {
    setErro(null);
    setAviso(null);
    if (!cnpjValido(campos.cnpj)) {
      setErro(t("CNPJ inválido."));
      return;
    }
    try {
      const d = await consultar.mutateAsync(campos.cnpj);
      if (d.existing_company_id && d.existing_company_id !== empresa?.id) {
        setAviso({
          texto: t("Já existe uma empresa com este CNPJ nesta organização."),
          empresaId: d.existing_company_id,
        });
      }
      setCampos((c) => ({
        ...c,
        cnpj: formatarCnpj(d.cnpj),
        name: d.name,
        trade_name: d.trade_name ?? c.trade_name,
        email: d.email ?? c.email,
        phone: d.phone ?? c.phone,
        address_line: d.address_line ?? c.address_line,
        city: d.city ?? c.city,
        state: d.state ?? c.state,
        postal_code: d.postal_code ? formatarCep(d.postal_code) : c.postal_code,
        main_activity: d.main_activity ?? c.main_activity,
      }));
      setOrigem("cnpj");
      if (d.address_line) linhaAutomatica.current = d.address_line;
      if (d.postal_code) {
        cepConsultado.current = soDigitosCep(d.postal_code);
        cepAtual.current = soDigitosCep(d.postal_code);
      }
      if (d.situacao && d.situacao.toUpperCase() !== "ATIVA") {
        setAviso((a) => a ?? { texto: `${t("Situação na Receita")}: ${d.situacao}` });
      }
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : t("Não foi possível consultar o CNPJ agora."));
    }
  }

  async function buscarCep(valor: string) {
    const cep = soDigitosCep(valor);
    if (!cepValido(cep) || cepConsultado.current === cep) return;
    cepConsultado.current = cep;
    setErroCep(null);
    try {
      const d = await consultarCep.mutateAsync(cep);
      if (cepAtual.current !== cep) return; // a pessoa já trocou o CEP
      const linha = linhaDoEndereco(d);
      const agora = camposAgora.current;
      const trocouEndereco = Boolean(linha) && (!agora.address_line.trim() || agora.address_line === linhaAutomatica.current);
      // Endereço, cidade e UF andam JUNTOS: se a linha que a pessoa digitou fica,
      // cidade e UF só entram onde estão vazias. Senão o cadastro juntaria a rua
      // de um CEP com a cidade de outro.
      const mantidoComCidade = !trocouEndereco && Boolean(agora.address_line.trim()) && Boolean(agora.city.trim());
      setCampos((c) => ({
        ...c,
        postal_code: formatarCep(cep),
        address_line: trocouEndereco ? linha : c.address_line,
        city: mantidoComCidade ? c.city : (d.city ?? c.city),
        state: mantidoComCidade ? c.state : (d.state ?? c.state),
      }));
      setAvisoCep(
        mantidoComCidade ? t("O endereço digitado foi mantido. Confira se ele é deste CEP.") : null,
      );
      if (trocouEndereco) linhaAutomatica.current = linha;
      // O CEP não sabe o número: o cursor para logo depois da rua, onde ele vai.
      if (trocouEndereco && d.street) {
        requestAnimationFrame(() => {
          const el = enderecoRef.current;
          if (!el) return;
          el.focus();
          const pos = d.street!.length;
          el.setSelectionRange(pos, pos);
        });
      }
    } catch (err) {
      if (cepAtual.current !== cep) return;
      cepConsultado.current = null;
      setErroCep(err instanceof ApiError ? err.message : t("Não foi possível consultar o CEP agora. Preencha o endereço à mão."));
    }
  }

  function mudarCep(e: React.ChangeEvent<HTMLInputElement>) {
    const valor = e.target.value;
    cepAtual.current = soDigitosCep(valor);
    setCampos((c) => ({ ...c, postal_code: valor }));
    setErroCep(null);
    setAvisoCep(null);
    if (soDigitosCep(valor).length === 8) void buscarCep(valor);
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    const payload = { ...campos };
    try {
      if (editando && empresa) {
        const parsed = companyPatchSchema.safeParse(payload);
        if (!parsed.success) {
          setErro(t(parsed.error.issues[0]?.message ?? "Dados inválidos"));
          return;
        }
        await editar.mutateAsync(parsed.data);
        toast.success(t("Empresa atualizada"));
        onOpenChange(false);
        return;
      }
      const parsed = companyCreateSchema.safeParse({ ...payload, source: origem });
      if (!parsed.success) {
        setErro(t(parsed.error.issues[0]?.message ?? "Dados inválidos"));
        return;
      }
      const criada = await criar.mutateAsync(parsed.data);
      toast.success(t("Empresa criada"));
      setCampos(VAZIO);
      onOpenChange(false);
      if (onCriada) onCriada(criada);
      else router.push(`/app/companies/${criada.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "company_exists") {
        const id = (err.details as { company_id?: string } | undefined)?.company_id;
        setAviso({ texto: err.message, empresaId: id });
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          setErroCep(null);
          setAvisoCep(null);
        }
        onOpenChange(v);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editando ? t("Editar empresa") : t("Nova empresa")}</DialogTitle>
          <DialogDescription>
            {editando
              ? t("Atualize os dados desta empresa.")
              : t("Cadastre a empresa para agrupar os contatos deste cliente.")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={salvar} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="empresa-cnpj">CNPJ</Label>
            <div className="flex gap-2">
              <Input
                id="empresa-cnpj"
                inputMode="numeric"
                placeholder="00.000.000/0000-00"
                value={campos.cnpj}
                onChange={set("cnpj")}
                onBlur={() => cnpjValido(campos.cnpj) && setCampos((c) => ({ ...c, cnpj: formatarCnpj(c.cnpj) }))}
              />
              <Button type="button" variant="outline" onClick={buscarCnpj} disabled={consultar.isPending}>
                {consultar.isPending ? (
                  <CircleNotch size={16} className="animate-spin" aria-hidden />
                ) : (
                  <MagnifyingGlass size={16} aria-hidden />
                )}
                <span>{t("Buscar dados")}</span>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("Opcional. Com o CNPJ, o sistema preenche os dados da Receita Federal para você conferir.")}
            </p>
          </div>

          {aviso && (
            <div className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm">
              <p>{aviso.texto}</p>
              {aviso.empresaId && (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => {
                    onOpenChange(false);
                    router.push(`/app/companies/${aviso.empresaId}`);
                  }}
                >
                  {t("Abrir a empresa existente")}
                </Button>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="empresa-nome">{t("Razão social ou nome")}</Label>
              <Input id="empresa-nome" value={campos.name} onChange={set("name")} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-fantasia">{t("Nome fantasia")}</Label>
              <Input id="empresa-fantasia" value={campos.trade_name} onChange={set("trade_name")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-atividade">{t("Atividade")}</Label>
              <Input id="empresa-atividade" value={campos.main_activity} onChange={set("main_activity")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-email">{t("Email")}</Label>
              <Input id="empresa-email" type="email" value={campos.email} onChange={set("email")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-telefone">{t("Telefone")}</Label>
              <Input id="empresa-telefone" value={campos.phone} onChange={set("phone")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="empresa-site">{t("Site")}</Label>
              <Input id="empresa-site" value={campos.website} onChange={set("website")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-cep">{t("CEP")}</Label>
              <div className="relative">
                <Input
                  id="empresa-cep"
                  inputMode="numeric"
                  placeholder="00000-000"
                  maxLength={9}
                  value={campos.postal_code}
                  onChange={mudarCep}
                  onBlur={() => {
                    if (cepValido(campos.postal_code)) {
                      setCampos((c) => ({ ...c, postal_code: formatarCep(c.postal_code) }));
                      void buscarCep(campos.postal_code);
                    }
                  }}
                  aria-describedby="empresa-cep-ajuda"
                />
                {consultarCep.isPending && (
                  <CircleNotch
                    size={16}
                    className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-muted-foreground"
                    aria-hidden
                  />
                )}
              </div>
              <p id="empresa-cep-ajuda" className={erroCep ? "text-xs text-error-fg" : "text-xs text-muted-foreground"}>
                {erroCep ?? avisoCep ?? t("Digite o CEP e o endereço se preenche sozinho.")}
              </p>
            </div>
            <div className="hidden sm:block" aria-hidden />
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="empresa-endereco">{t("Endereço")}</Label>
              <Input
                id="empresa-endereco"
                ref={enderecoRef}
                placeholder={t("Rua, número, bairro")}
                value={campos.address_line}
                onChange={set("address_line")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-cidade">{t("Cidade")}</Label>
              <Input id="empresa-cidade" value={campos.city} onChange={set("city")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empresa-uf">{t("UF")}</Label>
              <Input id="empresa-uf" maxLength={2} value={campos.state} onChange={set("state")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="empresa-obs">{t("Observações")}</Label>
              <Textarea id="empresa-obs" rows={3} value={campos.notes} onChange={set("notes")} />
            </div>
          </div>

          {erro && <p className="text-sm text-error-fg">{erro}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setErroCep(null);
                setAvisoCep(null);
                onOpenChange(false);
              }}
              disabled={salvando}
            >
              {t("Cancelar")}
            </Button>
            <Button type="submit" disabled={salvando}>
              {salvando ? t("Salvando…") : editando ? t("Salvar") : t("Criar empresa")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
