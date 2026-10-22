/**
 * name_identification_simulation_firestore_emulator.test.ts — Fase 3.6I
 * (2026-10-22).
 *
 * Simulação PONTA A PONTA (ValeriaLlmBrain real + executeToolForRealTestHarness
 * real + identidade real no Firestore Emulator — nunca OpenAI real, só o
 * cliente de IA é escriptado) do item 4 do pedido: a Valéria pode
 * perguntar o nome quando apropriado, e a pergunta EFETIVAMENTE
 * REALIZADA (nunca só sugerida) é que fica registrada. Reproduz,
 * controladamente, o mesmo padrão real do Piloto 02 (turno com
 * suggestAskName:true que NÃO pergunta o nome) seguido de um turno que
 * pergunta de verdade — provando a correção da Fase 3.6H.3/3.6H.1.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST6 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL6 = !!EMULATOR_HOST6;
const d = RUN_REAL6 ? describe : describe.skip;

if (!RUN_REAL6) {
  // eslint-disable-next-line no-console
  console.warn("[name_identification_simulation_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("simulação de identificação pelo nome — ValeriaLlmBrain real + Firestore Emulator (Fase 3.6I)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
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

  function makeEvent(phoneNumberId: string, from: string, text: string) {
    return {
      message: {
        kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: null,
        externalMessageId: uniq("wamid"), from, timestampMs: Date.now(), direction: "inbound",
        type: "text", text, mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniq("d"), raw: {},
      },
      conversationState: { modoAtendimento: "ia" as const, resolvido: false },
    };
  }

  test("turno que só SUGERE (nunca pergunta) não confirma jaPerguntado; turno seguinte que REALMENTE pergunta confirma — nunca ao contrário", async () => {
    const { ValeriaLlmBrain, DEFAULT_BRAIN_LIMITS } = require("../meta_brain_llm");
    const { executeToolForRealTestHarness } = require("../local_real_test_harness_tools");
    const { atendimentoIdForMeta, loadNameState } = require("../meta_identity_bridge");
    const { VALERIA_META_ORGANIZATION_ID } = require("../meta_brain_execution_context");

    const phoneNumberId = "123";
    const from = uniq("conv_nome_sim");
    // `buildTrustedExecutionContext` (meta_brain_execution_context.ts) SEMPRE
    // resolve este organizationId fixo hoje — nunca "org_teste" (nenhum
    // argumento do chamador decide isso), por isso usamos a mesma
    // constante real aqui para computar o atendimentoId esperado.
    const organizationId = VALERIA_META_ORGANIZATION_ID;

    let callIndex = 0;
    const roteiro = [
      // Turno 1 — pede qualificação, resposta final fala do produto, NUNCA pergunta o nome.
      { text: null, toolCalls: [{ id: "c1", toolName: "atualizar_qualificacao", arguments: { categoria: "caixa", quantity: 2 } }] },
      { text: "Qual modelo de caixa você precisa?", toolCalls: [] },
      // Turno 2 — pede qualificação de novo, resposta final AGORA pergunta o nome de verdade.
      { text: null, toolCalls: [{ id: "c2", toolName: "atualizar_qualificacao", arguments: { categoria: "caixa" } }] },
      { text: "Perfeito. Só para eu te chamar melhor — como posso te chamar?", toolCalls: [] },
    ];
    const scriptedClient = {
      providerName: "scripted_name_sim",
      chat: async () => {
        const next = roteiro[callIndex++];
        return { ok: true, text: next.text, toolCalls: next.toolCalls, usage: { inputTokens: 10, outputTokens: 10 }, model: "test", latencyMs: 1, errorCode: null, errorMessage: null };
      },
    };

    const brain = new ValeriaLlmBrain(scriptedClient, "test-model", DEFAULT_BRAIN_LIMITS, executeToolForRealTestHarness);

    const atendimentoId = atendimentoIdForMeta(organizationId, phoneNumberId, from);

    const { reply: reply1, trace: trace1 } = await brain.handleInboundEventWithTrace(makeEvent(phoneNumberId, from, "Oi, quero 2 caixas"));
    expect(trace1.stopReason).toBe("FINAL_TEXT");
    expect(reply1?.text).toBe("Qual modelo de caixa você precisa?");
    const estadoDepoisTurno1 = await loadNameState(atendimentoId);
    expect(estadoDepoisTurno1?.jaPerguntado).toBe(false); // sugerido (resultData.suggestAskName:true), mas NUNCA perguntado de verdade — não confirma

    const { reply: reply2, trace: trace2 } = await brain.handleInboundEventWithTrace(makeEvent(phoneNumberId, from, "Não sei ainda qual modelo"));
    expect(trace2.stopReason).toBe("FINAL_TEXT");
    expect(reply2?.text).toContain("como posso te chamar");
    const estadoDepoisTurno2 = await loadNameState(atendimentoId);
    expect(estadoDepoisTurno2?.jaPerguntado).toBe(true); // agora sim — o texto final realmente perguntou
  });
});
