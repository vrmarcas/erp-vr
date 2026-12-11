/**
 * commercial_effects_gateway.ts — Fase 3.1A (2026-10-21).
 *
 * Interface injetável para operações EXTERNAL_EFFECT (hoje: handoff
 * humano via `atdSolicitarHumanoValeria`, que chama produção). O
 * chamador (`human_handoff.ts::requestQuoteReview`, e por extensão
 * `commercial_quote_orchestrator.ts`) nunca escolhe a implementação —
 * `getQuoteReviewGateway()` decide, baseado EXCLUSIVAMENTE em
 * `environment_guard.ts::resolveRuntimeEnvironment()`. Nenhum parâmetro
 * de chamada, resposta do LLM ou configuração fornecida pelo usuário pode
 * influenciar essa escolha — é testado explicitamente
 * (`commercial_effects_gateway.test.ts`, cenário "tentativa de
 * sobrescrever via parâmetro é ignorada").
 *
 * Em produção: comportamento 100% idêntico ao `human_handoff.ts`
 * original (mesma URL, mesmo payload, mesmo tratamento de erro) — só
 * movido para dentro de `ProductionQuoteReviewGateway`, nunca reescrito.
 * Em homologação: NUNCA faz uma chamada HTTP — grava uma simulação
 * isolada e devolve um resultado estruturado equivalente.
 * Em ambiente indeterminado: lança (via `assertEnvironmentForExternalEffect`),
 * nunca um fallback silencioso para nenhum dos dois lados.
 */
import * as admin from "firebase-admin";
import { assertEnvironmentForExternalEffect, isHomologInternaAutorizado, PRODUCTION_PROJECT_ID } from "./environment_guard";
import type { RequestQuoteReviewInput, RequestQuoteReviewResult } from "./human_handoff_types";

export interface QuoteReviewGateway {
  readonly kind: "production" | "simulated";
  requestQuoteReview(input: RequestQuoteReviewInput): Promise<RequestQuoteReviewResult>;
}

const REGION = "us-central1";
const ENDPOINT_URL = `https://${REGION}-${PRODUCTION_PROJECT_ID}.cloudfunctions.net/atdSolicitarHumanoValeria`;

/**
 * Fase 5 (2026-12-11, descontinuação do ChatVolt): o pedido de humano em PRODUÇÃO usa a credencial PRÓPRIA
 * `VALERIA_HANDOFF_SECRET` (Secret Manager, vinculada à Function da Meta ao publicar em produção), nunca mais o
 * segredo legado `erp_vr/valeria_config`. Homologação não muda: continua simulada e nunca lê credencial.
 */
export const HANDOFF_SECRET_NAME = "VALERIA_HANDOFF_SECRET";
async function loadSharedSecret(): Promise<string | null> {
  return process.env[HANDOFF_SECRET_NAME] || null;
}

/**
 * Comportamento IDÊNTICO ao `human_handoff.ts` original (Fase C.1,
 * 2026-09-19) — nenhuma lógica nova, só realocada para dentro da
 * interface injetável. `commercial_effects_gateway.test.ts` prova
 * byte-a-byte que a URL/payload/tratamento de erro não mudaram.
 */
export class ProductionQuoteReviewGateway implements QuoteReviewGateway {
  readonly kind = "production" as const;

  async requestQuoteReview(input: RequestQuoteReviewInput): Promise<RequestQuoteReviewResult> {
    const secret = await loadSharedSecret();
    if (!secret) {
      console.error("[human_handoff] VALERIA_HANDOFF_SECRET não vinculada — não foi possível solicitar QUOTE_REVIEW.");
      return { ok: false, jaSolicitado: false, error: "SHARED_SECRET_NOT_CONFIGURED" };
    }

    try {
      const res = await fetch(ENDPOINT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
        body: JSON.stringify({
          conversationId: input.conversationId,
          organizationId: input.organizationId,
          motivo: input.motivo,
          requestId: input.requestId,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; jaSolicitado?: boolean; error?: string };
      return { ok: !!data.ok, jaSolicitado: !!data.jaSolicitado, error: data.error };
    } catch (e) {
      console.error("[human_handoff] falha ao chamar atdSolicitarHumanoValeria:", (e as Error).message);
      return { ok: false, jaSolicitado: false, error: "REQUEST_FAILED" };
    }
  }
}

const SIMULATED_EFFECTS_COL = "valeria_meta_homolog_simulated_effects";

/**
 * Homologação — NUNCA chama `fetch`, nunca toca produção. Grava a
 * simulação numa coleção isolada (mesmo padrão de `meta_conversation_adapter.ts`)
 * só para auditoria/depuração dos testes, e devolve um resultado
 * estruturado equivalente ao que a produção devolveria em caso de
 * sucesso — para que o código chamador (`commercial_quote_orchestrator.ts`)
 * continue funcionando sem nenhuma alteração.
 */
export class SimulatedQuoteReviewGateway implements QuoteReviewGateway {
  readonly kind = "simulated" as const;

  async requestQuoteReview(input: RequestQuoteReviewInput): Promise<RequestQuoteReviewResult> {
    await admin
      .firestore()
      .collection(SIMULATED_EFFECTS_COL)
      .doc(input.requestId)
      .set({
        tipo: "quote_review_handoff",
        conversationId: input.conversationId,
        organizationId: input.organizationId,
        motivo: input.motivo,
        requestId: input.requestId,
        simuladoEm: Date.now(),
      });
    return { ok: true, jaSolicitado: false, simulated: true };
  }
}

/**
 * Fábrica — ÚNICO ponto de decisão de qual implementação usar. Nunca
 * aceita um parâmetro de override do chamador (de propósito — não há
 * NENHUM argumento nesta função).
 *
 * Etapa 8B (seção 1/6 do plano da Etapa 8A) — achado real: o projeto
 * dedicado da Central de Inteligência ("erp-vrmarcas-cia-interna", REAL,
 * não o gêmeo `demo-*` de teste local) é, por desenho,
 * `resolveRuntimeEnvironment()==="indeterminado"` para o classificador
 * ANTIGO (environment_guard.ts só conhece produção/erp-vrmarcas-homolog/
 * demo-*, nunca este projeto, criado bem depois) — sem este ajuste,
 * `assertEnvironmentForExternalEffect` lançaria ali e NENHUM efeito
 * externo (nem simulado) seria possível no projeto real da Central, só no
 * seu gêmeo de teste local via Emulator. Corrigido com o MESMO padrão já
 * usado por `commercial_tools_classification.ts::assertToolAllowedNow` —
 * `isHomologInternaAutorizado()` só é verdadeiro para este projeto EXATO
 * (ou seu gêmeo `demo-` sob o Emulator), nunca uma aceitação genérica de
 * "qualquer indeterminado". Continua fail-closed para TODO OUTRO projeto
 * indeterminado (lança, nunca cai para um dos dois gateways).
 */
export function getQuoteReviewGateway(): QuoteReviewGateway {
  try {
    const env = assertEnvironmentForExternalEffect("requestQuoteReview");
    if (env === "production") return new ProductionQuoteReviewGateway();
    return new SimulatedQuoteReviewGateway();
  } catch (e) {
    if (isHomologInternaAutorizado()) return new SimulatedQuoteReviewGateway();
    throw e;
  }
}
