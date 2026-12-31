/** As aulas do Academy: o mesmo conteúdo de `curso/licoes`, lido dentro do CRM. */
import type { Modulo } from "@/curso/licao";
import type { AreaDoAcademy } from "./filtro";

/**
 * As áreas, na ordem em que a tela mostra. Os módulos `admin-*` e `atualizacao`
 * ficam fora: são de quem mantém o servidor, não de quem usa o sistema.
 */
export const AREAS_DO_ACADEMY = [
  {
    titulo: "Atender",
    modulos: ["inbox", "respostas-rapidas", "contatos", "tags", "distribuicao-de-atendimento", "chamadas", "radar", "casos"],
  },
  {
    titulo: "Conexões",
    modulos: ["conexoes", "aviso-no-whatsapp", "trunk-sip"],
  },
  {
    titulo: "Inteligência artificial",
    modulos: [
      "credenciais", "agentes", "conhecimento", "uso-e-orcamento", "memoria", "skills", "roteadores",
      "fluxos-de-atendimento", "follow-ups", "propostas-da-ia", "alertas-da-ia", "execucoes", "provedores",
      "servidor-mcp-externo",
    ],
  },
  {
    titulo: "Vender",
    modulos: [
      "funis", "etapas-do-funil", "tarefas", "planos-de-tarefa", "atividades", "produtos", "propostas",
      "propostas-do-crm", "modelos-de-proposta", "comandas", "empresas", "pessoas", "prospeccao", "campanhas",
    ],
  },
  {
    titulo: "Agenda",
    modulos: ["agenda", "tipos-de-agendamento", "aviso-de-agendamento"],
  },
  {
    titulo: "Acompanhar resultados",
    modulos: ["desempenho", "meta-de-vendas", "financeiro", "conversoes", "meta-ads", "meta-ads-conexao"],
  },
  {
    titulo: "Sua empresa",
    modulos: [
      "organizacao", "equipe", "marca", "perfil", "seguranca", "notificacoes", "app-no-celular",
      "plano-e-cobranca", "recursos-opcionais", "lgpd", "importacoes",
    ],
  },
  {
    titulo: "Integrações",
    modulos: ["automacoes", "webhooks", "api-tokens", "extensoes", "dados-externos"],
  },
] as const;

const IDS: ReadonlySet<string> = new Set(AREAS_DO_ACADEMY.flatMap((a) => a.modulos));

/** `null` para id fora da lista: ele vem da URL e entra num caminho de arquivo. */
export async function moduloDoAcademy(id: string): Promise<Modulo | null> {
  if (!IDS.has(id)) return null;
  return (await import(`../../curso/licoes/${id}.json`)).default as Modulo;
}

export async function indiceDoAcademy(): Promise<AreaDoAcademy[]> {
  return Promise.all(
    AREAS_DO_ACADEMY.map(async (area) => ({
      titulo: area.titulo,
      modulos: (await Promise.all(area.modulos.map(moduloDoAcademy))).flatMap((m) =>
        m
          ? [{
              id: m.id,
              titulo: m.titulo,
              tela: m.tela,
              resumo: m.resumo,
              aulas: m.licoes.map(({ id, titulo, papel, busca }) => ({ id, titulo, papel, busca })),
            }]
          : [],
      ),
    })),
  );
}
