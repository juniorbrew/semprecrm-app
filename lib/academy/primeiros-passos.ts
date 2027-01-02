/**
 * O caminho de quem acabou de criar a conta: da chave da IA ao atendimento
 * liberado, sem depender de ninguém. Cada passo é dado como feito pelo que está
 * no banco, nunca por um botão "marcar como feito".
 */
import { lerModoDeConhecimento } from "@/lib/agent-engine/agent/modo-de-conhecimento";
import { materiaisParaATela, type LinhaDoAcervo } from "@/lib/ai/knowledge/leitura-sem-preparo";
import { IDS_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";
import type { SupabaseClient } from "@supabase/supabase-js";

export const PRIMEIROS_PASSOS = [
  {
    id: "ia",
    titulo: "Ligar a sua inteligência artificial",
    motivo: "A conta é sua: a empresa de IA cobra o uso direto de você.",
    como: [
      "Crie uma conta no site da empresa de IA que você escolher e coloque crédito nela.",
      "No mesmo site, crie uma chave e copie o código inteiro.",
      "Aqui no sistema, clique em “Adicionar credencial”, escolha a empresa, cole a chave e clique em “Salvar e validar”.",
      "Quando o selo mudar para “Validada”, está pronto.",
    ],
    href: "/app/ai/credentials",
    abrir: "Abrir Credenciais",
    aula: "credenciais",
  },
  {
    id: "limite",
    titulo: "Definir quanto a IA pode gastar por mês",
    motivo: "Assim a conta não surpreende no fim do mês.",
    como: [
      "Clique em “Editar limite” e escreva o valor em dólar, que é a moeda em que a empresa de IA cobra.",
      "Escolha entre só ser avisado ou parar a IA quando chegar no limite.",
      "Se ela parar, as conversas vão para a fila e alguém da equipe responde.",
    ],
    href: "/app/ai/usage",
    abrir: "Abrir Uso e orçamento",
    aula: "uso-e-orcamento",
  },
  {
    id: "whatsapp",
    titulo: "Conectar o WhatsApp",
    motivo: "É por este número que os clientes vão falar com você.",
    como: [
      "Clique em “Conectar novo WhatsApp”.",
      "No celular, abra o WhatsApp, toque em Aparelhos conectados e depois em Conectar um aparelho.",
      "Aponte a câmera para o código que aparece na tela.",
      "O número começa em modo de teste: a IA ainda não responde a ninguém.",
    ],
    href: "/app/connections",
    abrir: "Abrir Conexões",
    aula: "conexoes",
  },
  {
    id: "agente",
    titulo: "Publicar o seu agente",
    motivo: "Enquanto ele está em rascunho, não atende.",
    como: [
      "Abra o agente e escreva como ele deve atender e quando deve chamar uma pessoa.",
      "Escolha a chave da IA e o número de WhatsApp.",
      "Use a aba “Teste” para conversar com ele sem mandar nada a cliente nenhum.",
      "Quando gostar das respostas, publique.",
    ],
    href: "/app/ai/agents",
    abrir: "Abrir Agentes",
    aula: "agentes",
  },
  // Depois de "agente": só fecha com o material num agente publicado, e publicar pede número no ar.
  {
    id: "conhecimento",
    titulo: "Ensinar o que a sua empresa faz",
    motivo: "O agente consulta este material antes de responder, em vez de improvisar.",
    como: [
      "Clique em “Adicionar material” e escreva as perguntas que os clientes mais fazem, com as respostas certas.",
      "Inclua preços, prazos, horários e o que você não faz.",
      "Depois abra o agente, marque o material em “O que ele consulta antes de responder” e publique de novo.",
      "Se aparecer um aviso pedindo outra chave, cadastre essa chave ou, no agente, escolha “Leitura direta” para usar só a que você já tem.",
    ],
    href: "/app/ai/knowledge/sources",
    abrir: "Abrir Conhecimento",
    aula: "conhecimento",
  },
  {
    id: "liberar",
    titulo: "Testar pelo celular e liberar para os clientes",
    motivo: "Primeiro só você conversa com a IA. Depois, todo mundo.",
    como: [
      "No cartão do número, clique em “Configurar acesso da IA” e autorize o seu próprio telefone.",
      "Mande mensagens como se fosse um cliente e corrija o que não ficou bom.",
      "Quando estiver seguro, abra o mesmo painel e clique em “Liberar atendimento ao público”.",
    ],
    href: "/app/connections",
    abrir: "Abrir Conexões",
    aula: "conexoes",
  },
  {
    id: "equipe",
    titulo: "Chamar a equipe",
    motivo: "Se você trabalha sozinho, pode deixar este de lado.",
    como: [
      "Convide cada pessoa pelo e-mail e escolha o que ela pode fazer.",
      "Atendente cuida das conversas. Gerente também vê resultados. Administrador muda tudo.",
    ],
    href: "/app/team",
    abrir: "Abrir Equipe",
    aula: "equipe",
  },
] as const;

export type PassoId = (typeof PRIMEIROS_PASSOS)[number]["id"];

/** `channel_sessions` também guarda chat do site, redes sociais, voz e SMS (Twilio). */
const PROVIDERS_DE_WHATSAPP = PROVIDERS_DE_TELEFONE.filter((p) => p !== "twilio");

/** `null` = não deu para conferir agora; a tela diz isso em vez de "falta fazer". */
export async function conferirPrimeirosPassos(
  /** Client de SESSÃO: o RLS faz o escopo, e o filtro de organização vai junto. */
  supabase: SupabaseClient,
  orgId: string,
): Promise<Record<PassoId, boolean | null>> {
  const [chaves, orcamento, materiais, numeros, agentes, equipe] = await Promise.all([
    supabase
      .from("ai_provider_credentials")
      .select("id")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      // TypeSafe só classifica e os de serviço só fazem voz: sozinhos, nenhum agente responde.
      .not("provider", "in", `(${["typesafe", ...IDS_DE_SERVICO].join(",")})`)
      .not("validated_at", "is", null)
      .limit(1),
    supabase.from("ai_budgets").select("enforcement_mode").eq("organization_id", orgId).limit(1),
    supabase
      .from("ai_knowledge_sources")
      .select("id, name, source_type, chunks_count, last_index_status, source_metadata, pares:ai_faq_items(id)")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      // Um par basta para saber se o FAQ tem o que ler.
      .eq("pares.organization_id", orgId)
      .limit(1, { referencedTable: "pares" }),
    supabase
      .from("channel_sessions")
      .select("metadata")
      .eq("organization_id", orgId)
      .in("provider", PROVIDERS_DE_WHATSAPP)
      .eq("status", "WORKING")
      .is("archived_at", null),
    supabase
      .from("ai_agents")
      .select("config, versao:ai_agent_versions!ai_agents_published_version_id_fkey(knowledge_source_ids)")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .is("paused_at", null)
      .not("published_version_id", "is", null),
    supabase
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", orgId)
      .is("revoked_at", null)
      .limit(2),
  ]);

  const tem = (r: { data: unknown[] | null; error: unknown }, minimo = 1) =>
    r.error || !r.data ? null : r.data.length >= minimo;
  const modo = orcamento.data?.[0]?.enforcement_mode as string | undefined;
  const noAr = (agentes.data ?? []) as unknown as {
    config: unknown;
    versao: { knowledge_source_ids: string[] | null } | null;
  }[];
  const acervo = materiaisParaATela((materiais.data ?? []) as unknown as LinhaDoAcervo[], orgId);
  // `status` nasce "ready" antes do preparo, e material novo não entra sozinho em agente
  // nenhum: só vale o que um agente no ar lê, em trechos ou inteiro ("Leitura direta").
  const lido = noAr.some((a) => {
    const direto = lerModoDeConhecimento(a.config) === "leitura_direta";
    return acervo.some(
      (m) =>
        a.versao?.knowledge_source_ids?.includes(m.id) &&
        (m.chunks_count > 0 || (direto && m.lido_sem_preparo)),
    );
  });

  return {
    ia: tem(chaves),
    limite: orcamento.error ? null : modo !== undefined && modo !== "off",
    conhecimento: materiais.error || agentes.error ? null : lido,
    whatsapp: tem(numeros),
    agente: tem(agentes),
    liberar:
      numeros.error || !numeros.data
        ? null
        : numeros.data.some((n) => (n.metadata as { ai_gate?: unknown } | null)?.ai_gate !== "allowlist"),
    equipe: tem(equipe, 2),
  };
}
