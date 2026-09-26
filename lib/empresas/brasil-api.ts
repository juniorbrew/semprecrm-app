/**
 * Consulta de CNPJ em três fontes públicas, gratuitas e sem chave: BrasilAPI
 * (https://brasilapi.com.br/docs#tag/CNPJ), CNPJ.ws e ReceitaWS, nessa ordem
 * (ver `consultarCnpj`). SempreCRM, empresas-clientes.
 *
 * Host FIXO e o CNPJ vai só com dígitos já validados: não há URL escolhida
 * pelo usuário, então não há SSRF a conter (a régua de destino de
 * `lib/automation/outbound-*` é para endereço vindo da organização).
 * Timeout curto porque a consulta é interativa (a pessoa está digitando).
 */
import { soDigitosCnpj } from "./cnpj";

const BASE = "https://brasilapi.com.br/api/cnpj/v1/";
// Três fontes em sequência: 5s cada cabem nos 20s que a tela espera
// (`useConsultarCnpj`), sem o cliente desistir e repetir a cadeia inteira.
const TIMEOUT_MS = 5_000;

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

type Fonte = (cnpj: string, fetchImpl: typeof fetch) => Promise<ResultadoDaConsulta>;

const HEADERS = { accept: "application/json", "user-agent": "SempreCRM" };

/** GET com timeout e o status já classificado; `null` no corpo = falha de rede/JSON. */
async function buscarJson(
  url: string,
  fetchImpl: typeof fetch,
): Promise<{ status: number; corpo: unknown } | null> {
  try {
    // Sem User-Agent a BrasilAPI responde 403 "Forbidden" (texto, não JSON):
    // o `fetch` do Node não manda um por padrão.
    const res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (res.status === 404 || res.status === 400) return { status: res.status, corpo: null };
    if (!res.ok) return { status: res.status, corpo: null };
    return { status: res.status, corpo: await res.json() };
  } catch {
    return null;
  }
}

function classificar(r: { status: number; corpo: unknown } | null): ResultadoDaConsulta | null {
  if (!r) return { ok: false, motivo: "indisponivel" };
  if (r.status === 404 || r.status === 400) return { ok: false, motivo: "nao_encontrado" };
  if (r.corpo === null) return { ok: false, motivo: "indisponivel" };
  return null;
}

const brasilApi: Fonte = async (cnpj, fetchImpl) => {
  const r = await buscarJson(`${BASE}${cnpj}`, fetchImpl);
  const falha = classificar(r);
  if (falha) return falha;
  const corpo = r!.corpo as RespostaBrasilApi;
  // 200 com corpo vazio ou de erro não é resposta: passa a vez para a próxima.
  if (!corpo?.razao_social) return { ok: false, motivo: "nao_encontrado" };
  return { ok: true, dados: mapearRespostaBrasilApi(corpo, cnpj) };
};

interface RespostaCnpjWs {
  razao_social?: string | null;
  estabelecimento?: {
    nome_fantasia?: string | null;
    tipo_logradouro?: string | null;
    logradouro?: string | null;
    numero?: string | null;
    complemento?: string | null;
    bairro?: string | null;
    cep?: string | null;
    ddd1?: string | null;
    telefone1?: string | null;
    email?: string | null;
    situacao_cadastral?: string | null;
    cidade?: { nome?: string | null } | null;
    estado?: { sigla?: string | null } | null;
    atividade_principal?: { descricao?: string | null } | null;
  } | null;
}

/** CNPJ.ws (publica.cnpj.ws) → colunas do cadastro. Puro (testável). */
export function mapearRespostaCnpjWs(r: RespostaCnpjWs, cnpj: string): DadosDoCnpj {
  const e = r.estabelecimento ?? {};
  return mapearRespostaBrasilApi(
    {
      razao_social: r.razao_social,
      nome_fantasia: e.nome_fantasia,
      email: e.email,
      ddd_telefone_1: `${e.ddd1 ?? ""}${e.telefone1 ?? ""}`,
      descricao_tipo_de_logradouro: e.tipo_logradouro,
      logradouro: e.logradouro,
      numero: e.numero,
      complemento: e.complemento?.replace(/\s+/g, " "),
      bairro: e.bairro,
      municipio: e.cidade?.nome,
      uf: e.estado?.sigla,
      cep: e.cep,
      cnae_fiscal_descricao: e.atividade_principal?.descricao,
      descricao_situacao_cadastral: e.situacao_cadastral,
    },
    cnpj,
  );
}

const cnpjWs: Fonte = async (cnpj, fetchImpl) => {
  const r = await buscarJson(`https://publica.cnpj.ws/cnpj/${cnpj}`, fetchImpl);
  const falha = classificar(r);
  if (falha) return falha;
  const corpo = r!.corpo as RespostaCnpjWs;
  if (!corpo?.razao_social) return { ok: false, motivo: "nao_encontrado" };
  return { ok: true, dados: mapearRespostaCnpjWs(corpo, cnpj) };
};

interface RespostaReceitaWs {
  status?: string;
  nome?: string | null;
  fantasia?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  municipio?: string | null;
  uf?: string | null;
  cep?: string | null;
  telefone?: string | null;
  email?: string | null;
  situacao?: string | null;
  atividade_principal?: { text?: string | null }[] | null;
}

/** ReceitaWS → colunas do cadastro. Puro (testável). */
export function mapearRespostaReceitaWs(r: RespostaReceitaWs, cnpj: string): DadosDoCnpj {
  // "(61) 3493-9002 / (61) 3493-1234": só o primeiro número interessa.
  const primeiroFone = (r.telefone ?? "").split("/")[0] ?? "";
  return mapearRespostaBrasilApi(
    {
      razao_social: r.nome,
      nome_fantasia: r.fantasia,
      email: r.email,
      ddd_telefone_1: primeiroFone,
      logradouro: r.logradouro,
      numero: r.numero,
      complemento: r.complemento,
      bairro: r.bairro,
      municipio: r.municipio,
      uf: r.uf,
      cep: r.cep,
      cnae_fiscal_descricao: r.atividade_principal?.[0]?.text,
      descricao_situacao_cadastral: r.situacao,
    },
    cnpj,
  );
}

const receitaWs: Fonte = async (cnpj, fetchImpl) => {
  const r = await buscarJson(`https://receitaws.com.br/v1/cnpj/${cnpj}`, fetchImpl);
  const falha = classificar(r);
  if (falha) return falha;
  const corpo = r!.corpo as RespostaReceitaWs;
  // A ReceitaWS responde 200 com `status: "ERROR"` para CNPJ que não existe.
  if (corpo?.status === "ERROR" || !corpo?.nome) return { ok: false, motivo: "nao_encontrado" };
  return { ok: true, dados: mapearRespostaReceitaWs(corpo, cnpj) };
};

/**
 * Três fontes públicas, na ordem: BrasilAPI, CNPJ.ws e ReceitaWS. Cada uma tem
 * base e limite próprios. A BrasilAPI às vezes demora a receber empresa nova e
 * limita consultas seguidas, então "não encontrado" ou "fora do ar" numa fonte
 * passa a vez para a próxima. Só é "não encontrado" se nenhuma achar.
 */
const FONTES: Fonte[] = [brasilApi, cnpjWs, receitaWs];

export async function consultarCnpj(
  cnpj: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResultadoDaConsulta> {
  const digitos = soDigitosCnpj(cnpj);
  let algumaNaoAchou = false;
  for (const fonte of FONTES) {
    const r = await fonte(digitos, fetchImpl);
    if (r.ok) return r;
    if (r.motivo === "nao_encontrado") algumaNaoAchou = true;
  }
  return { ok: false, motivo: algumaNaoAchou ? "nao_encontrado" : "indisponivel" };
}
