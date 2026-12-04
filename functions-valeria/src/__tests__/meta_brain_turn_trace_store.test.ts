/**
 * meta_brain_turn_trace_store.test.ts — FRENTE 1 (rodada "fechamento de
 * confiabilidade", 2026-12-04). `sanitizeTurnTrace` é pura (sem I/O) —
 * testada isoladamente aqui, sem Firestore. `persistTurnTraceHomolog`
 * (I/O real) é melhor-esforço e já exercitado indiretamente pelos testes
 * mockados de meta_webhook_real_brain_mocked.test.ts (confirma que uma
 * falha de admin.firestore() nunca lança).
 */
import { sanitizeTurnTrace } from "../meta_brain_turn_trace_store";
import type { BrainTurnTrace } from "../meta_brain_llm";

function baseTrace(overrides: Partial<BrainTurnTrace> = {}): BrainTurnTrace {
  return {
    turnId: "turn_abc123",
    promptVersion: "v-test",
    providerName: "openai",
    model: "gpt-5-mini",
    startedAt: 1000,
    finishedAt: 2000,
    durationMs: 1000,
    stopReason: "FINAL_TEXT",
    iterationsUsed: 1,
    totalTokens: 100,
    toolCalls: [],
    llmCalls: [{ finishReason: "stop", inputTokens: 80, outputTokens: 20, reasoningTokens: null, hadToolCalls: false, ok: true, errorCode: null, errorMessage: null, guardBlockedReason: null }],
    finalText: "Oi, posso ajudar!",
    lockToken: "tok1",
    lockStillOwnedAtEnd: true,
    ...overrides,
  };
}

describe("sanitizeTurnTrace — nunca copia texto de cliente/resposta final/argumentos crus", () => {
  test("campos básicos do turno são preservados fielmente", () => {
    const summary = sanitizeTurnTrace(baseTrace());
    expect(summary.turnId).toBe("turn_abc123");
    expect(summary.stopReason).toBe("FINAL_TEXT");
    expect(summary.hadFinalText).toBe(true);
    expect(summary.contingencyReason).toBeNull();
    expect(summary.iterationsUsed).toBe(1);
    expect(summary.totalTokens).toBe(100);
    expect(summary.llmCallCount).toBe(1);
    expect(summary.llmFinishReasons).toEqual(["stop"]);
  });

  test("stopReason diferente de FINAL_TEXT vira contingencyReason, hadFinalText=false", () => {
    const summary = sanitizeTurnTrace(baseTrace({ stopReason: "PROVIDER_ERROR", finalText: null }));
    expect(summary.hadFinalText).toBe(false);
    expect(summary.contingencyReason).toBe("PROVIDER_ERROR");
  });

  test("NUNCA inclui o texto final da Valéria em nenhum campo do resumo", () => {
    const trace = baseTrace({ finalText: "meu telefone é 5562999999999, moro na rua X" });
    const summary = sanitizeTurnTrace(trace);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("5562999999999");
    expect(serialized).not.toContain("rua X");
    expect(Object.keys(summary)).not.toContain("finalText");
  });

  test("ferramenta com resultData contendo apenas sinais seguros (allowlist) — nextAction/nextField/qualificationGaps/suggestAskName/handoff preservados", () => {
    const trace = baseTrace({
      toolCalls: [
        {
          toolName: "atualizar_qualificacao",
          arguments: { categoryQualificationSignals: { finalidadeUso: "decoração da sala de reunião, endereço rua tal" } },
          ok: true,
          simulated: false,
          errorCode: null,
          resultData: {
            nextAction: "ASK_REFERENCE_MODEL",
            customBriefingReady: false,
            suggestAskName: true,
            quoteReviewCreated: false,
            productCategoryConflict: false,
          },
        },
      ],
    });
    const summary = sanitizeTurnTrace(trace);
    expect(summary.toolsRequested).toEqual(["atualizar_qualificacao"]);
    expect(summary.toolsExecuted).toEqual(["atualizar_qualificacao"]);
    const call = summary.toolCalls[0];
    expect(call.nextAction).toBe("ASK_REFERENCE_MODEL");
    expect(call.customBriefingReady).toBe(false);
    expect(call.suggestAskName).toBe(true);
    expect(call.handoffRequested).toBeNull(); // nenhuma flag de handoff era true aqui — nunca inventa true.

    // NUNCA copia `arguments` (pode conter texto livre do cliente) — a
    // allowlist só lê `resultData`, nunca `arguments`.
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("decoração da sala de reunião");
    expect(serialized).not.toContain("rua tal");
  });

  test("handoffRequested:true quando QUALQUER flag de handoff conhecida vier true no resultData", () => {
    const trace = baseTrace({
      toolCalls: [
        { toolName: "atualizar_qualificacao", arguments: {}, ok: true, simulated: false, errorCode: null, resultData: { customQuoteHandoffRequested: true } },
      ],
    });
    const summary = sanitizeTurnTrace(trace);
    expect(summary.toolCalls[0].handoffRequested).toBe(true);
  });

  test("resultData de buscar_contexto_da_conversa (forma nested technicalBriefing/catalogDraft) — nextField/qualificationGaps extraídos um nível abaixo", () => {
    const trace = baseTrace({
      toolCalls: [
        {
          toolName: "buscar_contexto_da_conversa",
          arguments: {},
          ok: true,
          simulated: false,
          errorCode: null,
          resultData: {
            conversationId: "123__556299396135",
            catalogDraft: null,
            technicalBriefing: { categoriaComercial: "placa", qualificationGaps: ["larguraMm", "alturaMm"], nextField: "larguraMm" },
          },
        },
      ],
    });
    const summary = sanitizeTurnTrace(trace);
    const call = summary.toolCalls[0];
    expect(call.nextField).toBe("larguraMm");
    expect(call.categoriaComercial).toBe("placa");
    expect(call.qualificationGapsPresent).toEqual(["larguraMm", "alturaMm"]);
  });

  test("ferramenta com erro — ok:false preservado, sinais seguros ausentes (nunca inventados a partir de resultData:null)", () => {
    const trace = baseTrace({
      toolCalls: [{ toolName: "atualizar_qualificacao", arguments: {}, ok: false, simulated: false, errorCode: "VALIDATION_ERROR", resultData: null }],
    });
    const summary = sanitizeTurnTrace(trace);
    expect(summary.toolCalls[0].ok).toBe(false);
    expect(summary.toolCalls[0].errorCode).toBe("VALIDATION_ERROR");
    expect(summary.toolCalls[0].nextAction).toBeNull();
    expect(summary.toolsExecuted).toEqual([]); // nunca lista uma ferramenta que falhou como "executada com sucesso".
  });

  test("chave desconhecida em resultData (fora da allowlist) nunca é copiada", () => {
    const trace = baseTrace({
      toolCalls: [
        { toolName: "consultar_catalogo", arguments: {}, ok: true, simulated: false, errorCode: null, resultData: { algumCampoNovoNuncaPrevisto: "valor sensível qualquer" } },
      ],
    });
    const summary = sanitizeTurnTrace(trace);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("algumCampoNovoNuncaPrevisto");
    expect(serialized).not.toContain("valor sensível qualquer");
  });
});
