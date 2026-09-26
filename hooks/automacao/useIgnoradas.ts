"use client";
/** As regras ignoradas pela frequência (SempreCRM, migration 9002). */
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface RegraIgnorada {
  rule_id: string;
  contact_id: string;
  scope_key: string;
  skipped_count: number;
  last_skipped_at: string | null;
  last_run_at: string;
  automation_rules: { name: string } | null;
  contacts: { name: string | null; display_name: string | null; phone_number: string | null } | null;
}

export function useRegrasIgnoradas() {
  return useQuery({
    queryKey: ["automation-rule-ignoradas"],
    queryFn: async () => apiClient.get<{ data: RegraIgnorada[] }>("/api/v1/automation-rules/ignoradas"),
    staleTime: 15_000,
  });
}
