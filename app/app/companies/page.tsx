import type { Metadata } from "next";
import { CompaniesListClient } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Empresas" };

/** Empresas-clientes (SempreCRM, migration 9001). */
export default function CompaniesPage() {
  return <CompaniesListClient />;
}
