-- manifest: SempreCRM: adiciona o Claude Opus 5.6 ao catálogo (ai_models + ai_pricing), para aparecer em Provedores de IA e no seletor do agente e ser contabilizado no orçamento; corrige a descrição do Opus 5.5, que dizia ser "o Opus atual".
--
-- Número 9990, longe do teto do original (9792 em 23/12/2026): o fork recebe as
-- migrations dele toda semana, e o número seguinte colidiria na próxima sincronização.
--
-- Id, janela, lançamento (21/12/2026) e preço ($4 / $20) conferidos na documentação
-- oficial em 23/12/2026, NÃO em GET /v1/models:
--   platform.claude.com/docs/en/models/opus-5-6/overview
--
-- Organização da Anthropic em retenção zero recebe 400 neste modelo; por isso o
-- aviso na descrição, e o Opus 5.5 segue no catálogo. NÃO mexe no padrão
-- (claude-sonnet-5) nem nos agentes que já escolheram outro Opus. Idempotente.

insert into public.ai_models
  (provider, model_id, display_name, description, context_window, released_at,
   input_price_per_million_cents, output_price_per_million_cents, supports_tools)
values
  ('anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
   'O Opus atual, para trabalho agêntico complexo, pelo mesmo preço do Opus 5.5. Exige retenção de dados de 30 dias na conta da Anthropic.',
   1000000, '2026-12-21', 400, 2000, true)
on conflict (provider, model_id) do update set
  display_name = excluded.display_name,
  description = excluded.description,
  context_window = excluded.context_window,
  released_at = excluded.released_at,
  input_price_per_million_cents = excluded.input_price_per_million_cents,
  output_price_per_million_cents = excluded.output_price_per_million_cents,
  supports_tools = excluded.supports_tools,
  deprecated_at = null;

update public.ai_models
   set description = 'Geração anterior do Opus, pelo mesmo preço do Opus 5.6; não exige retenção de dados de 30 dias.'
 where provider = 'anthropic' and model_id = 'claude-opus-5-5';

insert into public.ai_pricing
  (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, notes)
values
  ('claude-opus-5-6', 400, 2000, 'catálogo 9990')
on conflict (model) do update set
  prompt_cents_per_million_tokens = excluded.prompt_cents_per_million_tokens,
  completion_cents_per_million_tokens = excluded.completion_cents_per_million_tokens,
  notes = excluded.notes,
  superseded_at = null;
