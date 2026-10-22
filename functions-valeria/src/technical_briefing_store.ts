/**
 * technical_briefing_store.ts — persistência do TechnicalBriefing
 * (sprint P0.3, Bloco A4). Separado de technical_briefing.ts (puro, sem
 * Firestore) para manter esse último 100% testável sem mocks de I/O.
 *
 * Coleção dedicada `valeria_technical_briefings/{conversationId}` —
 * paralela a `valeria_briefings` (briefing CONVERSACIONAL genérico, usado
 * por catálogo/Vitre/classificação). Não migra o schema existente: cada
 * um serve um propósito diferente, coexistem.
 */
import * as admin from "firebase-admin";
import type { TechnicalBriefing } from "./technical_briefing";
import { emptyTechnicalBriefing, computeTechnicalReadiness } from "./technical_briefing";
import { isTrofeuGoJovemAlias, TROFEU_GOJOVEM_PRODUCT_ID, TROFEU_GOJOVEM_ENVELOPE } from "./trofeu_gojovem";

const COL = "valeria_technical_briefings";

/**
 * Sprint P0.4 — a ÚNICA fonte de verdade de qual simulação é a "última
 * elegível" desta conversa. O LLM NUNCA decide/gera este valor — ele só
 * é escrito por valeriaCalcularProdutoPersonalizado logo após uma
 * simulação ELIGIBLE, e lido por valeriaCriarOrcamento, que ignora
 * qualquer simulationId que o modelo tente enviar. `fingerprint` é o
 * technicalBriefingFingerprint() calculado NO MOMENTO do cálculo — se o
 * briefing atual da conversa gerar um fingerprint diferente na hora de
 * criar o orçamento, a simulação é tratada como desatualizada (P0.4).
 */
export interface LastEligibleSimulation {
  simulationId: string;
  createdAt: number;
  productId: string;
  finalPrice: number;
  fingerprint: string;
}

export async function saveLastEligibleSimulation(conversationId: string, rec: LastEligibleSimulation): Promise<void> {
  await admin.firestore().collection(COL).doc(conversationId).set(
    { lastEligibleSimulation: rec, updatedAt: Date.now() },
    { merge: true }
  );
}

export async function loadLastEligibleSimulation(conversationId: string): Promise<LastEligibleSimulation | null> {
  const doc = await admin.firestore().collection(COL).doc(conversationId).get();
  if (!doc.exists) return null;
  const data = doc.data() as { lastEligibleSimulation?: LastEligibleSimulation } | undefined;
  return data?.lastEligibleSimulation ?? null;
}

/** Consumida (orçamento criado) — nunca reutilizável de novo, mesmo que o fingerprint ainda bata. */
export async function clearLastEligibleSimulation(conversationId: string): Promise<void> {
  await admin.firestore().collection(COL).doc(conversationId).set(
    { lastEligibleSimulation: admin.firestore.FieldValue.delete(), updatedAt: Date.now() },
    { merge: true }
  );
}

export async function loadTechnicalBriefing(conversationId: string): Promise<TechnicalBriefing> {
  const doc = await admin.firestore().collection(COL).doc(conversationId).get();
  if (!doc.exists) return emptyTechnicalBriefing();
  const data = doc.data() as Partial<TechnicalBriefing> | undefined;
  return { ...emptyTechnicalBriefing(), ...(data || {}) };
}

export async function saveTechnicalBriefing(conversationId: string, b: TechnicalBriefing): Promise<void> {
  const readiness = computeTechnicalReadiness(b);
  await admin.firestore().collection(COL).doc(conversationId).set(
    { ...b, missingRequiredFields: readiness.missingRequiredFields, updatedAt: Date.now() },
    { merge: true }
  );
}

/**
 * Merge progressivo — só sobrescreve campos EXPLICITAMENTE presentes no
 * patch (mesma disciplina de briefing.ts: nunca apaga dado confirmado
 * com ausência/null de um campo que simplesmente não veio nesta chamada).
 */
export function mergeTechnicalBriefing(atual: TechnicalBriefing, patch: Partial<TechnicalBriefing>): TechnicalBriefing {
  // Sprint P0.9 — Troféu GoJovem: produto conhecido, com receita/material/
  // espessura fixos já cadastrados no ERP. Reconhecendo o alias no texto
  // que o LLM extraiu, canonicaliza productId e AUTO-PREENCHE os campos
  // técnicos que o modelo já define — a Valéria nunca precisa perguntar
  // material/espessura/tamanho para este produto, e o cliente nunca vê
  // esse preenchimento (é 100% server-side, nunca decisão do LLM).
  const ehTrofeuGoJovem = patch.productId != null && isTrofeuGoJovemAlias(patch.productId);
  const patchEfetivo: Partial<TechnicalBriefing> = ehTrofeuGoJovem
    ? {
        ...patch,
        productId: TROFEU_GOJOVEM_PRODUCT_ID,
        materialId: TROFEU_GOJOVEM_ENVELOPE.materialId,
        thicknessMm: TROFEU_GOJOVEM_ENVELOPE.thicknessMm,
        dimensions: {
          larguraMm: TROFEU_GOJOVEM_ENVELOPE.larguraMm,
          alturaMm: TROFEU_GOJOVEM_ENVELOPE.alturaMm,
          profundidadeMm: patch.dimensions?.profundidadeMm ?? atual.dimensions.profundidadeMm ?? null,
        },
      }
    : patch;

  const out: TechnicalBriefing = {
    ...atual,
    ...(patchEfetivo.productId !== undefined ? { productId: patchEfetivo.productId } : {}),
    ...(patchEfetivo.quantity !== undefined ? { quantity: patchEfetivo.quantity } : {}),
    ...(patchEfetivo.materialId !== undefined ? { materialId: patchEfetivo.materialId } : {}),
    ...(patchEfetivo.thicknessMm !== undefined ? { thicknessMm: patchEfetivo.thicknessMm } : {}),
    ...(patch.adesivo !== undefined ? { adesivo: patch.adesivo } : {}),
    ...(patch.adesivoBranco !== undefined ? { adesivoBranco: patch.adesivoBranco } : {}),
    // Sprint P0.6 — sinais de controle/Bloco C, mesma disciplina de merge
    // progressivo (só sobrescreve o que veio explicitamente no patch).
    ...(patch.solicitacoesNaoSuportadas !== undefined ? { solicitacoesNaoSuportadas: patch.solicitacoesNaoSuportadas } : {}),
    ...(patch.clientConfirmedQuote !== undefined ? { clientConfirmedQuote: patch.clientConfirmedQuote } : {}),
    ...(patch.wantsDeadlineCheck !== undefined ? { wantsDeadlineCheck: patch.wantsDeadlineCheck } : {}),
    ...(patch.dataNecessidadeCliente !== undefined ? { dataNecessidadeCliente: patch.dataNecessidadeCliente } : {}),
    // Fase D.2.1 (2026-09-19) — achado real: baseCatalogGroupId/baseProductId/
    // baseProductSku (ValerIA 2.0, rastreabilidade de personalização a
    // partir de produto de catálogo) foram adicionados ao tipo
    // TechnicalBriefing na Fase B/C, mas esta função nunca foi atualizada
    // para mesclá-los — catalog_tools.ts vinha chamando mergeTechnicalBriefing
    // com esses campos no patch e eles eram silenciosamente descartados.
    // Pego por trofeu_v1_v2_isolation.test.ts.
    ...(patch.baseCatalogGroupId !== undefined ? { baseCatalogGroupId: patch.baseCatalogGroupId } : {}),
    ...(patch.baseProductId !== undefined ? { baseProductId: patch.baseProductId } : {}),
    ...(patch.baseProductSku !== undefined ? { baseProductSku: patch.baseProductSku } : {}),
    // Fase E.1.2 (2026-09-20) — mesma disciplina: isTest só é sobrescrito
    // quando o patch traz o campo explicitamente (nunca apaga uma marca de
    // teste já gravada por causa de um patch posterior que não a menciona).
    ...(patch.isTest !== undefined ? { isTest: patch.isTest } : {}),
    // Rodada "qualificação comercial" (2026-10-21) — mesma disciplina de
    // merge progressivo: só sobrescreve o que veio explicitamente no
    // patch, nunca apaga um valor já confirmado com a ausência do campo
    // num patch posterior. `categoriaComercial` nunca é trocado depois de
    // setado uma vez (o produto não muda de categoria no meio da
    // conversa) — mas aceitar undefined aqui já garante isso por
    // construção (catalog_tools.ts só manda no primeiro seed).
    ...(patch.categoriaComercial !== undefined ? { categoriaComercial: patch.categoriaComercial } : {}),
    ...(patch.finalidadeUso !== undefined ? { finalidadeUso: patch.finalidadeUso } : {}),
    ...(patch.temTampa !== undefined ? { temTampa: patch.temTampa } : {}),
    ...(patch.tampaModelo !== undefined ? { tampaModelo: patch.tampaModelo } : {}),
    ...(patch.modeloReferencia !== undefined ? { modeloReferencia: patch.modeloReferencia } : {}),
    ...(patch.arquivoRecebido !== undefined ? { arquivoRecebido: patch.arquivoRecebido } : {}),
    ...(patch.arquivoEhProdutivo !== undefined ? { arquivoEhProdutivo: patch.arquivoEhProdutivo } : {}),
    ...(patch.conteudoDesejado !== undefined ? { conteudoDesejado: patch.conteudoDesejado } : {}),
    ...(patch.temArte !== undefined ? { temArte: patch.temArte } : {}),
    ...(patch.catalogoReferenciaOferecido !== undefined ? { catalogoReferenciaOferecido: patch.catalogoReferenciaOferecido } : {}),
    // FASE 3.6H.4 — ACHADO REAL (descoberto testando a regressão de
    // placas/troféus pedida pelo usuário): estes 4 campos da Fase 3.6D
    // (custom_briefing_patch.ts já os calcula corretamente em `patch`)
    // nunca eram mesclados aqui — ficavam perdidos silenciosamente em
    // TODA chamada, mesmo na primeira vez que o cliente informava o
    // dado (nunca era sequer um problema de "correção apagando valor
    // antigo" — o valor nunca chegava a ser salvo). Mesma disciplina de
    // merge progressivo do resto da função.
    ...(patch.trofeuTamanhoDesejado !== undefined ? { trofeuTamanhoDesejado: patch.trofeuTamanhoDesejado } : {}),
    ...(patch.trofeuPersonalizacaoTexto !== undefined ? { trofeuPersonalizacaoTexto: patch.trofeuPersonalizacaoTexto } : {}),
    ...(patch.placaAmbiente !== undefined ? { placaAmbiente: patch.placaAmbiente } : {}),
    ...(patch.placaNecessitaInstalacao !== undefined ? { placaNecessitaInstalacao: patch.placaNecessitaInstalacao } : {}),
    dimensions: {
      larguraMm: patchEfetivo.dimensions?.larguraMm !== undefined ? patchEfetivo.dimensions.larguraMm : atual.dimensions.larguraMm,
      alturaMm: patchEfetivo.dimensions?.alturaMm !== undefined ? patchEfetivo.dimensions.alturaMm : atual.dimensions.alturaMm,
      profundidadeMm: patchEfetivo.dimensions?.profundidadeMm !== undefined ? patchEfetivo.dimensions.profundidadeMm : atual.dimensions.profundidadeMm,
    },
  };
  const readiness = computeTechnicalReadiness(out);
  out.missingRequiredFields = readiness.missingRequiredFields;
  // Rodada "qualificação comercial" — troféu nunca tem os campos
  // geométricos (readiness.missingRequiredFields só fala de "quantity"
  // para ele, ver computeTechnicalReadiness), então o conjunto CANDIDATO
  // a "confirmado" também precisa ser por categoria — senão
  // largura/altura/material/espessura (nunca perguntados para troféu)
  // apareceriam como "confirmados" só por nunca estarem na lista de
  // faltantes.
  const camposCandidatos: readonly string[] =
    out.categoriaComercial === "trofeu"
      ? (["quantity"] as const)
      : (["productId", "larguraMm", "alturaMm", "profundidadeMm", "quantity", "materialId", "thicknessMm"] as const);
  out.confirmedFields = camposCandidatos.filter((f) => !readiness.missingRequiredFields.includes(f));
  return out;
}
