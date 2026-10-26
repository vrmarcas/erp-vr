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
import { buildScriptedLlmToolCallingClient, extractScriptedSignals } from "../meta_webhook_local_integration";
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

  // Achado real da Etapa 7A (cenário B8) + correção da Etapa 7B: a versão
  // anterior deste teste exigia que o sinal de handoff APAGASSE o sinal
  // de produto da mesma mensagem — na prática isso perdia silenciosamente
  // dado técnico que o cliente já tinha informado (nunca recuperável em
  // turnos seguintes). `ValeriaLlmBrain` já suporta múltiplas chamadas de
  // ferramenta por resposta (`maxToolCallsPerResponse: 3`) — o handoff
  // continua decidindo sozinho o TEXTO final (ver teste seguinte), mas
  // agora o dado técnico também é preservado via uma segunda tool call,
  // nunca descartado.
  test("sinal de handoff tem prioridade sobre o TEXTO final, mas o sinal de produto da MESMA mensagem agora também é preservado (nunca mais descartado — achado real da Etapa 7A/7B)", async () => {
    const client = buildScriptedLlmToolCallingClient();
    const result = await client.chat(
      baseRequest([{ role: "user", text: "Quero uma placa de acrílico mas antes quero falar com um atendente humano." }])
    );
    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls[0].toolName).toBe("atualizar_qualificacao");
    expect(result.toolCalls[1].toolName).toBe("transferir_para_humano");
  });

  test("sem nenhum sinal de produto reconhecível, o handoff continua emitindo só a própria chamada (nunca uma segunda chamada vazia/inventada)", async () => {
    const client = buildScriptedLlmToolCallingClient();
    const result = await client.chat(baseRequest([{ role: "user", text: "Quero falar com um atendente humano." }]));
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

describe("extractScriptedSignals — dimensões em linguagem natural (Etapa 5AC)", () => {
  test('"Quero uma placa de 80 cm de largura por 50 cm de altura." reconhece largura e altura, sem profundidade', () => {
    const s = extractScriptedSignals("Quero uma placa de 80 cm de largura por 50 cm de altura.");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("ordem invertida (altura antes de largura) continua reconhecendo os dois eixos", () => {
    const s = extractScriptedSignals("50 cm de altura por 80 cm de largura");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("profundidade/comprimento em linguagem natural, quando presente, também é reconhecida", () => {
    const s = extractScriptedSignals("80 cm de largura, 50 cm de altura e 10 cm de profundidade");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: 10 });
  });

  test("só largura OU só altura (nunca as duas) não forma customDimensions — nunca inventa o eixo ausente", () => {
    expect(extractScriptedSignals("80 cm de largura").dimensoesCm).toBeNull();
    expect(extractScriptedSignals("50 cm de altura").dimensoesCm).toBeNull();
  });

  test("o formato literal NxNxN cm continua tendo prioridade — nunca uma regressão do caminho existente", () => {
    const s = extractScriptedSignals("30x40x10 cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 30, alturaCm: 40, profundidadeCm: 10 });
  });

  // Achado real da Etapa 6G — caso de regressão real "repetiu_pergunta":
  // "Uma placa de acrílico com 35 x 40 cm" (dois números, sem
  // profundidade) nunca era reconhecida.
  test('"Uma placa de acrílico com 35 x 40 cm" reconhece largura e altura (formato NxN cm, sem profundidade)', () => {
    const s = extractScriptedSignals("Uma placa de acrílico com 35 x 40 cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 35, alturaCm: 40, profundidadeCm: null });
  });

  test("o formato literal NxNxN cm continua tendo prioridade sobre o novo fallback NxN cm", () => {
    const s = extractScriptedSignals("30x40x10 cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 30, alturaCm: 40, profundidadeCm: 10 });
  });

  test("a linguagem natural (cm de largura/altura) continua tendo prioridade sobre o novo fallback NxN cm", () => {
    const s = extractScriptedSignals("35 cm de largura por 40 cm de altura");
    expect(s.dimensoesCm).toEqual({ larguraCm: 35, alturaCm: 40, profundidadeCm: null });
  });

  // Etapa 6H, seção 4 (auditoria de confiabilidade) — exigência explícita:
  // o parser de dimensões 2D nunca pode confundir largura/altura com
  // profundidade ou espessura (unidades e formatos diferentes: "cm" com
  // "x" para medida, "mm" isolado para espessura).
  test('"Uma placa de acrílico com 35 x 40 cm" nunca reconhece espessura (thicknessMm), mesmo tendo dois números em "cm"', () => {
    const s = extractScriptedSignals("Uma placa de acrílico com 35 x 40 cm");
    expect(s.thicknessMm).toBeNull();
  });

  test('o fallback NxN cm nunca preenche profundidadeCm mesmo quando a mensagem também menciona uma espessura em mm separadamente', () => {
    const s = extractScriptedSignals("Uma placa de 35 x 40 cm com 5mm de espessura");
    expect(s.dimensoesCm).toEqual({ larguraCm: 35, alturaCm: 40, profundidadeCm: null });
    expect(s.thicknessMm).toBe(5);
  });
});
