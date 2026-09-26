/**
 * GET /api/v1/automation-rules/ignoradas — as vezes em que uma regra NÃO rodou
 * para um contato porque a frequência dela já tinha sido cumprida (SempreCRM,
 * migration 9002). Uma linha por regra × contato × escopo, com a contagem.
 */
import { randomUUID } from "node:crypto";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "automation_rules" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("automation_rule_guards")
    .select(
      "rule_id, contact_id, scope_key, skipped_count, last_skipped_at, last_run_at, automation_rules(name), contacts(name, display_name, phone_number)",
    )
    .eq("organization_id", authz.org.orgId)
    .gt("skipped_count", 0)
    .order("last_skipped_at", { ascending: false })
    .limit(20);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(data ?? [], { requestId });
}
