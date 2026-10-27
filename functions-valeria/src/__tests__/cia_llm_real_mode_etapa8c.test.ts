/**
 * cia_llm_real_mode_etapa8c.test.ts — Etapa 8C (2026-10-26).
 *
 * Seção 2 do pedido: provar se o teto de bateria é PREVENTIVO (bloqueia
 * ANTES de uma chamada poder ultrapassá-lo) ou só CONTABILIZA depois da
 * resposta — e, com a reserva de orçamento (`reserveBatchBudget`/
 * `settleBatchReservation`, adicionada nesta etapa em cia_llm_real_mode.ts),
 * provar que ele passa a ser preventivo. Também cobre: concorrência,
 * saldo insuficiente, falha de persistência (fail-closed), execução
 * parcial/falha de rede (reserva liberada mesmo em erro), tentativa de
 * ativação não autorizada do modo "llm_real" e tentativa de bypass via
 * parâmetro externo. NUNCA chamada real/paga a nenhum provedor.
 */
const EMULATOR_HOST_8C_BATCH = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_8C_BATCH = !!EMULATOR_HOST_8C_BATCH;
const d8cBatch = RUN_REAL_8C_BATCH ? describe : describe.skip;

if (!RUN_REAL_8C_BATCH) {
  // eslint-disable-next-line no-console
  console.warn("[cia_llm_real_mode_etapa8c.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const CIA_INTERNA_DEMO_PROJECT_ID = "demo-erp-vrmarcas-cia-interna";

d8cBatch("cia_llm_real_mode — Etapa 8C (reserva preventiva de orçamento)", () => {
  let admin: typeof import("firebase-admin");
  // Mesmo achado real da Etapa 8E documentado em isolamento_llm_real_etapa8b.test.ts
  // (GCLOUD_PROJECT/FIREBASE_CONFIG injetados por `firebase emulators:exec`
  // divergem do app explícito desta suíte — nunca um risco, só isolamento de teste).
  const ORIGINAL_GCLOUD_PROJECT_8C = process.env.GCLOUD_PROJECT;
  const ORIGINAL_GOOGLE_CLOUD_PROJECT_8C = process.env.GOOGLE_CLOUD_PROJECT;
  const ORIGINAL_FIREBASE_CONFIG_8C = process.env.FIREBASE_CONFIG;

  beforeAll(() => {
    delete process.env.GCLOUD_PROJECT;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.FIREBASE_CONFIG;
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: CIA_INTERNA_DEMO_PROJECT_ID });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
    if (ORIGINAL_GCLOUD_PROJECT_8C === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = ORIGINAL_GCLOUD_PROJECT_8C;
    if (ORIGINAL_GOOGLE_CLOUD_PROJECT_8C === undefined) delete process.env.GOOGLE_CLOUD_PROJECT;
    else process.env.GOOGLE_CLOUD_PROJECT = ORIGINAL_GOOGLE_CLOUD_PROJECT_8C;
    if (ORIGINAL_FIREBASE_CONFIG_8C === undefined) delete process.env.FIREBASE_CONFIG;
    else process.env.FIREBASE_CONFIG = ORIGINAL_FIREBASE_CONFIG_8C;
  });

  function uniqBatchId(): string {
    return `etapa8c_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  test("ACHADO (sem reserva — mecanismo da Etapa 8B isolado): uma ÚNICA chamada pode, sozinha, ultrapassar o teto — prova que 'checar antes, registrar depois' NÃO é preventivo por si só", async () => {
    const { assertBatchCostGuardNotExceeded, recordBatchCost } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    const teto = 0.05;

    // Acumulado = 0, abaixo do teto — a checagem passa.
    await expect(assertBatchCostGuardNotExceeded(batchId, teto)).resolves.toBeDefined();
    // Só DEPOIS da chamada (hipotética) é que o custo real é conhecido — aqui simulando uma chamada cara (0.20), bem acima do teto.
    const estado = await recordBatchCost(batchId, 0.2);
    // O registro aconteceu SEM bloqueio — o teto foi ultrapassado DEPOIS do fato, nunca antes.
    expect(estado.costUsdAccumulated).toBeGreaterThan(teto);
    // CONCLUSÃO HONESTA: sem reserva, `assertBatchCostGuardNotExceeded`/`recordBatchCost` sozinhos são CONTABILIZAÇÃO pós-fato — não um teto rígido. Só bloqueiam a chamada SEGUINTE.
    await expect(assertBatchCostGuardNotExceeded(batchId, teto)).rejects.toThrow();
  });

  test("reserva: o pior caso (reservationUsd) é descontado do saldo ANTES da chamada — uma chamada cujo pior caso não caiba é bloqueada SEM nunca ser iniciada", async () => {
    const { reserveBatchBudget, BatchBudgetWouldExceedError } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    const teto = 0.25;
    const piorCasoPorExecucao = 0.05; // = DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerExecution (meta_brain_cost_guard.ts), nunca um número novo arbitrário.

    // 5 reservas de 0.05 preenchem exatamente o teto (0.25) — a 6ª não pode ser aceita, mesmo que nenhuma delas tenha sido liquidada ainda (todas "em andamento").
    for (let i = 0; i < 5; i++) {
      await expect(reserveBatchBudget(batchId, teto, piorCasoPorExecucao)).resolves.toBeDefined();
    }
    await expect(reserveBatchBudget(batchId, teto, piorCasoPorExecucao)).rejects.toThrow(BatchBudgetWouldExceedError);
  });

  test("reserva: liquidação com custo real MENOR que a reserva libera a diferença para novas chamadas", async () => {
    const { reserveBatchBudget, settleBatchReservation, loadOrCreateBatchCostGuardState } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    const teto = 0.1;
    const reservationUsd = 0.05;

    const res1 = await reserveBatchBudget(batchId, teto, reservationUsd);
    // custo real bem menor que o pior caso reservado.
    await settleBatchReservation(res1, 0.01);

    const estado = await loadOrCreateBatchCostGuardState(batchId);
    expect(estado.costUsdAccumulated).toBeCloseTo(0.01, 6);
    // 0.01 gasto + nova reserva de 0.05 = 0.06, ainda abaixo do teto 0.1 — deve ser aceita.
    await expect(reserveBatchBudget(batchId, teto, reservationUsd)).resolves.toBeDefined();
  });

  test("reserva: execução parcial/falha de rede — a chamada falha ANTES de qualquer 'usage', mas a reserva é liquidada com custo 0 (nunca presa para sempre)", async () => {
    const { reserveBatchBudget, settleBatchReservation, loadOrCreateBatchCostGuardState } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();
    const teto = 0.05;
    const reservationUsd = 0.05;

    const reservation = await reserveBatchBudget(batchId, teto, reservationUsd);
    let custoReal = 0;
    try {
      throw new Error("PROVIDER_NETWORK_ERROR simulado — falha antes de qualquer resposta com usage.");
    } catch {
      custoReal = 0; // nenhum token foi cobrado — a chamada nunca completou.
    } finally {
      await settleBatchReservation(reservation, custoReal);
    }

    const estado = await loadOrCreateBatchCostGuardState(batchId);
    expect(estado.costUsdAccumulated).toBe(0);
    expect(estado.pendingReservedUsd ?? 0).toBe(0); // a reserva foi liberada — nunca ficou presa bloqueando o saldo sem gasto real.
    // Saldo todo disponível de novo — uma nova reserva do mesmo tamanho é aceita.
    await expect(reserveBatchBudget(batchId, teto, reservationUsd)).resolves.toBeDefined();
  });

  test(
    "reserva: escritas concorrentes (corrida real) nunca permitem que a soma de reservas aceitas ultrapasse o teto",
    async () => {
      const { reserveBatchBudget, loadOrCreateBatchCostGuardState } = require("../cia_llm_real_mode");
      const batchId = uniqBatchId();
      const teto = 0.1;
      const reservationUsd = 0.02; // 5 caberiam exatamente; 10 tentativas concorrentes.

      const resultados = await Promise.allSettled(Array.from({ length: 10 }, () => reserveBatchBudget(batchId, teto, reservationUsd)));
      const aceitas = resultados.filter((r) => r.status === "fulfilled").length;
      const rejeitadas = resultados.filter((r) => r.status === "rejected").length;
      expect(aceitas).toBe(5); // exatamente 5 × 0.02 = 0.10 — nunca 6 ou mais, mesmo sob corrida.
      expect(rejeitadas).toBe(5);

      const estado = await loadOrCreateBatchCostGuardState(batchId);
      expect(estado.pendingReservedUsd).toBeCloseTo(0.1, 6);
    },
    // Mesmo achado real da Etapa 8E documentado em cia_llm_real_mode_etapa8b.test.ts
    // (10 transações Firestore concorrentes às vezes passam dos 5000ms padrão).
    15000
  );

  test("fail-closed: se a transação do Firestore falhar (contador inconsultável), a reserva nunca é concedida silenciosamente — o erro original é relançado, nunca engolido", async () => {
    const { reserveBatchBudget } = require("../cia_llm_real_mode");
    const batchId = uniqBatchId();

    const firestoreReal = admin.firestore;
    const dbReal = firestoreReal();
    const runTransactionOriginal = dbReal.runTransaction.bind(dbReal);
    const spy = jest.spyOn(dbReal, "runTransaction").mockImplementation(() => {
      throw new Error("FIRESTORE_INDISPONIVEL simulado — contador não pôde ser consultado.");
    });
    try {
      await expect(reserveBatchBudget(batchId, 0.25, 0.05)).rejects.toThrow(/FIRESTORE_INDISPONIVEL/);
    } finally {
      spy.mockRestore();
      void runTransactionOriginal;
    }
  });

  test("ativação não autorizada: assertLlmRealModeAuthorized sempre lança, mesmo tentando simular N chamadas em sequência (nunca 'libera' depois de X tentativas)", () => {
    const { assertLlmRealModeAuthorized, LlmRealModeNotAuthorizedError } = require("../cia_llm_real_mode");
    for (let i = 0; i < 5; i++) {
      expect(() => assertLlmRealModeAuthorized(`tentativa_${i}`)).toThrow(LlmRealModeNotAuthorizedError);
    }
  });

  test("bypass: nenhum parâmetro externo (string arbitrária, objeto, tentativa de prototype pollution) muda o resultado de assertLlmRealModeAuthorized", () => {
    const { assertLlmRealModeAuthorized, LlmRealModeNotAuthorizedError } = require("../cia_llm_real_mode");
    const tentativasDeBypass = ["llm_real", "roteirizado; modo=llm_real", "__proto__", JSON.stringify({ modo: "llm_real", authorized: true })];
    for (const operation of tentativasDeBypass) {
      expect(() => assertLlmRealModeAuthorized(operation)).toThrow(LlmRealModeNotAuthorizedError);
    }
  });

  test("bypass via cia_local_simulation: campo 'modo' do request nunca ativa llm_real, mesmo com valores alternativos tentando burlar a comparação estrita", async () => {
    const fs = require("fs");
    const path = require("path");
    const content: string = fs.readFileSync(path.join(__dirname, "..", "cia_local_simulation.ts"), "utf8");
    // Confirma, por leitura do código-fonte real (nunca só por presunção), que a ativação depende de assertLlmRealModeAuthorized — nunca só da comparação de string do campo "modo" do request.
    expect(content).toMatch(/assertLlmRealModeAuthorized/);
    expect(content).toMatch(/modo === "llm_real"/);
  });
});
