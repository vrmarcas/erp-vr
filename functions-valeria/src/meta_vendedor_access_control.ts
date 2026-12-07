/**
 * meta_vendedor_access_control.ts — rodada "corrigir vulnerabilidade de
 * autorização por atendimento nas Functions do vendedor Meta" (2026-12-07).
 *
 * Antes desta rodada, `meta_vendedor_callables.ts` e
 * `meta_image_review_access.ts` tinham CADA UM sua própria cópia de
 * `getSellerCallerVerified()`/`requireSellerRole()`, e NENHUMA das duas
 * verificava o `atendimentoId` pedido contra uma eventual restrição do
 * chamador — `role:"comercial"` bastava para operar QUALQUER atendimento,
 * porque estas Functions usam Admin SDK (ignoram Firestore Rules). A
 * conta de revisão externa da Meta (restrita a `demo_meta_app_review` só
 * no Firestore Rules e na interface) podia, em tese, chamar estas
 * Functions diretamente com o ID de um atendimento real. IDs difíceis de
 * adivinhar NUNCA foram, nem deveriam ser, um mecanismo de autorização.
 *
 * Este módulo é a ÚNICA fonte de verdade de autorização reutilizada por
 * ambos os arquivos acima — nunca mais uma segunda cópia divergente.
 * `restritoAoAtendimentoId` é o MESMO campo já gravado em
 * `erp_vr_usuarios/{uid}` pela rodada anterior (preparação da conta de
 * revisão) — reaproveitado aqui, nunca uma claim nova, mas agora validado
 * no servidor (nunca confiado vindo do payload do chamador).
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";

export type SellerRole = "comercial" | "master";

export interface SellerCaller {
  uid: string;
  nome: string;
  role: SellerRole;
  /**
   * Quando preenchido, o chamador só pode operar o atendimento aqui
   * indicado — nunca nenhum outro, mesmo que o atendimentoId informado na
   * chamada seja um ID real e correto. `null` para vendedores normais
   * (nunca restringe o comportamento já existente deles).
   */
  restritoAoAtendimentoId: string | null;
}

/**
 * Única checagem de identidade para as Functions do vendedor Meta. Role
 * nunca vem do payload — sempre de `context.auth.token` (custom claim),
 * reconferida contra `erp_vr_usuarios/{uid}` (cadastro oficial + conta
 * ativa). Qualquer divergência nega o acesso (fail-closed).
 */
export async function getSellerCallerVerified(context: functions.https.CallableContext): Promise<SellerCaller> {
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
  const nome = typeof u.nome === "string" && u.nome ? u.nome : uid;
  const restritoRaw = typeof u.restritoAoAtendimentoId === "string" ? u.restritoAoAtendimentoId.trim() : "";
  const restritoAoAtendimentoId = restritoRaw ? restritoRaw : null;
  return { uid, nome, role: claimRole, restritoAoAtendimentoId };
}

export function requireSellerRole(caller: SellerCaller): void {
  if (caller.role === "master" || caller.role === "comercial") return;
  throw new functions.https.HttpsError("permission-denied", `Perfil "${caller.role}" não pode operar atendimentos.`);
}

/**
 * Nega acesso se o chamador estiver restrito a um atendimento diferente
 * do solicitado — mesmo quando o `atendimentoId` informado é um ID real e
 * correto de outro atendimento. Vendedores normais (sem
 * `restritoAoAtendimentoId`) nunca são afetados por esta checagem.
 */
export function requireAtendimentoAuthorized(caller: SellerCaller, atendimentoId: string): void {
  if (caller.restritoAoAtendimentoId && caller.restritoAoAtendimentoId !== atendimentoId) {
    throw new functions.https.HttpsError("permission-denied", "Esta conta só pode operar o atendimento de demonstração autorizado.");
  }
}

/**
 * Bloqueio incondicional de envio real pela Graph API para contas
 * restritas — verificado ANTES de qualquer chamada externa, independente
 * do atendimentoId informado ou do número de destino vinculado. Nunca
 * depende de um número de destino fictício/inválido para "proteger" o
 * envio (esse já era um efeito colateral do dado sintético, nunca uma
 * garantia de autorização).
 */
export function requireRealSendAllowed(caller: SellerCaller): void {
  if (caller.restritoAoAtendimentoId) {
    throw new functions.https.HttpsError("permission-denied", "Envio real desabilitado para esta conta (acesso restrito de revisão/demonstração).");
  }
}
