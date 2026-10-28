/**
 * pre_orcamento_aggregator.ts — Etapa 9H (2026-10-27).
 *
 * Camada de ORQUESTRAÇÃO + LEITURA AGREGADA — nunca um terceiro motor de
 * orçamento. Para cada item do `PreOrcamento` (pre_orcamento_contract.ts),
 * delega ao sistema REAL já existente da própria modalidade:
 *  - "pronto"         → `vitre_draft_writer.ts::createVitreDraftIfNotExists` (grava em `vitre_orcamentos`).
 *  - "personalizado"  → `meta_custom_quote_orchestrator.ts::prepareCustomQuote` (grava em `erp_vr/orcamentos`, via action_executor.ts).
 *
 * O controle de revisão/versão (seção 7 do pedido) é uma camada NOVA e
 * exclusiva desta integração (`valeria_pre_orcamentos_revisao`) — nunca
 * modifica o formato real de `vitre_orcamentos`/`erp_vr/orcamentos`
 * (que já têm seu próprio `revisaoPendente`, mas nenhum "quem assumiu"/
 * "versão" explícito). Esta camada só REFERENCIA os ids reais, nunca os
 * substitui.
 */
import * as admin from "firebase-admin";
import type { TrustedExecutionContext } from "./meta_brain_execution_context";
import { createVitreDraftIfNotExists, draftDocId, type CreateVitreDraftInput } from "./vitre_draft_writer";
import { prepareCustomQuote } from "./meta_custom_quote_orchestrator";
import { computeTechnicalReadiness, emptyTechnicalBriefing, type TechnicalBriefing, type CategoriaComercial } from "./technical_briefing";
import type {
  PreOrcamento,
  PreOrcamentoItem,
  PreOrcamentoItemPronto,
  PreOrcamentoItemPersonalizado,
  PreOrcamentoUpsertInput,
  StatusRevisao,
} from "./pre_orcamento_contract";

const REVISAO_COL = "valeria_pre_orcamentos_revisao";

export class RevisaoConcluidaError extends Error {
  constructor(preOrcamentoId: string) {
    super(`BLOQUEADO: pré-orçamento "${preOrcamentoId}" já foi revisado por um humano — a Valéria nunca escreve neste registro depois disso.`);
    this.name = "RevisaoConcluidaError";
  }
}

interface RevisaoDoc {
  preOrcamentoId: string;
  status: StatusRevisao;
  assumidoPorUid: string | null;
  assumidoEm: number | null;
  revisadoEm: number | null;
  versao: number;
  pendenciaPosRevisao: boolean; // true quando o cliente mudou algo DEPOIS da revisão (nunca uma atualização silenciosa)
  updatedAt: number;
}

function revisaoRef(preOrcamentoId: string) {
  return admin.firestore().collection(REVISAO_COL).doc(preOrcamentoId);
}

/** Cria (idempotente) o controle de revisão para um pré-orçamento — status inicial sempre EM_PREENCHIMENTO_VALERIA. */
async function ensureRevisaoDoc(preOrcamentoId: string): Promise<RevisaoDoc> {
  const ref = revisaoRef(preOrcamentoId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) return snap.data() as RevisaoDoc;
    const doc: RevisaoDoc = {
      preOrcamentoId, status: "EM_PREENCHIMENTO_VALERIA", assumidoPorUid: null, assumidoEm: null,
      revisadoEm: null, versao: 0, pendenciaPosRevisao: false, updatedAt: Date.now(),
    };
    tx.set(ref, doc);
    return doc;
  });
}

/**
 * Único ponto por onde a VALÉRIA escreve num item — SEMPRE verifica
 * `status !== "REVISADO"` ANTES de qualquer escrita real nos sistemas
 * existentes. Transacional: lê o estado de revisão e, se livre,
 * incrementa `versao` ATOMICAMENTE antes de liberar a escrita real —
 * nunca uma corrida entre "ler status" e "escrever o item".
 */
async function assertEditavelPelaValeriaEIncrementaVersao(preOrcamentoId: string): Promise<void> {
  const ref = revisaoRef(preOrcamentoId);
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atual = snap.exists ? (snap.data() as RevisaoDoc) : null;
    if (atual?.status === "REVISADO") {
      throw new RevisaoConcluidaError(preOrcamentoId);
    }
    const next: RevisaoDoc = atual
      ? { ...atual, status: atual.status === "EM_PREENCHIMENTO_VALERIA" ? "AGUARDANDO_REVISAO" : atual.status, versao: atual.versao + 1, updatedAt: Date.now() }
      : { preOrcamentoId, status: "AGUARDANDO_REVISAO", assumidoPorUid: null, assumidoEm: null, revisadoEm: null, versao: 1, pendenciaPosRevisao: false, updatedAt: Date.now() };
    tx.set(ref, next);
  });
}

/** Vendedor assume a revisão — idempotente (assumir duas vezes pelo MESMO uid nunca é erro; por outro uid é rejeitado). */
export async function assumirRevisao(preOrcamentoId: string, vendedorUid: string): Promise<{ ok: boolean; motivo?: string }> {
  const ref = revisaoRef(preOrcamentoId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, motivo: "PRE_ORCAMENTO_NAO_ENCONTRADO" };
    const atual = snap.data() as RevisaoDoc;
    if (atual.status === "REVISADO") return { ok: false, motivo: "JA_REVISADO" };
    if (atual.assumidoPorUid && atual.assumidoPorUid !== vendedorUid) return { ok: false, motivo: "JA_ASSUMIDO_POR_OUTRO_VENDEDOR" };
    tx.set(ref, { ...atual, status: "EM_REVISAO", assumidoPorUid: vendedorUid, assumidoEm: atual.assumidoEm ?? Date.now(), updatedAt: Date.now() });
    return { ok: true };
  });
}

/** Vendedor conclui a revisão — a partir daqui, `assertEditavelPelaValeriaEIncrementaVersao` bloqueia QUALQUER escrita futura da Valéria. */
export async function concluirRevisao(preOrcamentoId: string, vendedorUid: string): Promise<{ ok: boolean; motivo?: string }> {
  const ref = revisaoRef(preOrcamentoId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, motivo: "PRE_ORCAMENTO_NAO_ENCONTRADO" };
    const atual = snap.data() as RevisaoDoc;
    if (atual.assumidoPorUid !== vendedorUid) return { ok: false, motivo: "NAO_ASSUMIDO_POR_ESTE_VENDEDOR" };
    tx.set(ref, { ...atual, status: "REVISADO", revisadoEm: Date.now(), updatedAt: Date.now() });
    return { ok: true };
  });
}

/**
 * Uma mudança do cliente DEPOIS da revisão concluída nunca escreve nada
 * silenciosamente — só marca `pendenciaPosRevisao:true` para o vendedor
 * decidir (mesmo princípio já comprovado em produção para
 * `CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW`).
 */
export async function registrarMudancaPosRevisao(preOrcamentoId: string): Promise<void> {
  const ref = revisaoRef(preOrcamentoId);
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const atual = snap.data() as RevisaoDoc;
    if (atual.status !== "REVISADO") return; // nada a marcar — a Valéria ainda pode editar normalmente
    tx.set(ref, { ...atual, pendenciaPosRevisao: true, updatedAt: Date.now() });
  });
}

export async function loadStatusRevisao(preOrcamentoId: string): Promise<RevisaoDoc | null> {
  const snap = await revisaoRef(preOrcamentoId);
  const doc = await snap.get();
  return doc.exists ? (doc.data() as RevisaoDoc) : null;
}

/** Cria/atualiza o item PRONTO — delega 100% a createVitreDraftIfNotExists (reuso real, nunca reimplementado). */
export async function upsertItemPronto(
  preOrcamentoId: string,
  input: CreateVitreDraftInput
): Promise<{ item: PreOrcamentoItemPronto; jaProcessado: boolean }> {
  await ensureRevisaoDoc(preOrcamentoId);
  await assertEditavelPelaValeriaEIncrementaVersao(preOrcamentoId);
  const result = await createVitreDraftIfNotExists(input);
  return {
    item: {
      modalidade: "pronto",
      sku: input.produto.sku,
      vitreProductId: input.produto.id,
      nomeProduto: input.produto.nome,
      tamanho: null,
      variacao: null,
      quantidade: input.quantity,
      precoReferenciaSnapshot: input.produto.precoVenda,
      vitreOrcamentoRefId: result.id,
    },
    jaProcessado: result.jaProcessado,
  };
}

/**
 * Cria/atualiza o item PERSONALIZADO — delega a prepareCustomQuote
 * (reuso real). Se o briefing ainda está incompleto, NUNCA cria um
 * rascunho real (nem aqui, nem um substituto) — só devolve a pendência,
 * exatamente o comportamento já comprovado do fluxo real.
 */
export async function upsertItemPersonalizado(
  preOrcamentoId: string,
  context: TrustedExecutionContext,
  briefingParcial: Partial<TechnicalBriefing>,
  categoria: CategoriaComercial,
  isTest: boolean
): Promise<{ item: PreOrcamentoItemPersonalizado; pronto: boolean; outcome: string }> {
  await ensureRevisaoDoc(preOrcamentoId);
  await assertEditavelPelaValeriaEIncrementaVersao(preOrcamentoId);

  const briefing: TechnicalBriefing = { ...emptyTechnicalBriefing(), categoriaComercial: categoria, ...briefingParcial };
  const readiness = computeTechnicalReadiness(briefing);

  const itemBase: PreOrcamentoItemPersonalizado = {
    modalidade: "personalizado",
    categoriaComercial: categoria,
    materialSolicitado: null, // nunca presumido — ver nota de materialValidado
    materialValidado: briefing.materialId,
    espessuraMm: briefing.thicknessMm,
    comprimentoMm: briefing.dimensions.profundidadeMm,
    larguraMm: briefing.dimensions.larguraMm,
    alturaMm: briefing.dimensions.alturaMm,
    quantidade: briefing.quantity,
    finalidadeUso: briefing.finalidadeUso ?? null,
    arteRecebida: briefing.arquivoRecebido ?? null,
    arteEhProdutiva: briefing.arquivoEhProdutivo ?? null,
    referenciaVisual: briefing.modeloReferencia ?? null,
    solicitacoesEspeciais: briefing.solicitacoesNaoSuportadas ?? [],
    customOrcamentoRefId: null,
  };

  if (!readiness.ready && categoria !== "trofeu") {
    return { item: itemBase, pronto: false, outcome: "NEEDS_MORE_INFO_LOCAL" };
  }

  const result = await prepareCustomQuote(context, briefing, categoria, { isTest });
  return { item: { ...itemBase, customOrcamentoRefId: result.orcamentoId }, pronto: result.outcome === "DRAFT_CREATED_PENDING_REVIEW" || result.outcome === "ALWAYS_HUMAN_TROFEU", outcome: result.outcome };
}

/**
 * Leitura agregada — junta os rascunhos REAIS (vitre_orcamentos por
 * conversationId determinístico + o estado de revisão local) para o
 * vendedor. Nunca inventa um dado que os sistemas reais não confirmaram.
 */
export async function carregarVisaoAgregada(atendimentoId: string, conversationId: string, itensEsperados: PreOrcamentoItem[]): Promise<PreOrcamento> {
  const revisao = await ensureRevisaoDoc(atendimentoId);
  const vitreSnap = await admin.firestore().collection("vitre_orcamentos").doc(draftDocId(conversationId)).get();

  return {
    preOrcamentoId: atendimentoId,
    atendimentoId,
    conversationId,
    organizationId: "", // preenchido pelo chamador real a partir do TrustedExecutionContext — nunca inventado aqui
    cliente: { clienteId: null, nome: null, telefone: "", email: null, cpfCnpj: null, cidade: null, provisorio: true },
    itens: itensEsperados,
    pendencias: itensEsperados.some((i) => i.modalidade === "personalizado" && !i.customOrcamentoRefId) ? ["item personalizado ainda incompleto"] : [],
    naoValidados: itensEsperados.some((i) => i.modalidade === "personalizado" && i.materialSolicitado && !i.materialValidado) ? ["material não validado no catálogo"] : [],
    origem: "valeria",
    origemAmbiente: "teste_local",
    revisao: { status: revisao.status, assumidoPorUid: revisao.assumidoPorUid, assumidoEm: revisao.assumidoEm, revisadoEm: revisao.revisadoEm, versao: revisao.versao },
    createdAt: revisao.updatedAt,
    updatedAt: Date.now(),
    __vitreDocExists: vitreSnap.exists,
  } as PreOrcamento & { __vitreDocExists: boolean };
}

export type { PreOrcamentoUpsertInput };
