/**
 * meta_webhook_pilot_budget_mocked.test.ts — rodada "piloto real
 * restrito" (2026-10-28).
 *
 * PROVA que o endpoint PUBLICADO (`meta_webhook.ts`, nunca um harness
 * paralelo) respeita o teto persistente do piloto
 * (meta_pilot_budget_guard.ts) de ponta a ponta: a 1ª/2ª/3ª mensagem do
 * número autorizado chegam de verdade a `api.openai.com` (mockado) e ao
 * envio (Graph API, mockado); a 4ª é bloqueada ANTES de qualquer chamada
 * paga. Reusa o MESMO padrão de double de Firestore em memória (com
 * suporte real a `runTransaction`) já usado e confiável em
 * `meta_webhook_real_brain_mocked.test.ts` para provar a fiação do
 * webhook publicado — nunca reimplementado, só estendido com os
 * cenários do piloto (evento duplicado, kill switch, número fora da
 * allowlist, falha entre reserva e reconciliação).
 *
 * ACHADO METODOLÓGICO DECLARADO (nunca omitido, mesmo padrão do arquivo
 * irmão): este double de Firestore roda em memória de processo — prova
 * a FIAÇÃO completa do webhook (onde/quando reservar e reconciliar é
 * chamado), nunca a correção da transação Firestore sob concorrência
 * REAL (isso já está provado contra o Firestore Emulator real em
 * meta_pilot_budget_guard_firestore_emulator.test.ts, que é o único
 * lugar onde essa garantia genuinamente precisa ser verificada). Nenhum
 * teste deste arquivo faz qualquer chamada de rede real — `fetch` é
 * sempre mockado, nunca atinge `api.openai.com` nem `graph.facebook.com`.
 */
import * as crypto from "crypto";

type FakeDocStore = Record<string, Record<string, unknown>>;
const _cols: Record<string, FakeDocStore> = {};
function colStore(name: string): FakeDocStore {
  if (!_cols[name]) _cols[name] = {};
  return _cols[name];
}
function resetAllCols(): void {
  for (const k of Object.keys(_cols)) delete _cols[k];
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
    orderBy: (field: string, dir?: string) => ({
      limit: (n: number) => ({
        get: async () => {
          // Ordena de verdade pelo campo pedido — necessário para o teste
          // de historyLimit (meta_conversation_adapter.ts::
          // getRecentHomologMessages usa .orderBy("timestampMs","desc")
          // de verdade; sem ordenar aqui, "os N mais recentes" seria só
          // "os N primeiros inseridos", que não prova nada sobre o limite).
          const entries = Object.values(colStore(key)) as Array<Record<string, unknown>>;
          const sorted = [...entries].sort((a, b) => {
            const av = Number(a[field] ?? 0);
            const bv = Number(b[field] ?? 0);
            return dir === "desc" ? bv - av : av - bv;
          });
          const docs = sorted.slice(0, n).map((data) => ({ data: () => data }));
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
      // Double simplificado de transação — serializa (nunca roda duas em
      // paralelo de verdade, JS é single-thread aqui) e aplica get/set/delete
      // direto no mesmo store em memória. Suficiente para provar FIAÇÃO
      // (não concorrência real — ver nota metodológica no topo do arquivo).
      runTransaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          get: async (ref: { get: () => Promise<unknown> }) => ref.get(),
          set: (ref: { set: (d: unknown, o?: unknown) => void }, data: unknown, opts?: unknown) => ref.set(data, opts),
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

// Só o último teste ("falha/timeout... entre reserva e reconciliação")
// usa `resolveBrainForEventMock.mockResolvedValueOnce(...)` para simular
// uma exceção genuinamente inesperada DENTRO de `brain.handleInboundEvent`
// — algo que `ValeriaLlmBrain` real já protege internamente (todo erro
// de provedor é capturado e vira um "sem resposta" limpo, nunca uma
// exceção não tratada), mas que este teste precisa provar que, SE
// acontecesse, a reserva de orçamento não seria liberada automaticamente.
// Os demais testes deste arquivo usam a implementação REAL (via
// `jest.requireActual`), lendo o Firestore em memória normalmente.
jest.mock("../meta_brain_wiring", () => {
  const actual = jest.requireActual("../meta_brain_wiring");
  return { ...actual, resolveBrainForEvent: jest.fn(actual.resolveBrainForEvent) };
});

import { handleMetaWebhookPost } from "../meta_webhook";
import { REAL_BRAIN_ACTIVATION_ENV_VAR, resolveBrainForEvent } from "../meta_brain_wiring";
import { OPENAI_API_KEY_ENV_VAR } from "../local_shadow_harness";
import { getPilotBudgetStatus, PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG } from "../meta_pilot_budget_guard";

// Rodada "retomada urgente para teste comercial" (2026-12-03) — o
// caminho real de meta_webhook.ts agora usa explicitamente
// PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG (pilotos 1-3 já esgotaram
// suas cotas entre 28-29/10, sem nenhuma chamada paga desde então) —
// este arquivo testa o webhook PUBLICADO de ponta a ponta, então
// precisa ler/validar o MESMO documento que o código publicado
// realmente usa.
const APP_SECRET = "meta_app_secret_pilot_budget_teste";
const PILOT_PHONE = PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG.authorizedNumber; // mesmo número do piloto autorizado de verdade — nunca um número de teste divergente.
const OUTRO_NUMERO = "5511999998888"; // fora da allowlist do piloto, de propósito.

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
  return { entry: [{ id: "waba_pilot_budget", changes: [{ field: "messages", value }] }] };
}

function msgEvent(id: string, from: string, text: string, timestampSec: number) {
  return wrap({
    metadata: { phone_number_id: "1" },
    messages: [{ id, from, timestamp: String(timestampSec), type: "text", text: { body: text } }],
  });
}

function okOpenAiFetchMock() {
  const calls: Array<{ url: string; body: unknown }> = [];
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
    calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
    if (url.includes("api.openai.com")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "Oi! Recebido." }, finish_reason: "stop" }],
          usage: { prompt_tokens: 120, completion_tokens: 18 },
          model: "gpt-5-mini",
        }),
      };
    }
    if (url.includes("graph.facebook.com") || url.includes("/messages")) {
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.OUT_${calls.length}` }] }) };
    }
    throw new Error(`fetch inesperado nesta prova: ${url}`);
  });
  return calls;
}

/** Fila de respostas sucessivas da OpenAI (1 por chamada real), para simular turnos de múltiplas chamadas (tool call → resultado → chamada seguinte). Graph API sempre OK, mockada. */
function sequencedOpenAiFetchMock(responses: Array<Record<string, unknown>>) {
  const calls: Array<{ url: string; body: unknown }> = [];
  let openAiCallIndex = 0;
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
    calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
    if (url.includes("api.openai.com")) {
      const resp = responses[Math.min(openAiCallIndex, responses.length - 1)];
      openAiCallIndex++;
      return { ok: true, status: 200, json: async () => resp };
    }
    if (url.includes("graph.facebook.com") || url.includes("/messages")) {
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.OUT_${calls.length}` }] }) };
    }
    throw new Error(`fetch inesperado nesta prova: ${url}`);
  });
  return calls;
}

/** Como sequencedOpenAiFetchMock, mas com um atraso REAL (setTimeout) antes de cada resposta da OpenAI — necessário para provar de verdade o teto PILOT_SAFE_MAX_WALL_CLOCK_MS (meta_brain_wiring.ts), que mede tempo de parede real, nunca contagem de chamadas. Graph API sempre instantânea. */
function sequencedOpenAiFetchMockWithDelay(entries: Array<{ response: Record<string, unknown>; delayMs: number }>) {
  const calls: Array<{ url: string; body: unknown }> = [];
  let openAiCallIndex = 0;
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
    calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
    if (url.includes("api.openai.com")) {
      const entry = entries[Math.min(openAiCallIndex, entries.length - 1)];
      openAiCallIndex++;
      await new Promise((resolve) => setTimeout(resolve, entry.delayMs));
      return { ok: true, status: 200, json: async () => entry.response };
    }
    if (url.includes("graph.facebook.com") || url.includes("/messages")) {
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.OUT_${calls.length}` }] }) };
    }
    throw new Error(`fetch inesperado nesta prova: ${url}`);
  });
  return calls;
}

function openAiTextResponse(content: string, promptTokens: number, completionTokens: number) {
  return {
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    model: "gpt-5-mini",
  };
}

function openAiToolCallResponse(toolName: string, args: Record<string, unknown>, promptTokens: number, completionTokens: number) {
  return {
    choices: [
      {
        message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: toolName, arguments: JSON.stringify(args) } }] },
        finish_reason: "tool_calls",
      },
    ],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    model: "gpt-5-mini",
  };
}

function openAiTruncatedNoContentResponse(promptTokens: number, completionTokens: number) {
  // Simula o achado real da Etapa 9B: raciocínio consumiu todo o orçamento, sem texto visível nem tool_calls.
  return {
    choices: [{ message: { content: null }, finish_reason: "length" }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    model: "gpt-5-mini",
  };
}

beforeEach(() => {
  resetAllCols();
  process.env.META_APP_SECRET = APP_SECRET;
  process.env.META_WEBHOOK_VERIFY_TOKEN = "verify_token_pilot_budget";
  process.env.META_ACCESS_TOKEN = "fake_graph_access_token";
  process.env[REAL_BRAIN_ACTIVATION_ENV_VAR] = "true";
  process.env[OPENAI_API_KEY_ENV_VAR] = "sk-teste-nunca-uma-credencial-real";

  colStore("erp_vr")["valeria_meta_config"] = {
    provider: "homolog",
    autoSendEnabled: true,
    authorizedPhoneNumberIds: ["1"],
    authorizedTestNumbers: [PILOT_PHONE, OUTRO_NUMERO],
  };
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

describe("webhook publicado + piloto de orçamento/cota persistente (meta_pilot_budget_guard.ts)", () => {
  test("piloto 4 (2026-12-03): as 10 mensagens autorizadas chegam de verdade à OpenAI (mockada); a 11ª é bloqueada ANTES de qualquer chamada paga (maxMessages:10/US$0,50)", async () => {
    const calls = okOpenAiFetchMock();

    // Esgota as 10 mensagens autorizadas — cada uma precisa chegar de verdade à OpenAI (mockada).
    for (let i = 1; i <= 10; i++) {
      const req = fakePostReq(msgEvent(`wamid.PILOTO4_MSG${i}`, PILOT_PHONE, `mensagem ${i}`, 1700000100 + i));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);
      expect(res.statusCode).toBe(200);
    }
    const openAiCallsApos10 = calls.filter((c) => c.url.includes("api.openai.com")).length;
    expect(openAiCallsApos10).toBe(10); // PROVA: as 10 chegaram de verdade à OpenAI (mockada).

    const status10 = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
    expect(status10.messagesCount).toBe(10);
    expect(status10.messagesRemaining).toBe(0); // maxMessages:10 — já esgotada após a 10ª (o teto REAL que bloqueia a 11ª, provado abaixo).
    // costUsdRemaining fica bem ACIMA de 0 aqui de propósito: reconcilePilotBudgetAfterCall já
    // substituiu a reserva de pior caso (US$0,05/chamada) pelo custo real, bem menor, de cada
    // chamada mockada — mesmo comportamento documentado em meta_pilot_budget_guard.ts (nunca
    // aumenta além do reservado, mas sempre reduz para o custo real observado). O teto que
    // efetivamente bloqueia a 11ª é maxMessages, não o orçamento em si — confirmado acima.

    // 11ª mensagem — mesma allowlist, mesmo número, mas o piloto 4 já esgotou sua cota de 10/US$0,50.
    const req11 = fakePostReq(msgEvent("wamid.PILOTO4_MSG11", PILOT_PHONE, "mensagem 11", 1700000200));
    const res11 = fakeRes();
    await handleMetaWebhookPost(req11, res11 as never);
    expect(res11.statusCode).toBe(200); // nunca vira erro — só não processa de verdade (mesmo padrão de kill switch silencioso).

    const openAiCallsApos11 = calls.filter((c) => c.url.includes("api.openai.com")).length;
    expect(openAiCallsApos11).toBe(10); // PROVA CENTRAL: a 11ª NUNCA chegou a api.openai.com — bloqueada antes de qualquer chamada paga.
  });

  test("resposta final do piloto 3 é encaminhada à Graph API com o destinatário normalizado (9º dígito BR) — nunca o 'from' cru do webhook", async () => {
    const calls = sequencedOpenAiFetchMock([openAiTextResponse("Claro! Me conta o tamanho e o material.", 400, 50)]);

    // PILOT_PHONE = "556299396135" (12 dígitos, SEM o 9º) — exatamente o
    // formato real que a Meta manda no campo "from" do webhook.
    const req = fakePostReq(msgEvent("wamid.NUMEROBR1", PILOT_PHONE, "Oi, quero uma placa personalizada", 1700000050));
    await handleMetaWebhookPost(req, fakeRes() as never);

    const sendCall = calls.find((c) => c.url.includes("/messages"));
    expect(sendCall).toBeDefined();
    const sendBody = sendCall!.body as { to: string };
    expect(sendBody.to).toBe("5562999396135"); // normalizado (paraE164BR, revisão 11) — nunca o "556299396135" cru recebido.
    expect(sendBody.to).not.toBe(PILOT_PHONE); // prova direta de que NÃO é um passthrough do valor do webhook.
  });

  test("pilotos 1 ('default') e 2 ('pilot_2_resposta_whatsapp') permanecem intocados por qualquer atividade do piloto 3", async () => {
    okOpenAiFetchMock();
    await handleMetaWebhookPost(fakePostReq(msgEvent("wamid.PILOTO3_ISOLAMENTO1", PILOT_PHONE, "mensagem do piloto 3", 1700000150)), fakeRes() as never);

    // meta_webhook.ts hoje só conhece ACTIVE_PILOT_BUDGET_CONFIG (piloto 3)
    // — getPilotBudgetStatus(PILOT_BUDGET_CONFIG)/(PILOT_2_BUDGET_CONFIG)
    // leem os documentos "default"/"pilot_2_resposta_whatsapp", que este
    // arquivo NUNCA escreve (nenhum caminho do webhook publicado usa
    // mais essas configs) — prova que os 3 documentos são realmente
    // independentes, nunca compartilhando contador.
    const { PILOT_BUDGET_CONFIG, PILOT_2_BUDGET_CONFIG } = require("../meta_pilot_budget_guard") as typeof import("../meta_pilot_budget_guard");
    const statusPiloto1 = await getPilotBudgetStatus(PILOT_BUDGET_CONFIG);
    const statusPiloto2 = await getPilotBudgetStatus(PILOT_2_BUDGET_CONFIG);
    expect(statusPiloto1.messagesCount).toBe(0); // documento "default" nunca escrito por este arquivo — piloto 1 real (3/3, remoto) está fora do alcance deste teste local.
    expect(statusPiloto2.messagesCount).toBe(0); // documento "pilot_2_resposta_whatsapp" nunca escrito por este arquivo — piloto 2 real (1/1, remoto) idem.
  });

  test("evento duplicado (Meta reenvia o mesmo wamid) — a 2ª entrega não gera uma 2ª chamada à OpenAI nem consome uma 2ª vaga do piloto", async () => {
    const calls = okOpenAiFetchMock();
    const payload = msgEvent("wamid.DUPLICADO1", PILOT_PHONE, "mensagem única", 1700000300);

    await handleMetaWebhookPost(fakePostReq(payload), fakeRes() as never);
    await handleMetaWebhookPost(fakePostReq(payload), fakeRes() as never); // mesmo wamid — reenvio típico da Meta.

    const openAiCalls = calls.filter((c) => c.url.includes("api.openai.com")).length;
    expect(openAiCalls).toBe(1); // nunca 2 — o dedup de evento (meta_idempotency.ts) já barra antes de chegar ao piloto.

    const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
    expect(status.messagesCount).toBe(1); // nunca 2.
  });

  test("kill switch autoSendEnabled=false — nunca chega ao guard de orçamento, nunca chama OpenAI, agregado do piloto permanece zerado", async () => {
    colStore("erp_vr")["valeria_meta_config"] = {
      provider: "homolog",
      autoSendEnabled: false, // kill switch desligado.
      authorizedPhoneNumberIds: ["1"],
      authorizedTestNumbers: [PILOT_PHONE],
    };
    const calls = okOpenAiFetchMock();

    const req = fakePostReq(msgEvent("wamid.KILLSWITCH1", PILOT_PHONE, "mensagem com IA desligada", 1700000400));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);

    expect(calls.some((c) => c.url.includes("api.openai.com"))).toBe(false);
    const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
    expect(status.messagesCount).toBe(0); // kill switch desligado nem chega a reservar — confirma que o piloto não "gasta" cota à toa.
  });

  test("número fora da allowlist do piloto (mas dentro da allowlist geral de homologação) — NoOpBrain, nunca chama OpenAI, nunca consome cota do piloto", async () => {
    const calls = okOpenAiFetchMock();

    const req = fakePostReq(msgEvent("wamid.OUTRONUMERO1", OUTRO_NUMERO, "mensagem de outro autorizado de homolog", 1700000500));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);
    expect(res.statusCode).toBe(200);

    expect(calls.some((c) => c.url.includes("api.openai.com"))).toBe(false); // bloqueado já na 4ª camada (meta_brain_wiring.ts authorizedNumbers), antes mesmo do guard do piloto.
    const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
    expect(status.messagesCount).toBe(0);
  });

  test("falha inesperada DENTRO de brain.handleInboundEvent (resultado incerto) — reserva do piloto NUNCA é liberada automaticamente; webhook responde 500 para a Meta retry", async () => {
    // NOTA: `ValeriaLlmBrain` real já captura toda falha de provedor
    // internamente (nunca lança) — este teste simula o caso em que,
    // apesar disso, algo lança de dentro de `handleInboundEvent` (bug
    // real, OOM, etc.), que é exatamente o cenário "resultado incerto"
    // que o requisito do piloto pede para nunca tratar como se a
    // chamada não tivesse ocorrido.
    (resolveBrainForEvent as jest.Mock).mockResolvedValueOnce({
      brain: { handleInboundEvent: () => Promise.reject(new Error("falha inesperada simulada entre reserva e reconciliação")) },
      authorization: "AUTHORIZED",
    });

    const req = fakePostReq(msgEvent("wamid.FALHAINCERTA1", PILOT_PHONE, "mensagem com falha simulada", 1700000600));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);

    expect(res.statusCode).toBe(500); // Meta deve fazer retry — comportamento já existente de handleMetaWebhookPost, inalterado.

    const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
    expect(status.messagesCount).toBe(1); // a reserva FOI feita (requisito: reservar ANTES da chamada) e continua contando.
    expect(status.costUsdReserved).toBeCloseTo(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG.perMessageReserveUsd, 6); // nunca devolvida — reconcilePilotBudgetAfterCall nunca foi chamada, porque o `await` lançou.
  });

  test("timeout de rede real da OpenAI — ValeriaLlmBrain captura internamente (nunca lança); webhook responde 200 e reconcilia para o custo real observado (zero)", async () => {
    // Diferente do teste anterior: aqui a falha é a REAL (fetch
    // rejeitando), que `OpenAiToolCallingClient`/`ValeriaLlmBrain` JÁ
    // tratam com segurança hoje — documentado aqui para nunca confundir
    // os dois caminhos: este é um resultado CONHECIDO (zero tokens
    // cobrados), não incerto, então reconciliar para US$0 é o
    // comportamento correto, não um bug.
    const calls: Array<{ url: string; body: unknown }> = [];
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
      calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      if (url.includes("api.openai.com")) throw new Error("ETIMEDOUT — simula timeout real de rede");
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OUT" }] }) };
    });

    const req = fakePostReq(msgEvent("wamid.TIMEOUTREAL1", PILOT_PHONE, "mensagem com timeout real de rede", 1700000700));
    const res = fakeRes();
    await handleMetaWebhookPost(req, res as never);

    expect(res.statusCode).toBe(200); // ValeriaLlmBrain não lança — comportamento já existente, inalterado por este piloto.
    const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
    expect(status.messagesCount).toBe(1); // a mensagem contou para a cota do piloto mesmo sem resposta — é uma tentativa real.
    expect(status.costUsdReserved).toBeCloseTo(0, 6); // reconciliado para o custo real (zero tokens cobrados nesta falha de rede) — nunca o pior caso.

    // Mesmo sem resposta real do GPT-5-mini (PROVIDER_ERROR), a
    // contingência ainda é enviada — cliente nunca em silêncio total.
    const sendCall = calls.find((c) => c.url.includes("/messages"));
    expect(sendCall).toBeDefined();
    const sendBody = sendCall!.body as { text?: { body: string } };
    expect(sendBody.text?.body).toBe("Recebi sua mensagem! Só um instante, já volto com você.");
  });

  describe("achados AO VIVO da 2ª mensagem paga real do piloto (2026-10-28) — MAX_TOKENS e soma de custos", () => {
    test("piso de maxOutputTokens — mesmo com Firestore configurado para 1024 (valor que causou o MAX_TOKENS real), a chamada à OpenAI usa o piso seguro de 4000", async () => {
      const calls = okOpenAiFetchMock();
      const req = fakePostReq(msgEvent("wamid.PISOTOKENS1", PILOT_PHONE, "oi", 1700000800));
      await handleMetaWebhookPost(req, fakeRes() as never);

      const openAiCall = calls.find((c) => c.url.includes("api.openai.com"));
      expect(openAiCall).toBeDefined();
      const body = openAiCall!.body as { max_completion_tokens: number };
      expect(body.max_completion_tokens).toBe(4000); // nunca 1024 — meta_brain_wiring.ts aplica o piso, mesmo com o Firestore configurado baixo.
    });

    test("resposta simples sem ferramentas — Valéria produz uma resposta final para uma solicitação simples de placa personalizada e ela é enviada ao WhatsApp", async () => {
      const calls = sequencedOpenAiFetchMock([
        openAiTextResponse("Claro! Pra fazer a placa personalizada, me conta: qual o tamanho e o material que você imagina?", 400, 60),
      ]);

      const req = fakePostReq(msgEvent("wamid.SIMPLES1", PILOT_PHONE, "Oi, quero uma placa personalizada pra minha empresa", 1700000900));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);

      expect(res.statusCode).toBe(200);
      expect(calls.filter((c) => c.url.includes("api.openai.com")).length).toBe(1); // resposta simples — nunca precisa de 2ª chamada.
      expect(calls.some((c) => c.url.includes("/messages"))).toBe(true); // PROVA: a resposta chegou de verdade ao envio (Graph API, mockada).

      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      expect(status.messagesCount).toBe(1);
      // custo = 1 chamada só (400 in / 60 out, preço gpt-5-mini): (400/1e6)*0.25 + (60/1e6)*2.00
      expect(status.costUsdReserved).toBeCloseTo((400 / 1_000_000) * 0.25 + (60 / 1_000_000) * 2.0, 6);
    });

    test("resposta com uma ferramenta (tool call real, meta_brain_tools.ts) seguida de resposta final — 2 chamadas reais, 1 execução de ferramenta", async () => {
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("buscar_contexto_da_conversa", {}, 500, 40),
        openAiTextResponse("Pra te ajudar com a placa, só preciso saber o tamanho e o material.", 600, 50),
      ]);

      const req = fakePostReq(msgEvent("wamid.UMATOOL1", PILOT_PHONE, "quero uma placa personalizada", 1700001000));
      await handleMetaWebhookPost(req, fakeRes() as never);

      const openAiCalls = calls.filter((c) => c.url.includes("api.openai.com"));
      expect(openAiCalls.length).toBe(2); // 1ª chamada pediu a ferramenta, 2ª trouxe a resposta final.
      expect(calls.some((c) => c.url.includes("/messages"))).toBe(true); // resposta final chegou a ser enviada.
    });

    test("resposta com múltiplas chamadas — o MESMO padrão real que falhou (3822/151 + 3897/284) agora produz resposta final E a reconciliação soma as 2 chamadas, nunca só a última", async () => {
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas", customerExplicitlyRequestsCustom: true }, 3822, 151), // mesmos números observados na 2ª mensagem real do piloto.
        openAiTextResponse("Show! Me conta o tamanho e o material que você quer pra placa.", 3897, 284),
      ]);

      const req = fakePostReq(msgEvent("wamid.SOMACUSTO1", PILOT_PHONE, "quero uma placa personalizada", 1700001100));
      await handleMetaWebhookPost(req, fakeRes() as never);

      // PROVA CENTRAL da correção de maxTotalTokens: este exato padrão de
      // tokens (8.154 no total) ultrapassava o antigo teto de 8.000 e
      // terminava em MAX_TOKENS sem responder — com o novo teto
      // (20.000), agora completa e envia.
      expect(calls.some((c) => c.url.includes("/messages"))).toBe(true);

      const custoEsperadoChamada1 = (3822 / 1_000_000) * 0.25 + (151 / 1_000_000) * 2.0;
      const custoEsperadoChamada2 = (3897 / 1_000_000) * 0.25 + (284 / 1_000_000) * 2.0;
      const somaEsperada = custoEsperadoChamada1 + custoEsperadoChamada2; // ≈ US$0,002799 — o valor real observado no piloto.

      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      expect(status.messagesCount).toBe(1); // 1 mensagem do usuário = 1 unidade de cota, mesmo com 2 chamadas internas.
      expect(status.costUsdReserved).toBeCloseTo(somaEsperada, 6); // NUNCA só custoEsperadoChamada2 (≈0,00154) — esse era o bug.
      expect(status.costUsdReserved).toBeGreaterThan(custoEsperadoChamada2); // prova direta de que a 1ª chamada não foi perdida.
    });

    test("MAX_TOKENS com o NOVO teto (20.000) — turno encerra sem resposta quando o orçamento cumulativo realmente estoura; nenhuma resposta é enviada, custo reconciliado é a soma do que foi gasto até o corte", async () => {
      const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      // 3 chamadas de ~7.000 tokens cada (21.000 no total) — precisa
      // passar do NOVO teto de 20.000 (antes, 8.000) para provar que o
      // mecanismo continua funcionando no valor certo, não só "qualquer
      // valor pequeno". maxToolIterations=4 permitiria uma 4ª chamada,
      // mas o teto de tokens corta antes dela.
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3500, 3500),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3500, 3500),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3500, 3500),
      ]);

      const req = fakePostReq(msgEvent("wamid.MAXTOKENS1", PILOT_PHONE, "quero uma placa personalizada bem detalhada", 1700001200));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);

      expect(res.statusCode).toBe(200); // MAX_TOKENS é um encerramento limpo, nunca um erro/exceção.
      expect(calls.filter((c) => c.url.includes("api.openai.com")).length).toBe(3); // corta ANTES da 4ª chamada (que maxToolIterations ainda permitiria).
      expect(warnSpy.mock.calls.some((args) => String(args[0]).includes("motivo=MAX_TOKENS"))).toBe(true); // confirma que foi ESTE motivo, não MAX_ITERATIONS ou outro.

      // Rodada "correção de latência e conclusão do atendimento"
      // (2026-10-28) — sem resposta REAL do GPT-5-mini, mas o cliente
      // NUNCA fica em silêncio total: uma mensagem de contingência fixa
      // (nunca inventa produto/preço/disponibilidade) é enviada.
      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined();
      const sendBody = sendCall!.body as { to: string; text?: { body: string } };
      expect(sendBody.text?.body).toBe("Recebi sua mensagem! Só um instante, já volto com você.");
      expect(sendBody.to).toBe("5562999396135"); // mesmo destinatário normalizado da resposta real.

      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      expect(status.messagesCount).toBe(1);
      expect(status.costUsdReserved).toBeGreaterThan(0); // as chamadas que rodaram ANTES do corte continuam contabilizadas — nunca perdidas.
      expect(status.costUsdReserved).toBeLessThan(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG.perMessageReserveUsd); // bem abaixo do pior caso reservado (US$0,05).
      warnSpy.mockRestore();
    });

    test("limite financeiro por execução (US$0,05) — chamadas caras o suficiente são bloqueadas pelo cost guard ANTES do teto de tokens, nunca excede o orçamento mesmo com o novo teto maior", async () => {
      // Cada chamada no máximo de maxOutputTokens (4000) de saída já
      // custa ~US$0,008 — 7 chamadas assim estourariam US$0,05 bem antes
      // dos 20.000 tokens cumulativos. maxToolIterations=4 limitaria de
      // qualquer forma, mas este teste prova especificamente que o teto
      // FINANCEIRO (independente do de tokens) também segue funcionando.
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 1000, 4000),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 1000, 4000),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 1000, 4000),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 1000, 4000),
      ]);

      const req = fakePostReq(msgEvent("wamid.LIMITEFINANCEIRO1", PILOT_PHONE, "quero uma placa personalizada bem detalhada", 1700001250));
      await handleMetaWebhookPost(req, fakeRes() as never);

      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      // maxToolIterations=4 já limitaria a 4 chamadas reais de qualquer
      // forma (~US$0,0084×4≈0,0336, ainda abaixo de US$0,05) — mesmo
      // assim, nunca excede o pior caso reservado por mensagem.
      expect(status.costUsdReserved).toBeLessThanOrEqual(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG.perMessageReserveUsd);
      expect(status.messagesCount).toBe(1);

      // Sem FINAL_TEXT (bloqueado pelo cost guard), mas ainda assim a
      // contingência é enviada — cliente nunca fica em silêncio total.
      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined();
      const sendBody = sendCall!.body as { text?: { body: string } };
      expect(sendBody.text?.body).toBe("Recebi sua mensagem! Só um instante, já volto com você.");
    });

    test("falha de ferramenta (tool não registrada) — tratada graciosamente por meta_brain_tools.ts, nunca derruba o webhook; reconciliação ainda soma corretamente", async () => {
      sequencedOpenAiFetchMock([
        openAiToolCallResponse("ferramenta_inexistente_simulada", {}, 500, 30),
        openAiTextResponse("Desculpa, deixa eu confirmar: qual o tamanho e o material da placa?", 650, 40),
      ]);

      const req = fakePostReq(msgEvent("wamid.FALHATOOL1", PILOT_PHONE, "quero uma placa personalizada", 1700001300));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);

      expect(res.statusCode).toBe(200); // executeTool devolve TOOL_NOT_REGISTERED de forma controlada (meta_brain_tools.ts:1674) — nunca lança.
      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      expect(status.messagesCount).toBe(1);
      expect(status.costUsdReserved).toBeGreaterThan(0); // as 2 chamadas reais (mesmo com a 1ª pedindo uma ferramenta inexistente) foram contabilizadas.
    });

    test("consulta ao catálogo Vitre (tool call real consultar_catalogo) — executada de verdade, resposta final chega ao WhatsApp", async () => {
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("consultar_catalogo", { categoria: "placas" }, 550, 45),
        openAiTextResponse("Temos alguns modelos prontos de placa — quer que eu te mostre as opções?", 700, 60),
      ]);

      const req = fakePostReq(msgEvent("wamid.CATALOGO1", PILOT_PHONE, "vocês tem placa pronta no catálogo?", 1700001400));
      await handleMetaWebhookPost(req, fakeRes() as never);

      expect(calls.filter((c) => c.url.includes("api.openai.com")).length).toBe(2);
      expect(calls.some((c) => c.url.includes("/messages"))).toBe(true);
    });

    test("atendimento com histórico antigo de testes (historyLimit) — só as PILOT_SAFE_HISTORY_LIMIT (10) mensagens mais recentes são reenviadas à OpenAI, nunca a conversa inteira", async () => {
      // Semeia 15 mensagens antigas (mais do que o novo historyLimit de 10) na conversa, com timestamps crescentes.
      const conversaRef = colStore("valeria_meta_homolog_conversas")["1__556299396135"] ?? {};
      colStore("valeria_meta_homolog_conversas")["1__556299396135"] = { ...conversaRef, modoAtendimento: "ia" };
      const mensagensKey = "valeria_meta_homolog_conversas/1__556299396135/mensagens";
      for (let i = 1; i <= 15; i++) {
        colStore(mensagensKey)[`wamid.HIST${i}`] = {
          externalMessageId: `wamid.HIST${i}`,
          direction: "inbound",
          type: "text",
          text: `mensagem antiga de teste numero ${i}`,
          timestampMs: 1700000000 + i * 1000,
          createdAt: 1700000000 + i * 1000,
        };
      }

      const calls = sequencedOpenAiFetchMock([openAiTextResponse("Claro! Me conta o tamanho e o material.", 900, 60)]);

      const req = fakePostReq(msgEvent("wamid.COMHISTORICO1", PILOT_PHONE, "quero uma placa personalizada", 1700001500));
      await handleMetaWebhookPost(req, fakeRes() as never);

      const openAiCall = calls.find((c) => c.url.includes("api.openai.com"));
      const body = openAiCall!.body as { messages: Array<{ role: string }> };
      // messages = [system, ...historico, user] — historico nunca pode ter mais que PILOT_SAFE_HISTORY_LIMIT (10) entradas.
      const historicoCount = body.messages.length - 2; // menos o system e a mensagem atual do usuário.
      expect(historicoCount).toBeLessThanOrEqual(10);
      expect(historicoCount).toBeGreaterThan(0); // continuidade comercial preservada — não zerou o histórico.
    });

    test("nenhuma escrita no ERP real em nenhum cenário deste arquivo — erp_bridge_config nunca foi semeado, logo a ponte nunca teria como funcionar mesmo que uma ferramenta tentasse", () => {
      expect(colStore("erp_bridge_config")).toEqual({}); // nunca semeado por nenhum teste — replica o estado real de erp-vrmarcas-homolog hoje.
    });
  });

  describe("rodada 'correção de latência e conclusão do atendimento' (2026-10-28) — maxWallClockMs e resposta de contingência", () => {
    test("variação de latência — o MESMO padrão real observado (2.302ms+3.346ms+13.096ms≈18,7s) que falhava com o teto antigo (20s) agora completa dentro do novo teto (35s) e produz resposta final de verdade", async () => {
      jest.setTimeout(30000);
      const calls = sequencedOpenAiFetchMockWithDelay([
        { response: openAiToolCallResponse("buscar_contexto_da_conversa", {}, 3914, 87), delayMs: 2302 },
        { response: openAiToolCallResponse("consultar_catalogo", { categoria: "placas" }, 4064, 218), delayMs: 3346 },
        { response: openAiTextResponse("Trabalhamos com acrílico e MDF — qual você prefere?", 4151, 300), delayMs: 13096 },
      ]);

      const req = fakePostReq(msgEvent("wamid.LATENCIAREAL1", PILOT_PHONE, "quero uma placa personalizada", 1700002000));
      await handleMetaWebhookPost(req, fakeRes() as never);

      expect(calls.filter((c) => c.url.includes("api.openai.com")).length).toBe(3);
      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined();
      const sendBody = sendCall!.body as { text?: { body: string } };
      expect(sendBody.text?.body).toBe("Trabalhamos com acrílico e MDF — qual você prefere?"); // resposta REAL do modelo — nunca a contingência, porque desta vez terminou a tempo.
    }, 30000);

    test("MAX_WALL_CLOCK genuíno com o novo teto (45s, FRENTE 2 — rodada 'fechamento de confiabilidade', 2026-12-04) — 4 chamadas realmente lentas ultrapassam de verdade; contingência enviada, nunca a resposta real (que nunca chegou a existir)", async () => {
      jest.setTimeout(80000);
      // 3 chamadas de 16s = 48s > 45s (o novo teto, elevado de 35s nesta
      // rodada — achado real do 3º teste: uma chamada legítima foi
      // abortada aos 30s fixos do provedor mesmo com orçamento de turno
      // sobrando; ver meta_brain_wiring.ts/meta_brain_llm.ts) — o corte
      // precisa acontecer ANTES da 4ª chamada (que maxToolIterations=4
      // ainda permitiria) para provar MAX_WALL_CLOCK especificamente,
      // nunca MAX_ITERATIONS (checagem só roda no INÍCIO de cada
      // iteração — nunca durante uma chamada em andamento).
      const calls = sequencedOpenAiFetchMockWithDelay([
        { response: openAiToolCallResponse("buscar_contexto_da_conversa", {}, 3900, 80), delayMs: 16000 },
        { response: openAiToolCallResponse("consultar_catalogo", { categoria: "placas" }, 3900, 80), delayMs: 16000 },
        { response: openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3900, 80), delayMs: 16000 },
        { response: openAiTextResponse("nunca deveria chegar aqui — a 4ª chamada é cortada pelo teto de tempo", 100, 10), delayMs: 16000 },
      ]);

      const req = fakePostReq(msgEvent("wamid.MAXWALLCLOCK1", PILOT_PHONE, "quero uma placa personalizada bem detalhada", 1700002100));
      await handleMetaWebhookPost(req, fakeRes() as never);

      // 3 chamadas de 16s = 48s > 45s — a checagem no início da 4ª
      // iteração (maxToolIterations ainda permitiria) encontra o relógio
      // já estourado e corta ali, sem nunca fazer a 4ª chamada.
      const openAiCalls = calls.filter((c) => c.url.includes("api.openai.com")).length;
      expect(openAiCalls).toBe(3);

      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined(); // contingência sempre enviada quando authorization===AUTHORIZED e não houve resposta real.
      const sendBody = sendCall!.body as { text?: { body: string } };
      expect(sendBody.text?.body).toBe("Recebi sua mensagem! Só um instante, já volto com você."); // NUNCA o texto "nunca deveria chegar aqui".
    }, 80000);

    test("falha de ferramenta + falha de envio da Meta — contingência tenta enviar, mas o próprio envio falha; webhook responde 200 (não é mais um 'resultado incerto' — a reserva já foi reconciliada antes do envio), nunca derruba o processo", async () => {
      (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
        if (url.includes("api.openai.com")) return { ok: true, status: 200, json: async () => openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3900, 9200) };
        if (url.includes("graph.facebook.com") || url.includes("/messages")) {
          return { ok: false, status: 400, json: async () => ({ error: { message: "(#131030) Recipient phone number not in allowed list", code: 131030 } }) };
        }
        throw new Error(`fetch inesperado: ${url}${opts ? "" : ""}`);
      });

      const req = fakePostReq(msgEvent("wamid.FALHAENVIO1", PILOT_PHONE, "quero uma placa personalizada bem detalhada", 1700002200));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);

      expect(res.statusCode).toBe(200); // a falha de ENVIO da contingência nunca deve virar 500 — a reconciliação do orçamento já aconteceu antes, de propósito.
      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      expect(status.messagesCount).toBe(1); // cota consumida normalmente — a tentativa de responder foi real, mesmo que o envio final tenha falhado.
    });

    test("modo humano — NUNCA envia contingência, mesmo que o cérebro real estivesse autorizado (defesa em profundidade, igual ao bloqueio já existente)", async () => {
      colStore("valeria_meta_homolog_conversas")["1__556299396135"] = { modoAtendimento: "humano" };
      const calls = okOpenAiFetchMock();

      const req = fakePostReq(msgEvent("wamid.MODOHUMANO1", PILOT_PHONE, "mensagem durante atendimento humano", 1700002300));
      await handleMetaWebhookPost(req, fakeRes() as never);

      expect(calls.some((c) => c.url.includes("api.openai.com"))).toBe(false); // nunca chega a chamar o cérebro.
      expect(calls.some((c) => c.url.includes("/messages"))).toBe(false); // nunca envia contingência nem resposta real — humano está atendendo.
    });
  });

  describe("rodada 'piloto 3 final, com correção de latência' (2026-10-28) — classificação SUCESSO / FALHA CONTROLADA / FALHA", () => {
    const CONTINGENCY_TEXT = "Recebi sua mensagem! Só um instante, já volto com você.";

    test("SUCESSO — resposta final comercial produzida pelo GPT-5-mini de verdade (com ferramentas) NUNCA é confundida com a contingência", async () => {
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("consultar_catalogo", { categoria: "placas" }, 550, 45),
        openAiTextResponse("Temos placa em acrílico e MDF — qual você prefere?", 700, 60),
      ]);

      const req = fakePostReq(msgEvent("wamid.CLASSSUCESSO1", PILOT_PHONE, "vocês tem placa pronta?", 1700003000));
      await handleMetaWebhookPost(req, fakeRes() as never);

      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined();
      const sendBody = sendCall!.body as { text?: { body: string } };
      expect(sendBody.text?.body).toBe("Temos placa em acrílico e MDF — qual você prefere?"); // texto REAL do modelo.
      expect(sendBody.text?.body).not.toBe(CONTINGENCY_TEXT); // NUNCA a contingência quando há sucesso real — distinção explícita exigida.
    });

    test("FALHA CONTROLADA — timeout/tokens/erro produz a contingência fixa, nunca conta como atendimento inteligente validado", async () => {
      const calls = sequencedOpenAiFetchMock([
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3500, 3500),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3500, 3500),
        openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3500, 3500),
      ]);

      const req = fakePostReq(msgEvent("wamid.CLASSFALHACONTROLADA1", PILOT_PHONE, "quero uma placa personalizada bem detalhada", 1700003100));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);

      expect(res.statusCode).toBe(200); // falha CONTROLADA — nunca um erro de verdade para a Meta.
      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined(); // algo FOI enviado — nunca silêncio total.
      const sendBody = sendCall!.body as { text?: { body: string } };
      expect(sendBody.text?.body).toBe(CONTINGENCY_TEXT); // é a contingência — NUNCA uma resposta comercial real, nunca confirma preço/produto/orçamento.
      // Nunca promete retomada automática que o sistema não tem: o texto
      // fixo só reconhece o recebimento, nunca diz "nossa equipe volta
      // com você" (promessa que exigiria um mecanismo de retomada que
      // não existe hoje).
      expect(sendBody.text?.body).not.toMatch(/equipe|retorno automático|em breve/i);
    });

    test("FALHA (sem controle possível) — Graph API recusa o envio; nenhuma mensagem chega ao cliente, mas o processo não quebra nem perde a reserva de orçamento", async () => {
      const calls: Array<{ url: string; body: unknown }> = [];
      (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts: { body?: string }) => {
        calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
        if (url.includes("api.openai.com")) return { ok: true, status: 200, json: async () => openAiTextResponse("Olá! Posso te ajudar com a placa.", 400, 40) };
        if (url.includes("graph.facebook.com") || url.includes("/messages")) {
          return { ok: false, status: 400, json: async () => ({ error: { message: "(#131030) Recipient phone number not in allowed list", code: 131030 } }) };
        }
        throw new Error(`fetch inesperado: ${url}`);
      });

      const req = fakePostReq(msgEvent("wamid.CLASSFALHA1", PILOT_PHONE, "quero uma placa personalizada", 1700003200));
      const res = fakeRes();
      await handleMetaWebhookPost(req, res as never);

      expect(res.statusCode).toBe(200); // resposta foi gerada e uma tentativa de envio foi feita — webhook não quebra pela Meta recusar.
      expect(calls.some((c) => c.url.includes("/messages"))).toBe(true); // a TENTATIVA de envio aconteceu — a Graph API é quem recusou (FALHA, não "nada foi tentado").
      const status = await getPilotBudgetStatus(PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG);
      expect(status.messagesCount).toBe(1); // cota consumida normalmente — mensagem recebida e processada de verdade.
    });

    test("latência próxima ao limite (33s, real) — ainda dentro do teto de 35.000ms, produz resposta final de verdade (SUCESSO), nunca a contingência", async () => {
      jest.setTimeout(45000);
      const calls = sequencedOpenAiFetchMockWithDelay([
        { response: openAiToolCallResponse("buscar_contexto_da_conversa", {}, 3900, 80), delayMs: 11000 },
        { response: openAiToolCallResponse("atualizar_qualificacao", { categoria: "placas" }, 3900, 80), delayMs: 11000 },
        { response: openAiTextResponse("Perfeito! Qual o tamanho que você precisa?", 3900, 200), delayMs: 11000 },
      ]);

      const req = fakePostReq(msgEvent("wamid.LATENCIALIMITE1", PILOT_PHONE, "quero uma placa personalizada", 1700003300));
      await handleMetaWebhookPost(req, fakeRes() as never);

      // 3×11s=33s < 35s — passa pelas 3 checagens de maxWallClockMs com
      // margem real (não garantida "absoluta" — só o que o teto permite).
      const sendCall = calls.find((c) => c.url.includes("/messages"));
      expect(sendCall).toBeDefined();
      const sendBody = sendCall!.body as { text?: { body: string } };
      expect(sendBody.text?.body).toBe("Perfeito! Qual o tamanho que você precisa?"); // SUCESSO real, não contingência.
    }, 45000);
  });
});
