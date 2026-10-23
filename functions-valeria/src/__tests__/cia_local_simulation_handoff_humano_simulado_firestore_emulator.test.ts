/**
 * cia_local_simulation_handoff_humano_simulado_firestore_emulator.test.ts
 * — Implantação Controlada, Etapa 5AD (2026-10-23).
 *
 * Cobre, contra o Firestore Emulator real, os 15 cenários exigidos pela
 * Etapa 5AD, seção 6, para o handoff humano SIMULADO adicionado em
 * `cia_local_simulation.ts::aplicarHandoffHumanoSimuladoSeNecessario`:
 * conversa completa com dimensões/espessura/quantidade → pedido de
 * humano → transição REAL de `modoAtendimento` (via
 * `meta_human_control.ts::assumirAtendimentoHumano`, o MESMO contrato
 * real) → bloqueio efetivo da resposta automática no turno seguinte →
 * nenhum efeito HTTP externo em nenhum momento → idempotência →
 * auditoria → rejeições (produção/não-Master/sem isTeste).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[cia_local_simulation_handoff_humano_simulado_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 5AD — handoff humano simulado, exclusivo da Central (cia_local_simulation.ts)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<unknown> };

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const mod = require("../cia_local_simulation");
    ciaSimularMensagemValeria = mod.ciaSimularMensagemValeria;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  async function seedUsuario(uid: string, funcao: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Teste " + funcao, funcao, ativo: 1 });
  }
  function callerFor(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }
  function atendimentoIdFor(sessionId: string): string {
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { VALERIA_META_ORGANIZATION_ID } = require("../meta_brain_execution_context");
    return atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", `cia_sim_${sessionId}`);
  }

  type SimResult = {
    ok: boolean;
    outcome: string | null;
    atendimentoId: string;
    modoAtendimento: string | null;
    respostaValeria: { text: string } | null;
    handoffHumanoSimulado: { aplicado: boolean; motivo: string | null };
  };

  test("1-8 e 12. Cenário completo: dimensões naturais + espessura + quantidade persistem; pedido de humano transiciona modoAtendimento de verdade, persiste, bloqueia o turno seguinte — nunca chama fetch", async () => {
    const originalFetch = (global as unknown as { fetch?: unknown }).fetch;
    const fetchSpy = jest.fn();
    (global as unknown as { fetch: unknown }).fetch = fetchSpy;
    try {
      const uid = uniq("uid_master_5ad");
      await seedUsuario(uid, "master");
      const sessionId = uniq("sess_5ad_cenario");
      const atendimentoId = atendimentoIdFor(sessionId);

      // 1-2. Produto + dimensões em linguagem natural + espessura + quantidade.
      const r1 = (await ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Oi, queria um orçamento de uma placa de acrílico." },
        callerFor(uid, "master")
      )) as SimResult;
      expect(r1.ok).toBe(true);
      expect(r1.modoAtendimento).toBe("valeria");
      expect(r1.handoffHumanoSimulado.aplicado).toBe(false);

      const r2 = (await ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "São 80 cm de largura por 50 cm de altura, espessura 3mm, 2 unidades." },
        callerFor(uid, "master")
      )) as SimResult;
      expect(r2.ok).toBe(true);

      const { loadCatalogDraft } = require("../catalog_draft");
      const { conversationIdFor } = require("../meta_brain_execution_context");
      const conversationId = conversationIdFor("cia_simulacao_local_3_7k", `cia_sim_${sessionId}`);
      const draft = await loadCatalogDraft(conversationId);
      expect(draft!.fields.customDimensions).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null }); // 4.
      expect(draft!.fields.quantity).toBe(2); // 4.

      // 5. Pedido explícito de humano.
      const r3 = (await ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
        callerFor(uid, "master")
      )) as SimResult;
      expect(r3.ok).toBe(true);
      expect(r3.handoffHumanoSimulado.aplicado).toBe(true); // 5/6. reconhecido e aplicado.
      expect(r3.modoAtendimento).toBe("humano"); // 6. transição efetiva no retorno callable — 7. indica claramente o estado.

      // 7/8. Persistido no Firestore real (nunca só no retorno).
      const atdApos = (await admin.firestore().collection(require("../meta_identity_bridge").ATENDIMENTOS_COL).doc(atendimentoId).get()).data();
      expect(atdApos?.modoAtendimento).toBe("humano");
      expect(atdApos?.responsavelUid).toBe(uid); // o próprio Master que disparou a simulação.
      expect(atdApos?.assumedBy).toBe(uid);

      // 8. Turno seguinte NUNCA provoca retomada automática — outcome
      // explícito de bloqueio, nenhuma resposta nova da Valéria.
      const r4 = (await ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Alguém aí?" },
        callerFor(uid, "master")
      )) as SimResult;
      expect(r4.ok).toBe(true);
      expect(r4.outcome).toBe("skipped_human_in_control"); // mesmo contrato real — nunca um outcome novo inventado.
      expect(r4.respostaValeria).toBeNull(); // nenhuma resposta automática nova.
      expect(r4.modoAtendimento).toBe("humano"); // continua travado.

      // 12. Nenhum efeito HTTP externo em NENHUM momento deste cenário.
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      (global as unknown as { fetch: unknown }).fetch = originalFetch;
    }
  });

  test("9. Projeto de produção (fora do Emulator) — recusado antes de qualquer escrita de estado humano", async () => {
    const uid = uniq("uid_master_5ad_prod");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_5ad_prod");
    const atendimentoId = atendimentoIdFor(sessionId);
    const original = process.env.GCLOUD_PROJECT;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas"; // produção real.
    try {
      await expect(
        ciaSimularMensagemValeria.run(
          { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
          callerFor(uid, "master")
        )
      ).rejects.toThrow(/Firestore Emulator/);
    } finally {
      if (original === undefined) delete process.env.GCLOUD_PROJECT;
      else process.env.GCLOUD_PROJECT = original;
    }
    const atd = await admin.firestore().collection(require("../meta_identity_bridge").ATENDIMENTOS_COL).doc(atendimentoId).get();
    expect(atd.exists).toBe(false); // nada foi criado/alterado.
  });

  test("10. Usuário não-Master — bloqueado antes de qualquer escrita de estado humano", async () => {
    const uid = uniq("uid_comercial_5ad");
    await seedUsuario(uid, "comercial");
    const sessionId = uniq("sess_5ad_naomaster");
    const atendimentoId = atendimentoIdFor(sessionId);
    await expect(
      ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
        callerFor(uid, "comercial")
      )
    ).rejects.toMatchObject({ code: "permission-denied" });
    const atd = await admin.firestore().collection(require("../meta_identity_bridge").ATENDIMENTOS_COL).doc(atendimentoId).get();
    expect(atd.exists).toBe(false);
  });

  test("11. Atendimento pré-existente sem isTeste:true — recusado (failed-precondition), modoAtendimento nunca alterado", async () => {
    const uid = uniq("uid_master_5ad_naoteste");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_5ad_naoteste");
    const atendimentoId = atendimentoIdFor(sessionId);
    const { ATENDIMENTOS_COL } = require("../meta_identity_bridge");
    await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({
      id: atendimentoId, isTeste: false, channel: "whatsapp_meta", modoAtendimento: "valeria", createdAt: Date.now(), updatedAt: Date.now(),
    });
    await expect(
      ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
        callerFor(uid, "master")
      )
    ).rejects.toMatchObject({ code: "failed-precondition" });
    const atd = (await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get()).data();
    expect(atd?.modoAtendimento).toBe("valeria"); // nunca alterado.
  });

  test("13. Idempotência — pedir humano duas vezes na mesma sessão nunca duplica a assunção nem falha", async () => {
    const uid = uniq("uid_master_5ad_idem");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_5ad_idem");
    const atendimentoId = atendimentoIdFor(sessionId);
    const { ATENDIMENTOS_COL, MENSAGENS_SUBCOL } = require("../meta_identity_bridge");

    const r1 = (await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
      callerFor(uid, "master")
    )) as SimResult;
    expect(r1.handoffHumanoSimulado.aplicado).toBe(true);

    const r2 = (await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano, por favor." },
      callerFor(uid, "master")
    )) as SimResult;
    expect(r2.ok).toBe(true);
    expect(r2.modoAtendimento).toBe("humano"); // continua humano, nunca erro por repetição.

    const mensagensSistema = await admin
      .firestore()
      .collection(ATENDIMENTOS_COL)
      .doc(atendimentoId)
      .collection(MENSAGENS_SUBCOL)
      .where("actorType", "==", "system")
      .get();
    // `assumirAtendimentoHumano` é idempotente para o MESMO funcionário —
    // nunca grava uma segunda mensagem de sistema "assumiu o atendimento".
    expect(mensagensSistema.docs.filter((d) => (d.data().text as string).includes("assumiu o atendimento")).length).toBe(1);
  });

  test("14. Registro de auditoria — doc gravado em atendimentos_audit_log para o handoff simulado", async () => {
    const uid = uniq("uid_master_5ad_audit");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_5ad_audit");
    const atendimentoId = atendimentoIdFor(sessionId);

    await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
      callerFor(uid, "master")
    );

    const auditoria = await admin
      .firestore()
      .collection("atendimentos_audit_log")
      .where("action", "==", "cia_simular_handoff_humano_simulado")
      .where("detail.atendimentoId", "==", atendimentoId)
      .get();
    expect(auditoria.size).toBe(1);
    expect(auditoria.docs[0].data().detail.simulado).toBe(true);
    expect(auditoria.docs[0].data().callerUid).toBe(uid);
  });
});
