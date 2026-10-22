/**
 * valeria_criar_orcamento_concorrencia_firestore_emulator.test.ts — Fase
 * 3.6R (2026-10-22).
 *
 * `valeriaCriarOrcamento` (`valeria.ts:999`) é a Tool HTTP do pipeline
 * Chatvolt LEGADO — ainda em produção real (nunca o cérebro Meta, que
 * nunca a referencia) — usada pelo WhatsApp real hoje. Auditoria da Fase
 * 3.6Q achou que ela nunca recebeu a correção de concorrência aplicada a
 * TODOS os outros escritores de `erp_vr/orcamentos` na Fase 3.6N
 * (`fsRead`+`fsWrite` separados, nunca transacional). Corrigida nesta
 * fase com `kv_store.ts::fsUpdateTransactional` — MESMO mecanismo, MESMO
 * contrato HTTP externo (payload/resposta idênticos).
 *
 * Este teste mocka só `pipeline()` (auth/CORS/rate-limit — já cobertos
 * por outros testes, fora do escopo de concorrência) e `firebase-functions`
 * (para extrair o handler puro de `RUN_OPTS.https.onRequest`), mas usa
 * Firestore REAL (Emulator) para toda leitura/escrita de negócio — nunca
 * mocka `firebase-admin`.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[valeria_criar_orcamento_concorrencia_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

jest.mock("firebase-functions", () => {
  const actual = jest.requireActual("firebase-functions");
  return {
    ...actual,
    runWith: () => ({ https: { onRequest: (handler: unknown) => handler } }),
  };
});

jest.mock("../pipeline", () => ({
  pipeline: async (req: { body: Record<string, unknown> }, res: { status: (n: number) => { json: (b: unknown) => void } }) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { extractContext } = require("../auth");
    const r = extractContext(req.body || {});
    if (!r.ok) {
      res.status(r.status).json(r.body);
      return null;
    }
    return { ctx: r.ctx, tokenKey: "teste", requestId: `req_${Date.now()}_${Math.random()}` };
  },
}));

d("valeriaCriarOrcamento — correção de concorrência (Fase 3.6R)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function fakeRes() {
    const res: { statusCode: number | null; body: unknown; status: jest.Mock; json: jest.Mock } = {
      statusCode: null, body: null,
      status: jest.fn(), json: jest.fn(),
    };
    res.status.mockImplementation((code: number) => { res.statusCode = code; return res; });
    res.json.mockImplementation((body: unknown) => { res.body = body; return res; });
    return res;
  }

  async function prepararSimulacaoElegivel(conversationId: string) {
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
      finalPrice: 123.45, pricingVersion: "v_teste",
      createdAt: now, expiresAt: now + 3600000,
      origem: "valeria", usado: false, isTest: true,
      technicalBriefingSnapshot: briefing,
    });
    await saveLastEligibleSimulation(conversationId, { simulationId, createdAt: now, productId: "Caixa", finalPrice: 123.45, fingerprint });
    return simulationId;
  }

  async function readOrcamentos(): Promise<Array<Record<string, unknown>>> {
    const snap = await admin.firestore().collection("erp_vr").doc("orcamentos").get();
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    return raw ? JSON.parse(raw) : [];
  }

  test("1. Chamada única cria o orçamento normalmente (contrato HTTP preservado)", async () => {
    const { valeriaCriarOrcamento } = require("../valeria");
    const conversationId = uniq("conv");
    await prepararSimulacaoElegivel(conversationId);
    const req = { method: "POST", body: { conversationId, agentId: "agent_teste", organizationId: "org_teste", nomeCliente: "[TESTE] Cliente", telCliente: "5511900000000", itens: [{ a: 1 }] }, headers: {} };
    const res = fakeRes();
    await valeriaCriarOrcamento(req, res);
    expect(res.statusCode).toBe(201);
    expect((res.body as { success: boolean }).success).toBe(true);
  });

  test("2. Rejeita campo de preço vindo do caller (nunca confia em preço do navegador/LLM) — contrato preservado", async () => {
    const { valeriaCriarOrcamento } = require("../valeria");
    const conversationId = uniq("conv");
    await prepararSimulacaoElegivel(conversationId);
    const req = { method: "POST", body: { conversationId, agentId: "agent_teste", organizationId: "org_teste", nomeCliente: "[TESTE] Cliente", telCliente: "5511900000000", itens: [{ a: 1 }], total: 999999 }, headers: {} };
    const res = fakeRes();
    await valeriaCriarOrcamento(req, res);
    expect(res.statusCode).toBe(400);
    expect((res.body as { error: { code: string } }).error.code).toBe("FORBIDDEN_FIELD");
  });

  test("6. Concorrência real — valeriaCriarOrcamento corre contra um escritor externo transacional (simula humano/Cloud Function) sem perder nenhum dos dois", async () => {
    const { valeriaCriarOrcamento } = require("../valeria");
    const conversationId = uniq("conv");
    await prepararSimulacaoElegivel(conversationId);
    const req = { method: "POST", body: { conversationId, agentId: "agent_teste", organizationId: "org_teste", nomeCliente: "[TESTE] Cliente Concorrencia", telCliente: "5511900000000", itens: [{ a: 1 }] }, headers: {} };
    const res = fakeRes();

    const outroId = uniq("orc_concorrente_externo");
    async function escritorConcorrente() {
      await admin.firestore().runTransaction(async (tx: FirebaseFirestore.Transaction) => {
        const ref = admin.firestore().collection("erp_vr").doc("orcamentos");
        const snap = await tx.get(ref);
        const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
        const lista: Array<Record<string, unknown>> = raw ? JSON.parse(raw) : [];
        await new Promise((r) => setTimeout(r, 100));
        lista.unshift({ id: outroId, n: 999999, nomeCliente: "[TESTE] Outro escritor", origem: "humano_simulado" });
        tx.set(ref, { data: JSON.stringify(lista), ts: Date.now() });
      });
    }

    await Promise.all([valeriaCriarOrcamento(req, res), escritorConcorrente()]);

    expect(res.statusCode).toBe(201);
    const criadoId = (res.body as { data: { orcamentoId: string } }).data.orcamentoId;
    const lista = await readOrcamentos();
    expect(lista.find((o) => o.id === criadoId)).toBeTruthy(); // o orçamento da Valéria foi criado
    expect(lista.find((o) => o.id === outroId)).toBeTruthy(); // o escritor concorrente NÃO foi apagado
  });

  test("8. Repetição da mesma Idempotency-Key nunca cria dois orçamentos", async () => {
    const { valeriaCriarOrcamento } = require("../valeria");
    const conversationId = uniq("conv");
    await prepararSimulacaoElegivel(conversationId);
    const idemKey = uniq("idem");
    const body = { conversationId, agentId: "agent_teste", organizationId: "org_teste", nomeCliente: "[TESTE] Cliente", telCliente: "5511900000000", itens: [{ a: 1 }] };

    const req1 = { method: "POST", body, headers: { "idempotency-key": idemKey } };
    const res1 = fakeRes();
    await valeriaCriarOrcamento(req1, res1);
    expect(res1.statusCode).toBe(201);
    const orcamentosDepois1 = (await readOrcamentos()).filter((o) => o.conversationId === conversationId);
    expect(orcamentosDepois1.length).toBe(1);

    const req2 = { method: "POST", body, headers: { "idempotency-key": idemKey } };
    const res2 = fakeRes();
    await valeriaCriarOrcamento(req2, res2);
    const orcamentosDepois2 = (await readOrcamentos()).filter((o) => o.conversationId === conversationId);
    expect(orcamentosDepois2.length).toBe(1); // nunca duplicou
  });

  test("17. Nunca cria orçamento com preço que não veio do motor real (sim.finalPrice, nunca do body)", async () => {
    const { valeriaCriarOrcamento } = require("../valeria");
    const conversationId = uniq("conv");
    await prepararSimulacaoElegivel(conversationId); // finalPrice real = 123.45
    const req = { method: "POST", body: { conversationId, agentId: "agent_teste", organizationId: "org_teste", nomeCliente: "[TESTE] Cliente", telCliente: "5511900000000", itens: [{ a: 1 }] }, headers: {} };
    const res = fakeRes();
    await valeriaCriarOrcamento(req, res);
    const criadoId = (res.body as { data: { orcamentoId: string } }).data.orcamentoId;
    const lista = await readOrcamentos();
    const orc = lista.find((o) => o.id === criadoId)!;
    expect(orc.total).toBe(123.45); // sempre o preço do servidor, nunca inventado
  });
});
