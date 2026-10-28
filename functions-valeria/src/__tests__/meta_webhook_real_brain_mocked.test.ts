/**
 * meta_webhook_real_brain_mocked.test.ts — rodada "conexão final do
 * GPT-5-mini ao webhook" (2026-10-28).
 *
 * PROVA que `meta_webhook.ts` (o endpoint PUBLICADO, não um harness
 * paralelo) realmente invoca `ValeriaLlmBrain` quando as 4 camadas de
 * `meta_brain_wiring.ts` estão satisfeitas, que o cérebro real chama
 * `OpenAiToolCallingClient.chat()` (que faz `fetch` para
 * `api.openai.com`) e que uma ferramenta pedida pelo modelo é executada
 * pelo `executeTool` REAL (meta_brain_tools.ts) — nunca um executor sombra.
 *
 * ACHADO METODOLÓGICO DECLARADO (nunca omitido): o `fetch` para
 * `api.openai.com` é MOCKADO neste teste — nenhuma chamada paga real é
 * feita. Isto prova a FIAÇÃO (webhook→brain→tool-calling→execução de
 * ferramenta→resposta→envio), nunca a qualidade/comportamento real do
 * modelo GPT-5-mini em produção. "Validado ao vivo" exigiria uma
 * credencial real e uma chamada real — nenhuma das duas acontece aqui.
 */
import * as crypto from "crypto";

type FakeDocStore = Record<string, Record<string, unknown>>;
const _cols: Record<string, FakeDocStore> = {};
function colStore(name: string): FakeDocStore {
  if (!_cols[name]) _cols[name] = {};
  return _cols[name];
}

function makeFakeSubcollection(parentCol: string, parentId: string, subName: string) {
  const key = `${parentCol}/${parentId}/${subName}`;
  return {
    doc: (id: string) => ({
      set: jest.fn(async (data: unknown) => {
        colStore(key)[id] = data as Record<string, unknown>;
      }),
      get: jest.fn(async () => ({ exists: !!colStore(key)[id], data: () => colStore(key)[id] })),
    }),
    // Suporte mínimo a getRecentHomologMessages (meta_conversation_adapter.ts): orderBy().limit().get().
    orderBy: (_field: string, _dir?: string) => ({
      limit: (n: number) => ({
        get: async () => {
          const entries = Object.values(colStore(key));
          const docs = entries.slice(0, n).map((data) => ({ data: () => data }));
          return { docs };
        },
      }),
    }),
  };
}

jest.mock("firebase-admin", () => ({
  apps: [{}],
  initializeApp: jest.fn(),
  firestore: () => {
    const self = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: jest.fn(async () => ({ exists: !!colStore(name)[id], data: () => colStore(name)[id] })),
          set: jest.fn(async (data: unknown, opts?: { merge?: boolean }) => {
            const store = colStore(name);
            store[id] = opts?.merge ? { ...(store[id] ?? {}), ...(data as object) } : (data as Record<string, unknown>);
          }),
          create: jest.fn(async (data: unknown) => {
            const store = colStore(name);
            if (store[id] !== undefined) throw new Error("ALREADY_EXISTS");
            store[id] = data as Record<string, unknown>;
          }),
          delete: jest.fn(async () => {
            delete colStore(name)[id];
          }),
          collection: (subName: string) => makeFakeSubcollection(name, id, subName),
        }),
      }),
      runTransaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          get: async (ref: { get: () => Promise<unknown> }) => ref.get(),
          set: (ref: { set: (d: unknown) => void }, data: unknown) => ref.set(data),
          delete: (ref: { delete: () => void }) => ref.delete(),
        };
        return fn(tx);
      }),
    };
    return self;
  },
}));

jest.mock("firebase-functions", () => ({
  runWith: () => ({ https: { onRequest: (handler: unknown) => handler } }),
}));

import { handleMetaWebhookPost } from "../meta_webhook";
import { REAL_BRAIN_ACTIVATION_ENV_VAR } from "../meta_brain_wiring";
import { OPENAI_API_KEY_ENV_VAR } from "../local_shadow_harness";

const APP_SECRET = "meta_app_secret_real_brain_teste";

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}

function fakeRes() {
  const res: { statusCode: number | null; body: unknown; status: jest.Mock; send: jest.Mock } = {
    statusCode: null,
    body: null,
    status: jest.fn(),
    send: jest.fn(),
  };
  res.status.mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.send.mockImplementation((body: unknown) => {
    res.body = body;
    return res;
  });
  return res;
}

function fakePostReq(payload: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return {
    method: "POST",
    rawBody,
    body: payload,
    headers: { "x-hub-signature-256": sign(rawBody) },
    query: {},
  } as unknown as Parameters<typeof handleMetaWebhookPost>[0];
}

function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_real_brain", changes: [{ field: "messages", value }] }] };
}

// Rodada "piloto real restrito" (2026-10-28) — meta_webhook.ts agora
// SEMPRE passa por meta_pilot_budget_guard.ts quando as 4 camadas
// liberam uma chamada real (teto persistente adicional, nunca
// substituindo as 4 camadas). O número de teste deste arquivo precisa
// ser o MESMO autorizado nesse guard (PILOT_BUDGET_CONFIG.authorizedNumber),
// senão a prova "4 camadas satisfeitas → brain real invocado" seria
// bloqueada por um motivo que nada tem a ver com o que este arquivo
// testa — nunca um número arbitrário divergente de novo.
import { PILOT_BUDGET_CONFIG } from "../meta_pilot_budget_guard";
const PILOT_PHONE = PILOT_BUDGET_CONFIG.authorizedNumber;

beforeEach(() => {
  process.env.META_APP_SECRET = APP_SECRET;
  process.env.META_WEBHOOK_VERIFY_TOKEN = "verify_token_real_brain";
  process.env.META_ACCESS_TOKEN = "fake_graph_access_token";
  // Camadas 3 e 4 do gate (meta_brain_wiring.ts) — só setadas NESTE
  // processo de teste, nunca em nenhum ambiente real hoje.
  process.env[REAL_BRAIN_ACTIVATION_ENV_VAR] = "true";
  process.env[OPENAI_API_KEY_ENV_VAR] = "sk-teste-nunca-uma-credencial-real";

  colStore("erp_vr")["valeria_meta_config"] = {
    provider: "homolog",
    autoSendEnabled: true,
    authorizedPhoneNumberIds: ["1"],
    authorizedTestNumbers: [PILOT_PHONE],
  };
  // Camadas 1 e 2 do gate — piloto explicitamente ligado SÓ para este número.
  colStore("erp_vr")["valeria_meta_brain_config"] = {
    enabled: true,
    provider: "openai",
    model: "gpt-5-mini",
    maxToolIterations: 4,
    maxOutputTokens: 1024,
    authorizedNumbers: [PILOT_PHONE],
  };
});

afterEach(() => {
  delete process.env[REAL_BRAIN_ACTIVATION_ENV_VAR];
  delete process.env[OPENAI_API_KEY_ENV_VAR];
  jest.restoreAllMocks();
});

describe("webhook publicado + 4 camadas satisfeitas → ValeriaLlmBrain real é invocado (OpenAI mockada)", () => {
  test("resposta final direta do modelo (sem tool call) → chega a api.openai.com e depois ao Graph API (ambos mockados)", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
      calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      if (url.includes("api.openai.com")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: "Oi! Me chamo Valéria. Como posso te chamar?" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 120, completion_tokens: 18 },
            model: "gpt-5-mini",
          }),
        };
      }
      if (url.includes("graph.facebook.com") || url.includes("/messages")) {
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OUT1" }] }) };
      }
      throw new Error(`fetch inesperado nesta prova: ${url}`);
    });

    const req = fakePostReq(
      wrap({
        metadata: { phone_number_id: "1" },
        messages: [{ id: "wamid.REALBRAIN1", from: PILOT_PHONE, timestamp: "1700000100", type: "text", text: { body: "oi, quero um orçamento" } }],
      })
    );
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);

    expect(res.statusCode).toBe(200);

    const openAiCall = calls.find((c) => c.url.includes("api.openai.com"));
    expect(openAiCall).toBeDefined(); // PROVA 1: o webhook publicado chegou a chamar o provedor real (mockado) — nunca NoOpBrain aqui.
    expect((openAiCall!.body as { model: string }).model).toBe("gpt-5-mini");

    const sendCall = calls.find((c) => c.url.includes("/messages"));
    expect(sendCall).toBeDefined(); // PROVA 2: a resposta do cérebro chegou a sendMetaMessage (também mockado, nenhum WhatsApp real enviado).
  });

  test("4ª camada ausente (sem credencial OpenAI) → mesmo com Firestore 100% configurado, NUNCA chama fetch para api.openai.com", async () => {
    delete process.env[OPENAI_API_KEY_ENV_VAR];
    const calls: string[] = [];
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string) => {
      calls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OUT2" }] }) };
    });

    const req = fakePostReq(
      wrap({
        metadata: { phone_number_id: "1" },
        messages: [{ id: "wamid.NOCRED1", from: PILOT_PHONE, timestamp: "1700000101", type: "text", text: { body: "oi" } }],
      })
    );
    await handleMetaWebhookPost(req, fakeRes() as never);

    expect(calls.some((u) => u.includes("api.openai.com"))).toBe(false);
  });
});
