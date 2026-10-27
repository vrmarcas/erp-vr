/**
 * etapa8n_sessionid_batchid_firestore_emulator.test.ts — Etapa 8N (2026-10-27).
 *
 * Seção 3 do pedido: "revise especialmente o uso de batchId e sessionId
 * para impedir que uma conversa autorizada seja reutilizada em múltiplas
 * sessões ou que chamadas paralelas excedam o orçamento."
 *
 * `assertPilotAuthorizationValidAndConsumeSlot(batchId, callerUid)`
 * (cia_llm_real_mode.ts) NUNCA recebe `sessionId` como argumento — a prova
 * de corrida da Etapa 8K (teste 5) já mostra que 10 chamadas concorrentes
 * com o MESMO batchId nunca consomem, juntas, mais que maxConversations.
 * Este arquivo fecha o ângulo específico que a 8K não tinha exercitado
 * explicitamente: múltiplos `sessionId` DIFERENTES (simulando "várias
 * conversas/abas separadas" do operador) tentando consumir o MESMO
 * batchId concorrentemente — prova de que variar sessionId nunca cria
 * slots extras, porque o contador é inteiramente keyed por batchId.
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (só Firestore Emulator).
 */
const EMULATOR_HOST_ETAPA8N = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8N = !!EMULATOR_HOST_ETAPA8N;
const dEtapa8n = RUN_REAL_ETAPA8N ? describe : describe.skip;

if (!RUN_REAL_ETAPA8N) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8n_sessionid_batchid_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8n(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa8n("Etapa 8N — sessionId nunca gera slots extras, budget concorrente nunca excede teto por batchId", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let mod: typeof import("../cia_llm_real_mode");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    mod = require("../cia_llm_real_mode");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  test("1. assertPilotAuthorizationValidAndConsumeSlot nunca aceita sessionId como argumento — assinatura só tem (batchId, callerUid) (prova estrutural por reflexão de aridade)", () => {
    // Reforça por leitura em runtime (não só por inspeção visual de código)
    // que a função só declara 2 parâmetros formais — nenhum terceiro
    // parâmetro "sessionId" existe para ser lido, mesmo que um chamador
    // tentasse passá-lo.
    expect(mod.assertPilotAuthorizationValidAndConsumeSlot.length).toBe(2);
  });

  test("2. 5 sessionId DIFERENTES, MESMO batchId, concorrentes — nunca consomem juntos mais que maxConversations (variar sessionId não cria slots extras)", async () => {
    const batchId = uniqEtapa8n("etapa8n_sessionid_variado");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_etapa8n", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });

    // Simula 5 "conversas/sessionId" diferentes do mesmo operador tentando
    // usar a MESMA bateria ao mesmo tempo — sessionId nunca é passado para
    // a função de autorização (ela não tem esse parâmetro), então isto só
    // prova que o batchId compartilhado é o único fator que importa.
    const sessionIds = Array.from({ length: 5 }, (_, i) => `sess_etapa8n_${i}_${Math.random().toString(36).slice(2, 6)}`);
    void sessionIds; // documentado acima: nunca usado pela função testada — a variável existe só para deixar a intenção do cenário explícita no teste.

    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }, () => mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n"))
    );
    const sucesso = attempts.filter((a) => a.status === "fulfilled");
    const falha = attempts.filter((a) => a.status === "rejected");
    expect(sucesso.length).toBe(2);
    expect(falha.length).toBe(3);
    for (const f of falha) {
      if (f.status === "rejected") expect(f.reason).toBeInstanceOf(mod.PilotAuthorizationExhaustedError);
    }

    const finalSnap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(finalSnap.data()?.conversationsUsed).toBe(2);
  });

  test("3. Reserva financeira concorrente, MESMO batchId, chamadas paralelas simulando sessionId diferentes — nunca ultrapassa o teto agregado (reconfirma 8C/8G sob o ângulo de múltiplas sessões)", async () => {
    const batchId = uniqEtapa8n("etapa8n_orcamento_concorrente");
    const maxCostUsdPerBatch = 0.1;
    const reservationUsd = 0.03; // 3 reservas cabem (0.09), a 4ª excede.

    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () => mod.reserveBatchBudget(batchId, maxCostUsdPerBatch, reservationUsd))
    );
    const sucesso = attempts.filter((a) => a.status === "fulfilled");
    const falha = attempts.filter((a) => a.status === "rejected");
    expect(sucesso.length).toBe(3);
    expect(falha.length).toBe(3);
    for (const f of falha) {
      if (f.status === "rejected") expect(f.reason).toBeInstanceOf(mod.BatchBudgetWouldExceedError);
    }

    // Liquida as 3 reservas bem-sucedidas com custo real igual ao reservado
    // (cenário "feliz") e confirma que o acumulado final nunca ultrapassa o
    // teto, mesmo tendo vindo de 6 tentativas concorrentes "paralelas".
    for (const a of sucesso) {
      if (a.status === "fulfilled") await mod.settleBatchReservation(a.value, reservationUsd);
    }
    const finalSnap = await admin.firestore().collection("valeria_meta_homolog_batch_cost_guard").doc(batchId).get();
    const finalCost = finalSnap.data()?.costUsdAccumulated ?? 0;
    expect(finalCost).toBeLessThanOrEqual(maxCostUsdPerBatch);
    expect(finalCost).toBeCloseTo(3 * reservationUsd, 6);
  });

  test("4. Reutilizar o MESMO batchId em uma SEGUNDA bateria de tentativas (após a primeira já ter esgotado maxConversations) continua bloqueado — nenhum 'reinício' por sessionId novo reabre slots", async () => {
    const batchId = uniqEtapa8n("etapa8n_reuso_apos_esgotar");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_etapa8n", maxConversations: 1, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n");
    // "Nova sessão" simulada (um sessionId diferente não existe como
    // conceito para esta função) — a MESMA bateria, já esgotada, continua
    // recusando.
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n")).rejects.toBeInstanceOf(mod.PilotAuthorizationExhaustedError);
  });
});
