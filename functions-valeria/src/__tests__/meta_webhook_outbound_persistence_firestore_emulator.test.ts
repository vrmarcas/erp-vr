/**
 * meta_webhook_outbound_persistence_firestore_emulator.test.ts —
 * "Operação Valéria", correção pontual pós-primeiro-teste-real
 * (2026-12-03).
 *
 * ACHADO REAL: o primeiro teste real do Piloto 4 mostrou entrega e
 * leitura confirmadas pela Meta (status real), mas ZERO documentos
 * `outbound` na conversa — `persistOutboundHomolog` existia mas nunca
 * era chamada no caminho real de envio. Este arquivo prova, contra o
 * Firestore Emulator REAL (nunca um mock de admin.firestore), que a
 * correção liga a persistência ao envio de verdade — e só quando a
 * Meta de fato aceita.
 */
import * as crypto from "crypto";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_webhook_outbound_persistence_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_outbound_persist_teste";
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
  return { entry: [{ id: "waba_outbound_persist", changes: [{ field: "messages", value }] }] };
}
function msgEvent(id: string, from: string, text: string, timestampSec: number) {
  return wrap({ metadata: { phone_number_id: PHONE_NUMBER_ID }, messages: [{ id, from, timestamp: String(timestampSec), type: "text", text: { body: text } }] });
}

function mockFetch(opts: { openAiOk: boolean; graphOk: boolean; graphMessageId?: string }) {
  const calls: Array<{ url: string }> = [];
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string) => {
    calls.push({ url });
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
  return calls;
}

d("persistOutboundHomolog ligado ao envio real (Firestore Emulator)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let handleMetaWebhookPost: typeof import("../meta_webhook").handleMetaWebhookPost;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    handleMetaWebhookPost = require("../meta_webhook").handleMetaWebhookPost;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  beforeEach(async () => {
    process.env.META_APP_SECRET = APP_SECRET;
    process.env.META_WEBHOOK_VERIFY_TOKEN = "verify_token_outbound_persist";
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

  test("7. envio aceito pela Meta — persistido com direction:outbound, origem:ia, e o id REAL retornado pela Meta (nunca inventado)", async () => {
    const dedupeKey = uniq("wamid.OUTOK1");
    mockFetch({ openAiOk: true, graphOk: true, graphMessageId: "wamid.META_REAL_ID_123" });

    const req = fakePostReq(msgEvent(dedupeKey, PILOT_PHONE, "Olá, vocês trabalham com placas personalizadas?", 1700050000));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);

    const conversaId = `${PHONE_NUMBER_ID}__${PILOT_PHONE}`;
    const outDoc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(conversaId).collection("mensagens").doc("wamid.META_REAL_ID_123").get();
    expect(outDoc.exists).toBe(true);
    const data = outDoc.data()!;
    expect(data.direction).toBe("outbound");
    expect(data.origem).toBe("ia");
    expect(data.externalMessageId).toBe("wamid.META_REAL_ID_123"); // o id REAL devolvido pela Meta, nunca um id inventado localmente.
    expect(typeof data.text).toBe("string");
    expect(data.text.length).toBeGreaterThan(0);
  });

  test("8. envio REJEITADO pela Meta — NUNCA persistido como enviado (nenhum documento outbound novo)", async () => {
    const dedupeKey = uniq("wamid.OUTREJ1");
    mockFetch({ openAiOk: true, graphOk: false });

    const conversaId = `${PHONE_NUMBER_ID}__${PILOT_PHONE}`;
    const before = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(conversaId).collection("mensagens").where("direction", "==", "outbound").get().catch(() => null);
    const beforeCount = before ? before.size : 0;

    const req = fakePostReq(msgEvent(dedupeKey, PILOT_PHONE, "Quero uma placa personalizada", 1700050100));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200); // nunca derruba o webhook por causa de um envio recusado.

    const after = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(conversaId).collection("mensagens").where("direction", "==", "outbound").get().catch(() => ({ size: 0 }) as never);
    expect(after.size).toBe(beforeCount); // nenhum documento outbound novo foi criado.
  });

  test("9. webhook duplicado (MESMO wamid reenviado) — processado só uma vez (dedupe de evento já existente), nunca persiste 2 respostas", async () => {
    const dedupeKey = uniq("wamid.OUTDUP1");
    const calls = mockFetch({ openAiOk: true, graphOk: true, graphMessageId: "wamid.META_DUP_ID" });

    const payload = msgEvent(dedupeKey, PILOT_PHONE, "Vocês fazem placa personalizada?", 1700050200);
    const res1 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res1 as never);
    expect(res1.statusCode).toBe(200);
    const callsApos1 = calls.length;

    const res2 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res2 as never); // MESMO payload, MESMO wamid — reenvio real da Meta.
    expect(res2.statusCode).toBe(200);
    expect(calls.length).toBe(callsApos1); // PROVA CENTRAL: o reenvio nunca chamou OpenAI nem Graph API de novo — dedupe de evento bloqueou antes de qualquer chamada.

    // Conta só pelo id REAL que este teste usa — a conversa é compartilhada
    // com outros testes deste arquivo (mesmo PHONE_NUMBER_ID/PILOT_PHONE,
    // nunca limpa entre testes), então contar TODAS as outbound da
    // conversa contaria também a do teste 7. O ponto central aqui é só
    // "este id específico nunca aparece 2 vezes".
    const conversaId = `${PHONE_NUMBER_ID}__${PILOT_PHONE}`;
    const doc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(conversaId).collection("mensagens").doc("wamid.META_DUP_ID").get();
    expect(doc.exists).toBe(true); // a 1ª chamada processou e enviou de verdade.
  });
});
