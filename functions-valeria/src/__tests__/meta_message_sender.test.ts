/**
 * meta_message_sender.test.ts — Fase 2. Cobre cenários 19 (timeout), 20
 * (rate limit), 21 (retry seguro), 23 (resposta aceita pela Meta) e 24
 * (resposta não entregue — aqui no sentido de rejeitada pela API; "não
 * entregue" no sentido de status de entrega é coberto por
 * meta_idempotency.test.ts::shouldApplyStatusTransition + webhook test).
 *
 * Mocka firebase-admin (Firestore fake) para rodar o ledger de verdade —
 * não mocka meta_idempotency.ts, porque a garantia de "nunca envia duas
 * vezes" É o próprio contrato entre os dois módulos.
 */
const _store: Record<string, Record<string, unknown>> = {};
jest.mock("firebase-admin", () => ({
  firestore: () => ({
    collection: (col: string) => ({
      doc: (id: string) => ({
        create: jest.fn(async (data: unknown) => {
          const key = `${col}/${id}`;
          if (Object.prototype.hasOwnProperty.call(_store, key)) {
            const err = new Error("ALREADY_EXISTS");
            throw err;
          }
          _store[key] = data as Record<string, unknown>;
        }),
        get: jest.fn(async () => {
          const key = `${col}/${id}`;
          return { exists: Object.prototype.hasOwnProperty.call(_store, key), data: () => _store[key] };
        }),
        set: jest.fn(async (data: unknown, opts?: { merge?: boolean }) => {
          const key = `${col}/${id}`;
          _store[key] = opts?.merge ? { ...(_store[key] ?? {}), ...(data as object) } : (data as Record<string, unknown>);
        }),
      }),
    }),
  }),
}));

import { sendMetaMessage } from "../meta_message_sender";
import type { MetaOutboundRequest } from "../meta_types";

function baseReq(idempotencyKey: string, overrides: Partial<MetaOutboundRequest> = {}): MetaOutboundRequest {
  return { kind: "text", phoneNumberId: "123", to: "556299990000", idempotencyKey, text: "olá, aqui é a VR Marcas", ...overrides };
}

function setFetchSequence(impls: Array<() => Promise<Partial<Response>> | Partial<Response>>) {
  let i = 0;
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
    const impl = impls[Math.min(i, impls.length - 1)];
    i++;
    return impl();
  });
}

describe("sendMetaMessage — caminho feliz", () => {
  test("resposta aceita pela Meta → status 'accepted_by_api', nunca 'delivered'/'read' — cenário 23", async () => {
    setFetchSequence([() => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OUT1" }] }) })]);
    const r = await sendMetaMessage(baseReq("snd_1"), "token");
    expect(r.ok).toBe(true);
    expect(r.status).toBe("accepted_by_api");
    expect(r.externalMessageId).toBe("wamid.OUT1");
  });
});

describe("sendMetaMessage — rejeição/erro", () => {
  test("Meta rejeita (400) → status 'rejected', nunca marcado como enviado", async () => {
    setFetchSequence([() => ({ ok: false, status: 400, text: async () => '{"error":"invalid recipient"}' })]);
    const r = await sendMetaMessage(baseReq("snd_2"), "token");
    expect(r.ok).toBe(false);
    expect(r.status).toBe("rejected");
  });

  test("rate limit (429) → status 'rate_limited', nunca retry automático imediato — cenário 20", async () => {
    const fetchMock = jest.fn(async () => ({ ok: false, status: 429, text: async () => "" }));
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
    const r = await sendMetaMessage(baseReq("snd_3"), "token");
    expect(r.status).toBe("rate_limited");
    expect(fetchMock).toHaveBeenCalledTimes(1); // nunca tenta de novo sozinho dentro da mesma chamada
  });

  test("timeout (AbortError) → status 'timeout' após esgotar as tentativas de rede — cenário 19", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    const r = await sendMetaMessage(baseReq("snd_4"), "token", 10);
    expect(r.ok).toBe(false);
    expect(r.status).toBe("timeout");
  });
});

describe("sendMetaMessage — retry seguro de rede (cenário 21)", () => {
  test("falha de rede pura na 1ª tentativa, sucesso na 2ª → UM único envio real, nunca duplicado", async () => {
    const fetchMock = jest.fn();
    fetchMock.mockImplementationOnce(async () => {
      throw new Error("ECONNRESET");
    });
    fetchMock.mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.RETRY1" }] }) }));
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;

    const r = await sendMetaMessage(baseReq("snd_5"), "token");
    expect(r.ok).toBe(true);
    expect(r.externalMessageId).toBe("wamid.RETRY1");
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 falha de rede + 1 sucesso, nunca mais que isso
  });

  test("chamar sendMetaMessage de novo com a MESMA idempotencyKey depois de já enviado → retorna o resultado anterior, NUNCA chama fetch de novo", async () => {
    setFetchSequence([() => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.IDEMP1" }] }) })]);
    const first = await sendMetaMessage(baseReq("snd_6"), "token");
    expect(first.externalMessageId).toBe("wamid.IDEMP1");

    const fetchMock = jest.fn();
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
    const second = await sendMetaMessage(baseReq("snd_6"), "token"); // mesma key
    expect(second.ok).toBe(true);
    expect(second.externalMessageId).toBe("wamid.IDEMP1");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("duas chamadas CONCORRENTES com a mesma idempotencyKey → só uma reserva vence; a outra nunca chega a chamar fetch", async () => {
    let fetchCalls = 0;
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      fetchCalls++;
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.CONC1" }] }) };
    });

    const [a, b] = await Promise.all([sendMetaMessage(baseReq("snd_7"), "token"), sendMetaMessage(baseReq("snd_7"), "token")]);
    const results = [a, b];
    const inFlightCount = results.filter((r) => r.status === "already_in_flight").length;
    const sentCount = results.filter((r) => r.status === "accepted_by_api").length;
    expect(fetchCalls).toBe(1); // nunca duas chamadas HTTP reais para a mesma chave
    expect(sentCount).toBe(1);
    expect(inFlightCount).toBe(1);
  });
});

describe("sendMetaMessage — corpo da requisição por tipo", () => {
  test("mensagem de texto monta { type:'text', text:{body} }", async () => {
    let capturedBody: string | undefined;
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = init.body as string;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.BODY1" }] }) };
    });
    await sendMetaMessage(baseReq("snd_8", { text: "texto de teste" }), "token");
    const parsed = JSON.parse(capturedBody!);
    expect(parsed.type).toBe("text");
    expect(parsed.text.body).toBe("texto de teste");
    expect(parsed.messaging_product).toBe("whatsapp");
  });

  test("replyToMessageId vira context.message_id", async () => {
    let capturedBody: string | undefined;
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = init.body as string;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.BODY2" }] }) };
    });
    await sendMetaMessage(baseReq("snd_9", { replyToMessageId: "wamid.ORIGINAL" }), "token");
    const parsed = JSON.parse(capturedBody!);
    expect(parsed.context.message_id).toBe("wamid.ORIGINAL");
  });
});
