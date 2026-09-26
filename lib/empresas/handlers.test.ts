import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Banco em memória com o pedaço da API do supabase-js que os handlers usam.
// As regras que só o Postgres garante (uma principal, mesma organização)
// moram em tests/invariants/empresas-clientes.test.ts; aqui é a lógica do
// handler: quem vira principal, quem assume quando a principal sai, o 409.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[], seq: 0 }));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    h.audits.push(e);
  }),
}));

function fakeDb(tables: Record<string, Row[]>) {
  function builder(name: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row = {};
    let head = false;
    let countMode = false;
    let orderKey: string | null = null;
    let asc = true;
    const rows = () => (tables[name] ??= []);
    const matched = () => rows().filter((r) => filters.every((f) => f(r)));
    const run = () => {
      if (op === "insert") {
        const row: Row = { id: `${name}-${++h.seq}`, created_at: `2026-09-26T00:00:${String(h.seq).padStart(2, "0")}Z`, ...payload };
        if (
          name === "contact_companies" &&
          rows().some((r) => r.contact_id === row.contact_id && r.company_id === row.company_id)
        ) {
          return { data: null, error: { code: "23505", message: "dup" } };
        }
        rows().push(row);
        return { data: row, error: null };
      }
      if (op === "update") {
        const m = matched();
        for (const r of m) Object.assign(r, payload);
        return { data: m[0] ?? null, error: null };
      }
      if (op === "delete") {
        const m = matched();
        tables[name] = rows().filter((r) => !m.includes(r));
        return { data: m[0] ?? null, error: null };
      }
      let m = matched();
      if (orderKey) {
        const k = orderKey;
        m = [...m].sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : 1) * (asc ? 1 : -1));
      }
      if (head || countMode) return { data: head ? null : m, count: m.length, error: null };
      return { data: m, error: null };
    };
    const b: Record<string, unknown> = {
      select: (_c?: string, o?: { head?: boolean; count?: string }) => {
        if (o?.head) head = true;
        if (o?.count) countMode = true;
        return b;
      },
      insert: (p: Row) => ((op = "insert"), (payload = p), b),
      update: (p: Row) => ((op = "update"), (payload = p), b),
      delete: () => ((op = "delete"), b),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), b),
      order: (k: string, o?: { ascending?: boolean }) => ((orderKey = k), (asc = o?.ascending ?? true), b),
      limit: () => b,
      range: () => b,
      or: () => b,
      single: () => Promise.resolve(run()),
      maybeSingle: () => {
        const r = run() as { data: unknown; error: unknown };
        return Promise.resolve({ ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data });
      },
      then: (f: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(f, rej),
    };
    return b;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from: (t: string) => builder(t) } as any;
}

import {
  createCompanyHandler,
  linkContactHandler,
  setPrimaryCompanyHandler,
  unlinkContactHandler,
} from "./handlers";

const ORG = "11111111-1111-4111-8111-111111111111";
const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "22222222-2222-4222-8222-222222222222" },
  requestId: "req-1",
};

let tables: Record<string, Row[]>;
beforeEach(() => {
  h.audits = [];
  h.seq = 0;
  tables = {
    companies: [
      { id: "co-a", organization_id: ORG, name: "A" },
      { id: "co-b", organization_id: ORG, name: "B" },
    ],
    contact_companies: [],
  };
});

const principais = (contactId: string) =>
  (tables.contact_companies ?? []).filter((r) => r.contact_id === contactId && r.is_primary).map((r) => r.company_id);

describe("empresas — handlers", () => {
  it("a primeira empresa do contato já nasce principal; a segunda não", async () => {
    const db = fakeDb(tables);
    expect((await linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false })).is_primary).toBe(true);
    expect((await linkContactHandler(db, ctx, "co-b", { contact_id: "c1", is_primary: false })).is_primary).toBe(false);
    expect(principais("c1")).toEqual(["co-a"]);
    expect(h.audits.map((a) => a.action)).toEqual(["company.contact_linked", "company.contact_linked"]);
  });

  it("ligar como principal tira a marca da anterior", async () => {
    const db = fakeDb(tables);
    await linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false });
    await linkContactHandler(db, ctx, "co-b", { contact_id: "c1", is_primary: true });
    expect(principais("c1")).toEqual(["co-b"]);
  });

  it("tornar principal troca a marca", async () => {
    const db = fakeDb(tables);
    await linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false });
    await linkContactHandler(db, ctx, "co-b", { contact_id: "c1", is_primary: false });
    await setPrimaryCompanyHandler(db, ctx, "co-b", "c1");
    expect(principais("c1")).toEqual(["co-b"]);
  });

  it("tirar a principal passa a marca para a mais antiga que sobrou", async () => {
    const db = fakeDb(tables);
    await linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false });
    await linkContactHandler(db, ctx, "co-b", { contact_id: "c1", is_primary: false });
    await unlinkContactHandler(db, ctx, "co-a", "c1");
    expect(principais("c1")).toEqual(["co-b"]);
  });

  it("ligar de novo o mesmo contato responde 409; empresa de fora responde 404", async () => {
    const db = fakeDb(tables);
    await linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false });
    await expect(linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false })).rejects.toMatchObject({
      status: 409,
    });
    await expect(linkContactHandler(db, ctx, "co-de-fora", { contact_id: "c1", is_primary: false })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("religar como principal um vínculo que já existe responde 409 sem tirar a principal", async () => {
    const db = fakeDb(tables);
    await linkContactHandler(db, ctx, "co-a", { contact_id: "c1", is_primary: false });
    await linkContactHandler(db, ctx, "co-b", { contact_id: "c1", is_primary: false });
    await expect(linkContactHandler(db, ctx, "co-b", { contact_id: "c1", is_primary: true })).rejects.toMatchObject({
      status: 409,
    });
    expect(principais("c1")).toEqual(["co-a"]);
  });

  it("criar grava na organização do contexto, marca a origem e audita", async () => {
    const db = fakeDb(tables);
    const c = await createCompanyHandler(db, ctx, {
      name: "Nova",
      cnpj: "00000000000191",
      source: "cnpj",
    } as never);
    expect(c).toMatchObject({ organization_id: ORG, name: "Nova", cnpj: "00000000000191", source: "cnpj" });
    expect(typeof c.enriched_at).toBe("string");
    expect(h.audits[0]).toMatchObject({ action: "company.created", resourceType: "company", organizationId: ORG });
  });
});
