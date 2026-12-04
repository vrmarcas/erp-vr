/**
 * meta_brain_shadow_commercial_state.ts — Fase 3.4 (2026-10-21).
 *
 * Gateway de ESTADO comercial para o MODO SOMBRA — mesmo formato de
 * `CatalogDraft` (catalog_draft.ts) e `TechnicalBriefing`
 * (technical_briefing.ts) usados pelo caminho real, mas lido/gravado numa
 * coleção TOTALMENTE separada (`valeria_meta_brain_shadow_commercial_state`),
 * NUNCA `valeria_catalog_drafts`/`valeria_technical_briefings` (as coleções
 * comerciais reais).
 *
 * Isolamento estrutural (seção 3 do pedido): mesmo que o chamador passe um
 * `conversationId` igual ao de uma conversa real, os dados do modo sombra
 * NUNCA chegam às coleções reais — é uma coleção diferente, não uma
 * convenção de nome a ser lembrada/confiada. Isso dá continuidade de
 * estado entre turnos de uma mesma simulação (ler o que o turno anterior
 * gravou) sem qualquer risco de contaminar o estado comercial real.
 *
 * `resetShadowCommercialState` permite reiniciar uma simulação (seção 3,
 * item 7 do pedido) sem tocar em nada fora desta coleção.
 */
import * as admin from "firebase-admin";
import type { CatalogDraft } from "./catalog_draft";
import type { TechnicalBriefing } from "./technical_briefing";
import { emptyTechnicalBriefing, computeTechnicalReadiness } from "./technical_briefing";

export const SHADOW_COMMERCIAL_STATE_COL = "valeria_meta_brain_shadow_commercial_state";

interface ShadowCommercialStateDoc {
  catalogDraft: CatalogDraft | null;
  technicalBriefing: TechnicalBriefing | null;
  updatedAt: number;
}

function sanitizeDocId(id: string): string {
  const cleaned = id.replace(/\//g, "_");
  return cleaned.length > 0 ? cleaned.slice(0, 1500) : "empty_key";
}

function docRef(conversationId: string) {
  return admin.firestore().collection(SHADOW_COMMERCIAL_STATE_COL).doc(sanitizeDocId(conversationId));
}

export async function loadCatalogDraftShadow(conversationId: string): Promise<CatalogDraft | null> {
  const snap = await docRef(conversationId).get();
  if (!snap.exists) return null;
  const data = snap.data() as ShadowCommercialStateDoc | undefined;
  return data?.catalogDraft ?? null;
}

export async function saveCatalogDraftShadow(draft: CatalogDraft): Promise<void> {
  await docRef(draft.conversationId).set({ catalogDraft: { ...draft, updatedAt: Date.now() }, updatedAt: Date.now() }, { merge: true });
}

export async function markCatalogDraftPromotedShadow(
  conversationId: string,
  tipo: "vitre_rascunho" | "technical_briefing" | "product_mapping_review" | "unsupported_handoff" | "custom_quote_draft" | "custom_trofeu_handoff" | "material_not_found_handoff",
  id: string
): Promise<void> {
  const current = await loadCatalogDraftShadow(conversationId);
  if (!current) return; // nada a promover — mesma semântica best-effort do gateway real (merge sobre doc inexistente nunca cria um draft "do nada" aqui)
  await saveCatalogDraftShadow({ ...current, promovido: true, promovidoParaTipo: tipo, promovidoParaId: id });
}

export async function loadTechnicalBriefingShadow(conversationId: string): Promise<TechnicalBriefing> {
  const snap = await docRef(conversationId).get();
  if (!snap.exists) return emptyTechnicalBriefing();
  const data = snap.data() as ShadowCommercialStateDoc | undefined;
  return data?.technicalBriefing ?? emptyTechnicalBriefing();
}

export async function saveTechnicalBriefingShadow(conversationId: string, b: TechnicalBriefing): Promise<void> {
  const readiness = computeTechnicalReadiness(b);
  await docRef(conversationId).set(
    { technicalBriefing: { ...b, missingRequiredFields: readiness.missingRequiredFields, updatedAt: Date.now() }, updatedAt: Date.now() },
    { merge: true }
  );
}

/** Reinicia uma simulação — apaga só o doc desta coleção isolada, nunca toca no estado comercial real. */
export async function resetShadowCommercialState(conversationId: string): Promise<void> {
  await docRef(conversationId).delete();
}
