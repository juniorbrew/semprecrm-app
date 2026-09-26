/**
 * CNPJ — normalização, dígito verificador (mod-11 da Receita) e máscara.
 * SempreCRM, empresas-clientes (migration 9001). Puro: sem I/O.
 */

/** Só os dígitos. Aceita "12.345.678/0001-95", "12345678000195", espaços. */
export function soDigitosCnpj(valor: string): string {
  return valor.replace(/\D/g, "");
}

/** Os 14 dígitos passam no dígito verificador (e não são todos iguais). */
export function cnpjValido(valor: string): boolean {
  const d = soDigitosCnpj(valor);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (base: string, pesos: number[]) => {
    const soma = pesos.reduce((acc, p, i) => acc + Number(base[i]) * p, 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const p2 = [6, ...p1];
  const dv1 = calc(d.slice(0, 12), p1);
  const dv2 = calc(d.slice(0, 12) + dv1, p2);
  return d.endsWith(`${dv1}${dv2}`);
}

/** "12345678000195" → "12.345.678/0001-95". Devolve a entrada se não tiver 14 dígitos. */
export function formatarCnpj(valor: string): string {
  const d = soDigitosCnpj(valor);
  if (d.length !== 14) return valor;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}
