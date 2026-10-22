/**
 * meta_webhook_local_integration.ts — Fase 3.7C (2026-10-22).
 *
 * NUNCA o webhook publicado (`meta_webhook.ts`, que continua intocado:
 * `NoOpBrain`, grava só em `valeria_meta_homolog_*`, nunca chama nenhum
 * módulo deste arquivo). Este é um SEGUNDO ponto de entrada, exclusivo
 * de testes locais, que recebe o MESMO formato de payload assinado da
 * Meta mas processa pela cadeia REAL de integração com o ERP — os
 * mesmos componentes já construídos e testados nas Fases 3.6B/C/3.7A/B:
 *
 *   meta_signature → meta_event_parser → meta_idempotency →
 *   meta_identity_bridge (atendimentos REAL, nunca uma coleção isolada
 *   nova) → meta_human_control/meta_human_message_flow → cérebro
 *   MOCKADO/determinístico (nunca a OpenAI real) → technical_briefing_store
 *   (agora com ordenação por sequência de recebimento, seção 5) →
 *   projeção para `valeria_briefings/{atendimentoId}` (o MESMO painel da
 *   aba Atendimentos, Fase 3.7B — nunca uma tela nova).
 *
 * FAIL-CLOSED FORA DO EMULATOR (seção 11 do pedido: "qualquer novo
 * adaptador deverá falhar de forma segura fora do Firestore Emulator"):
 * `assertLocalIntegrationEmulatorOnly()` é chamada no TOPO do único
 * ponto de entrada HTTP (`handleMetaWebhookLocalIntegrationPost`) e
 * lança se `FIRESTORE_EMULATOR_HOST` não estiver definido — nunca grava
 * nada, nunca prossegue, mesmo que alguém publique este arquivo por
 * engano num ambiente real. Mesmo padrão já estabelecido em
 * `environment_guard.ts`/`local_real_test_harness_tools.ts`, replicado
 * aqui (nunca importa esses módulos diretamente para não herdar
 * nenhuma outra permissão além desta checagem).
 *
 * CÉREBRO MOCKADO (seção 3 do pedido): `extractDeterministicTechnicalSignals`
 * é um extrator de texto por regex, deliberadamente simples — NUNCA o
 * NLU real (`meta_brain_llm.ts`/`meta_brain_tools.ts`, que dependem de
 * OpenAI, proibido nesta fase). Serve só para que o teste de integração
 * tenha sinais determinísticos e realistas para exercitar
 * `technical_briefing_store.ts` ponta a ponta.
 *
 * ENVIO EXTERNO: `simulatedSender` (meta_human_message_flow.ts) NUNCA
 * chama `meta_message_sender.ts`/Graph API real — só marca a mensagem
 * como "enviada" no Firestore, exatamente como os testes da Fase 3.6C/
 * 3.7A já fazem. Nenhuma mensagem sai pelo WhatsApp real por este
 * caminho, em nenhuma circunstância.
 */
import type { Response as FnResponse } from "express";
import * as functions from "firebase-functions";
type FnRequest = functions.https.Request;

import { verifyMetaSignature } from "./meta_signature";
import { parseMetaWebhookPayload } from "./meta_event_parser";
import { reserveInboundEvent, releaseInboundEventReservation } from "./meta_idempotency";
import type { MetaCanonicalEvent, MetaInboundMessage } from "./meta_types";
import { atendimentoIdForMeta } from "./meta_identity_bridge";
import { buildTrustedExecutionContext } from "./meta_brain_execution_context";
import type { TrustedExecutionContext } from "./meta_brain_execution_context";
import { processInboundMetaMessageSimulated, type SimulatedInboundEvent, type GeneratedReply, type SimulatedSenderFn } from "./meta_human_message_flow";
import type { TechnicalBriefing } from "./technical_briefing";
import { resolveMaterialId, materiaisParaResolucao } from "./technical_briefing";
import { loadErpConfig } from "./pricing";
import {
  allocateBriefingEventSeq,
  applyTechnicalBriefingPatchOrdered,
  projectTechnicalBriefingToAtendimentoPainel,
  reconcileTechnicalBriefingProjection,
  markTechnicalBriefingPainelSyncFailure,
  type TechnicalBriefingPainelExtra,
} from "./technical_briefing_store";

/**
 * Nunca remove/contorna — este é o ÚNICO guard de segurança deste
 * arquivo e precisa rodar ANTES de qualquer leitura/escrita. Mesma
 * checagem (`FIRESTORE_EMULATOR_HOST`) já usada por
 * `local_real_test_harness_tools.ts`.
 */
export function assertLocalIntegrationEmulatorOnly(): void {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error(
      "[meta_webhook_local_integration] RECUSADO — este adaptador só roda contra o Firestore Emulator (FIRESTORE_EMULATOR_HOST ausente). Nunca em produção real."
    );
  }
}

// ── Cérebro mockado/determinístico (seção 3) ────────────────────────────────

const RE_DIMENSOES = /(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)\s*cm/i;
const RE_QUANTIDADE = /(\d+)\s*(caixas?|unidades?|pe[çc]as?|trof[eé]us?)/i;
const RE_ESPESSURA = /(\d+(?:[.,]\d+)?)\s*mm/i;
const RE_SEM_TAMPA = /sem\s+tampa/i;
const RE_COM_TAMPA = /\bcom\s+tampa\b/i;
const RE_MATERIAL_TEXTO = /(acr[íi]lico(?:\s+\w+)?|mdf|acm)/i;

/**
 * Extrator determinístico — NUNCA o NLU real. Só reconhece um
 * subconjunto mínimo de sinais de texto livre, suficiente para exercitar
 * `technical_briefing_store.ts` de ponta a ponta nos testes desta fase.
 * Nunca decide preço, nunca confirma nada que o texto não disse
 * literalmente (mesma disciplina de "nunca inventar campo ausente").
 */
export function extractDeterministicTechnicalSignals(text: string | null): { patch: Partial<TechnicalBriefing>; materialTexto: string | null } {
  if (!text) return { patch: {}, materialTexto: null };
  const patch: Partial<TechnicalBriefing> = {};
  const dims = text.match(RE_DIMENSOES);
  if (dims) {
    patch.dimensions = {
      larguraMm: Math.round(parseFloat(dims[1].replace(",", ".")) * 10),
      alturaMm: Math.round(parseFloat(dims[2].replace(",", ".")) * 10),
      profundidadeMm: Math.round(parseFloat(dims[3].replace(",", ".")) * 10),
    };
  }
  const qtd = text.match(RE_QUANTIDADE);
  if (qtd) patch.quantity = parseInt(qtd[1], 10);
  const esp = text.match(RE_ESPESSURA);
  if (esp) patch.thicknessMm = parseFloat(esp[1].replace(",", "."));
  if (RE_SEM_TAMPA.test(text)) patch.temTampa = false;
  else if (RE_COM_TAMPA.test(text)) patch.temTampa = true;
  if (/trof[eé]u/i.test(text)) {
    patch.productId = "Troféu";
    patch.categoriaComercial = "trofeu";
  } else if (/caixa/i.test(text)) {
    patch.productId = "Caixa";
    patch.categoriaComercial = "caixa";
  }
  const materialMatch = text.match(RE_MATERIAL_TEXTO);
  return { patch, materialTexto: materialMatch ? materialMatch[1] : null };
}

function resumoDoPatch(patch: Partial<TechnicalBriefing>): string {
  const partes: string[] = [];
  if (patch.quantity) partes.push(`${patch.quantity}x`);
  if (patch.dimensions) partes.push(`${patch.dimensions.larguraMm}x${patch.dimensions.alturaMm}x${patch.dimensions.profundidadeMm}mm`);
  if (patch.thicknessMm) partes.push(`espessura ${patch.thicknessMm}mm`);
  if (patch.temTampa === false) partes.push("sem tampa");
  else if (patch.temTampa === true) partes.push("com tampa");
  return partes.length ? `Anotado: ${partes.join(", ")}.` : "Certo, pode me dar mais detalhes?";
}

/**
 * Monta o `generateReply` injetado em `processInboundMetaMessageSimulated`
 * — é AQUI que a ordenação por `eventSeq` (seção 5) e a projeção com
 * reconciliação (seção 6) acontecem, fechando o laço entre a mensagem
 * recebida e o painel real da aba Atendimentos.
 */
function buildMockBrainGenerateReply(atendimentoId: string, eventSeq: number) {
  return async (evt: SimulatedInboundEvent): Promise<GeneratedReply | null> => {
    const { patch, materialTexto } = extractDeterministicTechnicalSignals(evt.text);

    if (materialTexto) {
      const cfg = await loadErpConfig();
      const materiaisReais = materiaisParaResolucao(cfg?.materiais ?? []);
      const resolvido = resolveMaterialId(materialTexto, materiaisReais, patch.thicknessMm ?? null);
      if (resolvido) patch.materialId = resolvido;
    }

    if (Object.keys(patch).length === 0) {
      return { text: "Oi! Pode me contar o que você precisa (produto, medidas, material)?" };
    }

    // Seção 5 — aplica o patch de forma ATÔMICA e ORDENADA (nunca
    // load+merge+save em 3 passos separados). `eventSeq` foi alocado no
    // RECEBIMENTO do evento (handleMetaWebhookLocalIntegrationPost),
    // nunca no timestamp do payload do cliente.
    const outcome = await applyTechnicalBriefingPatchOrdered(evt.context.conversationId, patch, eventSeq);
    if (!outcome.applied) {
      // Evento atrasado — um evento mais recente já foi aplicado. Nunca
      // reverte o briefing, nunca envia uma resposta como se tivesse
      // aplicado a instrução antiga.
      console.warn(`[meta_webhook_local_integration] evento atrasado descartado (conversationId=${evt.context.conversationId}, eventSeq=${eventSeq}, lastAppliedSeq=${outcome.lastAppliedSeq})`);
      return { text: "Já tenho essa informação atualizada por aqui, obrigada!" };
    }

    // Seção 6 — projeção com reconciliação de fallback (nunca retry em loop).
    let materialNomeResolvido: string | null = null;
    if (outcome.briefing.materialId) {
      const cfg = await loadErpConfig();
      const materiaisReais = materiaisParaResolucao(cfg?.materiais ?? []);
      materialNomeResolvido = materiaisReais.find((m) => m.matKey === outcome.briefing.materialId)?.nome ?? null;
    }
    const origemFluxo: TechnicalBriefingPainelExtra["origemFluxo"] =
      outcome.briefing.baseCatalogGroupId || outcome.briefing.baseProductId ? "vitre_catalogo" : "vr_personalizado";
    try {
      await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, outcome.briefing, { materialNome: materialNomeResolvido, origemFluxo });
    } catch (e) {
      console.error(`[meta_webhook_local_integration] falha ao projetar briefing (atendimentoId=${atendimentoId}) — reconciliando uma vez:`, (e as Error).message);
      const reconciliado = await reconcileTechnicalBriefingProjection(atendimentoId, evt.context.conversationId, { materialNome: materialNomeResolvido, origemFluxo });
      if (!reconciliado.ok) {
        console.error(`[meta_webhook_local_integration] reconciliação também falhou (atendimentoId=${atendimentoId}):`, reconciliado.erro);
        await markTechnicalBriefingPainelSyncFailure(atendimentoId, reconciliado.erro);
      }
    }

    return { text: resumoDoPatch(patch) };
  };
}

/** Nunca a Graph API real — só marca a mensagem como "enviada" no Firestore (mesma convenção dos testes 3.6C/3.7A). */
const mockSimulatedSender: SimulatedSenderFn = async () => ({ accepted: true, providerMessageId: `mock_local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` });

export interface LocalWebhookProcessResult {
  eventKind: MetaCanonicalEvent["kind"];
  atendimentoId: string | null;
  outcome: string;
}

/** Processa UM evento já reservado na idempotência — espelha `processEvent` de `meta_webhook.ts`, mas pela cadeia REAL de integração. */
async function processEventLocally(evt: MetaCanonicalEvent): Promise<LocalWebhookProcessResult> {
  if (evt.kind !== "inbound_message") {
    return { eventKind: evt.kind, atendimentoId: null, outcome: "ignored_non_inbound" };
  }
  const inbound = evt as MetaInboundMessage;

  // Seção 4 — organizationId SEMPRE resolvido server-side
  // (buildTrustedExecutionContext → resolveOrganizationIdForPhoneNumber),
  // nunca aceito de um campo do payload/LLM.
  const context: TrustedExecutionContext = await buildTrustedExecutionContext(inbound.phoneNumberId, inbound.from, inbound.profileName ?? null);
  const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

  // Seção 5 — sequência de RECEBIMENTO, alocada agora (nunca o
  // timestamp do payload do cliente, que `inbound.timestampMs` carrega
  // mas nunca é usado para ordenação).
  const eventSeq = await allocateBriefingEventSeq(context.conversationId);

  const result = await processInboundMetaMessageSimulated(
    {
      context,
      externalMessageId: inbound.externalMessageId,
      text: inbound.text,
      attachments: [],
      timestampMs: inbound.timestampMs,
    },
    {
      generateReply: buildMockBrainGenerateReply(atendimentoId, eventSeq),
      simulatedSender: mockSimulatedSender,
    }
  );

  return { eventKind: evt.kind, atendimentoId, outcome: result.outcome };
}

export async function handleMetaWebhookLocalIntegrationPost(req: FnRequest, res: FnResponse): Promise<void> {
  assertLocalIntegrationEmulatorOnly();

  const appSecret = process.env.META_APP_SECRET || process.env.META_LOCAL_INTEGRATION_TEST_SECRET || "";
  const signatureOk = verifyMetaSignature(req.rawBody, req.headers["x-hub-signature-256"], appSecret);
  if (!signatureOk) {
    console.warn("[meta_webhook_local_integration] assinatura inválida ou ausente — rejeitado");
    res.status(403).send("Forbidden");
    return;
  }

  let events: MetaCanonicalEvent[];
  try {
    events = parseMetaWebhookPayload(req.body);
  } catch (e) {
    console.error("[meta_webhook_local_integration] falha ao normalizar payload:", (e as Error).message);
    res.status(200).send("EVENT_RECEIVED");
    return;
  }

  const results: LocalWebhookProcessResult[] = [];
  let hadFailure = false;

  for (const evt of events) {
    if (evt.kind === "unsupported") continue;

    const dedupeKey = evt.dedupeKey;
    const reserve = await reserveInboundEvent(dedupeKey, { kind: evt.kind, phoneNumberId: evt.phoneNumberId });
    if (!reserve.reserved) {
      results.push({ eventKind: evt.kind, atendimentoId: null, outcome: "duplicate_event" });
      continue;
    }

    try {
      const r = await processEventLocally(evt);
      results.push(r);
    } catch (e) {
      await releaseInboundEventReservation(dedupeKey);
      console.error("[meta_webhook_local_integration] falha ao processar evento (reserva liberada para retry):", (e as Error).message);
      hadFailure = true;
    }
  }

  res.status(hadFailure ? 500 : 200).json({ results });
}

/** Exportado só para teste — nunca registrada como Cloud Function publicada (ver header do arquivo: este módulo nunca é incluído em `index.ts`/`firebase.json`). */
export const __TEST_ONLY_processEventLocally = processEventLocally;
