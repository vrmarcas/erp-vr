/**
 * etapa9b_token_budget.test.ts — Etapa 9B (2026-10-27).
 *
 * ACHADO REAL (Etapa 9A, 3ª mensagem do cenário "caixa personalizada"):
 * `outcome:"no_reply_TRUNCATED_RESPONSE"` — causa raiz confirmada via log
 * real (`finish_reason:"length"`): `maxOutputTokens` derivava de
 * `maxResponseChars` (teto de CARACTERES do texto final, 1.000), virando
 * `maxOutputTokens:1000` — insuficiente para o GPT-5-mini (modelo de
 * raciocínio, consome tokens de raciocínio do MESMO orçamento antes de
 * qualquer texto visível). Esta suíte prova que `BrainLimits.maxOutputTokens`
 * agora é um campo PRÓPRIO (4.000 por padrão, mesmo valor já comprovado
 * seguro nas ferramentas CLI desde a Fase 3.5F), desacoplado de
 * `maxResponseChars` (que continua 1.000 — nenhuma mudança no
 * comportamento comercial de tamanho de resposta).
 *
 * Mesmo padrão de mock 100% isolado já usado em meta_brain_llm.test.ts —
 * nenhuma chamada real a OpenAI/Firestore/produção.
 */
jest.mock("../meta_brain_tools", () => ({
  executeTool: jest.fn(),
  listToolSchemas: jest.fn(() => [
    { name: "consultar_catalogo", description: "consulta catálogo", jsonSchema: { type: "object" } },
    { name: "atualizar_qualificacao", description: "atualiza qualificação", jsonSchema: { type: "object" } },
    { name: "transferir_para_humano", description: "transfere", jsonSchema: { type: "object" } },
  ]),
}));

jest.mock("../commercial_tools_classification", () => ({
  findToolClassification: jest.fn((name: string) => {
    if (name === "atualizar_qualificacao" || name === "transferir_para_humano") return { tool: name, effectClass: "EXTERNAL_EFFECT" };
    return { tool: name, effectClass: "READ" };
  }),
}));

jest.mock("../meta_conversation_adapter", () => ({
  getRecentHomologMessages: jest.fn(async () => []),
  trimToActiveSession: jest.fn((msgs: unknown[]) => msgs),
}));

jest.mock("../meta_idempotency", () => ({
  acquireBrainTurnLock: jest.fn(async () => ({ acquired: true, token: "mock-token" })),
  releaseBrainTurnLock: jest.fn(async () => ({ released: true })),
}));

jest.mock("../meta_identity_bridge", () => ({
  resolveAtendimentoIdForHandoff: jest.fn(async () => ({ ok: true, atendimentoId: "atd_mock", organizationId: "org_mock" })),
  confirmNameAskedIfSuggested: jest.fn(async () => ({ ok: true })),
}));

import { ValeriaLlmBrain, DEFAULT_BRAIN_LIMITS, type BrainLimits } from "../meta_brain_llm";
import type { LlmChatRequest, LlmChatResult, LlmToolCallingClient } from "../llm_tool_calling_client";
import type { InboundConversationEvent } from "../meta_brain_interface";

class ScriptedLlmClient implements LlmToolCallingClient {
  readonly providerName = "scripted";
  private queue: LlmChatResult[];
  public calls: LlmChatRequest[] = [];
  constructor(queue: LlmChatResult[]) {
    this.queue = [...queue];
  }
  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.calls.push(request);
    const next = this.queue.shift();
    if (!next) throw new Error("ScriptedLlmClient: fila esgotada.");
    return next;
  }
}

function okResult(overrides: Partial<LlmChatResult> = {}): LlmChatResult {
  return { ok: true, text: null, toolCalls: [], usage: { inputTokens: 10, outputTokens: 5 }, model: "test-model", latencyMs: 1, errorCode: null, errorMessage: null, ...overrides };
}

function makeEvent(): InboundConversationEvent {
  return {
    message: {
      kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "123", wabaId: "waba1",
      externalMessageId: "wamid.ETAPA9B", from: "556299990000", timestampMs: Date.now(), direction: "inbound",
      type: "text", text: "Quero uma caixa de 20x15x10, em MDF de 6mm.", mediaRef: null, contextMessageId: null,
      profileName: null, dedupeKey: "wamid.ETAPA9B", raw: {},
    },
    conversationState: { modoAtendimento: "ia", resolvido: false },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("Etapa 9B — BrainLimits.maxOutputTokens desacoplado de maxResponseChars", () => {
  test("1. DEFAULT_BRAIN_LIMITS: maxOutputTokens=4000, maxResponseChars continua 1000 (comportamento comercial de tamanho de resposta inalterado)", () => {
    expect(DEFAULT_BRAIN_LIMITS.maxOutputTokens).toBe(4000);
    expect(DEFAULT_BRAIN_LIMITS.maxResponseChars).toBe(1000);
  });

  test("2. requisição real ao provedor usa maxOutputTokens (4000 por padrão), nunca mais maxResponseChars (1000) — reproduz exatamente a causa raiz da Etapa 9A e prova a correção", async () => {
    const client = new ScriptedLlmClient([okResult({ text: "Recebido — qual a finalidade da caixa?" })]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini");
    await brain.handleInboundEventWithTrace(makeEvent());
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0].maxOutputTokens).toBe(4000);
    expect(client.calls[0].maxOutputTokens).not.toBe(DEFAULT_BRAIN_LIMITS.maxResponseChars);
  });

  test("3. override explícito de maxOutputTokens (ex.: CLIs de piloto) funciona isoladamente, sem alterar maxResponseChars", async () => {
    const limits: BrainLimits = { ...DEFAULT_BRAIN_LIMITS, maxOutputTokens: 8000 };
    const client = new ScriptedLlmClient([okResult({ text: "Ok." })]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini", limits);
    await brain.handleInboundEventWithTrace(makeEvent());
    expect(client.calls[0].maxOutputTokens).toBe(8000);
    expect(limits.maxResponseChars).toBe(1000); // nunca alterado pelo override de tokens
  });

  test("4. maxOutputTokens nunca cai abaixo do piso de 256, mesmo com um valor customizado muito baixo (fail-safe pré-existente, preservado)", async () => {
    const limits: BrainLimits = { ...DEFAULT_BRAIN_LIMITS, maxOutputTokens: 10 };
    const client = new ScriptedLlmClient([okResult({ text: "Ok." })]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini", limits);
    await brain.handleInboundEventWithTrace(makeEvent());
    expect(client.calls[0].maxOutputTokens).toBe(256);
  });

  test("5. finish_reason:'length' com texto vazio → TRUNCATED_RESPONSE (nunca silenciosa — detecção pré-existente reconfirmada, distinta de EMPTY_RESPONSE)", async () => {
    const client = new ScriptedLlmClient([okResult({ text: null, finishReason: "length" })]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini");
    const { trace } = await brain.handleInboundEventWithTrace(makeEvent());
    expect(trace.stopReason).toBe("TRUNCATED_RESPONSE");
  });

  test("6. resposta vazia sem finishReason → EMPTY_RESPONSE, nunca confundida com TRUNCATED_RESPONSE", async () => {
    const client = new ScriptedLlmClient([okResult({ text: null })]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini");
    const { trace } = await brain.handleInboundEventWithTrace(makeEvent());
    expect(trace.stopReason).toBe("EMPTY_RESPONSE");
  });

  test("7. com o novo orçamento (4000), uma resposta de texto normal nunca é truncada por engano — caminho feliz reconfirmado", async () => {
    const textoLongo = "Recebido — qual a finalidade da caixa? Isso ajuda a indicar a espessura certa.";
    const client = new ScriptedLlmClient([okResult({ text: textoLongo, finishReason: "stop" })]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini");
    const { trace } = await brain.handleInboundEventWithTrace(makeEvent());
    expect(trace.stopReason).toBe("FINAL_TEXT");
    expect(trace.finalText).toBe(textoLongo);
  });

  test("8. falha do provedor (erro de rede/API) nunca é confundida com TRUNCATED_RESPONSE/EMPTY_RESPONSE — motivo PROVIDER_ERROR distinto", async () => {
    const client = new ScriptedLlmClient([{ ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: "gpt-5-mini", latencyMs: 1, errorCode: "PROVIDER_UNAVAILABLE", errorMessage: "falha simulada" }]);
    const brain = new ValeriaLlmBrain(client, "gpt-5-mini");
    const { trace } = await brain.handleInboundEventWithTrace(makeEvent());
    expect(trace.stopReason).toBe("PROVIDER_ERROR");
  });
});
