/**
 * Consulta de CEP para preencher o endereço do cadastro (SempreCRM,
 * empresas-clientes). Gratuita e sem chave.
 *
 * ViaCEP primeiro: ele diz com clareza quando o CEP não existe (`erro: true`).
 * Se ele estiver fora, a BrasilAPI (v2) responde no lugar. Hosts FIXOS e o CEP
 * vai só com os 8 dígitos já conferidos, então não há URL escolhida pelo
 * usuário. Timeout curto: a consulta é interativa (a pessoa está digitando).
 */
const VIACEP = "https://viacep.com.br/ws/";
const BRASILAPI = "https://brasilapi.com.br/api/cep/v2/";
// Duas fontes em sequência: 4s cada cabem nos 15s que a tela espera
// (`useConsultarCep`), sem o cliente desistir e repetir a cadeia.
const TIMEOUT_MS = 4_000;
const HEADERS = { accept: "application/json", "user-agent": "SempreCRM" };

export interface DadosDoCep {
  postal_code: string;
  street: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}

export type ResultadoDoCep =
  | { ok: true; dados: DadosDoCep }
  | { ok: false; motivo: "nao_encontrado" | "indisponivel" };

export function soDigitosCep(valor: string): string {
  return (valor ?? "").replace(/\D/g, "");
}

export function cepValido(valor: string): boolean {
  return /^\d{8}$/.test(soDigitosCep(valor));
}

/** 01310100 → 01310-100 */
export function formatarCep(valor: string): string {
  const d = soDigitosCep(valor);
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : valor;
}

function limpo(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t : null;
}

/**
 * Monta a linha de endereço a partir do CEP: "Logradouro, Bairro". O número
 * fica para a pessoa digitar (o CEP não sabe o número).
 */
export function linhaDoEndereco(d: Pick<DadosDoCep, "street" | "neighborhood">): string {
  return [d.street, d.neighborhood].filter(Boolean).join(", ");
}

type Busca = (cep: string, fetchImpl: typeof fetch) => Promise<ResultadoDoCep>;

const viaCep: Busca = async (cep, fetchImpl) => {
  let res: Response;
  try {
    res = await fetchImpl(`${VIACEP}${cep}/json/`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
  if (res.status === 400 || res.status === 404) return { ok: false, motivo: "nao_encontrado" };
  if (!res.ok) return { ok: false, motivo: "indisponivel" };
  try {
    const b = (await res.json()) as Record<string, unknown>;
    if (b.erro === true || b.erro === "true") return { ok: false, motivo: "nao_encontrado" };
    return {
      ok: true,
      dados: {
        postal_code: cep,
        street: limpo(b.logradouro),
        neighborhood: limpo(b.bairro),
        city: limpo(b.localidade),
        state: limpo(b.uf)?.toUpperCase() ?? null,
      },
    };
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
};

const brasilApi: Busca = async (cep, fetchImpl) => {
  let res: Response;
  try {
    res = await fetchImpl(`${BRASILAPI}${cep}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
  if (res.status === 400 || res.status === 404) return { ok: false, motivo: "nao_encontrado" };
  if (!res.ok) return { ok: false, motivo: "indisponivel" };
  try {
    const b = (await res.json()) as Record<string, unknown>;
    const city = limpo(b.city);
    if (!city) return { ok: false, motivo: "nao_encontrado" };
    return {
      ok: true,
      dados: {
        postal_code: cep,
        street: limpo(b.street),
        neighborhood: limpo(b.neighborhood),
        city,
        state: limpo(b.state)?.toUpperCase() ?? null,
      },
    };
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
};

export async function consultarCep(valor: string, fetchImpl: typeof fetch = fetch): Promise<ResultadoDoCep> {
  const cep = soDigitosCep(valor);
  if (cep.length !== 8) return { ok: false, motivo: "nao_encontrado" };
  const primeira = await viaCep(cep, fetchImpl);
  // "Não existe" do ViaCEP é resposta: não adianta perguntar a outro. Só a
  // indisponibilidade dele passa a vez para a BrasilAPI.
  if (primeira.ok || primeira.motivo === "nao_encontrado") return primeira;
  return brasilApi(cep, fetchImpl);
}
