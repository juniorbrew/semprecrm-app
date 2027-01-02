/** A parte do Academy que roda no navegador: sem o conteúdo das aulas, que fica no servidor. */
export interface ResumoDoModulo {
  id: string;
  titulo: string;
  tela: string;
  resumo: string;
  aulas: { id: string; titulo: string; busca: string[] }[];
}

export interface AreaDoAcademy {
  titulo: string;
  modulos: ResumoDoModulo[];
}

const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Só as telas que a pessoa vê, e o que casa com a busca. O `papel` da lição não
 * entra: ele diz com qual conta o curso foi fotografado, não quem pode estudar.
 */
export function filtrarAreas(
  areas: readonly AreaDoAcademy[],
  telasVisiveis: ReadonlySet<string>,
  busca: string,
): AreaDoAcademy[] {
  const termos = normalizar(busca).split(/\s+/).filter(Boolean);
  return areas.flatMap((area) => {
    const modulos = area.modulos.flatMap((m) => {
      if (!telasVisiveis.has(m.tela)) return [];
      const aulas = m.aulas.filter((a) => {
        const texto = normalizar([m.titulo, a.titulo, ...a.busca].join(" "));
        return termos.every((termo) => texto.includes(termo));
      });
      return aulas.length ? [{ ...m, aulas }] : [];
    });
    return modulos.length ? [{ ...area, modulos }] : [];
  });
}
