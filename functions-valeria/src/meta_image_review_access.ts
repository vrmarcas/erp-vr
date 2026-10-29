/**
 * meta_image_review_access.ts — rodada "resolver bloqueadores da visão e
 * revisão humana" (2026-10-28), seção 4.
 *
 * Menor caminho seguro para um vendedor autorizado visualizar a
 * fotografia original recebida pela Valéria, durante revisão humana.
 * NÃO REGISTRADO em `index.ts` nesta rodada (mesma decisão deliberada já
 * usada em `valeria_pre_orcamento_revisao.ts` — implementado e testado,
 * mas só ativado quando o Gabriel decidir explicitamente, nunca junto de
 * um deploy que não foi pedido).
 *
 * Autorização: mesma REGRA/MODELO de `functions/src/auth_helper.ts`
 * (role nunca vem do payload, só de `context.auth` reconferido contra
 * `erp_vr_usuarios/{uid}`) — mas `functions-valeria/` e `functions/` são
 * codebases de deploy SEPARADAS (ver firebase.json/firebase-valeria.json),
 * então não há import cross-codebase possível. Esta é uma cópia
 * intencional, mesma disciplina já usada em `cia_local_auth.ts`
 * (Fase 3.7K) — nunca uma segunda checagem mais fraca "porque é local".
 *
 * NUNCA aceita `storagePath` do cliente — só `externalMessageId`
 * (identificador opaco do registro de intake) ou `atendimentoId`
 * (identificador real do ERP). O `storagePath` é SEMPRE resolvido aqui
 * dentro, a partir do registro persistido.
 *
 * Vínculo com o atendimento: NUNCA inventado. `atendimentoIdForMeta`
 * (meta_identity_bridge.ts) é a MESMA fórmula determinística já usada
 * pelo resto do sistema para esta conversa — aplicada aqui como função
 * PURA (sem efeito colateral, nunca cria nada) só para READ do documento
 * `atendimentos/{id}` já existente. Se esse atendimento não existir
 * ainda, o acesso é NEGADO (fail-closed) — nunca um "quase link".
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { signPrivateMediaUrl, valeriaImagesBucket } from "./meta_media_client";
import { atendimentoIdForMeta, ATENDIMENTOS_COL } from "./meta_identity_bridge";
import { VALERIA_META_ORGANIZATION_ID } from "./meta_brain_execution_context";

const INTAKE_COL = "valeria_meta_image_intake";
const SIGNED_URL_TTL_MS = 60_000; // 60s — requisito explícito desta rodada, nunca mais longo.
const AUDIT_COL = "atendimentos_audit_log"; // MESMA coleção já usada por auth_helper.ts::writeAudit/cia_local_auth.ts::writeLocalAudit — nunca uma segunda tabela.
// Rodada "finalizar storage e revisão humana em homologação" (2026-10-28)
// — MESMO prazo da lifecycle rule do bucket (scripts/valeria_meta_images_
// lifecycle_...json). A exclusão por lifecycle do GCS é ASSÍNCRONA (pode
// levar até ~24h depois de cruzar a idade configurada) — por isso a
// aplicação NUNCA confia só na idade para decidir "disponível": sempre
// confirma a existência real do objeto no passo de oferecer a foto
// (abaixo). A idade aqui só filtra a LISTAGEM (custo zero de I/O extra),
// nunca decide por si só se a foto pode ser aberta.
const RETENTION_DAYS = 90;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

type SellerRole = "comercial" | "master";

interface SellerCaller {
  uid: string;
  role: SellerRole;
}

/**
 * Cópia intencional de `functions/src/auth_helper.ts::getCallerVerificado`
 * (ver nota de topo). Role nunca vem do payload — sempre de
 * `context.auth.token.role`, reconferida contra `erp_vr_usuarios/{uid}`
 * (cadastro oficial + conta ativa). Qualquer divergência nega o acesso.
 */
async function getSellerCallerVerified(context: functions.https.CallableContext): Promise<SellerCaller> {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Autenticação obrigatória.");
  }
  const uid = context.auth.uid;
  const claimRoleRaw = typeof context.auth.token?.role === "string" ? context.auth.token.role.trim().toLowerCase() : null;
  const claimRole: SellerRole | null = claimRoleRaw === "admin" ? "master" : claimRoleRaw === "master" || claimRoleRaw === "comercial" ? claimRoleRaw : null;
  if (!claimRole) {
    throw new functions.https.HttpsError("permission-denied", "Perfil sem permissão (claim ausente ou inválida).");
  }
  const userDoc = await admin.firestore().collection("erp_vr_usuarios").doc(uid).get();
  if (!userDoc.exists) {
    throw new functions.https.HttpsError("permission-denied", "Conta sem cadastro em erp_vr_usuarios — acesso negado.");
  }
  const u = userDoc.data() || {};
  if (!(u.ativo === 1 || u.ativo === true)) {
    throw new functions.https.HttpsError("permission-denied", "Conta desativada — acesso negado.");
  }
  const docRoleRaw = typeof u.funcao === "string" ? u.funcao.trim().toLowerCase() : null;
  const docRole: SellerRole | null = docRoleRaw === "admin" ? "master" : docRoleRaw === "master" || docRoleRaw === "comercial" ? docRoleRaw : null;
  if (!docRole || docRole !== claimRole) {
    throw new functions.https.HttpsError("permission-denied", "Divergência entre a permissão da sessão e o cadastro — acesso negado. Faça login novamente.");
  }
  return { uid, role: claimRole };
}

/** master sempre passa; "comercial" é o papel normal para revisão de atendimento. */
function requireSellerRole(caller: SellerCaller): void {
  if (caller.role === "master" || caller.role === "comercial") return;
  throw new functions.https.HttpsError("permission-denied", `Perfil "${caller.role}" não pode revisar fotos de atendimento.`);
}

async function writeAccessAudit(action: string, uid: string, detail: Record<string, unknown>): Promise<void> {
  try {
    // NUNCA inclui storagePath/signedUrl/dataUrl/accessToken em `detail` —
    // só identificadores opacos (externalMessageId/atendimentoId), nunca
    // o caminho interno nem a URL assinada.
    await admin.firestore().collection(AUDIT_COL).add({ action, callerUid: uid, callerRole: "comercial_ou_master", detail, createdAt: Date.now() });
  } catch (e) {
    console.error("[meta_image_review_access] falha ao gravar auditoria (nunca bloqueia a operação):", (e as Error).message);
  }
}

/** Deriva e valida (READ-ONLY, nunca cria) o vínculo atendimento ↔ registro de imagem a partir do `conversationId` persistido. */
export async function resolveLinkedAtendimentoId(conversationId: string): Promise<string | null> {
  const parts = conversationId.split("__");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [phoneNumberId, from] = parts;
  const atendimentoId = atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, phoneNumberId, from);
  const snap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  return snap.exists ? atendimentoId : null;
}

/**
 * Lista as fotos (metadados mínimos, NUNCA storagePath/dataUrl) já
 * recebidas para um atendimento real — usa `providerConversationId`
 * (campo já persistido em `atendimentos/{id}` por
 * `meta_identity_bridge.ts`, nunca um valor novo) para encontrar os
 * registros de intake da MESMA conversa.
 */
export const vendedorListarFotosAtendimento = functions.https.onCall(async (data, context) => {
  const caller = await getSellerCallerVerified(context);
  requireSellerRole(caller);
  const atendimentoId = String(data?.atendimentoId || "").trim();
  if (!atendimentoId) throw new functions.https.HttpsError("invalid-argument", "atendimentoId obrigatório.");

  const atendimentoSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!atendimentoSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Atendimento não encontrado.");
  }
  const providerConversationId = atendimentoSnap.data()?.providerConversationId;
  if (typeof providerConversationId !== "string" || !providerConversationId) {
    // Atendimento real, mas sem conversa Meta vinculada (ex.: criado por outro canal) — nunca inventa a ligação.
    return { ok: true, fotos: [] };
  }

  const querySnap = await admin
    .firestore()
    .collection(INTAKE_COL)
    .where("conversationId", "==", providerConversationId)
    .where("status", "==", "stored")
    .orderBy("receivedAt", "desc")
    .get();

  const now = Date.now();
  const fotos = querySnap.docs
    .map((d) => {
      const v = d.data();
      // `visualObservations` é SEMPRE inferência da Valéria sobre a foto
      // — nunca dado confirmado pelo cliente (mesma distinção reforçada
      // em meta_brain_prompt.ts/meta_brain_tools.ts). A interface do ERP
      // deve exibir isto claramente rotulado como observação visual,
      // nunca misturado com os campos confirmados do item.
      const visualObservations = Array.isArray(v.visualObservations) ? v.visualObservations.filter((o: unknown) => typeof o === "string") : [];
      return {
        externalMessageId: String(v.externalMessageId ?? d.id),
        caption: typeof v.caption === "string" ? v.caption : null,
        receivedAt: typeof v.receivedAt === "number" ? v.receivedAt : null,
        visualObservations,
      };
    })
    // Filtro barato por idade (mesmo prazo da lifecycle rule do bucket) —
    // nunca a checagem definitiva (essa só acontece ao efetivamente abrir
    // a foto, em vendedorVisualizarFotoAtendimento, porque a exclusão
    // real no GCS é assíncrona e pode atrasar em relação a este cálculo).
    // Só evita listar como "disponível" algo que certamente já passou do
    // prazo configurado.
    .filter((f) => f.receivedAt === null || now - f.receivedAt < RETENTION_MS);

  return { ok: true, fotos };
});

/**
 * Devolve uma URL assinada de curta duração (60s) para a foto original —
 * nunca o `dataUrl`/base64, nunca o `storagePath` cru. Exige que o
 * registro de intake esteja vinculado a um atendimento REAL e já
 * existente (fail-closed — ver `resolveLinkedAtendimentoId`).
 */
export const vendedorVisualizarFotoAtendimento = functions.https.onCall(async (data, context) => {
  const caller = await getSellerCallerVerified(context);
  requireSellerRole(caller);
  const externalMessageId = String(data?.externalMessageId || "").trim();
  if (!externalMessageId) throw new functions.https.HttpsError("invalid-argument", "externalMessageId obrigatório.");

  const intakeSnap = await admin.firestore().collection(INTAKE_COL).doc(externalMessageId).get();
  if (!intakeSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Registro de imagem não encontrado.");
  }
  const intake = intakeSnap.data() as { status?: string; storagePath?: string | null; conversationId?: string; caption?: string | null };
  if (intake.status !== "stored" || !intake.storagePath) {
    throw new functions.https.HttpsError("failed-precondition", "Foto não disponível (nunca armazenada, rejeitada ou já expirada).");
  }
  if (typeof intake.conversationId !== "string" || !intake.conversationId) {
    throw new functions.https.HttpsError("internal", "Registro de imagem sem conversa associada.");
  }

  const atendimentoId = await resolveLinkedAtendimentoId(intake.conversationId);
  if (!atendimentoId) {
    // Requisito explícito desta rodada: "se o ERP não possuir vínculo
    // suficientemente definido, não invente permissões — apresente o
    // bloqueio." Nenhum atendimento real existe ainda para esta conversa.
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Nenhum atendimento vinculado a esta conversa ainda — a foto só pode ser revisada depois que a conversa gerar um atendimento real no ERP."
    );
  }

  // Checagem DEFINITIVA de disponibilidade — a exclusão por lifecycle do
  // GCS é assíncrona (pode levar até ~24h depois da idade configurada),
  // então o campo `status:"stored"` do Firestore por si só NUNCA é
  // garantia de que o objeto ainda existe. Confirma aqui, na hora de
  // oferecer a foto, nunca antes (evita um TOCTOU inútil — o objeto pode
  // ser excluído entre a checagem e o uso da signed URL de qualquer
  // forma, mas isso só resulta em 404 ao abrir, nunca em dado exposto).
  const [objectExists] = await valeriaImagesBucket().file(intake.storagePath).exists();
  if (!objectExists) {
    // Nunca deixa o registro como "disponível" para a próxima listagem.
    await intakeSnap.ref.set({ status: "expired", expiredAt: Date.now() }, { merge: true });
    throw new functions.https.HttpsError("failed-precondition", "Foto expirada (retenção de 90 dias já encerrada) — não está mais disponível para revisão.");
  }

  const signedUrl = await signPrivateMediaUrl(intake.storagePath, SIGNED_URL_TTL_MS);

  await writeAccessAudit("vendedor_visualizar_foto_atendimento", caller.uid, { externalMessageId, atendimentoId });

  return { ok: true, signedUrl, expiresInSeconds: SIGNED_URL_TTL_MS / 1000, caption: intake.caption ?? null };
});
