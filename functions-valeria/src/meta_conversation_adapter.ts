/**
 * meta_conversation_adapter.ts — Fase 2 (2026-10-21).
 *
 * ÚNICA fronteira de persistência do canal Meta nesta fase. Escreve
 * exclusivamente em coleções de homologação isoladas — NUNCA em
 * `atendimentos`, `clientes`, `crm_leads`, `orcamentos`, `vitre_orcamentos`,
 * `erp_vr` ou qualquer outra coleção operacional real do projeto
 * `erp-vrmarcas` (requisito explícito da seção 9 da Fase 2: não misturar
 * eventos de teste com atendimentos reais).
 *
 * `meta_static_safety.test.ts` prova estaticamente que nenhum módulo deste
 * conjunto referencia essas coleções operacionais.
 */
import * as admin from "firebase-admin";
import type { MetaInboundMessage, MetaStatusEvent, MetaMediaRef } from "./meta_types";
import { shouldApplyStatusTransition } from "./meta_idempotency";

export const HOMOLOG_CONVERSAS_COL = "valeria_meta_homolog_conversas";
export const HOMOLOG_MENSAGENS_SUBCOL = "mensagens";
export const HOMOLOG_REJEITADOS_COL = "valeria_meta_homolog_rejeitados";

function conversaDocId(phoneNumberId: string, from: string): string {
  return `${phoneNumberId}__${from}`;
}

export type ModoAtendimentoHomolog = "ia" | "humano";

export interface HomologConversaState {
  conversaId: string;
  phoneNumberId: string;
  from: string;
  modoAtendimento: ModoAtendimentoHomolog;
  resolvido: boolean;
  createdAt: number;
  updatedAt: number;
  lastInboundAt: number | null;
}

/** Lê o estado atual da conversa de homologação (nunca a coleção real `atendimentos`). */
export async function getHomologConversaState(phoneNumberId: string, from: string): Promise<HomologConversaState | null> {
  const id = conversaDocId(phoneNumberId, from);
  const snap = await admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(id).get();
  return snap.exists ? (snap.data() as HomologConversaState) : null;
}

export interface HomologMensagem {
  externalMessageId: string;
  direction: "inbound" | "outbound";
  type: string | null;
  text: string | null;
  timestampMs: number;
  origem?: "backend" | "humano";
  /**
   * Rodada "visão e briefing comercial" (2026-10-28) — já era gravado por
   * `persistInboundHomolog` (linha abaixo), mas faltava na interface;
   * adicionado aqui para permitir ler `mediaRef.caption` no histórico
   * (ver `historyToLlmMessages`, meta_brain_llm.ts) — nunca uma mudança
   * de escrita, só do tipo já refletindo o que já era persistido.
   */
  mediaRef?: MetaMediaRef | null;
}

/**
 * Fase 3.2 — leitura do histórico para o cérebro montar o contexto do
 * prompt. Só leitura, nunca cria nem altera nada. Ordenado do mais antigo
 * para o mais recente (ordem de conversa), limitado a `limit` mensagens
 * mais recentes (nunca o histórico inteiro — ver meta_brain_llm.ts para o
 * limite padrão e a justificativa de custo/contexto).
 */
export async function getRecentHomologMessages(phoneNumberId: string, from: string, limit: number): Promise<HomologMensagem[]> {
  const conversaId = conversaDocId(phoneNumberId, from);
  const snap = await admin
    .firestore()
    .collection(HOMOLOG_CONVERSAS_COL)
    .doc(conversaId)
    .collection(HOMOLOG_MENSAGENS_SUBCOL)
    .orderBy("timestampMs", "desc")
    .limit(limit)
    .get();
  const mensagens = snap.docs.map((d) => d.data() as HomologMensagem);
  return mensagens.reverse(); // devolve em ordem cronológica (mais antiga primeiro)
}

/**
 * Persiste uma mensagem inbound na camada isolada de homologação.
 * Reabre automaticamente uma conversa marcada como `resolvido:true` quando
 * chega uma nova mensagem genuína do cliente — mesmo princípio da feature
 * de reabertura já existente em `atendimentos.ts`/`webhook.ts` para o
 * canal Chatvolt, só que aplicado à conversa de homologação Meta, nunca à
 * coleção real.
 */
export async function persistInboundHomolog(msg: MetaInboundMessage): Promise<{ reaberta: boolean }> {
  const db = admin.firestore();
  const conversaId = conversaDocId(msg.phoneNumberId, msg.from);
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  const now = Date.now();

  const snap = await ref.get();
  const existing = snap.exists ? (snap.data() as HomologConversaState) : null;
  const reaberta = !!existing?.resolvido;

  await ref.set(
    {
      conversaId,
      phoneNumberId: msg.phoneNumberId,
      from: msg.from,
      modoAtendimento: existing?.modoAtendimento ?? "ia",
      resolvido: false, // nova mensagem de cliente sempre reabre, se estava resolvida
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastInboundAt: now,
    } as HomologConversaState,
    { merge: true }
  );

  await ref.collection(HOMOLOG_MENSAGENS_SUBCOL).doc(msg.externalMessageId).set(
    {
      externalMessageId: msg.externalMessageId,
      direction: "inbound",
      type: msg.type,
      text: msg.text,
      mediaRef: msg.mediaRef,
      contextMessageId: msg.contextMessageId,
      timestampMs: msg.timestampMs,
      createdAt: now,
    },
    { merge: false }
  );

  return { reaberta };
}

/** Registra uma mensagem de saída (origem "backend" ou "operador humano") no histórico isolado de homologação — nunca apaga mensagens anteriores (preservação de histórico). */
export async function persistOutboundHomolog(opts: {
  phoneNumberId: string;
  to: string;
  externalMessageId: string | null;
  idempotencyKey: string;
  text: string | null;
  origem: "backend" | "humano";
}): Promise<void> {
  const conversaId = conversaDocId(opts.phoneNumberId, opts.to);
  const ref = admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  const now = Date.now();
  await ref.set({ conversaId, phoneNumberId: opts.phoneNumberId, from: opts.to, updatedAt: now }, { merge: true });
  await ref
    .collection(HOMOLOG_MENSAGENS_SUBCOL)
    .doc(opts.externalMessageId ?? `pending_${opts.idempotencyKey}`)
    .set(
      {
        externalMessageId: opts.externalMessageId,
        idempotencyKey: opts.idempotencyKey,
        direction: "outbound",
        origem: opts.origem,
        text: opts.text,
        // Fase 3.6F — ACHADO REAL: este documento nunca tinha `timestampMs`.
        // `getRecentHomologMessages` usa `.orderBy("timestampMs", "desc")` —
        // o Firestore exclui do resultado qualquer documento que não tenha
        // o campo usado no orderBy, então toda mensagem de SAÍDA (a
        // própria resposta da Valéria) ficava INVISÍVEL para o histórico
        // que o cérebro lê no próximo turno — só as mensagens do cliente
        // apareciam. Corrigido adicionando o mesmo campo que as mensagens
        // inbound já têm (ver persistInboundHomolog acima).
        timestampMs: now,
        createdAt: now,
      },
      { merge: false }
    );
}

/**
 * Persiste um evento de status (sent/delivered/read/failed), respeitando a
 * ordem de prioridade — um "sent" chegando depois de um "read" (fora de
 * ordem na rede) nunca regride o status já conhecido.
 */
export async function persistStatusHomolog(evt: MetaStatusEvent): Promise<void> {
  const ref = admin.firestore().collection("valeria_meta_homolog_status").doc(evt.externalMessageId);
  const snap = await ref.get();
  const current = snap.exists ? (snap.data() as { status?: string }) : null;

  if (!shouldApplyStatusTransition(current?.status ?? null, evt.status)) return;

  await ref.set(
    {
      externalMessageId: evt.externalMessageId,
      status: evt.status,
      recipientId: evt.recipientId,
      errors: evt.errors,
      updatedAt: Date.now(),
    },
    { merge: true }
  );
}

/** Registra, só para diagnóstico, um evento recebido de um remetente/phone_number_id NÃO autorizado — nunca cria/atualiza uma conversa de homologação para ele. */
export async function persistRejectedUnauthorized(reason: string, raw: unknown): Promise<void> {
  await admin
    .firestore()
    .collection(HOMOLOG_REJEITADOS_COL)
    .add({ reason, raw: redactRaw(raw), createdAt: Date.now() });
}

/** Nunca persiste texto de mensagem em diagnóstico de rejeição — só metadados técnicos (requisito de logging da Fase 2, seção 5). */
function redactRaw(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return null;
  const clone = { ...(raw as Record<string, unknown>) };
  delete clone.text;
  delete clone.button;
  delete clone.interactive;
  return clone;
}

export async function setModoAtendimentoHomolog(phoneNumberId: string, from: string, modo: ModoAtendimentoHomolog): Promise<void> {
  const conversaId = conversaDocId(phoneNumberId, from);
  await admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(conversaId).set({ modoAtendimento: modo, updatedAt: Date.now() }, { merge: true });
}
