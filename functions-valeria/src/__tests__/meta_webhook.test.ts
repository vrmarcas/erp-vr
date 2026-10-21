/**
 * meta_webhook.test.ts — Fase 2. Teste de integração do endpoint completo
 * (GET challenge + POST eventos), ponta a ponta através dos módulos reais
 * (meta_signature → meta_config → meta_event_parser → meta_idempotency →
 * meta_conversation_adapter → meta_brain_interface → meta_message_sender),
 * só com firebase-admin (Firestore) e `fetch` mockados — TESTADO COM MOCK.
 * A mesma cobertura de idempotência/concorrência/persistência também roda
 * contra o Firestore Emulator REAL em `meta_firestore_emulator.test.ts`
 * (Fase 2B — Java instalado via Homebrew, sem alterar configuração global
 * do macOS; ver relatório da Fase 2B, seção E/F).
 *
 * Cobre os cenários de ponta a ponta do checklist: 1-6 (challenge/assinatura/
 * corpo malformado), 14 (duplicado), 17 (não autorizado), 18 (canal
 * desabilitado), 25 (modo humano), e (Fase 2B) a correção de "falha de
 * processamento nunca descarta permanentemente o evento".
 */
import * as crypto from "crypto";

type FakeDocStore = Record<string, Record<string, unknown>>;
const _cols: Record<string, FakeDocStore> = {};
const collectionCallLog: string[] = [];

function colStore(name: string): FakeDocStore {
  if (!_cols[name]) _cols[name] = {};
  return _cols[name];
}

let forceNextSubcollectionSetFailure = false;

function makeFakeSubcollection(parentCol: string, parentId: string, subName: string) {
  const key = `${parentCol}/${parentId}/${subName}`;
  return {
    doc: (id: string) => ({
      set: jest.fn(async (data: unknown) => {
        if (forceNextSubcollectionSetFailure) {
          forceNextSubcollectionSetFailure = false;
          throw new Error("FIRESTORE_INDISPONIVEL_SIMULADO");
        }
        colStore(key)[id] = data as Record<string, unknown>;
      }),
      get: jest.fn(async () => ({ exists: !!colStore(key)[id], data: () => colStore(key)[id] })),
    }),
  };
}

jest.mock("firebase-admin", () => ({
  apps: [{}], // simula app já inicializado — meta_webhook.ts faz `if (!admin.apps.length) admin.initializeApp();` no load do módulo
  initializeApp: jest.fn(),
  firestore: () => ({
    collection: (name: string) => {
      collectionCallLog.push(name);
      return {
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
        add: jest.fn(async (data: unknown) => {
          const store = colStore(name);
          const id = `auto_${Object.keys(store).length}`;
          store[id] = data as Record<string, unknown>;
          return { id };
        }),
      };
    },
  }),
}));

jest.mock("firebase-functions", () => ({
  runWith: () => ({ https: { onRequest: (handler: unknown) => handler } }),
}));

import { handleMetaWebhookGet, handleMetaWebhookPost } from "../meta_webhook";

const APP_SECRET = "meta_app_secret_fase2_teste";
const VERIFY_TOKEN = "verify_token_fase2_teste";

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

function fakePostReq(payload: Record<string, unknown>, opts: { signed?: boolean; noSignature?: boolean } = {}) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signatureHeader = opts.noSignature ? undefined : opts.signed === false ? "sha256=" + "0".repeat(64) : sign(rawBody);
  return {
    method: "POST",
    rawBody,
    body: payload,
    headers: { "x-hub-signature-256": signatureHeader },
    query: {},
  } as unknown as Parameters<typeof handleMetaWebhookPost>[0];
}

function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_fase2", changes: [{ field: "messages", value }] }] };
}

beforeEach(() => {
  process.env.META_APP_SECRET = APP_SECRET;
  process.env.META_WEBHOOK_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.META_ACCESS_TOKEN = "fake_access_token";
  collectionCallLog.length = 0;
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
    throw new Error("fetch não deveria ser chamado nesta fase — nenhum envio automático real");
  });
});

function setMetaConfig(cfg: Record<string, unknown>) {
  colStore("erp_vr")["valeria_meta_config"] = cfg;
}

describe("GET — handshake de verificação", () => {
  test("challenge válido — cenário 1", async () => {
    const req = { method: "GET", query: { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "challenge123" } } as unknown as Parameters<
      typeof handleMetaWebhookGet
    >[0];
    const res = fakeRes();
    await handleMetaWebhookGet(req, res as never);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("challenge123");
  });

  test("challenge inválido (verify_token errado) — cenário 2", async () => {
    const req = { method: "GET", query: { "hub.mode": "subscribe", "hub.verify_token": "token_errado", "hub.challenge": "challenge123" } } as unknown as Parameters<
      typeof handleMetaWebhookGet
    >[0];
    const res = fakeRes();
    await handleMetaWebhookGet(req, res as never);
    expect(res.statusCode).toBe(403);
  });
});

describe("POST — assinatura", () => {
  test("assinatura válida → 200 — cenário 3", async () => {
    setMetaConfig({ provider: "disabled" }); // canal desligado nesta fase, mas a assinatura ainda deve ser aceita antes desse gate
    const req = fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [] }));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);
  });

  test("assinatura ausente → 403 — cenário 4", async () => {
    const req = fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [] }), { noSignature: true });
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(403);
  });

  test("assinatura incorreta → 403 — cenário 5", async () => {
    const req = fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [] }), { signed: false });
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(403);
  });

  test("corpo malformado (JSON não é o formato da Meta) → 200, nunca derruba o processo — cenário 6", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: [], authorizedTestNumbers: [] });
    const req = fakePostReq({ foo: "bar" });
    const res = fakeRes();
    await expect(handleMetaWebhookPost(req, res as never)).resolves.not.toThrow();
    expect(res.statusCode).toBe(200);
  });
});

describe("POST — canal desabilitado (kill switch) — cenário 18", () => {
  test("provider:'disabled' → responde 200 e NUNCA toca em coleções de evento/conversa (nem reserva idempotência)", async () => {
    setMetaConfig({ provider: "disabled" });
    const req = fakePostReq(
      wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.OFF1", from: "556299990000", timestamp: "1700000000", type: "text", text: { body: "oi" } }] })
    );
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);
    expect(collectionCallLog).not.toContain("valeria_meta_webhook_events");
    expect(collectionCallLog).not.toContain("valeria_meta_homolog_conversas");
  });
});

describe("POST — número/phone_number_id não autorizado — cenário 17", () => {
  test("remetente fora da allowlist de homologação → persiste só em rejeitados, nunca em homolog_conversas", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: ["999"], authorizedTestNumbers: ["556200000000"] });
    const req = fakePostReq(
      wrap({ metadata: { phone_number_id: "999" }, messages: [{ id: "wamid.UNAUTH1", from: "556299990000", timestamp: "1700000001", type: "text", text: { body: "oi" } }] })
    );
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);
    expect(collectionCallLog).toContain("valeria_meta_homolog_rejeitados");
    expect(colStore("valeria_meta_homolog_conversas")["999__556299990000"]).toBeUndefined();
  });
});

describe("POST — evento duplicado — cenário 14", () => {
  test("o mesmo wamid enviado duas vezes só é persistido uma vez", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: ["1"], authorizedTestNumbers: ["556299990001"] });
    const payload = wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.DUPWH1", from: "556299990001", timestamp: "1700000002", type: "text", text: { body: "oi" } }] });

    const res1 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res1 as never);
    const res2 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res2 as never);

    expect(res1.statusCode).toBe(200);
    expect(res2.statusCode).toBe(200);
    const msgs = colStore("valeria_meta_homolog_conversas/1__556299990001/mensagens");
    expect(Object.keys(msgs).filter((k) => k === "wamid.DUPWH1")).toHaveLength(1);
  });
});

describe("POST — mensagem de texto autorizada é persistida em homologação — caminho feliz completo", () => {
  test("mensagem autorizada → conversa de homologação criada com a mensagem", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: ["1"], authorizedTestNumbers: ["556299990002"] });
    const req = fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.HAPPY1", from: "556299990002", timestamp: "1700000003", type: "text", text: { body: "quero orçamento" } }] }));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);
    const conv = colStore("valeria_meta_homolog_conversas")["1__556299990002"];
    expect(conv).toBeDefined();
    const msgs = colStore("valeria_meta_homolog_conversas/1__556299990002/mensagens");
    expect((msgs["wamid.HAPPY1"] as Record<string, unknown>).text).toBe("quero orçamento");
  });

  test("autoSendEnabled=false (padrão) → NoOpBrain/sender nunca são acionados a ponto de chamar fetch", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: ["1"], authorizedTestNumbers: ["556299990003"] });
    const req = fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.NOSEND1", from: "556299990003", timestamp: "1700000004", type: "text", text: { body: "oi" } }] }));
    await handleMetaWebhookPost(req, fakeRes() as never);
    expect((global as unknown as { fetch: jest.Mock }).fetch).not.toHaveBeenCalled();
  });
});

describe("POST — modo humano bloqueia resposta automática — cenário 25", () => {
  test("conversa marcada modoAtendimento:'humano' → mesmo com autoSendEnabled:true, nunca chama fetch (sender)", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: true, authorizedPhoneNumberIds: ["1"], authorizedTestNumbers: ["556299990004"] });
    // primeira mensagem cria a conversa
    await handleMetaWebhookPost(
      fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.HUM1", from: "556299990004", timestamp: "1700000005", type: "text", text: { body: "oi" } }] })),
      fakeRes() as never
    );
    // marca modo humano (simula um operador assumindo o atendimento)
    colStore("valeria_meta_homolog_conversas")["1__556299990004"] = {
      ...colStore("valeria_meta_homolog_conversas")["1__556299990004"],
      modoAtendimento: "humano",
    };

    await handleMetaWebhookPost(
      fakePostReq(wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.HUM2", from: "556299990004", timestamp: "1700000006", type: "text", text: { body: "ainda aqui?" } }] })),
      fakeRes() as never
    );

    expect((global as unknown as { fetch: jest.Mock }).fetch).not.toHaveBeenCalled();
  });
});

describe("POST — falha de I/O durante o processamento NUNCA descarta o evento permanentemente (Fase 2B, achado da auditoria da seção 7)", () => {
  test("1ª entrega falha (Firestore indisponível simulado) → 500 e reserva liberada; reenvio da MESMA mensagem (mesmo wamid) é reprocessado com sucesso, não descartado como duplicado", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: ["1"], authorizedTestNumbers: ["556299990006"] });
    const payload = wrap({ metadata: { phone_number_id: "1" }, messages: [{ id: "wamid.FAILRETRY1", from: "556299990006", timestamp: "1700000008", type: "text", text: { body: "oi" } }] });

    forceNextSubcollectionSetFailure = true;
    const res1 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res1 as never);
    expect(res1.statusCode).toBe(500); // nunca um 200 enganoso quando a persistência falhou de verdade

    // a mensagem NÃO foi persistida na 1ª tentativa
    const msgsAfterFail = colStore("valeria_meta_homolog_conversas/1__556299990006/mensagens");
    expect(msgsAfterFail["wamid.FAILRETRY1"]).toBeUndefined();

    // reenvio da Meta (mesmo payload, mesmo wamid) — desta vez sem falha simulada
    const res2 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res2 as never);
    expect(res2.statusCode).toBe(200);

    const msgsAfterRetry = colStore("valeria_meta_homolog_conversas/1__556299990006/mensagens");
    expect(msgsAfterRetry["wamid.FAILRETRY1"]).toBeDefined(); // reprocessado de verdade, não descartado como duplicado
  });
});

describe("POST — status (delivered/read/failed) nunca cria conversa de homologação", () => {
  test("evento de status isolado é persistido em valeria_meta_homolog_status, nunca em homolog_conversas", async () => {
    setMetaConfig({ provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: ["1"], authorizedTestNumbers: [] });
    const req = fakePostReq(wrap({ metadata: { phone_number_id: "1" }, statuses: [{ id: "wamid.STATUSWH1", status: "delivered", timestamp: "1700000007", recipient_id: "556299990005" }] }));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);
    expect(collectionCallLog).toContain("valeria_meta_homolog_status");
    expect(colStore("valeria_meta_homolog_conversas")["1__556299990005"]).toBeUndefined();
  });
});
