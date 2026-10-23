/**
 * meta_webhook_local_integration_handoff_scenario_firestore_emulator.test.ts
 * — Implantação Controlada, Etapa 5AC (2026-10-23).
 *
 * Validação EMPÍRICA (nunca por leitura de código isolada) do cenário
 * completo exigido pela Etapa 5AC, seção 3, contra o Firestore Emulator
 * real: cliente informa produto → dimensões em linguagem natural +
 * espessura + quantidade → pede atendente humano → Valéria reconhece →
 * `transferir_para_humano` executa → observa-se o que de fato acontece
 * com `modoAtendimento`/controle humano/mensagens seguintes — SEM
 * presumir nada que o retorno `ok:true` por si só não prova.
 */
import * as crypto from "crypto";
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";

const ORG_ID = VALERIA_META_ORGANIZATION_ID;
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_webhook_local_integration_handoff_scenario_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_fase_5ac_teste";

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}

function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_fase5ac", changes: [{ field: "messages", value }] }] };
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

function msg(id: string, from: string, text: string) {
  return { id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
}

d("Etapa 5AC — cenário completo de handoff humano, ponta a ponta no Emulator", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  const PHONE_NUMBER_ID = "phone_5ac";

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    process.env.META_APP_SECRET = APP_SECRET;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function enviar(from: string, texto: string) {
    const payload = wrap({ metadata: { phone_number_id: PHONE_NUMBER_ID }, messages: [msg(uniq("wamid"), from, texto)] });
    const res = fakeRes();
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), res);
    return res;
  }

  test("1-5: dimensões em linguagem natural + espessura + quantidade persistem; pedido de humano aciona transferir_para_humano (nunca fetch real)", async () => {
    const originalFetch = (global as unknown as { fetch?: unknown }).fetch;
    const fetchSpy = jest.fn();
    (global as unknown as { fetch: unknown }).fetch = fetchSpy;
    try {
      const { atendimentoIdForMeta } = require("../meta_identity_bridge");
      const { conversationIdFor } = require("../meta_brain_execution_context");
      const from = uniq("5511900020001");
      const atendimentoId = atendimentoIdForMeta(ORG_ID, PHONE_NUMBER_ID, from);
      const conversationId = conversationIdFor(PHONE_NUMBER_ID, from);

      // 1-2. Produto + dimensões em linguagem natural + espessura + quantidade.
      const res1 = await enviar(from, "Oi, queria um orçamento de uma placa de acrílico.");
      expect(res1.statusCode).toBe(200);
      const res2 = await enviar(from, "São 80 cm de largura por 50 cm de altura, espessura 3mm, 2 unidades.");
      expect(res2.statusCode).toBe(200);

      const { loadCatalogDraft } = require("../catalog_draft");
      const draft = await loadCatalogDraft(conversationId);
      expect(draft).not.toBeNull(); // achado da Etapa 5AB corrigido: o rascunho agora É gravado.
      expect(draft!.category).toBe("placas");
      expect(draft!.fields.customDimensions).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
      expect(draft!.fields.quantity).toBe(2);

      // 3-5. Pedido explícito de humano — Valéria reconhece e aciona a ferramenta real.
      const res3 = await enviar(from, "Quero falar com um atendente humano.");
      expect(res3.statusCode).toBe(200);
      expect(fetchSpy).not.toHaveBeenCalled(); // nunca Graph API/HTTP real, mesmo após o handoff.

      const simulado = await admin
        .firestore()
        .collection("valeria_meta_homolog_simulated_effects")
        .doc(`meta_brain_handoff_${atendimentoId}_CUSTOMER_REQUEST`)
        .get();
      expect(simulado.exists).toBe(true); // 5. transferir_para_humano de fato executou (nunca só ok:true).

      // 6/7. ACHADO (nunca presumido): `transferir_para_humano` só REQUISITA
      // humano (grava o sinal + a simulação do gateway) — por desenho,
      // NUNCA seta `modoAtendimento`/`requiresHuman` no próprio atendimento;
      // essa transição é uma ação separada de um agente humano
      // (meta_human_control.ts). Documentamos o estado real, sem fingir
      // que "6/7" aconteceram quando o código não faz isso.
      const atd = (await admin.firestore().collection("atendimentos").doc(atendimentoId).get()).data();
      expect(atd?.modoAtendimento).toBe("valeria"); // NUNCA muda sozinho — ver nota acima.
      expect(atd?.requiresHuman ?? false).toBe(false); // idem — nunca atualizado pelo handoff tool.

      // 8. Por consequência DIRETA do achado acima: uma nova mensagem
      // ainda é respondida automaticamente pela Valéria (nunca
      // "skipped_human_in_control"), porque computeEffectiveControlMode
      // só verifica modoAtendimento==="humano", que nunca foi setado.
      const historicoAntes = (await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").get()).size;
      const res4 = await enviar(from, "Alguém aí?");
      expect(res4.statusCode).toBe(200);
      const historicoDepois = (await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").get()).size;
      expect(historicoDepois).toBeGreaterThan(historicoAntes); // Valéria respondeu de novo — retomada automática NÃO foi impedida.
    } finally {
      (global as unknown as { fetch: unknown }).fetch = originalFetch;
    }
  });
});
