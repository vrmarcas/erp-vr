/**
 * local_shadow_conversation_harness.ts — Fase 3.6F (2026-10-21).
 *
 * ACHADO DA AUDITORIA (seção 3 do pedido — "verificar o executor real"):
 * `run_real_shadow_test_cli.ts`/`local_shadow_harness.ts` (Fase 3.5) só
 * processam UM turno por execução — `buildScenarioEvent` monta sempre a
 * mesma mensagem de abertura fixa, e nada no caminho sombra
 * (`meta_brain_shadow_runner.ts::runShadowTurn`) jamais chama
 * `persistInboundHomolog`/`persistOutboundHomolog` (isso só acontece em
 * `meta_webhook.ts::processEvent`, nunca invocado pelo harness/CLI).
 * `meta_brain_llm.ts::runTurn` LÊ histórico via `getRecentHomologMessages`
 * (linha 247) mas nunca GRAVA nada sozinho — então rodar o CLI duas vezes
 * seguidas com o mesmo `from` sempre leria um histórico vazio nas duas
 * vezes. Conclusão: o executor real de hoje é estruturalmente incapaz de
 * processar uma conversa de múltiplos turnos.
 *
 * AJUSTE implementado aqui (nunca uma segunda implementação do cérebro —
 * reaproveita `runShadowTurn`/`ValeriaLlmBrain` sem alteração nenhuma):
 * este módulo persiste explicitamente, entre cada turno roteirizado, a
 * mensagem inbound (`persistInboundHomolog`) e a resposta candidata como
 * outbound (`persistOutboundHomolog`, origem:"backend") — exatamente como
 * `meta_webhook.ts` faria no caminho real — para que o PRÓXIMO turno
 * roteirizado enxergue o histórico via `getRecentHomologMessages`, do
 * mesmo jeito que aconteceria em produção. Nunca toca nenhuma coleção
 * operacional real — `persistInboundHomolog`/`persistOutboundHomolog` já
 * são, por construção (`meta_conversation_adapter.ts`, provado
 * estaticamente em `meta_static_safety.test.ts`), exclusivos da coleção
 * isolada `valeria_meta_homolog_conversas`.
 *
 * A resposta candidata persistida aqui NUNCA foi enviada de verdade —
 * persistida só para dar contexto ao próximo turno roteirizado, igual ao
 * que aconteceria se um humano revisasse e aprovasse manualmente cada
 * turno antes do próximo chegar (fluxo real ainda não construído,
 * ver meta_brain_shadow_store.ts).
 */
import { persistInboundHomolog, persistOutboundHomolog, getRecentHomologMessages } from "./meta_conversation_adapter";
import { runShadowTurn, type ShadowTurnRunResult } from "./meta_brain_shadow_runner";
import { evaluateResponseQuality, type QualityFinding } from "./meta_brain_quality_evaluator";
import type { LlmToolCallingClient, LlmChatRequest, LlmChatResult } from "./llm_tool_calling_client";
import type { InboundConversationEvent } from "./meta_brain_interface";
import type { MetaInboundMessage } from "./meta_types";
import type { BrainLimits, BrainToolExecutor } from "./meta_brain_llm";

function uniqueId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Mock DETERMINÍSTICO que devolve respostas DIFERENTES em sequência —
 * `ScriptedMockLlmClient` (local_shadow_harness.ts) sempre devolve o
 * MESMO texto fixo, inadequado para testar uma conversa de múltiplos
 * turnos onde cada resposta precisa ser plausivelmente diferente. Nunca
 * chama rede — zero custo, zero chamada à OpenAI.
 */
export class SequentialScriptedMockLlmClient implements LlmToolCallingClient {
  readonly providerName = "mock_sequential_local_harness";
  private index = 0;
  constructor(private readonly replies: string[]) {
    if (replies.length === 0) throw new Error("SequentialScriptedMockLlmClient exige pelo menos uma resposta roteirizada.");
  }
  async chat(_req: LlmChatRequest): Promise<LlmChatResult> {
    void _req;
    const text = this.replies[Math.min(this.index, this.replies.length - 1)];
    this.index++;
    return { ok: true, text, toolCalls: [], usage: { inputTokens: 42, outputTokens: Math.ceil(text.length / 4) }, model: "mock", latencyMs: 1, errorCode: null, errorMessage: null };
  }
}

function buildTurnEvent(phoneNumberId: string, from: string, text: string, profileName: string | null = null): InboundConversationEvent {
  const message: MetaInboundMessage = {
    kind: "inbound_message",
    provider: "meta_whatsapp",
    phoneNumberId,
    wabaId: null,
    externalMessageId: uniqueId("wamid_conv"),
    from,
    timestampMs: Date.now(),
    direction: "inbound",
    type: "text",
    text,
    mediaRef: null,
    contextMessageId: null,
    profileName,
    dedupeKey: uniqueId("dedupe_conv"),
    raw: {},
  };
  return { message, conversationState: { modoAtendimento: "ia", resolvido: false } };
}

export interface ConversationTurnReport {
  turnIndex: number;
  clientMessage: string;
  candidateText: string | null;
  stopReason: string;
  toolCalls: ShadowTurnRunResult["trace"]["toolCalls"];
  llmCalls: ShadowTurnRunResult["trace"]["llmCalls"];
  totalTokens: number;
  durationMs: number;
  shadowResultId: string;
  qualityFindings: QualityFinding[];
}

export interface ConversationRunReport {
  phoneNumberId: string;
  from: string;
  turns: ConversationTurnReport[];
}

/**
 * FASE 3.6H.2 — achado real (Piloto 01): `evaluateResponseQuality` era
 * chamado com `backendNextAction: null` sempre, mesmo quando o turno
 * tinha uma chamada real e bem-sucedida de `atualizar_qualificacao` —
 * várias checagens do avaliador (inclusive a nova, de modelo inventado)
 * dependem de `backendNextAction` para saber O QUE o backend decidiu
 * pedir. Nunca uma segunda decisão de negócio — só extrai o que o
 * próprio backend já decidiu e devolveu nesta chamada.
 */
function extractLatestQualificationData(toolCalls: ShadowTurnRunResult["trace"]["toolCalls"]): { nextAction: string | null; availableModelNames: string[] | null } {
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const call = toolCalls[i];
    if (call.toolName !== "atualizar_qualificacao" || !call.ok) continue;
    const data = call.resultData as { nextAction?: string; questionContext?: { availableModelNames?: string[] | null } } | null;
    if (!data) continue;
    return { nextAction: data.nextAction ?? null, availableModelNames: data.questionContext?.availableModelNames ?? null };
  }
  return { nextAction: null, availableModelNames: null };
}

/**
 * Processa uma conversa roteirizada de N mensagens, turno a turno, cada
 * uma vendo o histórico real das anteriores (ver nota do topo do
 * arquivo). Nunca pula direto para a última mensagem — cada turno passa
 * pelo MESMO `runShadowTurn` real, com o MESMO lock de concorrência e a
 * MESMA qualificação comercial (sempre em modo sombra, nunca efeito
 * real).
 */
export async function runScriptedShadowConversation(
  deps: {
    client: LlmToolCallingClient;
    model: string;
    limits?: BrainLimits;
    /**
     * FASE 3.6H.1 — achado real (análise do Piloto 01): omitido (padrão),
     * preserva 100% o comportamento de antes desta fase — nenhum teste
     * existente muda (inclui a prova de que esta conversa simulada NUNCA
     * toca `atendimentos`/`clientes`/etc. reais). Passe explicitamente
     * `executeToolForRealTestHarness` (local_real_test_harness_tools.ts)
     * SÓ no harness do PILOTO REAL (`run_real_pilot_cli.ts`) — nunca aqui
     * por padrão — para que a identificação por nome funcione de verdade
     * (contra o Firestore Emulator, nunca produção) mantendo todo efeito
     * comercial simulado.
     */
    toolExecutor?: BrainToolExecutor;
  },
  phoneNumberId: string,
  from: string,
  clientMessages: string[],
  /** Fase 3.6G.1 — nome de exibição do WhatsApp, constante pela conversa (é do contato, não por mensagem) — nunca inventado quando o cenário não especifica. */
  profileName: string | null = null
): Promise<ConversationRunReport> {
  const turns: ConversationTurnReport[] = [];

  for (let i = 0; i < clientMessages.length; i++) {
    const evt = buildTurnEvent(phoneNumberId, from, clientMessages[i], profileName);
    await persistInboundHomolog(evt.message);

    const { shadowResultId, trace } = deps.toolExecutor
      ? await runShadowTurn(deps.client, deps.model, evt, deps.limits, deps.toolExecutor)
      : await runShadowTurn(deps.client, deps.model, evt, deps.limits);

    const candidateText = trace.finalText;
    if (candidateText) {
      await persistOutboundHomolog({
        phoneNumberId,
        to: from,
        externalMessageId: null,
        idempotencyKey: uniqueId("idem_conv_sim"),
        text: candidateText,
        origem: "backend",
      });
    }

    const historicoAteAqui = await getRecentHomologMessages(phoneNumberId, from, 50);
    const confirmedFields: string[] = []; // o motor de qualidade usa isto quando o chamador do relatório souber o TechnicalBriefing real — aqui fica vazio de propósito (ver nota do relatório: avaliação por turno não tem acesso ao briefing sem uma segunda leitura, feita pelo chamador se precisar).
    void historicoAteAqui;

    const { nextAction: backendNextAction, availableModelNames } = extractLatestQualificationData(trace.toolCalls);

    turns.push({
      turnIndex: i,
      clientMessage: clientMessages[i],
      candidateText,
      stopReason: trace.stopReason,
      toolCalls: trace.toolCalls,
      llmCalls: trace.llmCalls,
      totalTokens: trace.totalTokens,
      durationMs: trace.durationMs,
      shadowResultId,
      qualityFindings: candidateText
        ? evaluateResponseQuality({ candidateText, clientMessage: clientMessages[i], backendNextAction, confirmedFields, availableModelNamesProvidedByBackend: availableModelNames })
        : [],
    });
  }

  return { phoneNumberId, from, turns };
}
