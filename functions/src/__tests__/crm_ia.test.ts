/** IA do CRM no servidor — regras puras + fluxo completo no Firestore Emulator (fetch da OpenAI simulado; nenhuma chamada real). */
import * as admin from "firebase-admin";
import { buildCrmIaPrompt, CRM_IA_DEFAULTS, diaSaoPaulo, estimateCrmIaCostUsd, gerarMensagemCrm, parseCrmIaConfig } from "../crm_ia";

describe("regras puras", () => {
  test("config inválida cai no padrão; modelo fora da allowlist nunca é usado", () => {
    expect(parseCrmIaConfig(null)).toEqual(CRM_IA_DEFAULTS);
    const c = parseCrmIaConfig({ model: "gpt-4o-mini", maxPorUsuarioDia: -1, maxUsdDia: 999, enabled: false });
    expect(c.model).toBe("gpt-6-luna"); expect(c.maxPorUsuarioDia).toBe(30); expect(c.maxUsdDia).toBe(0.5); expect(c.enabled).toBe(false);
  });
  test("custo oficial do Luna com cache; modelo sem preço = infinito (nunca grátis)", () => {
    expect(estimateCrmIaCostUsd("gpt-6-luna", { input: 1000, cached: 400, output: 100 })).toBeCloseTo((600 * 0.1 + 400 * 0.01 + 100 * 0.5) / 1e6, 12);
    expect(estimateCrmIaCostUsd("gpt-4o-mini", { input: 1, cached: 0, output: 1 })).toBe(Infinity);
  });
  test("prompt usa só dados higienizados do contato (sem injeção de marcação/instrução longa)", () => {
    const p = buildCrmIaPrompt({ tipo: "cliente", nome: "Ana <script>", cidade: "Goiânia", produtos: ["Display", "x".repeat(500)] });
    expect(p).toContain("Ana script"); expect(p).not.toContain("<"); expect(p.length).toBeLessThan(400);
    expect(buildCrmIaPrompt({ tipo: "prospect", nome: "Loja X" })).toContain("primeiro contato");
  });
  test("dia em America/Sao_Paulo", () => expect(diaSaoPaulo(Date.UTC(2026, 11, 11, 2, 0))).toBe("2026-12-10"));
});

const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
(EMU ? describe : describe.skip)("fluxo no Firestore Emulator", () => {
  let db: admin.firestore.Firestore;
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); db = admin.firestore(); });
  beforeEach(async () => {
    for (const col of ["erp_vr_crm_ia_uso", "crm_base"]) for (const d of (await db.collection(col).get()).docs) await d.ref.delete();
    await db.doc("erp_vr/crm_ia_config").delete();
    await db.collection("crm_base").doc("c1").set({ nome: "Ana", cidade: "Goiânia", tipo: "cliente", produtos: ["Display"] });
  });
  const okFetch = (calls: Array<Record<string, unknown>>) => (async (_u: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Oi Ana! Novidades em displays." } }], usage: { prompt_tokens: 80, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 0 } } }) };
  }) as unknown as typeof fetch;

  test("gera com gpt-6-luna, reasoning none, e contabiliza custo real", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const r = await gerarMensagemCrm({ db, uid: "u1", contatoId: "c1", apiKey: "k", fetchImpl: okFetch(calls) });
    expect(r).toEqual({ texto: "Oi Ana! Novidades em displays.", modelo: "gpt-6-luna" });
    expect(calls[0].model).toBe("gpt-6-luna"); expect(calls[0].reasoning_effort).toBe("none");
    const uso = (await db.collection("erp_vr_crm_ia_uso").doc(diaSaoPaulo()).get()).data()!;
    expect(uso.total).toBe(1); expect(uso.porUsuario.u1).toBe(1); expect(uso.custoUsd).toBeCloseTo((80 * 0.1 + 20 * 0.5) / 1e6, 9);
  });
  test("sem chave no servidor → failed-precondition, nada chamado", async () => {
    const calls: Array<Record<string, unknown>> = [];
    await expect(gerarMensagemCrm({ db, uid: "u1", contatoId: "c1", apiKey: undefined, fetchImpl: okFetch(calls) })).rejects.toMatchObject({ code: "failed-precondition" });
    expect(calls).toHaveLength(0);
  });
  test("limite por usuário bloqueia antes da rede", async () => {
    await db.doc("erp_vr/crm_ia_config").set({ maxPorUsuarioDia: 1 });
    const calls: Array<Record<string, unknown>> = [];
    await gerarMensagemCrm({ db, uid: "u1", contatoId: "c1", apiKey: "k", fetchImpl: okFetch(calls) });
    await expect(gerarMensagemCrm({ db, uid: "u1", contatoId: "c1", apiKey: "k", fetchImpl: okFetch(calls) })).rejects.toMatchObject({ code: "resource-exhausted" });
    expect(calls).toHaveLength(1);
  });
  test("desativada pela administração / contato inexistente / id com barra", async () => {
    await expect(gerarMensagemCrm({ db, uid: "u1", contatoId: "nao-existe", apiKey: "k", fetchImpl: okFetch([]) })).rejects.toMatchObject({ code: "not-found" });
    await expect(gerarMensagemCrm({ db, uid: "u1", contatoId: "a/b", apiKey: "k", fetchImpl: okFetch([]) })).rejects.toMatchObject({ code: "invalid-argument" });
    await db.doc("erp_vr/crm_ia_config").set({ enabled: false });
    await expect(gerarMensagemCrm({ db, uid: "u1", contatoId: "c1", apiKey: "k", fetchImpl: okFetch([]) })).rejects.toMatchObject({ code: "failed-precondition" });
  });
  test("credencial recusada → mensagem clara, sem expor detalhes", async () => {
    const f = (async () => ({ ok: false, status: 401, json: async () => ({}) })) as unknown as typeof fetch;
    await expect(gerarMensagemCrm({ db, uid: "u1", contatoId: "c1", apiKey: "k", fetchImpl: f })).rejects.toMatchObject({ code: "unavailable" });
  });
});
