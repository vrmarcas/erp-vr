/**
 * meta_brain_tools.test.ts — Fase 3.1B. Testes de contrato, validação,
 * roteamento de segurança e orquestração (com mocks dos módulos
 * comerciais reais — a lógica de negócio deles já é exaustivamente
 * testada em seus próprios arquivos de teste; aqui provamos que
 * meta_brain_tools.ts os invoca corretamente e nunca contorna nenhuma
 * proteção). Cenários end-to-end reais ficam em
 * meta_brain_tools_firestore_emulator.test.ts.
 */
jest.mock("firebase-admin", () => ({
  apps: [{}],
  app: () => ({ options: { projectId: (global as unknown as { __TEST_PROJECT_ID__?: string }).__TEST_PROJECT_ID__ ?? null } }),
}));

function setProjectId(id: string | null) {
  (global as unknown as { __TEST_PROJECT_ID__?: string | null }).__TEST_PROJECT_ID__ = id;
}

jest.mock("../catalog_draft", () => ({
  loadCatalogDraft: jest.fn(),
  saveCatalogDraft: jest.fn(),
  mergeSignalsIntoDraft: jest.fn((draft: Record<string, unknown>, resolution: Record<string, unknown>, fieldUpdate: Record<string, unknown>) => ({
    ...draft,
    ...resolution,
    fields: { ...(draft.fields as object), ...fieldUpdate },
  })),
  computeQualificationState: jest.fn(),
  emptyCatalogDraft: jest.fn((conversationId: string) => ({
    conversationId, resolutionType: null, qualificationStatus: null, matchedProductId: null, matchedProductSku: null,
    baseProductId: null, baseProductSku: null, baseCatalogGroupId: null, catalogGroupId: null, category: null,
    missingFields: [], promovido: false, promovidoParaTipo: null, promovidoParaId: null, isTest: false,
    fields: { quantity: null, customDimensions: null, personalization: null, desiredDeadline: null, deliveryData: null },
  })),
  markCatalogDraftPromoted: jest.fn(),
  formatPersonalizationForObservacoes: jest.fn(),
}));

jest.mock("../technical_briefing_store", () => ({
  loadTechnicalBriefing: jest.fn(),
  saveTechnicalBriefing: jest.fn(),
  mergeTechnicalBriefing: jest.fn((atual: unknown, patch: unknown) => ({ ...(atual as object), ...(patch as object) })),
}));

jest.mock("../technical_briefing", () => ({
  computeQualificationGaps: jest.fn(),
}));

jest.mock("../custom_briefing_patch", () => ({
  buildCustomTechnicalBriefingPatch: jest.fn(() => ({})),
}));

jest.mock("../catalog", () => ({
  getActiveCatalogConfig: jest.fn(),
  getAllActiveCatalogConfigs: jest.fn(async () => []),
  catalogGroupsFromConfig: jest.fn(() => []),
}));

jest.mock("../catalog_comercial", () => ({
  getActiveCatalogComercialConfig: jest.fn(),
}));

jest.mock("../catalog_tools_helpers", () => ({
  buildCatalogAvailabilityPayload: jest.fn((config: { ativo: boolean; urlCatalogo: string | null; validUntil: string | null }) => ({
    catalogKnown: true,
    sendable: config.ativo && !!config.urlCatalogo,
    urlCatalogo: config.ativo ? config.urlCatalogo : null,
  })),
  loadVitreProduct: jest.fn(),
  findGroupOf: jest.fn(() => null),
  resolveClienteNome: jest.fn(async () => "Cliente WhatsApp"),
}));

jest.mock("../commercial_quote_orchestrator", () => ({
  executeReadyCatalogDraftSideEffects: jest.fn(),
}));

jest.mock("../human_handoff", () => ({
  requestQuoteReview: jest.fn(),
}));

jest.mock("../qualification_engine", () => ({
  validateMatchedProduct: jest.fn(() => ({ valid: true })),
  computeNextAction: jest.fn(() => ({ nextAction: "ASK_QUANTITY", questionContext: {} })),
  buildQualificationOutput: jest.fn((draft: { qualificationStatus: string }, _q: unknown, next: { nextAction: string; questionContext: unknown }) => ({
    qualificationStatus: draft.qualificationStatus,
    nextAction: next.nextAction,
    questionContext: next.questionContext,
  })),
}));

jest.mock("../product_resolution", () => ({
  resolveProductMatch: jest.fn(() => ({ resolutionType: "AMBIGUOUS", matchedProductId: null, matchedProductSku: null, catalogGroupId: null, clientConfirmed: false, matchConfidence: 0, suggestedOption: null })),
}));

jest.mock("../handoff_detector", () => ({
  detectHumanHandoff: jest.fn(),
}));

// FASE 3.6B — a ponte de identidade real (meta_identity_bridge.ts) depende
// de admin.firestore()/environment_guard.ts; mockada aqui para que os
// testes de `transferir_para_humano`/`atualizar_qualificacao` continuem
// exercitando só a lógica desta ferramenta, não a resolução de identidade
// (coberta à parte em meta_identity_bridge_firestore_emulator.test.ts).
jest.mock("../meta_identity_bridge", () => ({
  resolveAtendimentoIdForHandoff: jest.fn(),
  // Fase 3.6G.1 — agora chamado em TODA chamada de atualizar_qualificacao
  // (identificação por nome é conversa-level, nunca só nos ramos de
  // handoff). Default fail-closed (ok:false) nos testes que não
  // configuram isto explicitamente — nunca quebra os testes já
  // existentes que não se importam com nome.
  recordNameSignal: jest.fn(),
}));

import { executeTool, listToolSchemas } from "../meta_brain_tools";
import { loadCatalogDraft, computeQualificationState } from "../catalog_draft";
import { getActiveCatalogConfig } from "../catalog";
import { getActiveCatalogComercialConfig } from "../catalog_comercial";
import { executeReadyCatalogDraftSideEffects } from "../commercial_quote_orchestrator";
import { requestQuoteReview } from "../human_handoff";
import { detectHumanHandoff } from "../handoff_detector";
import { resolveAtendimentoIdForHandoff, recordNameSignal } from "../meta_identity_bridge";
import type { TrustedExecutionContext } from "../meta_brain_execution_context";

/** FASE 3.5G — identidade SEMPRE resolvida pelo backend, nunca pelo "modelo" (aqui, os argumentos de teste). `conversationId` precisa bater com `phoneNumberId__from` (validateTrustedExecutionContext). */
const CONTEXT: TrustedExecutionContext = { conversationId: "123__c1", organizationId: "org_test", phoneNumberId: "123", from: "c1" };

// environment_guard.ts também lê GCLOUD_PROJECT/GOOGLE_CLOUD_PROJECT/
// FIREBASE_CONFIG como sinais secundários — este arquivo só quer controlar
// o sinal "admin" via setProjectId; sem isso, rodar esta suíte junto de
// outra que exporta essas variáveis (ex.: a suíte do Firestore Emulator)
// contaminaria os testes de ambiente indeterminado/homologação.
const ENV_KEYS = ["GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT", "FIREBASE_CONFIG"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];

  jest.clearAllMocks();
  setProjectId("erp-vrmarcas-homolog");
  (loadCatalogDraft as jest.Mock).mockResolvedValue(null);
  (computeQualificationState as jest.Mock).mockReturnValue({ qualificationStatus: "QUALIFYING_CATALOG_UNMAPPED", missingFields: [] });
  // Fase 3.6G.1 — default seguro para os testes que não se importam com
  // identificação por nome: identidade "não resolvida" (fail-closed),
  // nunca lança. Testes que precisam de um atendimentoId real
  // sobrescrevem isso explicitamente.
  (resolveAtendimentoIdForHandoff as jest.Mock).mockResolvedValue({ ok: false, reason: "ENVIRONMENT_INDETERMINATE" });
  (recordNameSignal as jest.Mock).mockResolvedValue({ ok: false, reason: "NOT_FOUND" });
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("Contratos JSON — listToolSchemas()", () => {
  test("todas as 4 ferramentas têm nome, descrição e JSON Schema", () => {
    const schemas = listToolSchemas();
    expect(schemas.map((s) => s.name).sort()).toEqual(["atualizar_qualificacao", "buscar_contexto_da_conversa", "consultar_catalogo", "transferir_para_humano"].sort());
    for (const s of schemas) {
      expect(s.jsonSchema).toHaveProperty("type", "object");
      expect(s.jsonSchema).toHaveProperty("additionalProperties", false);
    }
  });

  test("nenhum schema tem campo de preço, projeto, ambiente ou endpoint", () => {
    for (const s of listToolSchemas()) {
      const props = Object.keys((s.jsonSchema as { properties?: Record<string, unknown> }).properties ?? {});
      for (const forbidden of ["preco", "price", "precoVenda", "projectId", "environment", "endpoint", "secret"]) {
        expect(props).not.toContain(forbidden);
      }
    }
  });

  test("Fase 3.5G, item 15 do pedido: NENHUM schema (consumido igualmente pelos adaptadores OpenAI e Anthropic) expõe conversationId/organizationId/channelPhone como campo preenchível pelo modelo", () => {
    for (const s of listToolSchemas()) {
      const schema = s.jsonSchema as { properties?: Record<string, unknown>; required?: string[] };
      const props = Object.keys(schema.properties ?? {});
      for (const forbidden of ["conversationId", "organizationId", "channelPhone"]) {
        expect(props).not.toContain(forbidden);
        expect(schema.required ?? []).not.toContain(forbidden);
      }
    }
  });
});

describe("Ferramenta não registrada", () => {
  test("executeTool('ferramenta_inexistente', {}) → TOOL_NOT_REGISTERED", async () => {
    const result = await executeTool("ferramenta_inexistente", {}, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("TOOL_NOT_REGISTERED");
  });
});

describe("Tentativa de chamada não autorizada — ambiente indeterminado", () => {
  test("qualquer ferramenta EXTERNAL_EFFECT é bloqueada quando o ambiente é indeterminado", async () => {
    setProjectId(null);
    const result = await executeTool("atualizar_qualificacao", {}, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("ENVIRONMENT_BLOCKED");
  });

  test("ferramentas READ (buscar_contexto_da_conversa) ainda são bloqueadas sem ambiente resolvido (política conservadora da Fase 3.1A)", async () => {
    setProjectId(null);
    const result = await executeTool("buscar_contexto_da_conversa", {}, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("ENVIRONMENT_BLOCKED");
  });
});

describe("Fase 3.5G — contexto de execução confiável ausente/inconsistente", () => {
  test("contexto ausente (null) → INVALID_EXECUTION_CONTEXT, nunca prossegue", async () => {
    const result = await executeTool("buscar_contexto_da_conversa", {}, null as unknown as TrustedExecutionContext);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("INVALID_EXECUTION_CONTEXT");
  });

  test("contexto incompleto (organizationId vazio) → INVALID_EXECUTION_CONTEXT", async () => {
    const result = await executeTool("buscar_contexto_da_conversa", {}, { ...CONTEXT, organizationId: "" });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("INVALID_EXECUTION_CONTEXT");
  });

  test("contexto inconsistente (conversationId não deriva de phoneNumberId/from) → INVALID_EXECUTION_CONTEXT", async () => {
    const result = await executeTool("buscar_contexto_da_conversa", {}, { ...CONTEXT, conversationId: "outra_conversa_qualquer" });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("INVALID_EXECUTION_CONTEXT");
  });
});

describe("Entradas inválidas", () => {
  test("campo obrigatório ausente → VALIDATION_ERROR", async () => {
    const result = await executeTool("consultar_catalogo", {}, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("entrada não é objeto (array) → VALIDATION_ERROR", async () => {
    const result = await executeTool("consultar_catalogo", ["categoria"], CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("campo desconhecido fora da whitelist → VALIDATION_ERROR, nunca passado adiante", async () => {
    const result = await executeTool("consultar_catalogo", { categoria: "caixas", campoInventado: "x" }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("campo desconhecido dentro de customDimensions → VALIDATION_ERROR", async () => {
    const result = await executeTool("atualizar_qualificacao", {
      customDimensions: { larguraCm: 10, alturaCm: 20, campoExtra: 1 },
    }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  // FASE 3.6H.3 — achado real do Piloto 02 (executado com OpenAI real):
  // a primeira chamada do modelo usou "category" (inglês) em vez de
  // "categoria" — rejeitada corretamente, mas custou uma chamada extra
  // (tokens/latência). O provedor OpenAI NÃO usa "strict mode" aqui (ver
  // llm_provider_openai.ts), então o nome do campo pode divergir do
  // schema sem ser bloqueado pelo próprio provedor — só o backend
  // valida. Correção aplicada: `description` no schema de "categoria"
  // (nunca enfraquece a validação — "category" continua sendo
  // VALIDATION_ERROR, exatamente como aqui).
  test("REGRESSÃO (Piloto 02) — campo 'category' (nome errado, inglês) continua rejeitado como VALIDATION_ERROR, nunca aceito como alias de 'categoria'", async () => {
    const result = await executeTool("atualizar_qualificacao", { category: "caixa", quantity: 3 }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });
});

describe("FASE 3.6H.3 — schema de atualizar_qualificacao documenta o nome exato de 'categoria' (achado real do Piloto 02)", () => {
  test("jsonSchema.properties.categoria tem description mencionando explicitamente 'categoria' (nunca 'category')", () => {
    const schema = listToolSchemas().find((s) => s.name === "atualizar_qualificacao")!;
    const categoriaProp = (schema.jsonSchema as { properties: Record<string, { description?: string }> }).properties.categoria;
    expect(categoriaProp.description).toBeDefined();
    expect(categoriaProp.description).toMatch(/categoria/);
    expect(categoriaProp.description).toMatch(/category/i); // menciona explicitamente o nome errado observado na prática
  });
});

describe("Tentativa de injeção de ambiente/projeto/endpoint/credencial — sempre rejeitada", () => {
  test.each(["environment", "projectId", "endpoint", "endpointUrl", "secret", "accessToken", "apiKey"])("campo '%s' é sempre rejeitado, em qualquer ferramenta", async (campo) => {
    const result = await executeTool("buscar_contexto_da_conversa", { [campo]: "producao" }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });
});

describe("Fase 3.5G — achado real (gpt-5-mini inventou conversationId/organizationId): identificadores de segurança NUNCA são aceitos como argumento do modelo", () => {
  test.each(["conversationId", "organizationId", "channelPhone"])("campo '%s' é sempre rejeitado em atualizar_qualificacao, mesmo preenchido com um valor plausível", async (campo) => {
    const result = await executeTool("atualizar_qualificacao", { [campo]: "1" }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
    expect(result.errorMessage).toMatch(/nunca é aceito/);
  });

  test.each(["conversationId", "organizationId"])("campo '%s' é sempre rejeitado em transferir_para_humano", async (campo) => {
    const result = await executeTool("transferir_para_humano", { textoCliente: "oi", [campo]: "1" }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("buscar_contexto_da_conversa nunca aceita conversationId do chamador — a ferramenta usa SEMPRE o contexto confiável", async () => {
    const result = await executeTool("buscar_contexto_da_conversa", { conversationId: "1" }, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("mesmo quando o modelo OMITE todos os identificadores, a ferramenta ainda funciona normalmente — identidade vem inteira do contexto", async () => {
    const { loadTechnicalBriefing } = await import("../technical_briefing_store");
    (loadTechnicalBriefing as jest.Mock).mockResolvedValue({ categoriaComercial: null });
    const result = await executeTool("buscar_contexto_da_conversa", {}, CONTEXT);
    expect(result.ok).toBe(true);
    expect((result.data as { conversationId: string }).conversationId).toBe(CONTEXT.conversationId);
  });

  test("item 4 do pedido — o modelo envia um identificador INESPERADO (nunca na whitelist, ex.: 'customerId') tentando contornar a proteção → VALIDATION_ERROR, nunca usado como alternativa", async () => {
    const result = await executeTool("atualizar_qualificacao", { customerId: "cliente_vip_123" } as never, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("item 6 do pedido — duas organizações (contextos com organizationId diferentes) nunca compartilham estado: o estado é sempre isolado por conversationId, nunca por organizationId", async () => {
    const { loadTechnicalBriefing } = await import("../technical_briefing_store");
    (loadTechnicalBriefing as jest.Mock).mockResolvedValue({ categoriaComercial: null });
    const contextOrgA = { conversationId: "999__c9", organizationId: "org_A", phoneNumberId: "999", from: "c9" };
    const contextOrgB = { conversationId: "999__c9", organizationId: "org_B", phoneNumberId: "999", from: "c9" };
    // Mesma conversationId, organizationId diferente — a ferramenta nunca
    // usa organizationId como parte da chave de estado (só conversationId),
    // então ambas as chamadas leem/gravam exatamente o MESMO registro,
    // nunca um por organização — aqui provamos que não existe NENHUM
    // mecanismo que faça essa separação por engano (o isolamento real entre
    // tenants viria de nunca permitir, em primeiro lugar, que duas
    // organizações compartilhem o mesmo conversationId — responsabilidade
    // de `resolveOrganizationIdForPhoneNumber`, não desta ferramenta).
    const resultA = await executeTool("buscar_contexto_da_conversa", {}, contextOrgA);
    const resultB = await executeTool("buscar_contexto_da_conversa", {}, contextOrgB);
    expect((resultA.data as { conversationId: string }).conversationId).toBe((resultB.data as { conversationId: string }).conversationId);
  });
});

describe("Preço/produto inventado pelo LLM — nunca aceito diretamente", () => {
  test("atualizar_qualificacao não tem (nem aceita) nenhum campo de preço no schema ou na validação", async () => {
    const result = await executeTool("atualizar_qualificacao", { preco: 999 } as never, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR");
  });

  test("productId candidato é sempre revalidado (validateMatchedProduct), nunca aceito cru — mesma disciplina do handler real", async () => {
    const { resolveProductMatch } = await import("../product_resolution");
    (resolveProductMatch as jest.Mock).mockReturnValue({ resolutionType: "EXACT_CATALOG_MATCH", matchedProductId: "prod_falso", matchedProductSku: "SKU1", catalogGroupId: "g1", clientConfirmed: true, matchConfidence: 1, suggestedOption: null });
    const { validateMatchedProduct } = await import("../qualification_engine");
    (validateMatchedProduct as jest.Mock).mockReturnValue({ valid: false, reasonCode: "PRODUCT_NOT_FOUND" });

    const result = await executeTool("atualizar_qualificacao", { explicitSkuOrProductId: "prod_falso" }, CONTEXT);
    expect(result.ok).toBe(true); // a ferramenta não "falha" — ela REJEITA o produto e segue a qualificação normalmente
    expect(validateMatchedProduct).toHaveBeenCalled();
  });
});

describe("categoryQualificationSignals — arquivoEhProdutivo nunca aceito do chamador (fail-closed, lacuna registrada)", () => {
  test("arquivoEhProdutivo:true no input é SEMPRE descartado — nunca chega a buildCustomTechnicalBriefingPatch como true", async () => {
    (loadCatalogDraft as jest.Mock).mockResolvedValue(null);
    (computeQualificationState as jest.Mock).mockReturnValue({ qualificationStatus: "ROUTED_TO_CUSTOM", missingFields: [] });
    const { loadTechnicalBriefing } = await import("../technical_briefing_store");
    (loadTechnicalBriefing as jest.Mock).mockResolvedValue({ categoriaComercial: "trofeu", thicknessMm: null });
    const { computeQualificationGaps } = await import("../technical_briefing");
    (computeQualificationGaps as jest.Mock).mockReturnValue({ category: "trofeu", missingQualificationFields: [], nextField: null });
    const { buildCustomTechnicalBriefingPatch } = await import("../custom_briefing_patch");

    await executeTool("atualizar_qualificacao", {
      categoryQualificationSignals: { arquivoEhProdutivo: true, arquivoRecebido: true },
    }, CONTEXT);

    const callArg = (buildCustomTechnicalBriefingPatch as jest.Mock).mock.calls[0]?.[0];
    expect(callArg.categorySignals.arquivoEhProdutivo).toBeNull();
    expect(callArg.categorySignals.arquivoRecebido).toBe(true); // outros campos passam normalmente
  });
});

describe("Catálogo inexistente ou sem link — nunca inventa", () => {
  test("categoria sem catálogo Vitre nem comercial → tipo 'nenhum', sendable:false, urlCatalogo:null", async () => {
    (getActiveCatalogConfig as jest.Mock).mockResolvedValue(null);
    (getActiveCatalogComercialConfig as jest.Mock).mockResolvedValue(null);
    const result = await executeTool("consultar_catalogo", { categoria: "categoria_inexistente" }, CONTEXT);
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ tipo: "nenhum", sendable: false, urlCatalogo: null, disponivel: false });
  });

  test("catálogo existe mas sem urlCatalogo (ativo, link ainda não cadastrado) → sendable:false, urlCatalogo:null — nunca inventa link", async () => {
    (getActiveCatalogConfig as jest.Mock).mockResolvedValue(null);
    (getActiveCatalogComercialConfig as jest.Mock).mockResolvedValue({ categoria: "trofeus", titulo: "Troféus", urlCatalogo: null, ativo: true, version: 1, validUntil: null });
    const result = await executeTool("consultar_catalogo", { categoria: "trofeus" }, CONTEXT);
    expect(result.ok).toBe(true);
    expect((result.data as { urlCatalogo: string | null }).urlCatalogo).toBeNull();
  });
});

describe("Operações duplicadas com efeito — idempotência preservada", () => {
  test("draft já promovido (vitre_rascunho) → nunca chama executeReadyCatalogDraftSideEffects de novo, só reporta o que já foi feito", async () => {
    (loadCatalogDraft as jest.Mock).mockResolvedValue({
      conversationId: "c1", promovido: true, promovidoParaTipo: "vitre_rascunho", promovidoParaId: "draft1",
      matchedProductId: "p1", baseCatalogGroupId: null, catalogGroupId: null, category: null, isTest: false,
      fields: { quantity: 1, customDimensions: null },
      updatedAt: Date.now(), // mesma sessão (rodada "corrigir contexto temporal", 2026-12-03) — nunca tratado como stale.
    });
    (computeQualificationState as jest.Mock).mockReturnValue({ qualificationStatus: "QUALIFYING_CATALOG_UNMAPPED", missingFields: [] });

    const result = await executeTool("atualizar_qualificacao", {}, CONTEXT);
    expect(result.ok).toBe(true);
    expect(executeReadyCatalogDraftSideEffects).not.toHaveBeenCalled();
    expect((result.data as { catalogDraftCreated: boolean }).catalogDraftCreated).toBe(true);
  });
});

describe("Tentativa de handoff sem critérios válidos", () => {
  test("texto sem nenhum sinal de handoff → requiresHuman:false, requestQuoteReview NUNCA chamado", async () => {
    (detectHumanHandoff as jest.Mock).mockReturnValue({ requiresHuman: false, humanReason: null, priority: "NORMAL" });
    const result = await executeTool("transferir_para_humano", { textoCliente: "quero uma caixa de acrílico" }, CONTEXT);
    expect(result.ok).toBe(true);
    expect((result.data as { requiresHuman: boolean }).requiresHuman).toBe(false);
    expect(requestQuoteReview).not.toHaveBeenCalled();
  });

  test("handoff legítimo (pedido explícito) → aciona requestQuoteReview com o atendimentoId REAL resolvido (nunca o conversationId da Meta), motivo determinístico, nunca um texto livre do LLM", async () => {
    (detectHumanHandoff as jest.Mock).mockReturnValue({ requiresHuman: true, humanReason: "CUSTOMER_REQUEST", priority: "HIGH" });
    (resolveAtendimentoIdForHandoff as jest.Mock).mockResolvedValue({ ok: true, atendimentoId: "meta_org_test__123__c1", organizationId: CONTEXT.organizationId });
    (requestQuoteReview as jest.Mock).mockResolvedValue({ ok: true, jaSolicitado: false });
    const result = await executeTool("transferir_para_humano", { textoCliente: "quero falar com um atendente" }, CONTEXT);
    expect(result.ok).toBe(true);
    expect((result.data as { handoffIdentityUnresolved: boolean }).handoffIdentityUnresolved).toBe(false);
    expect(requestQuoteReview).toHaveBeenCalledWith(expect.objectContaining({ motivo: "CUSTOMER_REQUEST", conversationId: "meta_org_test__123__c1" }));
    // nunca o conversationId cru da Meta — é exatamente o bug corrigido na Fase 3.6B.
    expect(requestQuoteReview).not.toHaveBeenCalledWith(expect.objectContaining({ conversationId: CONTEXT.conversationId }));
  });

  test("handoff legítimo, mas identidade não resolvida (ambiente indeterminado) → NUNCA chama requestQuoteReview com o conversationId cru, reporta handoffIdentityUnresolved:true", async () => {
    (detectHumanHandoff as jest.Mock).mockReturnValue({ requiresHuman: true, humanReason: "CUSTOMER_REQUEST", priority: "HIGH" });
    (resolveAtendimentoIdForHandoff as jest.Mock).mockResolvedValue({ ok: false, reason: "ENVIRONMENT_INDETERMINATE" });
    const result = await executeTool("transferir_para_humano", { textoCliente: "quero falar com um atendente" }, CONTEXT);
    expect(result.ok).toBe(true);
    expect((result.data as { requested: boolean; handoffIdentityUnresolved: boolean }).requested).toBe(false);
    expect((result.data as { handoffIdentityUnresolved: boolean }).handoffIdentityUnresolved).toBe(true);
    expect(requestQuoteReview).not.toHaveBeenCalled();
  });
});

describe("Falhas de ferramenta — nunca propaga exceção crua", () => {
  test("execute() lança → EXECUTION_ERROR, nunca a exceção original exposta", async () => {
    (loadCatalogDraft as jest.Mock).mockRejectedValue(new Error("Firestore indisponível com detalhes internos sensíveis"));
    const result = await executeTool("atualizar_qualificacao", {}, CONTEXT);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("EXECUTION_ERROR");
    expect(result.errorMessage).not.toContain("sensíveis");
  });
});

describe("buscar_contexto_da_conversa — composição READ", () => {
  test("sem draft nem briefing → retorna nulls, nunca inventa estado", async () => {
    (loadCatalogDraft as jest.Mock).mockResolvedValue(null);
    const { loadTechnicalBriefing } = await import("../technical_briefing_store");
    (loadTechnicalBriefing as jest.Mock).mockResolvedValue({ categoriaComercial: null });
    const result = await executeTool("buscar_contexto_da_conversa", {}, CONTEXT);
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ conversationId: CONTEXT.conversationId, catalogDraft: null, technicalBriefing: null });
  });
});
