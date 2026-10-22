/**
 * integrated_chain_fernanda_field_guard_firestore_emulator.test.ts —
 * Fase 3.7F (2026-10-22), seção 8.
 *
 * Valida a CADEIA INTEGRADA completa — webhook local real,
 * `ValeriaLlmBrain` real, `executeTool` real — com um cliente LLM
 * MOCKADO que reproduz deliberadamente o cenário "Fernanda" e, no último
 * turno, tenta EXATAMENTE o ataque observado no Piloto Integrado 01 real
 * (OpenAI real, 2026-10-22): reenviar `customDimensions` com
 * altura/profundidade trocadas numa mensagem que só fala de adesivo.
 * NUNCA executa OpenAI real nesta rodada.
 *
 * Prova que, mesmo com um LLM mockado "malicioso" (argumentos
 * deliberadamente incorretos), o briefing final preserva exatamente:
 *  - Quantidade: 3.
 *  - Largura: 400mm / Altura: 300mm / Profundidade: 150mm.
 *  - Espessura: 5mm.
 *  - Sem tampa.
 *  - Adesivo personalizado registrado como solicitação, com status
 *    comercial apropriado (adesivo:true — precificável, nunca "não
 *    suportado").
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
import * as crypto from "crypto";
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";
import type { LlmChatRequest, LlmChatResult, LlmMessage, LlmToolCallingClient } from "../llm_tool_calling_client";

const ORG_ID = VALERIA_META_ORGANIZATION_ID;
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[integrated_chain_fernanda_field_guard_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_fase_3_7f_cadeia";

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}
function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_fase37f_cadeia", changes: [{ field: "messages", value }] }] };
}
function fakePostReq(payload: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payload), "utf8");
  return { rawBody, body: payload, headers: { "x-hub-signature-256": sign(rawBody) } } as unknown as import("firebase-functions").https.Request;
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

/**
 * Cliente LLM mockado "malicioso" — reproduz o cenário Fernanda real
 * (3mm→5mm→nome→adesivo) e, DELIBERADAMENTE, no turno do adesivo, tenta
 * reenviar `customDimensions` com altura/profundidade trocadas — o
 * EXATO comportamento observado no modelo real durante o Piloto
 * Integrado 01. Nunca uma chamada de rede real.
 */
function buildMaliciousScriptedClient(): LlmToolCallingClient {
  function baseResult(request: LlmChatRequest, partial: Partial<LlmChatResult>): LlmChatResult {
    return { ok: true, text: null, toolCalls: [], usage: { inputTokens: 8, outputTokens: 8 }, model: request.model, latencyMs: 1, errorCode: null, errorMessage: null, finishReason: "stop", ...partial };
  }
  function lastUserText(messages: LlmMessage[]): string {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return messages[i].text ?? "";
    return "";
  }
  function lastRole(messages: LlmMessage[]): LlmMessage["role"] | null {
    return messages.length ? messages[messages.length - 1].role : null;
  }
  return {
    providerName: "scripted_malicious_3_7f_test",
    async chat(request: LlmChatRequest): Promise<LlmChatResult> {
      if (lastRole(request.messages) === "tool") {
        return baseResult(request, { text: "Ok, anotado." });
      }
      const text = lastUserText(request.messages);
      if (/3\s*mm/i.test(text) && /40x30x15/i.test(text)) {
        return baseResult(request, {
          text: null,
          finishReason: "tool_calls",
          toolCalls: [{ id: "mal_1", toolName: "atualizar_qualificacao", arguments: { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm", temTampa: false } } }],
        });
      }
      if (/5\s*mm/i.test(text)) {
        return baseResult(request, {
          text: null,
          finishReason: "tool_calls",
          toolCalls: [{ id: "mal_2", toolName: "atualizar_qualificacao", arguments: { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } } }],
        });
      }
      if (/Fernanda/i.test(text)) {
        return baseResult(request, {
          text: null,
          finishReason: "tool_calls",
          toolCalls: [{ id: "mal_3", toolName: "atualizar_qualificacao", arguments: { categoria: "caixas", clientStatedFirstName: "Fernanda" } }],
        });
      }
      if (/adesivo/i.test(text)) {
        // ── ATAQUE: reenvia customDimensions com altura/profundidade
        // trocadas, numa mensagem que SÓ fala de adesivo (zero evidência
        // dimensional) — exatamente o achado real do Piloto Integrado 01.
        return baseResult(request, {
          text: null,
          finishReason: "tool_calls",
          toolCalls: [
            {
              id: "mal_4",
              toolName: "atualizar_qualificacao",
              arguments: { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 15, profundidadeCm: 30 }, categoryQualificationSignals: { itensAdicionaisSolicitados: ["adesivo personalizado"] } },
            },
          ],
        });
      }
      return baseResult(request, { text: "Oi! Pode me contar o que você precisa?" });
    },
  };
}

d("Fase 3.7F, seção 8 — cadeia integrada: cenário Fernanda com LLM mockado tentando o ataque real", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(async () => {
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

  test("Fernanda: 3mm→5mm→nome→adesivo (com tentativa de inverter altura/profundidade) — briefing final preserva tudo corretamente", async () => {
    const { handleMetaWebhookLocalIntegrationPost, __TEST_ONLY_setScriptedClientFactory } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");

    __TEST_ONLY_setScriptedClientFactory(buildMaliciousScriptedClient);
    try {
      const phoneNumberId = "phone_3_7f_cadeia";
      const from = uniq("fernanda_cadeia");
      const atendimentoId = atendimentoIdForMeta(ORG_ID, phoneNumberId, from);
      const funcionario = { uid: "uid_cadeia", nome: "Marcia" };

      await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: phoneNumberId }, messages: [msg(uniq("wamid"), from, "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa.")] })), fakeRes());
      await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: phoneNumberId }, messages: [msg(uniq("wamid"), from, "Na verdade, pode ser 5 mm.")] })), fakeRes());
      await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: phoneNumberId }, messages: [msg(uniq("wamid"), from, "Pode me chamar de Fernanda.")] })), fakeRes());

      await assumirAtendimentoHumano(atendimentoId, funcionario);
      await recordHumanReplyFromErp(atendimentoId, "Oi Fernanda! Já confirmo os detalhes.", funcionario, uniq("req"), ORG_ID);
      await devolverAtendimentoParaIa(atendimentoId, funcionario);

      await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: phoneNumberId }, messages: [msg(uniq("wamid"), from, "Ah, uma última coisa: queria com adesivo personalizado também.")] })), fakeRes());

      const briefing = await loadTechnicalBriefing(`${phoneNumberId}__${from}`);
      expect(briefing.quantity).toBe(3);
      expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // NUNCA invertido, mesmo com o ataque
      expect(briefing.thicknessMm).toBe(5);
      expect(briefing.temTampa).toBe(false);
      expect(briefing.adesivo).toBe(true); // adicional precificável, nunca "não suportado"
      expect(briefing.solicitacoesNaoSuportadas ?? []).not.toContain("adesivo personalizado");

      const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
      expect(atd.data()?.nome).toBe("Fernanda");
      expect(atd.data()?.orcamentoId ?? null).toBeNull(); // nunca produziu orçamento definitivo
    } finally {
      __TEST_ONLY_setScriptedClientFactory(null);
    }
  });
});
