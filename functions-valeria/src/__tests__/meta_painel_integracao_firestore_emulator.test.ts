/**
 * meta_painel_integracao_firestore_emulator.test.ts — "Operação Valéria",
 * rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04).
 *
 * Prova, contra o Firestore Emulator real, que:
 *  - mensagens inbound/outbound do canal Meta passam a aparecer em
 *    `atendimentos/{atendimentoId}/mensagens` (mesma coleção que o painel
 *    já lê), sem que `valeria_meta_homolog_conversas` deixe de ser a
 *    fonte de verdade real para a decisão de bloqueio de IA;
 *  - o selo visual (`atendimentos/{id}.modoAtendimento`/`requiresHuman`)
 *    reflete o estado real após um handoff;
 *  - "Assumir" (assumirAtendimentoHomolog) bloqueia a IA de verdade (na
 *    fonte de verdade, não só na projeção);
 *  - "Resolver" (resolverHomologConversa) nunca libera a IA imediatamente;
 *  - uma mensagem genuína do cliente, depois de "Resolver", reabre
 *    corretamente (volta a "ia") — exceto com `travaHumanaPermanente`.
 */
import * as crypto from "crypto";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_painel_integracao_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_painel_integracao_teste";
const PHONE_NUMBER_ID = "123";
const PILOT_PHONE = "556299396135";

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}
function fakePostReq(payload: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return { method: "POST", rawBody, body: payload, headers: { "x-hub-signature-256": sign(rawBody) }, query: {} } as unknown as Parameters<
    typeof import("../meta_webhook").handleMetaWebhookPost
  >[0];
}
function fakeRes() {
  const res: { statusCode: number | null; body: unknown; status: jest.Mock; send: jest.Mock } = { statusCode: null, body: null, status: jest.fn(), send: jest.fn() };
  res.status.mockImplementation((c: number) => { res.statusCode = c; return res; });
  res.send.mockImplementation((b: unknown) => { res.body = b; return res; });
  return res;
}
function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_painel_integracao", changes: [{ field: "messages", value }] }] };
}
function msgEvent(id: string, from: string, text: string, timestampSec: number) {
  return wrap({ metadata: { phone_number_id: PHONE_NUMBER_ID }, messages: [{ id, from, timestamp: String(timestampSec), type: "text", text: { body: text } }] });
}

function mockFetch(opts: { openAiOk: boolean; graphOk: boolean; graphMessageId?: string }) {
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string) => {
    if (url.includes("api.openai.com")) {
      if (!opts.openAiOk) return { ok: false, status: 500, text: async () => "erro" };
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: "Olá! Trabalhamos sim com placas personalizadas." }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20 }, model: "gpt-5-mini" }),
      };
    }
    if (url.includes("graph.facebook.com") || url.includes("/messages")) {
      if (!opts.graphOk) return { ok: false, status: 400, text: async () => '{"error":{"message":"recusado pela Meta"}}' };
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: opts.graphMessageId ?? "wamid.OUT_DEFAULT" }] }) };
    }
    throw new Error(`fetch inesperado nesta prova: ${url}`);
  });
}

d("Integração do painel do ERP com o canal Meta (Firestore Emulator)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let handleMetaWebhookPost: typeof import("../meta_webhook").handleMetaWebhookPost;
  let bridge: typeof import("../meta_identity_bridge");
  let adapter: typeof import("../meta_conversation_adapter");
  let buildTrustedExecutionContext: typeof import("../meta_brain_execution_context").buildTrustedExecutionContext;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    handleMetaWebhookPost = require("../meta_webhook").handleMetaWebhookPost;
    bridge = require("../meta_identity_bridge");
    adapter = require("../meta_conversation_adapter");
    buildTrustedExecutionContext = require("../meta_brain_execution_context").buildTrustedExecutionContext;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  beforeEach(async () => {
    process.env.META_APP_SECRET = APP_SECRET;
    process.env.META_WEBHOOK_VERIFY_TOKEN = "verify_token_painel_integracao";
    process.env.META_ACCESS_TOKEN = "fake_graph_token";
    const { REAL_BRAIN_ACTIVATION_ENV_VAR } = require("../meta_brain_wiring");
    const { OPENAI_API_KEY_ENV_VAR } = require("../local_shadow_harness");
    process.env[REAL_BRAIN_ACTIVATION_ENV_VAR] = "true";
    process.env[OPENAI_API_KEY_ENV_VAR] = "sk-teste-nunca-uma-credencial-real";

    await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({
      provider: "homolog",
      autoSendEnabled: true,
      authorizedPhoneNumberIds: [PHONE_NUMBER_ID],
      authorizedTestNumbers: [PILOT_PHONE],
    });
    await admin.firestore().collection("erp_vr").doc("valeria_meta_brain_config").set({
      enabled: true, provider: "openai", model: "gpt-5-mini", maxToolIterations: 4, maxOutputTokens: 1024, authorizedNumbers: [PILOT_PHONE],
    });
  });

  afterEach(() => {
    const { REAL_BRAIN_ACTIVATION_ENV_VAR } = require("../meta_brain_wiring");
    const { OPENAI_API_KEY_ENV_VAR } = require("../local_shadow_harness");
    delete process.env[REAL_BRAIN_ACTIVATION_ENV_VAR];
    delete process.env[OPENAI_API_KEY_ENV_VAR];
    jest.restoreAllMocks();
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  test("1. mensagem inbound aparece em atendimentos/{id}/mensagens (mesma coleção que o painel lê)", async () => {
    const from = uniq("556299").slice(0, 13);
    await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({ authorizedTestNumbers: [PILOT_PHONE, from] }, { merge: true });
    mockFetch({ openAiOk: true, graphOk: true, graphMessageId: uniq("wamid.OUT") });

    const dedupeKey = uniq("wamid.IN");
    await handleMetaWebhookPost(fakePostReq(msgEvent(dedupeKey, from, "Quero uma placa personalizada", 1700060000)), fakeRes() as never);

    const atendimentoId = bridge.atendimentoIdForMeta((await buildTrustedExecutionContext(PHONE_NUMBER_ID, from, null)).organizationId, PHONE_NUMBER_ID, from);
    const msgDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc(dedupeKey).get();
    expect(msgDoc.exists).toBe(true);
    expect(msgDoc.data()!.actorType).toBe("customer");
    expect(msgDoc.data()!.provider).toBe("meta");
  });

  test("2. resposta da Valéria (outbound) também aparece em atendimentos/{id}/mensagens, com actorType valeria", async () => {
    // PILOT_PHONE (nunca um número aleatório) — só este número está na
    // allowlist de orçamento do piloto (meta_pilot_budget_guard.ts),
    // condição real para `authorization===AUTHORIZED` e, por isso, para
    // qualquer resposta real (ou de contingência) ser de fato enviada.
    const from = PILOT_PHONE;
    const outId = uniq("wamid.OUT");
    mockFetch({ openAiOk: true, graphOk: true, graphMessageId: outId });

    await handleMetaWebhookPost(fakePostReq(msgEvent(uniq("wamid.IN"), from, "Vocês fazem placa personalizada?", 1700060100)), fakeRes() as never);

    const atendimentoId = bridge.atendimentoIdForMeta((await buildTrustedExecutionContext(PHONE_NUMBER_ID, from, null)).organizationId, PHONE_NUMBER_ID, from);
    // O doc-id da projeção é `pending_${idempotencyKey}` (nunca renomeado
    // após a confirmação — ver `recordOutboundMessageOnRealAtendimento`/
    // `markOutboundMessageDeliveryStatus`), não o id real da Meta — por
    // isso a busca é pelo campo `providerMessageId`, nunca pelo doc-id.
    const snap = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").where("providerMessageId", "==", outId).get();
    expect(snap.size).toBe(1);
    const data = snap.docs[0].data();
    expect(data.actorType).toBe("valeria");
    expect(data.deliveryStatus).toBe("sent");
  });

  test("3. assumirAtendimentoHomolog bloqueia a IA na FONTE DE VERDADE real, não só na projeção", async () => {
    const phoneNumberId = "assumir_fonte";
    const from = uniq("assumir_from");
    await adapter.persistInboundHomolog({ phoneNumberId, from, externalMessageId: uniq("wamid"), type: "text", text: "oi", mediaRef: null, contextMessageId: null, timestampMs: Date.now() } as never);

    const result = await adapter.assumirAtendimentoHomolog(phoneNumberId, from, { uid: "vend1", nome: "Vendedor Um" });
    expect(result.ok).toBe(true);

    const claim = await adapter.claimAutoSendIfIaMode(phoneNumberId, from);
    expect(claim.allowed).toBe(false); // bloqueado de verdade, nunca só um badge.

    const state = await adapter.getHomologConversaState(phoneNumberId, from);
    expect(state!.modoAtendimento).toBe("humano");
    expect(state!.assumedBy).toEqual({ uid: "vend1", nome: "Vendedor Um" });
  });

  test("4. assumirAtendimentoHomolog não sobrescreve um handoff humano já ativo (corrida)", async () => {
    const phoneNumberId = "assumir_corrida";
    const from = uniq("assumir_corrida_from");
    await adapter.setModoAtendimentoHomolog(phoneNumberId, from, "humano");

    const result = await adapter.assumirAtendimentoHomolog(phoneNumberId, from, { uid: "vend2", nome: "Vendedor Dois" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("JA_HUMANO");
  });

  test("5. resolverHomologConversa NUNCA libera a IA imediatamente — modoAtendimento permanece humano", async () => {
    const phoneNumberId = "resolver_sem_liberar";
    const from = uniq("resolver_sem_liberar_from");
    await adapter.setModoAtendimentoHomolog(phoneNumberId, from, "humano");

    const result = await adapter.resolverHomologConversa(phoneNumberId, from, { uid: "vend3", nome: "Vendedor Três" });
    expect(result.ok).toBe(true);

    const state = await adapter.getHomologConversaState(phoneNumberId, from);
    expect(state!.modoAtendimento).toBe("humano"); // nunca mudou aqui.
    expect(state!.resolvido).toBe(true);

    const claim = await adapter.claimAutoSendIfIaMode(phoneNumberId, from);
    expect(claim.allowed).toBe(false); // IA continua bloqueada até uma mensagem genuína reabrir.
  });

  test("6. mensagem genuína do cliente, após Resolver, reabre a IA (modoAtendimento volta a 'ia')", async () => {
    const phoneNumberId = "reabertura_legitima";
    const from = uniq("reabertura_legitima_from");
    await adapter.setModoAtendimentoHomolog(phoneNumberId, from, "humano");
    await adapter.resolverHomologConversa(phoneNumberId, from, { uid: "vend4", nome: "Vendedor Quatro" });

    await adapter.persistInboundHomolog({ phoneNumberId, from, externalMessageId: uniq("wamid_reab"), type: "text", text: "Oi, ainda estou aqui", mediaRef: null, contextMessageId: null, timestampMs: Date.now() } as never);

    const state = await adapter.getHomologConversaState(phoneNumberId, from);
    expect(state!.modoAtendimento).toBe("ia"); // reaberto de verdade.
    expect(state!.resolvido).toBe(false);

    const claim = await adapter.claimAutoSendIfIaMode(phoneNumberId, from);
    expect(claim.allowed).toBe(true);
  });

  test("7. trava humana permanente IMPEDE a reabertura automática, mesmo após Resolver + nova mensagem", async () => {
    const phoneNumberId = "trava_permanente";
    const from = uniq("trava_permanente_from");
    await adapter.setModoAtendimentoHomolog(phoneNumberId, from, "humano");
    await adapter.setTravaHumanaPermanenteHomolog(phoneNumberId, from, true);
    await adapter.resolverHomologConversa(phoneNumberId, from, { uid: "vend5", nome: "Vendedor Cinco" });

    await adapter.persistInboundHomolog({ phoneNumberId, from, externalMessageId: uniq("wamid_trava"), type: "text", text: "Oi de novo", mediaRef: null, contextMessageId: null, timestampMs: Date.now() } as never);

    const state = await adapter.getHomologConversaState(phoneNumberId, from);
    expect(state!.modoAtendimento).toBe("humano"); // trava permanente nunca reabre automaticamente.
  });

  test("8. resolverHomologConversa é idempotente — uma segunda chamada nunca sobrescreve resolvedBy/resolvedAt originais", async () => {
    const phoneNumberId = "resolver_idempotente";
    const from = uniq("resolver_idempotente_from");
    await adapter.setModoAtendimentoHomolog(phoneNumberId, from, "humano");

    await adapter.resolverHomologConversa(phoneNumberId, from, { uid: "vend6", nome: "Vendedor Seis" });
    const first = await adapter.getHomologConversaState(phoneNumberId, from);

    await new Promise((r) => setTimeout(r, 5));
    await adapter.resolverHomologConversa(phoneNumberId, from, { uid: "vend7", nome: "Vendedor Sete" });
    const second = await adapter.getHomologConversaState(phoneNumberId, from);

    expect(second!.resolvedBy).toEqual(first!.resolvedBy); // nunca sobrescrito pela chamada duplicada.
    expect(second!.resolvedAt).toBe(first!.resolvedAt);
  });

  test("9. syncAtendimentoProjection nunca cria o documento — só sincroniza um atendimento já resolvido pela ponte de identidade", async () => {
    await expect(bridge.syncAtendimentoProjection("atendimento_inexistente_nunca_criado", { modoAtendimento: "humano" })).resolves.toBeUndefined();
    const snap = await admin.firestore().collection("atendimentos").doc("atendimento_inexistente_nunca_criado").get();
    expect(snap.exists).toBe(false);
  });

  test("10. reprodução do atendimento real ACM branco — badge do painel reflete o handoff de material não cadastrado", async () => {
    const from = uniq("acm_branco_painel");
    await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({ authorizedTestNumbers: [PILOT_PHONE, from] }, { merge: true });

    const context = await buildTrustedExecutionContext(PHONE_NUMBER_ID, from, null);
    const identity = await bridge.resolveOrCreateIdentity(context);
    expect(identity.ok).toBe(true);
    if (!identity.ok) return;

    await adapter.setModoAtendimentoHumanoComHandoffPendente(PHONE_NUMBER_ID, from, "handoff_acm_branco_teste", "Recebi seu pedido. Vou encaminhar à equipe.");
    await bridge.syncAtendimentoProjection(identity.record.atendimentoId, { modoAtendimento: "humano", requiresHuman: true, status: "aberto" });

    const atdDoc = await admin.firestore().collection("atendimentos").doc(identity.record.atendimentoId).get();
    expect(atdDoc.data()!.modoAtendimento).toBe("humano");
    expect(atdDoc.data()!.requiresHuman).toBe(true);
  });
});
