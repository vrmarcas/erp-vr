/**
 * catalog_draft.ts — ValerIA 2.0, Fase B (2026-09-19, revisado na
 * continuação da mesma data).
 *
 * Estado temporário de qualificação de produto de catálogo (política
 * CATALOG-FIRST), collection `valeria_catalog_drafts` (1 doc por
 * atendimento/conversa). NÃO é um orçamento — é o "estado da conversa"
 * entre "cliente começou a descrever o que quer" e "sabemos se é produto
 * pronto ou personalizado, e temos o suficiente para virar rascunho".
 *
 * Desenho aprovado (seção 17 do plano): responsabilidades separadas em
 * funções puras testáveis —
 *   A. mergeSignalsIntoDraft   — funde sinais novos no estado existente
 *   B. resolveProductMatch     — decide pronto x personalizado (product_resolution.ts)
 *   C. computeQualificationState — decide o que falta e o status
 *   D. persistência            — loadDraft/saveDraft (Firestore, sem lógica)
 *   E. roteamento              — cabe ao chamador (a Tool HTTP), não aqui
 *
 * CORREÇÃO DE SEMÂNTICA (revisão 2026-09-19): ir para personalizado NÃO é
 * handoff humano. "ROUTED_TO_CUSTOM" é o estado terminal deste módulo
 * quando a resolução é CUSTOM_REQUESTED/CUSTOM_REQUIRED — a partir daí a
 * ValerIA CONTINUA conduzindo a conversa normalmente, só que a qualificação
 * detalhada (dimensões/material/espessura/quantidade) passa a ser
 * responsabilidade do TechnicalBriefing/orchestrator já existentes (que já
 * sabem perguntar só o que falta e herdar defaults) — catalog_draft.ts não
 * duplica esse acompanhamento. Handoff humano real só acontece depois, em
 * QUOTE_REVIEW (reuso de valeria_handoffs — ver plano, seção 18), nunca
 * neste módulo.
 *
 * Quando o estado fica pronto (READY_CATALOG_DRAFT ou ROUTED_TO_CUSTOM), os
 * dados MIGRAM para a estrutura já existente (vitre_orcamentos rascunho ou
 * TechnicalBriefing) — o draft não vira uma segunda base de orçamento
 * permanente, só é marcado `promovido:true` para auditoria.
 */
import * as admin from "firebase-admin";
import type { FieldSource, ResolutionResult } from "./product_resolution";

const COL = "valeria_catalog_drafts";

export type QualificationStatus =
  | "QUALIFYING_CATALOG" // ainda coletando sinais para saber sequer se é pronto ou personalizado
  | "AWAITING_CLIENT_CONFIRMATION" // CATALOG_OPTION_AVAILABLE, esperando "sim"/"não" do cliente
  | "READY_CATALOG_DRAFT" // produto pronto, campos completos → pode virar vitre_orcamentos rascunho
  | "ROUTED_TO_CUSTOM" // personalização — ValerIA CONTINUA conduzindo, responsabilidade de qualificação técnica passa ao TechnicalBriefing (NÃO é handoff humano)
  | "UNSUPPORTED" // categoria fora do catálogo ativo → aí sim, humano
  /**
   * Fase D.2.2 (2026-09-19) — modelo comercial reconhecido
   * (CATALOG_KNOWN_NO_OPERATIONAL_MATCH), mas ainda faltam campos
   * comerciais (normalmente só quantidade) antes de poder encaminhar.
   */
  | "QUALIFYING_CATALOG_UNMAPPED"
  /**
   * Terminal: qualificação comercial completa para um modelo SEM produto
   * operacional. NUNCA cria vitre_orcamentos — só aciona revisão humana
   * com motivo PRODUCT_MAPPING_REQUIRED (diferente de QUOTE_REVIEW).
   */
  | "READY_FOR_PRODUCT_MAPPING_REVIEW";

export interface CatalogDraftFields {
  quantity: number | null;
  /**
   * Etapa 7H (2026-10-26) — ACHADO REAL (auditoria crítica pedida pelo
   * usuário, Etapa 7G): `quantity` sozinho nunca prova que pertence ao
   * PEDIDO ATUAL — só que algum turno, em algum momento, informou um
   * número. Numa troca explícita de produto (Etapa 7E/7F), se a limpeza
   * do draft falhar (escrita Firestore, rara mas real), `quantity` podia
   * sobreviver pertencendo ao produto ANTERIOR, abandonado.
   *
   * Carimbo mínimo, nunca uma reestruturação do documento: toda vez que
   * `quantity` é aceito (`mergeSignalsIntoDraft`), grava aqui a
   * `category` vigente NAQUELE EXATO momento. `null` quando a categoria
   * ainda não era conhecida nesse momento — tratado como "sem categoria
   * anterior para divergir", nunca como inválido. Validado no PONTO DE
   * CONSUMO (`commercial_quote_orchestrator.ts::executeReadyCatalogDraftSideEffects`)
   * contra a `category` ATUAL do draft antes de qualquer efeito
   * comercial real — nunca confiado às cegas, mesmo que a limpeza na
   * origem tenha falhado.
   *
   * Achado real da Etapa 7I (2026-10-26), auditoria mais fina: só o
   * carimbo de CATEGORIA nunca cobre uma troca de PRODUTO ESPECÍFICO
   * dentro da MESMA categoria (ex.: "quero outra placa, de outro
   * modelo") — ver `quantityConfirmedForProductId` abaixo, que cobre
   * exatamente esse caso usando `matchedProductId`, já existente e já
   * usado pelo próprio ponto de consumo para carregar o produto.
   */
  quantityConfirmedForCategory: string | null;
  /**
   * Etapa 7I (2026-10-26) — ver nota em `quantityConfirmedForCategory`.
   * Carimbo gêmeo, mesma disciplina: grava `matchedProductId` vigente no
   * momento em que `quantity` é aceito — nunca um conceito novo de
   * "revisão de pedido", só o identificador de produto MAIS GRANULAR que
   * já existe no modelo (o mesmo que `executeReadyCatalogDraftSideEffects`
   * já usa para carregar o produto e o preço reais). `null` quando o
   * produto ainda não estava identificado nesse momento (fluxo normal de
   * refinar "uma caixa" → "este modelo específico" NUNCA é tratado como
   * divergência só por isso — ver `identityEverChanged` para como o
   * ponto de consumo decide se confia num carimbo ausente).
   */
  quantityConfirmedForProductId: string | null;
  customDimensions: { larguraCm: number; alturaCm: number; profundidadeCm?: number | null } | null;
  personalization: string[]; // ex.: ["adesivo_logo_tampa"]
  desiredDeadline: string | null; // ISO-8601, sempre "desejado", nunca "confirmado"
  deliveryData: { cidade?: string | null; observacoes?: string | null } | null;
}

export interface CatalogDraft {
  conversationId: string;
  atendimentoId: string | null;
  /**
   * Fase E.1.2 (2026-09-20) — derivado UMA VEZ, na criação do draft, de
   * `atendimentos/{conversationId}.isTeste` (mesma disciplina já usada em
   * action_executor.ts para orçamentos: nunca inferido de nome/padrão de
   * texto, nunca informado pelo LLM). `mergeSignalsIntoDraft` espalha
   * `...draft` a cada turno, então este valor sobrevive automaticamente a
   * toda a conversa sem precisar ser re-derivado.
   */
  isTest: boolean;
  category: string | null;
  catalogGroupId: string | null;

  resolutionType: ResolutionResult["resolutionType"] | null;
  matchedProductId: string | null; // ID REAL de vitre_produtos — só EXACT_CATALOG_MATCH/CATALOG_OPTION confirmado
  matchedProductSku: string | null; // SKU correspondente — contrato id≠sku, ver product_resolution.ts
  /**
   * Correção de semântica (2026-09-19): campos separados, nunca um
   * substituindo o outro — ver product_resolution.ts::ResolutionResult.
   */
  baseCatalogGroupId: string | null;
  baseProductId: string | null;
  baseProductSku: string | null;
  clientConfirmed: boolean;
  customizationRequired: boolean;
  customizationReason: string | null;

  fields: CatalogDraftFields;
  fieldSources: Record<string, FieldSource>;

  qualificationStatus: QualificationStatus;
  missingFields: string[];

  promovido: boolean;
  promovidoParaTipo?: "vitre_rascunho" | "technical_briefing" | "product_mapping_review" | "unsupported_handoff" | "custom_quote_draft" | "custom_trofeu_handoff" | "material_not_found_handoff" | null;
  promovidoParaId?: string | null;

  /**
   * Etapa 7I (2026-10-26) — achado real: um draft "legado" (criado antes
   * desta correção existir, ou qualquer documento cujos carimbos de
   * quantidade — `quantityConfirmedForCategory`/`quantityConfirmedForProductId`
   * — nunca chegaram a ser gravados) não pode ser bloqueado
   * incondicionalmente no ponto de consumo só por FALTA de carimbo —
   * isso quebraria atendimentos legítimos que nunca trocaram de produto.
   * Mas também não pode ser confiado incondicionalmente — um draft que
   * JÁ trocou de categoria/produto em algum momento, sem nunca ter
   * passado por um turno que regravasse o carimbo, é exatamente o caso
   * perigoso.
   *
   * `true` SÓ quando `mergeSignalsIntoDraft` detecta uma mudança REAL de
   * `category` OU `matchedProductId` (um valor não-nulo substituindo
   * outro valor não-nulo DIFERENTE — nunca o primeiro seed, que é
   * null→algo, sempre normal). Nunca revertido para `false`. Usado
   * SOMENTE para decidir se um carimbo AUSENTE pode ser confiado no
   * ponto de consumo — nunca para nenhuma outra decisão de negócio.
   */
  identityEverChanged: boolean;

  createdAt: number;
  updatedAt: number;
}

export function emptyCatalogDraft(conversationId: string, atendimentoId: string | null = null, isTest: boolean = false): CatalogDraft {
  const now = Date.now();
  return {
    conversationId,
    atendimentoId,
    isTest,
    category: null,
    catalogGroupId: null,
    resolutionType: null,
    matchedProductId: null,
    matchedProductSku: null,
    baseCatalogGroupId: null,
    baseProductId: null,
    baseProductSku: null,
    clientConfirmed: false,
    customizationRequired: false,
    customizationReason: null,
    fields: { quantity: null, quantityConfirmedForCategory: null, quantityConfirmedForProductId: null, customDimensions: null, personalization: [], desiredDeadline: null, deliveryData: null },
    fieldSources: {},
    qualificationStatus: "QUALIFYING_CATALOG",
    missingFields: [],
    promovido: false,
    promovidoParaTipo: null,
    promovidoParaId: null,
    identityEverChanged: false,
    createdAt: now,
    updatedAt: now,
  };
}

export interface FieldUpdate {
  category?: string | null;
  quantity?: number | null;
  customDimensions?: CatalogDraftFields["customDimensions"];
  personalization?: string[];
  desiredDeadline?: string | null;
  deliveryData?: CatalogDraftFields["deliveryData"];
}

/**
 * Fase E.2.42 — único ponto que transforma `personalization: string[]` em
 * texto para o campo `observacoes` já existente em vitre_orcamentos (lido
 * de volta pelo wizard Vitre em vitreOrcAbrirRascunho, ver index.html —
 * zero mudança de UI necessária). Nunca afeta preço/SKU — é só anotação
 * para revisão humana (Fase E.2.42, item 7 do pedido: personalização
 * cosmética preserva o SKU, mas não é automaticamente gratuita). `undefined`
 * quando não há nada a anotar, para nunca sobrescrever um `observacoes`
 * manual do humano com uma string vazia.
 */
export function formatPersonalizationForObservacoes(personalization: string[] | null | undefined): string | undefined {
  if (!personalization || personalization.length === 0) return undefined;
  const itens = personalization.map((p) => p.trim()).filter((p) => p.length > 0);
  if (itens.length === 0) return undefined;
  return "Personalização (ValerIA): " + itens.join("; ");
}

/**
 * A. Funde a decisão de resolução + campos novos extraídos neste turno no
 * draft existente. Pura — não decide nada sozinha, só aplica o que já foi
 * decidido por resolveProductMatch e o que o LLM extraiu como sinal deste
 * turno. `source` é aplicado a cada campo realmente alterado por esta
 * chamada (nunca retroativo aos campos já existentes).
 */
/** Nunca inferido — SEMPRE um sinal explícito extraído pelo LLM desta mensagem (ver `AtualizarQualificacaoInput.customerExplicitlyRequestsCatalogInstead`), nunca uma decisão deste módulo. */
export interface MergeSignalsOptions {
  /**
   * FASE 3.6H.4 — achado real (auditoria do Piloto 02): o cliente disse
   * de forma explícita que mudou de ideia e agora quer um produto do
   * catálogo (nunca inferido de "o cliente não mencionou personalização
   * desta vez" — isso é ausência de sinal, não mudança de intenção).
   * Único jeito de REBAIXAR um draft já `CUSTOM_REQUIRED`/`CUSTOM_REQUESTED`
   * de volta para o fluxo de catálogo quando o cliente não citou nenhum
   * grupo/modelo/SKU específico nesta mensagem (citar um grupo real já
   * basta por si só — ver `resolveProductMatch`, prioridade de match).
   */
  customerExplicitlyRequestsCatalogInstead?: boolean;
  /**
   * Etapa 8D (2026-10-26) — ACHADO REAL (bateria sintética da Etapa 8C,
   * cenário "informações fora de ordem"): "Preciso de 10 unidades..."
   * (turno 1) seguido de "Ah, é pra uma caixa de acrílico." (turno 2,
   * SEM repetir número) perdia a quantidade 10 — o mock
   * (`extractScriptedSignals`) falso-positiva "uma caixa" como
   * quantity=1 (numeral por extenso "uma" + palavra de unidade "caixa",
   * mesma ambiguidade artigo/numeral já documentada e confirmada
   * genuína/não resolvível por regex na Etapa 7K), e este merge
   * sobrescrevia incondicionalmente o valor já confirmado (10) com esse
   * sinal fraco. `undefined` (chamador não informou o texto da mensagem
   * atual — ex.: os testes puros deste módulo) NUNCA ativa a proteção,
   * preservando o comportamento anterior; só quando o chamador real
   * (`executeAtualizarQualificacao`) passa o texto é que uma quantidade
   * JÁ confirmada exige evidência forte (dígito, numeral por extenso
   * != "um"/"uma", ou a palavra "quantidade") nesta MESMA mensagem antes
   * de ser sobrescrita — exatamente a mesma disciplina que
   * `confirmed_field_guard.ts` já aplica ao TechnicalBriefing, nunca
   * duplicada aqui (reaproveita `mensagemTemEvidenciaPara`). Nunca afeta
   * uma troca EXPLÍCITA de produto: nesse caminho (`resetPatchTrocaDeProduto`
   * em `meta_brain_tools.ts`) o rascunho é resetado à parte, e o
   * TechnicalBriefing usa `input.quantity` bruto desta própria chamada,
   * nunca o valor deste rascunho — ver testes da Etapa 7F (reconfirmados
   * aqui, nenhuma regressão).
   */
  currentMessageText?: string | null;
}

/**
 * Etapa 8D — ver nota em `MergeSignalsOptions.currentMessageText`.
 * Deliberadamente mais estrita que `confirmed_field_guard.ts::RE_QUANTIDADE`
 * (que inclui "um"/"uma" — correto para aquele uso, onde até uma troca
 * explícita de produto precisa reconhecer "uma caixa" como quantidade
 * NOVA do produto novo, Etapa 7F). Aqui o problema é o oposto: decidir se
 * uma quantidade JÁ confirmada deve ser SOBRESCRITA por um sinal chegado
 * numa mensagem que não fala de quantidade de verdade — "um"/"uma" sozinho
 * ao lado de um nome de categoria é ambíguo demais pra isso (artigo
 * indefinido, não numeral — mesma conclusão da Etapa 7K), nunca usado
 * aqui como evidência de CORREÇÃO. Um valor AINDA NÃO confirmado continua
 * aceitando o primeiro sinal normalmente, ambíguo ou não.
 */
const RE_QUANTIDADE_EVIDENCIA_FORTE_PARA_SOBRESCRITA = /\b\d+\b|\b(dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez)\b|\bquantidade\b/i;

export function mergeSignalsIntoDraft(
  draft: CatalogDraft,
  resolution: ResolutionResult | null,
  fieldUpdate: FieldUpdate,
  source: FieldSource,
  opts: MergeSignalsOptions = {}
): CatalogDraft {
  const next: CatalogDraft = {
    ...draft,
    fields: { ...draft.fields },
    fieldSources: { ...draft.fieldSources },
    updatedAt: Date.now(),
  };

  if (resolution) {
    // FASE 3.6H.4 — ACHADO REAL corrigido: antes, QUALQUER turno sem um
    // sinal de grupo/SKU claro (resolution AMBIGUOUS) sobrescrevia
    // incondicionalmente um `resolutionType` já CUSTOM_REQUIRED/
    // CUSTOM_REQUESTED — uma mensagem que só atualiza uma especificação
    // (ex.: "pode ser 5mm em vez de 3mm", sem repetir "personalizado")
    // fazia o atendimento "esquecer" que já estava no fluxo personalizado,
    // perdendo a chance de aplicar a correção no TechnicalBriefing.
    //
    // Distinção exigida (nunca confundir os quatro casos):
    //  - AUSÊNCIA DE NOVO SINAL / ATUALIZAÇÃO DE ESPECIFICAÇÃO / CORREÇÃO
    //    DE INFORMAÇÃO ANTERIOR: a resolução desta chamada não aponta
    //    nenhum grupo/SKU/pedido de personalização (AMBIGUOUS,
    //    customizationRequired:false) — o draft PRESERVA o
    //    resolutionType/customizationRequired/customizationReason
    //    anteriores. Isso cobre tanto "cliente só mandou a quantidade"
    //    quanto "cliente corrigiu a espessura" — nenhum dos dois é uma
    //    mudança de intenção comercial.
    //  - MUDANÇA EXPLÍCITA DE INTENÇÃO (quer catálogo agora): só quando
    //    `opts.customerExplicitlyRequestsCatalogInstead===true` (sinal
    //    extraído pelo LLM da frase do cliente, nunca inferido) — aí sim
    //    o draft é reavaliado a partir da resolução fresca (volta para
    //    QUALIFYING_CATALOG se nenhum grupo foi citado, ou casa um grupo
    //    real se um nome de modelo veio junto).
    //  - Qualquer resolução que REALMENTE aponte algo (grupo casado,
    //    SKU, novo pedido de personalização com base) nunca passa por
    //    este desvio — já é, por definição, um sinal explícito mais forte
    //    que preservar o estado anterior, sempre aplicado normalmente.
    const estavaEmFluxoPersonalizado = draft.resolutionType === "CUSTOM_REQUIRED" || draft.resolutionType === "CUSTOM_REQUESTED";
    const resolucaoDesteTurnoSemSinalDeRetomada = resolution.resolutionType === "AMBIGUOUS" && !resolution.customizationRequired;
    const clientePediuCatalogoExplicitamente = opts.customerExplicitlyRequestsCatalogInstead === true;
    const preservaFluxoPersonalizado = estavaEmFluxoPersonalizado && resolucaoDesteTurnoSemSinalDeRetomada && !clientePediuCatalogoExplicitamente;

    if (preservaFluxoPersonalizado) {
      next.resolutionType = draft.resolutionType;
      next.customizationRequired = draft.customizationRequired;
      next.customizationReason = draft.customizationReason;
    } else {
      next.resolutionType = resolution.resolutionType;
      next.customizationRequired = resolution.customizationRequired;
      next.customizationReason = resolution.customizationReason ?? draft.customizationReason;
    }
    next.catalogGroupId = resolution.catalogGroupId ?? draft.catalogGroupId;
    // matchedProductId/matchedProductSku/baseCatalogGroupId/baseProductId/baseProductSku só são
    // sobrescritos quando a resolução deste turno realmente aponta algo — nunca apaga um valor
    // anterior por causa de um turno AMBIGUOUS subsequente.
    //
    // Etapa 7I — `identityEverChanged`: só marcado quando um `matchedProductId`
    // JÁ CONFIRMADO (não-nulo) é substituído por outro DIFERENTE — nunca no
    // primeiro match (null→algo, sempre normal).
    if (resolution.matchedProductId && draft.matchedProductId != null && draft.matchedProductId !== resolution.matchedProductId) {
      next.identityEverChanged = true;
    }
    if (resolution.matchedProductId) next.matchedProductId = resolution.matchedProductId;
    if (resolution.matchedProductSku) next.matchedProductSku = resolution.matchedProductSku;
    if (resolution.baseCatalogGroupId) next.baseCatalogGroupId = resolution.baseCatalogGroupId;
    if (resolution.baseProductId) next.baseProductId = resolution.baseProductId;
    if (resolution.baseProductSku) next.baseProductSku = resolution.baseProductSku;
    next.clientConfirmed = resolution.clientConfirmed || draft.clientConfirmed;
  }

  if (fieldUpdate.category !== undefined && fieldUpdate.category !== null) {
    // Etapa 7I — mesma disciplina do matchedProductId acima: só marca
    // `identityEverChanged` numa troca REAL (não-nulo → diferente
    // não-nulo), nunca no primeiro seed.
    if (draft.category != null && draft.category !== fieldUpdate.category) {
      next.identityEverChanged = true;
    }
    next.category = fieldUpdate.category;
    next.fieldSources.category = source;
  }
  if (fieldUpdate.quantity !== undefined && fieldUpdate.quantity !== null) {
    // Etapa 8D — ver nota em MergeSignalsOptions.currentMessageText: uma
    // quantidade JÁ confirmada só é sobrescrita por um valor DIFERENTE
    // quando o chamador opinou sobre o texto (`currentMessageText !==
    // undefined`) E esse texto tem evidência forte de quantidade — nunca
    // quando o sinal desta chamada é só o falso-positivo "um"/"uma" ao
    // lado de um nome de categoria. `undefined` preserva o comportamento
    // anterior (testes puros deste módulo, que não opinam sobre texto).
    const quantidadeJaConfirmada = draft.fields.quantity != null;
    const quantidadeMudou = quantidadeJaConfirmada && fieldUpdate.quantity !== draft.fields.quantity;
    const protecaoDesativada = opts.currentMessageText === undefined;
    const temEvidenciaForte = protecaoDesativada || RE_QUANTIDADE_EVIDENCIA_FORTE_PARA_SOBRESCRITA.test(opts.currentMessageText ?? "");
    if (quantidadeMudou && !temEvidenciaForte) {
      // Mantém o valor já confirmado — nunca perde o dado original do
      // cliente por causa de um sinal fraco/ambíguo chegado depois.
    } else {
      next.fields.quantity = fieldUpdate.quantity;
      next.fieldSources.quantity = source;
      // Etapa 7H/7I — ver CatalogDraftFields.quantityConfirmedForCategory/
      // quantityConfirmedForProductId. Sempre os valores JÁ ATUALIZADOS
      // nesta mesma chamada (os blocos acima, que processam
      // `resolution`/`fieldUpdate.category`, rodam ANTES deste — nunca o
      // valor antigo, mesmo quando tudo muda na mesma mensagem).
      next.fields.quantityConfirmedForCategory = next.category;
      next.fields.quantityConfirmedForProductId = next.matchedProductId;
    }
  }
  if (fieldUpdate.customDimensions !== undefined && fieldUpdate.customDimensions !== null) {
    next.fields.customDimensions = fieldUpdate.customDimensions;
    next.fieldSources.customDimensions = source;
  }
  if (fieldUpdate.personalization !== undefined && fieldUpdate.personalization.length > 0) {
    next.fields.personalization = fieldUpdate.personalization;
    next.fieldSources.personalization = source;
  }
  if (fieldUpdate.desiredDeadline !== undefined && fieldUpdate.desiredDeadline !== null) {
    next.fields.desiredDeadline = fieldUpdate.desiredDeadline;
    next.fieldSources.desiredDeadline = source;
  }
  if (fieldUpdate.deliveryData !== undefined && fieldUpdate.deliveryData !== null) {
    next.fields.deliveryData = fieldUpdate.deliveryData;
    next.fieldSources.deliveryData = source;
  }

  return next;
}

/**
 * C. Decide o que falta e o status de qualificação — só olha para o estado
 * já mesclado (draft), nunca para Firestore/tempo real. Espelha a seção 13
 * do plano aprovado: produto pronto não pede material/espessura/dimensão
 * (isso já veio do SKU); personalizado passa a responsabilidade técnica ao
 * TechnicalBriefing existente (não duplica coleta de geometria aqui) —
 * MAS isso não é handoff humano, é só onde a qualificação técnica
 * continua (ver cabeçalho do arquivo).
 */
export function computeQualificationState(draft: CatalogDraft): { qualificationStatus: QualificationStatus; missingFields: string[] } {
  switch (draft.resolutionType) {
    case "UNSUPPORTED":
      return { qualificationStatus: "UNSUPPORTED", missingFields: [] };

    case "CUSTOM_REQUIRED":
    case "CUSTOM_REQUESTED":
      // A ValerIA continua a conversa — só que a partir daqui quem sabe o
      // que falta é o TechnicalBriefing/orchestrator (não duplicamos essa
      // lógica aqui). Ver ROUTED_TO_CUSTOM no cabeçalho: NÃO é handoff humano.
      return { qualificationStatus: "ROUTED_TO_CUSTOM", missingFields: [] };

    case "CATALOG_OPTION_AVAILABLE":
      if (!draft.clientConfirmed) {
        return { qualificationStatus: "AWAITING_CLIENT_CONFIRMATION", missingFields: ["clientConfirmation"] };
      }
      return computeReadyForCatalogMatch(draft);

    case "EXACT_CATALOG_MATCH":
      return computeReadyForCatalogMatch(draft);

    case "CATALOG_KNOWN_NO_OPERATIONAL_MATCH":
      // Modelo comercial reconhecido, sem productId — só quantidade é
      // exigida (nunca matchedProductId, que não existe aqui de propósito).
      // NUNCA vira READY_CATALOG_DRAFT (nunca cria vitre_orcamentos).
      if (draft.fields.quantity == null || draft.fields.quantity <= 0) {
        return { qualificationStatus: "QUALIFYING_CATALOG_UNMAPPED", missingFields: ["quantity"] };
      }
      return { qualificationStatus: "READY_FOR_PRODUCT_MAPPING_REVIEW", missingFields: [] };

    case "AMBIGUOUS":
    case null:
    default:
      // sem produto identificado ainda: nunca "pronto", nunca roteado.
      return { qualificationStatus: "QUALIFYING_CATALOG", missingFields: draft.catalogGroupId ? ["tamanho"] : ["catalogGroupId"] };
  }
}

function computeReadyForCatalogMatch(draft: CatalogDraft): { qualificationStatus: QualificationStatus; missingFields: string[] } {
  const missing: string[] = [];
  if (!draft.matchedProductId) missing.push("matchedProductId");
  if (draft.fields.quantity == null || draft.fields.quantity <= 0) missing.push("quantity");
  if (missing.length > 0) return { qualificationStatus: "QUALIFYING_CATALOG", missingFields: missing };
  return { qualificationStatus: "READY_CATALOG_DRAFT", missingFields: [] };
}

// ── D. Persistência (sem lógica de decisão — só I/O) ───────────────────────

export async function loadCatalogDraft(conversationId: string): Promise<CatalogDraft | null> {
  const snap = await admin.firestore().collection(COL).doc(conversationId).get();
  if (!snap.exists) return null;
  return snap.data() as CatalogDraft;
}

export async function saveCatalogDraft(draft: CatalogDraft): Promise<void> {
  await admin
    .firestore()
    .collection(COL)
    .doc(draft.conversationId)
    .set({ ...draft, updatedAt: Date.now() }, { merge: false });
}

export async function markCatalogDraftPromoted(
  conversationId: string,
  tipo: "vitre_rascunho" | "technical_briefing" | "product_mapping_review" | "unsupported_handoff" | "custom_quote_draft" | "custom_trofeu_handoff" | "material_not_found_handoff",
  id: string
): Promise<void> {
  await admin
    .firestore()
    .collection(COL)
    .doc(conversationId)
    .set({ promovido: true, promovidoParaTipo: tipo, promovidoParaId: id, updatedAt: Date.now() }, { merge: true });
}
