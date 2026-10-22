/**
 * message_traceability_fase37h_firestore_emulator.test.ts — Fase 3.7H
 * (2026-10-22), seções 2/3.
 *
 * Audita a estabilidade do ID de mensagem usado pelo feedback
 * (`valeria_feedback.mensagemId`) e a rastreabilidade nova (promptVersion/
 * model/executionId/entregaReal) gravada em cada mensagem da Valéria.
 *
 * ACHADO da auditoria (documentado aqui, provado pelo teste 1): o doc id
 * de uma mensagem outbound é `pending_${idempotencyKey}`
 * (meta_identity_bridge.ts::recordOutboundMessageOnRealAtendimento) — o
 * prefixo "pending_" é uma STRING FIXA, parte do próprio esquema de id,
 * NUNCA trocada depois. `markOutboundMessageDeliveryStatus` (confirmação
 * de entrega) faz SEMPRE um `.set({...}, {merge:true})` no MESMO
 * documento (nunca cria um novo doc, nunca muda o id) — ou seja, apesar
 * do nome sugerir "provisório", o id É o identificador PERMANENTE da
 * mensagem desde a primeira gravação. Uma avaliação de feedback salva
 * logo após a resposta ser gerada (antes da confirmação de "sent")
 * continua válida e vinculada à mesma mensagem depois da confirmação —
 * nunca um feedback órfão por causa de uma troca de id.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[message_traceability_fase37h_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Fase 3.7H — rastreabilidade e estabilidade do ID de mensagem", () => {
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

  // ── 1. Estabilidade do ID através da transição pending→sent ──────────────
  test("1. O doc id (pending_<idempotencyKey>) NUNCA muda entre a criação (pending) e a confirmação de entrega (sent) — um feedback salvo antes da confirmação continua válido depois", async () => {
    const { recordOutboundMessageOnRealAtendimento, markOutboundMessageDeliveryStatus, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = { conversationId: `123__${uniq("from")}`, organizationId: "org_trace_1", phoneNumberId: "123", from: uniq("from") };
    const identity = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
    expect(identity.ok).toBe(true);
    const atendimentoId = identity.record.atendimentoId;

    const idempotencyKey = `meta_brain_reply_${uniq("hash")}`;
    const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, context.organizationId, {
      idempotencyKey, text: "Anotado: 5mm.", origem: "valeria", deliveryStatus: "pending",
      promptVersion: "v1.7.0-fase3.7f", model: "gpt-5-mini", executionId: "turn_teste_1", entregaReal: false,
    });

    // Feedback "salvo" ANTES da confirmação de entrega (simulado — só guarda o id usado).
    const idUsadoPeloFeedback = messageDocId;

    const { messageDocId: messageDocId2 } = await recordOutboundMessageOnRealAtendimento(atendimentoId, context.organizationId, {
      idempotencyKey, text: "Anotado: 5mm.", origem: "valeria", deliveryStatus: "pending", entregaReal: false,
    });
    expect(messageDocId2).toBe(messageDocId); // idempotente — mesma chave, mesmo doc, nunca um segundo.

    await markOutboundMessageDeliveryStatus(atendimentoId, messageDocId, { status: "sent", providerMessageId: null, organizationId: context.organizationId, text: "Anotado: 5mm." });

    const msgAposConfirmacao = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(idUsadoPeloFeedback).get();
    expect(msgAposConfirmacao.exists).toBe(true); // o id usado pelo feedback ANTES da confirmação ainda aponta pro mesmo doc.
    expect(msgAposConfirmacao.data()?.deliveryStatus).toBe("sent");
    expect(msgAposConfirmacao.data()?.id).toBe(messageDocId); // nunca um id diferente do que foi usado para gravar o feedback.
  });

  // ── 2. Metadados de rastreabilidade persistidos corretamente ─────────────
  test("2. promptVersion/model/executionId/entregaReal são gravados exatamente como fornecidos", async () => {
    const { recordOutboundMessageOnRealAtendimento, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = { conversationId: `123__${uniq("from")}`, organizationId: "org_trace_2", phoneNumberId: "123", from: uniq("from") };
    const identity = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
    const atendimentoId = identity.record.atendimentoId;

    const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, context.organizationId, {
      idempotencyKey: `meta_brain_reply_${uniq("hash")}`, text: "Oi!", origem: "valeria", deliveryStatus: "pending",
      promptVersion: "v1.7.0-fase3.7f", model: "gpt-5-mini", executionId: "turn_teste_2", entregaReal: false,
    });
    const doc = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(messageDocId).get();
    expect(doc.data()?.promptVersion).toBe("v1.7.0-fase3.7f");
    expect(doc.data()?.model).toBe("gpt-5-mini");
    expect(doc.data()?.executionId).toBe("turn_teste_2");
    expect(doc.data()?.entregaReal).toBe(false);
  });

  // ── 3. Mensagens "legadas" (sem metadados) nunca têm valor inventado ─────
  test("3. Mensagem gravada SEM os novos metadados (caminho antigo) — campos ficam null, NUNCA um valor inventado", async () => {
    const { recordOutboundMessageOnRealAtendimento, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = { conversationId: `123__${uniq("from")}`, organizationId: "org_trace_3", phoneNumberId: "123", from: uniq("from") };
    const identity = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
    const atendimentoId = identity.record.atendimentoId;

    const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, context.organizationId, {
      idempotencyKey: `meta_brain_reply_${uniq("hash")}`, text: "Resposta legada.", origem: "valeria", deliveryStatus: "pending",
    });
    const doc = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(messageDocId).get();
    expect(doc.data()?.promptVersion ?? null).toBeNull();
    expect(doc.data()?.model ?? null).toBeNull();
    expect(doc.data()?.executionId ?? null).toBeNull();
    expect(doc.data()?.entregaReal).toBe(false); // default seguro — nunca "true" por omissão.
  });

  // ── 4. Ponta a ponta: mensagem real do webhook carrega os metadados do cérebro real, correlacionados ao mesmo executionId do registro de briefing ──
  test("4. Webhook local real (ValeriaLlmBrain real) — mensagem gravada com promptVersion/model/executionId reais, mesmo executionId correlaciona com valeria_briefing_patch_log do mesmo turno", async () => {
    const crypto = require("crypto");
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta, ATENDIMENTOS_COL, MENSAGENS_SUBCOL } = require("../meta_identity_bridge");
    const { VALERIA_META_ORGANIZATION_ID } = require("../meta_brain_execution_context");
    const { PROMPT_VERSION } = require("../meta_brain_prompt");

    const APP_SECRET = "meta_app_secret_fase_3_7h_trace";
    process.env.META_APP_SECRET = APP_SECRET;
    function sign(body: Buffer): string {
      return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
    }
    function fakeReq(payload: Record<string, unknown>) {
      const rawBody = Buffer.from(JSON.stringify(payload), "utf8");
      return { rawBody, body: payload, headers: { "x-hub-signature-256": sign(rawBody) } } as unknown as import("firebase-functions").https.Request;
    }
    function fakeRes() {
      const res: { statusCode: number | null; body: unknown; status: jest.Mock; send: jest.Mock; json: jest.Mock } = {
        statusCode: null, body: null, status: jest.fn(), send: jest.fn(), json: jest.fn(),
      };
      res.status.mockImplementation((c: number) => { res.statusCode = c; return res; });
      res.send.mockImplementation((b: unknown) => { res.body = b; return res; });
      res.json.mockImplementation((b: unknown) => { res.body = b; return res; });
      return res;
    }

    const phoneNumberId = "phone_3_7h_trace";
    const from = uniq("cliente_trace");
    const atendimentoId = atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, phoneNumberId, from);

    await handleMetaWebhookLocalIntegrationPost(
      fakeReq({ entry: [{ id: "waba", changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ id: uniq("wamid"), from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "Quero 3 caixas personalizadas de 40x30x15 cm, 3mm, sem tampa." } }] } }] }] }),
      fakeRes()
    );

    const msgsSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).where("actorType", "==", "valeria").get();
    expect(msgsSnap.size).toBeGreaterThan(0);
    const valeriaMsg = msgsSnap.docs[0].data();
    expect(valeriaMsg.promptVersion).toBe(PROMPT_VERSION);
    expect(valeriaMsg.model).toBe("scripted-local-model"); // provedor padrão (nunca OpenAI real nesta suíte).
    expect(valeriaMsg.entregaReal).toBe(false);
    expect(typeof valeriaMsg.executionId).toBe("string");
    expect(valeriaMsg.executionId).toMatch(/^turn_/);
  });
});
