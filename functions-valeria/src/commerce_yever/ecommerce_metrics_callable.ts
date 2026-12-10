/**
 * commerce_yever/ecommerce_metrics_callable.ts — `valeriaEcommerceMetrics` (Callable, SOMENTE LEITURA).
 *
 * Alimenta a visão "ValerIA — E-commerce Vitre" do ERP sem abrir as coleções `valeria_*` às Rules do cliente:
 * o navegador recebe só AGREGADOS calculados aqui pelo MESMO núcleo do script administrativo (metricas_core.ts).
 *
 * Autorização (mesma regra do ERP — functions/src/auth_helper.ts, reimplementada aqui porque é outro codebase):
 *  - role vem só do custom claim e é reconferida em erp_vr_usuarios/{uid} (ativo + mesma função);
 *  - SÓ master (contém dados financeiros); conta restrita a um atendimento (revisão externa) é negada.
 * Sem secrets ligados (não acessa Yever nem OpenAI). Nenhum dado pessoal sai daqui.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { FieldPath } from "firebase-admin/firestore";
import { computeMetrics, periodo, brtDay } from "./metricas_core";
import { loadWebConfig } from "../web_channel/web_config";
import { CATALOG_CACHE_COL } from "../web_channel/shopify_catalog";
import { ORDERS_COL, CARTS_COL, LEDGER_COL, FAILURES_COL } from "./yever_webhook_http";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeRole(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const r = v.trim().toLowerCase();
  if (r === "admin") return "master";
  return ["master", "comercial", "producao", "financeiro"].includes(r) ? r : null;
}

/** Fail-closed: qualquer divergência nega. */
export async function assertMaster(context: functions.https.CallableContext, db = admin.firestore()): Promise<string> {
  if (!context.auth) throw new functions.https.HttpsError("unauthenticated", "Autenticação obrigatória.");
  const claim = normalizeRole(context.auth.token?.role);
  if (claim !== "master") throw new functions.https.HttpsError("permission-denied", "Disponível apenas para o perfil Master.");
  const u = await db.collection("erp_vr_usuarios").doc(context.auth.uid).get();
  const d = u.exists ? (u.data() || {}) : null;
  if (!d || !(d.ativo === 1 || d.ativo === true) || normalizeRole(d.funcao) !== "master") {
    throw new functions.https.HttpsError("permission-denied", "Cadastro não confere com a permissão da sessão — acesso negado.");
  }
  if (typeof d.restritoAoAtendimentoId === "string" && d.restritoAoAtendimentoId.trim()) {
    throw new functions.https.HttpsError("permission-denied", "Conta restrita — acesso negado.");
  }
  return context.auth.uid;
}

export function parsePeriodo(data: unknown, now = Date.now()): { de: string; ate: string } {
  const o = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const p = typeof o.de === "string" && typeof o.ate === "string" && DAY.test(o.de) && DAY.test(o.ate) ? { de: o.de, ate: o.ate } : periodo({ dias: 30 }, now);
  if (p.de > p.ate) throw new functions.https.HttpsError("invalid-argument", "Período inválido.");
  const dias = (Date.parse(p.ate) - Date.parse(p.de)) / 86400e3;
  if (dias > 366) throw new functions.https.HttpsError("invalid-argument", "Período máximo: 1 ano.");
  return p;
}

const docs = (s: FirebaseFirestore.QuerySnapshot) => s.docs.map((d) => ({ id: d.id, ...d.data() }));

export async function buildEcommerceView(periodoSel: { de: string; ate: string }, now = Date.now(), db = admin.firestore()) {
  const desdeMs = Date.parse(periodoSel.de + "T03:00:00Z") - 86400e3;
  const ID = FieldPath.documentId();
  const [cfg, atds, evs, traces, budgets, orders, carts, catMeta, lastLedger, failures7d] = await Promise.all([
    loadWebConfig(now),
    db.collection("atendimentos").where("channel", "==", "site").get(),
    db.collection("valeria_web_events").where("createdAt", ">=", desdeMs).get(),
    db.collection("valeria_web_turn_traces").where("createdAt", ">=", desdeMs).get(),
    db.collection("valeria_channel_budget").where(ID, ">=", `web_vitre__${periodoSel.de}`).where(ID, "<=", `web_vitre__${periodoSel.ate}`).get(),
    db.collection(ORDERS_COL).where(ID, ">=", "yv_").where(ID, "<", "yv_").get(),
    db.collection(CARTS_COL).where(ID, ">=", "yv_").where(ID, "<", "yv_").get(),
    db.collection(CATALOG_CACHE_COL).doc("meta").get(),
    db.collection(LEDGER_COL).orderBy("receivedAt", "desc").limit(1).get(),
    db.collection(FAILURES_COL).where("createdAt", ">=", now - 7 * 86400e3).get(),
  ]);
  const f = cfg.features;
  const orderDocs = docs(orders) as Array<Record<string, unknown>>;
  const cartDocs = docs(carts);
  const m = computeMetrics({
    periodo: periodoSel,
    atendimentos: docs(atds), events: docs(evs), traces: docs(traces), budgets: docs(budgets),
    orders: f.yeverEvents || orderDocs.length ? orderDocs : null,
    carts: f.abandonmentDetection || cartDocs.length ? cartDocs : null,
  });
  // custo médio por conversa real (US$; BRL pela cotação configurada — estimativa)
  const usd = m.custo.conversasReaisUsd.valor as number;
  const conv = m.atendimento.conversasReais as number;
  m.custo.mediaPorConversaUsd = conv > 0 ? { medido: true, valor: Math.round((usd / conv) * 10000) / 10000 } : { medido: false, motivo: "sem conversas reais no período" };
  m.custo.cotacaoUsdBrl = cfg.usdBrlRate;

  // títulos dos produtos (catálogo público em cache; nunca dado de cliente)
  const titles = new Map<string, string>();
  try {
    const chunks = await db.collection(CATALOG_CACHE_COL).where(FieldPath.documentId(), ">=", "chunk_").where(FieldPath.documentId(), "<", "chunk_\uf8ff").get();
    for (const c of chunks.docs) for (const pr of ((c.get("products") as Array<{ productId: string; title: string }>) || [])) titles.set(String(pr.productId), String(pr.title).replace(/\s*\|\s*Vitre Decor\s*$/i, ""));
  } catch { /* sem títulos: mostra o id */ }
  const nomear = (l: unknown) => Array.isArray(l) ? l.map((x: { productId: string }) => ({ ...x, titulo: titles.get(x.productId) || `produto ${x.productId}` })) : l;
  for (const k of ["maisRecomendados", "maisClicados", "maisAdicionadosPeloChat"]) m.produtos[k] = nomear(m.produtos[k]);

  // OpenAI: consumo de HOJE contra o limite diário (agregado do próprio guard de orçamento)
  const hoje = brtDay(now);
  const bHoje = await db.collection("valeria_channel_budget").doc(`web_vitre__${hoje}`).get();
  const usdHoje = bHoje.exists ? Number(bHoje.get("costUsdActual")) || 0 : 0;
  const limiteUsd = cfg.dailyBudgetBrl / cfg.usdBrlRate;

  // ── estado das integrações: SÓ o que foi verificado nos dados ──
  const catAt = catMeta.exists ? Number(catMeta.get("fetchedAt")) || 0 : 0;
  const lastEv = lastLedger.empty ? null : Number(lastLedger.docs[0].get("receivedAt")) || null;
  const verifs = orderDocs.map((o) => (o.verification || {}) as { state?: string; reason?: string | null; checkedAtMs?: number });
  const lastVerif = verifs.filter((v) => v.checkedAtMs).sort((a, b) => (b.checkedAtMs || 0) - (a.checkedAtMs || 0))[0];
  const fail = docs(failures7d).reduce((acc: Record<string, number>, d) => { const c = String((d as Record<string, unknown>).code); acc[c] = (acc[c] || 0) + 1; return acc; }, {});
  const status = {
    shopify: catAt ? { estado: now - catAt < 2 * 3600e3 ? "ok" : "atencao", detalhe: `catálogo público sincronizado em ${brtDay(catAt)} (${new Date(catAt - 3 * 3600e3).toISOString().slice(11, 16)} BRT)` } : { estado: "desconhecido", detalhe: "sem registro de sincronização do catálogo" },
    valeria: { estado: cfg.enabled ? (cfg.aiEnabled ? "ok" : "atencao") : "desligado", detalhe: cfg.enabled ? (cfg.aiEnabled ? "chat ativo com IA" : "chat ativo SEM IA (atendimento humano)") : "chat desligado" },
    yeverWebhooks: !f.yeverEvents ? { estado: "aguardando", detalhe: lastEv ? `desligado em produção; último evento em ${brtDay(lastEv)}` : "aguardando configuração: desligado em produção (homologação isolada só com dados sintéticos)" }
      : { estado: lastEv ? "ok" : "atencao", detalhe: lastEv ? `último evento recebido em ${brtDay(lastEv)}` : "flag ligada, nenhum evento recebido ainda", falhas7d: fail },
    yeverApi: !f.paymentReconciliation ? { estado: "aguardando", detalhe: "aguardando configuração: sem credencial em produção (aguardando resposta da Yever sobre escopos)" }
      : !lastVerif ? { estado: "atencao", detalhe: "nenhuma consulta realizada ainda" }
      : { estado: lastVerif.state === "confirmado" ? "ok" : "atencao", detalhe: lastVerif.state === "confirmado" ? `última confirmação em ${brtDay(lastVerif.checkedAtMs as number)}` : `última consulta: ${lastVerif.reason || lastVerif.state}` },
    atribuicao: { estado: f.attributionItem || f.attributionJourney ? "ok" : "desligado", detalhe: f.attributionItem || f.attributionJourney ? `camadas ativas: ${[f.attributionItem && "item", f.attributionJourney && "jornada"].filter(Boolean).join(", ")}` : "desligada — aguardando comprovação da Yever (marca nos itens / identificador do carrinho)" },
    openai: !cfg.aiEnabled ? { estado: "desligado", detalhe: "IA desligada no canal" } : {
      estado: m.visao.falhasDoProvedorIa > 0 || usdHoje >= limiteUsd ? "atencao" : "ok",
      detalhe: `hoje: US$ ${usdHoje.toFixed(4)} de US$ ${limiteUsd.toFixed(2)} (limite R$ ${cfg.dailyBudgetBrl}/dia)${bHoje.exists && Number(bHoje.get("blockedCalls")) ? ` · ${bHoje.get("blockedCalls")} bloqueio(s) por limite` : ""} · falhas do provedor no período: ${m.visao.falhasDoProvedorIa}`,
    },
    recuperacao: { estado: "desligado", detalhe: "não ativada (retomada no site prevista para a etapa 3.2; recuperação externa não autorizada)" },
  };
  return { ok: true, geradoEm: now, metricas: m, integracoes: status };
}

export const valeriaEcommerceMetrics = functions
  .runWith({ memory: "256MB", timeoutSeconds: 60, maxInstances: 2 })
  .https.onCall(async (data, context) => {
    await assertMaster(context);
    return buildEcommerceView(parsePeriodo(data));
  });
