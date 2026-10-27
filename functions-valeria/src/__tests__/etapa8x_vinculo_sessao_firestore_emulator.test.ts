/**
 * etapa8x_vinculo_sessao_firestore_emulator.test.ts — Etapa 8X (2026-10-27).
 *
 * ACHADO REAL da Etapa 8W (3ª tentativa real com GPT-5-mini): antes desta
 * etapa, `assertPilotAuthorizationValidAndConsumeSlot(batchId, callerUid)`
 * aceitava `callerUid` sem jamais compará-lo a `authorizedByUid`, e nunca
 * vinculava o consumo de slot a uma conversa (`sessionId`) específica —
 * qualquer chamador Master que soubesse o `batchId` podia consumir
 * qualquer slot restante, de qualquer sessão. A Etapa 8W prosseguiu com o
 * piloto real só porque o usuário aceitou explicitamente esse risco (única
 * conta Master real, batchId nunca exposto publicamente) — esta etapa
 * fecha a lacuna de verdade, sem depender mais dessa mitigação de
 * contexto operacional.
 *
 * Duas correções, na mesma transação Firestore que consome o slot:
 *  1. `callerUid` precisa ser EXATAMENTE `authorizedByUid` da bateria.
 *  2. A 1ª chamada válida FIXA `boundSessionId`; chamadas posteriores com
 *     `sessionId` diferente são recusadas ANTES de consumir qualquer slot.
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (só Firestore Emulator).
 */
const EMULATOR_HOST_ETAPA8X = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8X = !!EMULATOR_HOST_ETAPA8X;
const dEtapa8x = RUN_REAL_ETAPA8X ? describe : describe.skip;

if (!RUN_REAL_ETAPA8X) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8x_vinculo_sessao_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8x(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa8x("Etapa 8X — vínculo transacional de sessão na autorização de piloto", () => {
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

  test("1. Primeira mensagem vincula corretamente a sessão (boundSessionId gravado no Firestore na mesma transação que consome o slot)", async () => {
    const batchId = uniqEtapa8x("etapa8x_vincula");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const auth = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_primeira");
    expect(auth.conversationsUsed).toBe(1);
    expect(auth.boundSessionId).toBe("sess_8x_primeira");

    const snap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(snap.data()?.boundSessionId).toBe("sess_8x_primeira");
  });

  test("2. Segunda mensagem na MESMA sessão é aceita e consome o 2º slot normalmente", async () => {
    const batchId = uniqEtapa8x("etapa8x_mesma_sessao");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const sid = "sess_8x_mesma";
    const a1 = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid);
    expect(a1.conversationsUsed).toBe(1);
    const a2 = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid);
    expect(a2.conversationsUsed).toBe(2);
    expect(a2.boundSessionId).toBe(sid);
  });

  test("3. Sessão DIFERENTE é rejeitada (PilotAuthorizationSessionMismatchError) sem consumir slot", async () => {
    const batchId = uniqEtapa8x("etapa8x_sessao_diferente");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_original");
    await expect(
      mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_intrusa")
    ).rejects.toThrow(mod.PilotAuthorizationSessionMismatchError);

    // Nenhum slot extra foi consumido pela tentativa rejeitada.
    const snap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(snap.data()?.conversationsUsed).toBe(1);
    expect(snap.data()?.boundSessionId).toBe("sess_8x_original");
  });

  test("4. UID diferente (mesmo Master de OUTRA bateria, ou qualquer chamador que não seja o authorizedByUid) é rejeitado (PilotAuthorizationCallerMismatchError) sem consumir slot", async () => {
    const batchId = uniqEtapa8x("etapa8x_uid_diferente");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_dono", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    await expect(
      mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_intruso", "sess_8x_uid_diff")
    ).rejects.toThrow(mod.PilotAuthorizationCallerMismatchError);

    const snap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(snap.data()?.conversationsUsed).toBe(0);
    expect(snap.data()?.boundSessionId ?? null).toBeNull();
  });

  test("5. Duas PRIMEIRAS chamadas concorrentes com sessões DIFERENTES — nunca as duas conseguem vincular a bateria; exatamente 1 vence, a outra é rejeitada por sessão (nunca por esgotamento, já que sobraria slot)", async () => {
    const batchId = uniqEtapa8x("etapa8x_corrida_vinculo");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const results = await Promise.allSettled([
      mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_corrida_A"),
      mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_corrida_B"),
    ]);
    const sucesso = results.filter((r) => r.status === "fulfilled");
    const falha = results.filter((r) => r.status === "rejected");
    expect(sucesso.length).toBe(1);
    expect(falha.length).toBe(1);
    if (falha[0].status === "rejected") {
      expect(falha[0].reason).toBeInstanceOf(mod.PilotAuthorizationSessionMismatchError);
    }
    const snap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(snap.data()?.conversationsUsed).toBe(1);
    expect(["sess_8x_corrida_A", "sess_8x_corrida_B"]).toContain(snap.data()?.boundSessionId);
  });

  test("5b. Dez chamadas concorrentes, 10 sessões DIFERENTES — exatamente 1 vence a corrida de vínculo, nunca mais que 1 slot é consumido por sessões divergentes", async () => {
    const batchId = uniqEtapa8x("etapa8x_corrida_10");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 10, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", `sess_8x_dez_${i}`))
    );
    const sucesso = results.filter((r) => r.status === "fulfilled");
    const falha = results.filter((r) => r.status === "rejected");
    expect(sucesso.length).toBe(1);
    expect(falha.length).toBe(9);
    for (const f of falha) {
      if (f.status === "rejected") expect(f.reason).toBeInstanceOf(mod.PilotAuthorizationSessionMismatchError);
    }
  });

  test("6. Terceira mensagem acima do limite (maxConversations) continua bloqueada (PilotAuthorizationExhaustedError), mesmo na MESMA sessão vinculada", async () => {
    const batchId = uniqEtapa8x("etapa8x_limite");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const sid = "sess_8x_limite";
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid);
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid)).rejects.toThrow(mod.PilotAuthorizationExhaustedError);
  });

  test("7a. Bateria revogada é bloqueada ANTES da checagem de sessão (mesmo com sessionId correto e já vinculado)", async () => {
    const batchId = uniqEtapa8x("etapa8x_revogada");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const sid = "sess_8x_revogada";
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid);
    await mod.revokePilotAuthorization(batchId);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid)).rejects.toThrow(mod.PilotAuthorizationRevokedError);
    // Revogação nunca reabre/realinha o vínculo — mesmo um sessionId
    // DIFERENTE continua recusado pelo motivo de revogação (nunca chega a
    // ser avaliado como "sessão nova disponível").
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_outra")).rejects.toThrow(mod.PilotAuthorizationRevokedError);
  });

  test("7b. Bateria expirada é bloqueada ANTES da checagem de sessão", async () => {
    const batchId = uniqEtapa8x("etapa8x_expirada");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 1 });
    await new Promise((r) => setTimeout(r, 30));
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_expirada")).rejects.toThrow(mod.PilotAuthorizationExpiredError);
  });

  test("8. Reserva financeira (reserveBatchBudget/settleBatchReservation) continua funcionando normalmente — camada INDEPENDENTE, nunca afetada pelo vínculo de sessão", async () => {
    const batchId = uniqEtapa8x("etapa8x_financeiro");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const sid = "sess_8x_financeiro";
    await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", sid);
    const reservation = await mod.reserveBatchBudget(batchId, 0.25, 0.1);
    expect(reservation.reservedUsd).toBe(0.1);
    const settled = await mod.settleBatchReservation(reservation, 0.004);
    expect(settled.pendingReservedUsd).toBe(0);
    expect(settled.costUsdAccumulated).toBeCloseTo(0.004, 6);
  });

  test("9. sessionId ausente/em formato inválido é recusado fail-closed (PilotAuthorizationInvalidSessionIdError), antes mesmo de consultar o Firestore", async () => {
    const batchId = uniqEtapa8x("etapa8x_sessao_invalida");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_8x", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    // sessionId ausente (ex.: um chamador JS puro, sem o tipo TS) — cast
    // propositalmente inseguro só para provar o fail-closed em runtime.
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", undefined as unknown as string)).rejects.toThrow(mod.PilotAuthorizationInvalidSessionIdError);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "")).rejects.toThrow(mod.PilotAuthorizationInvalidSessionIdError);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sessão com espaço e acento")).rejects.toThrow(mod.PilotAuthorizationInvalidSessionIdError);

    // Fail-closed confirmado: nenhuma das tentativas inválidas consumiu slot.
    const snap = await admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
    expect(snap.data()?.conversationsUsed).toBe(0);
  });

  test("10. Compatibilidade com registros HISTÓRICOS sem o campo boundSessionId — lido como não vinculado (null), mas isto NUNCA reativa uma bateria já revogada/expirada/exaurida", async () => {
    const batchId = uniqEtapa8x("etapa8x_historico");
    const ref = admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId);
    const now = Date.now();
    // Documento gravado DIRETO no Firestore, no formato ANTERIOR à Etapa 8X
    // (sem boundSessionId) — simula um registro real já existente (ex.:
    // piloto_2026-10-27_001/_002/_003, criados antes desta correção).
    await ref.set({
      batchId, authorizedByUid: "uid_master_8x", maxConversations: 2, conversationsUsed: 0,
      maxCostUsdPerBatch: 0.25, createdAt: now, expiresAt: now + 60000, active: true, revokedAt: null,
    });
    const auth = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_8x", "sess_8x_historico");
    expect(auth.conversationsUsed).toBe(1);
    expect(auth.boundSessionId).toBe("sess_8x_historico");

    // Um documento histórico JÁ REVOGADO continua bloqueado — a ausência de
    // boundSessionId nunca "libera" ou reativa nada.
    const batchIdRevogado = uniqEtapa8x("etapa8x_historico_revogado");
    const refRevogado = admin.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchIdRevogado);
    await refRevogado.set({
      batchId: batchIdRevogado, authorizedByUid: "uid_master_8x", maxConversations: 2, conversationsUsed: 1,
      maxCostUsdPerBatch: 0.25, createdAt: now, expiresAt: now + 60000, active: false, revokedAt: now,
    });
    await expect(
      mod.assertPilotAuthorizationValidAndConsumeSlot(batchIdRevogado, "uid_master_8x", "sess_8x_historico_revogado")
    ).rejects.toThrow(mod.PilotAuthorizationRevokedError);
  });

  test("11. Modo roteirizado NUNCA consulta nem é afetado pelo vínculo de sessão — prova estrutural: a chamada só existe dentro de if (modo === \"llm_real\")", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "cia_local_simulation.ts"), "utf8");
    const idxCall = src.indexOf("await assertPilotAuthorizationValidAndConsumeSlot(");
    expect(idxCall).toBeGreaterThan(-1);
    const guardBefore = src.slice(Math.max(0, idxCall - 400), idxCall);
    expect(guardBefore).toMatch(/if \(modo === "llm_real"\)/);
    // `sessionId` precisa estar resolvido ANTES desta chamada (Etapa 8X
    // moveu a resolução para cima) — prova estrutural de que o call site
    // não inventa/adivinha o valor passado.
    const sessionIdDeclIdx = src.indexOf("const sessionId = /^[a-zA-Z0-9_-]{1,80}$/.test(sessionIdBruto)");
    expect(sessionIdDeclIdx).toBeGreaterThan(-1);
    expect(sessionIdDeclIdx).toBeLessThan(idxCall);
  });
});
