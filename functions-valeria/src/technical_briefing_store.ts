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
// Fase 3.7L — achado real: o Functions Emulator envolve/substitui
// `admin.firestore` (a função namespace) para redirecionar chamadas ao
// Firestore Emulator, mas essa substituição não preserva as propriedades
// estáticas originais (`admin.firestore.FieldValue` fica `undefined` em
// runtime do emulador, mesmo com `admin.firestore()` funcionando
// normalmente) — reproduzido de forma determinística via chamada HTTP
// real a `ciaSimularMensagemValeria` (nunca via `require()` direto nem
// via `.run()` do Jest, que nunca passam pelo wrapper do emulador).
// `FieldValue` importado do módulo modular (`firebase-admin/firestore`)
// é um binding separado, não afetado por essa substituição — nunca mais
// usar `admin.firestore.FieldValue`/`admin.firestore.Timestamp`/etc.
// neste arquivo.
import { FieldValue } from "firebase-admin/firestore";
import type { TechnicalBriefing } from "./technical_briefing";
import { emptyTechnicalBriefing, computeTechnicalReadiness, computeQualificationGaps } from "./technical_briefing";
import { isTrofeuGoJovemAlias, TROFEU_GOJOVEM_PRODUCT_ID, TROFEU_GOJOVEM_ENVELOPE } from "./trofeu_gojovem";
import { SESSION_INACTIVITY_MS } from "./meta_conversation_adapter";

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
    { lastEligibleSimulation: FieldValue.delete(), updatedAt: Date.now() },
    { merge: true }
  );
}

/**
 * FRENTE 4 (rodada "fechamento de confiabilidade", 2026-12-04) — achado
 * real do 3º teste: este arquivo nunca teve nenhuma noção de SESSÃO —
 * ao contrário de `catalog_draft.ts` (que já tem o mesmo gate, aplicado
 * em `meta_brain_tools.ts::executeAtualizarQualificacao`, linha do
 * `draftEstaveis`), um `TechnicalBriefing` de SEMANAS atrás era sempre
 * carregado e mesclado como se pertencesse ao atendimento ATUAL, mesmo
 * quando o histórico de mensagens (`trimToActiveSession`) e o
 * CatalogDraft já estavam corretamente isolados por sessão — o único
 * remédio existente era uma limpeza MANUAL de Firestore antes de cada
 * teste (nunca mais necessária depois desta correção).
 *
 * Mesma janela de 24h (`SESSION_INACTIVITY_MS`), mesmo critério
 * (`updatedAt` do próprio documento — o momento da ÚLTIMA escrita,
 * sempre avançado por `saveTechnicalBriefing`/`mergeTechnicalBriefing`
 * em QUALQUER patch, mesmo um patch parcial): se o documento não foi
 * tocado por mais tempo que isso, pertence a uma sessão encerrada —
 * devolve um briefing VAZIO (nunca um documento "quase vazio" com
 * alguns campos antigos sobrevivendo) para que a PRÓXIMA mesclagem desta
 * conversa comece do zero. O documento antigo em si NUNCA é apagado
 * (histórico/auditoria preservados, igual a `catalog_draft.ts`) — só
 * deixa de ser a base da conversa atual; a próxima escrita
 * (`saveTechnicalBriefing`/`applyTechnicalBriefingPatchOrdered`, mesmo
 * `conversationId`) sobrescreve o documento normalmente.
 *
 * ACHADO CRÍTICO (seção do pedido: "não confunda atualização recente do
 * documento com confirmação recente de TODOS os campos"): `updatedAt` é
 * um único timestamp para o documento INTEIRO — um patch que só toca UM
 * campo (ex.: `quantity`) avança `updatedAt` para "agora", mesmo que
 * outros campos (ex.: `modeloReferencia`, `dimensions`) tenham sido
 * confirmados numa sessão de semanas atrás e NUNCA tenham sido
 * revalidados nesta sessão nova. Esta função sozinha NÃO resolve esse
 * caso — ela só decide "o documento inteiro pertence à sessão atual ou
 * não". A proteção REAL contra esse caso específico é a mesma que já
 * existe para TODO patch, independente de sessão:
 * `confirmed_field_guard.ts` (chamado por `meta_brain_tools.ts` antes de
 * qualquer merge) exige EVIDÊNCIA na mensagem atual para sobrescrever um
 * campo já confirmado — nunca permite que um campo "sobreviva" sendo
 * tratado como confirmado sem reconfirmação textual quando a mensagem
 * atual o contradiz. As duas proteções são COMPLEMENTARES (sessão
 * expirada descarta tudo de uma vez; o guard de campo confirmado protege
 * dentro da MESMA sessão) — nunca uma substituta da outra.
 */
export async function loadTechnicalBriefing(conversationId: string): Promise<TechnicalBriefing> {
  const doc = await admin.firestore().collection(COL).doc(conversationId).get();
  if (!doc.exists) return emptyTechnicalBriefing();
  const data = doc.data() as (Partial<TechnicalBriefing> & { updatedAt?: number }) | undefined;
  if (typeof data?.updatedAt === "number" && Date.now() - data.updatedAt > SESSION_INACTIVITY_MS) {
    return emptyTechnicalBriefing();
  }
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
 * Fase 3.7C (2026-10-22) — seção 5 do pedido: "o merge progressivo atual
 * não deve ser considerado suficiente sem testes". Achado real: o merge
 * progressivo (`mergeTechnicalBriefing`) protege contra um patch que NÃO
 * menciona um campo (nunca apaga o que já existia) — mas NÃO protege
 * contra um patch que MENCIONA EXPLICITAMENTE um campo com uma
 * instrução ANTIGA (ex.: uma mensagem "acrílico 3mm" processada DEPOIS
 * de "pode ser 5mm" — rede lenta, retry, processamento concorrente). Se
 * o chamador fizesse `loadTechnicalBriefing` + `mergeTechnicalBriefing`
 * + `saveTechnicalBriefing` como 3 passos separados (como todo o resto
 * do código já fazia até aqui), duas chamadas concorrentes podem cada
 * uma ler o estado ANTES da escrita da outra e a mais lenta sobrescrever
 * o resultado da mais rápida — mesma classe de bug já corrigida em
 * `kv_store.ts::fsUpdateTransactional` (Fase 3.6N) para `erp_vr/orcamentos`.
 *
 * `allocateBriefingEventSeq`/`applyTechnicalBriefingPatchOrdered` juntas
 * resolvem os DOIS problemas:
 *  1. Concorrência — leitura+mescla+escrita na MESMA transação Firestore
 *     (nunca 3 passos separados), igual ao padrão já estabelecido.
 *  2. Ordem — `eventSeq` é um contador monotônico atribuído no momento
 *     em que o EVENTO É RECEBIDO (nunca o timestamp do dispositivo do
 *     cliente, que pode estar errado/atrasado/manipulado); um evento com
 *     `eventSeq` menor ou igual ao último já aplicado é REJEITADO
 *     (nunca mesclado) — mesmo que termine de processar DEPOIS de um
 *     evento mais novo, por definição nunca pode "voltar no tempo" um
 *     campo já confirmado por um evento mais recente.
 *
 * Nunca substitui `saveTechnicalBriefing`/`mergeTechnicalBriefing`
 * (continuam servindo o fluxo Chatvolt legado, fora do escopo desta
 * fase) — esta dupla de funções é usada SÓ pela nova integração local do
 * webhook Meta (`meta_webhook_local_integration.ts`), que é quem tem a
 * responsabilidade de alocar `eventSeq` no recebimento do evento.
 */
export async function allocateBriefingEventSeq(conversationId: string): Promise<number> {
  const ref = admin.firestore().collection(COL).doc(conversationId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atual = snap.exists && typeof snap.data()?.seqCounter === "number" ? (snap.data()!.seqCounter as number) : 0;
    const proximo = atual + 1;
    tx.set(ref, { seqCounter: proximo }, { merge: true });
    return proximo;
  });
}

export type ApplyBriefingPatchOutcome =
  | { applied: true; briefing: TechnicalBriefing }
  | { applied: false; reason: "stale_event"; lastAppliedSeq: number; eventSeq: number };

export async function applyTechnicalBriefingPatchOrdered(
  conversationId: string,
  patch: Partial<TechnicalBriefing>,
  eventSeq: number
): Promise<ApplyBriefingPatchOutcome> {
  const ref = admin.firestore().collection(COL).doc(conversationId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const raw = snap.exists ? (snap.data() as (Partial<TechnicalBriefing> & { lastAppliedSeq?: number }) | undefined) : undefined;
    const lastAppliedSeq = raw?.lastAppliedSeq ?? 0;
    // Evento atrasado: seu eventSeq já foi superado por um evento mais
    // recente aplicado antes dele (mesmo que este esteja só terminando
    // de processar agora) — rejeitado, nunca mesclado. Nunca compara
    // contra `Date.now()`/timestamp do payload — só contra a sequência
    // de RECEBIMENTO já atribuída (allocateBriefingEventSeq).
    if (eventSeq <= lastAppliedSeq) {
      return { applied: false, reason: "stale_event", lastAppliedSeq, eventSeq };
    }
    // FRENTE 4 — mesmo gate de sessão de `loadTechnicalBriefing` (ver
    // comentário completo lá), aplicado aqui também porque este caminho
    // lê o documento diretamente (`tx.get`), nunca por `loadTechnicalBriefing`
    // — sem isto, o caminho ordenado continuaria vulnerável à mesma
    // contaminação entre sessões mesmo depois da correção acima.
    const rawUpdatedAt = (raw as { updatedAt?: number } | undefined)?.updatedAt;
    const sessaoExpirada = typeof rawUpdatedAt === "number" && Date.now() - rawUpdatedAt > SESSION_INACTIVITY_MS;
    const atual: TechnicalBriefing = sessaoExpirada ? emptyTechnicalBriefing() : { ...emptyTechnicalBriefing(), ...(raw || {}) };
    const mesclado = mergeTechnicalBriefing(atual, patch);
    tx.set(ref, { ...mesclado, lastAppliedSeq: eventSeq, updatedAt: Date.now() }, { merge: true });
    return { applied: true, briefing: mesclado };
  });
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

/**
 * Fase 3.7B (2026-10-22) — PROJEÇÃO, nunca um segundo sistema de
 * briefing. `valeria_briefings/{atendimentoId}` já é o documento que a
 * aba Atendimentos do ERP lê (`index.html::atdBriefingListenerInit`,
 * Rodada 9/Bloco H, 2026-08-23) — essa UI já existe e já funciona para o
 * briefing CONVERSACIONAL genérico do Chatvolt (`briefing.ts`). Esta
 * função escreve (merge:true) os campos TÉCNICOS (dimensões, material,
 * espessura, tampa) que `TechnicalBriefing`/`valeria_technical_briefings/
 * {conversationId}` já mantêm como fonte de verdade — nunca duplica o
 * dado em outro lugar, só o TORNA VISÍVEL no mesmo painel.
 *
 * Chamada SEMPRE com o `atendimentoId` REAL, resolvido server-side por
 * `meta_identity_bridge.ts::atendimentoIdForMeta` (determinístico,
 * nunca um valor vindo do LLM, nunca telefone isolado — inclui
 * organizationId) — nunca por este módulo, que não tem acesso ao
 * `TrustedExecutionContext` (ver chamador em `meta_brain_tools.ts`).
 *
 * `merge:true` preserva qualquer campo que o briefing CONVERSACIONAL
 * genérico (`briefing.ts`) já tenha escrito no mesmo documento (nome,
 * classificação, resumo) — os dois sistemas coexistem no MESMO
 * documento sem se apagar, porque cada um só escreve os campos que lhe
 * pertencem.
 */
export interface TechnicalBriefingPainelExtra {
  /** Nome legível do material (resolvido pelo chamador, que tem acesso a erp_config — este módulo não lê config de preço). Cai para o matKey cru quando não resolvido. */
  materialNome?: string | null;
  /** Fase 3.6D/D.2.1 — baseCatalogGroupId/baseProductId presentes = personalização nasceu de uma tentativa de encaixe no catálogo Vitre (ver technical_briefing.ts). */
  origemFluxo: "vr_personalizado" | "vitre_catalogo";
}

export async function projectTechnicalBriefingToAtendimentoPainel(
  atendimentoId: string,
  b: TechnicalBriefing,
  extra: TechnicalBriefingPainelExtra
): Promise<void> {
  const readiness = computeTechnicalReadiness(b);
  const gaps = computeQualificationGaps(b);
  // "Precisa de revisão humana" — nunca um campo novo/paralelo: reusa
  // exatamente os sinais que já existem no schema técnico (troféu nunca
  // precifica automaticamente; !ready = faltam campos geométricos
  // obrigatórios; solicitações não suportadas/complexidade bloqueiam o
  // handoff automático — mesma disciplina de orchestrator.ts).
  const revisaoHumanaNecessaria =
    b.categoriaComercial === "trofeu" ||
    !readiness.ready ||
    !!(b.solicitacoesNaoSuportadas && b.solicitacoesNaoSuportadas.length) ||
    !!(b.unsupportedComplexityReasonCodes && b.unsupportedComplexityReasonCodes.length);

  const observacoesPartes: string[] = [];
  if (b.finalidadeUso) observacoesPartes.push(`Finalidade de uso: ${b.finalidadeUso}`);
  if (b.modeloReferencia && b.modeloReferencia !== "sem_modelo") observacoesPartes.push(`Referência do cliente: ${b.modeloReferencia}`);
  if (b.trofeuTamanhoDesejado) observacoesPartes.push(`Tamanho desejado: ${b.trofeuTamanhoDesejado}`);
  if (b.trofeuPersonalizacaoTexto) observacoesPartes.push(`Personalização: ${b.trofeuPersonalizacaoTexto}`);
  if (b.conteudoDesejado) observacoesPartes.push(`Conteúdo desejado: ${b.conteudoDesejado}`);

  await admin.firestore().collection("valeria_briefings").doc(atendimentoId).set(
    {
      produto: b.productId,
      quantidade: b.quantity,
      material: extra.materialNome ?? b.materialId,
      larguraMm: b.dimensions.larguraMm,
      alturaMm: b.dimensions.alturaMm,
      profundidadeMm: b.dimensions.profundidadeMm,
      espessuraMm: b.thicknessMm,
      temTampa: b.temTampa ?? null,
      tampaModelo: b.temTampa === true ? (b.tampaModelo ?? null) : null,
      categoriaComercial: b.categoriaComercial ?? null,
      origemFluxo: extra.origemFluxo,
      camposFaltando: gaps.missingQualificationFields,
      // Fase 3.7L — achado real: `ciaGerarCasoRegressao`
      // (functions/src/central_inteligencia.ts) lê `confirmedFields` DESTE
      // documento (`valeria_briefings`, o painel que a Central já exibe),
      // nunca de `valeria_technical_briefings` (coleção separada, codebase
      // `functions/` não a acessa) — sem este campo aqui, todo caso de
      // regressão gerado pela Central nascia com
      // `camposQuePrecisamPermanecerIntactos:[]` (nunca testável de
      // verdade), mascarado porque os testes anteriores semeavam esse
      // campo manualmente em vez de passar pela projeção real.
      confirmedFields: b.confirmedFields,
      prontoParaCalculo: readiness.ready,
      revisaoHumanaNecessaria,
      observacoes: observacoesPartes.length ? observacoesPartes.join(" · ") : null,
      origem: "valeria_meta_technical_briefing",
      atualizadoEm: Date.now(),
      // FASE 3.7C — indicador de sincronização (seção 6 do pedido): toda
      // projeção bem-sucedida limpa qualquer falha anterior registrada
      // (o painel está, de novo, em dia). Nunca um campo novo de preço —
      // só o status da PROJEÇÃO em si.
      syncStatus: "ok",
      syncErro: FieldValue.delete(),
    },
    { merge: true }
  );
}

/**
 * Fase 3.7C (2026-10-22) — seção 6 do pedido: a projeção é best-effort
 * por natureza (o briefing técnico em `valeria_technical_briefings` já
 * foi salvo com sucesso antes dela rodar — nunca derruba o turno da
 * Valéria), mas "best-effort" sem observabilidade/recuperação escondia
 * silenciosamente um painel desatualizado. Duas peças, nunca um retry
 * infinito (restrição explícita da fase):
 *
 *  1. `markTechnicalBriefingPainelSyncFailure` — registra a falha no
 *     PRÓPRIO documento do painel (nunca um log com conteúdo de
 *     mensagem do cliente — só `atendimentoId` e a MENSAGEM DE ERRO,
 *     que vem do SDK do Firestore/nosso próprio código, nunca de texto
 *     do cliente) — permite a UI mostrar "desatualizado" (ver
 *     index.html::atdBriefingHtml) em vez de fingir que está tudo em
 *     dia. Nunca lança — se até essa escrita (bem menor que a projeção
 *     completa) falhar, só loga com o atendimentoId, nunca tenta de novo
 *     em loop.
 *  2. `reconcileTechnicalBriefingProjection` — RELÊ o briefing técnico
 *     canônico (`loadTechnicalBriefing`, sempre a fonte de verdade mais
 *     recente, nunca uma cópia em memória) e reprojeta — idempotente por
 *     natureza (mesma função de projeção, resultado determinístico para
 *     o mesmo estado). Chamada UMA ÚNICA VEZ como fallback pelo
 *     chamador (`meta_brain_tools.ts`) quando a 1ª tentativa falha —
 *     nunca um laço, nunca agendada/cron.
 */
export async function markTechnicalBriefingPainelSyncFailure(atendimentoId: string, erro: string): Promise<void> {
  try {
    await admin.firestore().collection("valeria_briefings").doc(atendimentoId).set(
      { syncStatus: "falha", syncErro: erro, syncErroEm: Date.now() },
      { merge: true }
    );
  } catch (e) {
    console.error(`[technical_briefing_store] falha ao registrar status de sincronização do painel (atendimentoId=${atendimentoId}) — sem retry:`, (e as Error).message);
  }
}

export async function reconcileTechnicalBriefingProjection(
  atendimentoId: string,
  conversationId: string,
  extra: TechnicalBriefingPainelExtra
): Promise<{ ok: true } | { ok: false; erro: string }> {
  try {
    const briefingAtual = await loadTechnicalBriefing(conversationId);
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefingAtual, extra);
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}
