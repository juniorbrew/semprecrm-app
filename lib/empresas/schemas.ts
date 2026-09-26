/**
 * Zod das rotas de empresas-clientes (SempreCRM, migration 9001).
 *
 *  - companyCreateSchema     → POST  /api/v1/companies
 *  - companyPatchSchema      → PATCH /api/v1/companies/[id]
 *  - companyListQuerySchema  → GET   /api/v1/companies
 *  - companyContactLinkSchema → POST /api/v1/companies/[id]/contacts
 *  - companyContactPatchSchema → PATCH /api/v1/companies/[id]/contacts/[contactId]
 */
import { z } from "zod";

import { soDigitosCep } from "./cep";
import { cnpjValido, soDigitosCnpj } from "./cnpj";

const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

/** Aceita com ou sem máscara; guarda só os 14 dígitos; vazio = sem CNPJ. */
const cnpjSchema = z
  .string()
  .trim()
  .transform((v) => soDigitosCnpj(v))
  .refine((v) => v === "" || cnpjValido(v), { message: "CNPJ inválido." })
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

/** Aceita com ou sem traço; guarda só os 8 dígitos; vazio = sem CEP. */
const cepSchema = z
  .string()
  .trim()
  .transform((v) => soDigitosCep(v))
  .refine((v) => v === "" || v.length === 8, { message: "CEP inválido." })
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const camposDaEmpresa = {
  name: z.string().trim().min(1, "Informe o nome da empresa.").max(200),
  trade_name: texto(200),
  cnpj: cnpjSchema,
  email: z
    .string()
    .trim()
    .max(254)
    .refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), { message: "E-mail inválido." })
    .transform((v) => (v === "" ? null : v.toLowerCase()))
    .nullable()
    .optional(),
  phone: texto(30),
  website: texto(300),
  address_line: texto(300),
  city: texto(120),
  state: texto(2).transform((v) => (v ? v.toUpperCase() : v)),
  postal_code: cepSchema,
  main_activity: texto(300),
  notes: texto(5000),
};

export const companyCreateSchema = z.object({
  ...camposDaEmpresa,
  /** Veio do preenchimento automático pelo CNPJ. */
  source: z.enum(["manual", "cnpj"]).default("manual"),
});
export type CompanyCreate = z.infer<typeof companyCreateSchema>;

export const companyPatchSchema = z
  .object({ ...camposDaEmpresa, name: camposDaEmpresa.name.optional() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nada para alterar." });
export type CompanyPatch = z.infer<typeof companyPatchSchema>;

export const companyListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type CompanyListQuery = z.infer<typeof companyListQuerySchema>;

export const companyContactLinkSchema = z.object({
  contact_id: z.string().uuid(),
  is_primary: z.boolean().default(false),
});
export type CompanyContactLink = z.infer<typeof companyContactLinkSchema>;

export const companyContactPatchSchema = z.object({
  is_primary: z.literal(true),
});
