/**
 * web_channel/model_admin_callable.ts — `valeriaModelAdmin` (Callable, só Master): consulta e configuração dos modelos
 * da ValerIA web pelo ERP, sem mudar código a cada troca compatível (2026-12-10).
 *
 * - acao "consultar": config atual, registro de modelos (API, níveis de raciocínio, preço oficial), custo/latência
 *   por modelo nos últimos 7 dias (rastros reais, sem testes) e histórico de alterações.
 * - acao "salvar": valida TUDO no backend e grava em erp_vr/valeria_web_config + histórico imutável
 *   (valeria_model_config_history). Regras: modelo ativo ∈ homologados ∩ registro; modelo travado (Terra) nunca ativo;
 *   esforço ∈ níveis suportados; orçamento diário 0–5 (teto atual R$ 5 — subir exige decisão e código);
 *   escalonamento só fica registrado (o motor ainda não escala de modelo).
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { assertMaster } from "../painel_ecommerce/ecommerce_metrics_callable";
import { ACTIVATION_LOCKED, MODEL_REGISTRY, homologatedModels, registeredModel } from "../valeria_core/model_registry";
import { pricingFor } from "../valeria_core/llm_cost_guard";
import { WEB_CONFIG_DOC } from "./web_config";

export const HISTORY_COL = "valeria_model_config_history";
export const MAX_DAILY_BUDGET_BRL = 5;
const EFFORTS = ["none", "low", "medium", "high"] as const;
const CRITERIOS = ["comparacao_complexa", "combinacao_kit", "duvida_tecnica", "falha_do_modelo_principal"] as const;

export interface ModelAdminInput {
  model: string; modelosHomologados: string[]; effort: string; dailyBudgetBrl: number;
  escalonamento: { habilitado: boolean; modeloComplementar: string | null; criterios: string[] };
  motivo: string;
}

/** Validação pura (testável): devolve o patch seguro ou lança HttpsError com a razão. */
export function validateModelAdmin(raw: unknown): { patch: Record<string, unknown>; resumo: Record<string, unknown> } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<ModelAdminInput>;
  const bad = (m: string) => { throw new functions.https.HttpsError("invalid-argument", m); };
  const homologados = Array.isArray(o.modelosHomologados) ? o.modelosHomologados.filter((x): x is string => typeof x === "string") : [];
  if (!homologados.length) bad("Informe ao menos um modelo homologado.");
  for (const id of homologados) if (!registeredModel(id) || !pricingFor(id)) bad(`Modelo "${id}" não é suportado pelo código (sem adaptador ou sem preço).`);
  const model = String(o.model ?? "");
  if (!homologados.includes(model)) bad("O modelo ativo precisa estar entre os homologados.");
  if (ACTIVATION_LOCKED.includes(model)) bad(`"${model}" está bloqueado como modelo ativo até a validação comparativa e a aprovação explícita.`);
  const reg = registeredModel(model)!;
  const effort = String(o.effort ?? reg.effortWithTools);
  if (!(EFFORTS as readonly string[]).includes(effort) || !reg.effortsSupported.includes(effort as never)) bad(`Nível de raciocínio "${effort}" não é suportado por ${model} com ferramentas (aceita: ${reg.effortsSupported.join(", ")}).`);
  const budget = Number(o.dailyBudgetBrl);
  if (!Number.isFinite(budget) || budget < 0 || budget > MAX_DAILY_BUDGET_BRL) bad(`Orçamento diário deve ficar entre R$ 0 e R$ ${MAX_DAILY_BUDGET_BRL}.`);
  const e = o.escalonamento ?? { habilitado: false, modeloComplementar: null, criterios: [] };
  const comp = e.modeloComplementar ? String(e.modeloComplementar) : null;
  if (comp && (!registeredModel(comp) || comp === model)) bad("Modelo complementar inválido.");
  const criterios = (Array.isArray(e.criterios) ? e.criterios : []).filter((c): c is string => (CRITERIOS as readonly string[]).includes(String(c)));
  if (e.habilitado === true) bad("Escalonamento entre modelos ainda não está implementado no motor — pode ser configurado, mas não habilitado.");
  const motivo = String(o.motivo ?? "").trim().slice(0, 300);
  if (motivo.length < 5) bad("Descreva o motivo da alteração.");
  const patch = {
    model, modelosHomologados: homologatedModels(homologados),
    perf: { effortFirst: effort, effortAfterTools: effort },
    dailyBudgetBrl: Math.round(budget * 100) / 100,
    escalonamento: { habilitado: false, modeloComplementar: comp, criterios },
  };
  return { patch, resumo: { ...patch, motivo } };
}

function pick(cfg: Record<string, unknown>) {
  const perf = (cfg.perf ?? {}) as Record<string, unknown>;
  return { model: cfg.model ?? null, modelosHomologados: cfg.modelosHomologados ?? null, effort: perf.effortFirst ?? null, dailyBudgetBrl: cfg.dailyBudgetBrl ?? null, escalonamento: cfg.escalonamento ?? null };
}

export async function consultarModelos(db = admin.firestore(), now = Date.now()) {
  const ref = db.collection(WEB_CONFIG_DOC.col).doc(WEB_CONFIG_DOC.id);
  const [cfgSnap, hist, traces, atds] = await Promise.all([
    ref.get(),
    db.collection(HISTORY_COL).orderBy("em", "desc").limit(20).get(),
    db.collection("valeria_web_turn_traces").where("createdAt", ">=", now - 7 * 86400e3).get(),
    db.collection("atendimentos").where("channel", "==", "site").where("isTeste", "==", true).get(),
  ]);
  const testes = new Set(atds.docs.map((d) => d.id));
  const uso: Record<string, { respostas: number; custoUsd: number; duracoes: number[] }> = {};
  for (const d of traces.docs) {
    const t = d.data();
    if (testes.has(String(t.atendimentoId)) || /^(FAST_|WHATSAPP_DETERMINISTIC)/.test(String(t.stopReason ?? ""))) continue;
    const k = String(t.modelUsed || t.model || "não registrado");
    const u = (uso[k] ??= { respostas: 0, custoUsd: 0, duracoes: [] });
    u.respostas++; u.custoUsd += Number(t.costUsd) || 0; if (Number.isFinite(Number(t.durationMs))) u.duracoes.push(Number(t.durationMs));
  }
  const pct = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))] : null; };
  return {
    atual: pick(cfgSnap.data() ?? {}),
    registro: MODEL_REGISTRY.map((m) => ({ id: m.id, api: m.api, descricao: m.descricao, niveisRaciocinio: m.effortsSupported, preco: pricingFor(m.id), ativacaoBloqueada: ACTIVATION_LOCKED.includes(m.id) })),
    uso7d: Object.entries(uso).map(([modelo, u]) => ({ modelo, respostas: u.respostas, custoUsd: Math.round(u.custoUsd * 10000) / 10000, custoMedioUsd: u.respostas ? Math.round((u.custoUsd / u.respostas) * 1e6) / 1e6 : null, p50Ms: pct(u.duracoes, 0.5), p90Ms: pct(u.duracoes, 0.9) })),
    limiteOrcamentoBrl: MAX_DAILY_BUDGET_BRL,
    criteriosDisponiveis: CRITERIOS,
    historico: hist.docs.map((d) => { const h = d.data(); return { em: h.em, por: h.porNome ?? h.porUid, motivo: h.motivo, antes: h.antes, depois: h.depois }; }),
  };
}

export async function salvarModelos(uid: string, raw: unknown, db = admin.firestore(), now = Date.now()) {
  const { patch, resumo } = validateModelAdmin(raw);
  const ref = db.collection(WEB_CONFIG_DOC.col).doc(WEB_CONFIG_DOC.id);
  const user = await db.collection("erp_vr_usuarios").doc(uid).get();
  await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() ?? {};
    const perf = { ...((cur.perf as Record<string, unknown>) ?? {}), ...(patch.perf as Record<string, unknown>) };
    tx.set(ref, { ...patch, perf }, { merge: true });
    tx.create(db.collection(HISTORY_COL).doc(), { em: now, porUid: uid, porNome: user.get("nome") ?? null, motivo: resumo.motivo, antes: pick(cur), depois: pick({ ...cur, ...patch, perf }) });
  });
  return { ok: true };
}

export const valeriaModelAdmin = functions
  .runWith({ memory: "256MB", timeoutSeconds: 30, maxInstances: 2 })
  .https.onCall(async (data, context) => {
    const uid = await assertMaster(context);
    const acao = (data as { acao?: string })?.acao;
    if (acao === "consultar") return consultarModelos();
    if (acao === "salvar") return salvarModelos(uid, (data as { config?: unknown }).config);
    throw new functions.https.HttpsError("invalid-argument", "Ação inválida.");
  });
