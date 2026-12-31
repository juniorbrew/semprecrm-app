/** A parte do Academy que roda no navegador: sem o conteúdo das aulas, que fica no servidor. */
import { roleAtLeast, type Role } from "@/lib/auth/types";

export interface ResumoDoModulo {
  id: string;
  titulo: string;
  tela: string;
  resumo: string;
  aulas: { id: string; titulo: string; papel: Role; busca: string[] }[];
}

export interface AreaDoAcademy {
  titulo: string;
  modulos: ResumoDoModulo[];
}

/** Quem só visualiza não tem aula própria: estuda as de atendente, das telas que já vê. */
export function podeEstudar(role: Role | null, papelDaAula: Role): boolean {
  return role !== null && roleAtLeast(role === "viewer" ? "agent" : role, papelDaAula);
}

const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Só o que a pessoa consegue abrir (tela visível e papel suficiente) e que casa com a busca. */
export function filtrarAreas(
  areas: readonly AreaDoAcademy[],
  telasVisiveis: ReadonlySet<string>,
  alcanca: (papel: Role) => boolean,
  busca: string,
): AreaDoAcademy[] {
  const termos = normalizar(busca).split(/\s+/).filter(Boolean);
  return areas.flatMap((area) => {
    const modulos = area.modulos.flatMap((m) => {
      if (!telasVisiveis.has(m.tela)) return [];
      const aulas = m.aulas.filter((a) => {
        if (!alcanca(a.papel)) return false;
        const texto = normalizar([m.titulo, a.titulo, ...a.busca].join(" "));
        return termos.every((termo) => texto.includes(termo));
      });
      return aulas.length ? [{ ...m, aulas }] : [];
    });
    return modulos.length ? [{ ...area, modulos }] : [];
  });
}
