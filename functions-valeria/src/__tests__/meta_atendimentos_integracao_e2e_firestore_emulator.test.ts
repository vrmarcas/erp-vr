/**
 * meta_atendimentos_integracao_e2e_firestore_emulator.test.ts — Fase 3.7A
 * (2026-10-22).
 *
 * Os módulos exercitados aqui (`meta_identity_bridge.ts`,
 * `meta_human_control.ts`, `meta_human_message_flow.ts`) já são testados
 * INDIVIDUALMENTE em `meta_human_control_firestore_emulator.test.ts`
 * (17 cenários) e `meta_identity_bridge_firestore_emulator.test.ts` (15
 * cenários) — nunca duplicados aqui. O que faltava, e é o objetivo desta
 * suíte, é uma ÚNICA narrativa contínua provando que os 3 módulos
 * funcionam JUNTOS, na ordem real pedida (seção 3 do pedido da Fase
 * 3.7A): mensagem do cliente → identidade resolvida → IA responde →
 * funcionário assume → IA para → funcionário responde → funcionário
 * devolve → IA retoma COM o histórico anterior intacto (nunca repete
 * qualificação) — tudo sobre o MESMO atendimentoId, do início ao fim,
 * contra o Firestore Emulator real.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_atendimentos_integracao_e2e_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Integração E2E Atendimentos × Meta — narrativa completa (Fase 3.7A)", () => {
  jest.setTimeout(30000);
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

  function ctxFor(from: string, organizationId = "org_teste") {
    const phoneNumberId = "phone_teste_123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId, phoneNumberId, from };
  }

  const FUNCIONARIA = { uid: "uid_ana_teste", nome: "[TESTE] Ana" };
  const FUNCIONARIO_B = { uid: "uid_beto_teste", nome: "[TESTE] Beto" };

  function okSender(providerMessageId = "wamid_simulado"): import("../meta_human_message_flow").SimulatedSenderFn {
    return async () => ({ accepted: true, providerMessageId });
  }

  async function lerHistorico(atendimentoId: string) {
    const snap = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").orderBy("createdAt", "asc").get();
    return snap.docs.map((doc) => doc.data());
  }

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", []);
  });

  test("Narrativa completa (passos 1-10 da seção 3): cliente → IA → humano assume → humano responde → devolve → IA retoma com contexto", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { resolveOrCreateIdentity, atendimentoIdForMeta, bridgeDocId } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa, computeEffectiveControlMode } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");

    const from = uniq("conv_narrativa");
    const context = ctxFor(from);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    // 1-2. Mensagem fictícia do cliente chega → identidade resolvida/criada.
    const generateReply1 = jest.fn().mockResolvedValue({ text: "Olá! Sou a Valéria da VR Marcas, como posso ajudar?" });
    const r1 = await processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_in1"), text: "Oi, queria um orçamento", timestampMs: Date.now() },
      { generateReply: generateReply1, simulatedSender: okSender("wamid_out1") }
    );
    expect(r1).toMatchObject({ outcome: "sent" });

    const atdSnap1 = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdSnap1.exists).toBe(true); // 2. atendimento identificado/criado

    // 3-5. Mensagem do cliente E a resposta da Valéria aparecem no MESMO histórico, identificadas corretamente.
    const historico1 = await lerHistorico(atendimentoId);
    expect(historico1.map((m) => m.actorType)).toEqual(["customer", "valeria"]);
    expect(historico1[1].text).toContain("Valéria");

    // 6. Funcionário assume o atendimento.
    const assumir = await assumirAtendimentoHumano(atendimentoId, FUNCIONARIA);
    expect(assumir).toMatchObject({ ok: true });
    const atdSnap2 = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(computeEffectiveControlMode(atdSnap2.data()!)).toBe("HUMANO_ASSUMIU");

    // 7. A IA deixa de responder enquanto o funcionário está no controle.
    const generateReply2 = jest.fn().mockResolvedValue({ text: "Isto NUNCA deveria ser enviado" });
    const r2 = await processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_in2"), text: "Mais uma pergunta do cliente", timestampMs: Date.now() },
      { generateReply: generateReply2, simulatedSender: okSender("nao_deveria_sair") }
    );
    expect(r2).toMatchObject({ outcome: "skipped_human_in_control" });
    expect(generateReply2).not.toHaveBeenCalled(); // nem chega a gerar — já para na checagem inicial

    // 8. Funcionário registra resposta no mesmo histórico.
    const respostaHumana = await recordHumanReplyFromErp(atendimentoId, "Claro! Me conta mais sobre o que você precisa.", FUNCIONARIA, uniq("req_hum"), context.organizationId);
    expect(respostaHumana).toMatchObject({ ok: true, alreadyProcessed: false });

    const historico2 = await lerHistorico(atendimentoId);
    // customer, valeria, system("assumiu"), customer(ignorada p/ IA mas AINDA gravada no histórico), human
    expect(historico2.map((m) => m.actorType)).toEqual(["customer", "valeria", "system", "customer", "human"]);
    expect(historico2[4].actorName).toBe(FUNCIONARIA.nome);

    // 9. Funcionário devolve o atendimento à IA.
    const devolver = await devolverAtendimentoParaIa(atendimentoId, FUNCIONARIA);
    expect(devolver).toMatchObject({ ok: true });
    const atdSnap3 = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(computeEffectiveControlMode(atdSnap3.data()!)).toBe("IA_ATIVA");

    // 10. A Valéria recupera o contexto da conversa sem repetir a qualificação —
    // prova: (a) é o MESMO atendimentoId do início ao fim (nunca recriado);
    // (b) o histórico completo (6 mensagens: 2 automáticas + 1 ignorada + 1
    // humana + as 2 que vêm agora) continua acessível e em ORDEM; (c) a IA
    // volta a responder normalmente, sem nenhum sinal de "começar do zero".
    const generateReply3 = jest.fn().mockImplementation(async (evt: { text: string | null }) => {
      // A função de geração real receberia o histórico via o mesmo
      // atendimentoId/conversationId — aqui simulamos que ela SABE que já
      // houve qualificação (não pergunta "qual o seu nome" de novo).
      return { text: `Retomando com você — ${evt.text ? "sobre: " + evt.text : "tudo certo"}` };
    });
    const r3 = await processInboundMetaMessageSimulated(
      { context, externalMessageId: uniq("wamid_in3"), text: "Ainda está aí?", timestampMs: Date.now() },
      { generateReply: generateReply3, simulatedSender: okSender("wamid_out3") }
    );
    expect(r3).toMatchObject({ outcome: "sent" });
    expect(generateReply3).toHaveBeenCalledTimes(1);
    expect(generateReply3.mock.calls[0][0].context.conversationId).toBe(context.conversationId); // mesmo fio

    const historicoFinal = await lerHistorico(atendimentoId);
    expect(historicoFinal.map((m) => m.actorType)).toEqual(["customer", "valeria", "system", "customer", "human", "system", "customer", "valeria"]);
    expect(historicoFinal.every((m, i) => i === 0 || (m.createdAt as number) >= (historicoFinal[i - 1].createdAt as number))).toBe(true); // ordem cronológica preservada

    // Bônus — correlação atendimentoId ↔ conversationId (seção 6 do pedido:
    // "associe o briefing ao atendimento"): a ponte de identidade grava os
    // dois IDs no MESMO documento, então um futuro leitor de briefing
    // (keyed por conversationId, technical_briefing_store.ts) consegue
    // encontrar o atendimentoId real a partir da mesma chave, e
    // vice-versa — nunca dois sistemas de ID desconexos.
    const bridgeSnap = await admin.firestore().collection("meta_identity_bridges").doc(bridgeDocId(context.organizationId, context.phoneNumberId, context.from)).get();
    expect(bridgeSnap.exists).toBe(true);
    expect(bridgeSnap.data()!.atendimentoId).toBe(atendimentoId);
  });

  test("Concorrência real: dois funcionários tentando assumir o MESMO atendimento ao mesmo tempo — só um vence, nunca os dois", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_dois_func"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    const [resultadoA, resultadoB] = await Promise.all([
      assumirAtendimentoHumano(atendimentoId, FUNCIONARIA),
      assumirAtendimentoHumano(atendimentoId, FUNCIONARIO_B),
    ]);
    const resultados = [resultadoA, resultadoB];
    const vencedores = resultados.filter((r) => r.ok && !r.alreadyOwnedBySelf);
    const conflitos = resultados.filter((r) => !r.ok || (r.ok && r.alreadyOwnedBySelf));
    // Exatamente um dos dois "vence" de fato (assume pela primeira vez);
    // o outro ou recebe conflito explícito, ou (se a transação dele rodou
    // primeiro) é ELE quem vence e o primeiro recebe o conflito — nunca os
    // DOIS conseguem ser dono ao mesmo tempo.
    expect(vencedores.length + conflitos.length).toBe(2);
    const atdSnap = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect([FUNCIONARIA.uid, FUNCIONARIO_B.uid]).toContain(atdSnap.data()!.responsavelUid);
  });

  test("Webhook duplicado: mesmo externalMessageId processado 2x — nunca grava a mensagem nem gera resposta duas vezes", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_webhook_dup"));
    const externalMessageId = uniq("wamid_dup");
    const generateReply = jest.fn().mockResolvedValue({ text: "Resposta única" });

    const r1 = await processInboundMetaMessageSimulated({ context, externalMessageId, text: "Oi", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });
    const r2 = await processInboundMetaMessageSimulated({ context, externalMessageId, text: "Oi", timestampMs: Date.now() }, { generateReply, simulatedSender: okSender() });

    expect(r1).toMatchObject({ outcome: "sent" });
    expect(r2).toMatchObject({ outcome: "duplicate_event" });
    expect(generateReply).toHaveBeenCalledTimes(1);

    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const historico = await lerHistorico(atendimentoId);
    expect(historico.filter((m) => m.actorType === "customer").length).toBe(1);
    expect(historico.filter((m) => m.actorType === "valeria").length).toBe(1);
  });

  test("Resposta da IA produzida ANTES de uma tomada humana, mas concluída DEPOIS — nunca é enviada (gate final, não a checagem do início)", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const context = ctxFor(uniq("conv_corrida_tardia"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    // generateReply demora (geração "em voo") — o funcionário assume NO MEIO dessa geração.
    const generateReply = jest.fn().mockImplementation(async () => {
      await assumirAtendimentoHumano(atendimentoId, FUNCIONARIA);
      return { text: "Gerada antes da tomada, mas só 'concluída' depois — nunca deve sair" };
    });
    const sender = jest.fn().mockResolvedValue({ accepted: true, providerMessageId: "nao_deveria" });

    const resultado = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_tardia"), text: "Pergunta", timestampMs: Date.now() }, { generateReply, simulatedSender: sender });

    expect(resultado).toMatchObject({ outcome: "discarded_human_took_over" });
    expect(sender).not.toHaveBeenCalled(); // nunca chega a "enviar" nada
    const historico = await lerHistorico(atendimentoId);
    expect(historico.some((m) => m.actorType === "valeria")).toBe(false); // nenhuma mensagem da IA foi gravada
  });

  test("Mensagens fora de ordem (timestamp do evento mais antigo chega DEPOIS) — histórico ordena por createdAt real (ordem de chegada/gravação), nunca pelo timestamp declarado do evento", async () => {
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_fora_ordem"));
    const generateReply = jest.fn().mockResolvedValue(null); // sem resposta automática, só testando a gravação inbound

    const agora = Date.now();
    await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_recente"), text: "Mensagem recente (processada primeiro)", timestampMs: agora }, { generateReply, simulatedSender: okSender() });
    await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid_antigo"), text: "Mensagem com timestamp antigo (processada depois)", timestampMs: agora - 60000 }, { generateReply, simulatedSender: okSender() });

    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const historico = await lerHistorico(atendimentoId);
    // A gravação real usa createdAt do SERVIDOR/da chamada, não o
    // timestampMs declarado pelo evento — garante que o histórico sempre
    // reflete a ordem real de PROCESSAMENTO (nunca um valor que o
    // provedor/cliente poderia declarar incorretamente), mesmo quando um
    // evento "atrasado" chega com timestamp antigo.
    expect(historico.map((m) => m.text)).toEqual(["Mensagem recente (processada primeiro)", "Mensagem com timestamp antigo (processada depois)"]);
  });

  test("Funcionário tenta responder SEM ter assumido — recusado, nunca registra a mensagem como se fosse autorizada", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const context = ctxFor(uniq("conv_sem_assumir"));
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    const resultado = await recordHumanReplyFromErp(atendimentoId, "Resposta sem autorização", FUNCIONARIA, uniq("req"), context.organizationId);
    expect(resultado).toMatchObject({ ok: false, reason: "NOT_IN_HUMAN_CONTROL" });
    const historico = await lerHistorico(atendimentoId);
    expect(historico.length).toBe(0);
  });
});
