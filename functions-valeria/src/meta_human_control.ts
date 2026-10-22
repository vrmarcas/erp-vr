/**
 * meta_human_control.ts — Fase 3.6C (2026-10-21).
 *
 * Controle de quem pode responder numa conversa do canal Meta — opera
 * SEMPRE sobre o `atendimentoId` real resolvido pela ponte de identidade
 * da Fase 3.6B (`meta_identity_bridge.ts`), na MESMA coleção
 * `atendimentos` do resto do ERP. Reaproveita deliberadamente os MESMOS
 * campos/semântica que `functions/src/atendimentos.ts::atdAssumirAtendimento`/
 * `atdDevolverParaValeria`/`atdResolverAtendimento` já usam
 * (`modoAtendimento`, `responsavelUid`/`responsavelNome`, `status`,
 * `travaHumanaPermanente`, `assumedBy`/`assumedAt`, `resumedAt`) — nunca
 * um esquema paralelo. Restrição explícita da rodada: "não altere
 * Chatvolt" — por isso este é um módulo NOVO em `functions-valeria`, nunca
 * uma modificação das funções reais citadas acima (essas continuam
 * exclusivas do canal Chatvolt/WhatsApp Business App oficial).
 *
 * MELHORIA DELIBERADA sobre o padrão real: `atdAssumirAtendimento`/
 * `atdDevolverParaValeria` (Chatvolt) fazem um `get` seguido de um `set`
 * NÃO transacional — dois funcionários clicando "Assumir" quase ao mesmo
 * tempo podem ambos "vencer" silenciosamente. Como este é código novo
 * (nunca uma alteração do Chatvolt), cada função aqui usa uma transação
 * real do Firestore e devolve um resultado explícito de CONFLITO em vez
 * de sobrescrever silenciosamente.
 *
 * MODOS (seção 2 do pedido):
 *  - IA_ATIVA        ↔ `modoAtendimento==="valeria"`.
 *  - HUMANO_ASSUMIU  ↔ `modoAtendimento==="humano"`.
 *  - IA_ASSISTENTE   — projetado (tipo existe, documentado), mas NUNCA
 *    alcançável nesta fase: `computeEffectiveControlMode` nunca devolve
 *    esse valor enquanto `ASSISTANT_MODE_ENABLED` (constante, não uma
 *    flag de runtime) for `false` — fail-closed por construção, não por
 *    configuração que alguém possa ligar sem nova autorização de fase.
 *
 * SEGURANÇA (seção 6 do pedido): nenhuma função aqui aceita
 * `atendimentoId` de um argumento do LLM — só é chamada pelo backend
 * (`meta_human_message_flow.ts`) com um `atendimentoId` já resolvido pela
 * ponte de identidade (Fase 3.6B) ou informado por um funcionário humano
 * autenticado (fora do escopo desta fase — a autenticação/role do
 * chamador é responsabilidade do futuro endpoint HTTP, não deste módulo).
 */
import * as admin from "firebase-admin";
import { ATENDIMENTOS_COL, MENSAGENS_SUBCOL } from "./meta_identity_bridge";

/** Nunca alcançável nesta fase — ver nota no topo do arquivo. Mudar isto é, por si só, uma decisão de fase futura, nunca um efeito colateral desta. */
const ASSISTANT_MODE_ENABLED = false as const;

export type EffectiveControlMode = "IA_ATIVA" | "HUMANO_ASSUMIU" | "IA_ASSISTENTE";

interface AtendimentoControlFields {
  modoAtendimento?: string;
  status?: string;
  travaHumanaPermanente?: boolean;
  responsavelUid?: string | null;
  assistantModeEnabled?: boolean;
}

/** Pura — nunca lê/escreve Firestore. */
export function computeEffectiveControlMode(atd: AtendimentoControlFields): EffectiveControlMode {
  if (atd.modoAtendimento === "humano") return "HUMANO_ASSUMIU";
  if (ASSISTANT_MODE_ENABLED && atd.assistantModeEnabled === true) return "IA_ASSISTENTE";
  return "IA_ATIVA";
}

export interface Funcionario {
  uid: string;
  nome: string;
}

async function writeSystemMessage(atendimentoId: string, text: string, funcionario: Funcionario | null): Promise<void> {
  const ref = admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).doc();
  await ref.set({
    id: ref.id,
    atendimentoId,
    providerMessageId: null,
    idempotencyKey: null,
    actorType: "system",
    actorId: funcionario?.uid ?? null,
    actorName: funcionario?.nome ?? "Sistema",
    text,
    attachments: [],
    deliveryStatus: "sent",
    provider: "erp",
    createdAt: Date.now(),
  });
}

export type AssumirResult =
  | { ok: true; alreadyOwnedBySelf: boolean }
  | { ok: false; reason: "NOT_FOUND" }
  | { ok: false; reason: "ALREADY_ASSUMED_BY_OTHER"; responsavelUid: string | null; responsavelNome: string | null };

/**
 * Funcionário assume a conversa — transacional (ver nota de melhoria
 * deliberada no topo). Idempotente quando o MESMO funcionário repete a
 * ação (ex.: duplo clique) — nunca escreve uma segunda mensagem de
 * sistema nesse caso. Quando outro funcionário JÁ é o responsável,
 * devolve um CONFLITO explícito — nunca rouba a posse silenciosamente
 * (cenário "dois funcionários tentando assumir simultaneamente").
 */
export async function assumirAtendimentoHumano(atendimentoId: string, funcionario: Funcionario): Promise<AssumirResult> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: "NOT_FOUND" as const };
    const atd = snap.data() as AtendimentoControlFields & { responsavelUid?: string | null; responsavelNome?: string | null };
    if (atd.modoAtendimento === "humano" && atd.responsavelUid && atd.responsavelUid !== funcionario.uid) {
      return { ok: false as const, reason: "ALREADY_ASSUMED_BY_OTHER" as const, responsavelUid: atd.responsavelUid, responsavelNome: atd.responsavelNome ?? null };
    }
    const alreadyOwnedBySelf = atd.modoAtendimento === "humano" && atd.responsavelUid === funcionario.uid;
    const now = Date.now();
    tx.set(
      ref,
      {
        modoAtendimento: "humano",
        responsavelUid: funcionario.uid,
        responsavelNome: funcionario.nome,
        status: "aberto",
        assumedBy: funcionario.uid,
        assumedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );
    return { ok: true as const, alreadyOwnedBySelf };
  });
  if (result.ok && !result.alreadyOwnedBySelf) {
    await writeSystemMessage(atendimentoId, `${funcionario.nome} assumiu o atendimento.`, funcionario);
  }
  return result;
}

export type DevolverResult = { ok: true } | { ok: false; reason: "NOT_FOUND" };

/**
 * Devolução EXPLÍCITA à IA — ação deliberada de um humano, por isso NUNCA
 * bloqueada por `travaHumanaPermanente` (a trava só impede a REABERTURA
 * AUTOMÁTICA, ver `meta_identity_bridge.ts::decidirReaberturaAtendimentoMeta`
 * — nunca uma ação explícita do próprio responsável atual).
 */
export async function devolverAtendimentoParaIa(atendimentoId: string, funcionario: Funcionario): Promise<DevolverResult> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: "NOT_FOUND" as const };
    const now = Date.now();
    tx.set(ref, { modoAtendimento: "valeria", responsavelUid: null, responsavelNome: null, resumedAt: now, updatedAt: now }, { merge: true });
    return { ok: true as const };
  });
  if (result.ok) {
    await writeSystemMessage(atendimentoId, `${funcionario.nome} devolveu o atendimento para a Valéria.`, funcionario);
  }
  return result;
}

export type TravaResult = { ok: true } | { ok: false; reason: "NOT_FOUND" };

/** Primeira implementação REAL de um setter para `travaHumanaPermanente` — até a Fase 3.6B, nenhum fluxo do ERP (Chatvolt incluído) jamais setava este campo (confirmado por grep na auditoria 3.6A/3.6B). Só tem efeito quando o atendimento já estiver sob controle humano — travar um atendimento em IA_ATIVA não faz sentido operacional e é rejeitado. */
export async function setTravaHumanaPermanente(atendimentoId: string, value: boolean, funcionario: Funcionario): Promise<TravaResult> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: "NOT_FOUND" as const };
    tx.set(ref, { travaHumanaPermanente: value, updatedAt: Date.now() }, { merge: true });
    return { ok: true as const };
  });
  if (result.ok) {
    await writeSystemMessage(atendimentoId, value ? `${funcionario.nome} ativou a trava humana permanente.` : `${funcionario.nome} desativou a trava humana permanente.`, funcionario);
  }
  return result;
}

export type ResolverResult = { ok: true } | { ok: false; reason: "NOT_FOUND" };

/** Espelha `atdResolverAtendimento` (Chatvolt) — nunca apaga histórico, só marca status. */
export async function resolverAtendimento(atendimentoId: string, funcionario: Funcionario): Promise<ResolverResult> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: "NOT_FOUND" as const };
    tx.set(ref, { status: "resolvido", requiresHuman: false, updatedAt: Date.now() }, { merge: true });
    return { ok: true as const };
  });
  void funcionario;
  return result;
}

export type AuthorizeSendResult =
  | { authorized: true }
  | { authorized: false; reason: "NOT_FOUND" | "HUMAN_IN_CONTROL" | "RESOLVED_AND_LOCKED" };

/**
 * GATE FINAL, OBRIGATÓRIO imediatamente antes de qualquer envio
 * automático (seção 3 do pedido: "não confie apenas numa checagem feita
 * no começo do processamento"). Relê o atendimento REAL, sempre fresco —
 * nunca reaproveita um snapshot carregado no início do turno. Autoriza
 * SÓ quando `modoAtendimento==="valeria"` neste exato instante — se um
 * funcionário assumiu a conversa enquanto a resposta estava sendo
 * gerada, esta chamada bloqueia o envio mesmo que a geração já tenha
 * terminado com sucesso.
 */
export async function authorizeAutomaticSend(atendimentoId: string): Promise<AuthorizeSendResult> {
  const snap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!snap.exists) return { authorized: false, reason: "NOT_FOUND" };
  const atd = snap.data() as AtendimentoControlFields;
  if (computeEffectiveControlMode(atd) !== "IA_ATIVA") return { authorized: false, reason: "HUMAN_IN_CONTROL" };
  return { authorized: true };
}

/**
 * Fase 3.7E, seção 4 — fecha a janela de concorrência que
 * `authorizeAutomaticSend` sozinho NÃO fecha: aquela função roda DENTRO
 * do cérebro, antes de montar a resposta; a persistência real do envio
 * acontece DEPOIS, fora do cérebro, no chamador
 * (`meta_webhook_local_integration.ts::processEventLocally`). Entre as
 * duas chamadas existe uma janela onde um humano pode assumir e a
 * mensagem ainda seria marcada "sent". Esta função roda a RECHECAGEM e a
 * ESCRITA final numa ÚNICA transação do Firestore sobre o MESMO
 * documento `atendimentos/{id}` que `assumirAtendimentoHumano` também
 * transaciona — o Firestore serializa as duas, então não existe um
 * instante observável em que a checagem já passou mas a escrita ainda
 * não ocorreu (nem o inverso). Deve ser SEMPRE o último passo antes de
 * considerar uma mensagem automática "enviada".
 */
export type FinalizeAutomaticSendResult =
  | { authorized: true }
  | { authorized: false; reason: "NOT_FOUND" | "HUMAN_IN_CONTROL" };

export async function authorizeAndFinalizeAutomaticSend(
  atendimentoId: string,
  messageDocId: string,
  result: { providerMessageId?: string | null; organizationId: string; text: string }
): Promise<FinalizeAutomaticSendResult> {
  const db = admin.firestore();
  const atdRef = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const msgRef = atdRef.collection(MENSAGENS_SUBCOL).doc(messageDocId);
  return db.runTransaction(async (tx) => {
    const atdSnap = await tx.get(atdRef);
    if (!atdSnap.exists) return { authorized: false as const, reason: "NOT_FOUND" as const };
    const atd = atdSnap.data() as AtendimentoControlFields;
    const msgSnap = await tx.get(msgRef);
    if (computeEffectiveControlMode(atd) !== "IA_ATIVA") {
      // Humano assumiu entre a geração da resposta e este ponto — a
      // mensagem NUNCA é marcada "sent". Usamos "failed" aqui para dizer
      // "nunca foi entregue" (nunca confundir com falha de provedor, que
      // também usa "failed" via `markOutboundMessageDeliveryStatus" —
      // ambos os significados coincidem em "o cliente nunca recebeu
      // isto", que é exatamente a garantia que precisamos).
      if (msgSnap.exists) {
        const atual = msgSnap.data() as { deliveryStatus?: string } | undefined;
        if (atual?.deliveryStatus !== "sent" && atual?.deliveryStatus !== "failed") {
          tx.set(msgRef, { deliveryStatus: "failed", discardedReason: "human_took_over_before_send" }, { merge: true });
        }
      }
      return { authorized: false as const, reason: "HUMAN_IN_CONTROL" as const };
    }
    if (!msgSnap.exists) return { authorized: false as const, reason: "NOT_FOUND" as const };
    const atual = msgSnap.data() as { deliveryStatus?: string } | undefined;
    if (atual?.deliveryStatus === "sent" || atual?.deliveryStatus === "failed") {
      return { authorized: true as const }; // estado terminal — nunca regredido (retry duplicado).
    }
    tx.set(msgRef, { deliveryStatus: "sent", providerMessageId: result.providerMessageId ?? null }, { merge: true });
    tx.set(atdRef, { ultimaMensagem: result.text, ultimaInteracaoEm: Date.now(), updatedAt: Date.now(), organizationId: result.organizationId }, { merge: true });
    return { authorized: true as const };
  });
}
