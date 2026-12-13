/**
 * Firestore em MEMÓRIA, mínimo, só para homologação com dados sintéticos (nunca toca Firestore real).
 * Suporta: collection/doc/get/set(merge)/create/update (chaves pontuadas + increment), add, where(==,>=,<,in), limit,
 * runTransaction (get/set). Usado com jest.mock("firebase-admin") nos testes de homologação da Yever.
 */
type Data = Record<string, unknown>;
const INC = Symbol("increment");
export const FieldValueFake = { increment: (n: number) => ({ [INC]: n }), delete: () => ({ __delete: true }) };

export class FakeStore {
  docs = new Map<string, Data>();
  private seq = 0;
  reset() { this.docs.clear(); this.seq = 0; }
  nextId() { return `auto_${++this.seq}`; }
  list(col: string): Array<{ id: string; data: Data }> {
    return [...this.docs.entries()].filter(([k]) => k.startsWith(col + "/") && !k.slice(col.length + 1).includes("/")).map(([k, v]) => ({ id: k.slice(col.length + 1), data: v }));
  }
  seed(col: string, id: string, data: Data) { this.docs.set(`${col}/${id}`, JSON.parse(JSON.stringify(data))); }
  get(col: string, id: string): Data | undefined { return this.docs.get(`${col}/${id}`); }
}

const pick = (d: Data, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Data)[k] : undefined), d);
const clone = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

function snap(id: string, data: Data | undefined) {
  return { id, exists: data !== undefined, data: () => (data ? clone(data) : undefined), get: (f: string) => (data ? clone(pick(data, f)) : undefined) };
}

export function makeFakeAdmin(store: FakeStore) {
  const docRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    const ref = {
      id, path: key,
      async get() { return snap(id, store.docs.get(key)); },
      async set(data: Data, opts?: { merge?: boolean }) {
        store.docs.set(key, opts?.merge ? { ...(store.docs.get(key) ?? {}), ...clone(data) } : clone(data));
      },
      async create(data: Data) {
        if (store.docs.has(key)) throw new Error("ALREADY_EXISTS");
        store.docs.set(key, clone(data));
      },
      async update(patch: Data) {
        const cur = store.docs.get(key);
        if (!cur) throw new Error("NOT_FOUND");
        for (const [k, v] of Object.entries(patch)) {
          const parts = k.split("."); let o: Data = cur;
          for (const p of parts.slice(0, -1)) o = (o[p] = (o[p] as Data) ?? {}) as Data;
          const last = parts[parts.length - 1];
          const inc = v && typeof v === "object" ? (v as Record<symbol, number>)[INC] : undefined;
          o[last] = inc !== undefined ? ((o[last] as number) || 0) + inc : v;
        }
      },
    };
    return ref;
  };
  const query = (col: string, filters: Array<[string, string, unknown]>, lim: number) => ({
    where: (f: string, op: string, v: unknown) => query(col, [...filters, [f, op, v]], lim),
    limit: (n: number) => query(col, filters, n),
    async get() {
      const rows = store.list(col).filter((r) => filters.every(([f, op, v]) => {
        const x = pick(r.data, f);
        if (op === "==") return x === v;
        if (op === ">=") return typeof x === "string" && x >= (v as string);
        if (op === "<") return typeof x === "string" && x < (v as string);
        if (op === "in") return (v as unknown[]).includes(x);
        throw new Error(`op não suportado: ${op}`);
      })).slice(0, lim);
      const docs = rows.map((r) => snap(r.id, r.data));
      return { empty: docs.length === 0, size: docs.length, docs };
    },
  });
  const collection = (col: string) => ({
    doc: (id?: string) => docRef(col, id ?? store.nextId()),
    async add(data: Data) { const id = store.nextId(); store.docs.set(`${col}/${id}`, clone(data)); return { id }; },
    ...query(col, [], 500),
  });
  const firestore = () => ({
    collection,
    runTransaction: async <T>(fn: (tx: { get: (r: ReturnType<typeof docRef>) => Promise<ReturnType<typeof snap>>; set: (r: ReturnType<typeof docRef>, d: Data, o?: { merge?: boolean }) => void }) => Promise<T>) => {
      const writes: Array<() => Promise<void>> = [];
      const out = await fn({ get: (r) => r.get(), set: (r, d, o) => { writes.push(() => r.set(d, o)); } });
      for (const w of writes) await w();
      return out;
    },
  });
  return { firestore };
}
