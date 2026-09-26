/**
 * Consulta de CNPJ na BrasilAPI (https://brasilapi.com.br/docs#tag/CNPJ) —
 * gratuita e sem chave. SempreCRM, empresas-clientes.
 *
 * Host FIXO e o CNPJ vai só com dígitos já validados: não há URL escolhida
 * pelo usuário, então não há SSRF a conter (a régua de destino de
 * `lib/automation/outbound-*` é para endereço vindo da organização).
 * Timeout curto porque a consulta é interativa (a pessoa está digitando).
 */
import { soDigitosCnpj } from "./cnpj";

const BASE = "https://brasilapi.com.br/api/cnpj/v1/";
const TIMEOUT_MS = 8_000;

/** O que o cadastro aproveita — os nomes das colunas de `companies`. */
export interface DadosDoCnpj {
  cnpj: string;
  name: string;
  trade_name: string | null;
  email: string | null;
  phone: string | null;
  address_line: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  main_activity: string | null;
  situacao: string | null;
}

export type ResultadoDaConsulta =
  | { ok: true; dados: DadosDoCnpj }
  | { ok: false; motivo: "nao_encontrado" | "indisponivel" };

interface RespostaBrasilApi {
  cnpj?: string;
  razao_social?: string | null;
  nome_fantasia?: string | null;
  email?: string | null;
  ddd_telefone_1?: string | null;
  descricao_tipo_de_logradouro?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  municipio?: string | null;
  uf?: string | null;
  cep?: string | null;
  cnae_fiscal_descricao?: string | null;
  descricao_situacao_cadastral?: string | null;
}

function limpo(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t ? t : null;
}

/** Converte a resposta da BrasilAPI nas colunas do cadastro. Puro (testável). */
export function mapearRespostaBrasilApi(r: RespostaBrasilApi, cnpj: string): DadosDoCnpj {
  const rua = [limpo(r.descricao_tipo_de_logradouro), limpo(r.logradouro)].filter(Boolean).join(" ");
  const endereco = [
    rua || null,
    limpo(r.numero),
    limpo(r.complemento),
    limpo(r.bairro),
  ]
    .filter(Boolean)
    .join(", ");
  const fone = soDigitosCnpj(r.ddd_telefone_1 ?? "");
  return {
    cnpj,
    name: limpo(r.razao_social) ?? cnpj,
    trade_name: limpo(r.nome_fantasia),
    email: limpo(r.email)?.toLowerCase() ?? null,
    phone: fone.length >= 10 ? fone : null,
    address_line: endereco || null,
    city: limpo(r.municipio),
    state: limpo(r.uf)?.toUpperCase() ?? null,
    postal_code: soDigitosCnpj(r.cep ?? "") || null,
    main_activity: limpo(r.cnae_fiscal_descricao),
    situacao: limpo(r.descricao_situacao_cadastral),
  };
}

export async function consultarCnpj(
  cnpj: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResultadoDaConsulta> {
  const digitos = soDigitosCnpj(cnpj);
  let res: Response;
  try {
    res = await fetchImpl(`${BASE}${digitos}`, {
      // Sem User-Agent a BrasilAPI responde 403 "Forbidden" (texto, não JSON):
      // o `fetch` do Node não manda um por padrão.
      headers: { accept: "application/json", "user-agent": "SempreCRM" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
  if (res.status === 404 || res.status === 400) return { ok: false, motivo: "nao_encontrado" };
  if (!res.ok) return { ok: false, motivo: "indisponivel" };
  try {
    const body = (await res.json()) as RespostaBrasilApi;
    return { ok: true, dados: mapearRespostaBrasilApi(body, digitos) };
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
}
