/**
 * meta_brain_shadow_tools.ts — Fase 3.3 (2026-10-21), estendido na Fase 3.4
 * (2026-10-21) para reproduzir fielmente a decisão comercial determinística
 * de `atualizar_qualificacao`/`transferir_para_humano` sem nunca produzir
 * o efeito real.
 *
 * Regra estrutural, nunca dependente de `environment_guard.ts`:
 *  - PURE / READ → delega para `executeTool()` real (já gated por
 *    `assertToolAllowedNow`, só leitura, nenhum efeito possível por
 *    definição de classe) — dados REAIS (catálogo, produto), nunca
 *    inventados.
 *  - WRITE / EXTERNAL_EFFECT com um caminho sombra explícito registrado
 *    (`SHADOW_TOOL_HANDLERS`, hoje: `atualizar_qualificacao` e
 *    `transferir_para_humano`) → executa a MESMA função de decisão do
 *    caminho real (`executeAtualizarQualificacao`/
 *    `executeTransferirParaHumano`, meta_brain_tools.ts — nunca uma
 *    segunda implementação), mas com DEPENDÊNCIAS injetadas que nunca
 *    tocam o estado comercial real nem disparam um efeito externo de
 *    verdade: estado lido/gravado só em
 *    `valeria_meta_brain_shadow_commercial_state`
 *    (meta_brain_shadow_commercial_state.ts) e todo efeito
 *    (orçamento/handoff) substituído por uma DESCRIÇÃO estruturada
 *    (meta_brain_shadow_commercial_effects.ts).
 *  - WRITE / EXTERNAL_EFFECT SEM caminho sombra registrado → fail-closed,
 *    exatamente como a Fase 3.3: só valida a entrada (reaproveitando o
 *    MESMO validador da ferramenta real), nunca executa nada. Este é o
 *    comportamento padrão para qualquer ferramenta nova que ainda não
 *    tenha um caminho sombra explícito — "O executor shadow deve
 *    continuar fail-closed" (seção 7 do pedido da Fase 3.4): registrar um
 *    caminho sombra é sempre uma decisão explícita deste arquivo, nunca
 *    implícita por "a ferramenta existe".
 *
 * A classificação usada para decidir é SEMPRE a de
 * `commercial_tools_classification.ts` — nunca o nome da ferramenta, nunca
 * um campo definido pelo próprio chamador.
 */
import { executeTool, validateToolInputForShadow, executeAtualizarQualificacao, executeTransferirParaHumano, type ToolErrorCode, type AtualizarQualificacaoInput, type TransferirParaHumanoInput } from "./meta_brain_tools";
import { findToolClassification, type ToolEffectClass } from "./commercial_tools_classification";
import { loadCatalogDraftShadow, saveCatalogDraftShadow, markCatalogDraftPromotedShadow, loadTechnicalBriefingShadow, saveTechnicalBriefingShadow } from "./meta_brain_shadow_commercial_state";
import { describeReadyCatalogDraftEffectsForShadow, describeQuoteReviewForShadow, describeAtendimentoIdentityForShadow, describeCustomQuoteForShadow, describeNameSignalForShadow } from "./meta_brain_shadow_commercial_effects";
import { validateTrustedExecutionContext, type TrustedExecutionContext } from "./meta_brain_execution_context";

export type ShadowToolErrorCode = ToolErrorCode | "VALIDATION_ERROR";

export interface ShadowToolOutcome {
  ok: boolean;
  data: unknown;
  errorCode: ShadowToolErrorCode | null;
  errorMessage: string | null;
  /** true quando este resultado é uma SIMULAÇÃO (nenhum efeito real executado) — nunca omitido, para que quem gravar/avaliar o resultado nunca confunda com um efeito real. */
  simulated: boolean;
  effectClass: ToolEffectClass | null;
}

/**
 * Dependências sombra de `atualizar_qualificacao` — mesmo estado
 * (CatalogDraft/TechnicalBriefing) do caminho real, só que lido/gravado
 * exclusivamente na coleção isolada do modo sombra, e os dois pontos de
 * efeito externo (criar rascunho+handoff, ou só handoff) substituídos por
 * descrições — nunca uma escrita real nem uma chamada HTTP real.
 */
/** Exportado só para teste de paridade (meta_brain_shadow_commercial_parity_firestore_emulator.test.ts) chamar executeAtualizarQualificacao diretamente com as MESMAS dependências que este executor usa internamente — nunca para uso em código de produção. */
export const __TEST_ONLY_SHADOW_ATUALIZAR_QUALIFICACAO_DEPS = {
  loadCatalogDraft: loadCatalogDraftShadow,
  saveCatalogDraft: saveCatalogDraftShadow,
  markCatalogDraftPromoted: markCatalogDraftPromotedShadow,
  loadTechnicalBriefing: loadTechnicalBriefingShadow,
  saveTechnicalBriefing: saveTechnicalBriefingShadow,
  executeReadyCatalogDraftSideEffects: describeReadyCatalogDraftEffectsForShadow,
  requestQuoteReview: describeQuoteReviewForShadow,
  resolveHandoffIdentity: describeAtendimentoIdentityForShadow,
  prepareCustomQuote: describeCustomQuoteForShadow,
  recordNameSignal: describeNameSignalForShadow,
  // FASE 3.7B — nunca escreve no painel real de Atendimentos em modo
  // sombra (mesma disciplina de todo o resto deste objeto: só estado
  // isolado/descrições, nunca efeito real) — no-op explícito, não um
  // "esquecido".
  projectTechnicalBriefingToPainel: async () => {},
  reconcileTechnicalBriefingProjection: async () => ({ ok: true as const }),
  markTechnicalBriefingPainelSyncFailure: async () => {},
  // Rodada "fechar o fluxo de material não cadastrado" (2026-12-04) —
  // mesma disciplina do resto deste objeto: modo sombra nunca bloqueia
  // IA de verdade (nenhuma conversa real é afetada por uma simulação).
  setModoAtendimentoHomolog: async () => {},
  // Rodada "corrigir confirmação ao cliente no handoff humano"
  // (2026-12-04) — mesma disciplina acima: modo sombra nunca agenda
  // confirmação real, nunca bloqueia IA de verdade.
  setModoAtendimentoHumanoComHandoffPendente: async () => ({ triggered: false }),
};

/** Exportado só para teste de paridade — ver nota acima. */
export const __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS = { requestQuoteReview: describeQuoteReviewForShadow, resolveHandoffIdentity: describeAtendimentoIdentityForShadow };

/**
 * Registro explícito de quais ferramentas WRITE/EXTERNAL_EFFECT têm um
 * caminho sombra fiel — nunca inferido de "a ferramenta existe". Qualquer
 * ferramenta nova fica fail-closed (bloco "senão" abaixo) até alguém
 * registrar aqui, deliberadamente, um caminho seguro para ela.
 */
const SHADOW_TOOL_HANDLERS: Record<string, (validatedInput: unknown, context: TrustedExecutionContext) => Promise<unknown>> = {
  atualizar_qualificacao: (input, context) => executeAtualizarQualificacao(input as AtualizarQualificacaoInput, context, __TEST_ONLY_SHADOW_ATUALIZAR_QUALIFICACAO_DEPS),
  transferir_para_humano: (input, context) => executeTransferirParaHumano(input as TransferirParaHumanoInput, context, __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS),
};

export async function executeToolInShadowMode(toolName: string, rawArgs: unknown, context: TrustedExecutionContext): Promise<ShadowToolOutcome> {
  const classification = findToolClassification(toolName);
  if (!classification) {
    return {
      ok: false,
      data: null,
      errorCode: "TOOL_NOT_REGISTERED",
      errorMessage: `Ferramenta "${toolName}" não registrada em commercial_tools_classification.ts — modo sombra nunca executa ferramenta sem classificação.`,
      simulated: false,
      effectClass: null,
    };
  }

  // FASE 3.5G — mesma checagem fail-closed do caminho real (nunca prossegue sem identidade resolvida pelo backend).
  const contextCheck = validateTrustedExecutionContext(context);
  if (!contextCheck.ok) {
    return { ok: false, data: null, errorCode: "INVALID_EXECUTION_CONTEXT" as ShadowToolErrorCode, errorMessage: contextCheck.message, simulated: false, effectClass: classification.effectClass };
  }

  if (classification.effectClass === "PURE" || classification.effectClass === "READ") {
    const real = await executeTool(toolName, rawArgs, context);
    return { ok: real.ok, data: real.data, errorCode: real.errorCode, errorMessage: real.errorMessage, simulated: false, effectClass: classification.effectClass };
  }

  // WRITE / EXTERNAL_EFFECT — entrada SEMPRE validada pelo MESMO validador da ferramenta real, nunca pulado.
  const validated = validateToolInputForShadow(toolName, rawArgs);
  if (!validated.ok) {
    return { ok: false, data: null, errorCode: "VALIDATION_ERROR", errorMessage: validated.errorMessage, simulated: true, effectClass: classification.effectClass };
  }

  const shadowHandler = SHADOW_TOOL_HANDLERS[toolName];
  if (!shadowHandler) {
    // Fail-closed (padrão da Fase 3.3, preservado): nenhum caminho sombra
    // registrado para esta ferramenta — nunca executa nada, só confirma
    // que a entrada seria válida.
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
        note: "EFEITO SIMULADO (modo sombra) — nenhuma escrita real, nenhuma chamada HTTP de produção/homologação e nenhum envio foram executados. Esta ferramenta ainda não tem um caminho sombra fiel registrado (ver SHADOW_TOOL_HANDLERS).",
      },
    };
  }

  try {
    const data = await shadowHandler(validated.data, context);
    return { ok: true, data, errorCode: null, errorMessage: null, simulated: true, effectClass: classification.effectClass };
  } catch (e) {
    console.error(`[meta_brain_shadow_tools] falha ao executar "${toolName}" em modo sombra:`, (e as Error).message);
    return { ok: false, data: null, errorCode: "EXECUTION_ERROR", errorMessage: "Erro ao executar a ferramenta em modo sombra.", simulated: true, effectClass: classification.effectClass };
  }
}
