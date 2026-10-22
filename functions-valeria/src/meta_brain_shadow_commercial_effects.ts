/**
 * meta_brain_shadow_commercial_effects.ts — Fase 3.4 (2026-10-21).
 *
 * Descreve, sem executar, os efeitos que o caminho REAL produziria —
 * reaproveitando as MESMAS verificações de elegibilidade do caminho real
 * (`loadVitreProduct`, `findGroupOf`, `validateMatchedProduct`,
 * `draftDocId`), nunca uma segunda implementação da regra de negócio
 * (seção 2/4 do pedido). A única diferença do caminho real
 * (`executeReadyCatalogDraftSideEffects`, commercial_quote_orchestrator.ts)
 * é que este módulo NUNCA chama `createVitreDraftIfNotExists` (grava
 * `vitre_orcamentos`) nem `requestQuoteReview` (handoff real/HTTP) — ambos
 * ficam de fora por construção (nem são importados aqui).
 *
 * `CommercialSideEffectResult.simulated` (adicionado nesta fase,
 * opcional, nunca setado pelo caminho real) marca explicitamente que o
 * resultado veio deste descritor — nunca confundível com uma execução
 * real, mesmo lendo o JSON do resultado fora de contexto.
 */
import type { CommercialSideEffectInput, CommercialSideEffectResult } from "./commercial_quote_orchestrator";
import { validateMatchedProduct } from "./qualification_engine";
import { loadVitreProduct, findGroupOf } from "./catalog_tools_helpers";
import { draftDocId } from "./vitre_draft_writer";
import type { RequestQuoteReviewInput, RequestQuoteReviewResult } from "./human_handoff_types";
import { emptyNameState, type NameIdentificationState } from "./meta_name_identification";

function simulatedFail(errorCode: string): CommercialSideEffectResult {
  return { executed: false, draftCreated: false, alreadyExisted: false, quoteId: null, handoffRequested: false, errorCode, simulated: true };
}

/**
 * Mesma cadeia de elegibilidade de `executeReadyCatalogDraftSideEffects`
 * (produto revalidado contra o Firestore real, preço real, mesmos códigos
 * de erro) — só não cria o rascunho Vitre nem aciona o handoff de
 * verdade. `quoteId` é o id DETERMINÍSTICO que SERIA usado (nunca lido de
 * um documento recém-criado, porque nenhum é criado).
 */
export async function describeReadyCatalogDraftEffectsForShadow(input: CommercialSideEffectInput): Promise<CommercialSideEffectResult> {
  if (!input.draft.matchedProductId) return simulatedFail("PRODUCT_NOT_FOUND");
  if (input.draft.fields.quantity == null || input.draft.fields.quantity <= 0) return simulatedFail("INVALID_QUANTITY");

  const produtoFinal = await loadVitreProduct(input.draft.matchedProductId);
  const groupFinal = findGroupOf(input.catalogGroups, input.draft.catalogGroupId);
  const validacaoFinal = validateMatchedProduct(input.draft.matchedProductId, groupFinal, produtoFinal);
  if (!validacaoFinal.valid) return simulatedFail(`INVALID_PRODUCT:${validacaoFinal.reasonCode}`);
  if (!produtoFinal?.precoVenda) return simulatedFail("PRICE_UNAVAILABLE");

  return {
    executed: true,
    draftCreated: true, // "seria criado" — ver `simulated:true`, nunca uma escrita real
    alreadyExisted: false,
    quoteId: draftDocId(input.conversationId),
    handoffRequested: true,
    errorCode: null,
    simulated: true,
  };
}

/**
 * Drop-in para `requestQuoteReview` (mesma assinatura) — nunca chama o
 * gateway real (`commercial_effects_gateway.ts`), nunca faz HTTP. Usado
 * tanto pela variante sombra de `atualizar_qualificacao` quanto de
 * `transferir_para_humano` (meta_brain_tools.ts).
 */
export async function describeQuoteReviewForShadow(input: RequestQuoteReviewInput): Promise<RequestQuoteReviewResult> {
  void input;
  return { ok: true, jaSolicitado: false, simulated: true };
}

/**
 * Drop-in sombra para `resolveAtendimentoIdForHandoff` (meta_identity_bridge.ts,
 * Fase 3.6B) — NUNCA toca `meta_identity_bridges`/`atendimentos` de
 * verdade (nem a coleção isolada de homologação de
 * `meta_conversation_adapter.ts`): devolve um identificador sintético
 * determinístico, só para que o caminho sombra de
 * `atualizar_qualificacao`/`transferir_para_humano` continue exercitável
 * sem nenhum efeito real — igual ao resto do modo sombra.
 */
export async function describeAtendimentoIdentityForShadow(context: { conversationId: string; organizationId: string }): Promise<{ ok: true; atendimentoId: string; organizationId: string }> {
  return { ok: true, atendimentoId: `shadow_${context.conversationId}`, organizationId: context.organizationId };
}

/**
 * Drop-in sombra para `prepareCustomQuote` (meta_custom_quote_orchestrator.ts,
 * Fase 3.6D) — NUNCA chama action_executor.ts/quote_core.ts de verdade,
 * nunca cria orçamento real nem simula um preço. Sempre devolve o mesmo
 * resultado neutro (nenhum efeito), consistente com o resto do modo
 * sombra: "estruturalmente impossível que isso dispare um efeito real".
 */
/**
 * Drop-in sombra para `recordNameSignal` (meta_identity_bridge.ts, Fase
 * 3.6G.1) — NUNCA toca o atendimento real. Devolve um estado NAO_IDENTIFICADO
 * fixo (nunca sugere perguntar nome no modo sombra — não há como persistir
 * `jaPerguntado` de forma coerente sem tocar estado real, então nunca
 * sugere, só para nunca mentir "já perguntei" sem ter perguntado).
 */
export async function describeNameSignalForShadow(): Promise<{ ok: true; state: NameIdentificationState; suggestAskNameNow: boolean }> {
  return { ok: true, state: emptyNameState(), suggestAskNameNow: false };
}

export async function describeCustomQuoteForShadow(): Promise<{
  outcome: "ALWAYS_HUMAN_TROFEU" | "REQUIRES_HUMAN_VALIDATION" | "UNSUPPORTED" | "TEMPORARILY_UNAVAILABLE" | "NEEDS_MORE_INFO" | "DRAFT_CREATED_PENDING_REVIEW" | "ALREADY_PREPARED" | "ENVIRONMENT_BLOCKED" | "IDENTITY_UNRESOLVED";
  orcamentoId: string | null;
  atendimentoId: string | null;
  handoffRequested: boolean;
  reason: string | null;
}> {
  // FASE 3.6K — achado real (auditoria do Piloto 03): `handoffRequested`
  // aqui SEMPRE era `false`, mesmo descrevendo o outcome
  // "REQUIRES_HUMAN_VALIDATION" (que, pela própria definição, SEMPRE
  // significa "um handoff seria/foi solicitado") — isso fazia o relatório
  // mostrar `customQuoteHandoffRequested:false` no turno em que o
  // handoff é "descrito" por aqui e `true` nos turnos seguintes (onde
  // meta_brain_tools.ts já marca como promovido e hardcoda `true`),
  // uma inconsistência só de relato, nunca um efeito real (este
  // descritor nunca grava nada de verdade, com ou sem este campo).
  // `true` aqui é só mais fiel ao que o outcome já significa.
  return { outcome: "REQUIRES_HUMAN_VALIDATION", orcamentoId: null, atendimentoId: null, handoffRequested: true, reason: "modo sombra — nunca prepara orçamento de verdade" };
}
