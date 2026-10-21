/**
 * meta_firestore_emulator.test.ts — Fase 2B (2026-10-21).
 *
 * Diferente de TODOS os outros testes `meta_*` (que mockam firebase-admin),
 * este arquivo roda contra o Firestore Emulator REAL — prova a semântica
 * atômica de `.create()`, concorrência real entre duas chamadas paralelas,
 * e persistência real, não apenas o comportamento do mock.
 *
 * Requer `FIRESTORE_EMULATOR_HOST` configurado (ex.: 127.0.0.1:8080) e o
 * emulador já rodando (`firebase emulators:start --only firestore --project
 * demo-erp-vrmarcas-meta`). Se a variável não estiver setada, a suíte inteira
 * é pulada (describe.skip) — nunca falha silenciosamente nem finge ter
 * rodado contra Firestore real quando só o mock estava disponível; `npm
 * test` comum (sem o emulador) continua 100% verde, só reportando estes
 * testes como "skipped".
 *
 * Projeto usado: `demo-erp-vrmarcas-meta` (projeto demo local do Firebase
 * Emulator — nunca se conecta a nenhum projeto real, nunca à produção).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;

const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada (rode com o emulador ativo para validar semântica real do Firestore).");
}

d("meta_idempotency / meta_conversation_adapter / meta_webhook — Firestore Emulator real", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    process.env.GCLOUD_PROJECT = "demo-erp-vrmarcas-meta";
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  describe("1. Reserva atômica de evento recebido (Firestore real)", () => {
    test("primeira reserva cria o documento; segunda com a mesma chave é rejeitada pelo próprio Firestore (.create())", async () => {
      const { reserveInboundEvent } = require("../meta_idempotency");
      const key = uniq("emu_evt");
      const first = await reserveInboundEvent(key, { kind: "inbound_message", phoneNumberId: "1" });
      const second = await reserveInboundEvent(key, { kind: "inbound_message", phoneNumberId: "1" });
      expect(first.reserved).toBe(true);
      expect(second.reserved).toBe(false);
    });
  });

  describe("2. Deduplicação com dois workers simultâneos (concorrência real, não simulada)", () => {
    test("10 chamadas paralelas com a MESMA dedupeKey → exatamente uma reserva vence no Firestore real", async () => {
      const { reserveInboundEvent } = require("../meta_idempotency");
      const key = uniq("emu_race");
      const results = await Promise.all(
        Array.from({ length: 10 }, () => reserveInboundEvent(key, { kind: "inbound_message", phoneNumberId: "1" }))
      );
      const reservedCount = results.filter((r: { reserved: boolean }) => r.reserved).length;
      expect(reservedCount).toBe(1);
    });
  });

  describe("3-4. Persistência real de mensagens e status", () => {
    test("persistInboundHomolog grava no Firestore real e é lido de volta", async () => {
      const { persistInboundHomolog, getHomologConversaState } = require("../meta_conversation_adapter");
      const phoneNumberId = uniq("emuphone");
      const from = "556299990000";
      await persistInboundHomolog({
        kind: "inbound_message",
        provider: "meta_whatsapp",
        phoneNumberId,
        wabaId: "waba_emu",
        externalMessageId: uniq("wamid"),
        from,
        timestampMs: Date.now(),
        direction: "inbound",
        type: "text",
        text: "mensagem real de teste no emulador",
        mediaRef: null,
        contextMessageId: null,
        dedupeKey: uniq("dedupe"),
        raw: {},
      });
      const state = await getHomologConversaState(phoneNumberId, from);
      expect(state).not.toBeNull();
      expect(state?.phoneNumberId).toBe(phoneNumberId);
    });

    test("persistStatusHomolog grava status real", async () => {
      const { persistStatusHomolog } = require("../meta_conversation_adapter");
      const externalMessageId = uniq("wamid_status");
      await persistStatusHomolog({
        kind: "status",
        provider: "meta_whatsapp",
        phoneNumberId: "1",
        wabaId: null,
        externalMessageId,
        status: "delivered",
        timestampMs: Date.now(),
        recipientId: "556299990000",
        errors: null,
        dedupeKey: `status:${externalMessageId}:delivered`,
        raw: {},
      });
      const snap = await admin.firestore().collection("valeria_meta_homolog_status").doc(externalMessageId).get();
      expect(snap.exists).toBe(true);
      expect(snap.data()?.status).toBe("delivered");
    });
  });

  describe("5. Eventos recebidos fora de ordem (status real no Firestore)", () => {
    test("'read' persistido, depois 'sent' chegando fora de ordem → status final continua 'read' no Firestore real", async () => {
      const { persistStatusHomolog } = require("../meta_conversation_adapter");
      const externalMessageId = uniq("wamid_order");
      const base = { kind: "status" as const, provider: "meta_whatsapp" as const, phoneNumberId: "1", wabaId: null, externalMessageId, timestampMs: Date.now(), recipientId: "556299990000", errors: null, raw: {} };
      await persistStatusHomolog({ ...base, status: "read", dedupeKey: `a` });
      await persistStatusHomolog({ ...base, status: "sent", dedupeKey: `b` });
      const snap = await admin.firestore().collection("valeria_meta_homolog_status").doc(externalMessageId).get();
      expect(snap.data()?.status).toBe("read");
    });
  });

  describe("6-7. Falhas durante processamento e retentativas (webhook real, Firestore real)", () => {
    test("handleMetaWebhookPost processa uma mensagem autorizada ponta a ponta contra o Firestore real", async () => {
      const crypto = require("crypto");
      const { handleMetaWebhookPost } = require("../meta_webhook");
      const APP_SECRET = "emu_app_secret";
      process.env.META_APP_SECRET = APP_SECRET;
      process.env.META_WEBHOOK_VERIFY_TOKEN = "emu_verify_token";
      process.env.META_ACCESS_TOKEN = "emu_access_token_fake";

      const phoneNumberId = uniq("emuwh");
      const from = "556299990099";
      await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({
        provider: "homolog",
        autoSendEnabled: false,
        authorizedPhoneNumberIds: [phoneNumberId],
        authorizedTestNumbers: [from],
        environment: "dev",
      });

      const payload = { entry: [{ id: "waba_emu", changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ id: uniq("wamid_e2e"), from, timestamp: "1700000000", type: "text", text: { body: "oi, teste real no emulador" } } ] } }] }] };
      const rawBody = Buffer.from(JSON.stringify(payload));
      const signature = "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(rawBody).digest("hex");

      let statusCode: number | undefined;
      const res = { status: (c: number) => { statusCode = c; return res; }, send: () => res } as never;
      const req = { method: "POST", rawBody, body: payload, headers: { "x-hub-signature-256": signature }, query: {} } as never;

      await handleMetaWebhookPost(req, res);
      expect(statusCode).toBe(200);

      const { getHomologConversaState } = require("../meta_conversation_adapter");
      const state = await getHomologConversaState(phoneNumberId, from);
      expect(state).not.toBeNull();
    });
  });

  describe("9. Reabertura de atendimento resolvido (Firestore real)", () => {
    test("conversa marcada resolvido:true no Firestore real reabre ao chegar nova mensagem", async () => {
      const { persistInboundHomolog, getHomologConversaState } = require("../meta_conversation_adapter");
      const phoneNumberId = uniq("emureab");
      const from = "556299990088";
      const msgBase = { kind: "inbound_message" as const, provider: "meta_whatsapp" as const, phoneNumberId, wabaId: null, from, timestampMs: Date.now(), direction: "inbound" as const, type: "text" as const, text: "oi", mediaRef: null, contextMessageId: null, raw: {} };

      await persistInboundHomolog({ ...msgBase, externalMessageId: uniq("wamid1"), dedupeKey: uniq("d1") });

      const convId = `${phoneNumberId}__${from}`;
      await admin.firestore().collection("valeria_meta_homolog_conversas").doc(convId).set({ resolvido: true }, { merge: true });

      const r2 = await persistInboundHomolog({ ...msgBase, externalMessageId: uniq("wamid2"), dedupeKey: uniq("d2") });
      expect(r2.reaberta).toBe(true);

      const state = await getHomologConversaState(phoneNumberId, from);
      expect(state?.resolvido).toBe(false);
    });
  });

  describe("10. Separação entre modo humano e automático (Firestore real)", () => {
    test("setModoAtendimentoHomolog grava 'humano' de verdade e é lido de volta", async () => {
      const { persistInboundHomolog, setModoAtendimentoHomolog, getHomologConversaState } = require("../meta_conversation_adapter");
      const phoneNumberId = uniq("emuhum");
      const from = "556299990077";
      await persistInboundHomolog({
        kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: null, from, timestampMs: Date.now(), direction: "inbound", type: "text", text: "oi", mediaRef: null, contextMessageId: null,
        externalMessageId: uniq("wamidh"), dedupeKey: uniq("dh"), raw: {},
      });
      await setModoAtendimentoHomolog(phoneNumberId, from, "humano");
      const state = await getHomologConversaState(phoneNumberId, from);
      expect(state?.modoAtendimento).toBe("humano");
    });
  });

  describe("11-12. Proteção contra envio duplicado + reinicialização/novo processamento após falha", () => {
    test("reserveOutboundSend + markOutboundSent real: segunda tentativa com a mesma chave nunca reenvia", async () => {
      const { reserveOutboundSend, markOutboundSent } = require("../meta_idempotency");
      const key = uniq("emu_send");
      const r1 = await reserveOutboundSend(key);
      expect(r1.status).toBe("reserved");
      await markOutboundSent(key, "wamid_enviado_real");
      const r2 = await reserveOutboundSend(key);
      expect(r2.status).toBe("already_sent");
      if (r2.status === "already_sent") expect(r2.externalMessageId).toBe("wamid_enviado_real");
    });

    test("reserva com status FAILED permite nova tentativa só com uma NOVA key — 'reinicialização' simulada", async () => {
      const { reserveOutboundSend, markOutboundFailed } = require("../meta_idempotency");
      const keyFalha = uniq("emu_fail");
      await reserveOutboundSend(keyFalha);
      await markOutboundFailed(keyFalha, "SIMULATED_RESTART_FAILURE");
      // mesma key continua "already_in_flight" (nunca reenvia sozinha) — comportamento real confirmado.
      const retryMesmaKey = await reserveOutboundSend(keyFalha);
      expect(retryMesmaKey.status).toBe("already_in_flight");
      // uma nova key explícita (decisão do chamador) consegue reservar normalmente.
      const novaKey = uniq("emu_fail_retry");
      const retryNovaKey = await reserveOutboundSend(novaKey);
      expect(retryNovaKey.status).toBe("reserved");
    });
  });

  describe("13. Falhas de permissão", () => {
    test("Firestore Emulator demo não impõe Security Rules por padrão (Admin SDK sempre tem acesso total) — documentado, não um bug da nossa implementação", async () => {
      // O Admin SDK nunca é sujeito a Firestore Security Rules (nem em produção, nem no emulador) —
      // rules só afetam SDKs client-side. Não há, portanto, um cenário de "falha de permissão"
      // a simular neste nível; a proteção de acesso real é por IAM (quem pode invocar a Function)
      // e pela própria lógica de elegibilidade (meta_config.ts), já testada exaustivamente.
      const { reserveInboundEvent } = require("../meta_idempotency");
      await expect(reserveInboundEvent(uniq("emu_perm"), { kind: "inbound_message", phoneNumberId: "1" })).resolves.toEqual({ reserved: true });
    });
  });

  describe("14. Isolamento das coleções de homologação (Firestore real)", () => {
    test("o código do CANAL META exercitado neste arquivo (webhook/idempotência/conversation adapter) nunca cria nenhuma coleção operacional real (atendimentos/clientes/...)", async () => {
      // NOTA (Fase 3.4): este projeto demo compartilhado do Firestore
      // Emulator também é usado por testes de OUTRA fase que
      // deliberadamente exercitam a lógica comercial REAL (não o canal
      // Meta) contra `vitre_produtos`/`vitre_orcamentos`/`valeria_catalogos`
      // — ver meta_brain_shadow_commercial_parity_firestore_emulator.test.ts,
      // que precisa fazer isso de propósito para provar paridade entre o
      // modo sombra e o modo efetivo (nunca uma segunda implementação da
      // regra de negócio). Checar "a coleção inteira está vazia" deixou de
      // ser um sinal confiável assim que esse outro uso autorizado passou
      // a existir — não é mais possível distinguir "o canal Meta vazou
      // para uma coleção real" de "outro teste autorizado e sem relação
      // está usando a MESMA coleção para seu próprio propósito legítimo",
      // numa suíte que roda arquivos em paralelo contra o MESMO emulador.
      //
      // Fix: em vez de checar vazio, verifica que NENHUM documento destas
      // coleções contém qualquer identificador que ESTE arquivo mesmo
      // tenha gerado (todo phoneNumberId/conversationId exercitado aqui
      // usa o prefixo "emu" via `uniq()`, ver topo do arquivo) — o sinal
      // real de vazamento do canal Meta, nunca confundível com dado de
      // outro teste.
      const operationalNames = ["atendimentos", "clientes", "crm_leads", "orcamentos", "vitre_orcamentos", "vitre_produtos"];
      for (const name of operationalNames) {
        const snap = await admin.firestore().collection(name).limit(200).get();
        for (const doc of snap.docs) {
          const serialized = `${doc.id} ${JSON.stringify(doc.data())}`;
          expect(serialized).not.toMatch(/emu[a-z_]*\d/); // qualquer id gerado por uniq("emu...") deste arquivo
        }
      }
    });
  });
});
