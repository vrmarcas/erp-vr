/**
 * qualification_engine.ts — ValerIA 2.0, Fase C.1 (endurecimento operacional, 2026-09-19).
 *
 * Camada de composição PURA entre product_resolution.ts (decide pronto x
 * personalizado) e catalog_draft.ts (estado de qualificação), usada pela
 * Tool HTTP `valeriaUpdateCatalogQualification`. Responsabilidades:
 *   - validateMatchedProduct  — NUNCA confia num productId vindo do LLM
 *   - computeNextAction       — traduz estado em (nextAction, questionContext)
 *     estruturados, SEM texto pronto (a Tool não escreve a frase da ValerIA)
 *   - buildQualificationOutput — payload final, incluindo o que o backend
 *     JÁ EXECUTOU nesta chamada (seção 14 — `persistence`)
 *
 * ENDURECIMENTO OPERACIONAL (2026-09-19): antes, `nextAction` dizia ao LLM
 * "agora chame a Tool X" (CREATE_CATALOG_DRAFT → LLM chamaria
 * criar_rascunho_vitre; ROUTED_TO_CUSTOM → LLM chamaria
 * atualizar_briefing_tecnico). Isso criava uma cadeia LLM→Tool A→Tool B
 * desnecessária para uma transição 100% determinística. Agora
 * `valeriaUpdateCatalogQualification` (catalog_tools.ts) EXECUTA essas
 * transições server-side dentro da MESMA chamada (vitre_draft_writer.ts
 * para o rascunho Vitre; technical_briefing_store.ts, já no mesmo
 * codebase, para o TechnicalBriefing; human_handoff.ts para o handoff) —
 * este módulo só decide O QUE fazer e relata O QUE JÁ FOI FEITO. `nextAction`
 * continua existindo, mas agora é só orientação de CONVERSA (ex.:
 * "pergunte a quantidade"), nunca mais "chame esta outra Tool".
 */
import type { CatalogGroup, ResolutionType } from "./product_resolution";
import type { CatalogDraft, QualificationStatus } from "./catalog_draft";
import { evaluateValeriaV2ProductEligibility, V2EligibilityProductInput } from "./valeria_v2_eligibility";
import type { CategoriaComercial } from "./technical_briefing";

export type NextAction =
  | "ASK_MODEL"
  | "ASK_SIZE"
  | "CONFIRM_CATALOG_OPTION"
  | "ASK_QUANTITY"
  | "CONTINUE_CUSTOM_TECHNICAL_BRIEFING" // conversa — backend já seedou o TechnicalBriefing nesta chamada, só falta perguntar o resto
  /**
   * Rodada "qualificação comercial" (2026-10-21) — antes, QUALQUER lacuna
   * no personalizado (caixa/troféu/placa) virava o mesmo
   * CONTINUE_CUSTOM_TECHNICAL_BRIEFING genérico, sem dizer qual pergunta
   * fazer — a ValerIA ficava livre para pular etapa, perguntar tudo de
   * uma vez, ou encaminhar cedo demais por falta de orientação. Estes
   * valores vêm de computeQualificationGaps (technical_briefing.ts),
   * traduzidos aqui — sempre UM campo por vez, nunca a lista inteira.
   */
  | "ASK_PURPOSE" // caixa — "pra que você vai usar essa caixa?"
  | "ASK_THICKNESS" // caixa/placa — espessura, com orientação se o cliente não souber
  | "ASK_MATERIAL" // caixa/placa — material
  | "ASK_LID" // caixa — tem tampa?
  | "ASK_LID_MODEL" // caixa — qual modelo/tipo de tampa
  | "ASK_REFERENCE_MODEL" // troféu — "você já tem modelo/foto/referência?"
  | "ASK_FOR_ART_FILE" // placa com arte — pedir o arquivo (PDF/vetor/imagem)
  | "CONFIRM_FILE_IS_PRODUCTION_READY" // troféu/placa — arquivo recebido é pronto p/produção ou só referência?
  | "OFFER_REFERENCE_CATALOG" // troféu/placa — sem modelo/arte — oferecer catálogo de referência
  | "ASK_WALL_SPACE" // placa — espaço disponível, antes de medida exata
  | "ASK_HAS_ART" // placa — já tem arte pronta?
  | "ASK_ART_OR_CONTENT" // placa sem arte — o que colocar na peça (texto/logo/conteúdo)
  | "ASK_TROFEU_SIZE" // troféu — tamanho/porte desejado (Fase 3.6D — não bloqueia preço, troféu nunca precifica automaticamente)
  /**
   * FASE 3.6K — ACHADO REAL (auditoria do Piloto 03, executado com
   * OpenAI real): o briefing personalizado (caixa/troféu/placa) ficava
   * tecnicamente completo (`computeQualificationGaps` sem próximo
   * campo) E o backend já tinha acionado o handoff/rascunho
   * (`prepareCustomQuote`, meta_custom_quote_orchestrator.ts), mas
   * `nextAction` continuava `CONTINUE_CUSTOM_TECHNICAL_BRIEFING`
   * (genérico, sem dizer "pronto, nada mais a perguntar") — o mesmo
   * vácuo de orientação que, no Piloto 03, levou o LLM a inventar uma
   * pergunta sobre decoração (gravação/impressão/vinil — nenhuma delas
   * pedida pelo backend) só para preencher o silêncio.
   *
   * FASE 3.6L — ACHADO REAL (auditoria do critério de encerramento,
   * seção 3 do pedido): o único valor `REQUEST_CUSTOM_QUOTE_REVIEW` da
   * Fase 3.6K misturava 3 estados comerciais DIFERENTES sob o mesmo
   * nome — "pré-orçamento com preço real já calculado" e "sem receita,
   * só revisão humana, nenhum preço" exigem frases diferentes da
   * Valéria (a primeira nunca pode ser confundida com "orçamento
   * fechado"; a segunda nunca pode insinuar que um valor existe). Split
   * em 3 valores — nenhum deles jamais comunica um preço ao cliente
   * (ver `meta_custom_quote_orchestrator.ts` — preço nunca sai desse
   * módulo como número, só como resultado estruturado):
   */
  // backend JÁ calculou um preço real (motor existente, nunca
  // reimplementado) e JÁ criou o rascunho de orçamento
  // (`erp_vr/orcamentos`, status "pre_orc_valeria") — aguardando um
  // funcionário revisar/aprovar. A Valéria NUNCA informa o valor, só que
  // a equipe vai confirmar os detalhes.
  | "CUSTOM_QUOTE_DRAFT_PENDING_REVIEW"
  // backend NÃO conseguiu calcular automaticamente (troféu — nunca
  // calcula; sem receita canônica; item fora do que o motor cobre;
  // config financeira indisponível) — acionou revisão humana SEM
  // nenhum preço/rascunho. A Valéria nunca sugere que um valor existe.
  | "CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED"
  // FASE 3.6L — estado F do pedido: depois que
  // CUSTOM_QUOTE_DRAFT_PENDING_REVIEW ou CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED
  // já tinham sido acionados (`draftAtualizado.promovido===true`), o
  // cliente alterou uma especificação que participa do
  // `technicalBriefingFingerprint` (dimensão/material/espessura/
  // quantidade/adesivo/solicitação não suportada) — nunca basta
  // reafirmar o estado antigo (proposta ficaria desatualizada,
  // silenciosamente). O backend aciona uma NOVA revisão humana (motivo
  // distinto, nunca deduplicado com a anterior) mas NUNCA recria o
  // orçamento automaticamente (evitaria duplicar `erp_vr/orcamentos` —
  // decisão deliberada: recálculo fica para o funcionário, não para a
  // Valéria). A Valéria avisa que, por causa da mudança, a equipe vai
  // conferir de novo — nunca reafirma os dados antigos como válidos.
  | "CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW"
  | "REQUEST_QUOTE_REVIEW" // backend JÁ criou o rascunho e JÁ acionou o handoff — LLM só avisa o cliente
  /**
   * Fase E.2.27 — dados comerciais completos (produto+tamanho+quantidade),
   * MAS nenhuma ação real de backend ainda ocorreu nesta chamada
   * (`catalogDraftCreatedThisCall` ausente/false — ex.: shadow/piloto
   * observacional, que nunca cria rascunho nem aciona handoff). Distinto
   * de REQUEST_QUOTE_REVIEW: o LLM NUNCA deve dizer que algo foi
   * "deixado pronto"/"enviado para revisão"/"a equipe vai confirmar" —
   * só reconhecer que os dados foram completados.
   */
  | "READY_FOR_QUOTE_REVIEW"
  | "ESCALATE_UNSUPPORTED"
  /**
   * Fase D.2.2 — backend JÁ acionou a revisão humana com motivo
   * PRODUCT_MAPPING_REQUIRED (modelo comercial reconhecido, sem SKU
   * operacional). Diferente de REQUEST_QUOTE_REVIEW: aqui NÃO existe
   * rascunho Vitre — o LLM só avisa o cliente que a equipe vai confirmar
   * os detalhes desse modelo específico.
   */
  | "REQUEST_PRODUCT_MAPPING_REVIEW"
  /**
   * Rodada "fechar o fluxo de material não cadastrado" (2026-12-04) —
   * ACHADO REAL (4º teste real do Piloto 4): o cliente JÁ nomeou um
   * material explícito (`attemptedMaterialText` preenchido) que não
   * resolveu para nenhum material real do catálogo autorizado — backend
   * JÁ acionou o handoff humano (`MATERIAL_NOT_FOUND`) e JÁ bloqueou a
   * IA (`modoAtendimento:"humano"`) nesta mesma chamada. Distinto de
   * `ASK_MATERIAL` (que ainda oferece nomes reais do catálogo para o
   * cliente escolher): aqui o backend decidiu NÃO oferecer nenhuma
   * alternativa — nunca um material sintético/de teste, nunca uma
   * substituição automática. A Valéria só reconhece o pedido e avisa
   * que a equipe vai confirmar disponibilidade/condições.
   */
  | "ESCALATE_MATERIAL_NOT_FOUND";

export interface QuestionContext {
  groupName?: string | null;
  productName?: string | null;
  suggestedSizeLabel?: string | null;
  /** FASE 3.6H.2 — só presente quando `nextAction === "ASK_MODEL"`. Ver `NextActionContext.availableModelNames`. */
  availableModelNames?: string[] | null;
  [key: string]: unknown;
}

export interface ValidateMatchedProductResult {
  valid: boolean;
  reasonCode:
    | "OK"
    | "NO_CANDIDATE"
    | "PRODUCT_NOT_FOUND"
    | "ID_MISMATCH"
    | "NOT_IN_GROUP"
    | "NOT_ELIGIBLE";
}

/**
 * H/12/15. Segurança de IDs — um productId "sugerido" (pelo LLM ou por uma
 * resolução anterior) só é aceito depois de bater as 3 checagens: existe
 * (o chamador já carregou do Firestore), pertence ao grupo/tamanho
 * correto, e está realmente elegível hoje. `group` pode ser null quando a
 * resolução não passou por um grupo de catálogo (ex.: SKU explícito
 * direto) — nesse caso só valida elegibilidade.
 */
export function validateMatchedProduct(
  candidateProductId: string | null,
  group: CatalogGroup | null,
  vitreProduct: V2EligibilityProductInput | null
): ValidateMatchedProductResult {
  if (!candidateProductId) return { valid: false, reasonCode: "NO_CANDIDATE" };
  if (!vitreProduct) return { valid: false, reasonCode: "PRODUCT_NOT_FOUND" };
  if (vitreProduct.id !== candidateProductId) return { valid: false, reasonCode: "ID_MISMATCH" };
  const homologadoNoGrupoV2 = !group || group.tamanhos.some((t) => t.vitreProductId === candidateProductId);
  if (group && !homologadoNoGrupoV2) return { valid: false, reasonCode: "NOT_IN_GROUP" };
  const eligibility = evaluateValeriaV2ProductEligibility(vitreProduct, {
    homologadoNoGrupoV2,
    catalogGroupId: group?.catalogGroupId ?? null,
  });
  if (!eligibility.eligible) return { valid: false, reasonCode: "NOT_ELIGIBLE" };
  return { valid: true, reasonCode: "OK" };
}

export interface NextActionContext {
  matchedProductName?: string | null;
  suggestedOptionLabel?: string | null;
  groupName?: string | null;
  /** true quando o backend JÁ criou o rascunho + acionou QUOTE_REVIEW nesta mesma chamada (catálogo). */
  catalogDraftCreatedThisCall?: boolean;
  /** true quando o backend JÁ determinou (via computeTechnicalReadiness) que o personalizado está completo e acionou o pipeline existente. */
  customPipelineReadyThisCall?: boolean;
  /**
   * Rodada "qualificação comercial" (2026-10-21) — saída de
   * computeQualificationGaps (technical_briefing.ts), já calculada pelo
   * chamador (catalog_tools.ts) depois de seedar/atualizar o
   * TechnicalBriefing nesta mesma chamada. Quando presente e a
   * qualificação está ROUTED_TO_CUSTOM (ou QUALIFYING_CATALOG_UNMAPPED),
   * substitui o CONTINUE_CUSTOM_TECHNICAL_BRIEFING genérico por uma
   * pergunta específica — nunca a lista inteira de uma vez.
   */
  technicalNextField?: string | null;
  technicalCategory?: CategoriaComercial | null;
  /**
   * FASE 3.6H.2 — achado real (Piloto 01, OpenAI real): `ASK_MODEL`
   * devolvia `questionContext: {}` SEMPRE, mesmo com o chamador já tendo
   * em memória os grupos reais da categoria — sem nenhum dado real para
   * apresentar, o LLM inventou 4 nomes de modelo plausíveis. Agora o
   * chamador (meta_brain_tools.ts) monta esta lista — nomes REAIS dos
   * grupos já confirmados: ativos, da categoria correta, com pelo menos
   * um tamanho operacionalmente mapeado (nunca um grupo "catálogo
   * conhecido, sem produto"). `null`/vazio = nenhuma opção confiável
   * ainda — o prompt instrui a Valéria a fazer uma pergunta aberta sem
   * citar nomes nesse caso, nunca a inventar um.
   */
  availableModelNames?: string[] | null;
  /**
   * ETAPA 9B (2026-10-27) — achado real (Etapa 9A, cenário "caixa
   * personalizada"): o cliente informou um material (ex.: "MDF de 6 mm")
   * que `resolveMaterialId` (technical_briefing.ts) não conseguiu
   * resolver a NENHUM material real do catálogo (ambíguo, ou
   * simplesmente inexistente nesta configuração — fail-closed por
   * desenho, nunca aproxima). Antes desta etapa, `ASK_MATERIAL` sempre
   * devolvia `questionContext: {}`, então o LLM não tinha nenhum sinal
   * de que o material citado NÃO foi aceito — mesma classe de problema já
   * corrigida para `ASK_MODEL` na Fase 3.6H.2 (ver `availableModelNames`
   * acima), agora aplicada a material: `attemptedMaterialText` expõe o
   * texto exato que falhou a resolver (nunca null quando a falha é desta
   * chamada), para o prompt instruir a Valéria a NUNCA tratá-lo como
   * aceito/confirmado.
   */
  attemptedMaterialText?: string | null;
  /**
   * ETAPA 9B — mesma ideia de `availableModelNames`: nomes REAIS de
   * material (até 10, sem filtro de categoria — o catálogo de materiais
   * não é segmentado por categoria comercial) para a Valéria oferecer
   * como opção concreta em vez de uma pergunta vaga. `null`/vazio = nenhum
   * material cadastrado nesta configuração — o prompt instrui pergunta
   * aberta, nunca inventar nomes.
   */
  availableMaterialNames?: string[] | null;
  /**
   * FASE 3.6L — substitui o antigo `customQuoteReadyForHandoff` booleano
   * (Fase 3.6K) por um estado explícito de 3 valores — ver os 3 novos
   * `NextAction` (`CUSTOM_QUOTE_*`) e seus comentários para a distinção
   * comercial exata. Calculado pelo chamador (meta_brain_tools.ts) a
   * partir de `QualificationPersistence.customQuoteDraftCreated` /
   * `customQuoteHandoffRequested` / `customQuoteSpecChangedAfterReview`.
   * Só relevante quando `technicalNextField` é null (nenhum campo
   * pendente) — nunca sobrepõe uma pergunta técnica ainda pendente.
   */
  customQuoteState?: "DRAFT_PENDING_REVIEW" | "HUMAN_REVIEW_REQUIRED" | "SPEC_CHANGED_AFTER_REVIEW" | null;
}

/**
 * Traduz UMA chave de campo (computeQualificationGaps) + categoria
 * comercial no `nextAction`/`questionContext` que o LLM recebe. Pura,
 * sem acesso a Firestore — só mapeamento. `larguraMm/alturaMm/
 * profundidadeMm` mudam de nome conforme a categoria (placa pergunta
 * "espaço disponível", nunca "medida", antes do cliente ter uma medida
 * exata em mente — ver scripts/VALERIA_PROMPT_V2_CORPO_PARA_COLAR...md).
 */
export function mapTechnicalFieldToNextAction(
  fieldKey: string,
  category: CategoriaComercial,
  materialContext?: { attemptedMaterialText?: string | null; availableMaterialNames?: string[] | null }
): { nextAction: NextAction; questionContext: QuestionContext } {
  switch (fieldKey) {
    case "larguraMm":
    case "alturaMm":
    case "profundidadeMm":
      return category === "placa"
        ? { nextAction: "ASK_WALL_SPACE", questionContext: {} }
        : { nextAction: "ASK_SIZE", questionContext: {} };
    case "finalidadeUso":
      return { nextAction: "ASK_PURPOSE", questionContext: {} };
    case "thicknessMm":
      return { nextAction: "ASK_THICKNESS", questionContext: {} };
    case "materialId":
      // ETAPA 9B — achado real: sem isto, `questionContext` era sempre
      // `{}`, mesmo quando o cliente JÁ tinha citado um material que o
      // backend não conseguiu resolver — o LLM não tinha como saber que
      // precisava tratar aquele texto como NÃO aceito (ver
      // NextActionContext.attemptedMaterialText acima).
      //
      // Rodada "fechar o fluxo de material não cadastrado" (2026-12-04)
      // — ACHADO REAL (4º teste real): quando o cliente JÁ nomeou um
      // material explícito que falhou a resolver, MAS existem materiais
      // REAIS/comerciais (nunca sintéticos/de teste — já filtrados em
      // `materiaisParaResolucao`) para oferecer, o comportamento
      // existente (ASK_MATERIAL + lista de materiais reais) continua
      // válido e já testado (Etapa 9B) — é uma pergunta legítima, nunca
      // uma substituição automática, e nunca mais pode expor um
      // material de teste (já resolvido na origem da lista, nunca
      // aqui). Diferente é o caso em que NENHUM material real existe
      // para oferecer (`availableMaterialNames` vazio/nulo depois do
      // filtro) — aí o backend não tem NADA honesto para sugerir, e
      // "perguntar de qualquer jeito" só convidaria a Valéria a inventar
      // uma alternativa. Só nesse caso o chamador (meta_brain_tools.ts)
      // aciona o handoff humano e bloqueia a IA — aqui só reflete essa
      // decisão, nunca oferecendo nenhum nome como alternativa.
      return materialContext?.attemptedMaterialText && !materialContext?.availableMaterialNames?.length
        ? {
            nextAction: "ESCALATE_MATERIAL_NOT_FOUND",
            questionContext: { attemptedMaterialText: materialContext.attemptedMaterialText },
          }
        : {
            nextAction: "ASK_MATERIAL",
            questionContext: {
              attemptedMaterialText: materialContext?.attemptedMaterialText ?? null,
              availableMaterialNames: materialContext?.availableMaterialNames ?? null,
            },
          };
    case "temTampa":
      return { nextAction: "ASK_LID", questionContext: {} };
    case "tampaModelo":
      return { nextAction: "ASK_LID_MODEL", questionContext: {} };
    case "modeloReferencia":
      return { nextAction: "ASK_REFERENCE_MODEL", questionContext: {} };
    case "catalogoReferenciaOferecido":
      return { nextAction: "OFFER_REFERENCE_CATALOG", questionContext: {} };
    case "temArte":
      return { nextAction: "ASK_HAS_ART", questionContext: {} };
    case "arquivoRecebido":
      return { nextAction: "ASK_FOR_ART_FILE", questionContext: {} };
    case "arquivoEhProdutivo":
      return { nextAction: "CONFIRM_FILE_IS_PRODUCTION_READY", questionContext: {} };
    case "conteudoDesejado":
      return { nextAction: "ASK_ART_OR_CONTENT", questionContext: {} };
    case "quantity":
      return { nextAction: "ASK_QUANTITY", questionContext: {} };
    case "trofeuTamanhoDesejado":
      return { nextAction: "ASK_TROFEU_SIZE", questionContext: {} };
    default:
      return { nextAction: "CONTINUE_CUSTOM_TECHNICAL_BRIEFING", questionContext: {} };
  }
}

/**
 * 13/14. Traduz (qualificationStatus + missingFields + o que já foi
 * executado nesta chamada) numa ação de CONVERSA — nunca mais "chame outra
 * Tool". O LLM recebe nextAction + questionContext e formula a frase
 * natural; a decisão de O QUE falta e O QUE fazer continua 100% do backend.
 */
export function computeNextAction(
  qualification: { qualificationStatus: QualificationStatus; missingFields: string[] },
  context: NextActionContext = {}
): { nextAction: NextAction; questionContext: QuestionContext } {
  switch (qualification.qualificationStatus) {
    case "UNSUPPORTED":
      return { nextAction: "ESCALATE_UNSUPPORTED", questionContext: {} };

    case "AWAITING_CLIENT_CONFIRMATION":
      return {
        nextAction: "CONFIRM_CATALOG_OPTION",
        questionContext: { suggestedSizeLabel: context.suggestedOptionLabel ?? null, groupName: context.groupName ?? null },
      };

    case "ROUTED_TO_CUSTOM": {
      // Backend já seedou o TechnicalBriefing nesta mesma chamada (seção 7 —
      // reuso direto de technical_briefing_store.ts, mesmo codebase). Se
      // customPipelineReadyThisCall, o pipeline existente já foi acionado e
      // o próximo estado real chega via buscar_contexto_da_conversa — aqui
      // ainda respondemos como conversa em andamento (nunca handoff).
      //
      // Rodada "qualificação comercial" — quando o chamador já calculou
      // qual é o PRÓXIMO campo específico (computeQualificationGaps),
      // substitui o CONTINUE_CUSTOM_TECHNICAL_BRIEFING genérico por uma
      // pergunta concreta, uma de cada vez, nunca a lista inteira.
      if (context.technicalNextField) {
        const mapped = mapTechnicalFieldToNextAction(context.technicalNextField, context.technicalCategory ?? "caixa", {
          attemptedMaterialText: context.attemptedMaterialText,
          availableMaterialNames: context.availableMaterialNames,
        });
        return { nextAction: mapped.nextAction, questionContext: { ...mapped.questionContext, groupName: context.groupName ?? null } };
      }
      // FASE 3.6K/3.6L — nenhum campo técnico pendente E o backend já
      // acionou alguma ação comercial real (rascunho, revisão humana, ou
      // revisão por mudança de especificação) — nunca mais
      // CONTINUE_CUSTOM_TECHNICAL_BRIEFING genérico aqui, que deixava o
      // LLM sem nada concreto pra dizer (e ele preenchia o vácuo
      // inventando uma pergunta sobre decoração). Os 3 valores nunca se
      // sobrepõem — cada um corresponde a exatamente 1 valor de
      // `customQuoteState` (ver NextActionContext).
      if (context.customQuoteState === "SPEC_CHANGED_AFTER_REVIEW") {
        return { nextAction: "CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW", questionContext: { groupName: context.groupName ?? null } };
      }
      if (context.customQuoteState === "DRAFT_PENDING_REVIEW") {
        return { nextAction: "CUSTOM_QUOTE_DRAFT_PENDING_REVIEW", questionContext: { groupName: context.groupName ?? null } };
      }
      if (context.customQuoteState === "HUMAN_REVIEW_REQUIRED") {
        return { nextAction: "CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED", questionContext: { groupName: context.groupName ?? null } };
      }
      return {
        nextAction: "CONTINUE_CUSTOM_TECHNICAL_BRIEFING",
        questionContext: { groupName: context.groupName ?? null },
      };
    }

    case "READY_CATALOG_DRAFT":
      // Fase E.2.27 — REQUEST_QUOTE_REVIEW só pode ser emitido como ação
      // CONSUMADA quando o chamador confirma, via
      // `catalogDraftCreatedThisCall`, que o rascunho+handoff JÁ foram
      // acionados NESTA MESMA chamada (é isso que catalog_tools.ts faz
      // antes de chegar aqui). Sem essa confirmação (ex.: shadow_pipeline.ts,
      // que nunca cria rascunho nem aciona handoff), os dados estão
      // completos mas nenhuma ação real ocorreu — READY_FOR_QUOTE_REVIEW
      // é neutro, nunca afirma execução que não aconteceu.
      if (context.catalogDraftCreatedThisCall) {
        return { nextAction: "REQUEST_QUOTE_REVIEW", questionContext: { productName: context.matchedProductName ?? null } };
      }
      return { nextAction: "READY_FOR_QUOTE_REVIEW", questionContext: { productName: context.matchedProductName ?? null } };

    case "READY_FOR_PRODUCT_MAPPING_REVIEW":
      // Fase D.2.2 — backend já acionou a revisão humana (PRODUCT_MAPPING_REQUIRED),
      // nunca criou vitre_orcamentos (não existe productId). LLM só avisa.
      return { nextAction: "REQUEST_PRODUCT_MAPPING_REVIEW", questionContext: { groupName: context.groupName ?? null } };

    case "QUALIFYING_CATALOG_UNMAPPED":
      // Mesmo sem produto operacional, a ValerIA continua coletando dados
      // comerciais úteis (seção 9) — hoje só quantidade é obrigatória.
      return { nextAction: "ASK_QUANTITY", questionContext: { groupName: context.groupName ?? null } };

    case "QUALIFYING_CATALOG":
    default:
      if (qualification.missingFields.includes("catalogGroupId")) {
        return { nextAction: "ASK_MODEL", questionContext: { availableModelNames: context.availableModelNames ?? null } };
      }
      if (qualification.missingFields.includes("tamanho") || qualification.missingFields.includes("matchedProductId")) {
        return { nextAction: "ASK_SIZE", questionContext: { groupName: context.groupName ?? null } };
      }
      if (qualification.missingFields.includes("quantity")) {
        return { nextAction: "ASK_QUANTITY", questionContext: { productName: context.matchedProductName ?? null } };
      }
      return { nextAction: "ASK_MODEL", questionContext: { availableModelNames: context.availableModelNames ?? null } };
  }
}

export interface QualificationPersistence {
  /** true quando esta chamada gravou/atualizou o estado de qualificação (quase sempre true). */
  qualificationUpdated: boolean;
  /** true quando esta chamada gravou algo no TechnicalBriefing existente (fluxo personalizado). */
  technicalBriefingUpdated: boolean;
  /** true quando esta chamada criou (ou confirmou já existente) o rascunho de catálogo Vitre. */
  catalogDraftCreated: boolean;
  /** true quando esta chamada disparou o handoff/QUOTE_REVIEW (draft operacional pronto). */
  quoteReviewCreated: boolean;
  /**
   * Fase D.2.2 — true quando esta chamada disparou o handoff com motivo
   * PRODUCT_MAPPING_REQUIRED (modelo comercial sem productId). Sempre
   * junto com catalogDraftCreated=false — nunca os dois juntos.
   */
  productMappingReviewRequested: boolean;
  /**
   * Fase E.2.42 — true quando esta chamada disparou o handoff determinístico
   * com motivo UNSUPPORTED_PRODUCT (categoria fora de qualquer catálogo
   * ativo). Antes desta fase, UNSUPPORTED dependia só do LLM dizer a frase
   * canônica — nenhuma escrita real acontecia. Nunca cria vitre_orcamentos
   * nem orçamento VR automático.
   */
  unsupportedHandoffRequested: boolean;
  /**
   * Fase 3.6D — true quando esta chamada preparou um RASCUNHO de orçamento
   * personalizado (caixa/placa, status "pre_orc_valeria") via
   * action_executor.ts (executeCalculateQuote/executeCreateQuote,
   * REUTILIZADOS, nunca reimplementados) e acionou revisão humana. Nunca
   * comunicado ao cliente como preço final (ver meta_custom_quote_orchestrator.ts).
   */
  customQuoteDraftCreated: boolean;
  /** Fase 3.6D — true quando esta chamada decidiu que o personalizado precisa de validação humana (troféu sempre; caixa/placa sem elegibilidade automática) e acionou o handoff — nunca cria orçamento nesse caso. */
  customQuoteHandoffRequested: boolean;
  /**
   * FASE 3.6L — estado F do pedido: true quando esta chamada detectou
   * que o briefing personalizado mudou (fingerprint divergente —
   * dimensão/material/espessura/quantidade/adesivo/solicitação não
   * suportada) DEPOIS que um rascunho/revisão já tinha sido acionado
   * numa chamada anterior (`draftAtualizado.promovido` já era true ao
   * entrar nesta chamada) — e acionou uma NOVA revisão humana por causa
   * disso (motivo distinto, nunca a mesma revisão de antes). Nunca true
   * junto com `customQuoteDraftCreated` nesta mesma chamada (não cria um
   * segundo rascunho/orçamento automaticamente — decisão deliberada,
   * ver comentário em `NextAction.CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW`).
   */
  customQuoteSpecChangedAfterReview: boolean;
  /**
   * Rodada "fechar o fluxo de material não cadastrado" (2026-12-04) —
   * true quando esta chamada detectou um material explicitamente
   * pedido pelo cliente que não resolveu para nenhum material real do
   * catálogo autorizado, e por isso acionou o handoff humano (motivo
   * MATERIAL_NOT_FOUND) e bloqueou a IA (`modoAtendimento:"humano"`).
   * Nunca cria rascunho/orçamento — preço/material seguem indefinidos
   * até revisão humana.
   */
  materialNotFoundHandoffRequested: boolean;
  /**
   * Rodada "corrigir confirmação ao cliente no handoff humano"
   * (2026-12-04) — true SÓ quando ESTA chamada (nunca uma anterior, nunca
   * a ramificação idempotente `materialNaoEncontradoJaTratado`) é quem de
   * fato acionou o handoff e transicionou `modoAtendimento` para
   * "humano" — usado por `meta_webhook.ts` para decidir se existe uma
   * confirmação específica deste turno a enviar ao cliente (nunca uma
   * liberação geral de envio em modo humano).
   */
  materialNotFoundHandoffNewlyTriggered: boolean;
}

export interface QualificationEngineOutput {
  resolutionType: ResolutionType | null;
  qualificationStatus: QualificationStatus;
  matchedProduct: { id: string | null; sku: string | null };
  baseProduct: { id: string | null; sku: string | null };
  baseCatalogGroupId: string | null;
  missingFields: string[];
  persistence: QualificationPersistence;
  nextAction: NextAction;
  questionContext: QuestionContext;
}

/** Monta o payload final de saída da Tool — inclui o que o backend JÁ EXECUTOU nesta chamada (seção 14/15). */
export function buildQualificationOutput(
  draft: CatalogDraft,
  qualification: { qualificationStatus: QualificationStatus; missingFields: string[] },
  next: { nextAction: NextAction; questionContext: QuestionContext },
  persistence: QualificationPersistence
): QualificationEngineOutput {
  return {
    resolutionType: draft.resolutionType,
    qualificationStatus: qualification.qualificationStatus,
    matchedProduct: { id: draft.matchedProductId, sku: draft.matchedProductSku },
    baseProduct: { id: draft.baseProductId, sku: draft.baseProductSku },
    baseCatalogGroupId: draft.baseCatalogGroupId,
    missingFields: qualification.missingFields,
    persistence,
    nextAction: next.nextAction,
    questionContext: next.questionContext,
  };
}
