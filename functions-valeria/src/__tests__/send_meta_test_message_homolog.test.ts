/**
 * send_meta_test_message_homolog.test.ts — Fase 2D (2026-10-21).
 *
 * Testa o script de envio manual (scripts/send_meta_test_message_homolog.js)
 * 100% com mock — nenhuma chamada real à Meta, nenhum Secret Manager real.
 * Cobre exatamente os 3 cenários pedidos antes de qualquer envio real:
 * tentativa de envio duplicado, token inválido, destinatário não autorizado.
 */
import * as path from "path";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const scriptPath = path.join(__dirname, "..", "..", "..", "scripts", "send_meta_test_message_homolog.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { run, checkEligibility, IDEMPOTENCY_KEY, PHONE_NUMBER_ID, MESSAGE_TEXT } = require(scriptPath);

const BASE_CFG = {
  provider: "homolog",
  autoSendEnabled: false,
  authorizedPhoneNumberIds: [PHONE_NUMBER_ID],
  authorizedTestNumbers: ["5562999900121"], // 13 dígitos fictícios para teste (com 9º dígito)
  environment: "dev",
};

function fakeAdmin(cfg: Record<string, unknown>) {
  return {
    firestore: () => ({
      collection: () => ({
        doc: () => ({ get: async () => ({ data: () => cfg }) }),
      }),
    }),
  };
}

function noopLog() {
  /* silencia stdout/stderr dos testes */
}

describe("checkEligibility — decisão pura", () => {
  test("elegível: todas as condições batem, devolve o número de 13 dígitos", () => {
    const r = checkEligibility(BASE_CFG, PHONE_NUMBER_ID);
    expect(r.ok).toBe(true);
    expect(r.to).toBe("5562999900121");
  });

  test("autoSendEnabled != false → nunca elegível, mesmo se true por engano", () => {
    const r = checkEligibility({ ...BASE_CFG, autoSendEnabled: true }, PHONE_NUMBER_ID);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("AUTO_SEND_NAO_ESTA_FALSE");
  });

  test("provider != 'homolog' → não elegível", () => {
    const r = checkEligibility({ ...BASE_CFG, provider: "disabled" }, PHONE_NUMBER_ID);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("PROVIDER_NAO_E_HOMOLOG");
  });

  test("phone_number_id fora da lista autorizada → não elegível", () => {
    const r = checkEligibility({ ...BASE_CFG, authorizedPhoneNumberIds: ["outro_id"] }, PHONE_NUMBER_ID);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("PHONE_NUMBER_ID_NAO_AUTORIZADO");
  });

  test("destinatário não autorizado (nenhum número de 13 dígitos na allowlist) → não elegível — cenário pedido", () => {
    const r = checkEligibility({ ...BASE_CFG, authorizedTestNumbers: ["556299990012"] }, PHONE_NUMBER_ID); // só 12 dígitos, nenhum de 13
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/ESPERAVA_1_NUMERO_DE_13_DIGITOS_ENCONTROU_0/);
  });

  test("allowlist vazia → não elegível", () => {
    const r = checkEligibility({ ...BASE_CFG, authorizedTestNumbers: [] }, PHONE_NUMBER_ID);
    expect(r.ok).toBe(false);
  });
});

describe("run() — destinatário não autorizado nunca chega a chamar sendMetaMessage", () => {
  test("config sem número de 13 dígitos → aborta ANTES de qualquer chamada de rede/Secret Manager", async () => {
    const sendMetaMessage = jest.fn();
    const getAccessToken = jest.fn();
    const result = await run({
      realSend: true, // mesmo pedindo envio real, a elegibilidade bloqueia antes
      admin: fakeAdmin({ ...BASE_CFG, authorizedTestNumbers: [] }),
      sendMetaMessage,
      persistOutboundHomolog: jest.fn(),
      getAccessToken,
      log: noopLog,
      err: noopLog,
    });
    expect(result.ok).toBe(false);
    expect(sendMetaMessage).not.toHaveBeenCalled();
    expect(getAccessToken).not.toHaveBeenCalled(); // nem tenta buscar o token
  });
});

describe("run() — token inválido", () => {
  test("sendMetaMessage rejeitado por auth (simulando token inválido/expirado) → reporta falha, nunca persiste mensagem de saída", async () => {
    const sendMetaMessage = jest.fn(async () => ({ ok: false, status: "rejected", externalMessageId: null, erro: "META_REJECTED:401:invalid token" }));
    const persistOutboundHomolog = jest.fn();
    const result = await run({
      realSend: true,
      admin: fakeAdmin(BASE_CFG),
      sendMetaMessage,
      persistOutboundHomolog,
      getAccessToken: async () => "token_falso_de_teste",
      log: noopLog,
      err: noopLog,
    });
    expect(result.ok).toBe(false);
    expect(sendMetaMessage).toHaveBeenCalledTimes(1);
    expect(persistOutboundHomolog).not.toHaveBeenCalled(); // nunca registra uma mensagem que não foi de fato aceita
  });
});

describe("run() — tentativa de envio duplicado", () => {
  test("chamar run() duas vezes com a MESMA idempotencyKey (fixa no script): sendMetaMessage é quem garante que a 2ª chamada não gera um 2º envio real — aqui provamos que o script SEMPRE usa a mesma chave fixa nas duas chamadas", async () => {
    const capturedKeys: string[] = [];
    const sendMetaMessage = jest.fn(async (req: { idempotencyKey: string }) => {
      capturedKeys.push(req.idempotencyKey);
      // Simula o comportamento real de meta_message_sender.ts: a 2ª chamada com a
      // mesma key nunca dispara uma 2ª rede — aqui simulado retornando o resultado já "enviado".
      if (capturedKeys.filter((k) => k === req.idempotencyKey).length > 1) {
        return { ok: true, status: "accepted_by_api", externalMessageId: "wamid.JA_ENVIADO_ANTES", erro: null };
      }
      return { ok: true, status: "accepted_by_api", externalMessageId: "wamid.PRIMEIRO_ENVIO", erro: null };
    });
    const persistOutboundHomolog = jest.fn();

    const r1 = await run({ realSend: true, admin: fakeAdmin(BASE_CFG), sendMetaMessage, persistOutboundHomolog, getAccessToken: async () => "tok", log: noopLog, err: noopLog });
    const r2 = await run({ realSend: true, admin: fakeAdmin(BASE_CFG), sendMetaMessage, persistOutboundHomolog, getAccessToken: async () => "tok", log: noopLog, err: noopLog });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(capturedKeys).toEqual([IDEMPOTENCY_KEY, IDEMPOTENCY_KEY]); // SEMPRE a mesma chave fixa — nunca uma nova por chamada
    expect(sendMetaMessage).toHaveBeenCalledTimes(2); // o script chama 2x, mas é o ledger REAL de sendMetaMessage (já provado em meta_message_sender.test.ts) quem garante que isso nunca vira 2 envios de verdade
  });

  test("quando sendMetaMessage aceita (accepted_by_api), persistOutboundHomolog é chamado com origem:'humano' e o mesmo idempotencyKey/texto exatos", async () => {
    const sendMetaMessage = jest.fn(async () => ({ ok: true, status: "accepted_by_api", externalMessageId: "wamid.OK1", erro: null }));
    const persistOutboundHomolog = jest.fn();
    await run({ realSend: true, admin: fakeAdmin(BASE_CFG), sendMetaMessage, persistOutboundHomolog, getAccessToken: async () => "tok", log: noopLog, err: noopLog });
    expect(persistOutboundHomolog).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: PHONE_NUMBER_ID, externalMessageId: "wamid.OK1", idempotencyKey: IDEMPOTENCY_KEY, text: MESSAGE_TEXT, origem: "humano" })
    );
  });
});

describe("run() — modo simulação (padrão) nunca chama rede nem Secret Manager", () => {
  test("realSend:false → nunca chama sendMetaMessage nem getAccessToken", async () => {
    const sendMetaMessage = jest.fn();
    const getAccessToken = jest.fn();
    const result = await run({ realSend: false, admin: fakeAdmin(BASE_CFG), sendMetaMessage, persistOutboundHomolog: jest.fn(), getAccessToken, log: noopLog, err: noopLog });
    expect(result.simulated).toBe(true);
    expect(sendMetaMessage).not.toHaveBeenCalled();
    expect(getAccessToken).not.toHaveBeenCalled();
  });
});
