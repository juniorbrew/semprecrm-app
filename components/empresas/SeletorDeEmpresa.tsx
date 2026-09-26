"use client";
/**
 * Escolher a empresa-cliente do negócio (SempreCRM, migration 9001).
 *
 * `contatoId` é a sugestão: quando o contato do negócio tem empresa
 * principal e nada foi escolhido ainda, ela vem preenchida — o comum é o
 * negócio ser da empresa de quem está falando. A pessoa pode trocar ou tirar.
 */
import { useEffect, useRef, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { X } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatarCnpj } from "@/lib/empresas/cnpj";
import { useEmpresas, useEmpresasDoContato } from "@/hooks/empresas/useEmpresas";

export interface EmpresaEscolhida {
  id: string;
  nome: string;
}

interface Props {
  escolhida: EmpresaEscolhida | null;
  onEscolher: (empresa: EmpresaEscolhida | null) => void;
  /** Contato do negócio: a empresa principal dele vira a sugestão. */
  contatoId?: string | null;
}

const RESULTADOS = 6;

export function SeletorDeEmpresa({ escolhida, onEscolher, contatoId }: Props) {
  const t = useT();
  const [termo, setTermo] = useState("");
  const [busca, setBusca] = useState("");
  const sugerida = useRef<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setBusca(termo.trim()), 250);
    return () => clearTimeout(id);
  }, [termo]);

  const doContato = useEmpresasDoContato(contatoId ?? "");
  useEffect(() => {
    if (escolhida || !contatoId || sugerida.current === contatoId) return;
    const principal = doContato.data?.find((e) => e.is_primary);
    if (principal) {
      sugerida.current = contatoId;
      onEscolher({ id: principal.company_id, nome: principal.trade_name || principal.name });
    }
  }, [doContato.data, contatoId, escolhida, onEscolher]);

  const lista = useEmpresas(busca, RESULTADOS);
  const achadas = busca ? (lista.data?.data ?? []) : [];

  if (escolhida) {
    return (
      <div className="space-y-2">
        <Label>{t("Empresa")}</Label>
        <div className="flex items-center justify-between rounded-md border px-3 py-2">
          <p className="truncate text-sm">{escolhida.nome}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("Trocar empresa")}
            onClick={() => onEscolher(null)}
          >
            <X size={16} />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="empresa-do-negocio">{t("Empresa (opcional)")}</Label>
      <Input
        id="empresa-do-negocio"
        placeholder={t("Buscar por nome, fantasia ou CNPJ…")}
        value={termo}
        onChange={(e) => setTermo(e.target.value)}
      />
      {achadas.length > 0 && (
        <ul className="max-h-40 divide-y overflow-y-auto rounded-md border">
          {achadas.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted"
                onClick={() => {
                  onEscolher({ id: c.id, nome: c.trade_name || c.name });
                  setTermo("");
                }}
              >
                <span className="text-sm">{c.trade_name || c.name}</span>
                {c.cnpj && <span className="text-xs text-muted-foreground">{formatarCnpj(c.cnpj)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {busca !== "" && achadas.length === 0 && !lista.isLoading && (
        <p className="text-xs text-muted-foreground">{t("Nenhuma empresa encontrada.")}</p>
      )}
    </div>
  );
}
