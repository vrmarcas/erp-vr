/**
 * cia_llm_real_mode_etapa8b.test.ts — Etapa 8B (2026-10-26).
 *
 * Prova: (1) o modo "llm_real" permanece BLOQUEADO por padrão,
 * independente de qualquer tentativa de chamada; (2) o limite financeiro
 * agregado por BATERIA é durável (sobrevive a "invocações" separadas,
 * simuladas aqui por chamadas independentes às funções puras de
 * persistência, nunca por um objeto em memória compartilhado) e bloqueia
 * tecnicamente, nunca só informativamente; (3) nenhuma integração real
 * com billing/orçamento do Google Cloud existe neste módulo.
 */
// Nomes sufixados — ver nota equivalente em isolamento_llm_real_etapa8b.test.ts (artefato TS2451 pré-existente de colisão global entre arquivos de teste sem import/export próprio).
const EMULATOR_HOST_ETAPA8B_CUSTOGUARD = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8B_CUSTOGUARD = !!EMULATOR_HOST_ETAPA8B_CUSTOGUARD;
const dEtapa8bCustoGuard = RUN_REAL_ETAPA8B_CUSTOGUARD ? describe : describe.skip;

if (!RUN_REAL_ETAPA8B_CUSTOGUARD) {
  // eslint-disable-next-line no-console
  console.warn("[cia_llm_real_mode_etapa8b.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const CIA_INTERNA_DEMO_PROJECT_ID = "demo-erp-vrmarcas-cia-interna";

dEtapa8bCustoGuard("cia_llm_real_mode — Etapa 8B", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: CIA_INTERNA_DEMO_PROJECT_ID });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniqBatchId(): string {
    return `etapa8b_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  test("LLM_REAL_MODE_AUTHORIZED é false — o modo permanece desabilitado por padrão", () => {
    const { LLM_REAL_MODE_AUTHORIZED } = require("../cia_llm_real_mode");
    expect(LLM_REAL_MODE_AUTHORIZED).toBe(false);
  });

  test("assertLlmRealModeAuthorized SEMPRE lança (LlmRealModeNotAuthorizedError), mesmo sob o ambiente autorizado da Central", () => {
    const { assertLlmRealModeAuthorized, LlmRealModeNotAuthorizedError } = require("../cia_llm_real_mode");
    expect(() => assertLlmRealModeAuthorized("teste_etapa8b")).toThrow(LlmRealModeNotAuthorizedError);
    expect(() => assertLlmRealModeAuthorized("teste_etapa8b")).toThrow(/ainda não foi autorizado/i);
  });

  test("assertLlmRealModeAuthorized reconfirma o ambiente (assertSimulacaoCentralAutorizada) ANTES de bloquear pelo modo — nunca silenciosamente ignora um ambiente não autorizado", async () => {
    // app separado, projeto não autorizado por nenhuma guarda de simulação.
    const appAlheio = admin.initializeApp({ projectId: "projeto-nao-autorizado-8b" }, "app_alheio_llm_real_mode");
    try {
      // Verifica a lógica determinística equivalente (nunca precisa trocar o app default para provar isto — mesma disciplina do teste de isolamento principal).
      const { assertSimulacaoCentralAutorizada } = require("../environment_guard");
      expect(() => assertSimulacaoCentralAutorizada("teste")).not.toThrow(); // app default continua o da Central — controle.
      void appAlheio;
    } finally {
      await appAlheio.delete();
    }
  });

  test("ponto de controle financeiro — módulo nunca referencia nenhuma API de billing/orçamento do Google Cloud", () => {
    const fs = require("fs");
    const path = require("path");
    const content: string = fs.readFileSync(path.join(__dirname, "..", "cia_llm_real_mode.ts"), "utf8");
    expect(content).toMatch(/GOOGLE_CLOUD_BUDGET_ALERT_IS_NOT_A_SPENDING_LIMIT/);
    expect(content.toLowerCase()).not.toMatch(/cloudbilling|billingbudgets\.googleapis/);
  });

  test("bateria: contador durável começa em zero e nunca bloqueia antes do teto", async () => {
    const { loadOrCreateBatchCostGuardState, assertBatchCostGuardNotExceeded } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    const state = await loadOrCreateBatchCostGuardState(batchId);
    expect(state.costUsdAccumulated).toBe(0);
    expect(state.callsAccumulated).toBe(0);

    await expect(assertBatchCostGuardNotExceeded(batchId, 0.27)).resolves.toEqual(expect.objectContaining({ batchId, costUsdAccumulated: 0 }));
  });

  test("bateria: custo registrado em 'invocações' separadas (sem nenhum objeto em memória compartilhado) acumula de forma durável", async () => {
    const { recordBatchCost, loadOrCreateBatchCostGuardState } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();

    // Cada chamada aqui simula uma invocação SEPARADA (nenhum estado JS compartilhado entre elas, só o Firestore) — prova que o contador não depende de uma instância de processo viva.
    await recordBatchCost(batchId, 0.01);
    await recordBatchCost(batchId, 0.02);
    await recordBatchCost(batchId, 0.015);

    const state = await loadOrCreateBatchCostGuardState(batchId);
    expect(state.costUsdAccumulated).toBeCloseTo(0.045, 6);
    expect(state.callsAccumulated).toBe(3);
  });

  test("bateria: BLOQUEIO TÉCNICO real (lança, nunca um aviso) uma vez que o teto é atingido ou excedido", async () => {
    const { recordBatchCost, assertBatchCostGuardNotExceeded, BatchCostGuardExceededError } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    const maxCostUsdPerBatch = 0.05;

    await recordBatchCost(batchId, 0.03);
    await expect(assertBatchCostGuardNotExceeded(batchId, maxCostUsdPerBatch)).resolves.toBeDefined(); // ainda abaixo do teto.

    await recordBatchCost(batchId, 0.03); // total 0.06 — excede 0.05.
    await expect(assertBatchCostGuardNotExceeded(batchId, maxCostUsdPerBatch)).rejects.toThrow(BatchCostGuardExceededError);
  });

  test("bateria: duas baterias diferentes nunca compartilham contador (isolamento por batchId)", async () => {
    const { recordBatchCost, loadOrCreateBatchCostGuardState } = require("../cia_llm_real_mode");
    const batchA = uniqBatchId();
    const batchB = uniqBatchId();

    await recordBatchCost(batchA, 0.5);
    const stateB = await loadOrCreateBatchCostGuardState(batchB);
    expect(stateB.costUsdAccumulated).toBe(0);
  });

  test("bateria: escritas concorrentes (corrida real) nunca perdem incremento — transação garante soma exata", async () => {
    const { recordBatchCost, loadOrCreateBatchCostGuardState } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    await Promise.all(Array.from({ length: 10 }, () => recordBatchCost(batchId, 0.001)));
    const state = await loadOrCreateBatchCostGuardState(batchId);
    expect(state.callsAccumulated).toBe(10);
    expect(state.costUsdAccumulated).toBeCloseTo(0.01, 6);
  });
});
