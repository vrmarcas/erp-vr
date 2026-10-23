/**
 * meta_webhook_local_integration_scripted_client_handoff.test.ts —
 * Implantação Controlada, Etapa 5AB (2026-10-23).
 *
 * ACHADO REAL: `buildScriptedLlmToolCallingClient()` (meta_webhook_local_integration.ts)
 * só decidia chamar `atualizar_qualificacao` — nunca `transferir_para_humano`,
 * mesmo quando o texto do cliente pedia explicitamente um atendente
 * humano ("Quero falar com um atendente humano."), apesar de
 * `handoff_detector.ts::detectHumanHandoff` já reconhecer essa frase
 * corretamente. Testes unitários puros (sem Firestore/Emulator) — só
 * provam o CONTRATO do cliente roteirizado (texto → toolCalls),
 * exatamente como `extractScriptedSignals`/`resumoDeTexto` já são
 * exportados e testados isoladamente.
 */
import { buildScriptedLlmToolCallingClient } from "../meta_webhook_local_integration";
import type { LlmChatRequest, LlmMessage } from "../llm_tool_calling_client";

function baseRequest(messages: LlmMessage[]): LlmChatRequest {
  return { model: "scripted-local-model", messages, tools: [], toolChoice: "auto", maxOutputTokens: 1000 };
}

describe("buildScriptedLlmToolCallingClient — prioridade de handoff humano", () => {
  test('"Quero falar com um atendente humano." aciona transferir_para_humano, nunca atualizar_qualificacao', async () => {
    const client = buildScriptedLlmToolCallingClient();
    const result = await client.chat(baseRequest([{ role: "user", text: "Quero falar com um atendente humano." }]));
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("transferir_para_humano");
    expect(result.toolCalls[0].arguments).toEqual({ textoCliente: "Quero falar com um atendente humano." });
    expect(result.finishReason).toBe("tool_calls");
  });

  test("após a ferramenta de handoff executar (role=tool), o texto final nunca é a resposta genérica de qualificação", async () => {
    const client = buildScriptedLlmToolCallingClient();
    const texto = "Quero falar com um atendente humano.";
    const messages: LlmMessage[] = [
      { role: "user", text: texto },
      { role: "assistant", text: null, toolCalls: [{ id: "x", toolName: "transferir_para_humano", arguments: { textoCliente: texto } }] },
      { role: "tool", text: JSON.stringify({ ok: true, data: { requiresHuman: true, requested: true } }), toolCallId: "x" },
    ];
    const result = await client.chat(baseRequest(messages));
    expect(result.toolCalls ?? []).toHaveLength(0);
    expect(result.text).toMatch(/humano/i);
  });

  test("sinal de handoff tem prioridade sobre sinal de produto na MESMA mensagem", async () => {
    const client = buildScriptedLlmToolCallingClient();
    const result = await client.chat(
      baseRequest([{ role: "user", text: "Quero uma placa de acrílico mas antes quero falar com um atendente humano." }])
    );
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("transferir_para_humano");
  });

  test("mensagem puramente comercial (sem sinal de handoff) continua chamando atualizar_qualificacao normalmente — nunca uma regressão do caminho existente", async () => {
    const client = buildScriptedLlmToolCallingClient();
    const result = await client.chat(baseRequest([{ role: "user", text: "Oi, queria um orçamento de uma placa de acrílico" }]));
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("atualizar_qualificacao");
  });

  test("mensagem sem nenhum sinal continua devolvendo a pergunta genérica — nunca uma regressão do caminho existente", async () => {
    const client = buildScriptedLlmToolCallingClient();
    const result = await client.chat(baseRequest([{ role: "user", text: "oi" }]));
    expect(result.toolCalls ?? []).toHaveLength(0);
    expect(result.text).toMatch(/Pode me contar/i);
  });
});
