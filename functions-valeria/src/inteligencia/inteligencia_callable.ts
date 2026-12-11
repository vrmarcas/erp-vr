/**
 * inteligencia/inteligencia_callable.ts — `valeriaInteligencia` (Callable, só Master): Central de Inteligência
 * Estratégica do ERP — MODO HOMOLOGAÇÃO COM DADOS SINTÉTICOS (2026-12-10).
 *
 * Esta função NUNCA lê conversas reais: o modo "real" não existe no código. Ativar análise de conversas reais exige
 * aprovação da política de privacidade e uma mudança de código revisada.
 * - "consultar": oportunidades (com status/prioridade salvos), histórico administrativo, plano de retenção (dry-run)
 *   e o texto integral da política consolidada (rascunho).
 * - "atualizar": status, prioridade, responsável, prazo e vínculo com a tarefa/oportunidade do CRM — só para ids
 *   sintéticos existentes; trilha de quem alterou.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { assertMaster } from "../painel_ecommerce/ecommerce_metrics_callable";
import { consultarFinanceiroReal, salvarFinanceiroReal } from "./vitre_financeiro_real";
import { consultarIncentivosDemo, acaoIncentivoDemo, prontidaoDadosIncentivos, consultarFinanceiroDemo, salvarFinanceiroDemo } from "./incentivos_callable";
import { gerarOportunidades, STATUS_VALIDOS, type Prioridade } from "./oportunidades";
import { conversasSinteticas, atendimentosSinteticos, itensRetencaoSinteticos, CATEGORIAS_CATALOGO_SINTETICAS } from "./dados_sinteticos";
import { planejarRetencao, POLITICA_PROPOSTA, situacaoHistorico } from "./retencao_historico_core";
import { POLITICA_PRIVACIDADE_RASCUNHO, POLITICA_VERSAO } from "./politica_privacidade_rascunho";

export const OPORTUNIDADES_COL = "valeria_inteligencia_oportunidades";
const MODO = "sintetico" as const;

export async function consultarCentral(db = admin.firestore(), now = Date.now()) {
  const { oportunidades, resumo } = gerarOportunidades(conversasSinteticas(), { categoriasCatalogo: CATEGORIAS_CATALOGO_SINTETICAS });
  const salvos = await db.collection(OPORTUNIDADES_COL).where("modo", "==", MODO).get();
  const porId = new Map(salvos.docs.map((d) => [d.get("oportunidadeId") as string, d.data()]));
  const lista = oportunidades.map((o) => {
    const s = porId.get(o.id);
    return s ? { ...o, status: s.status ?? o.status, prioridade: s.prioridade ?? o.prioridade, responsavel: s.responsavel ?? null, prazo: s.prazo ?? null, tarefaDemo: s.tarefaDemo ? { titulo: `[Demonstração] ${o.titulo}`, prazo: s.prazo ?? null, responsavel: s.responsavel ?? null, criadaEm: s.tarefaDemo.criadaEm ?? null } : null, atualizadoPor: s.atualizadoPor ?? null, atualizadoEm: s.atualizadoEm ?? null } : { ...o, responsavel: null, prazo: null, tarefaDemo: null };
  });
  const atds = atendimentosSinteticos(now);
  const situacoes: Record<string, number> = { em_andamento: 0, encerrada: 0, arquivada: 0, excluida_pelo_visitante: 0 };
  for (const a of atds) situacoes[situacaoHistorico(a, now)]++;
  const plano = planejarRetencao(itensRetencaoSinteticos(now), POLITICA_PROPOSTA, now);
  return {
    modo: MODO,
    aviso: "MODO DEMONSTRAÇÃO — dados sintéticos. Nenhuma conversa real é analisada; tarefas e oportunidades daqui não entram no CRM, nas Tarefas reais nem nos indicadores.",
    geradoEm: now,
    resumo: { conversasAnalisadas: resumo.conversasAnalisadas, excluidas: resumo.excluidas, minimoPorItem: resumo.minimoPorItem, taxas: resumo.taxas },
    oportunidades: lista,
    historico: { situacoes, total: atds.length, regraArquivamentoDias: 30 },
    retencao: { politica: POLITICA_PROPOSTA, dryRun: plano.dryRun, total: plano.total, porColecao: plano.porColecao, ativa: false, nota: "Planejamento apenas: nenhuma exclusão automática está ativa." },
    politica: { versao: POLITICA_VERSAO, texto: POLITICA_PRIVACIDADE_RASCUNHO, publicada: false },
  };
}

export function validarAtualizacao(raw: unknown, idsValidos: Set<string>) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const bad = (m: string) => { throw new functions.https.HttpsError("invalid-argument", m); };
  const id = String(o.oportunidadeId ?? "");
  if (!idsValidos.has(id)) bad("Oportunidade inexistente.");
  const patch: Record<string, unknown> = {};
  if (o.status !== undefined) { if (!(STATUS_VALIDOS as readonly string[]).includes(String(o.status))) bad("Status inválido."); patch.status = o.status; }
  if (o.prioridade !== undefined) { if (!["alta", "media", "baixa"].includes(String(o.prioridade))) bad("Prioridade inválida."); patch.prioridade = o.prioridade as Prioridade; }
  if (o.responsavel !== undefined) patch.responsavel = String(o.responsavel ?? "").replace(/[<>]/g, "").slice(0, 80) || null;
  if (o.prazo !== undefined) { const p = String(o.prazo ?? ""); if (p && !/^\d{4}-\d{2}-\d{2}$/.test(p)) bad("Prazo inválido (AAAA-MM-DD)."); patch.prazo = p || null; }
  // Modo demonstração: a tarefa fica ISOLADA aqui (nunca no funil comercial/CRM_LEADS do ERP).
  if (o.criarTarefaDemo === true) patch.tarefaDemo = { criada: true };
  if (!Object.keys(patch).length) bad("Nada para atualizar.");
  return { id, patch };
}

export async function atualizarOportunidade(uid: string, raw: unknown, db = admin.firestore(), now = Date.now()) {
  const ids = new Set(gerarOportunidades(conversasSinteticas(), { categoriasCatalogo: CATEGORIAS_CATALOGO_SINTETICAS }).oportunidades.map((o) => o.id));
  const { id, patch } = validarAtualizacao(raw, ids);
  const docId = `${MODO}__${id}`.slice(0, 1400).replace(/\//g, "_");
  if (patch.tarefaDemo) patch.tarefaDemo = { criada: true, criadaEm: now, por: uid };
  await db.collection(OPORTUNIDADES_COL).doc(docId).set({ ...patch, oportunidadeId: id, modo: MODO, atualizadoPor: uid, atualizadoEm: now, historico: FieldValue.arrayUnion({ em: now, por: uid, ...patch }) }, { merge: true });
  return { ok: true };
}

// ── Etapa 6/7 (2026-12-11): oportunidades perdidas e propostas de conhecimento — SÓ sobre avaliações SINTÉTICAS ──────────
import { detectarOportunidadesPerdidas, type ConversaAvaliacao } from "./oportunidades_perdidas";
import { gerarPropostas, decidirProposta, aplicarAcaoFila, estadoInicial, type EstadoProposta, type AcaoFila } from "./propostas_conhecimento";
import { visaoCentral, FRENTE_ROTULO } from "./oportunidades_perdidas";
import avaliacoesSinteticas from "./avaliacoes_sinteticas.json";
export const PROPOSTAS_DEMO_COL = "valeria_conhecimento_propostas_demo"; // isolada: nunca a base oficial

export function consultarOportunidadesPerdidas() {
  const conversas = (avaliacoesSinteticas as { conversas: ConversaAvaliacao[] }).conversas;
  const oportunidades = detectarOportunidadesPerdidas(conversas);
  return {
    modo: MODO, fonte: (avaliacoesSinteticas as { fonte: string }).fonte, conversasAnalisadas: conversas.length,
    aviso: "MODO DEMONSTRAÇÃO — conversas FICTÍCIAS das avaliações. Nenhuma conversa real é analisada. Silêncio ou saída do cliente nunca contam como venda perdida.",
    comprovadas: oportunidades.filter((o) => o.tipoEvidencia === "comprovada"), hipoteses: oportunidades.filter((o) => o.tipoEvidencia === "hipotese"),
    central: visaoCentral(oportunidades, conversas.length), frentes: FRENTE_ROTULO,
  };
}

export async function consultarPropostas(db = admin.firestore()) {
  const base = gerarPropostas(detectarOportunidadesPerdidas((avaliacoesSinteticas as { conversas: ConversaAvaliacao[] }).conversas));
  const snaps = await db.collection(PROPOSTAS_DEMO_COL).get();
  const dec = new Map(snaps.docs.map((d) => [d.id, d.data()]));
  return { modo: MODO, aviso: "Propostas sujeitas à aprovação do Master. Aprovar gera só um RASCUNHO inativo (fora da base oficial); publicar exige validar com a régua.", propostas: base.map((p) => ({ ...p, ...(dec.get(p.id) ?? {}), fila: (dec.get(p.id)?.fila as EstadoProposta | undefined) ?? estadoInicial() })) };
}

export async function decidirPropostaDemo(uid: string, raw: unknown, db = admin.firestore(), now = Date.now()) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const base = gerarPropostas(detectarOportunidadesPerdidas((avaliacoesSinteticas as { conversas: ConversaAvaliacao[] }).conversas));
  const p = base.find((x) => x.id === String(o.propostaId ?? ""));
  if (!p) throw new functions.https.HttpsError("invalid-argument", "Proposta inexistente.");
  const atual = (await db.collection(PROPOSTAS_DEMO_COL).doc(p.id).get()).data();
  try {
    const r = decidirProposta({ ...p, status: (atual?.status as typeof p.status) ?? p.status }, { acao: o.acao === "rejeitar" ? "rejeitar" : "aprovar", texto: String(o.texto ?? ""), fonte: String(o.fonte ?? ""), motivo: String(o.motivo ?? ""), uid }, now);
    await db.collection(PROPOSTAS_DEMO_COL).doc(p.id).set({ status: r.status, rascunho: r.rascunho, motivo: r.motivo ?? null, decididoPor: uid, decididoEm: now, modo: MODO }, { merge: true });
    return { ok: true, status: r.status, rascunho: r.rascunho };
  } catch (e) {
    throw new functions.https.HttpsError("failed-precondition", (e as Error).message);
  }
}

/** Etapa 7 — fila supervisionada (demo, coleção isolada). Nunca escreve na base oficial (`erp_vr/valeria_web_knowledge`). */
export async function acaoPropostaDemo(uid: string, raw: unknown, db = admin.firestore(), now = Date.now()) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const base = gerarPropostas(detectarOportunidadesPerdidas((avaliacoesSinteticas as { conversas: ConversaAvaliacao[] }).conversas));
  const p = base.find((x) => x.id === String(o.propostaId ?? ""));
  if (!p) throw new functions.https.HttpsError("invalid-argument", "Proposta inexistente.");
  const ref = db.collection(PROPOSTAS_DEMO_COL).doc(p.id);
  try {
    return await db.runTransaction(async (tx) => {
      const atual = (await tx.get(ref)).data() as { fila?: EstadoProposta } | undefined;
      const fila = aplicarAcaoFila(p, atual?.fila ?? estadoInicial(), { acao: String(o.acao ?? ""), texto: String(o.texto ?? ""), fonte: String(o.fonte ?? ""), motivo: String(o.motivo ?? ""), versao: Number(o.versao ?? 0) } as AcaoFila, uid, now);
      tx.set(ref, { fila, status: fila.status, modo: MODO, atualizadoEm: now }, { merge: true });
      return { ok: true, fila };
    });
  } catch (e) {
    if (e instanceof functions.https.HttpsError) throw e;
    throw new functions.https.HttpsError("failed-precondition", (e as Error).message);
  }
}

export const valeriaInteligencia = functions
  .runWith({ memory: "256MB", timeoutSeconds: 30, maxInstances: 2 })
  .https.onCall(async (data, context) => {
    const uid = await assertMaster(context);
    const acao = (data as { acao?: string })?.acao;
    if (acao === "consultar") return consultarCentral();
    if (acao === "atualizar") return atualizarOportunidade(uid, (data as { item?: unknown }).item);
    if (acao === "oportunidadesPerdidas") return consultarOportunidadesPerdidas();
    if (acao === "propostasConhecimento") return consultarPropostas();
    if (acao === "acaoProposta") return acaoPropostaDemo(uid, (data as { item?: unknown }).item);
    // Fase 5 (5.10): incentivos comerciais — demonstração isolada + prontidão dos dados (somente leitura, agregados).
    if (acao === "incentivosDemo") return consultarIncentivosDemo();
    if (acao === "incentivoAcaoDemo") return acaoIncentivoDemo(uid, (data as { item?: unknown }).item);
    if (acao === "incentivosProntidao") return prontidaoDadosIncentivos();
    if (acao === "financeiroDemo") return consultarFinanceiroDemo();
    // Fase 5: inteligência financeira REAL da Vitre (só Master; lê ERP/loja; grava só os parâmetros, com histórico).
    if (acao === "financeiroReal") return consultarFinanceiroReal();
    if (acao === "financeiroSalvarReal") {
      const u = await admin.firestore().collection("erp_vr_usuarios").doc(uid).get();
      return salvarFinanceiroReal(uid, String(u.get("nome") || u.get("email") || "Master"), (data as { item?: unknown }).item);
    }
    if (acao === "financeiroSalvarDemo") return salvarFinanceiroDemo(uid, (data as { item?: unknown }).item);
    if (acao === "decidirProposta") return decidirPropostaDemo(uid, (data as { item?: unknown }).item);
    if (acao === "tarefasDemo") { const c = await consultarCentral(); return { modo: c.modo, tarefas: c.oportunidades.filter((o) => o.tarefaDemo).map((o) => ({ ...o.tarefaDemo, prioridade: o.prioridade, status: o.status, categoria: o.categoria })) }; }
    throw new functions.https.HttpsError("invalid-argument", "Ação inválida.");
  });
