/**
 * web_channel/web_atendimento_store.ts — persistência do canal web na
 * MESMA caixa de entrada do ERP (`atendimentos/{id}` + `/mensagens`).
 *
 * Fonte de verdade única por conversa: o doc de atendimento. O widget só
 * enxerga a conversa através do backend (poll autenticado pela sessão) —
 * nenhuma coleção do Firestore é exposta ao navegador público.
 *
 * Identificação no ERP: `channel:"site"` (valor já previsto no enum de
 * functions/src/atendimentos.ts), `marca:"vitre"`, `canalLabel:"E-commerce"`.
 */
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import type { LlmMessage } from "../valeria_core/llm_tool_calling_client";

export const ATENDIMENTOS_COL = "atendimentos";
export const MENSAGENS_SUBCOL = "mensagens";

import { safeProposal, type CartProposal } from "./commerce";
export type WebActor = "customer" | "valeria" | "human" | "system";

export interface CardVariant { variantId: string; title: string; priceCents: number; compareAtCents: number | null; available: boolean }

export interface ProductCard {
  productId: string;
  variantId: string | null;
  title: string;
  url: string;
  image: string | null;
  priceCents: number;
  compareAtCents: number | null;
  priceMaxCents: number;
  available: boolean;
  /** Só quando há mais de uma variante (o visitante escolhe; a ValerIA nunca escolhe sozinha). */
  variants?: CardVariant[];
  /** Papel comercial do cartão (complemento/opção superior): habilita "Agora não" e mede aceitação. */
  role?: "complement" | "upsell";
}

export interface PublicMessage {
  id: string;
  from: "visitor" | "valeria" | "human" | "system";
  text: string;
  cards: ProductCard[];
  authorName: string | null;
  createdAt: number;
  /** Botão de ação montado pelo backend (hoje só WhatsApp comercial). Nunca redireciona sozinho. */
  action?: MessageAction | null;
  cartProposal?: CartProposal | null;
}

export type MessageAction = { type: "whatsapp"; url: string; label: string; nome?: string | null } | { type: "open_cart"; label: string };

function safeAction(a: unknown): MessageAction | null {
  const o = a as Record<string, unknown> | null;
  if (o && o.type === "open_cart") return { type: "open_cart", label: "Abrir meu carrinho" };
  if (!o || o.type !== "whatsapp" || typeof o.url !== "string" || typeof o.label !== "string") return null;
  if (!/^https:\/\/wa\.me\/55\d{10,11}\?text=[^\s]{1,2000}$/.test(o.url)) return null;
  return { type: "whatsapp", url: o.url, label: o.label.slice(0, 60), nome: typeof o.nome === "string" && o.nome ? o.nome.slice(0, 40) : null };
}

function db() {
  return admin.firestore();
}

/**
 * Twin de `decidirReaberturaAtendimento` (functions/src/atendimentos.ts e
 * functions-valeria/src/webhook.ts) — mesma regra, mesmo nome de campo
 * (`travaHumanaPermanente`), sem cross-import entre codebases (mesma
 * disciplina já adotada no projeto). Nova mensagem do visitante num
 * atendimento RESOLVIDO reabre; se estava com humano sem trava permanente,
 * volta para a ValerIA.
 */
export function decidirReaberturaAtendimento(
  atd: { status?: string | null; modoAtendimento?: string | null; travaHumanaPermanente?: boolean | null },
  isInboundCustomerMessage: boolean
): { reabrir: boolean; patch: Record<string, unknown> } {
  if (!isInboundCustomerMessage || atd.status !== "resolvido") return { reabrir: false, patch: {} };
  const patch: Record<string, unknown> = { status: "aberto", requiresHuman: false, humanReason: null };
  if (atd.modoAtendimento === "humano" && atd.travaHumanaPermanente !== true) {
    patch.modoAtendimento = "valeria";
    patch.responsavelUid = null;
    patch.responsavelNome = null;
  }
  return { reabrir: true, patch };
}

export interface WebAtendimentoState {
  exists: boolean;
  modoAtendimento: "valeria" | "humano";
  status: string;
  requiresHuman: boolean;
}

export async function getAtendimentoState(atendimentoId: string): Promise<WebAtendimentoState> {
  const snap = await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!snap.exists) return { exists: false, modoAtendimento: "valeria", status: "aberto", requiresHuman: false };
  const d = snap.data() as Record<string, unknown>;
  return {
    exists: true,
    modoAtendimento: d.modoAtendimento === "humano" ? "humano" : "valeria",
    status: String(d.status || "aberto"),
    requiresHuman: d.requiresHuman === true,
  };
}

/**
 * Registra a mensagem do visitante (criando o atendimento na 1ª mensagem)
 * e aplica a reabertura legítima — tudo numa transação. Idempotente por
 * `clientMessageId` (retry do widget nunca duplica mensagem).
 */
export async function recordVisitorMessage(params: {
  atendimentoId: string;
  sessionHash: string;
  clientMessageId: string;
  text: string;
  isTeste: boolean;
  pagePath: string | null;
  now?: number;
}): Promise<{ duplicate: boolean; state: WebAtendimentoState; messageId: string }> {
  const now = params.now ?? Date.now();
  const atdRef = db().collection(ATENDIMENTOS_COL).doc(params.atendimentoId);
  const msgId = `v_${params.clientMessageId}`;
  const msgRef = atdRef.collection(MENSAGENS_SUBCOL).doc(msgId);
  const counterRef = db().collection("valeria_web_counters").doc("visitantes");
  return db().runTransaction(async (tx) => {
    // Todas as leituras antes das escritas (regra de transação do Firestore).
    const [atdSnap, msgSnap, counterSnap] = await Promise.all([tx.get(atdRef), tx.get(msgRef), tx.get(counterRef)]);
    const preview = params.text.slice(0, 200);
    let state: WebAtendimentoState;
    if (!atdSnap.exists) {
      // Identificação amigável e estável ("Visitante #1001"): número sequencial alocado na MESMA
      // transação que cria o atendimento — único, nunca derivado do token de sessão.
      const numero = ((counterSnap.data() as { next?: number } | undefined)?.next ?? 1001);
      tx.set(counterRef, { next: numero + 1, updatedAt: params.now ?? Date.now() }, { merge: true });
      tx.set(atdRef, {
        visitanteNumero: numero,
        id: params.atendimentoId,
        channel: "site",
        canalLabel: "E-commerce",
        marca: "vitre",
        marcaLabel: "Vitre Decor",
        externalConversationId: null,
        providerConversationId: null,
        contactId: null, leadId: null, clienteId: null,
        telefoneE164: null, email: null,
        nome: `Visitante #${numero}`,
        empresa: null,
        modoAtendimento: "valeria",
        responsavelUid: null, responsavelNome: null,
        status: "aberto",
        classificacao: "nao_classificado",
        resumo: null, briefingRef: null, oportunidadeId: null, orcamentoId: null,
        naoLidas: 1,
        ultimaMensagem: preview,
        ultimaInteracaoEm: now,
        createdAt: now, updatedAt: now,
        isTeste: params.isTeste === true,
        // Marcador escrito só pelo servidor: a limpeza de teste do ERP exige isto no canal site.
        testeVerificado: params.isTeste === true,
        requiresHuman: false, humanReason: null,
        priority: "NORMAL",
        webSessionHash: params.sessionHash,
        origemPagina: params.pagePath,
      });
      state = { exists: true, modoAtendimento: "valeria", status: "aberto", requiresHuman: false };
    } else {
      const d = atdSnap.data() as Record<string, unknown>;
      if (d.webSessionHash !== params.sessionHash || d.channel !== "site") {
        // Nunca deveria acontecer (atendimentoId vem da sessão) — defesa em profundidade.
        throw new Error("SESSION_ATENDIMENTO_MISMATCH");
      }
      const reab = msgSnap.exists ? { reabrir: false, patch: {} } : decidirReaberturaAtendimento(d as never, true);
      const merged = { ...d, ...reab.patch } as Record<string, unknown>;
      state = {
        exists: true,
        modoAtendimento: merged.modoAtendimento === "humano" ? "humano" : "valeria",
        status: String(merged.status || "aberto"),
        requiresHuman: merged.requiresHuman === true,
      };
      if (!msgSnap.exists) {
        tx.set(atdRef, {
          ...reab.patch,
          ultimaMensagem: preview,
          ultimaInteracaoEm: now,
          updatedAt: now,
          naoLidas: FieldValue.increment(1),
          ...(reab.reabrir ? { reabertoEm: now } : {}),
        }, { merge: true });
      }
    }
    if (msgSnap.exists) return { duplicate: true, state, messageId: msgId };
    tx.set(msgRef, {
      id: msgId,
      atendimentoId: params.atendimentoId,
      providerMessageId: null,
      idempotencyKey: params.clientMessageId,
      actorType: "customer",
      actorId: null,
      actorName: "Visitante",
      text: params.text,
      attachments: [],
      deliveryStatus: "received",
      provider: "web",
      visibleToVisitor: true,
      createdAt: now,
    });
    return { duplicate: false, state, messageId: msgId };
  });
}

export async function appendMessage(atendimentoId: string, msg: {
  actorType: WebActor;
  text: string;
  cards?: ProductCard[];
  actorName: string;
  idempotencyKey: string;
  meta?: Record<string, unknown>;
  visibleToVisitor?: boolean;
  /** Mensagem de sistema que o visitante deve ver (avisos de indisponibilidade/encaminhamento). */
  publicSystem?: boolean;
  action?: MessageAction | null;
  cartProposal?: CartProposal | null;
  now?: number;
}): Promise<string> {
  const now = msg.now ?? Date.now();
  const atdRef = db().collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const ref = atdRef.collection(MENSAGENS_SUBCOL).doc();
  await ref.set({
    id: ref.id,
    atendimentoId,
    providerMessageId: null,
    idempotencyKey: msg.idempotencyKey,
    actorType: msg.actorType,
    actorId: msg.actorType === "valeria" ? "valeria_web" : null,
    actorName: msg.actorName,
    text: msg.text,
    cards: msg.cards ?? [],
    attachments: [],
    deliveryStatus: "sent",
    provider: "web",
    visibleToVisitor: msg.visibleToVisitor !== false,
    publicSystem: msg.publicSystem === true,
    ...(msg.meta ? { meta: msg.meta } : {}),
    ...(msg.action ? { action: msg.action } : {}),
    ...(msg.cartProposal ? { cartProposal: msg.cartProposal } : {}),
    createdAt: now,
  });
  await atdRef.set({ ultimaMensagem: msg.text.slice(0, 200), ultimaInteracaoEm: now, updatedAt: now }, { merge: true });
  return ref.id;
}

/** Histórico para o modelo: só mensagens visíveis da conversa, mais recentes, em ordem. */
export async function loadHistoryForLlm(atendimentoId: string, limit: number, excludeMessageId: string): Promise<LlmMessage[]> {
  const snap = await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL)
    .orderBy("createdAt", "desc").limit(limit + 1).get();
  const docs = snap.docs.map((d) => d.data() as Record<string, unknown>).filter((m) => m.id !== excludeMessageId).slice(0, limit).reverse();
  const out: LlmMessage[] = [];
  for (const m of docs) {
    const text = String(m.text || "");
    if (!text) continue;
    if (m.actorType === "customer") out.push({ role: "user", text });
    else if (m.actorType === "valeria") {
      const cards = Array.isArray(m.cards) ? (m.cards as ProductCard[]) : [];
      // Sem anotação no histórico (achado real: o modelo copiava a anotação na resposta). A lista
      // verificada dos ÚLTIMOS cartões vem numerada no bloco de contexto do sistema.
      void cards;
      out.push({ role: "assistant", text });
    } else if (m.actorType === "human") out.push({ role: "assistant", text: `[atendente humano] ${text}` });
  }
  return out;
}

export function toPublicMessage(m: Record<string, unknown>): PublicMessage | null {
  if (m.visibleToVisitor === false) return null;
  const actor = m.actorType;
  const from = actor === "customer" ? "visitor" : actor === "valeria" ? "valeria" : actor === "human" ? "human" : actor === "system" ? "system" : null;
  if (!from) return null;
  // Mensagens de sistema do ERP ("Fulano assumiu o atendimento.") viram um aviso neutro — nunca expõem nome interno de staff além do primeiro nome.
  let text = String(m.text || "");
  let authorName: string | null = null;
  if (from === "human") authorName = String(m.actorName || "Equipe Vitre").split(" ")[0];
  if (from === "system") {
    if (/assumiu o atendimento/i.test(text)) text = "Uma pessoa da equipe Vitre Decor entrou na conversa.";
    else if (/devolveu o atendimento/i.test(text)) text = "A ValerIA voltou a acompanhar a conversa.";
    else if (m.publicSystem !== true) return null;
  }
  return {
    id: String(m.id),
    from,
    text,
    cards: Array.isArray(m.cards) ? (m.cards as ProductCard[]) : [],
    authorName,
    createdAt: Number(m.createdAt) || 0,
    ...(safeAction(m.action) ? { action: safeAction(m.action) } : {}),
    ...(safeProposal(m.cartProposal) ? { cartProposal: safeProposal(m.cartProposal) } : {}),
  };
}

export async function listPublicMessages(atendimentoId: string, afterTs: number, limit = 50): Promise<PublicMessage[]> {
  const snap = await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL)
    .where("createdAt", ">", afterTs).orderBy("createdAt", "asc").limit(limit).get();
  return snap.docs.map((d) => toPublicMessage(d.data() as Record<string, unknown>)).filter((x): x is PublicMessage => !!x);
}

/** Pedido de atendimento humano (visitante ou ferramenta). Idempotente. */
export async function requestHumanHandoff(atendimentoId: string, params: { motivo: string; resumo: string | null; nome?: string | null; email?: string | null; telefoneE164?: string | null; now?: number }): Promise<void> {
  const now = params.now ?? Date.now();
  const patch: Record<string, unknown> = {
    requiresHuman: true,
    humanReason: params.motivo.slice(0, 80),
    status: "aguardando_humano",
    priority: "HIGH",
    handoffRequestedAt: now,
    updatedAt: now,
  };
  if (params.resumo) patch.resumo = params.resumo.slice(0, 600);
  if (params.nome) patch.nome = params.nome.slice(0, 80);
  if (params.email) patch.email = params.email.slice(0, 120);
  if (params.telefoneE164) patch.telefoneE164 = params.telefoneE164;
  await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).set(patch, { merge: true });
}

/**
 * Registro comercial do encaminhamento ao WhatsApp. Não marca venda, orçamento
 * nem "aguardando humano": a conversa do site não fica presa esperando vendedor
 * quando o cliente segue pelo WhatsApp. Mensagem de sistema só para o ERP.
 */
export async function registerWhatsappForward(atendimentoId: string, w: { motivo: string; produto: string | null; medidas: string | null; quantidade: number | null; personalizacao: string | null; observacao: string | null }, now = Date.now()): Promise<void> {
  const atdRef = db().collection(ATENDIMENTOS_COL).doc(atendimentoId);
  await atdRef.set({
    encaminhadoWhatsapp: { em: now, motivo: w.motivo, produto: w.produto, medidas: w.medidas, quantidade: w.quantidade, personalizacao: w.personalizacao, observacao: w.observacao, clicouEm: null },
    updatedAt: now,
  }, { merge: true });
  const partes = [w.produto, w.medidas, w.quantidade ? `${w.quantidade} un.` : null, w.personalizacao].filter(Boolean).join(" · ");
  await appendMessage(atendimentoId, { actorType: "system", actorName: "Sistema", text: `Botão de encaminhamento ao WhatsApp comercial exibido (${w.motivo.replace(/_/g, " ")})${partes ? ": " + partes : ""}. Não é venda nem orçamento aprovado.`, idempotencyKey: `wa_fwd_${now}`, visibleToVisitor: false, now });
}

/**
 * Intenção de continuar pelo WhatsApp, com o resumo que o PRÓPRIO visitante revisou/editou. Registra clique e
 * resumo no ERP; NÃO confirma que a mensagem foi enviada (só o cliente envia no aplicativo) e NÃO abre uma
 * segunda fila de atendimento humano. Telefone só entra se o visitante informou e autorizou contato.
 */
export async function registerWhatsappIntent(atendimentoId: string, p: { resumo: string; nome: string | null; telefoneE164: string | null; consent: boolean }, now = Date.now()): Promise<boolean> {
  const atdRef = db().collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const snap = await atdRef.get();
  if (!snap.get("encaminhadoWhatsapp")) return false;
  const resumo = p.resumo.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/https?:\/\/\S+/gi, "").trim().slice(0, 700);
  await atdRef.set({ encaminhadoWhatsapp: { resumoEditado: resumo, intencaoEm: now, clicouEm: snap.get("encaminhadoWhatsapp.clicouEm") || now, envioConfirmado: false } }, { merge: true });
  if (p.nome) await saveVisitorName(atendimentoId, p.nome, now);
  if (p.telefoneE164 && p.consent) await saveVisitorContact(atendimentoId, { nome: p.nome, email: null, telefoneE164: p.telefoneE164 }, "formulario", now);
  await appendMessage(atendimentoId, { actorType: "system", actorName: "Sistema", text: `Visitante abriu o WhatsApp comercial com o resumo abaixo (clique registrado; o envio da mensagem NÃO é confirmado — só o cliente envia no aplicativo).\n${resumo}`, idempotencyKey: `wa_intent_${now}`, visibleToVisitor: false, now });
  return true;
}

export async function registerWhatsappClick(atendimentoId: string, now = Date.now()): Promise<boolean> {
  const atdRef = db().collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const snap = await atdRef.get();
  const fw = snap.get("encaminhadoWhatsapp") as Record<string, unknown> | undefined;
  if (!fw) return false;
  if (!fw.clicouEm) {
    await atdRef.set({ encaminhadoWhatsapp: { clicouEm: now } }, { merge: true });
    await appendMessage(atendimentoId, { actorType: "system", actorName: "Sistema", text: "Visitante tocou no botão e abriu o WhatsApp comercial (continuação pode ocorrer por lá).", idempotencyKey: `wa_click_${now}`, visibleToVisitor: false, now });
  }
  return true;
}

// ── estado comercial da conversa (backend) e resumo para o ERP ───────────────

export async function getWebContext(atendimentoId: string): Promise<{ state: Record<string, unknown> | null; resumoComercial: Record<string, unknown> | null }> {
  const snap = await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  const d = (snap.data() ?? {}) as Record<string, unknown>;
  return { state: (d.webContext as Record<string, unknown>) ?? null, resumoComercial: (d.resumoComercial as Record<string, unknown>) ?? null };
}

export async function saveWebContext(atendimentoId: string, state: Record<string, unknown>, resumoPatch: Record<string, unknown>): Promise<void> {
  await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({ webContext: state, resumoComercial: resumoPatch }, { merge: true });
}

/** Contato informado voluntariamente no chat — com registro do consentimento (texto e hora). Nunca cria cliente no CRM. */
/** Nome informado na conversa: personaliza o atendimento e a identificação no ERP. Não é contato nem consentimento. */
/** Nome já gravado no atendimento (ex.: informado em turno anterior); ignora "Visitante #N". */
export async function getAtendimentoNome(atendimentoId: string): Promise<string | null> {
  const snap = await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  const n = snap.get("nomeInformadoEm") ? snap.get("nome") : null;
  return typeof n === "string" && n && !/^Visitante #/.test(n) ? n : null;
}

export async function saveVisitorName(atendimentoId: string, nome: string, now = Date.now()): Promise<void> {
  await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({ nome: nome.slice(0, 40), nomeInformadoEm: now, webContext: { nomeCliente: nome.slice(0, 40) }, updatedAt: now }, { merge: true });
}

export async function saveVisitorContact(atendimentoId: string, c: { nome: string | null; email: string | null; telefoneE164: string | null }, origem: "chat" | "formulario", now = Date.now()): Promise<void> {
  const patch: Record<string, unknown> = {
    contatoInformadoEm: now,
    consentimentoContato: { aceito: true, origem, em: now, texto: origem === "chat" ? "Contato informado voluntariamente pelo visitante na conversa, para continuidade deste atendimento." : "Autorizo a Vitre Decor a me contatar sobre este atendimento." },
    updatedAt: now,
  };
  if (c.nome) patch.nome = c.nome.slice(0, 80);
  if (c.email) patch.email = c.email.slice(0, 120);
  if (c.telefoneE164) patch.telefoneE164 = c.telefoneE164;
  await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).set(patch, { merge: true });
}

/**
 * Exclusão dos dados de UMA conversa do site (pedido do titular — pelo próprio chat
 * ou pela equipe via scripts/vitre_web_chat/excluir_conversa_web.js).
 * Apaga mensagens, rastros de turno e eventos de clique; remove do atendimento
 * contato, consentimento, resumo comercial e contexto. Mantém só o registro
 * mínimo de que a exclusão ocorreu (número do visitante e data), sem conteúdo.
 * Só age em atendimentos do canal site (nunca WhatsApp/Meta).
 */
export async function forgetWebConversation(atendimentoId: string, por: "visitante" | "equipe", now = Date.now()): Promise<{ mensagens: number; rastros: number; eventos: number }> {
  const atdRef = db().collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const snap = await atdRef.get();
  if (snap.exists && snap.get("channel") !== "site") throw new Error("NOT_SITE_CHANNEL");
  const delAll = async (refs: FirebaseFirestore.DocumentReference[]) => {
    for (let i = 0; i < refs.length; i += 400) {
      const b = db().batch();
      refs.slice(i, i + 400).forEach((d) => b.delete(d));
      await b.commit();
    }
    return refs.length;
  };
  const mensagens = await delAll(await atdRef.collection(MENSAGENS_SUBCOL).listDocuments());
  const rastros = await delAll((await db().collection("valeria_web_turn_traces").where("atendimentoId", "==", atendimentoId).get()).docs.map((d) => d.ref));
  const eventos = await delAll((await db().collection("valeria_web_events").where("atendimentoId", "==", atendimentoId).get()).docs.map((d) => d.ref));
  // Pedidos "assistidos" ligados à marca opaca desta sessão (hash do pedido + total; sem dado pessoal) também são apagados.
  const sh = snap.exists ? snap.get("webSessionHash") : null;
  if (typeof sh === "string" && sh.length >= 16) {
    await delAll((await db().collection("valeria_web_orders").where("tags", "array-contains", `vlr_${sh.slice(0, 16)}`).get()).docs.map((d) => d.ref));
  }
  // Fase 3.1: pedidos da Yever são registros da LOJA (não são apagados), mas o VÍNCULO com esta conversa é desfeito:
  // a atribuição volta a "não atribuída" e a marca técnica sai dos itens.
  const ligados = await db().collection("valeria_web_orders").where("attribution.atendimentoId", "==", atendimentoId).get();
  for (const d of ligados.docs) {
    const items = (d.get("items") as Array<Record<string, unknown>> | undefined) ?? [];
    await d.ref.set({
      items: items.map((it) => ({ ...it, valeriaTags: [] })),
      attribution: { nivel: "nao_atribuida", mecanismo: null, atendimentoId: null, taggedItemsCents: 0, itensComMarca: 0, janelaDias: 7, motivo: "vinculo_excluido_pelo_titular", decididoEm: Date.now() },
    }, { merge: true });
  }
  if (snap.exists) {
    const n = snap.get("visitanteNumero");
    await atdRef.set({
      nome: typeof n === "number" ? `Visitante #${n} (dados excluídos)` : "Visitante (dados excluídos)",
      email: null, telefoneE164: null, resumo: null,
      ultimaMensagem: por === "visitante" ? "[conversa excluída a pedido do visitante]" : "[conversa excluída pela equipe a pedido do titular]",
      consentimentoContato: FieldValue.delete(), contatoInformadoEm: FieldValue.delete(),
      resumoComercial: FieldValue.delete(), webContext: FieldValue.delete(), encaminhadoWhatsapp: FieldValue.delete(), webMetrics: FieldValue.delete(), nomeInformadoEm: FieldValue.delete(),
      exclusaoSolicitadaEm: now, exclusaoPor: por,
      status: "resolvido", requiresHuman: false, naoLidas: 0, updatedAt: now,
    }, { merge: true });
  }
  return { mensagens, rastros, eventos };
}

/**
 * Evento comercial pseudonimizado: um documento em `valeria_web_events` (apagado junto com a conversa) +
 * contadores agregados no atendimento (`webMetrics`, sem conteúdo). Nunca pagamento nem dado pessoal.
 * `dedupeId` evita duplicar por retry/duplo clique (create() falha se já existe).
 */
export async function recordCommerceEvent(atendimentoId: string, e: { type: string; dedupeId?: string; data?: Record<string, unknown>; counters?: Record<string, number>; isTeste?: boolean }, now = Date.now()): Promise<boolean> {
  const col = db().collection("valeria_web_events");
  const ref = e.dedupeId ? col.doc(`c_${e.dedupeId}`) : col.doc();
  // Conversa de teste (marcada SÓ pela credencial de teste no servidor) nunca entra nos indicadores comerciais.
  const isTeste = e.isTeste ?? (await isTestAtendimento(atendimentoId));
  const dayKey = brtDayKey(now);
  try {
    await ref.create({ channelId: "web_vitre", atendimentoId, type: e.type, ...(e.data ?? {}), createdAt: now, dayKey, ...(isTeste ? { isTeste: true } : {}) });
  } catch (err) {
    if (e.dedupeId) return false; // já registrado
    throw err;
  }
  if (e.counters && Object.keys(e.counters).length) {
    const inc: Record<string, unknown> = {};
    const daily: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(e.counters)) { inc[`webMetrics.${k}`] = FieldValue.increment(v); daily[k] = FieldValue.increment(v); }
    await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).update(inc);
    // Agregado diário ANÔNIMO (sem id de conversa), não apagado com a conversa.
    // Desde a Fase 3.1: `c` = SÓ conversas reais; `t` = conversas de teste (separadas, nunca somadas).
    // `testSplit` = o dia já recebeu eventos separados; dias anteriores à 3.1 (e o dia da implantação) podem ter testes no `c` — preservados como estão; o relatório usa os eventos brutos.
    await db().collection("valeria_web_metrics_daily").doc(dayKey).set({ [isTeste ? "t" : "c"]: daily, testSplit: true, updatedAt: now }, { merge: true });
  }
  return true;
}

/** Dia no horário de Brasília (UTC-3, sem horário de verão) — mesma regra do orçamento de IA. */
export function brtDayKey(now = Date.now()): string {
  return new Date(now - 3 * 3600_000).toISOString().slice(0, 10);
}

async function isTestAtendimento(atendimentoId: string): Promise<boolean> {
  try {
    const s = await db().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
    return s.exists && s.get("isTeste") === true;
  } catch { return false; }
}
