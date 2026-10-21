/**
 * human_handoff.ts — ValerIA 2.0, Fase C.1 (endurecimento operacional, 2026-09-19).
 * Refatorado na Fase 3.1A (2026-10-21) — ver nota abaixo.
 *
 * QUOTE_REVIEW precisa acionar `requiresHuman`/`valeria_handoffs` no
 * atendimento — mecanismo que vive em `functions/src/atendimentos.ts`
 * (`solicitarHumanoCore`), codebase separado de `functions-valeria`.
 * Ao contrário de `vitre_draft_writer.ts` (onde replicar a escrita foi a
 * opção mais segura), aqui a decisão foi a OPOSTA: `solicitarHumanoCore`
 * tem efeitos colaterais que não é seguro adivinhar/reimplementar (ex.:
 * notificações, auditoria, possíveis side-effects futuros) — replicar a
 * escrita arriscaria divergir silenciosamente do comportamento real do
 * handoff humano em produção. Por isso esta é a opção 3 do plano
 * aprovado: chamar o endpoint HTTP JÁ EXISTENTE e JÁ AUTENTICADO
 * `atdSolicitarHumanoValeria` (`functions/src/atendimentos.ts:1317`) —
 * criado especificamente para a ValerIA pedir handoff, já idempotente
 * (`requestId`), já com o mesmo padrão de auth Bearer compartilhado
 * (`erp_vr/valeria_config.secret`, lido aqui do MESMO Firestore, nunca
 * hardcoded). Server-to-server: o LLM não decide nem participa desta
 * chamada — ela acontece dentro da MESMA invocação de
 * valeriaUpdateCatalogQualification.
 *
 * FASE 3.1A — achado real da auditoria de integração com o futuro cérebro
 * Meta: esta função tinha (e, via `ProductionQuoteReviewGateway`, ainda
 * tem, SEM NENHUMA MUDANÇA DE COMPORTAMENTO) um endpoint de produção
 * hardcoded. Reutilizar `executeReadyCatalogDraftSideEffects` (que chama
 * esta função) em processo, dentro do pacote isolado de homologação,
 * faria uma chamada HTTP REAL e autenticada à produção. Corrigido
 * injetando a implementação via `commercial_effects_gateway.ts` —
 * `getQuoteReviewGateway()` decide produção vs. homologação/simulado
 * EXCLUSIVAMENTE a partir de `environment_guard.ts` (nunca de um
 * parâmetro desta função, nunca de resposta do LLM). A assinatura pública
 * `requestQuoteReview(input)` é EXATAMENTE a mesma de antes — nenhum
 * chamador (`commercial_quote_orchestrator.ts` incluído) precisa mudar
 * uma linha. Prova de compatibilidade: `commercial_effects_gateway.test.ts`
 * confirma que, em ambiente "production", o comportamento (URL, payload,
 * tratamento de erro) é byte-a-byte idêntico ao desta função antes da
 * Fase 3.1A.
 */
import { getQuoteReviewGateway } from "./commercial_effects_gateway";
import type { RequestQuoteReviewInput, RequestQuoteReviewResult } from "./human_handoff_types";

export type { RequestQuoteReviewInput, RequestQuoteReviewResult };

/**
 * Preserva a garantia original (nunca lança — sempre devolve um
 * `RequestQuoteReviewResult`): `getQuoteReviewGateway()` lança quando o
 * ambiente é indeterminado (fail-closed, de propósito), mas essa exceção
 * é capturada aqui e convertida num retorno seguro, exatamente como
 * qualquer outra falha desta função já era tratada antes da Fase 3.1A.
 */
export async function requestQuoteReview(input: RequestQuoteReviewInput): Promise<RequestQuoteReviewResult> {
  try {
    const gateway = getQuoteReviewGateway();
    return await gateway.requestQuoteReview(input);
  } catch (e) {
    console.error("[human_handoff] bloqueado por ambiente indeterminado:", (e as Error).message);
    return { ok: false, jaSolicitado: false, error: "ENVIRONMENT_INDETERMINATE" };
  }
}
