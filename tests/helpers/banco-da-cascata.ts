import type { ClienteDaCascata } from "@/lib/lgpd/cascata";

import { condicoesDoOu, type Filtro } from "../pg-como-supabase";

/**
 * Um PostgREST de mentira que FILTRA e APLICA, para os testes da cascata de LGPD.
 *
 * A cascata pergunta ao banco o que falta redigir. Um dublê que ignorasse um filtro
 * daria verde a uma varredura que não acha nada, e um que não aplicasse o UPDATE daria
 * verde a uma que reescreve todo dia: a segunda passada leria o mesmo estado sujo da
 * primeira. Operador que ele não conhece ESTOURA. O `.or()` é lido pela mesma função
 * do adaptador que roda no Postgres real.
 */

/** Coluna NOT NULL que o caso não precisa plantar. */
const PADRAO: Record<string, unknown> = { type: "note" };

/** O valor da coluna ou do caminho JSON (`payload->>redacted`); ausente é null, como no banco. */
function ler(linha: object, coluna: string): unknown {
  return (
    coluna
      .split(/->>?/)
      .reduce<unknown>((v, chave) => (v as Record<string, unknown> | null | undefined)?.[chave], linha) ??
    PADRAO[coluna] ??
    null
  );
}

function casa(linha: object, [operador, coluna, valor]: Filtro): boolean {
  const atual = ler(linha, coluna);
  // Objeto e lista comparam pelo texto: é `'{}'` que vai na URL.
  const igual = (typeof atual === "object" ? JSON.stringify(atual) : atual) === valor;
  switch (operador) {
    case "=":
      return atual !== null && igual;
    case "<>":
      return atual !== null && !igual;
    case "= any":
      return (valor as unknown[]).includes(atual);
    case "is":
      return atual === null;
    case "is not":
      return atual !== null;
    // `@>` de lista: cada item pedido precisa estar contido em algum da coluna.
    case "not cs":
      return !(JSON.parse(String(valor)) as object[]).every((pedido) =>
        (atual as object[]).some((item) => Object.entries(pedido).every(([k, v]) => ler(item, k) === v)),
      );
    default:
      throw new Error(`banco-da-cascata: operador "${operador}" não está implementado`);
  }
}

export function postgrestEmMemoria<L extends object>(
  linhasDe: (tabela: string) => L[],
  /** Só chamado quando o UPDATE alcança alguma linha, e antes de aplicar. */
  aoEscrever: (tabela: string, patch: Record<string, unknown>, alvos: L[], filtros: Filtro[]) => void,
): ClienteDaCascata {
  const consulta = (tabela: string, patch?: Record<string, unknown>) => {
    const filtros: Filtro[] = [];
    const ous: Filtro[][] = [];
    let faixa: [number, number] = [0, Infinity];
    const filtrar = (operador: string) => (coluna: string, valor: unknown) => {
      filtros.push([operador, coluna, valor]);
      return q;
    };
    const q = {
      eq: filtrar("="),
      neq: filtrar("<>"),
      in: filtrar("= any"),
      is: filtrar("is"),
      not: (coluna: string, operador: string, valor: unknown) =>
        filtrar(operador === "is" ? "is not" : `not ${operador}`)(coluna, valor),
      or: (expressao: string) => {
        ous.push(condicoesDoOu(expressao));
        return q;
      },
      order: () => q,
      range: (inicio: number, fim: number) => {
        faixa = [inicio, fim + 1];
        return q;
      },
      maybeSingle: (): Promise<unknown> =>
        q.then((r) => {
          const { data, error } = r as { data: L[]; error: null };
          return { data: data[0] ?? null, error };
        }),
      then: (resolver: (v: unknown) => unknown) => {
        const casadas = linhasDe(tabela).filter(
          (l) => filtros.every((f) => casa(l, f)) && ous.every((ou) => ou.some((f) => casa(l, f))),
        );
        if (patch && casadas.length > 0) {
          aoEscrever(tabela, patch, casadas, filtros);
          for (const l of casadas) Object.assign(l, patch);
        }
        return Promise.resolve({
          data: patch ? null : casadas.slice(...faixa),
          error: null,
          count: casadas.length,
        }).then(resolver);
      },
    };
    return q;
  };
  return {
    from: (tabela: string) => ({
      select: () => consulta(tabela),
      update: (patch: Record<string, unknown>) => consulta(tabela, patch),
    }),
  } as unknown as ClienteDaCascata;
}

/** `id` carrega a tabela (`crm_leads:1`) porque o dublê guarda tudo numa lista só. */
export function bancoDaCascata<L extends { id: string }>(linhas: L[]) {
  const escritas: Array<{ tabela: string; patch: Record<string, unknown>; alvos: string[] }> = [];
  const cliente = postgrestEmMemoria(
    (tabela) => linhas.filter((l) => l.id.startsWith(`${tabela}:`)),
    (tabela, patch, alvos) => escritas.push({ tabela, patch, alvos: alvos.map((l) => l.id) }),
  );
  return { cliente, escritas, linhas };
}
