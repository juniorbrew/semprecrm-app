"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { BuscarEEscolher, mensagemDeErro, type Opcao } from "@/components/crm-b2b/BuscarEEscolher";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { EmpresaDoContato as Empresa } from "@/lib/crm-b2b/empresa-do-contato";
import { normalizeCnpj } from "@/lib/crm-b2b/normalize";

function opcaoDeEmpresa(linha: Record<string, unknown>): Opcao {
  const cnpj = (linha.cnpj as string) || null;
  return {
    id: linha.id as string,
    titulo: (linha.trade_name as string) || (linha.legal_name as string) || cnpj || "—",
    detalhe: cnpj,
  };
}

/**
 * SempreCRM: de que empresa é quem está falando, na lateral da conversa
 * (`painel`) e na ficha do contato (`ficha`). Quem monta só o faz com o módulo
 * "Empresas e pessoas" ligado: desligado, nenhuma chamada sai.
 */
export function EmpresaDoContato({
  contactId,
  podeEditar,
  variante,
  aoMudar,
}: {
  contactId: string;
  /** O piso do PATCH é `agent`. */
  podeEditar: boolean;
  variante: "painel" | "ficha";
  aoMudar?: () => void;
}) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [desligando, setDesligando] = useState(false);
  // A empresa criada cujo vínculo falhou: tentar de novo não cria outra igual.
  const criada = useRef<{ texto: string; id: string } | null>(null);

  const consulta = useQuery({
    queryKey: ["empresa-do-contato", contactId],
    staleTime: 30_000,
    queryFn: async () =>
      (
        await apiClient.get<{ data: { empresas: Empresa[] } }>(
          `/api/v1/contacts/${contactId}/empresa`,
        )
      ).data.empresas,
  });
  const empresas = consulta.data ?? [];
  const direta = empresas.find((e) => e.direta);

  async function gravar(companyId: string | null): Promise<string | null> {
    try {
      const res = await fetch(`/api/v1/contacts/${contactId}/empresa`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company_id: companyId }),
      });
      const falha = await mensagemDeErro(res, t("Não foi possível salvar."));
      if (falha) return falha;
    } catch {
      return t("Não foi possível salvar.");
    }
    setErro(null);
    await consulta.refetch();
    aoMudar?.();
    return null;
  }

  async function criar(texto: string): Promise<string | null> {
    if (criada.current?.texto !== texto) {
      try {
        // Nome igual partiria o histórico em duas empresas. CNPJ o banco já recusa.
        if (!normalizeCnpj(texto)) {
          const busca = await fetch(
            `/api/v1/companies?${new URLSearchParams({ limit: "50", search: texto })}`,
          );
          const falhaDaBusca = await mensagemDeErro(busca, t("Não foi possível criar a empresa."));
          if (falhaDaBusca) return falhaDaBusca;
          const achadas = ((await busca.json())?.data ?? []) as Record<string, string | null>[];
          const igual = (nome: string | null | undefined) =>
            nome?.trim().toLowerCase() === texto.toLowerCase();
          if (achadas.some((e) => igual(e.trade_name) || igual(e.legal_name))) {
            return t("Já existe uma empresa com esse nome. Escolha na lista ou crie pelo CNPJ.");
          }
        }
        const res = await fetch("/api/v1/companies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // CNPJ digitado vira CNPJ: o servidor busca o nome nos dados públicos.
          body: JSON.stringify(normalizeCnpj(texto) ? { cnpj: texto } : { trade_name: texto }),
        });
        const falha = await mensagemDeErro(res, t("Não foi possível criar a empresa."));
        if (falha) return falha;
        const id = (await res.json().catch(() => null))?.data?.id as string | undefined;
        if (!id) return t("Não foi possível criar a empresa.");
        criada.current = { texto, id };
      } catch {
        return t("Não foi possível criar a empresa.");
      }
    }
    return gravar(criada.current.id);
  }

  async function desligar() {
    setErro(null);
    setDesligando(true);
    setErro(await gravar(null));
    setDesligando(false);
  }

  const painel = variante === "painel";
  const botao = painel ? "h-11 px-2 text-xs lg:h-7" : undefined;

  const conteudo = (
    <>
      {consulta.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : consulta.isError ? (
        <div className="space-y-1">
          <p className="text-error-fg">{t("Não consegui ler a empresa.")}</p>
          <Button size="sm" variant="outline" onClick={() => void consulta.refetch()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : (
        <>
          {empresas.length === 0 ? (
            <p className="text-muted-foreground">{t("Sem empresa vinculada.")}</p>
          ) : (
            <ul className="space-y-3">
              {empresas.map((e) => (
                <li key={e.id} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                      href={`/app/companies/${e.id}`}
                      className="font-medium wrap-anywhere hover:underline"
                    >
                      {e.nome || t("Empresa")}
                    </Link>
                    {e.job_title ? (
                      <span className="text-muted-foreground">{e.job_title}</span>
                    ) : null}
                    {e.is_decision_maker ? <Badge variant="secondary">{t("Decisor")}</Badge> : null}
                  </div>
                  {e.colegas.length > 0 ? (
                    <div>
                      <p className="text-muted-foreground">{t("Outros contatos da empresa")}</p>
                      <ul>
                        {e.colegas.map((c) => (
                          <li key={c.id}>
                            <Link
                              href={`/app/contacts/${c.id}`}
                              className="wrap-anywhere hover:underline"
                            >
                              {rotuloDoContato(c, t)}
                            </Link>
                            {c.job_title ? (
                              <span className="text-muted-foreground"> · {c.job_title}</span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      {e.total_de_colegas > e.colegas.length ? (
                        <Link
                          href={`/app/companies/${e.id}`}
                          className="text-muted-foreground hover:underline"
                        >
                          {t("Ver todos ({n})").replace("{n}", String(e.total_de_colegas + 1))}
                        </Link>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {podeEditar ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className={botao} onClick={() => setAberto(true)}>
                {direta ? t("Trocar empresa") : t("Vincular à empresa")}
              </Button>
              {direta ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className={botao}
                  disabled={desligando}
                  onClick={() => void desligar()}
                >
                  {t("Desvincular")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {erro ? (
        <p className="text-destructive" role="alert">
          {erro}
        </p>
      ) : null}
      <BuscarEEscolher
        aberto={aberto}
        onAbertoChange={setAberto}
        titulo={t("Vincular à empresa")}
        endpoint="/api/v1/companies"
        mapear={opcaoDeEmpresa}
        ocultar={direta ? [direta.id] : []}
        placeholder={t("Buscar empresa por nome ou CNPJ")}
        rotuloConfirmar={t("Vincular")}
        onConfirmar={(e) => gravar(e.id)}
        criarNovo={{ rotulo: t("Criar empresa"), acao: criar }}
      />
    </>
  );

  if (painel) {
    return (
      <>
        <section data-testid="inbox-empresa">
          <h3 className="text-xs font-semibold text-text">{t("Empresa")}</h3>
          <div className="mt-2 space-y-2 text-xs">{conteudo}</div>
        </section>
        <Separator />
      </>
    );
  }
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="text-base font-medium">{t("Empresa")}</h2>
      {conteudo}
    </Card>
  );
}
