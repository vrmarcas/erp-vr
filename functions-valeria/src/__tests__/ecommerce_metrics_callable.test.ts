/**
 * Fase 3.1 — callable `valeriaEcommerceMetrics`: autorização fail-closed (só master, cadastro conferido, conta
 * restrita negada) e validação do período. Sem rede, sem Firestore real.
 */
import { assertMaster, parsePeriodo, normalizeRole } from "../painel_ecommerce/ecommerce_metrics_callable";

const fakeDb = (users: Record<string, Record<string, unknown> | null>) => ({
  collection: () => ({ doc: (id: string) => ({ get: async () => ({ exists: !!users[id], data: () => users[id] ?? undefined }) }) }),
}) as unknown as FirebaseFirestore.Firestore;
const ctx = (uid: string | null, role?: unknown) => (uid ? { auth: { uid, token: { role } } } : {}) as never;

describe("valeriaEcommerceMetrics — autorização", () => {
  const db = fakeDb({
    m1: { funcao: "master", ativo: true },
    m2: { funcao: "master", ativo: 0 },
    c1: { funcao: "comercial", ativo: true },
    adm: { funcao: "admin", ativo: 1 },
    rev: { funcao: "master", ativo: true, restritoAoAtendimentoId: "atd_demo" },
  });
  test("master ativo com cadastro conferido → permitido (admin legado = master)", async () => {
    await expect(assertMaster(ctx("m1", "master"), db)).resolves.toBe("m1");
    await expect(assertMaster(ctx("adm", "admin"), db)).resolves.toBe("adm");
  });
  test("sem login, outro perfil, claim divergente, conta inativa, sem cadastro, conta restrita → negado", async () => {
    await expect(assertMaster(ctx(null), db)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(assertMaster(ctx("c1", "comercial"), db)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(assertMaster(ctx("c1", "master"), db)).rejects.toMatchObject({ code: "permission-denied" }); // claim forjada ≠ cadastro
    await expect(assertMaster(ctx("m2", "master"), db)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(assertMaster(ctx("x9", "master"), db)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(assertMaster(ctx("rev", "master"), db)).rejects.toMatchObject({ code: "permission-denied" });
  });
  test("normalizeRole", () => {
    expect(normalizeRole(" Master ")).toBe("master");
    expect(normalizeRole("root")).toBeNull();
  });
});

describe("valeriaEcommerceMetrics — período", () => {
  test("padrão 30 dias; aceita de/ate; recusa invertido e > 1 ano; ignora formato inválido", () => {
    expect(parsePeriodo({}, Date.parse("2026-12-10T15:00:00Z"))).toEqual({ de: "2026-11-11", ate: "2026-12-10" });
    expect(parsePeriodo({ de: "2026-12-01", ate: "2026-12-05" })).toEqual({ de: "2026-12-01", ate: "2026-12-05" });
    expect(() => parsePeriodo({ de: "2026-12-05", ate: "2026-12-01" })).toThrow();
    expect(() => parsePeriodo({ de: "2024-01-01", ate: "2026-12-01" })).toThrow();
    expect(parsePeriodo({ de: "01/12/2026", ate: "x" }, Date.parse("2026-12-10T15:00:00Z")).ate).toBe("2026-12-10");
  });
});
