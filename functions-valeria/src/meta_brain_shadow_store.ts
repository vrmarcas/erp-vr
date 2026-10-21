/**
 * meta_brain_shadow_store.ts — Fase 3.3 (2026-10-21).
 *
 * Persistência e revisão humana das respostas candidatas do MODO SOMBRA —
 * coleção isolada `valeria_meta_brain_shadow_results`, nunca misturada com
 * `valeria_meta_sends`/`valeria_meta_homolog_conversas` (coleções de envio
 * e conversa REAL).
 *
 * SEGURANÇA ESTRUTURAL (seção 5 do pedido): nada neste arquivo referencia
 * `meta_message_sender.ts` nem qualquer mecanismo de envio — aprovar um
 * resultado aqui só muda um campo `review.status` num documento; é
 * estruturalmente impossível que isso dispare uma mensagem real (não há
 * import, não há chamada HTTP, não há fila). O envio real continua sendo
 * uma operação completamente separada e não implementada por este módulo
 * (pendência explícita para uma fase futura, nunca decidida aqui).
 *
 * Cada geração cria um documento NOVO (id autogerado pelo Firestore) —
 * nunca sobrescreve um resultado anterior da mesma conversa/mensagem, para
 * preservar o histórico de auditoria mesmo quando a mesma mensagem é
 * reprocessada várias vezes durante testes manuais.
 */
import * as admin from "firebase-admin";
import { getRecentHomologMessages } from "./meta_conversation_adapter";

export const SHADOW_RESULTS_COL = "valeria_meta_brain_shadow_results";

export type ShadowReviewStatus = "PENDING" | "APPROVED" | "REJECTED" | "NEEDS_ADJUSTMENT";

export interface ShadowToolCallRecord {
  toolName: string;
  effectClass: string | null;
  simulated: boolean;
  ok: boolean;
  errorCode: string | null;
  /** Argumentos já validados pelo validador da própria ferramenta (nunca o raw cru não validado). */
  arguments: unknown;
  resultData: unknown;
}

export interface ShadowCommercialDecision {
  qualificationStatus: string | null;
  nextAction: string | null;
}

export interface ShadowReview {
  status: ShadowReviewStatus;
  reviewedAt: number | null;
  reviewerNote: string | null;
}

export interface ShadowResultDoc {
  id: string;
  conversationKey: string;
  phoneNumberId: string;
  from: string;
  inboundExternalMessageId: string;
  promptVersion: string;
  providerName: string;
  model: string;
  candidateText: string | null;
  stopReason: string;
  toolCalls: ShadowToolCallRecord[];
  commercialDecision: ShadowCommercialDecision | null;
  durationMs: number;
  totalTokens: number;
  createdAt: number;
  /** Timestamp (ms) da mensagem mais recente conhecida no momento em que a resposta foi gerada — usado para detectar contexto obsoleto na revisão (seção 5 do pedido). */
  conversationStateVersionAtGeneration: number;
  lockToken: string | null;
  lockStillOwnedAtEnd: boolean;
  review: ShadowReview;
}

export type PersistShadowResultInput = Omit<ShadowResultDoc, "id" | "createdAt" | "review">;

/**
 * Persiste uma resposta candidata. Quando `lockStillOwnedAtEnd` é `false`
 * (execução obsoleta — cenário 13 do pedido: "execução antiga tentando
 * persistir resultado"), o registro É gravado (nunca descartado
 * silenciosamente — requisito de auditoria), mas a revisão já nasce
 * `REJECTED` com um motivo automático, nunca `PENDING` como se fosse uma
 * resposta válida para avaliação.
 */
/**
 * FASE 3.5E — achado real (gpt-5-mini, 2026-10-21): uma resposta sem
 * texto utilizável (vazia ou truncada por limite de tokens) NUNCA pode
 * nascer `PENDING` como se fosse uma candidata válida esperando revisão
 * humana — isso é um estado TÉCNICO DE FALHA, nunca uma decisão de
 * qualidade comercial a avaliar. `stopReason==="FINAL_TEXT"` com
 * `candidateText` não vazio é a ÚNICA combinação que nasce `PENDING`.
 */
function computeInitialReview(input: PersistShadowResultInput, now: number): ShadowReview {
  if (!input.lockStillOwnedAtEnd) {
    return {
      status: "REJECTED",
      reviewedAt: now,
      reviewerNote: "Descartado automaticamente: execução obsoleta — o lock de turno desta conversa já pertencia a outra execução quando este resultado terminou de ser gerado (nunca tratado como resposta atual).",
    };
  }
  if (input.stopReason !== "FINAL_TEXT" || !input.candidateText || input.candidateText.trim().length === 0) {
    return {
      status: "REJECTED",
      reviewedAt: now,
      reviewerNote: `Descartado automaticamente: resultado técnico "${input.stopReason}" nunca é uma resposta candidata válida (texto ausente/vazio) — nunca aprovável como está, precisa de nova geração.`,
    };
  }
  return { status: "PENDING", reviewedAt: null, reviewerNote: null };
}

export async function persistShadowResult(input: PersistShadowResultInput): Promise<string> {
  const ref = admin.firestore().collection(SHADOW_RESULTS_COL).doc();
  const now = Date.now();

  const review = computeInitialReview(input, now);

  const doc: ShadowResultDoc = { id: ref.id, createdAt: now, review, ...input };
  await ref.set(doc);
  return ref.id;
}

export async function getShadowResult(id: string): Promise<ShadowResultDoc | null> {
  const snap = await admin.firestore().collection(SHADOW_RESULTS_COL).doc(id).get();
  return snap.exists ? (snap.data() as ShadowResultDoc) : null;
}

export async function listShadowResultsByConversation(conversationKey: string, limit = 20): Promise<ShadowResultDoc[]> {
  const snap = await admin
    .firestore()
    .collection(SHADOW_RESULTS_COL)
    .where("conversationKey", "==", conversationKey)
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as ShadowResultDoc);
}

export type ReviewDecision = Exclude<ShadowReviewStatus, "PENDING">;
export type ReviewOutcome = { ok: true } | { ok: false; errorCode: "NOT_FOUND" | "STALE_CONTEXT" | "INVALID_CANDIDATE"; errorMessage: string };

/**
 * Registra uma decisão de revisão humana. NUNCA envia nada (ver nota de
 * segurança no topo do arquivo) — só atualiza o campo `review`.
 *
 * Proteção contra aprovação de resposta obsoleta (seção 5 do pedido):
 * antes de aceitar `APPROVED`, relê a mensagem mais recente REAL da
 * conversa — se ela for mais nova que o estado usado para gerar esta
 * resposta, a aprovação é recusada (`STALE_CONTEXT`). Rejeitar ou marcar
 * "precisa ajuste" nunca é bloqueado por obsolescência (sempre seguro:
 * nunca resulta em efeito algum).
 */
export async function reviewShadowResult(id: string, decision: ReviewDecision, reviewerNote: string | null): Promise<ReviewOutcome> {
  const ref = admin.firestore().collection(SHADOW_RESULTS_COL).doc(id);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, errorCode: "NOT_FOUND", errorMessage: `Resultado sombra "${id}" não encontrado.` };
  }
  const doc = snap.data() as ShadowResultDoc;

  if (decision === "APPROVED") {
    // Fase 3.5E — item 11 do pedido ("proibição de aprovação de resposta
    // inválida"): mesmo que um humano tente aprovar manualmente, uma
    // resposta técnica de falha (vazia/truncada/stopReason!=="FINAL_TEXT")
    // NUNCA é aprovável — ela já nasceu REJECTED (computeInitialReview),
    // mas esta checagem é uma segunda barreira independente, nunca
    // confiando só no estado inicial do documento.
    if (doc.stopReason !== "FINAL_TEXT" || !doc.candidateText || doc.candidateText.trim().length === 0) {
      return {
        ok: false,
        errorCode: "INVALID_CANDIDATE",
        errorMessage: `Resultado técnico "${doc.stopReason}" nunca pode ser aprovado — não é uma resposta candidata válida (texto ausente/vazio).`,
      };
    }
    const latest = await getRecentHomologMessages(doc.phoneNumberId, doc.from, 1);
    const latestTimestamp = latest.length > 0 ? latest[latest.length - 1].timestampMs : 0;
    if (latestTimestamp > doc.conversationStateVersionAtGeneration) {
      return {
        ok: false,
        errorCode: "STALE_CONTEXT",
        errorMessage: "A conversa recebeu mensagem(ns) nova(s) depois que esta resposta foi gerada — nunca aprovar uma resposta desatualizada. Gere uma nova resposta candidata e revise de novo.",
      };
    }
  }

  await ref.set({ review: { status: decision, reviewedAt: Date.now(), reviewerNote } }, { merge: true });
  return { ok: true };
}
