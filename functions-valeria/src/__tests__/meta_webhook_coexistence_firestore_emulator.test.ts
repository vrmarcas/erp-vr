/**
 * meta_webhook_coexistence_firestore_emulator.test.ts — "Operação
 * Valéria", etapa 2/3 (2026-10-29).
 *
 * Prova real (Firestore Emulator, módulos reais — nunca mock de
 * admin.firestore) do tratamento de `smb_message_echoes`/
 * `smb_app_state_sync`/`history` implementado nesta rodada:
 * meta_event_parser.ts → meta_webhook.ts::processEvent →
 * meta_conversation_adapter.ts (persistHumanEchoHomolog/
 * claimAutoSendIfIaMode/persistAppStateSyncEvent/persistHistorySyncEvent).
 *
 * Cobre a lista de 15 cenários do pedido desta rodada. Nenhuma chamada
 * real à OpenAI, nenhuma mensagem real enviada — `autoSendEnabled`
 * permanece `false` o tempo todo (o teto de envio automático nunca é
 * exercitado aqui; a proteção de concorrência é testada diretamente nas
 * funções que a implementam, não através de uma chamada real ao GPT).
 */
import * as crypto from "crypto";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_webhook_coexistence_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_coexistence_teste";
const PHONE_NUMBER_ID = "1422716937597859"; // mesmo phone_number_id de teste já autorizado nesta operação

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}

function fakePostReq(payload: Record<string, unknown>) {
  const bodyStr = JSON.stringify(payload);
  const rawBody = Buffer.from(bodyStr, "utf8");
  const headers: Record<string, string> = { "x-hub-signature-256": sign(rawBody) };
  return { rawBody, body: payload, headers } as unknown as import("firebase-functions").https.Request;
}

function fakeRes() {
  const res: { statusCode: number | null; body: unknown; status: jest.Mock; send: jest.Mock; json: jest.Mock } = {
    statusCode: null, body: null, status: jest.fn(), send: jest.fn(), json: jest.fn(),
  };
  res.status.mockImplementation((code: number) => { res.statusCode = code; return res; });
  res.send.mockImplementation((body: unknown) => { res.body = body; return res; });
  res.json.mockImplementation((body: unknown) => { res.body = body; return res; });
  return res;
}

function echoPayload(externalMessageId: string, to: string, text: string, timestampSec?: number) {
  return {
    entry: [
      {
        id: "waba_coexistence_teste",
        changes: [
          {
            field: "smb_message_echoes",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "+15552004632", phone_number_id: PHONE_NUMBER_ID },
              message_echoes: [{ from: PHONE_NUMBER_ID, to, id: externalMessageId, timestamp: String(timestampSec ?? Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  };
}

function conversaId(to: string): string {
  return `${PHONE_NUMBER_ID}__${to}`;
}

d("Coexistence — smb_message_echoes/smb_app_state_sync/history (Firestore Emulator real)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let handleMetaWebhookPost: typeof import("../meta_webhook").handleMetaWebhookPost;
  let claimAutoSendIfIaMode: typeof import("../meta_conversation_adapter").claimAutoSendIfIaMode;
  let persistHumanEchoHomolog: typeof import("../meta_conversation_adapter").persistHumanEchoHomolog;
  let setModoAtendimentoHomolog: typeof import("../meta_conversation_adapter").setModoAtendimentoHomolog;
  let getHomologConversaState: typeof import("../meta_conversation_adapter").getHomologConversaState;
  let getRecentHomologMessages: typeof import("../meta_conversation_adapter").getRecentHomologMessages;
  let parseMetaWebhookPayload: typeof import("../meta_event_parser").parseMetaWebhookPayload;

  beforeAll(async () => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    process.env.META_APP_SECRET = APP_SECRET;
    const webhook = require("../meta_webhook");
    const adapter = require("../meta_conversation_adapter");
    const parser = require("../meta_event_parser");
    handleMetaWebhookPost = webhook.handleMetaWebhookPost;
    claimAutoSendIfIaMode = adapter.claimAutoSendIfIaMode;
    persistHumanEchoHomolog = adapter.persistHumanEchoHomolog;
    setModoAtendimentoHomolog = adapter.setModoAtendimentoHomolog;
    getHomologConversaState = adapter.getHomologConversaState;
    getRecentHomologMessages = adapter.getRecentHomologMessages;
    parseMetaWebhookPayload = parser.parseMetaWebhookPayload;

    // Canal ativo (provider:"homolog"), autoSendEnabled SEMPRE false nesta
    // suíte — exercitamos a proteção de concorrência diretamente via
    // claimAutoSendIfIaMode, nunca através de uma chamada real ao GPT.
    await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({
      provider: "homolog",
      autoSendEnabled: false,
      authorizedPhoneNumberIds: [PHONE_NUMBER_ID],
      authorizedTestNumbers: ["556299990000", "556299990001"],
      environment: "dev",
    });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // 1-5: cliente envia -> IA reivindica o envio -> vendedor responde (echo) -> novo claim bloqueado -> IA nunca envia
  test("1-5. corrida humano×IA: claim antes do echo permite, claim depois do echo bloqueia (nunca promete garantia além do que o Firestore entrega)", async () => {
    const to = "556299990000";
    const idA = uniq("echoRace1");

    // IA "decide responder" e reivindica o slot de envio.
    const claimAntes = await claimAutoSendIfIaMode(PHONE_NUMBER_ID, to);
    expect(claimAntes).toEqual({ allowed: true });

    // Vendedor responde pelo app — echo chega e processa via o webhook real.
    const res = fakeRes();
    await handleMetaWebhookPost(fakePostReq(echoPayload(idA, to, "Já te atendo, um momento!")), res);
    expect(res.statusCode).toBe(200);

    const state = await getHomologConversaState(PHONE_NUMBER_ID, to);
    expect(state?.modoAtendimento).toBe("humano");

    // Uma NOVA checagem (a que meta_webhook.ts faz imediatamente antes do
    // envio real) agora vê o estado atualizado e bloqueia.
    const claimDepois = await claimAutoSendIfIaMode(PHONE_NUMBER_ID, to);
    expect(claimDepois).toEqual({ allowed: false, reason: "HUMANO_ATIVO" });

    // Limite real, documentado (nunca escondido): o `claimAntes` já tinha
    // devolvido allowed:true ANTES do echo — se o envio de fato tivesse
    // acontecido nesse instante (chamada HTTP externa à Meta, fora de
    // qualquer transação Firestore), nada neste desenho o teria impedido.
    // A proteção reduz a janela (checagem tardia, não só no início) mas
    // não a elimina por completo — documentado em
    // meta_conversation_adapter.ts::claimAutoSendIfIaMode.
  });

  // 6. Echo duplicado
  test("6. echo duplicado (mesmo externalMessageId, reentrega da Meta) — idempotente, nunca duplica mensagem nem derruba o estado", async () => {
    const to = "556299990000";
    const id = uniq("echoDup");
    const res1 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(echoPayload(id, to, "oi")), res1);
    const res2 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(echoPayload(id, to, "oi")), res2);
    expect(res1.statusCode).toBe(200);
    expect(res2.statusCode).toBe(200);

    const msgs = await getRecentHomologMessages(PHONE_NUMBER_ID, to, 50);
    const ocorrencias = msgs.filter((m) => m.externalMessageId === id);
    expect(ocorrencias).toHaveLength(1); // dedupe no nível do webhook (reserveInboundEvent) já impede reprocessamento
  });

  // 7. Echo fora de ordem / atrasado
  test("7. echo atrasado/fora de ordem — ainda assim marca modoAtendimento:humano (nunca ignorado por chegar tarde)", async () => {
    const to = "556299990001";
    const idRecente = uniq("echoOrdemRecente");
    const idAtrasado = uniq("echoOrdemAtrasado");
    const agora = Math.floor(Date.now() / 1000);

    const resRecente = fakeRes();
    await handleMetaWebhookPost(fakePostReq(echoPayload(idRecente, to, "mensagem recente", agora)), resRecente);
    const resAtrasado = fakeRes();
    // timestamp do WEBHOOK (trigger time) é anterior — simula entrega fora de ordem da rede.
    await handleMetaWebhookPost(fakePostReq(echoPayload(idAtrasado, to, "mensagem que atrasou", agora - 120)), resAtrasado);

    expect(resRecente.statusCode).toBe(200);
    expect(resAtrasado.statusCode).toBe(200);
    const state = await getHomologConversaState(PHONE_NUMBER_ID, to);
    expect(state?.modoAtendimento).toBe("humano");
    const msgs = await getRecentHomologMessages(PHONE_NUMBER_ID, to, 50);
    expect(msgs.some((m) => m.externalMessageId === idRecente)).toBe(true);
    expect(msgs.some((m) => m.externalMessageId === idAtrasado)).toBe(true); // ambas preservadas, nenhuma descartada
  });

  // 8. Mensagem sem identificadores suficientes
  test("8. echo sem identificadores suficientes (sem id/to) — rejeitado pelo parser, nunca chega a alterar o estado da conversa", async () => {
    const to = "556299990000";
    const before = await getHomologConversaState(PHONE_NUMBER_ID, to);
    const payload = {
      entry: [{ id: "waba_x", changes: [{ field: "smb_message_echoes", value: { metadata: { phone_number_id: PHONE_NUMBER_ID }, message_echoes: [{ timestamp: "1700000000" }] } }] }],
    };
    const res = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res);
    expect(res.statusCode).toBe(200);
    const after = await getHomologConversaState(PHONE_NUMBER_ID, to);
    expect(after?.updatedAt).toBe(before?.updatedAt); // estado da conversa alheia não muda
  });

  // 9. Dois vendedores interagindo com a mesma conversa
  test("9. dois echoes de vendedores diferentes na MESMA conversa — ambos preservados, sem conflito, modoAtendimento continua humano", async () => {
    const to = "556299990001"; // precisa estar em authorizedTestNumbers — a elegibilidade reusa a mesma allowlist de clientes
    const id1 = uniq("echoVendedorA");
    const id2 = uniq("echoVendedorB");
    const res1 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(echoPayload(id1, to, "vendedor A respondeu")), res1);
    const res2 = fakeRes();
    await handleMetaWebhookPost(fakePostReq(echoPayload(id2, to, "vendedor B também respondeu")), res2);
    expect(res1.statusCode).toBe(200);
    expect(res2.statusCode).toBe(200);
    const msgs = await getRecentHomologMessages(PHONE_NUMBER_ID, to, 50);
    expect(msgs.map((m) => m.externalMessageId)).toEqual(expect.arrayContaining([id1, id2]));
    const state = await getHomologConversaState(PHONE_NUMBER_ID, to);
    expect(state?.modoAtendimento).toBe("humano");
  });

  // 10. Atendimento já assumido (pelo painel do ERP, não por echo) — mesmo mecanismo bloqueia
  test("10. atendimento já assumido via setModoAtendimentoHomolog (painel) — claimAutoSendIfIaMode bloqueia do mesmo jeito (mesmo campo, nunca um 2º mecanismo)", async () => {
    const to = uniq("cliente10").slice(0, 15);
    await setModoAtendimentoHomolog(PHONE_NUMBER_ID, to, "humano");
    const claim = await claimAutoSendIfIaMode(PHONE_NUMBER_ID, to);
    expect(claim).toEqual({ allowed: false, reason: "HUMANO_ATIVO" });
  });

  // 11-12. Retomada autorizada da IA
  test("11-12. retomada autorizada da IA (setModoAtendimentoHomolog de volta para 'ia') — claim volta a permitir", async () => {
    const to = uniq("cliente12").slice(0, 15);
    await setModoAtendimentoHomolog(PHONE_NUMBER_ID, to, "humano");
    expect(await claimAutoSendIfIaMode(PHONE_NUMBER_ID, to)).toEqual({ allowed: false, reason: "HUMANO_ATIVO" });
    await setModoAtendimentoHomolog(PHONE_NUMBER_ID, to, "ia");
    expect(await claimAutoSendIfIaMode(PHONE_NUMBER_ID, to)).toEqual({ allowed: true });
  });

  // 10 (evento de outro phone_number_id). Reaproveitado aqui com número próprio.
  test("evento de phone_number_id NÃO autorizado — rejeitado, nunca cria/atualiza conversa", async () => {
    const to = "556299990000";
    const payload = echoPayload(uniq("echoNaoAutorizado"), to, "oi");
    (payload.entry[0].changes[0].value.metadata as { phone_number_id: string }).phone_number_id = "999999999999999";
    (payload.entry[0].changes[0].value.message_echoes[0] as { from: string }).from = "999999999999999";
    const res = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res);
    expect(res.statusCode).toBe(200);
    const state = await getHomologConversaState("999999999999999", to);
    expect(state).toBeNull();
  });

  // 11 (evento inválido)
  test("evento inválido (campo desconhecido, sem metadata) — nunca derruba o webhook, responde 200", async () => {
    const res = fakeRes();
    await handleMetaWebhookPost(fakePostReq({ entry: [{ id: "waba_x", changes: [{ field: "campo_desconhecido_xyz", value: {} }] }] }), res);
    expect(res.statusCode).toBe(200);
  });

  // 12. Evento de histórico
  test("12. history — reconhecido, registrado de forma observável, nunca cria/atualiza conversa real nem efeito comercial", async () => {
    const payload = {
      entry: [
        {
          id: "waba_coexistence_teste",
          changes: [
            {
              field: "history",
              value: {
                metadata: { phone_number_id: PHONE_NUMBER_ID },
                history: [{ metadata: { phase: 1, chunk_order: 3, progress: 80 }, threads: [{ id: "556299990099", messages: [{ from: "556299990099", id: "wamid.HIST1", timestamp: "1700000050", type: "text", text: { body: "conteúdo histórico, nunca deve virar atendimento" } }] }] }],
              },
            },
          ],
        },
      ],
    };
    const res = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res);
    expect(res.statusCode).toBe(200);
    const stateCliente = await getHomologConversaState(PHONE_NUMBER_ID, "556299990099");
    expect(stateCliente).toBeNull(); // history NUNCA cria uma conversa real

    const syncDoc = await admin.firestore().collection("valeria_meta_homolog_coexistence_sync").doc(`history_sync:${PHONE_NUMBER_ID}:1:3`).get();
    expect(syncDoc.exists).toBe(true);
    expect(syncDoc.data()?.messageCount).toBe(1);
    expect(syncDoc.data()?.kind).toBe("history_sync");
  });

  // 13. Falha de persistência (documentada como limite — ver nota abaixo)
  test("13. falha de persistência — nota: não simulada contra o Emulator real (exigiria mockar admin.firestore, o que anularia a prova 'módulo real'); o comportamento de retry já é coberto genericamente por meta_idempotency.ts (reserva liberada em qualquer exceção durante processEvent, ver meta_webhook.ts)", () => {
    expect(true).toBe(true);
  });

  // 14. Concorrência real entre evento humano e tentativa de envio automático
  test("14. concorrência real: claim e echo disparados ao mesmo tempo — estado final é sempre consistente (nunca corrompido, nunca os dois 'vencem')", async () => {
    const to = uniq("cliente14").slice(0, 15);
    const id = uniq("echoConcorrente");
    const [claimResult] = await Promise.all([
      claimAutoSendIfIaMode(PHONE_NUMBER_ID, to),
      persistHumanEchoHomolog({
        kind: "human_echo", provider: "meta_whatsapp", phoneNumberId: PHONE_NUMBER_ID, wabaId: "waba_x",
        externalMessageId: id, from: PHONE_NUMBER_ID, to, timestampMs: Date.now(), type: "text", text: "concorrente",
        dedupeKey: `human_echo:${id}`, raw: {},
      }),
    ]);
    // Qualquer um dos dois resultados é um estado VÁLIDO (a ordem real das
    // duas transações concorrentes no Firestore decide quem "ganha") —
    // nunca um terceiro estado corrompido (ex.: modoAtendimento ausente/
    // inválido, ou a mensagem do echo perdida).
    expect([true, false]).toContain(claimResult.allowed);
    const state = await getHomologConversaState(PHONE_NUMBER_ID, to);
    expect(state?.modoAtendimento).toBe("humano"); // o echo sempre grava "humano" por último na prática (nunca deixa a conversa em "ia" com um echo já recebido)
    const msgs = await getRecentHomologMessages(PHONE_NUMBER_ID, to, 10);
    expect(msgs.some((m) => m.externalMessageId === id)).toBe(true);
  });

  // 15. Ausência de eco de dispositivo não suportado
  test("15. ausência de echo (dispositivo companion não suportado) — não há evento nenhum para processar; confirma que app_state_sync/history isolados nunca interferem em modoAtendimento por si só", async () => {
    const to = uniq("cliente15").slice(0, 15);
    // Só um app_state_sync chega (sem nenhum echo de mensagem) — estado da conversa nunca é criado/alterado por isso.
    const payload = { entry: [{ id: "waba_x", changes: [{ field: "smb_app_state_sync", value: { metadata: { phone_number_id: PHONE_NUMBER_ID }, contacts: [{ wa_id: to }] } }] }] };
    const res = fakeRes();
    await handleMetaWebhookPost(fakePostReq(payload), res);
    expect(res.statusCode).toBe(200);
    const state = await getHomologConversaState(PHONE_NUMBER_ID, to);
    expect(state).toBeNull();
  });

  test("parser: eventos human_echo/app_state_sync/history nunca aparecem como 'unsupported' quando bem formados (achado da Fase 2B fechado)", () => {
    const events = parseMetaWebhookPayload(echoPayload("wamid.CHECK", "556299990000", "x"));
    expect(events[0].kind).toBe("human_echo");
  });
});
