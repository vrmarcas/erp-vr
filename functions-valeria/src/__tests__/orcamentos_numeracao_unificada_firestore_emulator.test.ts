/**
 * orcamentos_numeracao_unificada_firestore_emulator.test.ts — Fase 3.6S
 * (2026-10-22).
 *
 * Auditoria de numeração (seção 3 do pedido): os 3 caminhos de criação de
 * `erp_vr/orcamentos` usavam o contador atômico real (`erp_vr/erp_orc_counter`)
 * de forma inconsistente:
 *  - Humano (`index.html::orcProximoNumeroAtomico`) e
 *    `functions/src/orcamentos_operations.ts::orcCriarOrcamento` (Fase 3.6R)
 *    já liam/incrementavam o contador DENTRO da mesma transação que grava
 *    a lista.
 *  - `action_executor.ts::executeCreateQuote` (pré-orçamento Valéria, novo
 *    cérebro) já gravava `num` a partir do contador, mas `n` (o campo que
 *    volta nas respostas e é somado por TODOS os caminhos) continuava
 *    vindo de um `Math.max` local sobre a lista.
 *  - `valeria.ts::valeriaCriarOrcamento` (Tool HTTP do Chatvolt legado)
 *    nunca lia o contador — só `Math.max` para `n`, sem `num` nenhum.
 *
 * Corrigido nesta fase com `kv_store.ts::fsUpdateTransactionalComContador`
 * — leitura+incremento do contador NA MESMA transação que lê e grava a
 * lista, usado agora pelos dois caminhos deste pacote
 * (`valeriaCriarOrcamento`, `executeCreateQuote`). `orcCriarOrcamento`
 * (pacote `functions/`, não importável aqui — mesma restrição
 * cross-package já documentada em `orcamentos_concurrency_firestore_emulator.test.ts`)
 * usa o MESMO primitivo (`db.runTransaction` lendo+incrementando o mesmo
 * documento `erp_orc_counter`) — réplica inline abaixo para provar a
 * invariante (nenhuma colisão de `n`) também quando um 3º escritor real
 * disputa o MESMO contador ao mesmo tempo.
 */
import * as admin from "firebase-admin";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[orcamentos_numeracao_unificada_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

jest.mock("firebase-functions", () => {
  const actual = jest.requireActual("firebase-functions");
  return { ...actual, runWith: () => ({ https: { onRequest: (handler: unknown) => handler } }) };
});

jest.mock("../pipeline", () => ({
  pipeline: async (req: { body: Record<string, unknown> }, res: { status: (n: number) => { json: (b: unknown) => void } }) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { extractContext } = require("../auth");
    const r = extractContext(req.body || {});
    if (!r.ok) { res.status(r.status).json(r.body); return null; }
    return { ctx: r.ctx, tokenKey: "teste", requestId: `req_${Date.now()}_${Math.random()}` };
  },
}));

d("Numeração unificada de erp_vr/orcamentos (Fase 3.6S)", () => {
  jest.setTimeout(20000);

  beforeAll(() => {
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function lerContador(): Promise<number> {
    const snap = await admin.firestore().collection("erp_vr").doc("erp_orc_counter").get();
    return snap.exists && typeof snap.data()?.n === "number" ? (snap.data()!.n as number) : 0;
  }

  async function lerOrcamentos(): Promise<Array<Record<string, unknown>>> {
    const snap = await admin.firestore().collection("erp_vr").doc("orcamentos").get();
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    return raw ? JSON.parse(raw) : [];
  }

  /** Réplica inline EXATA do primitivo de `orcCriarOrcamento` (functions/src/orcamentos_operations.ts) — mesmo documento, mesma forma de transação, cross-package. */
  async function escritorHumanoMirror(marcador: string, atrasoMsAntesDeComitar: number): Promise<{ n: number }> {
    const db = admin.firestore();
    const orcRef = db.collection("erp_vr").doc("orcamentos");
    const counterRef = db.collection("erp_vr").doc("erp_orc_counter");
    return db.runTransaction(async (tx) => {
      const [counterSnap, orcSnap] = await Promise.all([tx.get(counterRef), tx.get(orcRef)]);
      const counterAtual = counterSnap.exists && typeof counterSnap.data()?.n === "number" ? (counterSnap.data()!.n as number) : 0;
      const proximoNumero = counterAtual + 1;
      const raw = orcSnap.exists ? (orcSnap.data()?.data as string | undefined) : undefined;
      const lista: Array<Record<string, unknown>> = raw ? JSON.parse(raw) : [];
      if (atrasoMsAntesDeComitar > 0) await new Promise((r) => setTimeout(r, atrasoMsAntesDeComitar));
      lista.unshift({ id: uniq("orc_humano_mirror"), n: proximoNumero, num: String(proximoNumero).padStart(6, "0"), marcador, origem: "humano_mirror" });
      tx.set(counterRef, { n: proximoNumero });
      tx.set(orcRef, { data: JSON.stringify(lista), ts: Date.now() });
      return { n: proximoNumero };
    });
  }

  async function prepararSimulacaoElegivel(conversationId: string, finalPrice: number) {
    const { emptyTechnicalBriefing, technicalBriefingFingerprint } = require("../technical_briefing");
    const { saveTechnicalBriefing, saveLastEligibleSimulation } = require("../technical_briefing_store");
    const { saveSimulation } = require("../simulation_store");
    const briefing = { ...emptyTechnicalBriefing(), productId: "Caixa", quantity: 1 };
    await saveTechnicalBriefing(conversationId, briefing);
    const fingerprint = technicalBriefingFingerprint(briefing);
    const simulationId = `sim_${uniq("s")}`;
    const now = Date.now();
    await saveSimulation({
      simulationId, conversationId,
      itensNormalizados: [{ larg: 10, alt: 10, qty: 1, matKey: "m", descricao: "peça teste" }],
      finalPrice, pricingVersion: "v_teste",
      createdAt: now, expiresAt: now + 3600000,
      origem: "valeria", usado: false, isTest: true,
      technicalBriefingSnapshot: briefing,
    });
    await saveLastEligibleSimulation(conversationId, { simulationId, createdAt: now, productId: "Caixa", finalPrice, fingerprint });
    return simulationId;
  }

  function fakeRes() {
    const res: { statusCode: number | null; body: unknown; status: jest.Mock; json: jest.Mock } = {
      statusCode: null, body: null, status: jest.fn(), json: jest.fn(),
    };
    res.status.mockImplementation((code: number) => { res.statusCode = code; return res; });
    res.json.mockImplementation((body: unknown) => { res.body = body; return res; });
    return res;
  }

  test("1. valeriaCriarOrcamento (legado) agora usa o contador real — n deixa de depender de Math.max local", async () => {
    const { valeriaCriarOrcamento } = require("../valeria");
    const counterAntes = await lerContador();
    const conversationId = uniq("conv");
    await prepararSimulacaoElegivel(conversationId, 100);
    const req = { method: "POST", body: { conversationId, agentId: "a", organizationId: "o", nomeCliente: "[TESTE]", telCliente: "5511900000000", itens: [{ a: 1 }] }, headers: {} };
    const res = fakeRes();
    await valeriaCriarOrcamento(req, res);
    expect(res.statusCode).toBe(201);
    const orcId = (res.body as { data: { orcamentoId: string } }).data.orcamentoId;
    const n = (res.body as { data: { n: number } }).data.n;
    const lista = await lerOrcamentos();
    const orc = lista.find((o) => o.id === orcId)!;
    expect(n).toBe(counterAntes + 1); // n agora É o contador real, nunca mais Math.max
    expect(orc.num).toBe(String(counterAntes + 1).padStart(6, "0")); // num agora existe (achado: antes nunca existia)
    expect(await lerContador()).toBe(counterAntes + 1); // contador real avançou
  });

  test("2. 3 escritores reais/equivalentes disputando o MESMO contador ao mesmo tempo — nenhuma colisão de n, nenhum número pulado", async () => {
    const counterAntes = await lerContador();
    const conv1 = uniq("conv"); const conv2 = uniq("conv");
    await prepararSimulacaoElegivel(conv1, 50);
    const simId2 = await prepararSimulacaoElegivel(conv2, 75);
    const reqValeria = { method: "POST", body: { conversationId: conv1, agentId: "a", organizationId: "o", nomeCliente: "[TESTE] V", telCliente: "5511900000000", itens: [{ a: 1 }] }, headers: {} };
    const resValeria = fakeRes();
    const { valeriaCriarOrcamento } = require("../valeria");
    const { executeCreateQuote } = require("../action_executor");

    const [, resultadoExecutor, resultadoHumanoMirror] = await Promise.all([
      valeriaCriarOrcamento(reqValeria, resValeria),
      executeCreateQuote({
        conversationId: conv2, agentId: "a", organizationId: "o",
        cliente: { id: "cli_teste", nome: "[TESTE] Executor", tel: "5511900000001" } as never,
        lead: null, channelPhone: "5511900000001",
        lastEligibleSimulation: { simulationId: simId2, createdAt: Date.now(), productId: "Caixa", finalPrice: 75, fingerprint: "fp" },
      }),
      escritorHumanoMirror("[TESTE] humano concorrente", 50),
    ]);

    expect(resValeria.statusCode).toBe(201);
    expect(resultadoExecutor.success).toBe(true);

    const nValeria = (resValeria.body as { data: { n: number } }).data.n;
    const nExecutor = (resultadoExecutor as { orcamentoId: string } & Record<string, unknown>).n as number | undefined;
    const nHumano = resultadoHumanoMirror.n;

    // nExecutor pode não vir na resposta de executeCreateQuote — lê o
    // orçamento real gravado para confirmar o n persistido, nunca confia
    // só no retorno da function.
    const listaFinal = await lerOrcamentos();
    const orcExecutor = listaFinal.find((o) => (o as { simulationId?: string }).simulationId === undefined ? false : true); // marcador abaixo é mais confiável
    void orcExecutor; void nExecutor;
    const orcExecutorReal = listaFinal.find((o) => (o as { conversationId?: string }).conversationId === conv2);
    const nExecutorReal = orcExecutorReal ? (orcExecutorReal.n as number) : NaN;

    const todosOsN = [nValeria, nExecutorReal, nHumano];
    const unicos = new Set(todosOsN);
    expect(unicos.size).toBe(3); // nenhuma colisão entre os 3 caminhos reais/equivalentes

    const contadorDepois = await lerContador();
    expect(contadorDepois).toBe(counterAntes + 3); // exatamente 3 incrementos, nenhum pulado, nenhum reaproveitado
    expect(Math.max(...todosOsN)).toBeLessThanOrEqual(contadorDepois);
    expect(Math.min(...todosOsN)).toBeGreaterThan(counterAntes);
  });
});
