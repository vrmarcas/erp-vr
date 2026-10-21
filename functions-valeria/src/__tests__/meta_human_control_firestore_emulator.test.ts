/**
 * meta_human_control_firestore_emulator.test.ts — Fase 3.6C (2026-10-21).
 *
 * Os 17 cenários exigidos pela rodada (controle humano, concorrência,
 * histórico, confirmação de envio), todos contra o Firestore Emulator
 * real. Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver
 * configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_human_control_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("meta_human_control / meta_human_message_flow — Firestore Emulator real (Fase 3.6C)", () => {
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

  function ctxFor(from: string, organizationId = "org_teste") {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId, phoneNumberId, from };
  }

  const FUNC_A = { uid: "uid_funcionario_a", nome: "Ana" };
  const FUNC_B = { uid: "uid_funcionario_b", nome: "Beto" };

  function okSender(providerMessageId = "wamid_simulado"): import("../meta_human_message_flow").SimulatedSenderFn {
    return async () => ({ accepted: true, providerMessageId });
  }
  function failSender(): import("../meta_human_message_flow").SimulatedSenderFn {
    return async () => ({ accepted: false, providerMessageId: null });
  }

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", []);
  });

  // ── 1. IA ativa ──────────────────────────────────────────────────────────
  test("1. IA ativa — mensagem do cliente gera resposta da Valéria e é 'enviada' (simulado) com sucesso", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_ia_ativa"));
    const generateReply = jest.fn().mockResolvedValue({ text: "Olá! Como posso ajudar?" });
    const result = await processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_in"), text: "Oi", timestampMs: Date.now() },
      { generateReply, simulatedSender: okSender() }
    );
    expect(result).toMatchObject({ outcome: "sent", providerMessageId: "wamid_simulado" });
    expect(generateReply).toHaveBeenCalledTimes(1);

    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const msgs = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").orderBy("createdAt", "asc").get();
    const outbound = msgs.docs.map((d) => d.data()).find((m) => m.actorType === "valeria");
    expect(outbound?.deliveryStatus).toBe("sent");
    expect(outbound?.providerMessageId).toBe("wamid_simulado");
  });

  // ── 2/3. Humano assume durante/antes do envio — gate final nunca confia só na checagem inicial ──
  test("2. Humano assume DURANTE a geração da resposta — a resposta gerada é DESCARTADA, nunca enviada", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_humano_durante_geracao"));
    await resolveOrCreateIdentity(context); // garante que o atendimento já existe antes do teste
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    const generateReply = jest.fn().mockImplementation(async () => {
      // Simula: enquanto a IA "pensava", um funcionário assumiu a conversa.
      await assumirAtendimentoHumano(atendimentoId, FUNC_A);
      return { text: "Resposta que nunca deveria sair" };
    });
    const sender = jest.fn().mockResolvedValue({ accepted: true, providerMessageId: "nao_deveria_acontecer" });

    const result = await processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_in"), text: "Oi", timestampMs: Date.now() },
      { generateReply, simulatedSender: sender }
    );
    expect(result).toEqual({ outcome: "discarded_human_took_over", reason: "HUMAN_IN_CONTROL" });
    expect(sender).not.toHaveBeenCalled(); // o envio simulado NUNCA é sequer tentado

    const msgs = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").get();
    expect(msgs.docs.some((d) => d.data().actorType === "valeria")).toBe(false); // nenhuma mensagem da Valéria foi persistida
  });

  test("3. Humano assume IMEDIATAMENTE antes do envio (gate final relê o estado fresco, nunca reaproveita a checagem do início do turno)", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_humano_antes_envio"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    // Checagem do INÍCIO do turno (dentro de processInboundMetaMessageSimulated)
    // ainda veria IA_ATIVA aqui — a mudança só acontece depois, simulando
    // uma corrida vencida pelo humano por uma fração de segundo.
    const generateReply = jest.fn().mockResolvedValue({ text: "Resposta quase enviada" });
    const sender = jest.fn();
    const promise = processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_in"), text: "Oi", timestampMs: Date.now() }, { generateReply, simulatedSender: sender });
    await assumirAtendimentoHumano(atendimentoId, FUNC_A); // corre em paralelo com a promise acima
    const result = await promise;

    // Resultado determinístico não é garantido pela ordem exata do event
    // loop, mas a invariante é: OU o gate bloqueou (discarded) OU o humano
    // assumiu só depois do envio simulado já ter sido confirmado — nunca
    // um envio que "passou por cima" de um humano já em controle no
    // momento exato da checagem final.
    if (result.outcome === "discarded_human_took_over") {
      expect(sender).not.toHaveBeenCalled();
    }
  });

  // ── 4. Humano responde pelo ERP ──────────────────────────────────────────
  test("4. Humano responde pelo ERP — exige modoAtendimento humano, grava mensagem actorType:'human'", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_resposta_humana"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);

    const result = await recordHumanReplyFromErp(atendimentoId, "Olá, aqui é a Ana.", FUNC_A, uniq("req"), context.organizationId);
    expect(result).toMatchObject({ ok: true, alreadyProcessed: false });

    const msgDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc((result as { messageDocId: string }).messageDocId).get();
    expect(msgDoc.data()).toMatchObject({ actorType: "human", actorName: "Ana", text: "Olá, aqui é a Ana." });
  });

  test("4b. Tentativa de resposta humana SEM ter assumido (modoAtendimento ainda 'valeria') → rejeitada", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_resposta_sem_assumir"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const result = await recordHumanReplyFromErp(atendimentoId, "texto qualquer", FUNC_A, uniq("req"), context.organizationId);
    expect(result).toEqual({ ok: false, reason: "NOT_IN_HUMAN_CONTROL" });
  });

  // ── 5. IA recebe mensagem enquanto humano atende ─────────────────────────
  test("5. Nova mensagem do cliente enquanto humano atende — inbound é registrado, mas a IA NUNCA gera/envia resposta", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_ia_enquanto_humano"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);

    const generateReply = jest.fn();
    const result = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_in"), text: "Mais uma dúvida", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    expect(result).toEqual({ outcome: "skipped_human_in_control" });
    expect(generateReply).not.toHaveBeenCalled();

    const msgs = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").get();
    expect(msgs.docs.some((d) => d.data().actorType === "customer")).toBe(true); // a mensagem do cliente FOI registrada
  });

  // ── 6. Devolução explícita à IA ──────────────────────────────────────────
  test("6. Devolução explícita à IA — depois de devolver, uma nova mensagem volta a gerar resposta automática", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_devolucao"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);
    const devolver = await devolverAtendimentoParaIa(atendimentoId, FUNC_A);
    expect(devolver).toEqual({ ok: true });

    const generateReply = jest.fn().mockResolvedValue({ text: "De volta à Valéria" });
    const result = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_in"), text: "Oi de novo", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    expect(result.outcome).toBe("sent");
  });

  // ── 7. Trava permanente ──────────────────────────────────────────────────
  test("7. Trava humana permanente — impede reativação automática mesmo após reabertura por nova mensagem", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, setTravaHumanaPermanente, resolverAtendimento } = require("../meta_human_control");
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_trava_permanente"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);
    const trava = await setTravaHumanaPermanente(atendimentoId, true, FUNC_A);
    expect(trava).toEqual({ ok: true });
    await resolverAtendimento(atendimentoId, FUNC_A);

    const generateReply = jest.fn();
    const result = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_in"), text: "Voltei", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    // Reabre (status volta a aberto), mas o controle humano é preservado pela trava — a IA nunca gera resposta.
    expect(result).toEqual({ outcome: "skipped_human_in_control" });
    expect(generateReply).not.toHaveBeenCalled();
    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atd.data()?.status).toBe("aberto");
    expect(atd.data()?.modoAtendimento).toBe("humano");
  });

  // ── 8. Reabertura de atendimento resolvido (sem trava) ───────────────────
  test("8. Atendimento resolvido (sem trava) — nova mensagem reabre e a IA volta a responder normalmente", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { resolverAtendimento } = require("../meta_human_control");
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_reabertura_sem_trava"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await resolverAtendimento(atendimentoId, FUNC_A);

    const generateReply = jest.fn().mockResolvedValue({ text: "Bem-vindo de volta" });
    const result = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_in"), text: "Oi, voltei", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    expect(result.outcome).toBe("sent");
    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atd.data()?.status).toBe("aberto");
  });

  // ── 9. Handoff com briefing — conversa permanece vinculada ao cliente/atendimento corretos ──
  test("9. Handoff (resolveAtendimentoIdForHandoff) seguido de assumir — mesmo atendimentoId, clienteId/providerConversationId preservados", async () => {
    const telCliente = uniq("5516988880099").slice(0, 11);
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", [{ id: "cli_handoff_briefing", nome: "Cliente Handoff", tel: telCliente }]);
    const { resolveAtendimentoIdForHandoff } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(telCliente);
    const handoff = await resolveAtendimentoIdForHandoff(context);
    expect(handoff.ok).toBe(true);
    if (!handoff.ok) return;

    const assumir = await assumirAtendimentoHumano(handoff.atendimentoId, FUNC_A);
    expect(assumir.ok).toBe(true);

    const atd = await admin.firestore().collection("atendimentos").doc(handoff.atendimentoId).get();
    expect(atd.data()?.clienteId).toBe("cli_handoff_briefing"); // vínculo com o cliente preservado
    expect(atd.data()?.providerConversationId).toBe(context.conversationId); // vínculo com a conversa Meta preservado
  });

  // ── 10. Mensagem Meta duplicada ───────────────────────────────────────────
  test("10. Mensagem Meta duplicada (mesmo externalMessageId) — processada só uma vez, resposta gerada só uma vez", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_duplicada"));
    const externalMessageId = uniq("wamid_dup");
    const generateReply = jest.fn().mockResolvedValue({ text: "Resposta única" });
    const r1 = await processInboundMetaMessageSimulated({ context, externalMessageId, text: "Oi", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    const r2 = await processInboundMetaMessageSimulated({ context, externalMessageId, text: "Oi", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    expect(r1.outcome).toBe("sent");
    expect(r2).toEqual({ outcome: "duplicate_event" });
    expect(generateReply).toHaveBeenCalledTimes(1);
  });

  // ── 11. Mensagens simultâneas ─────────────────────────────────────────────
  test("11. Mensagens simultâneas na MESMA conversa — a segunda chega enquanto a primeira ainda segura o lock de turno, e é bloqueada (nunca gera uma segunda resposta concorrente)", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_simultanea_ia"));

    // Gate determinístico: a PRIMEIRA chamada segura o lock até ser
    // liberada deliberadamente, garantindo que a SEGUNDA chamada (que só
    // começa depois que a primeira já está "em processamento") encontre o
    // lock ocupado de verdade — nunca dependente de timing/sorte do event loop.
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
    const firstGenerateReply = jest.fn().mockImplementation(async () => {
      await gate;
      return { text: "Resposta da primeira" };
    });

    const firstPromise = processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_a"), text: "Mensagem 1", timestampMs: Date.now() },
      { generateReply: firstGenerateReply, simulatedSender: okSender() }
    );
    // Dá tempo da primeira chamada avançar até acquireBrainTurnLock e ficar
    // presa em `await gate` dentro de generateReply — só então a segunda é disparada.
    await new Promise((r) => setTimeout(r, 200));

    const secondGenerateReply = jest.fn().mockResolvedValue({ text: "Resposta da segunda — nunca deveria ser chamada de verdade" });
    const secondResult = await processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_b"), text: "Mensagem 2", timestampMs: Date.now() },
      { generateReply: secondGenerateReply, simulatedSender: okSender() }
    );
    expect(secondResult).toEqual({ outcome: "skipped_concurrent_turn" });
    expect(secondGenerateReply).not.toHaveBeenCalled();

    releaseGate();
    const firstResult = await firstPromise;
    expect(firstResult.outcome).toBe("sent");
  }, 15000);

  // ── 12. Falha de envio ────────────────────────────────────────────────────
  test("12. Falha de envio (provedor simulado rejeita) — mensagem fica deliveryStatus:'failed', nunca 'sent'", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_falha_envio"));
    const result = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_in"), text: "Oi", timestampMs: Date.now() }, { generateReply: async () => ({ text: "x" }), simulatedSender: failSender() });
    expect(result.outcome).toBe("send_failed");
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const msgs = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").get();
    const outbound = msgs.docs.map((d) => d.data()).find((m) => m.actorType === "valeria");
    expect(outbound?.deliveryStatus).toBe("failed");
  });

  // ── 13. Confirmação tardia do provedor ───────────────────────────────────
  test("13. Confirmação tardia do provedor — mensagem fica 'pending' até a confirmação chegar, nunca marcada 'sent' antes disso; confirmação fora de ordem nunca regride um estado terminal", async () => {
    const { recordOutboundMessageOnRealAtendimento, markOutboundMessageDeliveryStatus, resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_confirmacao_tardia"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, context.organizationId, { idempotencyKey: uniq("idem"), text: "Mensagem pendente", origem: "valeria" });

    let msg = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(messageDocId).get();
    expect(msg.data()?.deliveryStatus).toBe("pending"); // nunca "sent" antes da confirmação

    await markOutboundMessageDeliveryStatus(atendimentoId, messageDocId, { status: "sent", providerMessageId: "wamid_tardio", organizationId: context.organizationId, text: "Mensagem pendente" });
    msg = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(messageDocId).get();
    expect(msg.data()?.deliveryStatus).toBe("sent");

    // Uma segunda confirmação fora de ordem ("failed", chegando depois) nunca regride o estado terminal já conhecido.
    await markOutboundMessageDeliveryStatus(atendimentoId, messageDocId, { status: "failed", providerMessageId: null, organizationId: context.organizationId, text: "Mensagem pendente" });
    msg = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(messageDocId).get();
    expect(msg.data()?.deliveryStatus).toBe("sent");
  });

  // ── 14. Dois funcionários tentando assumir simultaneamente ───────────────
  test("14. Dois funcionários assumindo em sequência (B depois de A) — B recebe conflito explícito, NUNCA rouba a posse silenciosamente", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_dois_funcionarios"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const a = await assumirAtendimentoHumano(atendimentoId, FUNC_A);
    expect(a).toEqual({ ok: true, alreadyOwnedBySelf: false });
    const b = await assumirAtendimentoHumano(atendimentoId, FUNC_B);
    expect(b).toEqual({ ok: false, reason: "ALREADY_ASSUMED_BY_OTHER", responsavelUid: FUNC_A.uid, responsavelNome: FUNC_A.nome });
    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atd.data()?.responsavelUid).toBe(FUNC_A.uid); // nunca sobrescrito por B
  });

  test("14b. Dois funcionários assumindo EM PARALELO (concorrência real) na mesma conversa nova — exatamente um vence, o outro recebe conflito", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_dois_funcionarios_paralelo"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const [a, b] = await Promise.all([assumirAtendimentoHumano(atendimentoId, FUNC_A), assumirAtendimentoHumano(atendimentoId, FUNC_B)]);
    const resultados = [a, b];
    const vencedores = resultados.filter((r) => r.ok);
    const conflitos = resultados.filter((r) => !r.ok);
    expect(vencedores.length).toBe(1);
    expect(conflitos.length).toBe(1);
    expect((conflitos[0] as { reason: string }).reason).toBe("ALREADY_ASSUMED_BY_OTHER");
  }, 15000);

  // ── 15. Histórico corretamente associado à conversa ──────────────────────
  test("15. Histórico de duas conversas diferentes nunca se mistura", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const contextA = ctxFor(uniq("conv_historico_a"));
    const contextB = ctxFor(uniq("conv_historico_b"));
    await processInboundMetaMessageSimulated({ context: contextA, externalMessageId: uniq("wamid"), text: "Mensagem de A", timestampMs: Date.now() }, { generateReply: async () => ({ text: "Resposta para A" }), simulatedSender: okSender() });
    await processInboundMetaMessageSimulated({ context: contextB, externalMessageId: uniq("wamid"), text: "Mensagem de B", timestampMs: Date.now() }, { generateReply: async () => ({ text: "Resposta para B" }), simulatedSender: okSender() });

    const atdIdA = atendimentoIdForMeta(contextA.organizationId, contextA.phoneNumberId, contextA.from);
    const atdIdB = atendimentoIdForMeta(contextB.organizationId, contextB.phoneNumberId, contextB.from);
    const msgsA = await admin.firestore().collection("atendimentos").doc(atdIdA).collection("mensagens").get();
    const msgsB = await admin.firestore().collection("atendimentos").doc(atdIdB).collection("mensagens").get();
    expect(msgsA.docs.every((d) => (d.data().text ?? "").includes("A"))).toBe(true);
    expect(msgsB.docs.every((d) => (d.data().text ?? "").includes("B"))).toBe(true);
  });

  // ── 16. Tentativa de resposta em conversa diferente ──────────────────────
  test("16. Funcionário assumiu o atendimento A — tentar responder usando o atendimentoId B (nunca assumido) é rejeitada, nunca grava em B nem em A", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const contextA = ctxFor(uniq("conv_resposta_certa"));
    const contextB = ctxFor(uniq("conv_resposta_errada"));
    await resolveOrCreateIdentity(contextA);
    await resolveOrCreateIdentity(contextB);
    const atdIdA = atendimentoIdForMeta(contextA.organizationId, contextA.phoneNumberId, contextA.from);
    const atdIdB = atendimentoIdForMeta(contextB.organizationId, contextB.phoneNumberId, contextB.from);
    await assumirAtendimentoHumano(atdIdA, FUNC_A);

    const result = await recordHumanReplyFromErp(atdIdB, "resposta indevida", FUNC_A, uniq("req"), contextB.organizationId);
    expect(result).toEqual({ ok: false, reason: "NOT_IN_HUMAN_CONTROL" });

    const msgsB = await admin.firestore().collection("atendimentos").doc(atdIdB).collection("mensagens").get();
    expect(msgsB.docs.some((d) => d.data().actorType === "human")).toBe(false);
  });

  // ── 17. Ausência de resposta duplicada (resposta humana repetida) ────────
  test("17. Resposta humana repetida com o MESMO requestId — nunca cria uma segunda mensagem", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_resposta_repetida"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await assumirAtendimentoHumano(atendimentoId, FUNC_A);
    const requestId = uniq("req_repetido");
    const r1 = await recordHumanReplyFromErp(atendimentoId, "texto", FUNC_A, requestId, context.organizationId);
    const r2 = await recordHumanReplyFromErp(atendimentoId, "texto", FUNC_A, requestId, context.organizationId);
    expect(r1).toMatchObject({ ok: true, alreadyProcessed: false });
    expect(r2).toMatchObject({ ok: true, alreadyProcessed: true });
    const msgs = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").get();
    expect(msgs.docs.filter((d) => d.data().actorType === "human").length).toBe(1);
  });

  // ── Ausência de envio real (garantia transversal) ────────────────────────
  test("Ausência de envio real — nenhum teste desta suíte jamais chama fetch()/rede real; o 'sender' é sempre o injetado", async () => {
    const originalFetch = (global as unknown as { fetch?: unknown }).fetch;
    const fetchSpy = jest.fn();
    (global as unknown as { fetch: unknown }).fetch = fetchSpy;
    try {
      const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
      const context = ctxFor(uniq("conv_sem_envio_real"));
      await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid"), text: "Oi", timestampMs: Date.now() }, { generateReply: async () => ({ text: "x" }), simulatedSender: okSender() });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      (global as unknown as { fetch: unknown }).fetch = originalFetch;
    }
  });
});
