/**
 * meta_brain_shadow_runner.ts — Fase 3.3 (2026-10-21).
 *
 * Orquestra um turno completo em MODO SOMBRA: reaproveita `ValeriaLlmBrain`
 * (mesmo loop de tool-calling, mesmos limites, mesmo lock de concorrência
 * por conversa) injetando `executeToolInShadowMode`
 * (`meta_brain_shadow_tools.ts`) no lugar do executor real — nunca um
 * segundo cérebro com lógica comercial paralela (seção 2 do pedido).
 *
 * NUNCA produz um envio real: o `OutboundReplyRequest` que o cérebro
 * devolve é só DADO, persistido para revisão — este módulo nunca importa
 * nem chama `meta_message_sender.ts`.
 *
 * LIMITAÇÃO ARQUITETURAL CONHECIDA (seção 3/7 do pedido — "interrompa a
 * implementação desse caminho e apresente o bloqueio" quando a garantia
 * não é possível com a arquitetura existente):
 *
 *   `atualizar_qualificacao` (EXTERNAL_EFFECT) hoje mistura, numa única
 *   função (`executeAtualizarQualificacao`, meta_brain_tools.ts), o
 *   CÁLCULO da decisão comercial (resolveProductMatch/
 *   validateMatchedProduct/computeQualificationState/computeNextAction —
 *   em si, leitura/puro) com a PERSISTÊNCIA do resultado
 *   (saveCatalogDraft/saveTechnicalBriefing — WRITE) e, quando a
 *   qualificação fecha, o acionamento de efeito externo
 *   (executeReadyCatalogDraftSideEffects/requestQuoteReview —
 *   EXTERNAL_EFFECT). Não existe, na arquitetura atual, um ponto de
 *   entrada que calcule a decisão SEM persistir/acionar o efeito.
 *
 *   Separar essas responsabilidades dentro de `executeAtualizarQualificacao`
 *   seria alterar o comportamento de uma função já coberta por outras
 *   fases (e usada pelo caminho real, mesmo que não publicado ainda) —
 *   fora do escopo autorizado desta fase ("evite modificar o comportamento
 *   do backend já publicado", requisito da Fase 3.1B, reafirmado aqui).
 *
 *   Decisão tomada (bloqueio reportado, não contornado): o modo sombra
 *   NUNCA executa `atualizar_qualificacao`/`transferir_para_humano` de
 *   verdade — o resultado fica como "EFEITO SIMULADO", e a resposta
 *   candidata gerada para esses casos NÃO reflete uma decisão real do
 *   backend de qualificação (só o que o modelo formula a partir do
 *   registro de intenção simulado). `buscar_contexto_da_conversa` e
 *   `consultar_catalogo` (READ) continuam respondendo com dados REAIS —
 *   então o modo sombra já serve para avaliar saudação, leitura de
 *   catálogo/contexto e tom de voz, mas AINDA NÃO para avaliar a pergunta
 *   de qualificação seguinte que o backend real escolheria. Ver relatório
 *   da Fase 3.3, item 11, para a pendência completa.
 */
import type { LlmToolCallingClient } from "./llm_tool_calling_client";
import { ValeriaLlmBrain, DEFAULT_BRAIN_LIMITS, type BrainLimits, type BrainTurnTrace, type BrainToolExecutor } from "./meta_brain_llm";
import { executeToolInShadowMode } from "./meta_brain_shadow_tools";
import { findToolClassification } from "./commercial_tools_classification";
import { getRecentHomologMessages } from "./meta_conversation_adapter";
import { persistShadowResult, type ShadowCommercialDecision, type ShadowToolCallRecord } from "./meta_brain_shadow_store";
import type { InboundConversationEvent } from "./meta_brain_interface";

export interface ShadowTurnRunResult {
  shadowResultId: string;
  trace: BrainTurnTrace;
}

function conversationKeyOf(phoneNumberId: string, from: string): string {
  return `${phoneNumberId}__${from}`;
}

/**
 * Nunca reflete uma decisão real quando a última chamada de
 * `atualizar_qualificacao` foi simulada (ver limitação no topo do arquivo)
 * — só extrai uma decisão quando, por algum motivo futuro, a ferramenta
 * tiver sido executada de verdade (hoje, nunca acontece no modo sombra).
 */
function extractCommercialDecision(toolCalls: BrainTurnTrace["toolCalls"]): ShadowCommercialDecision | null {
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const call = toolCalls[i];
    if (call.toolName !== "atualizar_qualificacao" || !call.ok || call.simulated) continue;
    const data = call.resultData as { qualificationStatus?: string; nextAction?: string } | null;
    if (data) return { qualificationStatus: data.qualificationStatus ?? null, nextAction: data.nextAction ?? null };
  }
  return null;
}

export async function runShadowTurn(
  client: LlmToolCallingClient,
  model: string,
  evt: InboundConversationEvent,
  limits: BrainLimits = DEFAULT_BRAIN_LIMITS,
  /**
   * FASE 3.6H.1 — permite trocar o executor de ferramentas sem duplicar
   * nenhuma lógica desta função. Nunca usado por produção (nenhum
   * caminho de produção chama `runShadowTurn` hoje) — existe para que
   * `local_shadow_conversation_harness.ts`/`run_real_shadow_test_cli.ts`
   * (harness de teste/piloto real, sempre Firestore Emulator) possam
   * injetar `executeToolForRealTestHarness`
   * (local_real_test_harness_tools.ts), que usa identidade/nome REAIS
   * mantendo todo efeito comercial simulado. Omitido, o comportamento é
   * IDÊNTICO ao de antes desta fase (`executeToolInShadowMode`).
   */
  toolExecutor: BrainToolExecutor = executeToolInShadowMode
): Promise<ShadowTurnRunResult> {
  const conversationKey = conversationKeyOf(evt.message.phoneNumberId, evt.message.from);

  // "Versão" da conversa ANTES deste turno — usada pela revisão humana
  // (meta_brain_shadow_store.ts) para recusar aprovar uma resposta que já
  // ficou desatualizada por uma mensagem mais nova do cliente.
  const latestBeforeTurn = await getRecentHomologMessages(evt.message.phoneNumberId, evt.message.from, 1);
  const conversationStateVersionAtGeneration = latestBeforeTurn.length > 0 ? latestBeforeTurn[latestBeforeTurn.length - 1].timestampMs : evt.message.timestampMs;

  const brain = new ValeriaLlmBrain(client, model, limits, toolExecutor);
  const { reply, trace } = await brain.handleInboundEventWithTrace(evt);

  const toolCallRecords: ShadowToolCallRecord[] = trace.toolCalls.map((t) => ({
    toolName: t.toolName,
    effectClass: findToolClassification(t.toolName)?.effectClass ?? null,
    simulated: t.simulated,
    ok: t.ok,
    errorCode: t.errorCode,
    arguments: t.arguments,
    resultData: t.resultData,
  }));

  const shadowResultId = await persistShadowResult({
    conversationKey,
    phoneNumberId: evt.message.phoneNumberId,
    from: evt.message.from,
    inboundExternalMessageId: evt.message.externalMessageId,
    promptVersion: trace.promptVersion,
    providerName: trace.providerName,
    model: trace.model,
    candidateText: reply?.text ?? trace.finalText,
    stopReason: trace.stopReason,
    toolCalls: toolCallRecords,
    commercialDecision: extractCommercialDecision(trace.toolCalls),
    durationMs: trace.durationMs,
    totalTokens: trace.totalTokens,
    conversationStateVersionAtGeneration,
    lockToken: trace.lockToken,
    lockStillOwnedAtEnd: trace.lockStillOwnedAtEnd,
  });

  return { shadowResultId, trace };
}
