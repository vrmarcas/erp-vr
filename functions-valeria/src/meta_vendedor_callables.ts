/**
 * meta_vendedor_callables.ts — rodada "concluir a integração do painel Meta
 * com o ERP" (2026-12-04).
 *
 * Callables Meta-específicos chamados pelo painel (`index.html`) para
 * "Assumir"/"✓ Resolver"/"Enviar" de um atendimento do canal
 * `whatsapp_meta`. Cada um escreve PRIMEIRO na fonte de verdade real
 * (`valeria_meta_homolog_conversas/{conversaId}`, meta_conversation_adapter.ts
 * — nunca em `atendimentos/{id}` diretamente) e só depois sincroniza a
 * projeção (`syncAtendimentoProjection`, meta_identity_bridge.ts) — nunca o
 * inverso, para que nenhum destes callables possa criar um segundo estado
 * concorrente com o que o webhook real já usa para decidir o bloqueio da IA.
 *
 * Autorização: MESMA cópia intencional de
 * `functions/src/auth_helper.ts::getCallerVerificado` já usada por
 * `meta_image_review_access.ts` (ver nota de topo daquele arquivo —
 * `functions-valeria/` e `functions/` são codebases de deploy separadas,
 * então esta é uma cópia deliberada, nunca uma checagem mais fraca).
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import {
  assumirAtendimentoHomolog,
  resolverHomologConversa,
  getHomologConversaState,
  type HomologVendedor,
} from "./meta_conversation_adapter";
import { syncAtendimentoProjectionFromSourceOfTruth, recordOutboundMessageOnRealAtendimento, markOutboundMessageDeliveryStatus, ATENDIMENTOS_COL } from "./meta_identity_bridge";
import { persistOutboundHomolog } from "./meta_conversation_adapter";
import { sendMetaMessage } from "./meta_message_sender";
import { paraE164BR } from "./telefone";

type SellerRole = "comercial" | "master";
interface SellerCaller {
  uid: string;
  nome: string;
  role: SellerRole;
}

/** Cópia intencional de `functions/src/auth_helper.ts::getCallerVerificado` (ver nota de topo). Role nunca vem do payload. */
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
  const nome = typeof u.nome === "string" && u.nome ? u.nome : uid;
  return { uid, nome, role: claimRole };
}

function requireSellerRole(caller: SellerCaller): void {
  if (caller.role === "master" || caller.role === "comercial") return;
  throw new functions.https.HttpsError("permission-denied", `Perfil "${caller.role}" não pode operar atendimentos.`);
}

interface MetaAtendimentoLink {
  atendimentoId: string;
  phoneNumberId: string;
  from: string;
}

/**
 * Resolve, só por leitura, o vínculo `atendimentoId` (painel) → `{phoneNumberId,from}`
 * (fonte de verdade real) — nunca aceita esses dois campos vindos do
 * navegador. `providerConversationId` é o MESMO campo já gravado por
 * `resolveOrCreateIdentity` (meta_identity_bridge.ts), nunca um valor novo.
 */
async function resolveAtendimentoMetaLink(atendimentoId: string): Promise<MetaAtendimentoLink | null> {
  const snap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!snap.exists) return null;
  const data = snap.data() as { channel?: string; providerConversationId?: string } | undefined;
  if (!data || data.channel !== "whatsapp_meta") return null;
  const providerConversationId = data.providerConversationId;
  if (typeof providerConversationId !== "string" || !providerConversationId) return null;
  const idx = providerConversationId.indexOf("__");
  if (idx <= 0) return null;
  const phoneNumberId = providerConversationId.slice(0, idx);
  const from = providerConversationId.slice(idx + 2);
  if (!phoneNumberId || !from) return null;
  return { atendimentoId, phoneNumberId, from };
}

async function writeAudit(action: string, caller: SellerCaller, detail: Record<string, unknown>): Promise<void> {
  try {
    await admin.firestore().collection("atendimentos_audit_log").add({ action, callerUid: caller.uid, callerNome: caller.nome, callerRole: caller.role, detail, createdAt: Date.now() });
  } catch (e) {
    console.error("[meta_vendedor_callables] falha ao gravar auditoria (nunca bloqueia a operação):", (e as Error).message);
  }
}

/**
 * "Assumir" — transição real para modo humano, nunca só um badge. Escreve
 * primeiro em `valeria_meta_homolog_conversas` (via `assumirAtendimentoHomolog`,
 * que já é transacional e rejeita se outra intervenção humana venceu a
 * corrida), só depois sincroniza a projeção que o painel lê.
 */
export const vendedorAssumirAtendimentoMeta = functions.https.onCall(async (data, context) => {
  const caller = await getSellerCallerVerified(context);
  requireSellerRole(caller);
  const atendimentoId = String(data?.atendimentoId || "").trim();
  if (!atendimentoId) throw new functions.https.HttpsError("invalid-argument", "atendimentoId obrigatório.");

  const link = await resolveAtendimentoMetaLink(atendimentoId);
  if (!link) throw new functions.https.HttpsError("not-found", "Atendimento Meta não encontrado ou sem conversa vinculada.");

  const vendedor: HomologVendedor = { uid: caller.uid, nome: caller.nome };
  const result = await assumirAtendimentoHomolog(link.phoneNumberId, link.from, vendedor);
  if (!result.ok) {
    // Outra intervenção humana já venceu a corrida — nunca sobrescreve;
    // apenas ressincroniza a projeção com o que já é real, para o painel
    // parar de mostrar o badge desatualizado.
    await syncAtendimentoProjectionFromSourceOfTruth(atendimentoId, link.phoneNumberId, link.from);
    throw new functions.https.HttpsError("already-exists", "Este atendimento já está em modo humano (outra intervenção concorrente).");
  }

  await syncAtendimentoProjectionFromSourceOfTruth(atendimentoId, link.phoneNumberId, link.from, {
    responsavelUid: caller.uid,
    responsavelNome: caller.nome,
  });
  await writeAudit("vendedor_assumir_atendimento_meta", caller, { atendimentoId });
  return { ok: true };
});

/**
 * "✓ Resolver" — marca resolvido na fonte de verdade real, SEM NUNCA tocar
 * `modoAtendimento` (mesma garantia de `resolverHomologConversa`). A IA só
 * volta a responder por uma mensagem genuína nova do cliente
 * (`persistInboundHomolog`), nunca por efeito direto deste callable.
 */
export const vendedorResolverAtendimentoMeta = functions.https.onCall(async (data, context) => {
  const caller = await getSellerCallerVerified(context);
  requireSellerRole(caller);
  const atendimentoId = String(data?.atendimentoId || "").trim();
  if (!atendimentoId) throw new functions.https.HttpsError("invalid-argument", "atendimentoId obrigatório.");

  const link = await resolveAtendimentoMetaLink(atendimentoId);
  if (!link) throw new functions.https.HttpsError("not-found", "Atendimento Meta não encontrado ou sem conversa vinculada.");

  const vendedor: HomologVendedor = { uid: caller.uid, nome: caller.nome };
  const result = await resolverHomologConversa(link.phoneNumberId, link.from, vendedor);
  if (!result.ok) throw new functions.https.HttpsError("not-found", "Conversa real não encontrada para este atendimento.");

  // Nunca escreve modoAtendimento na FONTE DE VERDADE aqui — exatamente a
  // garantia que `resolverHomologConversa` já tem. A projeção, porém,
  // deve sempre refletir o modoAtendimento REAL atual (ver achado desta
  // rodada no topo de `syncAtendimentoProjectionFromSourceOfTruth`) —
  // `requiresHuman:false` é sobrescrito explicitamente aqui, mesma
  // convenção já usada pelo "Resolver" legado (`functions/src/atendimentos.ts`).
  await syncAtendimentoProjectionFromSourceOfTruth(atendimentoId, link.phoneNumberId, link.from, { requiresHuman: false });
  await writeAudit("vendedor_resolver_atendimento_meta", caller, { atendimentoId });
  return { ok: true };
});

/**
 * "Enviar" — envio humano real pela mesma Meta Cloud API já integrada.
 * Requisitos (ver relatório desta rodada): atendimento realmente em modo
 * humano (checado na FONTE DE VERDADE, nunca só na projeção, imediatamente
 * antes do envio), destinatário vinculado à conversa (nunca vindo do
 * `data` do navegador), token só no servidor (`process.env.META_ACCESS_TOKEN`,
 * mesmo Secret Manager já usado pelo webhook), idempotente por
 * `clientMessageId` (o painel deve gerar e preservar o MESMO valor entre
 * clique duplo/retry do mesmo compose — nunca um valor novo a cada
 * tentativa), e NUNCA devolve `modoAtendimento` para IA.
 */
/**
 * ACHADO REAL (diagnóstico pós-teste operacional, 2026-12-04): sem
 * `runWith({secrets:...})`, o Cloud Functions runtime NUNCA injeta o
 * valor do Secret Manager em `process.env.META_ACCESS_TOKEN` para esta
 * function especificamente (cada function só recebe os secrets que
 * declara explicitamente — mesmo princípio já aplicado a
 * `valeriaMetaWebhook`, `meta_webhook.ts::RUN_OPTS`). Sem isso, o token
 * chegava vazio à Graph API, que respondia 401/code 190 "Authentication
 * Error" — reproduzido 6x nos logs de auditoria reais desta conversa de
 * teste, nunca uma restrição real da plataforma (allowlist/janela de
 * 24h), como as hipóteses iniciais sugeriam.
 */
export const vendedorEnviarMensagemHumanaMeta = functions.runWith({ secrets: ["META_ACCESS_TOKEN"] }).https.onCall(async (data, context) => {
  const caller = await getSellerCallerVerified(context);
  requireSellerRole(caller);
  const atendimentoId = String(data?.atendimentoId || "").trim();
  const text = String(data?.text || "").trim();
  const clientMessageId = String(data?.clientMessageId || "").trim();
  if (!atendimentoId) throw new functions.https.HttpsError("invalid-argument", "atendimentoId obrigatório.");
  if (!text) throw new functions.https.HttpsError("invalid-argument", "Mensagem vazia.");
  if (!clientMessageId) throw new functions.https.HttpsError("invalid-argument", "clientMessageId obrigatório (idempotência contra clique duplo).");

  const link = await resolveAtendimentoMetaLink(atendimentoId);
  if (!link) throw new functions.https.HttpsError("not-found", "Atendimento Meta não encontrado ou sem conversa vinculada.");

  // Checagem tardia na fonte de verdade real — nunca na projeção.
  const realState = await getHomologConversaState(link.phoneNumberId, link.from);
  if (!realState || realState.modoAtendimento !== "humano") {
    throw new functions.https.HttpsError("failed-precondition", "Este atendimento não está em modo humano — envio bloqueado.");
  }

  const accessToken = process.env.META_ACCESS_TOKEN ?? "";
  const to = paraE164BR(link.from)?.replace(/^\+/, "") ?? link.from;
  const idempotencyKey = `vendedor_humano_${crypto.createHash("sha256").update(`${atendimentoId}:${clientMessageId}`).digest("hex").slice(0, 32)}`;

  const sendResult = await sendMetaMessage({ kind: "text", phoneNumberId: link.phoneNumberId, to, idempotencyKey, text }, accessToken);

  if (!sendResult.ok || !sendResult.externalMessageId) {
    // Nunca persiste como enviada, nunca reenvia automaticamente, nunca
    // flipa o modo — handoff/estado humano preservados intactos.
    await writeAudit("vendedor_enviar_mensagem_humana_meta_falha", caller, { atendimentoId, erro: sendResult.erro, status: sendResult.status });
    throw new functions.https.HttpsError("unavailable", `Falha no envio pela Meta (${sendResult.status ?? "erro desconhecido"}) — mensagem não enviada, nada foi duplicado.`);
  }

  await persistOutboundHomolog({
    phoneNumberId: link.phoneNumberId,
    to: link.from,
    externalMessageId: sendResult.externalMessageId,
    idempotencyKey,
    text,
    origem: "humano",
  });

  const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, "cmmmk6oqi02hmlcxugbddv62q", {
    idempotencyKey,
    text,
    origem: "humano",
    actorId: caller.uid,
    actorName: caller.nome,
    deliveryStatus: "pending",
    entregaReal: false,
  });
  await markOutboundMessageDeliveryStatus(atendimentoId, messageDocId, {
    status: "sent",
    providerMessageId: sendResult.externalMessageId,
    organizationId: "cmmmk6oqi02hmlcxugbddv62q",
    text,
  });

  await writeAudit("vendedor_enviar_mensagem_humana_meta", caller, { atendimentoId, externalMessageId: sendResult.externalMessageId });
  return { ok: true, externalMessageId: sendResult.externalMessageId };
});

// Exportado só para teste direto (evita duplicar a resolução de link em testes).
export { resolveAtendimentoMetaLink as _resolveAtendimentoMetaLinkForTests };
