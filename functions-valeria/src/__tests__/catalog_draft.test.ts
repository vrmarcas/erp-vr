/**
 * catalog_draft.test.ts — ValerIA 2.0, Fase B (2026-09-19, revisado).
 * Cobre só as funções puras (mergeSignalsIntoDraft/computeQualificationState).
 * loadCatalogDraft/saveCatalogDraft/markCatalogDraftPromoted exigem
 * Firestore real (mesma disciplina do resto do módulo).
 */
import { emptyCatalogDraft, mergeSignalsIntoDraft, computeQualificationState, CatalogDraft, formatPersonalizationForObservacoes } from "../catalog_draft";
import { ResolutionResult } from "../product_resolution";

function resolution(overrides: Partial<ResolutionResult>): ResolutionResult {
  return {
    resolutionType: "AMBIGUOUS",
    matchedProductId: null,
    matchedProductSku: null,
    catalogGroupId: null,
    baseCatalogGroupId: null,
    baseProductId: null,
    baseProductSku: null,
    clientConfirmed: false,
    matchConfidence: 0,
    customizationRequired: false,
    customizationReason: null,
    suggestedOption: null,
    reasonCode: "TEST",
    ...overrides,
  };
}

describe("mergeSignalsIntoDraft", () => {
  test("aplica resolution e novos campos, registrando a origem (source)", () => {
    const draft = emptyCatalogDraft("conv1");
    const next = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M", catalogGroupId: "caixa_tampa_correr" }),
      { quantity: 20 },
      "CUSTOMER"
    );
    expect(next.resolutionType).toBe("EXACT_CATALOG_MATCH");
    expect(next.matchedProductId).toBe("C4TC3M");
    expect(next.fields.quantity).toBe(20);
    expect(next.fieldSources.quantity).toBe("CUSTOMER");
  });

  test("não apaga matchedProductId anterior quando o turno seguinte é AMBIGUOUS", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }),
      {},
      "CUSTOMER"
    );
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "AMBIGUOUS" }), {}, "CUSTOMER");
    expect(next.matchedProductId).toBe("C4TC3M");
  });

  test("source não é aplicado a campos que não mudaram neste turno", () => {
    const draft = emptyCatalogDraft("conv1");
    const next = mergeSignalsIntoDraft(draft, null, { quantity: 5 }, "CUSTOMER");
    expect(next.fieldSources.desiredDeadline).toBeUndefined();
  });

  test("defaults herdados do produto/grupo (source=CATALOG_GROUP) são sobrescritos por CUSTOMER depois", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(draft, null, { personalization: ["material_default_cristal"] }, "CATALOG_GROUP");
    expect(draft.fieldSources.personalization).toBe("CATALOG_GROUP");
    draft = mergeSignalsIntoDraft(draft, null, { personalization: ["espelhado"] }, "CUSTOMER");
    expect(draft.fields.personalization).toEqual(["espelhado"]);
    expect(draft.fieldSources.personalization).toBe("CUSTOMER");
  });

  test("A. baseCatalogGroupId nunca é salvo como baseProductId, mesmo fundindo repetidamente", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "CUSTOM_REQUIRED", baseCatalogGroupId: "caixa_tampa_correr", baseProductId: null }),
      {},
      "CUSTOMER"
    );
    expect(draft.baseCatalogGroupId).toBe("caixa_tampa_correr");
    expect(draft.baseProductId).toBeNull();
  });

  test("C. custom a partir de SKU concreto preserva baseCatalogGroupId E baseProductId simultaneamente", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "CUSTOM_REQUESTED", baseCatalogGroupId: "caixa_tampa_correr", baseProductId: "C4TC3M" }),
      {},
      "CUSTOMER"
    );
    expect(draft.baseCatalogGroupId).toBe("caixa_tampa_correr");
    expect(draft.baseProductId).toBe("C4TC3M");
  });
});

// FASE 3.6H.4 — achado real da auditoria do Piloto 02: uma mensagem sem
// `customerExplicitlyRequestsCustom:true` fazia um draft já
// CUSTOM_REQUIRED/CUSTOM_REQUESTED cair de volta para AMBIGUOUS/
// QUALIFYING_CATALOG. Corrigido em `mergeSignalsIntoDraft` — estes
// testes cobrem a distinção exigida pelo usuário entre os 4 casos:
// ausência de sinal, atualização de especificação, correção de
// informação anterior, e mudança explícita de intenção comercial.
describe("mergeSignalsIntoDraft — preservação do fluxo personalizado (Fase 3.6H.4)", () => {
  function draftJaPersonalizado(resolutionType: "CUSTOM_REQUIRED" | "CUSTOM_REQUESTED" = "CUSTOM_REQUIRED"): CatalogDraft {
    return mergeSignalsIntoDraft(
      emptyCatalogDraft("conv1"),
      resolution({ resolutionType, customizationRequired: true, customizationReason: "Cliente pediu personalizado." }),
      { quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } },
      "CUSTOMER"
    );
  }

  test("1. AUSÊNCIA DE NOVO SINAL — turno sem nenhum sinal de grupo/SKU/personalização preserva resolutionType/customizationRequired/customizationReason anteriores", () => {
    const draft = draftJaPersonalizado();
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "AMBIGUOUS", customizationRequired: false }), {}, "CUSTOMER");
    expect(next.resolutionType).toBe("CUSTOM_REQUIRED");
    expect(next.customizationRequired).toBe(true);
    expect(next.customizationReason).toBe("Cliente pediu personalizado.");
  });

  test("2. ATUALIZAÇÃO DE ESPECIFICAÇÃO (ex.: só a quantidade mudou) — mesma preservação, campo novo aplicado normalmente", () => {
    const draft = draftJaPersonalizado();
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "AMBIGUOUS", customizationRequired: false }), { quantity: 5 }, "CUSTOMER");
    expect(next.resolutionType).toBe("CUSTOM_REQUIRED");
    expect(next.fields.quantity).toBe(5);
    expect(next.fields.customDimensions).toEqual({ larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }); // preservado, nunca apagado
  });

  test("3. CORREÇÃO DE INFORMAÇÃO ANTERIOR (achado real — '5mm em vez de 3mm') — mesma preservação; a espessura em si é corrigida em TechnicalBriefing, nunca aqui (ver custom_briefing_patch.test.ts)", () => {
    const draft = draftJaPersonalizado();
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "AMBIGUOUS", customizationRequired: false }), {}, "CUSTOMER");
    expect(next.resolutionType).toBe("CUSTOM_REQUIRED");
    expect(next.customizationRequired).toBe(true);
  });

  test("CUSTOM_REQUESTED (com base de catálogo) também é preservado, nunca só CUSTOM_REQUIRED", () => {
    const draft = draftJaPersonalizado("CUSTOM_REQUESTED");
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "AMBIGUOUS", customizationRequired: false }), {}, "CUSTOMER");
    expect(next.resolutionType).toBe("CUSTOM_REQUESTED");
  });

  test("4a. MUDANÇA EXPLÍCITA DE INTENÇÃO (customerExplicitlyRequestsCatalogInstead:true) — NUNCA bloqueada; reavalia a partir da resolução fresca", () => {
    const draft = draftJaPersonalizado();
    const next = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "AMBIGUOUS", customizationRequired: false }),
      {},
      "CUSTOMER",
      { customerExplicitlyRequestsCatalogInstead: true }
    );
    expect(next.resolutionType).toBe("AMBIGUOUS"); // volta a ser reavaliado — nunca preso em CUSTOM_REQUIRED
    expect(next.customizationRequired).toBe(false);
  });

  test("4b. MUDANÇA EXPLÍCITA DE INTENÇÃO citando um grupo real do catálogo — já funciona pela prioridade normal de match, sem precisar do novo campo (resolução desta vez aponta algo, não é mero AMBIGUOUS)", () => {
    const draft = draftJaPersonalizado();
    const next = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "CATALOG_OPTION_AVAILABLE", catalogGroupId: "caixa_tampa_correr", customizationRequired: false }),
      {},
      "CUSTOMER"
    );
    expect(next.resolutionType).toBe("CATALOG_OPTION_AVAILABLE");
  });

  test("resolução fresca que aponta um NOVO pedido de personalização (ex.: trocou de grupo personalizado) nunca é bloqueada pela preservação — aplica normalmente", () => {
    const draft = draftJaPersonalizado();
    const next = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "CUSTOM_REQUESTED", customizationRequired: true, customizationReason: "Novo grupo de referência.", baseCatalogGroupId: "caixa_gaveta" }),
      {},
      "CUSTOMER"
    );
    expect(next.resolutionType).toBe("CUSTOM_REQUESTED");
    expect(next.customizationReason).toBe("Novo grupo de referência.");
    expect(next.baseCatalogGroupId).toBe("caixa_gaveta");
  });

  test("draft que NUNCA esteve em fluxo personalizado — uma resolução AMBIGUOUS aplica normalmente (preservação só vale para quem já estava em CUSTOM_REQUIRED/CUSTOM_REQUESTED)", () => {
    const draft = emptyCatalogDraft("conv1"); // resolutionType inicial: null
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "AMBIGUOUS", customizationRequired: false }), {}, "CUSTOMER");
    expect(next.resolutionType).toBe("AMBIGUOUS");
  });
});

// Etapa 7I (2026-10-26) — achado real: a Etapa 7H só carimbava
// `quantityConfirmedForCategory`, cobrindo troca de CATEGORIA. Uma troca
// de PRODUTO ESPECÍFICO dentro da MESMA categoria (ex.: "quero outra
// placa, de outro modelo") nunca divergia nesse carimbo sozinho. Estes
// testes provam, na ORIGEM (mergeSignalsIntoDraft), que:
// (a) `quantityConfirmedForProductId` é gravado junto com
//     `quantityConfirmedForCategory` sempre que `quantity` é aceito;
// (b) `identityEverChanged` só vira `true` numa transição REAL
//     (não-nulo → outro não-nulo diferente), nunca no primeiro seed
//     (nulo → algo) — é esse booleano que decide, no ponto de consumo
//     (commercial_quote_orchestrator.ts), se um carimbo AUSENTE pode ser
//     confiado (legado legítimo) ou não (legado perigoso).
// A simulação "mesma categoria, produto diferente" (teste 6 do pedido)
// não é exercitável pelo mock cenarizado (sem matching real de produto
// Vitre) — por isso é provada aqui, na função pura que de fato grava os
// carimbos, e já coberta do lado do CONSUMO (carimbo divergente) em
// commercial_quote_orchestrator.test.ts.
describe("mergeSignalsIntoDraft — carimbo de quantidade e identityEverChanged (Etapa 7I)", () => {
  test("primeiro seed (null → produto/categoria) NUNCA marca identityEverChanged", () => {
    const draft = emptyCatalogDraft("conv1");
    expect(draft.identityEverChanged).toBe(false);
    const next = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }),
      {},
      "CUSTOMER"
    );
    expect(next.matchedProductId).toBe("C4TC3M");
    expect(next.identityEverChanged).toBe(false);
  });

  test("quantity aceita grava AMBOS os carimbos (categoria e produto) com os valores vigentes no momento", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }),
      {},
      "CUSTOMER"
    );
    draft = { ...draft, category: "caixa" };
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }), { quantity: 20 }, "CUSTOMER");
    expect(next.fields.quantity).toBe(20);
    expect(next.fields.quantityConfirmedForCategory).toBe("caixa");
    expect(next.fields.quantityConfirmedForProductId).toBe("C4TC3M");
  });

  test("troca de matchedProductId para outro valor não-nulo DIFERENTE marca identityEverChanged=true", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }),
      { quantity: 20 },
      "CUSTOMER"
    );
    expect(draft.identityEverChanged).toBe(false);
    const next = mergeSignalsIntoDraft(
      draft,
      resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4OUTRO" }),
      {},
      "CUSTOMER"
    );
    expect(next.matchedProductId).toBe("C4OUTRO");
    expect(next.identityEverChanged).toBe(true);
    // carimbo antigo (do produto anterior) continua presente até o próximo turno de quantity —
    // é exatamente esse descompasso que o ponto de consumo precisa detectar (carimbo != atual).
    expect(next.fields.quantityConfirmedForProductId).toBe("C4TC3M");
  });

  test("troca de category para outro valor não-nulo DIFERENTE também marca identityEverChanged=true", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(draft, null, {}, "CUSTOMER");
    draft = { ...draft, category: "caixa" };
    draft = mergeSignalsIntoDraft(draft, null, { quantity: 5 }, "CUSTOMER");
    expect(draft.identityEverChanged).toBe(false);
    const next = mergeSignalsIntoDraft(draft, null, { category: "placa" } as any, "CUSTOMER");
    expect(next.category).toBe("placa");
    expect(next.identityEverChanged).toBe(true);
  });

  test("reconfirmar quantity DEPOIS da troca atualiza o carimbo de produto para o valor vigente (idempotente, nunca duplica a marca)", () => {
    let draft = emptyCatalogDraft("conv1");
    draft = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }), { quantity: 20 }, "CUSTOMER");
    draft = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4OUTRO" }), {}, "CUSTOMER");
    expect(draft.identityEverChanged).toBe(true);
    const next = mergeSignalsIntoDraft(draft, resolution({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4OUTRO" }), { quantity: 7 }, "CUSTOMER");
    expect(next.fields.quantity).toBe(7);
    expect(next.fields.quantityConfirmedForProductId).toBe("C4OUTRO");
    expect(next.identityEverChanged).toBe(true); // nunca revertido para false
  });
});

describe("computeQualificationState", () => {
  function draftWith(overrides: Partial<CatalogDraft>): CatalogDraft {
    return { ...emptyCatalogDraft("conv1"), ...overrides };
  }

  test("UNSUPPORTED → status UNSUPPORTED, sem pendências (vai para humano)", () => {
    const r = computeQualificationState(draftWith({ resolutionType: "UNSUPPORTED" }));
    expect(r.qualificationStatus).toBe("UNSUPPORTED");
    expect(r.missingFields).toEqual([]);
  });

  test("D/E. CUSTOM_REQUIRED/CUSTOM_REQUESTED → ROUTED_TO_CUSTOM, NÃO é handoff humano (ValerIA continua conduzindo via TechnicalBriefing)", () => {
    expect(computeQualificationState(draftWith({ resolutionType: "CUSTOM_REQUIRED" })).qualificationStatus).toBe("ROUTED_TO_CUSTOM");
    expect(computeQualificationState(draftWith({ resolutionType: "CUSTOM_REQUESTED" })).qualificationStatus).toBe("ROUTED_TO_CUSTOM");
    // nenhum desses states é "UNSUPPORTED" (o único que de fato sinaliza necessidade de humano neste módulo)
    expect(computeQualificationState(draftWith({ resolutionType: "CUSTOM_REQUIRED" })).qualificationStatus).not.toBe("UNSUPPORTED");
  });

  test("CATALOG_OPTION_AVAILABLE sem confirmação → AWAITING_CLIENT_CONFIRMATION", () => {
    const r = computeQualificationState(draftWith({ resolutionType: "CATALOG_OPTION_AVAILABLE", clientConfirmed: false }));
    expect(r.qualificationStatus).toBe("AWAITING_CLIENT_CONFIRMATION");
    expect(r.missingFields).toEqual(["clientConfirmation"]);
  });

  test("CATALOG_OPTION_AVAILABLE confirmado, sem quantity → QUALIFYING_CATALOG com missingFields=[quantity]", () => {
    const r = computeQualificationState(
      draftWith({ resolutionType: "CATALOG_OPTION_AVAILABLE", clientConfirmed: true, matchedProductId: "C4TC3M" })
    );
    expect(r.qualificationStatus).toBe("QUALIFYING_CATALOG");
    expect(r.missingFields).toEqual(["quantity"]);
  });

  test("EXACT_CATALOG_MATCH + quantity preenchida → READY_CATALOG_DRAFT", () => {
    const draft = draftWith({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" });
    draft.fields.quantity = 10;
    const r = computeQualificationState(draft);
    expect(r.qualificationStatus).toBe("READY_CATALOG_DRAFT");
    expect(r.missingFields).toEqual([]);
  });

  test("EXACT_CATALOG_MATCH nunca promove sozinho sem quantity (não pula etapa)", () => {
    const r = computeQualificationState(draftWith({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" }));
    expect(r.qualificationStatus).not.toBe("READY_CATALOG_DRAFT");
    expect(r.missingFields).toContain("quantity");
  });

  test("quantity=0 não conta como preenchida", () => {
    const draft = draftWith({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "C4TC3M" });
    draft.fields.quantity = 0;
    const r = computeQualificationState(draft);
    expect(r.missingFields).toContain("quantity");
  });

  test("AMBIGUOUS sem grupo → falta catalogGroupId; com grupo → falta tamanho", () => {
    expect(computeQualificationState(draftWith({ resolutionType: "AMBIGUOUS" })).missingFields).toEqual(["catalogGroupId"]);
    expect(
      computeQualificationState(draftWith({ resolutionType: "AMBIGUOUS", catalogGroupId: "caixa_moldura" })).missingFields
    ).toEqual(["tamanho"]);
  });
});

describe("formatPersonalizationForObservacoes — Fase E.2.42 (ponte personalization → vitre_orcamentos.observacoes)", () => {
  test("lista vazia/ausente → undefined (nunca sobrescreve observacoes manual com string vazia)", () => {
    expect(formatPersonalizationForObservacoes(undefined)).toBeUndefined();
    expect(formatPersonalizationForObservacoes(null)).toBeUndefined();
    expect(formatPersonalizationForObservacoes([])).toBeUndefined();
  });

  test("lista só com strings vazias/whitespace → undefined", () => {
    expect(formatPersonalizationForObservacoes(["", "   "])).toBeUndefined();
  });

  test("1 item → texto formatado com prefixo identificando a origem", () => {
    expect(formatPersonalizationForObservacoes(["Aplicar logo do cliente"])).toBe("Personalização (ValerIA): Aplicar logo do cliente");
  });

  test("múltiplos itens → unidos por '; ', itens vazios filtrados", () => {
    expect(formatPersonalizationForObservacoes(["Logo do cliente", "", "Nome Fazenda Santa Luzia gravado na tampa"])).toBe(
      "Personalização (ValerIA): Logo do cliente; Nome Fazenda Santa Luzia gravado na tampa"
    );
  });

  test("nunca altera preço/SKU — é só texto, sem nenhum efeito numérico", () => {
    const texto = formatPersonalizationForObservacoes(["Logo do cliente"]);
    expect(typeof texto).toBe("string");
    expect(texto).not.toMatch(/\d/); // nenhum número (preço/desconto) é injetado por esta função
  });
});
