/**
 * crm_ia.ts — "Gerar mensagem com IA" do CRM Base, no SERVIDOR (2026-12-10).
 *
 * Antes: o navegador guardava a chave do provedor de IA no localStorage e chamava a API direto (chave exposta a
 * qualquer script da página e a quem usasse aquele navegador). Agora:
 *  - a chave fica SÓ no Secret Manager (ERP_CRM_OPENAI_API_KEY, chave dedicada — nunca a da ValerIA);
 *  - login + perfil verificados no servidor (master/comercial, conta ativa — auth_helper);
 *  - o navegador manda só o id do contato; o servidor lê nome/cidade/produtos do Firestore e monta o pedido
 *    (o endpoint nunca vira um "proxy" de prompt livre);
 *  - limites diários por usuário e global, em transação; modelo vem de erp_vr/crm_ia_config validado contra
 *    uma allowlist com preço conhecido (padrão gpt-6-luna);
 *  - logs só com uid, modelo, tokens e custo — nunca chave, prompt ou dados do contato.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { getCallerVerificado, requireRole } from "./auth_helper";

export const CRM_IA_SECRET = "ERP_CRM_OPENAI_API_KEY";
const CONFIG_DOC = "erp_vr/crm_ia_config";
const USO_COL = "erp_vr_crm_ia_uso";

/** Preços oficiais OpenAI por 1M tokens (developers.openai.com, 2026-12-10). Modelo fora daqui nunca é chamado. */
export const CRM_IA_PRICING: Record<string, { input: number; cachedInput: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, cachedInput: 0.01, output: 0.5 },
};

export interface CrmIaConfig { enabled: boolean; model: string; maxPorUsuarioDia: number; maxGlobalDia: number; maxUsdDia: number }
export const CRM_IA_DEFAULTS: CrmIaConfig = { enabled: true, model: "gpt-6-luna", maxPorUsuarioDia: 30, maxGlobalDia: 200, maxUsdDia: 0.5 };

/** Config do Firestore validada no servidor: valor inválido cai no padrão seguro, modelo fora da allowlist é recusado. */
export function parseCrmIaConfig(raw: Record<string, unknown> | null | undefined): CrmIaConfig {
  const r = raw ?? {};
  const int = (v: unknown, def: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max ? v : def);
  const model = typeof r.model === "string" && CRM_IA_PRICING[r.model] ? r.model : CRM_IA_DEFAULTS.model;
  const usd = typeof r.maxUsdDia === "number" && r.maxUsdDia > 0 && r.maxUsdDia <= 5 ? r.maxUsdDia : CRM_IA_DEFAULTS.maxUsdDia;
  return {
    enabled: r.enabled !== false,
    model,
    maxPorUsuarioDia: int(r.maxPorUsuarioDia, CRM_IA_DEFAULTS.maxPorUsuarioDia, 500),
    maxGlobalDia: int(r.maxGlobalDia, CRM_IA_DEFAULTS.maxGlobalDia, 5000),
    maxUsdDia: usd,
  };
}

export function estimateCrmIaCostUsd(model: string, u: { input: number; cached: number; output: number }): number {
  const p = CRM_IA_PRICING[model];
  if (!p) return Number.POSITIVE_INFINITY; // sem preço = nunca "grátis"
  const cached = Math.min(Math.max(u.cached, 0), u.input);
  return ((u.input - cached) * p.input + cached * p.cachedInput + u.output * p.output) / 1_000_000;
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v : "").replace(/[\u0000-\u001f<>{}`]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Pedido montado SÓ com dados do contato lidos no servidor (truncados e higienizados). */
export function buildCrmIaPrompt(c: Record<string, unknown>): string {
  const nome = clean(c.nome, 60) || "cliente";
  const cidade = clean(c.cidade, 60);
  const produtos = (Array.isArray(c.produtos) ? c.produtos : []).map((p) => clean(p, 60)).filter(Boolean).slice(0, 8).join(", ");
  const local = cidade ? ` de ${cidade}` : "";
  return c.tipo === "cliente"
    ? `Crie uma mensagem de reativação curta e personalizada no WhatsApp para o cliente ${nome}${local} que já comprou: ${produtos || "produtos da empresa"}. Tom: amigável, direto, máximo 3 linhas. Responda só com a mensagem.`
    : `Crie uma mensagem de primeiro contato para o prospect ${nome}${local}. A empresa vende displays e letreiros em acrílico. Tom: profissional, curto, máximo 2 linhas. Responda só com a mensagem.`;
}

export function diaSaoPaulo(now = Date.now()): string {
  return new Date(now - 3 * 3600_000).toISOString().slice(0, 10); // America/Sao_Paulo (UTC-3, sem horário de verão)
}

type Fetch = typeof fetch;

export async function gerarMensagemCrm(deps: {
  db: admin.firestore.Firestore; uid: string; contatoId: string; apiKey: string | undefined; fetchImpl?: Fetch; now?: number;
}): Promise<{ texto: string; modelo: string }> {
  const { db, uid } = deps;
  const contatoId = clean(deps.contatoId, 120);
  if (!contatoId || contatoId.includes("/")) throw new functions.https.HttpsError("invalid-argument", "Contato inválido.");
  if (!deps.apiKey) throw new functions.https.HttpsError("failed-precondition", "IA do CRM ainda não configurada no servidor.");
  const cfg = parseCrmIaConfig((await db.doc(CONFIG_DOC).get()).data());
  if (!cfg.enabled) throw new functions.https.HttpsError("failed-precondition", "IA do CRM desativada pela administração.");
  const contato = await db.collection("crm_base").doc(contatoId).get();
  if (!contato.exists) throw new functions.https.HttpsError("not-found", "Contato não encontrado.");

  // Reserva o uso ANTES da chamada (transação): limites por usuário, global e de custo nunca são furados em paralelo.
  const dia = diaSaoPaulo(deps.now);
  const usoRef = db.collection(USO_COL).doc(dia);
  const reservaUsd = estimateCrmIaCostUsd(cfg.model, { input: 400, cached: 0, output: 400 });
  await db.runTransaction(async (tx) => {
    const u = (await tx.get(usoRef)).data() ?? {};
    const porUsuario = (u.porUsuario ?? {}) as Record<string, number>;
    if ((porUsuario[uid] ?? 0) >= cfg.maxPorUsuarioDia) throw new functions.https.HttpsError("resource-exhausted", `Limite diário de ${cfg.maxPorUsuarioDia} mensagens com IA atingido.`);
    if ((u.total ?? 0) >= cfg.maxGlobalDia || (u.custoUsd ?? 0) + reservaUsd > cfg.maxUsdDia) throw new functions.https.HttpsError("resource-exhausted", "Limite diário da IA do CRM atingido.");
    tx.set(usoRef, { total: admin.firestore.FieldValue.increment(1), custoUsd: admin.firestore.FieldValue.increment(reservaUsd), porUsuario: { [uid]: admin.firestore.FieldValue.increment(1) }, atualizadoEm: Date.now() }, { merge: true });
  });

  const f = deps.fetchImpl ?? fetch;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 20_000);
  let data: { choices?: Array<{ message?: { content?: string | null } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } } = {};
  let status = 0;
  try {
    const r = await f("https://api.openai.com/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { Authorization: `Bearer ${deps.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: cfg.model, messages: [{ role: "user", content: buildCrmIaPrompt(contato.data() ?? {}) }], max_completion_tokens: 400, reasoning_effort: "none" }),
    });
    status = r.status;
    if (r.ok) data = (await r.json()) as typeof data;
  } catch (e) {
    status = -1;
  } finally { clearTimeout(t); }

  const u = data.usage ?? {};
  const real = status > 0 && status < 300 ? estimateCrmIaCostUsd(cfg.model, { input: u.prompt_tokens ?? 0, cached: u.prompt_tokens_details?.cached_tokens ?? 0, output: u.completion_tokens ?? 0 }) : 0;
  await usoRef.set({ custoUsd: admin.firestore.FieldValue.increment(real - reservaUsd) }, { merge: true }).catch(() => undefined);
  // Log sem chave, sem prompt e sem dados do contato.
  console.log(`[crm_ia] uid=${uid} modelo=${cfg.model} status=${status} in=${u.prompt_tokens ?? 0} cache=${u.prompt_tokens_details?.cached_tokens ?? 0} out=${u.completion_tokens ?? 0} custoUsd=${real.toFixed(6)}`);
  const texto = (data.choices?.[0]?.message?.content ?? "").trim();
  if (!texto) throw new functions.https.HttpsError("unavailable", status === 401 || status === 403 ? "Credencial da IA do CRM recusada — avise a administração." : "A IA não respondeu agora. Tente novamente.");
  return { texto: texto.slice(0, 1200), modelo: cfg.model };
}

export const crmGerarMensagemIA = functions
  // Conta de serviço EXCLUSIVA: só Firestore, logs e este secret (as demais funções do ERP nunca leem a chave do CRM).
  .runWith({ secrets: [CRM_IA_SECRET], serviceAccount: "erp-crm-ia@erp-vrmarcas.iam.gserviceaccount.com", timeoutSeconds: 30, memory: "256MB" })
  .https.onCall(async (data, context) => {
    const caller = await getCallerVerificado(context);
    requireRole(caller, ["comercial"], "gerar mensagem com IA no CRM");
    if (caller.restritoAoAtendimentoId) throw new functions.https.HttpsError("permission-denied", "Conta restrita — recurso indisponível.");
    return gerarMensagemCrm({ db: admin.firestore(), uid: caller.uid, contatoId: (data as { contatoId?: unknown })?.contatoId as string, apiKey: process.env[CRM_IA_SECRET] });
  });
