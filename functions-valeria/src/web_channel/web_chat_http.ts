/**
 * web_channel/web_chat_http.ts — endpoint público do chat do site Vitre.
 *
 * Uma única Cloud Function HTTP (`valeriaWebChat`) com rotas:
 *   POST /session   → cria (ou retoma) sessão; devolve token + histórico
 *   POST /message   → mensagem do visitante (turno da ValerIA)
 *   GET  /poll      → mensagens novas (inclui respostas humanas do ERP)
 *   POST /handoff   → "Falar com a equipe" (contato opcional, com consentimento)
 *   POST /event     → clique em cartão de produto (métrica mínima)
 *   POST /forget    → exclusão dos dados da conversa pelo próprio visitante
 *   GET  /status    → canal ligado? (o widget se esconde quando desligado)
 *
 * Autorização: token de sessão no header `X-Valeria-Session` (nunca na
 * URL). CORS restrito às origens configuradas — complemento, nunca o
 * único controle. Nenhuma credencial (OpenAI, Shopify, Firebase Admin)
 * sai deste processo. Respostas de erro nunca trazem stack/detalhe
 * interno.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { loadWebConfig, type WebChannelConfig } from "./web_config";
import { createSession, hashIp, hitRateLimit, resolveSession, WEB_SESSIONS_COL } from "./web_session";
import { appendMessage, ATENDIMENTOS_COL, getAtendimentoState, listPublicMessages, MENSAGENS_SUBCOL, requestHumanHandoff, saveVisitorContact } from "./web_atendimento_store";
import { handleVisitorMessage, msgHandoff, type WebTurnDeps } from "./web_turn";
import { ShopifyPublicProductsSource, refreshCatalog } from "./shopify_catalog";
import { OpenAiToolCallingClient } from "../valeria_core/llm_provider_openai";
import { VITRE_DISCLOSURE_MESSAGE } from "./vitre_brand_profile";

type Req = functions.https.Request;
type Res = functions.Response;

/**
 * Nome do secret (Secret Manager) com a chave OpenAI deste canal. Em produção:
 * "VALERIA_VITRE_OPENAI_API_KEY" (dedicado). O pacote de homologação isolado define outro nome por
 * ambiente (ver scripts/vitre_web_chat/prepare_homolog_package.js).
 */
let openAiSecretName = "VALERIA_VITRE_OPENAI_API_KEY";

export function defaultDeps(ipHash: string): WebTurnDeps {
  return {
    ipHash,
    makeLlmClient: () => {
      const key = process.env[openAiSecretName];
      if (!key) return null;
      // Base alternativa SÓ no Emulator (servidor OpenAI-compatível local do E2E — nenhuma chamada paga).
      const base = process.env.FUNCTIONS_EMULATOR === "true" && process.env.VALERIA_WEB_OPENAI_BASE_URL ? process.env.VALERIA_WEB_OPENAI_BASE_URL : undefined;
      return new OpenAiToolCallingClient(key, 30_000, base);
    },
    catalogSource: (cfg: WebChannelConfig) => {
      const fetchBase = process.env.FUNCTIONS_EMULATOR === "true" && process.env.VALERIA_WEB_SHOPIFY_BASE_URL ? process.env.VALERIA_WEB_SHOPIFY_BASE_URL : cfg.storeBaseUrl;
      return new ShopifyPublicProductsSource(cfg.storeBaseUrl, fetch as never, 10, fetchBase);
    },
  };
}

function clientIp(req: Req): string {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || req.ip || "0.0.0.0";
}

/** CORS: só ecoa origens permitidas. Origem presente e não permitida → 403. */
function applyCors(req: Req, res: Res, cfg: WebChannelConfig): boolean {
  const origin = String(req.headers.origin || "");
  res.set("Vary", "Origin");
  res.set("Cache-Control", "no-store");
  res.set("X-Content-Type-Options", "nosniff");
  if (origin) {
    if (!cfg.allowedOrigins.includes(origin)) {
      res.status(403).json({ ok: false, code: "ORIGIN_NOT_ALLOWED" });
      return false;
    }
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Headers", "Content-Type, X-Valeria-Session");
    res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.set("Access-Control-Max-Age", "600");
  }
  return true;
}

function sanitizePagePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.match(/^\/[A-Za-z0-9/_.-]{0,200}/);
  return m ? m[0] : null;
}

async function publicState(atendimentoId: string) {
  const st = await getAtendimentoState(atendimentoId);
  return { modo: st.modoAtendimento, status: st.status, aguardandoHumano: st.status === "aguardando_humano" && st.modoAtendimento !== "humano" };
}

export async function handleWebChatRequest(req: Req, res: Res, depsOverride?: (ipHash: string) => WebTurnDeps): Promise<void> {
  const cfg = await loadWebConfig();
  if (!applyCors(req, res, cfg)) return;
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }

  const route = (req.path || "/").replace(/\/+$/, "") || "/";
  const ipHash = hashIp(clientIp(req));
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;

  try {
    if (route === "/status" && req.method === "GET") {
      res.status(200).json({ ok: true, enabled: cfg.enabled, aiEnabled: cfg.enabled && cfg.aiEnabled });
      return;
    }
    if (!cfg.enabled) { res.status(503).json({ ok: false, code: "CHANNEL_DISABLED" }); return; }

    if (route === "/session" && req.method === "POST") {
      const existing = await resolveSession(req.headers["x-valeria-session"]);
      if (existing) {
        res.status(200).json({ ok: true, resumed: true, disclosure: VITRE_DISCLOSURE_MESSAGE, aiEnabled: cfg.aiEnabled, messages: await listPublicMessages(existing.atendimentoId, 0, 100), state: await publicState(existing.atendimentoId) });
        return;
      }
      if (!(await hitRateLimit(`ip_sess_${ipHash}`, 3600_000, cfg.maxSessionsPerIpPerHour))) { res.status(429).json({ ok: false, code: "IP_SESSION_LIMIT" }); return; }
      const { token } = await createSession(cfg.sessionTtlHours);
      res.status(201).json({ ok: true, resumed: false, token, disclosure: VITRE_DISCLOSURE_MESSAGE, aiEnabled: cfg.aiEnabled, messages: [], state: { modo: "valeria", status: "aberto", aguardandoHumano: false } });
      return;
    }

    const session = await resolveSession(req.headers["x-valeria-session"]);
    if (!session) { res.status(401).json({ ok: false, code: "INVALID_SESSION" }); return; }

    if (route === "/message" && req.method === "POST") {
      const deps = (depsOverride ?? defaultDeps)(ipHash);
      const outcome = await handleVisitorMessage({
        cfg, session,
        text: typeof body.text === "string" ? body.text : "",
        clientMessageId: typeof body.clientMessageId === "string" ? body.clientMessageId : "",
        pagePath: sanitizePagePath(body.pagePath),
        deps,
      });
      if (outcome.kind === "REJECTED") { res.status(outcome.httpStatus).json({ ok: false, code: outcome.code }); return; }
      const after = typeof body.after === "number" ? body.after : 0;
      res.status(200).json({ ok: true, aiReplied: outcome.aiReplied, reason: publicReason(outcome.reason), offerContact: outcome.offerContact === true, messages: await listPublicMessages(session.atendimentoId, after), state: await publicState(session.atendimentoId) });
      return;
    }

    if (route === "/poll" && req.method === "GET") {
      if (!(await hitRateLimit(`poll_${session.sessionHash}`, 60_000, 40))) { res.status(429).json({ ok: false, code: "POLL_RATE_LIMIT" }); return; }
      const after = Number(req.query.after || 0) || 0;
      res.status(200).json({ ok: true, messages: await listPublicMessages(session.atendimentoId, after), state: await publicState(session.atendimentoId) });
      return;
    }

    if (route === "/handoff" && req.method === "POST") {
      if (!(await hitRateLimit(`handoff_${session.sessionHash}`, 3600_000, 5))) { res.status(429).json({ ok: false, code: "HANDOFF_RATE_LIMIT" }); return; }
      const nome = typeof body.nome === "string" ? body.nome.trim().slice(0, 80) : "";
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 120) : "";
      const whatsapp = typeof body.whatsapp === "string" ? body.whatsapp.replace(/\D/g, "").slice(-11) : "";
      const hasContact = !!(email || whatsapp);
      if (hasContact && body.consent !== true) { res.status(400).json({ ok: false, code: "CONSENT_REQUIRED" }); return; }
      if (email && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(email)) { res.status(400).json({ ok: false, code: "INVALID_EMAIL" }); return; }
      if (whatsapp && whatsapp.length < 10) { res.status(400).json({ ok: false, code: "INVALID_PHONE" }); return; }
      const st = await getAtendimentoState(session.atendimentoId);
      if (!st.exists) {
        // Visitante pediu humano antes da 1ª mensagem: cria o atendimento pelo caminho normal.
        const { recordVisitorMessage } = await import("./web_atendimento_store");
        await recordVisitorMessage({ atendimentoId: session.atendimentoId, sessionHash: session.sessionHash, clientMessageId: `handoff${Date.now()}`, text: "Quero falar com uma pessoa da equipe.", isTeste: cfg.markConversationsAsTest, pagePath: sanitizePagePath(body.pagePath) });
      }
      // Já encaminhado (pela ValerIA ou antes) ou com humano: só registra o contato, sem repetir o encaminhamento.
      const jaEncaminhado = st.exists && (st.status === "aguardando_humano" || st.modoAtendimento === "humano");
      if (!jaEncaminhado) {
        await requestHumanHandoff(session.atendimentoId, {
          motivo: "pedido_do_cliente",
          resumo: null,
          nome: nome || null,
          email: email || null,
          telefoneE164: whatsapp ? `+55${whatsapp}` : null,
        });
      }
      if (hasContact || nome) {
        await saveVisitorContact(session.atendimentoId, { nome: nome || null, email: email || null, telefoneE164: whatsapp ? `+55${whatsapp}` : null }, "formulario");
        await admin.firestore().collection(ATENDIMENTOS_COL).doc(session.atendimentoId).set({ webContext: { contatoInformado: hasContact }, resumoComercial: { contatoInformado: hasContact } }, { merge: true });
      }
      const aviso = jaEncaminhado
        ? (hasContact ? `Obrigada${nome ? ", " + nome.split(" ")[0] : ""}! Seu contato ficou registrado para a equipe da Vitre Decor continuar o atendimento.` : "Sua conversa já está com a equipe da Vitre Decor.")
        : msgHandoff(cfg);
      await appendMessage(session.atendimentoId, { actorType: "system", text: aviso, actorName: "Sistema", idempotencyKey: `handoff_${Date.now()}`, publicSystem: true });
      res.status(200).json({ ok: true, state: await publicState(session.atendimentoId) });
      return;
    }

    if (route === "/event" && req.method === "POST") {
      if (!(await hitRateLimit(`event_${session.sessionHash}`, 60_000, 30))) { res.status(429).json({ ok: false, code: "EVENT_RATE_LIMIT" }); return; }
      const type = body.type === "card_click" ? "card_click" : null;
      const productId = typeof body.productId === "string" && /^[0-9]{1,20}$/.test(body.productId) ? body.productId : null;
      if (!type || !productId) { res.status(400).json({ ok: false, code: "INVALID_EVENT" }); return; }
      await admin.firestore().collection("valeria_web_events").add({ channelId: "web_vitre", atendimentoId: session.atendimentoId, type, productId, createdAt: Date.now() });
      await admin.firestore().collection(ATENDIMENTOS_COL).doc(session.atendimentoId).set({ webCardClicks: FieldValue.increment(1) }, { merge: true });
      res.status(200).json({ ok: true });
      return;
    }

    if (route === "/forget" && req.method === "POST") {
      // Exclusão pelo próprio titular: apaga mensagens e dados de contato da conversa e revoga a sessão.
      const atdRef = admin.firestore().collection(ATENDIMENTOS_COL).doc(session.atendimentoId);
      const msgs = await atdRef.collection(MENSAGENS_SUBCOL).listDocuments();
      for (let i = 0; i < msgs.length; i += 400) {
        const b = admin.firestore().batch();
        msgs.slice(i, i + 400).forEach((d) => b.delete(d));
        await b.commit();
      }
      const exists = (await atdRef.get()).exists;
      if (exists) {
        await atdRef.set({
          nome: "Visitante (dados excluídos)", email: null, telefoneE164: null, resumo: null, ultimaMensagem: "[conversa excluída a pedido do visitante]",
          consentimentoContato: null, exclusaoSolicitadaEm: Date.now(), status: "resolvido", requiresHuman: false, updatedAt: Date.now(),
        }, { merge: true });
      }
      await admin.firestore().collection(WEB_SESSIONS_COL).doc(session.sessionHash).set({ revoked: true, revokedAt: Date.now() }, { merge: true });
      res.status(200).json({ ok: true });
      return;
    }

    res.status(404).json({ ok: false, code: "NOT_FOUND" });
  } catch (e) {
    console.error("[valeriaWebChat] erro:", (e as Error).message);
    res.status(500).json({ ok: false, code: "INTERNAL" });
  }
}

function publicReason(reason: string): string {
  // Nunca expõe motivo interno detalhado — só o necessário para o widget reagir.
  if (reason === "HUMAN_CONTROL" || reason === "HUMAN_TOOK_OVER") return "HUMAN";
  if (reason === "DAILY_BUDGET_EXHAUSTED" || reason === "AI_DISABLED") return "AI_UNAVAILABLE";
  if (reason === "TURN_IN_PROGRESS") return "BUSY";
  return "OK";
}

export function buildValeriaWebChat(secretName: string) {
  openAiSecretName = secretName;
  return functions
    .runWith({ secrets: [secretName], timeoutSeconds: 60, memory: "512MB", maxInstances: 10 })
    .https.onRequest((req, res) => handleWebChatRequest(req, res));
}

/** Produção: secret DEDICADO ao canal web Vitre (nunca a chave da Meta/Piloto 4 nem outra integração). */
export const valeriaWebChat = buildValeriaWebChat("VALERIA_VITRE_OPENAI_API_KEY");

/** Atualização periódica do cache do catálogo Shopify (leitura pública, sem credencial). */
export const valeriaWebCatalogSync = functions
  .runWith({ timeoutSeconds: 120, memory: "256MB" })
  .pubsub.schedule("every 30 minutes")
  .onRun(async () => {
    const cfg = await loadWebConfig();
    if (!cfg.enabled) return null;
    try {
      const snap = await refreshCatalog(new ShopifyPublicProductsSource(cfg.storeBaseUrl), cfg.storeBaseUrl);
      console.log(`[valeriaWebCatalogSync] ${snap.products.length} produtos atualizados.`);
    } catch (e) {
      console.error("[valeriaWebCatalogSync] falhou (snapshot anterior mantido):", (e as Error).message);
    }
    return null;
  });
