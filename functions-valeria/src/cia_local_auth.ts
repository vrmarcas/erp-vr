/**
 * cia_local_auth.ts — Fase 3.7K (2026-10-22), seção 4.
 *
 * Fronteira de autorização para as Cloud Functions LOCAIS de simulação da
 * Central de Inteligência (`cia_local_simulation.ts`). Espelha
 * DELIBERADAMENTE `functions/src/auth_helper.ts::getCallerVerificado`/
 * `requireRole` (mesma regra: role nunca vem do payload, só de
 * `context.auth` reconferido contra `erp_vr_usuarios/{uid}`) — nunca uma
 * checagem de permissão mais fraca só porque é "local"/"só homologação".
 * `functions-valeria/` e `functions/` são codebases de deploy SEPARADAS
 * (ver firebase.json/firebase-valeria.json), então não há import
 * cross-codebase possível — esta é uma cópia intencional, mesma
 * disciplina já usada em outras duplicações deste projeto (ex.:
 * `decidirReaberturaAtendimento`).
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";

export interface MasterCaller {
  uid: string;
  nome: string;
}

/** Só master passa — nenhuma outra role tem acesso a estas operações (seção 4/6 do pedido, explícito nos dois casos: "Perfil Master"). */
export async function requireMasterCaller(context: functions.https.CallableContext): Promise<MasterCaller> {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Autenticação obrigatória.");
  }
  const uid = context.auth.uid;
  const claimRole = typeof context.auth.token?.role === "string" ? context.auth.token.role.trim().toLowerCase() : null;
  if (claimRole !== "master") {
    throw new functions.https.HttpsError("permission-denied", "Restrito a administradores Master.");
  }

  const userDoc = await admin.firestore().collection("erp_vr_usuarios").doc(uid).get();
  if (!userDoc.exists) {
    throw new functions.https.HttpsError("permission-denied", "Conta sem cadastro em erp_vr_usuarios — acesso negado.");
  }
  const u = userDoc.data() || {};
  if (!(u.ativo === 1 || u.ativo === true)) {
    throw new functions.https.HttpsError("permission-denied", "Conta desativada — acesso negado.");
  }
  const docRole = typeof u.funcao === "string" ? u.funcao.trim().toLowerCase() : null;
  if (docRole !== "master" && docRole !== "admin") {
    throw new functions.https.HttpsError("permission-denied", "Divergência entre a permissão da sessão e o cadastro — acesso negado. Faça login novamente.");
  }
  return { uid, nome: typeof u.nome === "string" && u.nome ? u.nome : uid };
}

/**
 * Idempotência de curto prazo por `requestId` — mesmo padrão de
 * `auth_helper.ts::acquireIdem` (duplo clique/retry nunca dispara duas
 * vezes a mesma simulação/execução).
 */
export async function acquireLocalIdem(col: string, key: string, ttlMs = 5 * 60_000): Promise<boolean> {
  const db = admin.firestore();
  const ref = db.collection(col).doc(key);
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const age = now - ((snap.data()?.ts as number) ?? 0);
      if (age < ttlMs) return false;
    }
    tx.set(ref, { ts: now });
    return true;
  });
}

/**
 * Limite de requisições simples (seção 4: "limites de requisições") —
 * janela deslizante por minuto, por uid + operação. Fail-closed: erro ao
 * ler/escrever o contador BLOQUEIA (nunca permite passar "na dúvida").
 */
export async function enforceRateLimit(uid: string, operacao: string, maxPorMinuto: number): Promise<void> {
  const db = admin.firestore();
  const janela = Math.floor(Date.now() / 60_000); // minuto corrente
  const ref = db.collection("valeria_cia_sim_ratelimit").doc(`${uid}__${operacao}__${janela}`);
  const permitido = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atual = snap.exists ? ((snap.data()?.count as number) ?? 0) : 0;
    if (atual >= maxPorMinuto) return false;
    tx.set(ref, { count: atual + 1, uid, operacao, janela, updatedAt: Date.now() }, { merge: true });
    return true;
  });
  if (!permitido) {
    throw new functions.https.HttpsError("resource-exhausted", `Limite de ${maxPorMinuto} chamadas/minuto excedido para "${operacao}". Aguarde um instante.`);
  }
}

/** Auditoria — reaproveita a MESMA coleção já usada por `functions/src/auth_helper.ts::writeAudit` (nunca uma segunda tabela de auditoria). */
export async function writeLocalAudit(action: string, uid: string, detail: Record<string, unknown>): Promise<void> {
  try {
    await admin.firestore().collection("atendimentos_audit_log").add({
      action,
      callerUid: uid,
      callerRole: "master",
      detail,
      createdAt: Date.now(),
    });
  } catch (e) {
    console.error(`[cia_local_auth] falha ao gravar auditoria (nunca bloqueia a operação):`, (e as Error).message);
  }
}
