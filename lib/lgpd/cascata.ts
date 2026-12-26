/**
 * A CASCATA DE ANONIMIZAÇÃO — os passos 2 a 4, num lugar só (issues #310 e #701).
 *
 * ─── Por que este arquivo existe ────────────────────────────────────────────
 *
 * A rota `POST /api/v1/lgpd/anonymize` sabia retomar uma cascata interrompida,
 * e isso não bastava: no estado exato que a retomada conserta — `is_anonymized`
 * verdadeiro, leads e atividades ainda não redigidas — **a tela não tem botão**.
 * `app/app/contacts/[id]/_client.tsx` troca o botão por um parágrafo quando o
 * contato já está anonimizado, e `setAnonOpen(true)` é o ÚNICO caminho para o
 * diálogo em todo o repositório. A correção existia e era inalcançável.
 *
 * O remédio não pode ser "põe um botão": a LGPD dá PRAZO (redact em D+15), e um
 * direito do titular não deveria depender de alguém lembrar de clicar. Então
 * quem conserta é o cron diário de retenção — `varrerRedacoesIncompletas` — e a
 * tela só relata. O botão continua servindo à PRIMEIRA execução, que é o que
 * ele sempre foi.
 *
 * ─── Por que a regra mora AQUI, e não dentro da rota ────────────────────────
 *
 * Duas bocas escrevem a mesma redação (a rota e o cron). Com a regra duplicada,
 * a próxima correção do corte do título entraria numa e não na outra, e o
 * sintoma seria títulos redigidos de dois jeitos diferentes no mesmo banco —
 * o anti-pattern nº 2 do CLAUDE.md, duplicação sem source of truth declarado.
 *
 * ─── Idempotência não é firula aqui ─────────────────────────────────────────
 *
 * O passo 2 monta o título como `title.slice(0, 20) + " (anonimizado)"`. Rodar
 * de novo sobre um título JÁ redigido produz "Orçamento telhado (an (anonimizado)"
 * e, na rodada seguinte, come o resto — a retomada que existe para CURAR
 * estragaria. Com um cron diário isso deixou de ser hipótese: sem a guarda do
 * sufixo, todo título de contato anonimizado seria comido um pedaço por dia.
 *
 * Pelo mesmo motivo todo UPDATE daqui leva o filtro do que ainda FALTA redigir
 * (`RESIDUO`). Sem ele, a varredura diária seria escrita perpétua sobre dado que
 * já está certo, com a auditoria registrando "efeito" todo santo dia.
 *
 * ─── Por que o filtro vai ao BANCO, e não à memória ─────────────────────────
 *
 * O PostgREST corta toda resposta em 1000 linhas sem erro nenhum, e o gateway
 * recusa (414) mais de 207 ids numa URL. A versão anterior baixava o histórico
 * para decidir em memória e escrevia por lista de ids: em quem passava desses
 * números, o texto escrito depois da anonimização ficava legível para sempre.
 */
import { IDS_POR_LOTE } from "@/lib/supabase/em-lotes";
import { lerPaginado } from "@/lib/supabase/pagina";

/** O sufixo que marca uma lead já redigida. É ele que torna a retomada segura. */
export const SUFIXO_ANONIMIZADO = " (anonimizado)";

/** Quanto do título original sobrevive. O resto é PII em potencial. */
export const TITULO_PRESERVADO = 20;

/** O payload que substitui o conteúdo de uma atividade. */
export const PAYLOAD_REDIGIDO: Record<string, unknown> = { redacted: true };

/**
 * Os status em que a régua de recuperação ainda CORRE — e portanto ainda pode
 * mandar mensagem ou abrir aviso.
 *
 * São os mesmos que o cancelamento por compromisso desfeito usa em SQL
 * (`fn_appointment_change`) e que o índice de claim filtra. Divergir daqui é
 * deixar régua viva para trás: `completed`, `cancelled` e `dead` são terminais,
 * e é a ausência deles nesta lista que torna o passo idempotente.
 */
export const STATUS_DA_REGUA_VIVA = [
  "active",
  "waiting_reply",
  // Dorme, mas corre: tem hora marcada para voltar a falar. Deixá-lo de fora
  // faria o expurgo passar ao largo de uma régua que acorda meses depois.
  "dormente",
  "paused_handoff",
  "paused_manual",
] as const;

/**
 * O motivo gravado em `cancel_reason` — curto, sem PII, e greppável na
 * auditoria, no mesmo vocabulário de `nono_digito_merge`.
 */
export const MOTIVO_CANCELAMENTO_POR_LGPD = "Contato anonimizado (LGPD)";

export function jaRedigida(titulo: string | null): boolean {
  return (titulo ?? "").endsWith(SUFIXO_ANONIMIZADO);
}

export function tituloRedigido(titulo: string | null): string {
  return `${(titulo ?? "").slice(0, TITULO_PRESERVADO)}${SUFIXO_ANONIMIZADO}`;
}

/**
 * A superfície do PostgREST que esta cascata usa — nada além disso.
 *
 * Declarada em vez de importada do client gerado pelo mesmo motivo de `PodaDb`
 * em `app/api/v1/cron/data-retention/route.ts`: o teste injeta uma
 * implementação, e amarrar a assinatura aos genéricos do `SupabaseClient`
 * obrigaria o dublê a reimplementar o construtor de query inteiro para provar
 * três UPDATEs.
 */
export interface Filtravel<T> extends PromiseLike<T> {
  eq(coluna: string, valor: string | boolean): Filtravel<T>;
  neq(coluna: string, valor: string): Filtravel<T>;
  in(coluna: string, valores: string[]): Filtravel<T>;
  is(coluna: string, valor: null): Filtravel<T>;
  not(coluna: string, operador: "is" | "cs", valor: string | null): Filtravel<T>;
  or(expressao: string): Filtravel<T>;
  order(coluna: string): Filtravel<T>;
  range(inicio: number, fim: number): Filtravel<T>;
}

interface Resposta {
  error: { message: string } | null;
  count: number | null;
}

export interface ClienteDaCascata {
  from(tabela: string): {
    select<L>(colunas: string, opcoes?: { count?: "exact" }): Filtravel<Resposta & { data: L[] | null }>;
    update(patch: Record<string, unknown>, opcoes?: { count?: "exact" }): Filtravel<Resposta>;
  };
}

/** O texto-sentinela que marca uma nota de memória do agente JÁ redigida. */
export const NOTA_REDIGIDA = "(anonimizado)";

/**
 * O body que a anonimização do BANCO grava em toda mensagem redigida
 * (`fn_redigir_conversas_ao_anonimizar` e `fn_lgpd_cascade_redact_contact`).
 * Só ela o escreve — por isso ele é o marcador de "esta mensagem já passou pela
 * anonimização", e poupa quem voltou a escrever depois (mensagem nova tem body
 * de verdade).
 */
export const MENSAGEM_REDIGIDA = "[mensagem anonimizada]";

/**
 * Redação do `tool_calls` de uma run (issue #1957). Cada passo vira
 * `{ step?, tool_name?, redacted: true, tool_calls: [{ tool_name }] }`: fica
 * QUAIS ferramentas rodaram e em que passo — a trilha do que o agente fez —, e
 * sai o texto do modelo, os argumentos e os resultados, que é onde mora o nome
 * e o que a pessoa escreveu (forma em `lib/ai/runtime/serialize.ts`).
 *
 * Idempotência: o marcador de "já redigida" é `redacted: true` em TODO passo.
 * Não dá para usar o vácuo: o `tool_calls` de uma run que nunca chamou
 * ferramenta é `[]` de nascença (`not null default '[]'`), e reescrevê-lo seria
 * perpétuo e vazio — `[]` não tem passo pendente e nunca é tocado.
 */
export function redigirToolCalls(toolCalls: unknown): unknown[] {
  const passos = Array.isArray(toolCalls) ? (toolCalls as unknown[]) : [];
  return passos.map((p) => {
    const passo = (p ?? {}) as { step?: unknown; tool_name?: unknown; tool_calls?: unknown };
    const chamadas = Array.isArray(passo.tool_calls) ? (passo.tool_calls as unknown[]) : [];
    return {
      ...(typeof passo.step === "number" ? { step: passo.step } : {}),
      ...(typeof passo.tool_name === "string" ? { tool_name: passo.tool_name } : {}),
      redacted: true,
      tool_calls: chamadas.map((c) => {
        const nome = (c as { tool_name?: unknown } | null)?.tool_name;
        return { tool_name: typeof nome === "string" ? nome : "unknown" };
      }),
    };
  });
}

type Filtro = <T>(q: Filtravel<T>) => Filtravel<T>;

/**
 * O que ainda FALTA redigir em cada tabela, escrito como filtro do banco: é ele que
 * vai no WHERE de cada UPDATE daqui. O título do negócio fica de fora porque os
 * negócios do contato são lidos de qualquer jeito (são eles que levam às atividades
 * sem `contact_id`), e quem reconhece título redigido é `jaRedigida`.
 */
const RESIDUO = {
  // A marca de plano aplicado fica: só guarda ids e configuração, e sem ela o plano de
  // tarefas roda de novo e o checklist do card some.
  crm_lead_activities: (q) =>
    q
      .neq("type", "task_plan_applied")
      .or('payload->>redacted.is.null,metadata.neq."{}",reason.not.is.null'),
  // O papel da pessoa num negócio de outro titular ("esposa do João") é texto livre sobre ela.
  crm_lead_links: (q) => q.eq("target_kind", "contact").neq("metadata", "{}"),
  followup_enrollments: (q) => q.in("status", [...STATUS_DA_REGUA_VIVA]),
  lead_notes: (q) => q.or(`headline.neq."${NOTA_REDIGIDA}",body.neq."${NOTA_REDIGIDA}"`),
  // Quem grava `tool_calls` troca o array inteiro: um passo marcado vale por todos.
  ai_agent_runs: (q) => q.neq("tool_calls", "[]").not("tool_calls", "cs", '[{"redacted":true}]'),
  lead_state: (q) => q.or('next_action.not.is.null,qualification.neq."{}"'),
  contacts: (q) => q.not("social_identity", "is", null),
  // Só a mensagem que o banco já anonimizou: body de verdade é de quem voltou a escrever.
  messages: (q) => q.eq("body", MENSAGEM_REDIGIDA).not("media_derived_text", "is", null),
} satisfies Record<string, Filtro>;

/**
 * O que leva a varredura até um contato: `RESIDUO`, menos a atividade que o BANCO já
 * esvaziou. `fn_lgpd_cascade_redact_contact` marca com `{}`, e não com `redacted`: sem
 * este desconto, quem foi redigido só por ela tomaria a vaga de quem tem texto.
 */
const COM_TEXTO = {
  ...RESIDUO,
  crm_lead_activities: (q) =>
    RESIDUO.crm_lead_activities(q).or('payload.neq."{}",metadata.neq."{}",reason.not.is.null'),
} satisfies Record<string, Filtro>;

/** A mesma marca do banco, no título do negócio (`fn_lgpd_rotulo_anonimizado`). */
const ROTULO_DO_BANCO = /^Cliente Anonimizado #[0-9a-f]{8}$/;

/** Todas as linhas que casam, em páginas: uma consulta só volta cortada em 1000, sem erro. */
function lerTudo<L>(db: ClienteDaCascata, tabela: string, colunas: string, filtro: Filtro) {
  return lerPaginado<L>(
    (inicio, fim, contar) =>
      filtro(db.from(tabela).select<L>(colunas, { count: contar ? "exact" : undefined }))
        .order("id")
        .range(inicio, fim),
    Infinity,
  );
}

export interface ResultadoDaRedacao {
  /** As leads cujo título foi redigido AGORA (não as que já estavam). */
  leadsRedigidas: string[];
  /** Quantas atividades foram redigidas AGORA. */
  atividadesRedigidas: number;
  /** Quantas notas de memória (lead_notes) foram redigidas AGORA (#1957). */
  memoriasRedigidas: number;
  /** Quantas runs de IA tiveram os argumentos de ferramentas redigidos AGORA (#1957). */
  runsRedigidas: number;
  /** Quantas linhas de lead_state tiveram next_action/qualification redigidas AGORA (#1957). */
  estadosRedigidos: number;
  /** Se o social_identity do contato foi removido AGORA (#1957). */
  socialIdentidadeRedigida: boolean;
  /** Quantas mensagens já anonimizadas tiveram a transcrição da mídia apagada AGORA (0497). */
  transcricoesRedigidas: number;
  /**
   * As tabelas que esta execução REALMENTE tocou.
   *
   * Existe porque a auditoria gravava `["contacts","crm_leads",
   * "crm_lead_activities"]` como literal — e numa retomada `contacts` não é
   * tocada, e os passos 2 e 3 são best-effort. A linha `lgpd.anonymize_catchup`
   * afirmava ter redigido as três mesmo quando não redigiu nenhuma. É a mesma
   * classe — sucesso declarado sobre trabalho não feito — que esta cascata já
   * pagou uma vez, quando deixava o arquivo no bucket e auditava que redigira.
   */
  tabelas: string[];
  /** O que falhou. Best-effort não é motivo para a falha sumir do registro. */
  falhas: string[];
}

/** Houve trabalho? É o que separa uma retomada de um "não faltava nada". */
export function houveRedacao(r: ResultadoDaRedacao): boolean {
  return (
    r.leadsRedigidas.length > 0 ||
    r.atividadesRedigidas > 0 ||
    r.memoriasRedigidas > 0 ||
    r.runsRedigidas > 0 ||
    r.estadosRedigidos > 0 ||
    r.socialIdentidadeRedigida ||
    r.transcricoesRedigidas > 0 ||
    // A régua cancelada não tem contagem própria, e é escrita que precisa ir à auditoria.
    r.tabelas.length > 0
  );
}

/**
 * Passos 2 a 4 da cascata, idempotentes, para UM contato já anonimizado (ou
 * sendo anonimizado agora).
 *
 * Best-effort de propósito, e a direção foi escolhida: derrubar a requisição
 * porque uma lead resistiu deixaria o CONTATO não anonimizado — o oposto do
 * defeito, e pior, porque `contacts` é onde mora o PII forte (nome, e-mail,
 * telefone, CPF). O que mudou é que agora existe retomada: o best-effort deixou
 * de ser "uma chance só".
 *
 * `organizationId` é filtrado À MÃO em toda query. Não é redundância com a RLS:
 * o cron chama isto com o client de service role, que a bypassa.
 */
export async function completarRedacaoDoContato(
  db: ClienteDaCascata,
  contato: { id: string; organizationId: string },
): Promise<ResultadoDaRedacao> {
  const leadsRedigidas: string[] = [];
  const falhas: string[] = [];
  const tabelas: string[] = [];
  const daOrg: Filtro = (q) => q.eq("organization_id", contato.organizationId);
  const doContato: Filtro = (q) => daOrg(q).eq("contact_id", contato.id);

  /**
   * Grava só no que ainda falta e devolve quantas linhas mudou. Conta por `count`, e não
   * por `.select()`: antes do PostgREST 14.4 o `.or()` filtra também as linhas devolvidas,
   * e a que acabou de ser redigida sumiria da conta.
   */
  async function redigir(
    tabela: keyof typeof RESIDUO,
    patch: Record<string, unknown>,
    alcance: Filtro = doContato,
    nome: string = tabela,
  ): Promise<number> {
    const { count, error } = await RESIDUO[tabela](
      alcance(db.from(tabela).update(patch, { count: "exact" })),
    );
    if (error) falhas.push(`${nome}: ${error.message}`);
    const mudadas = count ?? 0;
    // `tabelas` é o que a auditoria grava como tocado de verdade: numa retomada, é a
    // diferença entre "não faltava nada" e "a régua foi cortada".
    if (mudadas > 0 && !tabelas.includes(nome)) tabelas.push(nome);
    return mudadas;
  }

  // ── Passo 2 — leads do contato ──
  const { linhas: leads, erro: leadSelErr } = await lerTudo<{ id: string; title: string | null }>(
    db,
    "crm_leads",
    "id, title",
    doContato,
  );
  if (leadSelErr) falhas.push(`crm_leads select: ${leadSelErr}`);

  for (const row of leads) {
    if (jaRedigida(row.title)) continue;
    const { error } = await db
      .from("crm_leads")
      .update({ title: tituloRedigido(row.title) })
      .eq("organization_id", contato.organizationId)
      .eq("id", row.id);
    if (error) falhas.push(`crm_leads ${row.id}: ${error.message}`);
    else leadsRedigidas.push(row.id);
  }
  if (leadsRedigidas.length > 0) tabelas.push("crm_leads");

  // ── Passo 3 — atividades do contato ──
  //
  // `reason` e `metadata` também, como a RPC já faz: `reason` é onde fica o texto que a
  // pessoa digitou, e a atualização da VPS copia `metadata.reason` de volta para um
  // `reason` vazio.
  const semTexto = { payload: PAYLOAD_REDIGIDO, metadata: {}, reason: null };
  let atividadesRedigidas = await redigir("crm_lead_activities", semTexto);
  // E as dos negócios DELE que nasceram sem contato (passagem ao humano, checklist, plano
  // de tarefas). Linha de OUTRA pessoa fica, e negócio em que ele é só contato relacionado
  // não entra: ali o histórico é de quem não pediu nada, e a varredura é diária.
  for (let i = 0; i < leads.length; i += IDS_POR_LOTE) {
    const lote = leads.slice(i, i + IDS_POR_LOTE).map((l) => l.id);
    atividadesRedigidas += await redigir("crm_lead_activities", semTexto, (q) =>
      daOrg(q).is("contact_id", null).in("lead_id", lote),
    );
  }
  await redigir("crm_lead_links", { metadata: {} }, (q) => daOrg(q).eq("target_id", contato.id));

  // ── Passo 4 — a RÉGUA DE RECUPERAÇÃO do contato (issue #701) ──
  //
  // A cascata redigia contatos, leads e atividades — e deixava a régua de
  // recuperação CORRENDO. Medido na issue, com controle positivo:
  // `git grep -l "followup" lib/lgpd/` voltava vazio.
  //
  // A consequência não é cosmética: a régua esgota DEPOIS da redação e o
  // adaptador de `abrirAvisoRecuperacaoEsgotada` abre um aviso novo apontando
  // para o compromisso que a anonimização tinha desligado. O aviso ressuscita o
  // vínculo que a LGPD mandou cortar — e, antes dele, as mensagens da própria
  // régua chegam a quem pediu para ser esquecido.
  //
  // Mora AQUI, e não na RPC `fn_lgpd_cascade_redact_contact`, porque este
  // arquivo é a unidade que as DUAS bocas compartilham (a rota e o cron) — ver o
  // cabeçalho. Cancelar só na RPC deixaria a RETOMADA (`lgpd.anonymize_catchup`,
  // que não passa pela RPC de cascata) sem cancelamento, e é justamente por ela
  // que o contato anonimizado antes desta issue é alcançado.
  await redigir("followup_enrollments", {
    status: "cancelled",
    cancel_reason: MOTIVO_CANCELAMENTO_POR_LGPD,
    completed_at: new Date().toISOString(),
    // Soltar o relógio e o lease é parte do cancelamento: sem isto a linha
    // cancelada continua com cara de reivindicável para o claim do worker.
    next_eval_at: null,
    claimed_until: null,
  });

  // ── Passo 5 — MEMÓRIA DO AGENTE (`lead_notes`) — issue #1957 ──
  //
  // A cascata redigia o que o humano vê (conversas, leads, atividades) e a
  // régua — mas NÃO a memória que a IA grava sobre o contato. Medido na issue:
  // `lead_notes` guarda `headline` + `body` com nome e trechos do que a pessoa
  // escreveu, e `completarRedacaoDoContato` não passava por ele. Quem pediu
  // anonimização pela LGPD espera que o dado saia de todo lugar onde o sistema
  // o guardou — a memória da IA guarda dado pessoal, então é parte do expurgo.
  const memoriasRedigidas = await redigir("lead_notes", {
    headline: NOTA_REDIGIDA,
    body: NOTA_REDIGIDA,
    embedding: null,
  });

  // ── Passo 6 — REGISTRO DE EXECUÇÃO DA IA (`ai_agent_runs.tool_calls`) ──
  //
  // Issue #1957. `tool_calls` (jsonb) guarda os argumentos passados às
  // ferramentas — nome do contato e trechos do que a pessoa escreveu — e
  // nenhuma etapa da cascata passava por ele. Cada run do contato é redigida
  // por `redigirToolCalls`, que guarda o nome das ferramentas e apaga o resto.
  //
  // Um UPDATE por run, porque o conteúdo redigido é por run (os nomes das
  // ferramentas diferem).
  let runsRedigidas = 0;
  const { linhas: runs, erro: runSelErr } = await lerTudo<{ id: string; tool_calls: unknown }>(
    db,
    "ai_agent_runs",
    "id, tool_calls",
    (q) => RESIDUO.ai_agent_runs(doContato(q)),
  );
  if (runSelErr) falhas.push(`ai_agent_runs select: ${runSelErr}`);

  for (const run of runs) {
    const { error } = await db
      .from("ai_agent_runs")
      .update({ tool_calls: redigirToolCalls(run.tool_calls) })
      .eq("organization_id", contato.organizationId)
      .eq("id", run.id);
    if (error) falhas.push(`ai_agent_runs ${run.id}: ${error.message}`);
    else runsRedigidas += 1;
  }
  if (runsRedigidas > 0) tabelas.push("ai_agent_runs");

  // ── Passo 7 — ESTADO DA LEAD (`lead_state.next_action` / `qualification`) ──
  //
  // Issue #1957. `next_action` (texto) e `qualification` (jsonb) são texto
  // livre que pode citar o contato. Vão para a cascata com marcador vazio:
  // `next_action = null` e `qualification = '{}'`.
  const estadosRedigidos = await redigir("lead_state", { next_action: null, qualification: {} });

  // ── Passo 8 — IDENTIDADE SOCIAL (`contacts.social_identity`) — issue #1957 ──
  //
  // A RPC `fn_lgpd_cascade_redact_contact` zera o PII forte do contato (nome,
  // e-mail, telefone, CPF) mas NÃO toca `social_identity` (jsonb com o perfil
  // social). Quem pediu anonimização não quer a identidade social sobrando.
  // Mora aqui, e não na RPC, pelo mesmo motivo da régua (passo 4): este arquivo
  // é a unidade que as duas bocas (rota e cron) compartilham e a retomada não
  // passa pela RPC de cascata.
  const sociaisRedigidas = await redigir(
    "contacts",
    { social_identity: null },
    (q) => daOrg(q).eq("id", contato.id),
    "contacts:social_identity",
  );

  // ── Passo 9 — TRANSCRIÇÃO DA MÍDIA (`messages.media_derived_text`) — 0497 ──
  //
  // Achado na triagem do #1988. O banco redige o body da mensagem na virada de
  // is_anonymized, e até a 0497 deixava a transcrição do áudio (e o OCR da
  // imagem) legível. A migration fecha o gatilho e cura o passado; este passo
  // fecha a janela que nenhum gatilho alcança: o `media-derive-worker` que leu
  // a mídia ANTES da anonimização e grava o texto DEPOIS dela.
  const transcricoesRedigidas = await redigir(
    "messages",
    { media_derived_text: null },
    doContato,
    "messages:media_derived_text",
  );

  return {
    leadsRedigidas,
    atividadesRedigidas,
    memoriasRedigidas,
    runsRedigidas,
    estadosRedigidos,
    socialIdentidadeRedigida: sociaisRedigidas > 0,
    transcricoesRedigidas,
    tabelas,
    falhas,
  };
}

/**
 * Quantos contatos a rodada CONSERTA. Este é o teto que protege o relógio do
 * cron, no espírito do `MAX_LOTES` da poda — e ele não causa starvation porque
 * contato consertado para de ter resíduo: a rodada seguinte alcança os próximos.
 *
 * ⚠ A LEITURA não tem teto, e é o que faz isso valer. Com um teto na lista de
 * contatos, toda rodada examinaria os MESMOS primeiros: uma vez limpos, o cron
 * rodaria para sempre sem nunca alcançar o seguinte — num prazo legal, e com a
 * trilha dizendo que a varredura correu bem todo dia. A versão anterior pedia
 * 5000 e recebia 1000, que é onde o PostgREST corta.
 */
export const MAX_CONTATOS_POR_VARREDURA = 200;

export interface ContatoCompletado {
  contactId: string;
  organizationId: string;
  resultado: ResultadoDaRedacao;
}

export interface ResultadoDaVarredura {
  /** Quantos contatos anonimizados foram EXAMINADOS. */
  examinados: number;
  /** Quantos deles tinham resíduo. */
  comResiduo: number;
  /** Só os que foram completados agora. */
  completados: ContatoCompletado[];
  /** Sobrou trabalho para a rodada seguinte: há mais contatos com resíduo do que o teto. */
  temResto: boolean;
  falhas: string[];
}

/**
 * Quais contatos do bloco ainda têm algo a redigir. Cada tabela é filtrada no
 * BANCO: na rodada saudável todas as respostas voltam vazias, por maior que seja
 * o histórico.
 */
async function idsComResiduo(
  db: ClienteDaCascata,
  organizationId: string,
  bloco: string[],
  falhas: string[],
): Promise<Set<string>> {
  const comResiduo = new Set<string>();
  const ler = async <L>(tabela: string, colunas: string, filtro: Filtro): Promise<L[]> => {
    const { linhas, erro } = await lerTudo<L>(db, tabela, colunas, (q) =>
      filtro(q.eq("organization_id", organizationId)),
    );
    if (erro) falhas.push(`${tabela} varredura: ${erro}`);
    return linhas;
  };

  const leads = await ler<{ id: string; contact_id: string; title: string | null }>(
    "crm_leads",
    "id, contact_id, title",
    (q) => q.in("contact_id", bloco),
  );
  for (const l of leads) {
    if (!jaRedigida(l.title) && !ROTULO_DO_BANCO.test(l.title ?? "")) comResiduo.add(l.contact_id);
  }

  // Juntas: numa instalação com muitas empresas, em série elas passariam dos 120 s do cron.
  const lerFonte = async (tabela: keyof typeof COM_TEXTO) => {
    const coluna =
      tabela === "contacts" ? "id" : tabela === "crm_lead_links" ? "target_id" : "contact_id";
    const linhas = await ler<Record<string, string>>(tabela, coluna, (q) =>
      COM_TEXTO[tabela](q.in(coluna, bloco)),
    );
    for (const linha of linhas) comResiduo.add(linha[coluna]!);
  };
  await Promise.all((Object.keys(COM_TEXTO) as (keyof typeof COM_TEXTO)[]).map(lerFonte));

  // As atividades sem contato, pelo dono do negócio.
  const donoDe = new Map(leads.map((l) => [l.id, l.contact_id]));
  const negocios = [...donoDe.keys()];
  for (let i = 0; i < negocios.length; i += IDS_POR_LOTE) {
    const lote = negocios.slice(i, i + IDS_POR_LOTE);
    const semContato = await ler<{ lead_id: string }>("crm_lead_activities", "lead_id", (q) =>
      COM_TEXTO.crm_lead_activities(q.is("contact_id", null).in("lead_id", lote)),
    );
    for (const a of semContato) comResiduo.add(donoDe.get(a.lead_id)!);
  }
  return comResiduo;
}

/**
 * Varre contatos já anonimizados e completa a cascata de quem ficou pela
 * metade. É este o laço que torna a correção alcançável sem clique.
 *
 * Parte de `contacts.is_anonymized = true` — e não de "leads com resíduo" —
 * porque só o contato diz quem exerceu o direito. Buscar o resíduo direto
 * exigiria um join embutido do PostgREST que nenhum teste local exercita.
 *
 * A DETECÇÃO é em bloco (uma consulta por tabela a cada `IDS_POR_LOTE` contatos),
 * e não uma por contato: no estado normal — nada a consertar, que é o de toda
 * instalação saudável — a rodada inteira custa dezenas de consultas em vez de
 * dez por contato anonimizado, todo dia, para sempre.
 *
 * O bloco é de UMA organização. É o filtro que o client de service role exige, e
 * é por ele que começam os índices de atividades por contato e por negócio.
 */
export async function varrerRedacoesIncompletas(
  db: ClienteDaCascata,
  teto: number = MAX_CONTATOS_POR_VARREDURA,
): Promise<ResultadoDaVarredura> {
  const falhas: string[] = [];
  const { linhas: contatos, erro } = await lerTudo<{ id: string; organization_id: string }>(
    db,
    "contacts",
    "id, organization_id",
    (q) => q.eq("is_anonymized", true),
  );
  if (erro) falhas.push(`contacts: ${erro}`);

  const pendentes: { id: string; organizationId: string }[] = [];
  for (const [organizationId, daOrg] of Map.groupBy(contatos, (c) => c.organization_id)) {
    for (let i = 0; i < daOrg.length; i += IDS_POR_LOTE) {
      const bloco = daOrg.slice(i, i + IDS_POR_LOTE).map((c) => c.id);
      for (const id of await idsComResiduo(db, organizationId, bloco, falhas)) {
        pendentes.push({ id, organizationId });
      }
    }
  }

  const completados: ContatoCompletado[] = [];
  for (const contato of pendentes.slice(0, teto)) {
    const resultado = await completarRedacaoDoContato(db, contato);
    falhas.push(...resultado.falhas);
    if (houveRedacao(resultado)) {
      completados.push({ contactId: contato.id, organizationId: contato.organizationId, resultado });
    }
  }

  return {
    examinados: contatos.length,
    comResiduo: pendentes.length,
    completados,
    temResto: pendentes.length > teto,
    falhas,
  };
}
