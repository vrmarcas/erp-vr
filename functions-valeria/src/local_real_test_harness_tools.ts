/**
 * local_real_test_harness_tools.ts — Fase 3.6H.1 (2026-10-22).
 *
 * ACHADO REAL (análise do Piloto 01, executado com OpenAI real):
 * `suggestAskName` saiu `false` mesmo com o cliente nunca identificado e
 * `jaPerguntado:false` — a causa não era a lógica de
 * `meta_name_identification.ts`/`meta_identity_bridge.ts` (provada correta
 * por 22+15 testes, Fase 3.6H), e sim que `run_real_pilot_cli.ts` roda a
 * conversa via `runScriptedShadowConversation` → `runShadowTurn` →
 * `executeToolInShadowMode` (meta_brain_shadow_tools.ts), cujas
 * dependências de `atualizar_qualificacao` substituem TANTO os efeitos
 * comerciais (rascunho/handoff/orçamento — corretamente simulados, por
 * design) QUANTO a identificação por nome por um stub fixo
 * (`describeNameSignalForShadow`, `describeAtendimentoIdentityForShadow`)
 * que SEMPRE devolve `NAO_IDENTIFICADO`/`suggestAskNameNow:false` —
 * decisão original e correta para o modo sombra de PRODUÇÃO (nunca
 * grava nada no estado real de uma conversa real), mas que também
 * desativa por completo a identificação por nome durante o piloto —
 * justamente a funcionalidade que a Fase 3.6H pediu para validar.
 *
 * ESCOPO DO FIX: nunca altera `meta_brain_shadow_tools.ts`/
 * `executeToolInShadowMode` (preserva 100% do comportamento do modo
 * sombra de produção, caso um dia seja ligado a tráfego real) — este
 * módulo é usado SÓ pelo harness de teste/piloto real
 * (`local_shadow_conversation_harness.ts`, `run_real_shadow_test_cli.ts`),
 * que já é, por construção, exclusivo do Firestore Emulator
 * (`assertRealCallPreconditions({requireEmulatorOnly:true})`, checado
 * ANTES de qualquer chamada paga). Usar a identidade/nome REAIS aqui
 * nunca toca produção — só a coleção `atendimentos` do Emulator, sob um
 * `phoneNumberId`/`from` sintéticos do próprio harness.
 *
 * Única diferença em relação a `__TEST_ONLY_SHADOW_ATUALIZAR_QUALIFICACAO_DEPS`:
 * `resolveHandoffIdentity`/`recordNameSignal` usam as funções REAIS
 * (`meta_identity_bridge.ts`) — todo o resto (rascunho de catálogo,
 * handoff, orçamento personalizado) continua 100% simulado, exatamente
 * como a configuração da Fase 3.6H exige ("ferramentas comerciais
 * simuladas"). `transferir_para_humano` nunca muda aqui (fora do escopo
 * deste achado — não lida com nome).
 */
import {
  executeTool,
  validateToolInputForShadow,
  executeAtualizarQualificacao,
  executeTransferirParaHumano,
  type AtualizarQualificacaoInput,
  type TransferirParaHumanoInput,
} from "./meta_brain_tools";
import { findToolClassification } from "./commercial_tools_classification";
import {
  loadCatalogDraftShadow,
  saveCatalogDraftShadow,
  markCatalogDraftPromotedShadow,
  loadTechnicalBriefingShadow,
  saveTechnicalBriefingShadow,
} from "./meta_brain_shadow_commercial_state";
import { describeReadyCatalogDraftEffectsForShadow, describeQuoteReviewForShadow, describeCustomQuoteForShadow } from "./meta_brain_shadow_commercial_effects";
import { resolveAtendimentoIdForHandoff, recordNameSignal } from "./meta_identity_bridge";
import { validateTrustedExecutionContext, type TrustedExecutionContext } from "./meta_brain_execution_context";
import type { ShadowToolOutcome, ShadowToolErrorCode } from "./meta_brain_shadow_tools";
import { __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS } from "./meta_brain_shadow_tools";

/** Exportado para teste de paridade — nunca para uso em produção (ver header do arquivo). */
export const REAL_TEST_HARNESS_ATUALIZAR_QUALIFICACAO_DEPS = {
  loadCatalogDraft: loadCatalogDraftShadow,
  saveCatalogDraft: saveCatalogDraftShadow,
  markCatalogDraftPromoted: markCatalogDraftPromotedShadow,
  loadTechnicalBriefing: loadTechnicalBriefingShadow,
  saveTechnicalBriefing: saveTechnicalBriefingShadow,
  executeReadyCatalogDraftSideEffects: describeReadyCatalogDraftEffectsForShadow,
  requestQuoteReview: describeQuoteReviewForShadow,
  prepareCustomQuote: describeCustomQuoteForShadow,
  // ÚNICA diferença em relação ao modo sombra de produção — ver header.
  resolveHandoffIdentity: resolveAtendimentoIdForHandoff,
  recordNameSignal,
  // FASE 3.7B — o briefing técnico aqui é sempre SHADOW (`saveTechnicalBriefingShadow`,
  // coleção isolada), nunca o dado real — projetar isso no painel real do
  // ERP produziria um briefing fictício num atendimento real. No-op, mesma
  // disciplina do modo sombra de produção.
  projectTechnicalBriefingToPainel: async () => {},
  reconcileTechnicalBriefingProjection: async () => ({ ok: true as const }),
  markTechnicalBriefingPainelSyncFailure: async () => {},
  // Rodada "fechar o fluxo de material não cadastrado" (2026-12-04) —
  // mesma disciplina do resto deste harness: nunca toca o estado real
  // de uma conversa (`valeria_meta_homolog_conversas`), só o Firestore
  // Emulator/dados isolados de teste.
  setModoAtendimentoHomolog: async () => {},
  // Rodada "corrigir confirmação ao cliente no handoff humano"
  // (2026-12-04) — mesma disciplina acima: nunca toca estado real.
  setModoAtendimentoHumanoComHandoffPendente: async () => ({ triggered: false }),
};

const REAL_TEST_HARNESS_TOOL_HANDLERS: Record<string, (validatedInput: unknown, context: TrustedExecutionContext) => Promise<unknown>> = {
  atualizar_qualificacao: (input, context) => executeAtualizarQualificacao(input as AtualizarQualificacaoInput, context, REAL_TEST_HARNESS_ATUALIZAR_QUALIFICACAO_DEPS),
  transferir_para_humano: (input, context) => executeTransferirParaHumano(input as TransferirParaHumanoInput, context, __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS),
};

/**
 * Mesma estrutura/contrato de `executeToolInShadowMode` (nunca uma
 * segunda implementação de validação/classificação) — só troca, para
 * `atualizar_qualificacao`, as dependências de identidade/nome por reais.
 * Usado SÓ por harnesses de teste/piloto real contra o Firestore
 * Emulator — nunca importado por `meta_webhook.ts` nem por qualquer
 * caminho de produção.
 */
export async function executeToolForRealTestHarness(toolName: string, rawArgs: unknown, context: TrustedExecutionContext): Promise<ShadowToolOutcome> {
  const classification = findToolClassification(toolName);
  if (!classification) {
    return {
      ok: false,
      data: null,
      errorCode: "TOOL_NOT_REGISTERED",
      errorMessage: `Ferramenta "${toolName}" não registrada em commercial_tools_classification.ts — harness de teste real nunca executa ferramenta sem classificação.`,
      simulated: false,
      effectClass: null,
    };
  }

  const contextCheck = validateTrustedExecutionContext(context);
  if (!contextCheck.ok) {
    return { ok: false, data: null, errorCode: "INVALID_EXECUTION_CONTEXT" as ShadowToolErrorCode, errorMessage: contextCheck.message, simulated: false, effectClass: classification.effectClass };
  }

  if (classification.effectClass === "PURE" || classification.effectClass === "READ") {
    const real = await executeTool(toolName, rawArgs, context);
    return { ok: real.ok, data: real.data, errorCode: real.errorCode, errorMessage: real.errorMessage, simulated: false, effectClass: classification.effectClass };
  }

  const validated = validateToolInputForShadow(toolName, rawArgs);
  if (!validated.ok) {
    return { ok: false, data: null, errorCode: "VALIDATION_ERROR", errorMessage: validated.errorMessage, simulated: true, effectClass: classification.effectClass };
  }

  const handler = REAL_TEST_HARNESS_TOOL_HANDLERS[toolName];
  if (!handler) {
    return {
      ok: true,
      simulated: true,
      errorCode: null,
      errorMessage: null,
      effectClass: classification.effectClass,
      data: {
        shadowSimulated: true,
        toolName,
        effectClass: classification.effectClass,
        validatedArguments: validated.data,
        note: "EFEITO COMERCIAL SIMULADO (harness de teste real) — nenhuma escrita comercial real, nenhuma chamada HTTP e nenhum envio foram executados. Esta ferramenta ainda não tem um caminho registrado (ver REAL_TEST_HARNESS_TOOL_HANDLERS).",
      },
    };
  }

  try {
    const data = await handler(validated.data, context);
    // "simulated:true" aqui descreve o EFEITO COMERCIAL (rascunho/handoff/orçamento),
    // nunca a identificação por nome — que, para esta ferramenta, agora é
    // sempre real (ver REAL_TEST_HARNESS_ATUALIZAR_QUALIFICACAO_DEPS).
    return { ok: true, data, errorCode: null, errorMessage: null, simulated: true, effectClass: classification.effectClass };
  } catch (e) {
    console.error(`[local_real_test_harness_tools] falha ao executar "${toolName}":`, (e as Error).message);
    return { ok: false, data: null, errorCode: "EXECUTION_ERROR", errorMessage: "Erro ao executar a ferramenta no harness de teste real.", simulated: true, effectClass: classification.effectClass };
  }
}
