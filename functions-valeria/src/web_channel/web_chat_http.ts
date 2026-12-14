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
import { tentarRetomadaNoSite } from "./recuperacao_site";
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { loadWebConfig, type WebChannelConfig } from "./web_config";
import { NO_FEATURES } from "./commerce";
import { createSession, hashIp, isVerifiedTestKey, hitRateLimit, resolveSession, WEB_SESSIONS_COL } from "./web_session";
import { getCatalog } from "./shopify_catalog";
import { refreshKnowledge } from "./store_knowledge";
import { registerWhatsappIntent } from "./web_atendimento_store";
import { COMMERCE_EVENT_TYPES, ORIGINS, eventDedupeId, findVariant, sanitizeCartIn } from "./commerce";
import { recordCommerceEvent } from "./web_atendimento_store";
import { appendMessage, registerWhatsappClick, registerWhatsappForward, ATENDIMENTOS_COL, getAtendimentoState, listPublicMessages, MENSAGENS_SUBCOL, requestHumanHandoff, saveVisitorContact, forgetWebConversation } from "./web_atendimento_store";
import { handleVisitorMessage, msgHandoff, humanRequestReply, type WebTurnDeps } from "./web_turn";
import { buildWhatsappMessage } from "./vitre_web_tools";
import { CONTACT_BUTTON_LABEL } from "./contact_intent";
import { ShopifyPublicProductsSource, refreshCatalog } from "./shopify_catalog";
import { OpenAiResponsesClient, RoutingOpenAiClient } from "../valeria_core/llm_provider_openai_responses";
import { OpenAiToolCallingClient } from "../valeria_core/llm_provider_openai";
import { VITRE_DISCLOSURE_MESSAGE, contextualDisclosure } from "./vitre_brand_profile";
import { productFromPagePath } from "./commerce";
import { getAtendimentoNome } from "./web_atendimento_store";
import { montarRegistroContato, type OpcaoContato } from "./captura_contato";
import { registrarContatoVoluntario, esquecerContatoVoluntario } from "./contato_crm";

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
      // Roteia pela API que o modelo exige (Chat Completions p/ Luna; Responses p/ Terra) — ver model_registry.ts.
      return new RoutingOpenAiClient(new OpenAiToolCallingClient(key, 30_000, base), new OpenAiResponsesClient(key, 30_000, base));
    },
    knowledgeSource: (cfg: WebChannelConfig) => ({
      base: process.env.FUNCTIONS_EMULATOR === "true" && process.env.VALERIA_WEB_SHOPIFY_BASE_URL ? process.env.VALERIA_WEB_SHOPIFY_BASE_URL : cfg.storeBaseUrl,
      fetchText: (u: string) => fetch(u, { headers: { Accept: "text/html,application/json" }, signal: AbortSignal.timeout(8000) }) as never,
    }),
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
  // Hotfix 2026-12-11 (P0): não existe mais "aguardando humano" no chat do site — o widget nunca deve travar a conversa nem a
  // opção "Iniciar nova conversa" por causa de um pedido de atendimento. Atendimento ASSUMIDO no ERP continua como modo "humano".
  return { modo: st.modoAtendimento, status: st.status === "aguardando_humano" ? "aberto" : st.status, aguardandoHumano: false };
}

export async function handleWebChatRequest(req: Req, res: Res, depsOverride?: (ipHash: string) => WebTurnDeps): Promise<void> {
  const hStart = Date.now();
  const cfg = await loadWebConfig();
  const cfgMs = Date.now() - hStart;
  if ((req.path || "/").replace(/\/+$/, "") === "/pixel") { await handlePixel(req, res, cfg); return; }
  if (!applyCors(req, res, cfg)) return;
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }

  const route = (req.path || "/").replace(/\/+$/, "") || "/";
  const ipHash = hashIp(clientIp(req));
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;

  try {
    if (route === "/status" && req.method === "GET") {
      res.status(200).json({ ok: true, enabled: cfg.enabled, aiEnabled: cfg.enabled && cfg.aiEnabled, features: cfg.enabled ? cfg.features : NO_FEATURES });
      return;
    }
    if (!cfg.enabled) { res.status(503).json({ ok: false, code: "CHANNEL_DISABLED" }); return; }

    if (route === "/session" && req.method === "POST") {
      const existing = await resolveSession(req.headers["x-valeria-session"]);
      if (existing) {
        res.status(200).json({ ok: true, resumed: true, visitorName: ((await getAtendimentoNome(existing.atendimentoId)) ?? "").split(" ")[0] || null, disclosure: VITRE_DISCLOSURE_MESSAGE, aiEnabled: cfg.aiEnabled, features: cfg.features, messages: await listPublicMessages(existing.atendimentoId, 0, 100), state: await publicState(existing.atendimentoId), retomada: await tentarRetomadaNoSite(existing.atendimentoId) });
        return;
      }
      if (!(await hitRateLimit(`ip_sess_${ipHash}`, 3600_000, cfg.maxSessionsPerIpPerHour))) { res.status(429).json({ ok: false, code: "IP_SESSION_LIMIT" }); return; }
      const { token } = await createSession(cfg.sessionTtlHours, Date.now(), isVerifiedTestKey(req.headers["x-valeria-test-key"], cfg.testKeyHash));
      // Abertura contextual (sem IA): em página de produto, o nome REAL vem do catálogo validado a partir do handle público da URL.
      let disclosure = VITRE_DISCLOSURE_MESSAGE;
      try {
        const pp = sanitizePagePath(body.pagePath);
        if (pp && /\/products\//.test(pp)) {
          const cat = await getCatalog((depsOverride ?? defaultDeps)(ipHash).catalogSource(cfg), cfg.storeBaseUrl);
          const prod = cat.snapshot ? productFromPagePath(cat.snapshot.products, pp) : null;
          if (prod) disclosure = contextualDisclosure(prod.title);
        }
      } catch { /* abertura padrão */ }
      res.status(201).json({ ok: true, resumed: false, token, disclosure, aiEnabled: cfg.aiEnabled, features: cfg.features, messages: [], state: { modo: "valeria", status: "aberto", aguardandoHumano: false } });
      return;
    }

    const tSess = Date.now();
    const session = await resolveSession(req.headers["x-valeria-session"]);
    const sessionMs = Date.now() - tSess;
    if (!session) { res.status(401).json({ ok: false, code: "INVALID_SESSION" }); return; }

    if (route === "/message" && req.method === "POST") {
      const deps = (depsOverride ?? defaultDeps)(ipHash);
      const timing: Record<string, number> = { cfgMs, sessionMs: sessionMs };
      const pending: Array<Promise<unknown>> = [];
      const outcome = await handleVisitorMessage({
        cfg, session,
        text: typeof body.text === "string" ? body.text : "",
        clientMessageId: typeof body.clientMessageId === "string" ? body.clientMessageId : "",
        pagePath: sanitizePagePath(body.pagePath),
        cartIn: cfg.features.cartView || cfg.features.cartAdd ? sanitizeCartIn(body.cart) : [],
        pageVariantId: typeof body.pageVariantId === "string" && /^\d{5,20}$/.test(body.pageVariantId) ? body.pageVariantId : null,
        deps,
        timing,
        pending,
      });
      // Listagem, estado e liberação da trava em paralelo (todas depois da resposta gravada).
      const tList = Date.now();
      const [listed, state] = await Promise.all([
        listPublicMessages(session.atendimentoId, typeof body.after === "number" ? body.after : 0),
        outcome.kind === "REJECTED" ? Promise.resolve(null) : publicState(session.atendimentoId),
        Promise.all(pending),
      ]);
      timing.finalMs = Date.now() - tList; timing.totalMs = Date.now() - hStart;
      res.set("Access-Control-Expose-Headers", "Server-Timing");
      res.set("Server-Timing", Object.entries(timing).map(([k, v]) => `${k.replace(/Ms$/, "")};dur=${Math.round(v)}`).join(", "));
      if (outcome.kind === "REJECTED") { res.status(outcome.httpStatus).json({ ok: false, code: outcome.code }); return; }
      const after = typeof body.after === "number" ? body.after : 0;
      res.status(200).json({ ok: true, aiReplied: outcome.aiReplied, reason: publicReason(outcome.reason), offerContact: outcome.offerContact === true, messages: listed, state });
      return;
    }

    // Diagnóstico de viewport (SÓ homologação: exige viewportDiag=true na config). Guarda apenas números de layout e tags de elementos
    // (nunca mensagens, nunca dados pessoais); no máximo 40 linhas por chamada e limite por sessão.
    if (route === "/diag" && req.method === "POST") {
      if (!cfg.viewportDiag) { res.status(404).json({ ok: false }); return; }
      if (!(await hitRateLimit(`diag_${session.sessionHash}`, 60_000, 30))) { res.status(429).json({ ok: false }); return; }
      const NUM = ["t", "ih", "iw", "ch", "vvh", "vvw", "vvt", "vvl", "vvs", "vvp", "sy", "pt", "pb", "ph", "kb", "ae", "safe"];
      const STR = ["ev", "pos", "ptop", "pbot", "phei", "ppb", "anc", "ver"];
      const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 40).map((r) => {
        const o: Record<string, number | string> = {}; const x = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
        for (const k of NUM) { const v = Number(x[k]); if (Number.isFinite(v) && Math.abs(v) < 1e6) o[k] = v; }
        for (const k of STR) if (typeof x[k] === "string") o[k] = (x[k] as string).replace(/[^A-Za-z0-9_:+,.\- %]/g, "").slice(0, 160);
        return o;
      });
      const ua = String(req.headers["user-agent"] ?? ""); const os = ua.match(/OS (\d+)[_.](\d+)/); const br = /CriOS/.test(ua) ? "chrome-ios" : /FxiOS/.test(ua) ? "firefox-ios" : /Safari/.test(ua) ? "safari" : "outro";
      await admin.firestore().collection("valeria_web_diag").add({ createdAt: Date.now(), os: os ? `${os[1]}.${os[2]}` : null, browser: br, rows });
      res.status(200).json({ ok: true, n: rows.length });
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
        await recordVisitorMessage({ atendimentoId: session.atendimentoId, sessionHash: session.sessionHash, clientMessageId: `handoff${Date.now()}`, text: "Quero falar com uma pessoa da equipe.", isTeste: session.isTeste === true, pagePath: sanitizePagePath(body.pagePath) });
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
      // Hotfix 2026-12-11 (P1): resposta da ValerIA com as duas opções + botão do WhatsApp oficial (sem espera no chat).
      const nomeCli = nome ? nome.split(" ")[0] : null;
      const waBase = { motivo: "pedido_do_cliente", produto: null, medidas: null, quantidade: null, personalizacao: null, observacao: null };
      const waUrl = cfg.whatsappNumber ? `https://wa.me/${cfg.whatsappNumber}?text=${encodeURIComponent(buildWhatsappMessage({ ...waBase, nome: nomeCli }))}` : null;
      if (waUrl) await registerWhatsappForward(session.atendimentoId, waBase);
      const aviso = (hasContact ? `Obrigada${nomeCli ? ", " + nomeCli : ""}! Seu contato ficou registrado para a equipe da Vitre. ` : "") + humanRequestReply(cfg);
      await appendMessage(session.atendimentoId, { actorType: "valeria", text: aviso, cards: [], actorName: "ValerIA", idempotencyKey: `handoff_${Date.now()}`, ...(waUrl ? { action: { type: "whatsapp", url: waUrl, label: CONTACT_BUTTON_LABEL, nome: nomeCli } } : {}) });
      res.status(200).json({ ok: true, state: await publicState(session.atendimentoId) });
      return;
    }

    if (route === "/event" && req.method === "POST") {
      if (!(await hitRateLimit(`event_${session.sessionHash}`, 60_000, 30))) { res.status(429).json({ ok: false, code: "EVENT_RATE_LIMIT" }); return; }
      if (body.type === "whatsapp_click") {
        const ok = await registerWhatsappClick(session.atendimentoId);
        if (ok) await admin.firestore().collection("valeria_web_events").add({ channelId: "web_vitre", atendimentoId: session.atendimentoId, type: "whatsapp_click", productId: null, createdAt: Date.now() });
        res.status(ok ? 200 : 400).json({ ok });
        return;
      }
      if ((COMMERCE_EVENT_TYPES as readonly string[]).includes(String(body.type))) {
        const ok = await handleCommerceEvent(cfg, session, body, depsOverride ? depsOverride(ipHash) : defaultDeps(ipHash));
        res.status(ok.status).json({ ok: ok.ok, recorded: ok.recorded });
        return;
      }
      const type = body.type === "card_click" ? "card_click" : null;
      const productId = typeof body.productId === "string" && /^[0-9]{1,20}$/.test(body.productId) ? body.productId : null;
      if (!type || !productId) { res.status(400).json({ ok: false, code: "INVALID_EVENT" }); return; }
      await admin.firestore().collection("valeria_web_events").add({ channelId: "web_vitre", atendimentoId: session.atendimentoId, type, productId, createdAt: Date.now() });
      await admin.firestore().collection(ATENDIMENTOS_COL).doc(session.atendimentoId).set({ webCardClicks: FieldValue.increment(1) }, { merge: true });
      res.status(200).json({ ok: true });
      return;
    }

    if (route === "/whatsapp-intent" && req.method === "POST") {
      if (!(await hitRateLimit(`waintent_${session.sessionHash}`, 3600_000, 10))) { res.status(429).json({ ok: false, code: "RATE_LIMIT" }); return; }
      const nomeRaw = typeof body.nome === "string" ? body.nome.trim().replace(/[^A-Za-zÀ-ÿ' -]/g, "").slice(0, 40) : "";
      const resumo = typeof body.resumo === "string" ? body.resumo : "";
      const zap = typeof body.whatsapp === "string" ? body.whatsapp.replace(/\D/g, "") : "";
      const d = zap.startsWith("55") && zap.length >= 12 ? zap.slice(2) : zap;
      const tel = d.length === 10 || d.length === 11 ? `+55${d}` : null;
      if (!resumo.trim() || resumo.length > 1500) { res.status(400).json({ ok: false, code: "INVALID_SUMMARY" }); return; }
      const ok = await registerWhatsappIntent(session.atendimentoId, { resumo, nome: nomeRaw || null, telefoneE164: tel, consent: body.consent === true }, Date.now());
      if (ok && cfg.features.metrics) await recordCommerceEvent(session.atendimentoId, { type: "whatsapp_intent", counters: { whatsappIntents: 1 } });
      res.status(ok ? 200 : 400).json({ ok });
      return;
    }

    if (route === "/contato" && req.method === "POST") {
      // Fase 5 (P3): contato VOLUNTÁRIO. Fail-closed: recurso desligado OU sem versão de política publicada → recusa.
      if (!cfg.features.contactCapture || !cfg.contactPolicyVersion) { res.status(404).json({ ok: false, code: "NOT_FOUND" }); return; }
      if (!(await hitRateLimit(`contato_${session.sessionHash}`, 3600_000, 5))) { res.status(429).json({ ok: false, code: "RATE_LIMIT" }); return; }
      const OPC: OpcaoContato[] = ["selecao_whatsapp", "retorno_equipe", "link_continuar_compra"]; // condição comercial: só com incentivo autorizado (não existe hoje)
      const opcao = OPC.find((o) => o === body.opcao);
      if (!opcao) { res.status(400).json({ ok: false, code: "OPCAO_INVALIDA" }); return; }
      let registro;
      try {
        registro = montarRegistroContato({ opcao, whatsapp: typeof body.whatsapp === "string" ? body.whatsapp : undefined, email: typeof body.email === "string" ? body.email : undefined, aceitaCampanhas: body.aceitaCampanhas === true }, cfg.contactPolicyVersion, []);
      } catch (err) { res.status(400).json({ ok: false, code: (err as Error).message }); return; }
      const nome = ((await getAtendimentoNome(session.atendimentoId)) ?? "").trim() || null;
      const lead = await registrarContatoVoluntario({ atendimentoId: session.atendimentoId, registro, nome, isTest: session.isTeste === true, nowIso: new Date().toISOString() });
      await saveVisitorContact(session.atendimentoId, { nome: null, email: registro.email, telefoneE164: registro.whatsapp ? `+${registro.whatsapp}` : null }, "formulario");
      await admin.firestore().collection(ATENDIMENTOS_COL).doc(session.atendimentoId).set({ contatoVoluntario: { opcao, leadId: lead.leadId, em: Date.now(), campanhas: registro.consentimentoCampanhas.aceito } }, { merge: true });
      const canal = registro.whatsapp ? "pelo WhatsApp" : "por e-mail";
      const texto = opcao === "selecao_whatsapp" ? `Combinado! A equipe da Vitre vai te enviar esta seleção de produtos ${canal}.`
        : opcao === "link_continuar_compra" ? `Combinado! A equipe da Vitre vai te enviar ${canal} o link para você continuar a compra quando quiser.`
        : `Combinado! A equipe da Vitre vai retornar este atendimento ${canal}.`;
      const horario = cfg.teamHours ? ` Nosso atendimento é ${cfg.teamHours.label}.` : "";
      await appendMessage(session.atendimentoId, { actorType: "valeria", text: texto + horario + " Enquanto isso, sigo aqui no chat.", cards: [], actorName: "ValerIA", idempotencyKey: `contato_${Date.now()}` });
      res.status(200).json({ ok: true });
      return;
    }

    if (route === "/forget" && req.method === "POST") {
      // Exclusão pelo próprio titular: mensagens, rastros, eventos, contato, resumo e contexto; revoga a sessão.
      await forgetWebConversation(session.atendimentoId, "visitante");
      await esquecerContatoVoluntario(session.atendimentoId); // P3: registro voluntário e lead criado só por esta conversa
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
      if (cfg.features.knowledge) {
        const kn = await refreshKnowledge(cfg.storeBaseUrl, cfg.storeBaseUrl, (u) => fetch(u, { headers: { Accept: "text/html,application/json" }, signal: AbortSignal.timeout(8000) }) as never);
        console.log(`[valeriaWebCatalogSync] ${kn.length} trechos de conhecimento da loja.`);
      }
    } catch (e) {
      console.error("[valeriaWebCatalogSync] falhou (snapshot anterior mantido):", (e as Error).message);
    }
    return null;
  });

// ── Fase 2: eventos comerciais do navegador (carrinho/checkout/dispensar) ───────────────────────
async function handleCommerceEvent(cfg: WebChannelConfig, session: { sessionHash: string; atendimentoId: string }, body: Record<string, unknown>, deps: WebTurnDeps): Promise<{ status: number; ok: boolean; recorded: boolean }> {
  const type = String(body.type);
  const f = cfg.features;
  const productId = typeof body.productId === "string" && /^[0-9]{1,20}$/.test(body.productId) ? body.productId : null;
  if (type === "dismiss") {
    if (!(f.complements || f.upsell) || !productId) return { status: f.complements || f.upsell ? 400 : 200, ok: !(f.complements || f.upsell), recorded: false };
    await admin.firestore().collection(ATENDIMENTOS_COL).doc(session.atendimentoId).set({ webContext: { recusados: FieldValue.arrayUnion(productId) } }, { merge: true });
    if (f.metrics) await recordCommerceEvent(session.atendimentoId, { type: "recommendation_dismissed", data: { productId }, counters: { dismissed: 1 } });
    return { status: 200, ok: true, recorded: true };
  }
  if (!f.metrics) return { status: 200, ok: true, recorded: false };
  const clientEventId = typeof body.clientEventId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.clientEventId) ? body.clientEventId : null;
  if (!clientEventId) return { status: 400, ok: false, recorded: false };
  const dedupeId = eventDedupeId(session.sessionHash, clientEventId);
  if (type === "checkout_click" || type === "cart_view") {
    const rec = await recordCommerceEvent(session.atendimentoId, { type, dedupeId, counters: { [type === "checkout_click" ? "checkoutClicks" : "cartViews"]: 1 } });
    return { status: 200, ok: true, recorded: rec };
  }
  // cart_add / cart_remove / cart_change: produto e variante precisam existir no catálogo verificado (preço vem de lá).
  const qty = typeof body.quantity === "number" ? Math.round(body.quantity) : 0;
  const variantId = typeof body.variantId === "string" && /^\d{5,20}$/.test(body.variantId) ? body.variantId : null;
  const origin = (ORIGINS as readonly string[]).includes(String(body.origin)) ? String(body.origin) : "card";
  if (!productId || !variantId || qty < 0 || qty > 999) return { status: 400, ok: false, recorded: false };
  const cat = await getCatalog(deps.catalogSource(cfg), cfg.storeBaseUrl);
  const hit = cat.snapshot ? findVariant(cat.snapshot.products, variantId) : null;
  if (!hit || hit.product.productId !== productId) return { status: 400, ok: false, recorded: false };
  const cents = hit.variant.priceCents * Math.max(qty, 0);
  const counters: Record<string, number> = type === "cart_add"
    ? { cartAdds: 1, cartAddedItems: qty, cartAddedCents: cents, [`cartAddsFrom_${origin}`]: 1 }
    : type === "cart_remove" ? { cartRemoves: 1 } : { cartChanges: 1 };
  const rec = await recordCommerceEvent(session.atendimentoId, { type, dedupeId, data: { productId, variantId, quantity: qty, origin }, counters });
  return { status: 200, ok: true, recorded: rec };
}

// ── Fase 2: Web Pixel da Shopify → compra concluída (venda assistida; NÃO é receita incremental) ─────────
async function handlePixel(req: Req, res: Res, cfg: WebChannelConfig): Promise<void> {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "Content-Type");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Cache-Control", "no-store");
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  if (!cfg.enabled || !cfg.features.metrics || !cfg.features.attribution) { res.status(204).send(""); return; }
  const ipHash = hashIp(clientIp(req));
  if (!(await hitRateLimit(`pixel_${ipHash}`, 60_000, 30))) { res.status(429).json({ ok: false }); return; }
  const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const orderId = typeof b.orderId === "string" && /^[A-Za-z0-9:/_-]{1,80}$/.test(b.orderId) ? b.orderId : null;
  const total = typeof b.orderTotalCents === "number" && Number.isInteger(b.orderTotalCents) && b.orderTotalCents >= 0 && b.orderTotalCents <= 50_000_000 ? b.orderTotalCents : null;
  const tagged = typeof b.taggedRevenueCents === "number" && Number.isInteger(b.taggedRevenueCents) && b.taggedRevenueCents >= 0 && total !== null && b.taggedRevenueCents <= total ? b.taggedRevenueCents : null;
  const tags = Array.isArray(b.tags) ? Array.from(new Set((b.tags as unknown[]).filter((t): t is string => typeof t === "string" && /^vlr_[a-f0-9]{16}$/.test(t)))).slice(0, 5) : [];
  if (b.type !== "checkout_completed" || !orderId || total === null || tagged === null || !tags.length) { res.status(400).json({ ok: false }); return; }
  const crypto = await import("crypto");
  const orderHash = crypto.createHash("sha256").update(orderId).digest("hex").slice(0, 32);
  const db = admin.firestore();
  try {
    await db.collection("valeria_web_orders").doc(orderHash).create({ orderHash, tags, orderTotalCents: total, taggedRevenueCents: tagged, attribution: "line_item_tag_unverified", createdAt: Date.now() });
  } catch { res.status(200).json({ ok: true, duplicate: true }); return; }
  for (const tag of tags) {
    const prefix = tag.slice(4);
    const q = await db.collection(ATENDIMENTOS_COL).where("webSessionHash", ">=", prefix).where("webSessionHash", "<", prefix + "\uf8ff").limit(1).get();
    if (q.empty) continue;
    await recordCommerceEvent(q.docs[0].id, { type: "assisted_order", dedupeId: `${orderHash}_${prefix}`, data: { orderHash, orderTotalCents: total, taggedRevenueCents: tagged }, counters: { assistedOrders: 1, assistedOrderTotalCents: total, directAddedRevenueCents: tagged } });
  }
  res.status(200).json({ ok: true });
}
