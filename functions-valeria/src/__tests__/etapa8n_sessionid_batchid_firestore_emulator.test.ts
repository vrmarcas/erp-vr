/**
 * etapa8n_sessionid_batchid_firestore_emulator.test.ts — Etapa 8N (2026-10-27).
 *
 * Seção 3 do pedido: "revise especialmente o uso de batchId e sessionId
 * para impedir que uma conversa autorizada seja reutilizada em múltiplas
 * sessões ou que chamadas paralelas excedam o orçamento."
 *
 * ATUALIZAÇÃO — ETAPA 8X (2026-10-27): quando este arquivo foi escrito
 * (Etapa 8N), `assertPilotAuthorizationValidAndConsumeSlot(batchId,
 * callerUid)` NUNCA recebia `sessionId` como argumento, e a premissa
 * original deste arquivo era que "sessionId nunca cria slots extras
 * porque o contador é inteiramente keyed por batchId" — ou seja, batchId
 * sozinho já bastava, e sessões diferentes podiam livremente competir
 * pelos mesmos slots. A Etapa 8W (piloto real) expôs isso como um achado
 * real: nada impedia uma sessão DIFERENTE de consumir slots de uma
 * bateria já em uso por outra conversa. A Etapa 8X corrigiu isto
 * adicionando um terceiro parâmetro obrigatório (`sessionId`) que VINCULA
 * a bateria à primeira sessão que a usar com sucesso — ver
 * `etapa8x_vinculo_sessao_firestore_emulator.test.ts` para a prova
 * completa do novo comportamento. Os testes abaixo foram ATUALIZADOS para
 * refletir e continuar válidos sob o novo contrato (nunca deixados a
 * afirmar um comportamento que não é mais real).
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

  test("1. (ETAPA 8X) assertPilotAuthorizationValidAndConsumeSlot agora exige sessionId — assinatura tem (batchId, callerUid, sessionId) (prova estrutural por reflexão de aridade)", () => {
    // Desde a Etapa 8X a função declara 3 parâmetros formais — o vínculo
    // de sessão deixou de ser opcional/inexistente.
    expect(mod.assertPilotAuthorizationValidAndConsumeSlot.length).toBe(3);
  });

  test("2. (ETAPA 8X) 5 sessionId DIFERENTES, MESMO batchId, concorrentes — no máximo 1 sessão consegue se vincular; as outras 4 são recusadas por PilotAuthorizationSessionMismatchError, sem consumir slot extra", async () => {
    const batchId = uniqEtapa8n("etapa8n_sessionid_variado");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_etapa8n", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });

    // 5 "conversas/sessionId" diferentes do mesmo operador tentando usar a
    // MESMA bateria ao mesmo tempo — desde a Etapa 8X, só a primeira a
    // vincular a bateria (1 slot consumido) pode prosseguir; as outras 4
    // são recusadas por sessão diferente, NUNCA por esgotamento (ainda
    // sobraria 1 slot, mas pertence só à sessão já vinculada).
    const sessionIds = Array.from({ length: 5 }, (_, i) => `sess_etapa8n_${i}_${Math.random().toString(36).slice(2, 6)}`);

    const attempts = await Promise.allSettled(
      sessionIds.map((sid) => mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n", sid))
    );
    const sucesso = attempts.filter((a) => a.status === "fulfilled");
    const falha = attempts.filter((a) => a.status === "rejected");
    expect(sucesso.length).toBe(1);
    expect(falha.length).toBe(4);
    for (const f of falha) {
      if (f.status === "rejected") expect(f.reason).toBeInstanceOf(mod.PilotAuthorizationSessionMismatchError);
    }

    const finalSnap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(finalSnap.data()?.conversationsUsed).toBe(1);
    expect(sessionIds).toContain(finalSnap.data()?.boundSessionId);
  });

  test("2b. (ETAPA 8X) a MESMA sessão pode consumir até maxConversations slots normalmente (ex.: 2 mensagens de 1 conversa) — o vínculo nunca limita a 1 chamada", async () => {
    const batchId = uniqEtapa8n("etapa8n_mesma_sessao_2_slots");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_etapa8n", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const sid = "sess_etapa8n_fixa";
    const a1 = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n", sid);
    expect(a1.conversationsUsed).toBe(1);
    const a2 = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n", sid);
    expect(a2.conversationsUsed).toBe(2);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n", sid)).rejects.toBeInstanceOf(mod.PilotAuthorizationExhaustedError);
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

  test("4. Reutilizar o MESMO batchId com um sessionId NOVO/diferente, após a primeira sessão já ter esgotado maxConversations, continua bloqueado (ExhaustedError, verificado antes do vínculo de sessão) — nenhum 'reinício' por sessionId novo reabre slots", async () => {
    const batchId = uniqEtapa8n("etapa8n_reuso_apos_esgotar");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_etapa8n", maxConversations: 1, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n", "sess_etapa8n_original");
    // Sessão genuinamente NOVA/diferente — a MESMA bateria, já esgotada
    // (1/1 slot), continua recusando, ANTES mesmo de chegar à checagem de
    // vínculo de sessão (ordem: ativa/revogada → expirada → esgotada →
    // UID → sessão).
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_etapa8n", "sess_etapa8n_nova")).rejects.toBeInstanceOf(mod.PilotAuthorizationExhaustedError);
  });
});
