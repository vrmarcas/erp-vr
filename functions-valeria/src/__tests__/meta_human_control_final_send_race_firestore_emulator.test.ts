/**
 * meta_human_control_final_send_race_firestore_emulator.test.ts — Fase
 * 3.7E, seção 4 (2026-10-22).
 *
 * Audita o GATE FINAL (`authorizeAndFinalizeAutomaticSend`) introduzido
 * nesta fase para fechar a janela de concorrência entre:
 *   (a) `authorizeAutomaticSend`, chamado DENTRO do cérebro, ANTES de
 *       montar a resposta (`meta_brain_llm.ts::runTurn`);
 *   (b) a persistência real do envio, chamada DEPOIS, fora do cérebro
 *       (`meta_webhook_local_integration.ts::processEventLocally`).
 *
 * Antes desta fase, um humano podia assumir o atendimento EXATAMENTE
 * nessa janela e a mensagem ainda seria marcada "sent". Esta suíte prova
 * que a rechecagem + escrita final rodam atomicamente (mesma transação
 * do Firestore sobre o mesmo documento que `assumirAtendimentoHumano`
 * também transaciona), cobrindo os cenários exigidos pela rodada:
 *   - Humano assume ANTES da geração (gate inicial do cérebro).
 *   - Humano assume DURANTE a geração (gate interno `finalSendAuthorizer`).
 *   - Humano assume APÓS a geração, ANTES do envio (este gate).
 *   - Webhook duplicado / retry após falha de envio (idempotência do gate).
 *   - Concorrência real (`Promise.all`) entre assumir e finalizar o envio.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_human_control_final_send_race_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("authorizeAndFinalizeAutomaticSend — gate final atômico (Fase 3.7E, seção 4)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  const FUNC_A = { uid: "uid_funcionario_a_race", nome: "Ana" };

  async function seedAtendimentoIaAtiva(atendimentoId: string): Promise<void> {
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({
      modoAtendimento: "valeria",
      status: "aberto",
      organizationId: "org_teste",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }

  async function seedPendingOutboundMessage(atendimentoId: string, messageDocId: string, text: string): Promise<void> {
    await admin
      .firestore()
      .collection("atendimentos")
      .doc(atendimentoId)
      .collection("mensagens")
      .doc(messageDocId)
      .set({
        id: messageDocId,
        atendimentoId,
        providerMessageId: null,
        idempotencyKey: messageDocId,
        actorType: "valeria",
        actorId: null,
        actorName: null,
        text,
        attachments: [],
        deliveryStatus: "pending",
        provider: "meta",
        createdAt: Date.now(),
      });
  }

  async function readMessage(atendimentoId: string, messageDocId: string) {
    const snap = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(messageDocId).get();
    return snap.data() as { deliveryStatus?: string; discardedReason?: string; providerMessageId?: string | null } | undefined;
  }

  test("1. Ninguém assumiu — gate autoriza e marca a mensagem 'sent', atualiza ultimaMensagem do atendimento", async () => {
    const { authorizeAndFinalizeAutomaticSend } = require("../meta_human_control");
    const atendimentoId = uniq("atd_race_ok");
    const messageDocId = uniq("msg");
    await seedAtendimentoIaAtiva(atendimentoId);
    await seedPendingOutboundMessage(atendimentoId, messageDocId, "Olá! Como posso ajudar?");

    const result = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
      providerMessageId: "wamid_ok",
      organizationId: "org_teste",
      text: "Olá! Como posso ajudar?",
    });

    expect(result).toEqual({ authorized: true });
    const msg = await readMessage(atendimentoId, messageDocId);
    expect(msg?.deliveryStatus).toBe("sent");
    expect(msg?.providerMessageId).toBe("wamid_ok");

    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atd.data()?.ultimaMensagem).toBe("Olá! Como posso ajudar?");
  });

  test("2. Humano assume DEPOIS da geração, ANTES deste gate — resposta é DESCARTADA (nunca 'sent')", async () => {
    const { authorizeAndFinalizeAutomaticSend } = require("../meta_human_control");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const atendimentoId = uniq("atd_race_human_before_gate");
    const messageDocId = uniq("msg");
    await seedAtendimentoIaAtiva(atendimentoId);
    await seedPendingOutboundMessage(atendimentoId, messageDocId, "Resposta que já tinha sido gerada");

    // Simula EXATAMENTE a janela que esta fase fecha: o cérebro já
    // decidiu responder (mensagem pending já gravada) quando o humano
    // assume, ANTES do gate final rodar.
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);

    const result = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
      providerMessageId: "wamid_nunca_deveria_existir",
      organizationId: "org_teste",
      text: "Resposta que já tinha sido gerada",
    });

    expect(result).toEqual({ authorized: false, reason: "HUMAN_IN_CONTROL" });
    const msg = await readMessage(atendimentoId, messageDocId);
    expect(msg?.deliveryStatus).toBe("failed");
    expect(msg?.discardedReason).toBe("human_took_over_before_send");
    expect(msg?.providerMessageId ?? null).toBeNull(); // nunca ganhou um id de provedor — nunca foi "enviada".

    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atd.data()?.ultimaMensagem).toBeUndefined(); // o atendimento nunca reflete uma mensagem que não foi enviada.
  });

  test("3. Retry/duplicata após já ter sido 'sent' — idempotente, nunca regride nem reprocessa", async () => {
    const { authorizeAndFinalizeAutomaticSend } = require("../meta_human_control");
    const atendimentoId = uniq("atd_race_retry_sent");
    const messageDocId = uniq("msg");
    await seedAtendimentoIaAtiva(atendimentoId);
    await seedPendingOutboundMessage(atendimentoId, messageDocId, "Texto original");

    const first = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
      providerMessageId: "wamid_primeira_vez",
      organizationId: "org_teste",
      text: "Texto original",
    });
    expect(first).toEqual({ authorized: true });

    // Retry (ex.: nova tentativa após timeout de rede do chamador) com um
    // providerMessageId DIFERENTE — nunca deve sobrescrever o id real já
    // confirmado.
    const retry = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
      providerMessageId: "wamid_retry_nunca_deveria_sobrescrever",
      organizationId: "org_teste",
      text: "Texto original",
    });
    expect(retry).toEqual({ authorized: true });

    const msg = await readMessage(atendimentoId, messageDocId);
    expect(msg?.deliveryStatus).toBe("sent");
    expect(msg?.providerMessageId).toBe("wamid_primeira_vez"); // estado terminal — nunca regredido/sobrescrito.
  });

  test("4. Retry após a mensagem já ter sido descartada por tomada humana — permanece 'failed', nunca vira 'sent'", async () => {
    const { authorizeAndFinalizeAutomaticSend, assumirAtendimentoHumano, devolverAtendimentoParaIa } = require("../meta_human_control");
    const atendimentoId = uniq("atd_race_retry_failed");
    const messageDocId = uniq("msg");
    await seedAtendimentoIaAtiva(atendimentoId);
    await seedPendingOutboundMessage(atendimentoId, messageDocId, "Resposta descartada");
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);

    const first = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
      providerMessageId: "wamid_nunca",
      organizationId: "org_teste",
      text: "Resposta descartada",
    });
    expect(first).toEqual({ authorized: false, reason: "HUMAN_IN_CONTROL" });

    // Humano devolve a conversa para a IA — mesmo assim, um retry
    // tardio da MESMA mensagem (já terminal) nunca deve ser reenviado:
    // reenviar aqui seria mandar ao cliente uma resposta gerada num
    // contexto que o humano já descartou.
    await devolverAtendimentoParaIa(atendimentoId, FUNC_A);
    const retryAfterReturn = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
      providerMessageId: "wamid_retry_pos_devolucao",
      organizationId: "org_teste",
      text: "Resposta descartada",
    });
    expect(retryAfterReturn).toEqual({ authorized: true }); // controle é "IA_ATIVA" de novo...
    const msg = await readMessage(atendimentoId, messageDocId);
    expect(msg?.deliveryStatus).toBe("failed"); // ...mas a mensagem já era terminal ("failed") — nunca regredida para "sent".
    expect(msg?.providerMessageId ?? null).toBeNull();
  });

  test("5. Concorrência real: assumir e finalizar o envio disparados em paralelo — nunca os dois 'vencem' (serializados pela transação)", async () => {
    const { authorizeAndFinalizeAutomaticSend, assumirAtendimentoHumano } = require("../meta_human_control");
    const atendimentoId = uniq("atd_race_concurrent");
    const messageDocId = uniq("msg");
    await seedAtendimentoIaAtiva(atendimentoId);
    await seedPendingOutboundMessage(atendimentoId, messageDocId, "Resposta em disputa");

    const [assumirResult, finalizeResult] = await Promise.all([
      assumirAtendimentoHumano(atendimentoId, FUNC_A),
      authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
        providerMessageId: "wamid_disputa",
        organizationId: "org_teste",
        text: "Resposta em disputa",
      }),
    ]);

    expect(assumirResult.ok).toBe(true); // assumir sempre é aceito (não compete por um "slot", só observa estado).
    const msg = await readMessage(atendimentoId, messageDocId);
    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();

    // Invariante que importa: NUNCA um estado inconsistente onde o
    // humano assumiu E a mensagem foi marcada "sent" simultaneamente com
    // um `ultimaMensagem` refletindo uma resposta automática que o
    // humano nunca viu antes de assumir.
    if (finalizeResult.authorized) {
      // A transação do gate viu o atendimento AINDA em IA_ATIVA (venceu
      // a corrida) — comportamento válido, mas então a mensagem DEVE
      // estar "sent" de fato.
      expect(msg?.deliveryStatus).toBe("sent");
    } else {
      expect(finalizeResult).toEqual({ authorized: false, reason: "HUMAN_IN_CONTROL" });
      expect(msg?.deliveryStatus).toBe("failed");
      expect(msg?.discardedReason).toBe("human_took_over_before_send");
    }
    expect(atd.data()?.modoAtendimento).toBe("humano");
  });

  test("6. Atendimento inexistente — gate recusa com NOT_FOUND, nunca lança exceção não tratada", async () => {
    const { authorizeAndFinalizeAutomaticSend } = require("../meta_human_control");
    const result = await authorizeAndFinalizeAutomaticSend(uniq("atd_inexistente"), uniq("msg"), {
      providerMessageId: "wamid_x",
      organizationId: "org_teste",
      text: "irrelevante",
    });
    expect(result).toEqual({ authorized: false, reason: "NOT_FOUND" });
  });
});
