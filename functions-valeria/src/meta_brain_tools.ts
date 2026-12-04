/**
 * meta_brain_tools.ts — Fase 3.1B (2026-10-21).
 *
 * Registro NATIVO das ferramentas comerciais que o futuro cérebro de IA
 * (OpenAI/Anthropic, Fase 3.2+) poderá invocar via tool-calling — contratos
 * TypeScript tipados + JSON Schema equivalente, SEM NENHUMA dependência do
 * Chatvolt (nenhuma Tool HTTP, nenhum `pipeline.ts`/Bearer auth, nenhuma
 * feature flag `valeriaV2EnabledForPhone`/`test_phone_allowlist.ts` — essas
 * são mecanismos de gate específicos do agente Chatvolt V2, substituídos
 * aqui por `environment_guard.ts`/`assertToolAllowedNow`).
 *
 * NUNCA reimplementa lógica comercial — cada ferramenta é uma orquestração
 * fina dos módulos já existentes e testados (`product_resolution.ts`,
 * `qualification_engine.ts`, `technical_briefing.ts`, `catalog.ts`,
 * `catalog_comercial.ts`, `commercial_quote_orchestrator.ts`,
 * `human_handoff.ts`, `handoff_detector.ts`).
 *
 * `executeTool()` é o ÚNICO ponto de entrada para o futuro orquestrador —
 * SEMPRE passa por `assertToolAllowedNow()` (Fase 3.1A) antes de validar
 * entrada ou executar qualquer coisa. Nenhuma ferramenta aqui aceita um
 * campo de ambiente/projeto/endpoint — estrutural (os tipos de entrada
 * simplesmente não têm esses campos) e reforçado em runtime (whitelist
 * estrita de chaves, qualquer chave desconhecida é rejeitada).
 *
 * LACUNA REGISTRADA (fail-closed, não implementada nesta fase — ver
 * seção 6 do pedido): a criação do orçamento personalizado final
 * (caixa/troféu/placa, "draft_valeria") quando `computeQualificationGaps`
 * sinaliza qualificação completa depende hoje de `action_executor.ts`/
 * `orchestrator.ts`, acionados pelo pipeline Chatvolt em
 * `buscar_contexto_da_conversa` — ainda NÃO há equivalente nativo para o
 * cérebro Meta. `atualizarQualificacao` detecta esse estado
 * (`customBriefingReady: true`) mas NUNCA cria o orçamento sozinha nesta
 * fase — fica expresso no resultado para a Fase 3.2 decidir o que fazer.
 */
import * as admin from "firebase-admin";
import { assertToolAllowedNow, type ToolEffectClass } from "./commercial_tools_classification";
import { resolveProductMatch, type CatalogGroup, type ResolutionSignals, type ResolutionResult } from "./product_resolution";
import { validateMatchedProduct, computeNextAction, buildQualificationOutput, type QualificationPersistence } from "./qualification_engine";
import {
  loadCatalogDraft,
  saveCatalogDraft,
  mergeSignalsIntoDraft,
  computeQualificationState,
  emptyCatalogDraft,
  markCatalogDraftPromoted,
  formatPersonalizationForObservacoes,
  type CatalogDraft,
  type FieldUpdate,
} from "./catalog_draft";
import {
  loadTechnicalBriefing,
  saveTechnicalBriefing,
  mergeTechnicalBriefing,
  projectTechnicalBriefingToAtendimentoPainel,
  reconcileTechnicalBriefingProjection,
  markTechnicalBriefingPainelSyncFailure,
  applyTechnicalBriefingPatchOrdered,
  type TechnicalBriefingPainelExtra,
  type ApplyBriefingPatchOutcome,
} from "./technical_briefing_store";
import { aplicarProtecaoDeCamposConfirmados } from "./confirmed_field_guard";
import { computeQualificationGaps, resolveMaterialId, materiaisParaResolucao, technicalBriefingFingerprint, parseFlexibleLength, type CategoriaComercial, type TechnicalBriefing } from "./technical_briefing";
import { loadErpConfig } from "./pricing";
import type { CategoryQualificationSignals } from "./custom_briefing_patch";
import { buildCustomTechnicalBriefingPatch } from "./custom_briefing_patch";
import { getActiveCatalogConfig, getAllActiveCatalogConfigs, catalogGroupsFromConfig } from "./catalog";
import { getActiveCatalogComercialConfig } from "./catalog_comercial";
import { buildCatalogAvailabilityPayload, loadVitreProduct, findGroupOf, resolveClienteNome } from "./catalog_tools_helpers";
import { type CommercialSideEffectInput, type CommercialSideEffectResult } from "./commercial_quote_orchestrator";
// Ponte Central↔ERP (2026-10-28) — mesmo padrão do prepareCustomQuote
// acima: REAL_ATUALIZAR_QUALIFICACAO_DEPS usa a variante que persiste o
// rascunho Vitre no ERP real (go-live) via bridge, por injeção de
// dependência dentro de executeReadyCatalogDraftSideEffects — nunca uma
// cópia da função real.
import { executeReadyCatalogDraftSideEffectsViaErpBridge as executeReadyCatalogDraftSideEffects } from "./erp_bridge_orchestrator";
import { requestQuoteReview } from "./human_handoff";
import type { RequestQuoteReviewInput, RequestQuoteReviewResult } from "./human_handoff_types";
import { detectHumanHandoff, type HumanReason } from "./handoff_detector";
import { validateTrustedExecutionContext, type TrustedExecutionContext } from "./meta_brain_execution_context";
import { SESSION_INACTIVITY_MS, setModoAtendimentoHomolog, setModoAtendimentoHumanoComHandoffPendente } from "./meta_conversation_adapter";
import { resolveAtendimentoIdForHandoff, recordNameSignal, atendimentoIdForMeta, ATENDIMENTOS_COL, type HandoffIdentityResolution, type NameSignalResult } from "./meta_identity_bridge";
import { type CustomQuoteResult } from "./meta_custom_quote_orchestrator";
// Ponte Central↔ERP (2026-10-28) — REAL_ATUALIZAR_QUALIFICACAO_DEPS (deps
// de produção) agora usa prepareCustomQuoteViaErpBridge em vez do
// prepareCustomQuote local — persiste o pré-orçamento personalizado no
// ERP REAL (go-live) em vez de só no Firestore desta Central. Mesmo
// contrato/assinatura (CustomQuoteResult) — nenhuma outra linha deste
// arquivo muda. REAL_ATUALIZAR_QUALIFICACAO_DEPS hoje não tem nenhum
// chamador real (achado desta etapa: meta_webhook.ts usa NoOpBrain,
// nunca chama executeTool) — fica pronto para quando um brain real for
// autorizado e conectado.
import { prepareCustomQuoteViaErpBridge as prepareCustomQuote } from "./erp_bridge_orchestrator";

// ── Erros padronizados — nunca uma exceção crua chega ao chamador ──────────

export type ToolErrorCode =
  | "TOOL_NOT_REGISTERED"
  | "ENVIRONMENT_BLOCKED"
  | "VALIDATION_ERROR"
  | "EXECUTION_ERROR"
  /** FASE 3.5G — contexto de execução confiável ausente/incompleto/inconsistente — nunca prossegue sem identidade resolvida pelo backend. */
  | "INVALID_EXECUTION_CONTEXT";

export interface ToolExecutionResult<T> {
  ok: boolean;
  data: T | null;
  errorCode: ToolErrorCode | null;
  errorMessage: string | null;
}

export class ToolValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolValidationError";
  }
}

// ── Validação de entrada — whitelist estrita, nunca aceita chave desconhecida ──

function assertPlainObject(raw: unknown, toolName: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ToolValidationError(`${toolName}: entrada precisa ser um objeto.`);
  }
  return raw as Record<string, unknown>;
}

/**
 * Rejeita qualquer chave fora da whitelist — nunca aceita campo de
 * ambiente/projeto/endpoint, mesmo que o chamador tente injetar um.
 *
 * FASE 3.5G — achado real (gpt-5-mini inventou `conversationId`/
 * `organizationId` por conta própria): `conversationId`/`organizationId`/
 * `channelPhone` agora SEMPRE bloqueiam, mesmo que uma ferramenta nunca
 * os tenha tido na whitelist — identidade de conversa/organização/cliente
 * é SEMPRE resolvida por `TrustedExecutionContext`, nunca um argumento do
 * modelo (seção 1 do pedido da Fase 3.5G).
 */
function assertOnlyKnownKeys(obj: Record<string, unknown>, allowed: readonly string[], toolName: string): void {
  const FORBIDDEN_ALWAYS = ["environment", "projectId", "endpoint", "endpointUrl", "secret", "accessToken", "apiKey", "conversationId", "organizationId", "channelPhone"];
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_ALWAYS.includes(key)) {
      throw new ToolValidationError(`${toolName}: campo "${key}" nunca é aceito de um chamador (ambiente/projeto/credencial são sempre resolvidos pelo backend).`);
    }
    if (!allowed.includes(key)) {
      throw new ToolValidationError(`${toolName}: campo desconhecido "${key}" — nunca aceito sem estar na whitelist.`);
    }
  }
}

function optString(v: unknown, field: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new ToolValidationError(`${field}: esperado string ou ausente, recebido ${typeof v}.`);
  const trimmed = v.trim();
  if (trimmed.length > 2000) throw new ToolValidationError(`${field}: string excede o limite de 2000 caracteres.`);
  return trimmed || null;
}

function reqString(v: unknown, field: string): string {
  const s = optString(v, field);
  if (!s) throw new ToolValidationError(`${field}: campo obrigatório ausente.`);
  return s;
}

function optBoolean(v: unknown, field: string): boolean | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "boolean") throw new ToolValidationError(`${field}: esperado boolean, recebido ${typeof v}.`);
  return v;
}

function optPositiveNumber(v: unknown, field: string): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new ToolValidationError(`${field}: esperado número positivo finito.`);
  return v;
}

/**
 * Fase 3.6D — lista de chaves de itens adicionais mencionados pelo
 * cliente (gravação/spray/extra/divisórias/etc.). SEGURANÇA: só chaves já
 * cadastradas em `UNSUPPORTED_COMMERCIAL_FIELDS` (quote_core.ts) têm
 * efeito real — uma chave desconhecida/inventada pelo LLM é silenciosamente
 * ignorada pelo motor (nunca vira um "item sem preço" fictício, nunca
 * bloqueia nada sozinha). Aqui só validamos a FORMA (array de strings),
 * nunca o conteúdo — a whitelist de efeito real vive em quote_core.ts.
 */
function optStringArray(v: unknown, field: string): string[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw new ToolValidationError(`${field}: esperado array de strings.`);
  if (v.length > 20) throw new ToolValidationError(`${field}: excede o limite de 20 itens.`);
  return v.map((item, i) => {
    if (typeof item !== "string") throw new ToolValidationError(`${field}[${i}]: esperado string.`);
    const trimmed = item.trim();
    if (trimmed.length > 100) throw new ToolValidationError(`${field}[${i}]: excede o limite de 100 caracteres.`);
    return trimmed;
  }).filter(Boolean);
}

/** Espessura aceita número (mm) ou texto com unidade explícita ("3mm") — validação de FORMA só; a conversão real é feita por parseFlexibleLength (technical_briefing.ts), nunca duplicada aqui. */
function optStringOrNumber(v: unknown, field: string): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new ToolValidationError(`${field}: número não finito.`);
    return v;
  }
  if (typeof v === "string") return optString(v, field);
  throw new ToolValidationError(`${field}: esperado string ou número.`);
}

function optEnum<T extends string>(v: unknown, field: string, allowed: readonly T[]): T | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !allowed.includes(v as T)) {
    throw new ToolValidationError(`${field}: esperado um de [${allowed.join(", ")}].`);
  }
  return v as T;
}

/**
 * Sinais category-specific — mesmas regras de `parseOptionalCategoryQualificationSignals`
 * (http_field_parsers.ts), mas operando sobre JSON já tipado (tool-calling),
 * não string HTTP. `arquivoEhProdutivo` NUNCA é aceito como `true` aqui —
 * ver nota de segurança abaixo (lacuna fail-closed registrada).
 */
function parseCategorySignals(v: unknown, field: string): CategoryQualificationSignals | null {
  if (v === undefined || v === null) return null;
  const obj = assertPlainObject(v, field);
  const allowed = [
    "finalidadeUso", "temTampa", "tampaModelo", "modeloReferencia", "arquivoRecebido", "arquivoEhProdutivo", "conteudoDesejado", "temArte", "catalogoReferenciaOferecido",
    "adesivo", "adesivoBranco", "itensAdicionaisSolicitados", "prazoSolicitadoISO", "trofeuTamanhoDesejado", "trofeuPersonalizacaoTexto", "placaAmbiente", "placaNecessitaInstalacao", "materialTexto", "espessura",
  ];
  assertOnlyKnownKeys(obj, allowed, field);
  return {
    finalidadeUso: optString(obj.finalidadeUso, `${field}.finalidadeUso`),
    temTampa: optBoolean(obj.temTampa, `${field}.temTampa`),
    tampaModelo: optString(obj.tampaModelo, `${field}.tampaModelo`),
    modeloReferencia: optString(obj.modeloReferencia, `${field}.modeloReferencia`),
    arquivoRecebido: optBoolean(obj.arquivoRecebido, `${field}.arquivoRecebido`),
    // SEGURANÇA (seção 6 do pedido): o LLM nunca pode, sozinho, declarar um
    // arquivo como pronto para produção — isso exigiria evidência real de
    // mídia (meta_types.ts::MetaMediaRef) que esta ferramenta ainda não
    // recebe como parâmetro (a integração com meta_media_client.ts é uma
    // lacuna da Fase 3.2+). Fail-closed: `arquivoEhProdutivo` é SEMPRE
    // forçado a `null` aqui, nunca repassado do input, mesmo que o
    // chamador mande `true`.
    arquivoEhProdutivo: null,
    conteudoDesejado: optString(obj.conteudoDesejado, `${field}.conteudoDesejado`),
    temArte: optBoolean(obj.temArte, `${field}.temArte`),
    catalogoReferenciaOferecido: optBoolean(obj.catalogoReferenciaOferecido, `${field}.catalogoReferenciaOferecido`),
    adesivo: optBoolean(obj.adesivo, `${field}.adesivo`),
    adesivoBranco: optBoolean(obj.adesivoBranco, `${field}.adesivoBranco`),
    itensAdicionaisSolicitados: optStringArray(obj.itensAdicionaisSolicitados, `${field}.itensAdicionaisSolicitados`),
    prazoSolicitadoISO: optString(obj.prazoSolicitadoISO, `${field}.prazoSolicitadoISO`),
    trofeuTamanhoDesejado: optString(obj.trofeuTamanhoDesejado, `${field}.trofeuTamanhoDesejado`),
    trofeuPersonalizacaoTexto: optString(obj.trofeuPersonalizacaoTexto, `${field}.trofeuPersonalizacaoTexto`),
    placaAmbiente: optEnum(obj.placaAmbiente, `${field}.placaAmbiente`, ["interno", "externo"] as const),
    placaNecessitaInstalacao: optBoolean(obj.placaNecessitaInstalacao, `${field}.placaNecessitaInstalacao`),
    materialTexto: optString(obj.materialTexto, `${field}.materialTexto`),
    espessura: optStringOrNumber(obj.espessura, `${field}.espessura`),
  };
}

function categoriaComercialDe(categoria: string | null): CategoriaComercial {
  if (categoria === "trofeus") return "trofeu";
  if (categoria === "placas") return "placa";
  return "caixa";
}

// ── 1. buscar_contexto_da_conversa (READ) ──────────────────────────────────

/**
 * FASE 3.5G — vazio de propósito: `conversationId` nunca é mais um
 * argumento do modelo (sempre `TrustedExecutionContext.conversationId`,
 * resolvido pelo backend). Esta ferramenta não tem NENHUM dado comercial
 * a interpretar — só lê o estado da conversa já identificada pelo
 * contexto confiável.
 */
export type BuscarContextoInput = Record<string, never>;

export interface BuscarContextoOutput {
  conversationId: string;
  catalogDraft: {
    resolutionType: string | null;
    qualificationStatus: string | null;
    matchedProductId: string | null;
    category: string | null;
    missingFields: string[];
    promovido: boolean;
  } | null;
  technicalBriefing: {
    categoriaComercial: CategoriaComercial | null;
    qualificationGaps: string[];
    nextField: string | null;
  } | null;
}

function validateBuscarContextoInput(raw: unknown): BuscarContextoInput {
  const obj = assertPlainObject(raw, "buscar_contexto_da_conversa");
  assertOnlyKnownKeys(obj, [], "buscar_contexto_da_conversa");
  return {};
}

async function executeBuscarContexto(_input: BuscarContextoInput, context: TrustedExecutionContext): Promise<BuscarContextoOutput> {
  const draft = await loadCatalogDraft(context.conversationId);
  const briefing = await loadTechnicalBriefing(context.conversationId);

  const gaps = briefing.categoriaComercial ? computeQualificationGaps(briefing) : null;

  return {
    conversationId: context.conversationId,
    catalogDraft: draft
      ? {
          resolutionType: draft.resolutionType ?? null,
          qualificationStatus: draft.qualificationStatus ?? null,
          matchedProductId: draft.matchedProductId ?? null,
          category: draft.category ?? null,
          missingFields: draft.missingFields ?? [],
          promovido: !!draft.promovido,
        }
      : null,
    technicalBriefing: gaps
      ? { categoriaComercial: gaps.category, qualificationGaps: gaps.missingQualificationFields, nextField: gaps.nextField }
      : null,
  };
}

// ── 2. consultar_catalogo (READ) ───────────────────────────────────────────

export interface ConsultarCatalogoInput {
  categoria: string;
}

export interface ConsultarCatalogoOutput {
  categoria: string;
  disponivel: boolean;
  catalogKnown: boolean;
  sendable: boolean;
  urlCatalogo: string | null;
  tipo: "produto_pronto" | "referencia" | "nenhum";
  grupos: Array<{ catalogGroupId: string; nome: string; operationallyMapped: boolean }>;
}

function validateConsultarCatalogoInput(raw: unknown): ConsultarCatalogoInput {
  const obj = assertPlainObject(raw, "consultar_catalogo");
  assertOnlyKnownKeys(obj, ["categoria"], "consultar_catalogo");
  return { categoria: reqString(obj.categoria, "categoria") };
}

async function executeConsultarCatalogo(input: ConsultarCatalogoInput, _context: TrustedExecutionContext): Promise<ConsultarCatalogoOutput> {
  const config = await getActiveCatalogConfig(input.categoria);
  if (config) {
    const disponibilidade = buildCatalogAvailabilityPayload(config, new Date());
    const grupos = catalogGroupsFromConfig(config).map((g) => ({ catalogGroupId: g.catalogGroupId, nome: g.nome, operationallyMapped: true }));
    return { categoria: input.categoria, disponivel: grupos.length > 0, tipo: "produto_pronto", ...disponibilidade, grupos };
  }

  const comercial = await getActiveCatalogComercialConfig(input.categoria);
  if (comercial) {
    const disponibilidade = buildCatalogAvailabilityPayload(comercial, new Date());
    return { categoria: input.categoria, disponivel: true, tipo: "referencia", ...disponibilidade, grupos: [] };
  }

  // Nunca inventa catálogo ausente — resposta explícita de "não encontrado".
  return { categoria: input.categoria, disponivel: false, tipo: "nenhum", catalogKnown: false, sendable: false, urlCatalogo: null, grupos: [] };
}

// ── 3. atualizar_qualificacao (WRITE / EXTERNAL_EFFECT conforme o caminho) ──

export interface AtualizarQualificacaoInput {
  categoria: string | null;
  explicitSkuOrProductId: string | null;
  groupNameOrAlias: string | null;
  quantity: number | null;
  customDimensions: { larguraCm: number; alturaCm: number; profundidadeCm?: number | null } | null;
  /**
   * Sinal EXTRAÍDO pelo LLM (nunca uma decisão) — "o cliente pediu
   * personalizado explicitamente / rejeitou o catálogo". Categorias que
   * nunca têm SKU Vitre (troféu, placa) são roteadas para personalizado
   * de forma determinística pelo próprio backend (ver
   * `forceCustomForCategory`), independentemente deste campo — ele só
   * importa para categorias que TÊM catálogo (ex.: caixas) e o cliente
   * mesmo assim quer fugir do padrão.
   */
  customerExplicitlyRequestsCustom: boolean;
  /**
   * FASE 3.6H.4 — achado real (auditoria do Piloto 02): sinal EXTRAÍDO
   * pelo LLM (nunca uma decisão) para o caso INVERSO — o cliente, que já
   * estava no fluxo personalizado, disse explicitamente que mudou de
   * ideia e prefere um produto de catálogo agora (ex.: "na verdade,
   * prefiro escolher uma caixa pronta do catálogo"). Nunca inferido da
   * simples ausência de `customerExplicitlyRequestsCustom` nesta
   * chamada — isso é só "o cliente não repetiu o pedido de
   * personalização", não "o cliente mudou de ideia" (ver
   * catalog_draft.ts::mergeSignalsIntoDraft). Mencionar um grupo/modelo
   * real do catálogo já basta por si só para retomar o catálogo — este
   * campo só cobre quando o cliente pede isso SEM citar nenhum modelo
   * específico.
   */
  customerExplicitlyRequestsCatalogInstead: boolean;
  /**
   * Etapa 7E (2026-10-26) — achado real: `categoriaComercial` era
   * travada no primeiro valor (nunca mudava depois), mas `productId`/
   * `dimensions`/demais campos técnicos desta MESMA chamada continuavam
   * sendo aplicados mesmo quando pertenciam a uma categoria DIFERENTE da
   * já confirmada — um cliente que mudava de ideia (ex.: "na verdade,
   * prefiro uma caixa") produzia um briefing inconsistente
   * (categoriaComercial antiga + productId/dimensões da categoria nova).
   * Sinal EXTRAÍDO pelo LLM (nunca uma decisão): true SÓ quando o
   * cliente pede EXPLICITAMENTE para substituir o produto/categoria já
   * em qualificação (nunca para uma simples menção comparativa, desejo
   * de um SEGUNDO produto, ou intenção ambígua — ver `handoff_detector.ts`/
   * este mesmo padrão de "o LLM reporta, o backend decide" já usado por
   * `customerExplicitlyRequestsCustom`/`customerExplicitlyRequestsCatalogInstead`
   * acima). Quando `false`/ausente e a categoria desta chamada diverge
   * da já confirmada, o backend NUNCA troca a categoria nem aplica os
   * dados técnicos desta chamada — ver `productCategoryConflict` no
   * output.
   */
  customerExplicitlyRequestsProductChange: boolean;
  categoryQualificationSignals: CategoryQualificationSignals | null;
  /**
   * Fase 3.6G.1 — primeiro nome que o CLIENTE informou explicitamente
   * nesta mensagem (nunca um nome que a Valéria "lembra" de um turno
   * anterior — isso já está persistido no atendimento). Sinal EXTRAÍDO
   * pelo LLM, nunca uma decisão: a validade (genérico/duvidoso) e a
   * prioridade de fontes são sempre decididas pelo backend
   * (meta_name_identification.ts), nunca aqui.
   */
  clientStatedFirstName: string | null;
  /**
   * Rodada "visão e briefing comercial" (2026-10-28) — observações
   * visuais EXTRAÍDAS pelo LLM ao analisar uma fotografia enviada pelo
   * cliente nesta mensagem (nunca de memória, nunca de turnos sem
   * imagem). SEMPRE inferência, nunca dado confirmado — nunca gravado em
   * `CatalogDraft`/`mergeSignalsIntoDraft` (que são exclusivos de dados
   * CONFIRMADOS pelo cliente, motor maduro e delicado, nunca
   * reaproveitado para isto) — persistido isolado, em
   * `valeria_meta_image_intake` (meta_image_intake.ts), até um vendedor
   * validar. `null`/ausente no caminho normal (turno sem imagem).
   */
  visualObservations: string[] | null;
}

export interface AtualizarQualificacaoOutput {
  qualificationStatus: string;
  nextAction: string;
  questionContext: Record<string, unknown>;
  /**
   * Etapa 7E (2026-10-26) — `null` no caminho normal (nenhum conflito).
   * Presente só quando esta chamada mencionou uma categoria DIFERENTE da
   * já confirmada SEM `customerExplicitlyRequestsProductChange:true` —
   * nem a categoria nem nenhum dado técnico desta chamada foram
   * aplicados (nunca decidido sozinho); quem chama (LLM real ou o
   * cliente de teste roteirizado) deve pedir esclarecimento explícito ao
   * cliente antes de tentar de novo.
   */
  productCategoryConflict: { categoriaAtual: CategoriaComercial; categoriaSolicitada: CategoriaComercial } | null;
  catalogDraftCreated: boolean;
  quoteReviewCreated: boolean;
  productMappingReviewRequested: boolean;
  unsupportedHandoffRequested: boolean;
  /**
   * Rodada "corrigir confirmação ao cliente no handoff humano"
   * (2026-12-04) — true SÓ quando ESTA chamada acionou de fato o handoff
   * MATERIAL_NOT_FOUND e transicionou `modoAtendimento` para "humano"
   * (nunca na ramificação idempotente de um handoff já existente). Flui
   * para `BrainTurnToolCallTrace.resultData` (nenhum canal novo) —
   * `meta_webhook.ts` usa isto para decidir se existe uma confirmação
   * específica deste turno a enviar.
   */
  materialNotFoundHandoffNewlyTriggered: boolean;
  /** Presente só quando `materialNotFoundHandoffNewlyTriggered===true` — o texto do material exatamente como o cliente pediu (nunca um substituto). */
  materialNotFoundHandoffMaterialText: string | null;
  /** Presente só quando `materialNotFoundHandoffNewlyTriggered===true` — chave determinística para `claimHandoffConfirmationSend` (meta_conversation_adapter.ts), consumida por `meta_webhook.ts`. */
  materialNotFoundHandoffKey: string | null;
  /** true quando o personalizado (caixa/troféu/placa) está totalmente qualificado nesta chamada (ver customQuoteDraftCreated/customQuoteHandoffRequested para o que foi feito com isso). */
  customBriefingReady: boolean;
  /** Fase 3.6D — true quando um rascunho de orçamento personalizado (status "pre_orc_valeria") foi preparado nesta chamada ou em uma anterior — NUNCA um preço, nunca comunicado como final ao cliente. */
  customQuoteDraftCreated: boolean;
  /** Fase 3.6D — true quando o personalizado foi encaminhado para revisão humana (troféu sempre; caixa/placa sem elegibilidade automática ou sem identidade de cliente confirmada). */
  customQuoteHandoffRequested: boolean;
  /**
   * Fase 3.6G.1 — estado de identificação por nome deste atendimento,
   * sempre que a identidade pôde ser resolvida nesta chamada (nunca
   * inventado — `null` quando a resolução falhou, ex.: ambiente
   * indeterminado). O LLM nunca decide isto, só verbaliza.
   */
  nameIdentification: { firstName: string | null; origem: string; nivelConfianca: string; jaPerguntado: boolean; informadoEspontaneamente: boolean; conflictingConversationName: string | null } | null;
  /** Fase 3.6G.1 — true SÓ nesta chamada específica, quando o backend decidiu que é um bom momento para a Valéria sugerir "Como posso te chamar?" — nunca mais que uma vez por atendimento (ver meta_name_identification.ts::shouldSuggestAskName). Nunca bloqueia nextAction comercial. */
  suggestAskName: boolean;
  /**
   * Fase 3.7F, seção 6 — observabilidade do `confirmed_field_guard.ts`
   * desta chamada: quais campos comerciais o patch tentou tocar, quais
   * foram aceitos e quais foram rejeitados (com o motivo). `null` quando
   * esta chamada não tentou tocar nenhum campo sob proteção (nada a
   * relatar). Flui automaticamente para `BrainTurnToolCallTrace.resultData`
   * (meta_brain_llm.ts) — nenhum canal novo, reaproveita o rastro já
   * existente, nunca inclui credencial/segredo (só nomes de campo e
   * valores comerciais, os mesmos já presentes nos `arguments` da
   * própria chamada).
   */
  fieldGuardReport: { camposPropostos: string[]; camposAceitos: string[]; camposRejeitados: Array<{ campo: string; motivo: string }> } | null;
}

function validateAtualizarQualificacaoInput(raw: unknown): AtualizarQualificacaoInput {
  const obj = assertPlainObject(raw, "atualizar_qualificacao");
  assertOnlyKnownKeys(
    obj,
    [
      "categoria",
      "explicitSkuOrProductId",
      "groupNameOrAlias",
      "quantity",
      "customDimensions",
      "customerExplicitlyRequestsCustom",
      "customerExplicitlyRequestsCatalogInstead",
      "customerExplicitlyRequestsProductChange",
      "categoryQualificationSignals",
      "clientStatedFirstName",
      "visualObservations",
    ],
    "atualizar_qualificacao"
  );
  let customDimensions: AtualizarQualificacaoInput["customDimensions"] = null;
  if (obj.customDimensions !== undefined && obj.customDimensions !== null) {
    const cd = assertPlainObject(obj.customDimensions, "customDimensions");
    assertOnlyKnownKeys(cd, ["larguraCm", "alturaCm", "profundidadeCm"], "customDimensions");
    const larguraCm = optPositiveNumber(cd.larguraCm, "customDimensions.larguraCm");
    const alturaCm = optPositiveNumber(cd.alturaCm, "customDimensions.alturaCm");
    if (larguraCm == null || alturaCm == null) throw new ToolValidationError("customDimensions: larguraCm e alturaCm são obrigatórios quando o objeto é informado.");
    customDimensions = { larguraCm, alturaCm, profundidadeCm: optPositiveNumber(cd.profundidadeCm, "customDimensions.profundidadeCm") };
  }
  return {
    categoria: optString(obj.categoria, "categoria"),
    explicitSkuOrProductId: optString(obj.explicitSkuOrProductId, "explicitSkuOrProductId"),
    groupNameOrAlias: optString(obj.groupNameOrAlias, "groupNameOrAlias"),
    quantity: optPositiveNumber(obj.quantity, "quantity"),
    customDimensions,
    customerExplicitlyRequestsCustom: optBoolean(obj.customerExplicitlyRequestsCustom, "customerExplicitlyRequestsCustom") === true,
    customerExplicitlyRequestsCatalogInstead: optBoolean(obj.customerExplicitlyRequestsCatalogInstead, "customerExplicitlyRequestsCatalogInstead") === true,
    customerExplicitlyRequestsProductChange: optBoolean(obj.customerExplicitlyRequestsProductChange, "customerExplicitlyRequestsProductChange") === true,
    categoryQualificationSignals: parseCategorySignals(obj.categoryQualificationSignals, "categoryQualificationSignals"),
    clientStatedFirstName: optString(obj.clientStatedFirstName, "clientStatedFirstName"),
    visualObservations: optStringArray(obj.visualObservations, "visualObservations"),
  };
}

/** Categorias que nunca têm SKU Vitre — roteadas para personalizado de forma determinística, nunca dependendo só do LLM reportar a intenção certa. */
function forceCustomForCategory(categoria: string | null): boolean {
  return categoria === "trofeus" || categoria === "placas";
}

/**
 * Fase 3.6D — ACHADO REAL (achava-se que não era necessário até esta
 * fase): o caminho Meta sempre mandava `receitaProductId: null` para
 * `buildCustomTechnicalBriefingPatch`, então `TechnicalBriefing.productId`
 * nunca era setado para o personalizado — `computeTechnicalReadiness`
 * SEMPRE reportava "productId" faltando, então nenhum cálculo automático
 * de caixa personalizada jamais teria sido alcançável, mesmo com todos os
 * outros campos completos. Mesma constante EXATA já usada pelo pipeline
 * V1/V2 (`catalog_tools.ts::CATEGORIA_PARA_RECEITA` — nunca exportada de
 * lá, por isso duplicada aqui como valor idêntico, nunca um mapeamento
 * novo/presumido): só "caixas" tem receita embutida (`recipes.ts`) hoje.
 * Placas NUNCA tiveram receita mapeada nem no pipeline antigo — não é uma
 * lacuna desta fase, é um limite real e pré-existente do motor
 * (`recipes.ts` não tem geometria de placa) — por isso placa personalizada
 * continua sempre indo para validação humana (nunca inventamos uma
 * receita de placa aqui).
 */
const CATEGORIA_PARA_RECEITA: Record<string, string> = { caixas: "Caixa" };

/**
 * FASE 3.4 — dependências de ESTADO/EFEITO injetáveis (seção 2 do pedido:
 * "refatore apenas o necessário para permitir dois modos de execução").
 * Default = exatamente as mesmas funções que esta função já chamava
 * diretamente antes desta fase — zero mudança de comportamento para o
 * único chamador real (`executeTool`, que nunca passa um segundo
 * argumento). O MODO SOMBRA (`meta_brain_shadow_tools.ts`) é o único lugar
 * que injeta algo diferente — sempre lendo/gravando só a coleção isolada
 * `valeria_meta_brain_shadow_commercial_state` e nunca executando o
 * efeito externo de verdade (`meta_brain_shadow_commercial_effects.ts`).
 */
export interface AtualizarQualificacaoDeps {
  loadCatalogDraft: (conversationId: string) => Promise<CatalogDraft | null>;
  saveCatalogDraft: (draft: CatalogDraft) => Promise<void>;
  markCatalogDraftPromoted: (conversationId: string, tipo: "vitre_rascunho" | "technical_briefing" | "product_mapping_review" | "unsupported_handoff" | "custom_quote_draft" | "custom_trofeu_handoff" | "material_not_found_handoff", id: string) => Promise<void>;
  loadTechnicalBriefing: (conversationId: string) => Promise<TechnicalBriefing>;
  saveTechnicalBriefing: (conversationId: string, b: TechnicalBriefing) => Promise<void>;
  executeReadyCatalogDraftSideEffects: (input: CommercialSideEffectInput) => Promise<CommercialSideEffectResult>;
  requestQuoteReview: (input: RequestQuoteReviewInput) => Promise<RequestQuoteReviewResult>;
  /**
   * FASE 3.6B — resolve o `atendimentoId` REAL (nunca o `conversationId`
   * da Meta) antes de qualquer chamada de `requestQuoteReview` para
   * REQUEST_PRODUCT_MAPPING_REVIEW/UNSUPPORTED_PRODUCT. Sem isso,
   * `atdSolicitarHumanoValeria` receberia um identificador que nunca
   * corresponde a um documento real (ver meta_identity_bridge.ts).
   */
  resolveHandoffIdentity: (context: TrustedExecutionContext) => Promise<HandoffIdentityResolution>;
  /**
   * FASE 3.6D — prepara (quando elegível) ou encaminha para revisão
   * humana (quando não) o orçamento personalizado final —
   * meta_custom_quote_orchestrator.ts, que reaproveita
   * action_executor.ts/quote_core.ts/pricing.ts sem reimplementar nada.
   */
  prepareCustomQuote: (context: TrustedExecutionContext, briefing: TechnicalBriefing, category: CategoriaComercial, opts: { isTest: boolean }) => Promise<CustomQuoteResult>;
  /**
   * FASE 3.6G.1 — resolve/garante a identidade real (reaproveita
   * `resolveHandoffIdentity`, mesma ponte) e atualiza o estado de
   * identificação por nome deste atendimento. Nunca cria cliente, nunca
   * altera `erp_vr/clientes` — só o campo `nome*` do atendimento.
   */
  recordNameSignal: (
    atendimentoId: string,
    opts: { conversationStatedName?: string | null; whatsappDisplayName?: string | null; erpConfirmedName?: string | null }
  ) => Promise<NameSignalResult>;
  /**
   * FASE 3.7B — projeta o `TechnicalBriefing` já mesclado para o painel
   * de briefing que a aba Atendimentos do ERP já lê
   * (`valeria_briefings/{atendimentoId}`, mesmo documento do briefing
   * conversacional legado — nunca um sistema novo). `atendimentoId` é
   * responsabilidade do CHAMADOR resolver (sempre via
   * `atendimentoIdForMeta`, determinístico server-side, nunca do LLM).
   * No modo sombra, é sempre um no-op (nunca toca o painel real).
   */
  projectTechnicalBriefingToPainel: (atendimentoId: string, b: TechnicalBriefing, extra: TechnicalBriefingPainelExtra) => Promise<void>;
  /** FASE 3.7C — fallback ÚNICO (nunca um loop) quando a projeção acima falha — ver technical_briefing_store.ts. */
  reconcileTechnicalBriefingProjection: (atendimentoId: string, conversationId: string, extra: TechnicalBriefingPainelExtra) => Promise<{ ok: true } | { ok: false; erro: string }>;
  /** FASE 3.7C — registra, no próprio painel, que a sincronização falhou (mesmo depois da reconciliação) — nunca lança, nunca retry em loop. */
  markTechnicalBriefingPainelSyncFailure: (atendimentoId: string, erro: string) => Promise<void>;
  /**
   * Rodada "fechar o fluxo de material não cadastrado" (2026-12-04) —
   * mesmo mecanismo JÁ usado por `persistHumanEchoHomolog` para bloquear
   * a IA (checado em `meta_brain_llm.ts::handleInboundEventWithTrace`,
   * `evt.conversationState.modoAtendimento === "humano"`), nunca um
   * segundo mecanismo de bloqueio. Chamado junto com `requestQuoteReview`
   * quando um material explicitamente pedido não resolve a nenhum
   * material real do catálogo.
   */
  setModoAtendimentoHomolog: (phoneNumberId: string, from: string, modo: "ia" | "humano") => Promise<void>;
  /**
   * Rodada "corrigir confirmação ao cliente no handoff humano"
   * (2026-12-04) — ÚNICA via de transição para "humano" usada pelo
   * handoff MATERIAL_NOT_FOUND (nunca mais `setModoAtendimentoHomolog`
   * para este motivo específico): agenda, atomicamente com o bloqueio da
   * IA, a confirmação que `meta_webhook.ts` vai tentar enviar — nunca uma
   * liberação geral de envio em modo humano. Ver
   * `meta_conversation_adapter.ts::setModoAtendimentoHumanoComHandoffPendente`.
   */
  setModoAtendimentoHumanoComHandoffPendente: (phoneNumberId: string, from: string, handoffKey: string, confirmationText: string) => Promise<{ triggered: boolean }>;
  /**
   * FASE 3.7D — opcional de propósito (ver `TrustedExecutionContext.briefingEventSeq`):
   * só é chamado quando o chamador forneceu uma sequência de recebimento
   * real. Ausente (`undefined`) preserva o merge simples de sempre —
   * nenhuma mudança de comportamento para quem não optar por isto.
   */
  applyTechnicalBriefingPatchOrdered?: (conversationId: string, patch: Partial<TechnicalBriefing>, eventSeq: number) => Promise<ApplyBriefingPatchOutcome>;
}

export const REAL_ATUALIZAR_QUALIFICACAO_DEPS: AtualizarQualificacaoDeps = {
  loadCatalogDraft,
  saveCatalogDraft,
  markCatalogDraftPromoted,
  loadTechnicalBriefing,
  saveTechnicalBriefing,
  executeReadyCatalogDraftSideEffects,
  requestQuoteReview,
  resolveHandoffIdentity: resolveAtendimentoIdForHandoff,
  prepareCustomQuote,
  recordNameSignal,
  projectTechnicalBriefingToPainel: projectTechnicalBriefingToAtendimentoPainel,
  reconcileTechnicalBriefingProjection,
  markTechnicalBriefingPainelSyncFailure,
  applyTechnicalBriefingPatchOrdered,
  setModoAtendimentoHomolog,
  setModoAtendimentoHumanoComHandoffPendente,
};

/**
 * Texto FIXO determinado pelo backend (rodada "corrigir confirmação ao
 * cliente no handoff humano", 2026-12-04) — nunca uma chamada nova ao
 * GPT, nunca inventa preço/prazo/disponibilidade, nunca cita material
 * sintético/de teste. Preserva literalmente o material que o cliente
 * pediu (nunca "MDF" ou qualquer substituto).
 */
export function buildMaterialNotFoundConfirmationText(materialSolicitado: string): string {
  return `Recebi seu pedido envolvendo "${materialSolicitado}". Vou encaminhar os detalhes à nossa equipe para confirmar a disponibilidade e preparar o orçamento.`;
}

/**
 * Achado real das Etapas 5AF/5AG (2026-10-23): um atendimento real com
 * `isTeste:true` produzia rascunhos (`valeria_catalog_drafts`) com
 * `isTest:false` — `emptyCatalogDraft` era chamado aqui com `false`
 * hardcoded, nunca derivado de nada. Mesma disciplina já estabelecida em
 * `vitre_draft_writer.ts::deriveIsTest` (Fase E.1.2): isTest NUNCA é
 * inferido de nome/padrão de texto, nunca aceito de um argumento do
 * LLM/payload do cliente — só da flag explícita do atendimento REAL já
 * persistido. Nunca reaproveita `vitre_draft_writer.ts::deriveIsTest`
 * diretamente (aquela função é keyed por `conversationId`, correto para
 * o pipeline V1/V2 onde `conversationId` já É o `atendimentoId` — mas
 * incorreto aqui: no pipeline Meta, `conversationId` nunca inclui o
 * prefixo `"meta_"` nem `organizationId`, então buscaria um documento
 * que nunca existe e sempre devolveria `false`, mesmo para um
 * atendimento real `isTeste:true`). Por isso recebe o `atendimentoId`
 * REAL já resolvido pelo chamador (`identityForName`/`resolveHandoffIdentity`
 * — a MESMA ponte de identidade, nunca uma segunda resolução paralela).
 * Leitura best-effort, fail-closed: identidade não resolvida ou erro de
 * leitura NUNCA fabrica `true`, sempre cai para `false`.
 */
async function deriveIsTestDoAtendimentoMetaReal(atendimentoId: string | null): Promise<boolean> {
  if (!atendimentoId) return false;
  try {
    const snap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
    return snap.exists && snap.data()?.isTeste === true;
  } catch (e) {
    console.error("[meta_brain_tools] falha ao derivar isTest do atendimento real:", (e as Error).message);
    return false;
  }
}

export async function executeAtualizarQualificacao(
  input: AtualizarQualificacaoInput,
  context: TrustedExecutionContext,
  deps: AtualizarQualificacaoDeps = REAL_ATUALIZAR_QUALIFICACAO_DEPS
): Promise<AtualizarQualificacaoOutput> {
  // Rodada "visão e briefing comercial" (2026-10-28) — isolado de
  // propósito: NUNCA grava em CatalogDraft (fields/fieldSources, motor
  // maduro exclusivo de dados CONFIRMADOS pelo cliente) — só anexa ao
  // registro de intake da própria foto, para revisão humana. Best-effort
  // (meta_image_intake.ts::attachVisualObservations nunca lança); nunca
  // bloqueia nem atrasa o resto desta chamada.
  if (input.visualObservations && input.visualObservations.length > 0) {
    const { attachVisualObservations } = await import("./meta_image_intake");
    await attachVisualObservations(context.conversationId, input.visualObservations);
  }

  // Fase 3.6G.1 — identificação por nome: resolvida em TODA chamada
  // (nunca só nos ramos de handoff/orçamento), porque é conversa-level,
  // não produto-específica. Reaproveita a MESMA ponte de identidade
  // (idempotente — nunca cria um segundo atendimento). Fail-closed:
  // quando a identidade não resolve (ambiente indeterminado), o campo
  // sai `null` no output — nunca inventado.
  let nameIdentification: AtualizarQualificacaoOutput["nameIdentification"] = null;
  let suggestAskName = false;
  const identityForName = await deps.resolveHandoffIdentity(context);
  if (identityForName.ok) {
    const nameResult = await deps.recordNameSignal(identityForName.atendimentoId, {
      conversationStatedName: input.clientStatedFirstName,
      whatsappDisplayName: context.profileName ?? null,
    });
    if (nameResult.ok) {
      nameIdentification = {
        firstName: nameResult.state.firstName,
        origem: nameResult.state.origem,
        nivelConfianca: nameResult.state.nivelConfianca,
        jaPerguntado: nameResult.state.jaPerguntado,
        informadoEspontaneamente: nameResult.state.informadoEspontaneamente,
        conflictingConversationName: nameResult.state.conflictingConversationName,
      };
      suggestAskName = nameResult.suggestAskNameNow;
    }
  }

  const draftCarregado = await deps.loadCatalogDraft(context.conversationId);
  // Rodada "corrigir contexto temporal + verificar qualificação
  // persistida" (2026-12-03) — achado real: filtrar o HISTÓRICO de
  // mensagens (trimToActiveSession) não bastava sozinho — um
  // CatalogDraft (categoria/dimensões/material já "confirmados" numa
  // sessão de semanas atrás) continuava sendo carregado e mesclado como
  // se fosse do atendimento ATUAL, mesmo com o histórico de mensagens já
  // corrigido. Mesma janela de 24h, mesmo motivo: um draft não
  // promovido, parado por mais tempo que isso, pertence a uma sessão
  // encerrada — nunca reutilizado para qualificar um pedido novo. O
  // documento ANTIGO nunca é apagado (histórico/auditoria preservados);
  // só não é mais a base da conversa atual — a próxima gravação
  // (`saveCatalogDraft`, mesmo `conversationId`) sobrescreve o
  // documento, exatamente como já acontecia para qualquer edição normal
  // de draft (nunca um documento permanente — ver catalog_draft.ts).
  const draftEstaveis = draftCarregado && Date.now() - draftCarregado.updatedAt <= SESSION_INACTIVITY_MS ? draftCarregado : null;
  const draftAtual =
    draftEstaveis ??
    emptyCatalogDraft(
      context.conversationId,
      draftCarregado?.atendimentoId ?? null,
      draftCarregado?.isTest ?? (await deriveIsTestDoAtendimentoMetaReal(identityForName.ok ? identityForName.atendimentoId : null))
    );

  const categoria = input.categoria || draftAtual.category || null;
  const configs = categoria ? [await getActiveCatalogConfig(categoria)].filter((c): c is NonNullable<typeof c> => !!c) : await getAllActiveCatalogConfigs();
  const groups: CatalogGroup[] = configs.flatMap((c) => catalogGroupsFromConfig(c));

  // FASE 3.6H.2 — achado real (Piloto 01): dado real para `ASK_MODEL`
  // (ver qualification_engine.ts::NextActionContext.availableModelNames).
  // Nunca inclui um grupo sem nenhum tamanho operacionalmente mapeado
  // (CATALOG_KNOWN_NO_OPERATIONAL_MATCH — "modelo conhecido do catálogo
  // comercial, mas sem produto vendável ainda" — apresentá-lo como opção
  // disponível enganaria o cliente). `categoria` só é null quando ainda
  // não identificada — nesse caso NUNCA sugerimos nomes de categoria
  // nenhuma (evita misturar modelos de categorias diferentes).
  const availableModelNames: string[] | null = categoria
    ? Array.from(new Set(groups.filter((g) => g.categoria === categoria && g.tamanhos.length > 0).map((g) => g.nome))).slice(0, 10)
    : null;

  const signals: ResolutionSignals = {
    categoria,
    explicitSkuOrProductId: input.explicitSkuOrProductId,
    groupNameOrAlias: input.groupNameOrAlias,
    catalogSizeLabel: null,
    exactDimensionsCm: input.customDimensions
      ? { largura: input.customDimensions.larguraCm, altura: input.customDimensions.alturaCm, profundidade: input.customDimensions.profundidadeCm ?? null }
      : null,
    vagueSizeHintCm: null,
    // Determinístico primeiro (categorias sem SKU Vitre), sinal do LLM só como complemento para categorias que TÊM catálogo.
    customerExplicitlyRequestsCustom: forceCustomForCategory(categoria) || input.customerExplicitlyRequestsCustom,
    contextCatalogGroupId: draftAtual.baseCatalogGroupId || draftAtual.catalogGroupId || null,
    contextMatchedProductId: draftAtual.matchedProductId || draftAtual.baseProductId || null,
    contextMatchedProductSku: draftAtual.matchedProductSku || draftAtual.baseProductSku || null,
    clientConfirmedSuggestedOption: false,
    personalization: undefined,
  };

  let resolution: ResolutionResult = resolveProductMatch(signals, groups);
  let matchedProductName: string | null = null;

  // SEGURANÇA — nunca aceita productId do caller sem revalidar contra o Firestore real.
  if (resolution.matchedProductId) {
    const group = findGroupOf(groups, resolution.catalogGroupId);
    const produto = await loadVitreProduct(resolution.matchedProductId);
    const validation = validateMatchedProduct(resolution.matchedProductId, group, produto);
    if (!validation.valid) {
      resolution = { ...resolution, resolutionType: "AMBIGUOUS", matchedProductId: null, matchedProductSku: null, clientConfirmed: false, matchConfidence: 0, reasonCode: `REJECTED_${validation.reasonCode}` };
    } else {
      matchedProductName = produto!.nome || null;
    }
  }

  const fieldUpdate: FieldUpdate = { category: categoria, quantity: input.quantity, customDimensions: input.customDimensions, personalization: undefined, desiredDeadline: null, deliveryData: null };
  const draftAtualizado = mergeSignalsIntoDraft(draftAtual, resolution, fieldUpdate, "CUSTOMER", {
    customerExplicitlyRequestsCatalogInstead: input.customerExplicitlyRequestsCatalogInstead,
    // Etapa 8D — ativa a proteção contra sobrescrita de quantity já
    // confirmado por um sinal fraco (ver MergeSignalsOptions.currentMessageText).
    currentMessageText: context.currentMessageText ?? null,
  });
  const qualification = computeQualificationState(draftAtualizado);
  draftAtualizado.qualificationStatus = qualification.qualificationStatus;
  draftAtualizado.missingFields = qualification.missingFields;
  await deps.saveCatalogDraft(draftAtualizado);

  const persistence: QualificationPersistence = {
    qualificationUpdated: true,
    technicalBriefingUpdated: false,
    catalogDraftCreated: false,
    quoteReviewCreated: false,
    productMappingReviewRequested: false,
    unsupportedHandoffRequested: false,
    customQuoteDraftCreated: false,
    customQuoteHandoffRequested: false,
    customQuoteSpecChangedAfterReview: false,
    materialNotFoundHandoffRequested: false,
    materialNotFoundHandoffNewlyTriggered: false,
  };
  // Rodada "corrigir confirmação ao cliente no handoff humano" — declarado
  // fora do bloco condicional para poder ser exposto no output desta
  // chamada mesmo sem reestruturar o restante da função.
  let materialNotFoundHandoffKeyForOutput: string | null = null;

  // ACHADO REAL (rodada "último teste integrado", 2026-10-28) — teste de
  // atendimento misto via webhook real reproduziu: um cliente que pede
  // primeiro um personalizado (promove este MESMO CatalogDraft para
  // "custom_quote_draft", linha ~1295) nunca mais consegue um rascunho
  // Vitre de catálogo na mesma conversa — o gate abaixo usava
  // `!draftAtualizado.promovido` sozinho, que também fica `true` para uma
  // promoção do lado PERSONALIZADO, bloqueando silenciosamente (sem
  // nenhum log de erro) qualquer tentativa de catálogo depois dela. As
  // duas modalidades usam o MESMO documento (`CatalogDraft`, chaveado por
  // conversationId) mas são, por design, INDEPENDENTES (ver pedido
  // explícito de "atendimento misto") — só uma promoção do lado
  // CATÁLOGO (vitre_rascunho/product_mapping_review/unsupported_handoff)
  // deve bloquear uma nova tentativa de catálogo; uma promoção do lado
  // personalizado nunca deveria.
  const catalogSidePromovido =
    draftAtualizado.promovido === true &&
    draftAtualizado.promovidoParaTipo !== "custom_quote_draft" &&
    draftAtualizado.promovidoParaTipo !== "custom_trofeu_handoff";

  if (qualification.qualificationStatus === "READY_CATALOG_DRAFT" && !catalogSidePromovido) {
    // ÚNICO ponto que cria orçamento real (commercial_quote_orchestrator.ts)
    // — nunca reimplementado aqui, mesmo helper usado pelo active pilot.
    // Nota (Fase 3.4): `markCatalogDraftPromoted` para "vitre_rascunho" é
    // responsabilidade da PRÓPRIA `executeReadyCatalogDraftSideEffects`
    // real (ver commercial_quote_orchestrator.ts) — nunca duplicado aqui.
    // O descritor sombra (`describeReadyCatalogDraftEffectsForShadow`) não
    // marca o draft simulado como promovido; um turno sombra repetido
    // simplesmente redescreve o mesmo efeito de novo — sempre seguro,
    // nunca executa nada de verdade de qualquer forma.
    const sideEffect = await deps.executeReadyCatalogDraftSideEffects({
      conversationId: context.conversationId,
      organizationId: context.organizationId,
      channelPhone: context.from,
      catalogGroups: groups,
      draft: draftAtualizado,
    });
    persistence.catalogDraftCreated = sideEffect.draftCreated || sideEffect.alreadyExisted;
    persistence.quoteReviewCreated = sideEffect.handoffRequested;
  } else if (qualification.qualificationStatus === "READY_FOR_PRODUCT_MAPPING_REVIEW" && !catalogSidePromovido) {
    // FASE 3.6B — nunca envia context.conversationId (Meta) direto para
    // atdSolicitarHumanoValeria: resolve primeiro o atendimentoId real.
    const identity = await deps.resolveHandoffIdentity(context);
    if (identity.ok) {
      const result = await deps.requestQuoteReview({ conversationId: identity.atendimentoId, organizationId: identity.organizationId, motivo: "PRODUCT_MAPPING_REQUIRED", requestId: `meta_brain_product_mapping_${identity.atendimentoId}` });
      persistence.productMappingReviewRequested = result.ok || result.jaSolicitado;
    } else {
      console.warn(`[meta_brain_tools] handoff PRODUCT_MAPPING_REQUIRED bloqueado — identidade não resolvida (${identity.reason}).`);
    }
    await deps.markCatalogDraftPromoted(context.conversationId, "product_mapping_review", draftAtualizado.catalogGroupId || "sem_grupo");
  } else if (qualification.qualificationStatus === "UNSUPPORTED" && !catalogSidePromovido) {
    const identity = await deps.resolveHandoffIdentity(context);
    if (identity.ok) {
      const result = await deps.requestQuoteReview({ conversationId: identity.atendimentoId, organizationId: identity.organizationId, motivo: "UNSUPPORTED_PRODUCT", requestId: `meta_brain_unsupported_${identity.atendimentoId}` });
      persistence.unsupportedHandoffRequested = result.ok || result.jaSolicitado;
    } else {
      console.warn(`[meta_brain_tools] handoff UNSUPPORTED_PRODUCT bloqueado — identidade não resolvida (${identity.reason}).`);
    }
    await deps.markCatalogDraftPromoted(context.conversationId, "unsupported_handoff", categoria || "categoria_desconhecida");
  } else if (catalogSidePromovido) {
    if (draftAtualizado.promovidoParaTipo === "vitre_rascunho") { persistence.catalogDraftCreated = true; persistence.quoteReviewCreated = true; }
    else if (draftAtualizado.promovidoParaTipo === "product_mapping_review") persistence.productMappingReviewRequested = true;
    else if (draftAtualizado.promovidoParaTipo === "unsupported_handoff") persistence.unsupportedHandoffRequested = true;
  }

  let technicalNextField: string | null = null;
  let technicalCategoryAtual: CategoriaComercial | null = null;
  // ETAPA 9B — declarados no escopo EXTERNO (mesmo padrão de
  // technicalNextField/technicalCategoryAtual acima) porque são
  // preenchidos dentro de um bloco interno, mas consumidos só mais
  // adiante, na chamada de computeNextAction já no escopo externo.
  let materialResolutionAttemptedText: string | null = null;
  let availableMaterialNamesForQuestion: string[] | null = null;
  let customBriefingReady = false;
  let fieldGuardReport: AtualizarQualificacaoOutput["fieldGuardReport"] = null;
  let productCategoryConflict: AtualizarQualificacaoOutput["productCategoryConflict"] = null;

  if (qualification.qualificationStatus === "ROUTED_TO_CUSTOM") {
    const groupCustom = findGroupOf(groups, draftAtualizado.baseCatalogGroupId);
    const atual = await deps.loadTechnicalBriefing(context.conversationId);

    // Etapa 7E (2026-10-26) — achado real: antes, `categoriaComercial`
    // era travada no primeiro valor (nunca mudava depois, por desenho —
    // ver mergeTechnicalBriefing), mas `receitaProductId`/`dimensions`/
    // demais campos técnicos desta MESMA chamada continuavam sendo
    // aplicados mesmo quando pertenciam a uma categoria DIFERENTE da já
    // confirmada — produzindo um briefing tecnicamente inconsistente
    // (categoriaComercial antiga + productId/dimensões da categoria
    // nova). Três caminhos, nunca inferidos por regex/heurística própria
    // deste arquivo — sempre a partir do sinal EXTRAÍDO pelo LLM
    // (`customerExplicitlyRequestsProductChange`):
    //  1. Sem categoria já confirmada (1º seed) — comportamento
    //     inalterado.
    //  2. Categoria desta chamada diverge da já confirmada E o sinal
    //     explícito está presente — troca de verdade: categoriaComercial
    //     é atualizada e TODOS os campos específicos da categoria
    //     ANTERIOR são invalidados, SEM EXCEÇÃO — nunca reaproveitados
    //     sem justificativa técnica real. Histórico de mensagens nunca é
    //     tocado, só o briefing técnico.
    //
    //     Achado real da Etapa 7F (2026-10-26), auditoria mais fina:
    //     a versão original desta etapa (7E) preservava `quantity`
    //     incondicionalmente ("quantidade pode fazer sentido para os
    //     dois produtos") — mas isso HERDAVA silenciosamente a
    //     quantidade do produto ANTERIOR quando a mensagem de troca não
    //     reafirmava nenhum número (ex.: "mudei de ideia, quero caixas"
    //     depois de "quero duas placas" acabava com quantity=2 herdado,
    //     nunca pedido de novo). Corrigido: `quantity` agora é
    //     invalidado como qualquer outro campo — só é reaplicado quando
    //     a PRÓPRIA mensagem de troca traz um número novo (mesmo que
    //     coincidentemente igual ao antigo), via `input.quantity` (o
    //     argumento desta chamada específica, nunca o estado acumulado
    //     do rascunho de catálogo — ver `quantityParaPatch` abaixo).
    //  3. Categoria diverge SEM o sinal explícito (comparação, desejo de
    //     um segundo produto, ou intenção ambígua) — a categoria NUNCA
    //     muda e NENHUM dado técnico desta chamada é aplicado (poderia
    //     pertencer ao produto errado) — `productCategoryConflict` no
    //     output sinaliza isso para quem chamou pedir esclarecimento.
    const categoriaJaConfirmada = atual.categoriaComercial ?? null;
    const categoriaSolicitadaNestaChamada = categoria ? categoriaComercialDe(categoria) : null;
    const trocaDeProdutoDivergente = categoriaJaConfirmada != null && categoriaSolicitadaNestaChamada != null && categoriaSolicitadaNestaChamada !== categoriaJaConfirmada;
    const pedeTrocaExplicitaDeProduto = input.customerExplicitlyRequestsProductChange === true;

    let categoriaComercialParaPatch: CategoriaComercial | undefined;
    let resetPatchTrocaDeProduto: Partial<TechnicalBriefing> | null = null;
    let aplicarDadosTecnicosDestaChamada = true;

    if (categoriaJaConfirmada == null) {
      categoriaComercialParaPatch = categoriaComercialDe(categoria);
    } else if (trocaDeProdutoDivergente && pedeTrocaExplicitaDeProduto) {
      categoriaComercialParaPatch = categoriaSolicitadaNestaChamada!;
      resetPatchTrocaDeProduto = {
        productId: null,
        baseCatalogGroupId: null,
        baseProductId: null,
        baseProductSku: null,
        quantity: null, // Etapa 7F — nunca mais um campo preservado por exceção; só volta se a própria mensagem de troca reafirmar um número.
        dimensions: { larguraMm: null, alturaMm: null, profundidadeMm: null },
        thicknessMm: null,
        materialId: null,
        finalidadeUso: null,
        temTampa: null,
        tampaModelo: null,
        modeloReferencia: null,
        arquivoRecebido: null,
        arquivoEhProdutivo: null,
        conteudoDesejado: null,
        temArte: null,
        catalogoReferenciaOferecido: null,
        trofeuTamanhoDesejado: null,
        trofeuPersonalizacaoTexto: null,
        placaAmbiente: null,
        placaNecessitaInstalacao: null,
        adesivo: null,
        adesivoBranco: null,
        solicitacoesNaoSuportadas: null,
        unsupportedComplexityReasonCodes: null,
      };
    } else if (trocaDeProdutoDivergente) {
      categoriaComercialParaPatch = undefined;
      productCategoryConflict = { categoriaAtual: categoriaJaConfirmada, categoriaSolicitada: categoriaSolicitadaNestaChamada! };
      aplicarDadosTecnicosDestaChamada = false; // nunca aplica dado técnico que pode pertencer ao produto errado.
    } else if (pedeTrocaExplicitaDeProduto && categoriaSolicitadaNestaChamada != null && categoriaSolicitadaNestaChamada === categoriaJaConfirmada) {
      // Achado real da Etapa 8E (reprodução direta, cenário "troca dentro
      // da MESMA categoria" — ex.: "Troque por outra placa, agora de
      // MDF, 50x40 cm."): `trocaDeProdutoDivergente` só compara
      // `categoriaComercial`, nunca dispara quando a categoria da troca é
      // IGUAL à já confirmada — então o reset completo acima nunca
      // executava, e `materialId`/`thicknessMm`/`temTampa`/etc. da peça
      // ANTERIOR (ex.: "cfg_0", de um acrílico) sobreviviam silenciosamente
      // para a peça NOVA (ex.: MDF), mesmo com o sinal explícito de troca
      // presente. Mesma disciplina do reset de categoria divergente —
      // categoriaComercial não muda (já é a mesma), mas todo campo
      // técnico específico é invalidado e só reaplicado a partir do que
      // a PRÓPRIA mensagem de troca trouxer (via `input.*`, nunca o
      // estado acumulado do rascunho — mesma razão da nota da Etapa 7F
      // acima).
      categoriaComercialParaPatch = categoriaSolicitadaNestaChamada;
      resetPatchTrocaDeProduto = {
        productId: null,
        baseCatalogGroupId: null,
        baseProductId: null,
        baseProductSku: null,
        quantity: null,
        dimensions: { larguraMm: null, alturaMm: null, profundidadeMm: null },
        thicknessMm: null,
        materialId: null,
        finalidadeUso: null,
        temTampa: null,
        tampaModelo: null,
        modeloReferencia: null,
        arquivoRecebido: null,
        arquivoEhProdutivo: null,
        conteudoDesejado: null,
        temArte: null,
        catalogoReferenciaOferecido: null,
        trofeuTamanhoDesejado: null,
        trofeuPersonalizacaoTexto: null,
        placaAmbiente: null,
        placaNecessitaInstalacao: null,
        adesivo: null,
        adesivoBranco: null,
        solicitacoesNaoSuportadas: null,
        unsupportedComplexityReasonCodes: null,
      };
    } else {
      categoriaComercialParaPatch = undefined;
    }

    // Etapa 7F, achado real (auditoria dos dois documentos pedida pelo
    // usuário): `valeria_catalog_drafts` (o rascunho Vitre, `draftAtualizado`,
    // já salvo por `deps.saveCatalogDraft` ANTES deste bloco, seção de
    // resolução de produto) também acumula `fields.customDimensions`/
    // `.quantity` progressivamente — sem este reset extra, uma troca
    // explícita de categoria limpava corretamente o `TechnicalBriefing`
    // (`valeria_technical_briefings`), mas o RASCUNHO continuava com a
    // medida/quantidade da categoria ANTERIOR. Num turno SEGUINTE (ex.:
    // o cliente só informa o material, sem repetir medida/quantidade), o
    // caminho normal (`quantityParaPatch`/`customDimensionsParaPatch`
    // abaixo, fora do `resetPatchTrocaDeProduto`) lê exatamente esse
    // estado acumulado do rascunho — reintroduzindo silenciosamente o
    // dado antigo um turno depois da troca. Corrigido com uma segunda
    // escrita, idempotente e best-effort (nunca derruba o turno se
    // falhar — mesma disciplina de projeção best-effort já usada mais
    // abaixo neste arquivo): nula os dois campos no MESMO objeto já
    // calculado, nunca uma segunda fonte de verdade.
    if (resetPatchTrocaDeProduto) {
      draftAtualizado.fields.customDimensions = null;
      draftAtualizado.fields.quantity = null;
      draftAtualizado.fields.quantityConfirmedForCategory = null;
      draftAtualizado.fields.quantityConfirmedForProductId = null; // Etapa 7I — mesma disciplina do carimbo de categoria.
      try {
        await deps.saveCatalogDraft(draftAtualizado);
      } catch (e) {
        // Etapa 7H — esta falha NUNCA é tratada como sucesso silencioso:
        // continua best-effort aqui (nunca derruba o turno, que já
        // concluiu corretamente no TechnicalBriefing, atomicamente
        // consistente), mas a GARANTIA real contra efeito comercial
        // incorreto não depende deste try/catch ter sucesso — está no
        // PONTO DE CONSUMO (commercial_quote_orchestrator.ts), que
        // rejeita `quantity` cujo carimbo de categoria não bate com a
        // categoria atual do draft, mesmo que esta limpeza tenha
        // falhado. Log explícito para observabilidade — nunca a única
        // linha de defesa.
        console.error(
          `[meta_brain_tools] falha ao limpar medida/quantidade do rascunho de catálogo após troca de produto (conversationId=${context.conversationId}) — o carimbo quantityConfirmedForCategory no Firestore pode continuar divergente até o próximo turno; o ponto de consumo (executeReadyCatalogDraftSideEffects) bloqueia qualquer efeito comercial enquanto isso durar:`,
          (e as Error).message
        );
      }
    }

    // Fase 3.6D — resolve material (texto livre → matKey real) ANTES do
    // patch — só aqui (meta_brain_tools.ts) tem acesso a Firestore; nunca
    // inventa/aproxima (resolveMaterialId já é fail-closed: devolve null
    // em caso de ambiguidade ou material desconhecido).
    //
    // Etapa 8D — ACHADO REAL (reprodução do teste 11 da Etapa 7E): a
    // mensagem que faz a troca EXPLÍCITA de produto ("Na verdade, prefiro
    // uma placa de acrílico.") frequentemente nomeia o material como
    // parte do PRÓPRIO NOME do produto ("placa DE ACRÍLICO"), nunca como
    // uma confirmação deliberada e isolada de material — diferente de
    // `customDimensions`/`quantity` (Etapa 7F), que chegam por argumentos
    // ESTRUTURADOS dedicados da própria chamada (nunca interpretados de
    // texto livre), `materialTexto` é sempre uma interpretação textual,
    // mais propensa a casar incidentalmente com o nome do produto do que
    // a representar uma escolha de material de verdade. Por isso, igual a
    // `temTampa`/`tampaModelo`/`modeloReferencia` (nenhum dos quais tem
    // uma exceção "mesma mensagem" no reset de troca), `materialId` NUNCA
    // é resolvido/reaplicado na própria mensagem de troca — só passa a
    // valer a partir de uma mensagem SEGUINTE, que então o trata como
    // "1º seed" normal da categoria nova (fluxo já existente, sem
    // exceção nenhuma). Resolver aqui também arriscava desambiguar entre
    // variantes de espessura usando `atual.thicknessMm` — a espessura da
    // categoria ANTIGA, ainda não resetada neste ponto do código —, um
    // segundo vazamento de contexto independente do primeiro.
    let materialIdResolvido: string | null = null;
    // ETAPA 9B (2026-10-27) — ACHADO REAL (Etapa 9A, cenário "caixa
    // personalizada"): quando `resolveMaterialId` falha (ambíguo ou
    // material inexistente nesta configuração — nunca aproxima), o
    // chamador anterior simplesmente seguia para `ASK_MATERIAL` sem
    // nenhum dado real sobre a falha, e o LLM tratou "MDF de 6 mm" como
    // se tivesse sido aceito ("Você confirma MDF 6 mm?"), quando na
    // verdade o backend nunca resolveu nenhum material. Mesmo princípio
    // já usado para `availableModelNames` (Fase 3.6H.2): captura o texto
    // que falhou e os nomes REAIS de material desta configuração, para a
    // próxima pergunta ser honesta/concreta — nunca uma correção só no
    // prompt, a causa (falta de sinal) é corrigida aqui.
    if (!resetPatchTrocaDeProduto && aplicarDadosTecnicosDestaChamada && input.categoryQualificationSignals?.materialTexto) {
      const cfg = await loadErpConfig();
      const materiaisReais = materiaisParaResolucao(cfg?.materiais ?? []);
      // ETAPA 9B — ACHADO REAL adicional (descoberto escrevendo os testes
      // desta etapa): quando material E espessura chegam na MESMA
      // mensagem (ex.: "MDF de 6 mm", igual ao incidente real da Etapa
      // 9A), `atual.thicknessMm` ainda reflete o estado ANTES desta
      // chamada (a espessura desta própria mensagem só é mesclada no
      // patch DEPOIS deste bloco) — então o desempate entre variantes
      // ambíguas (ex.: "MDF 3mm"/"MDF 6mm"/"MDF 9mm") nunca usava o dado
      // que o cliente acabou de fornecer. Corrigido dando prioridade à
      // espessura DESTA chamada (mesmo parser, `parseFlexibleLength`, já
      // usado por `custom_briefing_patch.ts` para o campo real) — nunca
      // mistura com a ressalva de troca de produto acima (guardada por
      // `!resetPatchTrocaDeProduto`, que já bloqueia esta resolução
      // inteira durante uma troca).
      const espessuraDestaChamadaMm = input.categoryQualificationSignals?.espessura != null ? parseFlexibleLength(input.categoryQualificationSignals.espessura) : null;
      const espMmParaDesempate = espessuraDestaChamadaMm ?? atual.thicknessMm ?? null;
      materialIdResolvido = resolveMaterialId(input.categoryQualificationSignals.materialTexto, materiaisReais, espMmParaDesempate);
      if (materialIdResolvido === null) {
        materialResolutionAttemptedText = input.categoryQualificationSignals.materialTexto;
        availableMaterialNamesForQuestion = materiaisReais.length > 0 ? Array.from(new Set(materiaisReais.map((m) => m.nome))).slice(0, 10) : null;
      }
    }

    // Etapa 7E, achado real (descoberto escrevendo os testes 7/8/9 desta
    // etapa): `draftAtualizado.fields.customDimensions`/`.quantity` (o
    // rascunho de catálogo Vitre) são ACUMULADOS progressivamente —
    // continuam refletindo o valor de um turno ANTERIOR mesmo quando a
    // mensagem ATUAL não menciona nada disso (comportamento correto para
    // o caminho normal, sem troca de categoria). Numa troca EXPLÍCITA de
    // produto, porém, usar esse estado acumulado reintroduziria
    // silenciosamente a medida/quantidade da categoria ANTERIOR por cima
    // do reset. Por isso, só na troca explícita, usamos `input.*` — o
    // argumento BRUTO desta chamada específica (nunca acumulado) —, nunca
    // o estado do draft. `baseCatalogGroupId`/`baseProductId`/`baseProductSku`
    // não têm um sinal "só desta chamada" equivalente — forçados a `null`
    // na troca explícita (mesmo valor que o reset já definiria; nunca
    // reaproveita uma vinculação de catálogo de uma categoria diferente).
    // Nota da Etapa 8E (reconfirmação, nenhuma mudança de comportamento
    // aqui): investigado se "input.quantity" na PRÓPRIA mensagem de
    // troca deveria exigir evidência forte, igual à proteção da Etapa 8D
    // em `catalog_draft.ts::mergeSignalsIntoDraft`. Revertido depois de
    // confirmar que isso quebraria uma regra já deliberada e testada
    // duas vezes (Etapa 7F, teste A, e Etapa 7K, "Achado 2"): "uma"/"um"
    // como numeral na PRÓPRIA mensagem de troca (ex.: "troque por uma
    // caixa") é tratado DE PROPÓSITO como quantidade NOVA=1, nunca como
    // herança indevida — comportamento intencional, não um bug.
    const customDimensionsParaPatch = !aplicarDadosTecnicosDestaChamada ? null : resetPatchTrocaDeProduto ? input.customDimensions : draftAtualizado.fields.customDimensions;
    const quantityParaPatch = !aplicarDadosTecnicosDestaChamada ? null : resetPatchTrocaDeProduto ? input.quantity : draftAtualizado.fields.quantity;
    const baseCatalogParaPatch = resetPatchTrocaDeProduto
      ? { baseCatalogGroupId: null, baseProductId: null, baseProductSku: null }
      : {
          baseCatalogGroupId: aplicarDadosTecnicosDestaChamada ? draftAtualizado.baseCatalogGroupId : atual.baseCatalogGroupId ?? null,
          baseProductId: aplicarDadosTecnicosDestaChamada ? draftAtualizado.baseProductId : atual.baseProductId ?? null,
          baseProductSku: aplicarDadosTecnicosDestaChamada ? draftAtualizado.baseProductSku : atual.baseProductSku ?? null,
        };

    const patchSemReset = buildCustomTechnicalBriefingPatch({
      ...baseCatalogParaPatch,
      receitaProductId: aplicarDadosTecnicosDestaChamada && categoria ? CATEGORIA_PARA_RECEITA[categoria] ?? null : null,
      quantity: quantityParaPatch,
      customDimensions: customDimensionsParaPatch,
      espessuraPadraoMmDoGrupo: groupCustom?.espessuraPadraoMm ?? null,
      thicknessMmAtual: atual.thicknessMm,
      isTest: draftAtualizado.isTest,
      categoriaComercial: categoriaComercialParaPatch,
      categorySignals: aplicarDadosTecnicosDestaChamada ? input.categoryQualificationSignals : null,
      solicitacoesNaoSuportadasAtuais: atual.solicitacoesNaoSuportadas,
      materialResolution: { materialIdResolvido },
    });
    const patch = patchSemReset;

    // Fase 3.7F — ACHADO REAL do Piloto Integrado 01 (OpenAI real,
    // 2026-10-22): a cliente só disse "queria com adesivo personalizado
    // também" (zero números, zero palavra de dimensão) e o briefing saiu
    // com altura/profundidade TROCADAS — o LLM reenviou `customDimensions`
    // sem que a mensagem tivesse qualquer evidência de mudança dimensional,
    // e nada validava isso antes de sobrescrever campos já confirmados. A
    // ordenação (`briefingEventSeq`) só protege contra eventos ATRASADOS,
    // nunca contra um evento NOVO que simplesmente erra o valor — proteção
    // complementar, roda sempre, nos dois caminhos (ordenado e não)
    // abaixo. Nunca um bloqueio absoluto: campo ainda não confirmado, ou
    // com evidência na mensagem atual, segue aceito normalmente.
    const protecao = aplicarProtecaoDeCamposConfirmados(atual, patch, { currentMessageText: context.currentMessageText ?? null });
    // O reset (quando há troca EXPLÍCITA de produto) nunca passa pelo
    // confirmed_field_guard acima — é uma operação explicitamente
    // autorizada por um sinal diferente (`customerExplicitlyRequestsProductChange`),
    // distinta do que o guard protege (drift silencioso dentro da MESMA
    // categoria, sem nenhum sinal explícito). Os valores REAIS desta
    // chamada (já passados pelo guard) sempre têm prioridade sobre o
    // reset — nunca descarta um dado novo que a própria mensagem de
    // troca já trouxer (ex.: "na verdade quero uma caixa, 30x20cm" aplica
    // 30x20, nunca os nulos do reset).
    const patchProtegido: Partial<TechnicalBriefing> = resetPatchTrocaDeProduto
      ? { ...resetPatchTrocaDeProduto, ...protecao.patchProtegido }
      : protecao.patchProtegido;
    if (protecao.divergencias.length > 0) {
      for (const d of protecao.divergencias) {
        console.warn(
          `[meta_brain_tools] divergência de campo confirmado descartada (conversationId=${context.conversationId}): ${d.motivo}`
        );
      }
    }
    const camposRejeitadosNomes = new Set(protecao.divergencias.map((d) => d.campo));
    fieldGuardReport =
      protecao.camposPropostos.length > 0
        ? {
            camposPropostos: protecao.camposPropostos,
            camposAceitos: protecao.camposPropostos.filter((c) => !camposRejeitadosNomes.has(c)),
            camposRejeitados: protecao.divergencias.map((d) => ({ campo: d.campo, motivo: d.motivo })),
          }
        : null;
    // FASE 3.6L — estado F do pedido ("cliente altera uma especificação
    // depois do orçamento"): fingerprint ANTES de aplicar o patch desta
    // chamada — comparado com o fingerprint DEPOIS, abaixo, pra detectar
    // se ESTA chamada mudou algo que importa pro preço (mesmos campos de
    // `technicalBriefingFingerprint`, já usado por
    // `action_executor.ts`/`lastEligibleSimulation` pra decidir se uma
    // simulação ainda é válida — reaproveitado aqui, nunca um conceito
    // novo). Calculado só com `atual` (como chegou, antes de qualquer
    // mudança nesta chamada) — nunca inclui o patch desta própria chamada
    // de criação inicial (isso seria sempre "mudou", mesmo na primeira
    // vez que o briefing fica completo).
    const fingerprintAntesDesteTurno = technicalBriefingFingerprint(atual);

    // FASE 3.7D — seção 4 do pedido: o merge simples (load+merge+save em
    // passos separados) nunca protegia contra um evento processado fora
    // de ordem escrevendo uma instrução antiga por cima de uma mais nova
    // — corrigido na Fase 3.7C só para o adaptador local; agora conectado
    // também ao caminho REAL de execução de ferramentas. Só ativa quando
    // o CHAMADOR (webhook) forneceu `context.briefingEventSeq` — nunca
    // um comportamento novo por padrão, nunca um 3º conceito de
    // persistência: é a MESMA `applyTechnicalBriefingPatchOrdered`
    // (technical_briefing_store.ts) já usada e testada na Fase 3.7C.
    let atualizado: TechnicalBriefing;
    if (context.briefingEventSeq != null && deps.applyTechnicalBriefingPatchOrdered) {
      const outcome = await deps.applyTechnicalBriefingPatchOrdered(context.conversationId, patchProtegido, context.briefingEventSeq);
      if (outcome.applied) {
        atualizado = outcome.briefing;
      } else {
        // Evento obsoleto — um evento mais recente já foi aplicado.
        // NUNCA sobrescreve; o resto deste turno segue com o estado REAL
        // mais atual (relido agora), nunca com o patch rejeitado.
        console.warn(`[meta_brain_tools] patch de briefing técnico descartado por ser mais antigo que o já aplicado (conversationId=${context.conversationId}, eventSeq=${context.briefingEventSeq}).`);
        atualizado = await deps.loadTechnicalBriefing(context.conversationId);
      }
    } else {
      // Chamador legítimo sem `briefingEventSeq` (ex.: correção direta de
      // um turno único, testes que exercitam `executeAtualizarQualificacao`
      // sem concorrência real) — comportamento inalterado desde a Fase
      // 3.7C. A garantia de que o FLUXO INTEGRADO Meta sempre forneça
      // `briefingEventSeq` é feita na CONSTRUÇÃO do cérebro
      // (`meta_brain_llm.ts::ValeriaLlmBrain`, Fase 3.7E seção 3) — nunca
      // aqui, onde não dá pra distinguir uma correção legítima de um
      // evento fora de ordem sem a ordem em si.
      atualizado = mergeTechnicalBriefing(atual, patchProtegido);
      await deps.saveTechnicalBriefing(context.conversationId, atualizado);
    }
    persistence.technicalBriefingUpdated = true;

    // FASE 3.7B — torna o briefing técnico visível no painel real da aba
    // Atendimentos. `atendimentoId` SEMPRE resolvido aqui, determinístico
    // e server-side (nunca do LLM, nunca telefone isolado — inclui
    // organizationId) — nunca uma suposição do `conversationId` da Meta.
    // Best-effort: nunca derruba o turno da Valéria se a projeção falhar
    // (mesma disciplina já usada para CRM/auto-cadastro em outros pontos
    // deste arquivo) — o briefing técnico em si já foi salvo acima, com
    // sucesso, independente desta projeção visual.
    const atendimentoIdReal = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    try {
      let materialNomeResolvido: string | null = null;
      if (atualizado.materialId) {
        const cfgParaNome = await loadErpConfig();
        const materiaisReaisParaNome = materiaisParaResolucao(cfgParaNome?.materiais ?? []);
        materialNomeResolvido = materiaisReaisParaNome.find((m) => m.matKey === atualizado.materialId)?.nome ?? null;
      }
      const origemFluxo: TechnicalBriefingPainelExtra["origemFluxo"] =
        atualizado.baseCatalogGroupId || atualizado.baseProductId ? "vitre_catalogo" : "vr_personalizado";
      await deps.projectTechnicalBriefingToPainel(atendimentoIdReal, atualizado, { materialNome: materialNomeResolvido, origemFluxo });
    } catch (e) {
      // FASE 3.7C — seção 6: nunca um retry em loop — UMA ÚNICA
      // reconciliação de fallback (relê o briefing canônico e reprojeta,
      // idempotente); se essa também falhar, registra o estado de
      // sincronização no próprio painel (para a UI mostrar
      // "desatualizado") em vez de fingir sucesso. Nenhum dos dois
      // caminhos pode lançar nem atrasar/duplicar a resposta da IA — o
      // turno já seguiu adiante independente deste resultado.
      console.error(`[meta_brain_tools] falha ao projetar briefing técnico (atendimentoId=${atendimentoIdReal}) — tentando reconciliar uma vez:`, (e as Error).message);
      const reconciliado = await deps.reconcileTechnicalBriefingProjection(atendimentoIdReal, context.conversationId, {
        origemFluxo: atualizado.baseCatalogGroupId || atualizado.baseProductId ? "vitre_catalogo" : "vr_personalizado",
      });
      if (!reconciliado.ok) {
        console.error(`[meta_brain_tools] reconciliação também falhou (atendimentoId=${atendimentoIdReal}) — marcando painel como desatualizado:`, reconciliado.erro);
        await deps.markTechnicalBriefingPainelSyncFailure(atendimentoIdReal, reconciliado.erro);
      }
    }

    // Fase 3.7G, seção 6 — observabilidade persistida: antes desta fase,
    // `fieldGuardReport` (campos propostos/aceitos/rejeitados pelo
    // confirmed_field_guard.ts) só existia na MEMÓRIA do turno (devolvido
    // no retorno da tool, nunca gravado) — não havia como consultar
    // depois "o que a ferramenta tentou e o que foi aceito/rejeitado" fora
    // de um teste automatizado. Grava um registro best-effort (nunca
    // atrasa/derruba o turno se falhar) SÓ quando houve algo a relatar
    // (campo proposto de verdade) — consumido pela Central de
    // Inteligência (functions/src/central_inteligencia.ts lê esta mesma
    // coleção via Admin SDK/regra master-only).
    if (fieldGuardReport) {
      try {
        await admin.firestore().collection("valeria_briefing_patch_log").add({
          organizationId: context.organizationId,
          conversationId: context.conversationId,
          atendimentoId: atendimentoIdReal,
          currentMessageText: context.currentMessageText ?? null,
          // Fase 3.7H, seção 2/3 — liga este registro ao TURNO que o
          // produziu, mesmo id gravado em OutboundReplyRequest.executionId
          // → mensagem persistida (meta_identity_bridge.ts). Permite à
          // Central de Inteligência mostrar "estas divergências vieram do
          // mesmo turno desta resposta", sem depender de proximidade de
          // horário (frágil sob concorrência).
          executionId: context.executionId ?? null,
          fieldGuardReport,
          createdAt: Date.now(),
        });
      } catch (e) {
        console.error(`[meta_brain_tools] falha ao registrar valeria_briefing_patch_log (nunca derruba o turno):`, (e as Error).message);
      }
    }

    const gaps = computeQualificationGaps(atualizado);
    technicalNextField = gaps.nextField;
    technicalCategoryAtual = gaps.category;
    // Fase 3.7G — "não transforme a finalidade de uso em campo
    // obrigatório se ela não for realmente necessária": finalidadeUso é
    // o ÚNICO campo da fila de qualificação que nunca participa do
    // cálculo de preço (nunca aparece em `computeTechnicalReadiness`) —
    // por isso, SÓ ele nunca impede o briefing de ser considerado
    // pronto para a próxima etapa comercial (criação de rascunho de
    // orçamento/revisão humana). Qualquer outro campo pendente
    // (incluindo temTampa, que tecnicamente também não acompanha o
    // preço) continua bloqueando exatamente como antes — escopo
    // deliberadamente restrito ao que esta fase pediu.
    customBriefingReady = gaps.missingQualificationFields.every((campo) => campo === "finalidadeUso");

    // Rodada "fechar o fluxo de material não cadastrado" (2026-12-04) —
    // ACHADO REAL (4º teste real do Piloto 4): cliente pediu "ACM
    // branco" (material inexistente no catálogo), `resolveMaterialId`
    // corretamente devolveu null (fail-closed, nunca aproxima), mas o
    // turno seguia para `ASK_MATERIAL` sem nenhuma ação real — a Valéria
    // então sugeriu, por conta própria, um material de uso INTERNO
    // ("MDF 3mm (sintético, teste de homologação)") como se fosse
    // alternativa comercial. Corrigido: quando o cliente JÁ nomeou um
    // material que não resolveu (`materialResolutionAttemptedText`
    // preenchido — nunca quando o campo simplesmente ainda não foi
    // perguntado), aciona o MESMO mecanismo de handoff humano já usado
    // para UNSUPPORTED_PRODUCT/PRODUCT_MAPPING_REQUIRED acima (nunca um
    // mecanismo paralelo) e bloqueia a IA
    // (`setModoAtendimentoHomolog(...,"humano")`, mesmo campo que
    // `persistHumanEchoHomolog` já usa) — preserva TODO o briefing já
    // coletado, nunca inventa preço/orçamento, nunca substitui o
    // material automaticamente. Idempotente via `draftAtualizado.
    // promovido` (mesmo padrão dos outros 3 handoffs deste arquivo):
    // uma repetição do mesmo turno (replay/retry) nunca aciona um
    // segundo handoff nem um segundo bloqueio.
    const materialNaoEncontradoJaTratado = draftAtualizado.promovido === true && draftAtualizado.promovidoParaTipo === "material_not_found_handoff";
    // Mesma condição de `mapTechnicalFieldToNextAction` (qualification_engine.ts)
    // — só aciona o handoff quando NÃO existe nenhum material real
    // (nunca sintético/de teste) para oferecer como alternativa. Quando
    // existe alternativa real, a pergunta ASK_MATERIAL já testada
    // (Etapa 9B) continua — nunca os dois ao mesmo tempo.
    if (technicalNextField === "materialId" && materialResolutionAttemptedText != null && !availableMaterialNamesForQuestion?.length && !materialNaoEncontradoJaTratado) {
      const identity = await deps.resolveHandoffIdentity(context);
      if (identity.ok) {
        const result = await deps.requestQuoteReview({
          conversationId: identity.atendimentoId,
          organizationId: identity.organizationId,
          motivo: "MATERIAL_NOT_FOUND",
          requestId: `meta_brain_material_not_found_${identity.atendimentoId}`,
        });
        persistence.materialNotFoundHandoffRequested = result.ok || result.jaSolicitado;
        try {
          // Rodada "corrigir confirmação ao cliente no handoff humano"
          // (2026-12-04) — ACHADO REAL (5º teste real do Piloto 4): o
          // bloqueio da IA funcionava, mas a resposta final do turno
          // (que já reconhecia o pedido) era suprimida pela checagem
          // geral de envio automático, deixando o cliente sem nenhuma
          // confirmação. `setModoAtendimentoHumanoComHandoffPendente`
          // agenda, na MESMA transação que bloqueia a IA, uma
          // confirmação específica deste handoff — nunca uma liberação
          // geral de envio em modo humano — e só quando ESTA chamada é
          // quem de fato transiciona o modo (nunca se um humano já
          // tinha assumido antes ou houver corrida concorrente).
          const handoffKey = `material_not_found_${identity.atendimentoId}`;
          const confirmationText = buildMaterialNotFoundConfirmationText(materialResolutionAttemptedText);
          const transicao = await deps.setModoAtendimentoHumanoComHandoffPendente(context.phoneNumberId, context.from, handoffKey, confirmationText);
          persistence.materialNotFoundHandoffNewlyTriggered = transicao.triggered;
          if (transicao.triggered) materialNotFoundHandoffKeyForOutput = handoffKey;
        } catch (e) {
          // Nunca derruba o turno — a GARANTIA real contra efeito
          // comercial incorreto já está em `requestQuoteReview` acima
          // (handoff registrado de qualquer forma) e no gate de
          // `customBriefingReady` (nunca cria orçamento sem materialId
          // resolvido); o bloqueio da IA é best-effort, igual ao resto
          // das projeções deste arquivo.
          console.error(`[meta_brain_tools] falha ao bloquear IA após handoff MATERIAL_NOT_FOUND (conversationId=${context.conversationId}):`, (e as Error).message);
        }
      } else {
        console.warn(`[meta_brain_tools] handoff MATERIAL_NOT_FOUND bloqueado — identidade não resolvida (${identity.reason}).`);
      }
      await deps.markCatalogDraftPromoted(context.conversationId, "material_not_found_handoff", materialResolutionAttemptedText);
    } else if (materialNaoEncontradoJaTratado) {
      persistence.materialNotFoundHandoffRequested = true;
    }

    // true só quando ESTA chamada (não uma anterior) alterou um campo que
    // participa do preço — nunca true na própria chamada que completa o
    // briefing pela primeira vez teria sentido comparar contra ela mesma,
    // mas só é CONSULTADO abaixo quando `draftAtualizado.promovido` já era
    // true ANTES desta chamada (ou seja, só depois que já existia um
    // rascunho/revisão anterior).
    const briefingMudouNesteTurno = fingerprintAntesDesteTurno !== technicalBriefingFingerprint(atualizado);

    // Fase 3.6D — fecha a lacuna registrada acima: quando o briefing
    // personalizado está completo (nunca antes), prepara o orçamento via
    // meta_custom_quote_orchestrator.ts (que reaproveita 100%
    // action_executor.ts/quote_core.ts/pricing.ts, nunca reimplementa
    // nada) — idempotente via draftAtualizado.promovido, igual aos 3
    // outros ramos acima.
    // Mesmo achado/correção do lado catálogo (ver `catalogSidePromovido`
    // acima, achado da rodada "último teste integrado", 2026-10-28) —
    // simétrico: uma promoção do lado CATÁLOGO (vitre_rascunho/
    // product_mapping_review/unsupported_handoff) nunca deveria impedir
    // este MESMO atendimento de completar um personalizado depois, na
    // mesma conversa (atendimento misto).
    const customSidePromovido =
      draftAtualizado.promovido === true &&
      (draftAtualizado.promovidoParaTipo === "custom_quote_draft" || draftAtualizado.promovidoParaTipo === "custom_trofeu_handoff");

    if (customBriefingReady && !customSidePromovido) {
      const result = await deps.prepareCustomQuote(context, atualizado, gaps.category, { isTest: !!draftAtualizado.isTest });
      if (result.outcome === "DRAFT_CREATED_PENDING_REVIEW") {
        persistence.customQuoteDraftCreated = true;
        persistence.customQuoteHandoffRequested = result.handoffRequested;
        await deps.markCatalogDraftPromoted(context.conversationId, "custom_quote_draft", result.orcamentoId ?? "sem_id");
      } else if (result.outcome === "ALWAYS_HUMAN_TROFEU" || result.outcome === "REQUIRES_HUMAN_VALIDATION" || result.outcome === "UNSUPPORTED" || result.outcome === "TEMPORARILY_UNAVAILABLE") {
        persistence.customQuoteHandoffRequested = result.handoffRequested;
        await deps.markCatalogDraftPromoted(context.conversationId, "custom_trofeu_handoff", result.outcome);
      }
      // NEEDS_MORE_INFO/ENVIRONMENT_BLOCKED/IDENTITY_UNRESOLVED: nunca
      // marca promovido — próxima chamada pode tentar de novo (ex.:
      // ambiente mudou, identidade ficou resolvível).
    } else if (customSidePromovido && briefingMudouNesteTurno) {
      // FASE 3.6L — estado F: já havia rascunho/revisão (de uma chamada
      // anterior) e o cliente ACABOU de mudar algo que afeta o preço.
      // NUNCA recria o orçamento automaticamente (evita duplicar
      // `erp_vr/orcamentos` — decisão deliberada, fora do escopo desta
      // rodada reabrir) — só aciona uma NOVA revisão humana, com
      // requestId determinístico por fingerprint (nunca o mesmo da
      // revisão anterior, pra não ser deduplicado silenciosamente; nunca
      // aleatório, pra uma mesma mudança repetida continuar idempotente).
      const identity = await deps.resolveHandoffIdentity(context);
      if (identity.ok) {
        await deps.requestQuoteReview({
          conversationId: identity.atendimentoId,
          organizationId: identity.organizationId,
          motivo: "CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW",
          requestId: `meta_brain_custom_spec_changed_${identity.atendimentoId}_${technicalBriefingFingerprint(atualizado)}`,
        });
      } else {
        console.warn(`[meta_brain_tools] revisão por mudança de especificação bloqueada — identidade não resolvida (${identity.reason}).`);
      }
      persistence.customQuoteSpecChangedAfterReview = true;
      persistence.customQuoteHandoffRequested = true;
    } else if (draftAtualizado.promovido && (draftAtualizado.promovidoParaTipo === "custom_quote_draft" || draftAtualizado.promovidoParaTipo === "custom_trofeu_handoff")) {
      if (draftAtualizado.promovidoParaTipo === "custom_quote_draft") persistence.customQuoteDraftCreated = true;
      persistence.customQuoteHandoffRequested = true;
    }
  }

  const groupOfDraft = findGroupOf(groups, draftAtualizado.catalogGroupId);
  const next = computeNextAction(qualification, {
    matchedProductName,
    suggestedOptionLabel: resolution.suggestedOption ? `${resolution.suggestedOption.tamanho} (${resolution.suggestedOption.larguraCm}x${resolution.suggestedOption.alturaCm}cm)` : null,
    groupName: groupOfDraft?.nome ?? null,
    catalogDraftCreatedThisCall: persistence.catalogDraftCreated,
    technicalNextField,
    technicalCategory: technicalCategoryAtual,
    availableModelNames,
    // ETAPA 9B — só relevante quando `technicalNextField === "materialId"`
    // (ver mapTechnicalFieldToNextAction); `null` nos demais casos, nunca
    // afeta nenhum outro nextAction.
    attemptedMaterialText: materialResolutionAttemptedText,
    availableMaterialNames: availableMaterialNamesForQuestion,
    // FASE 3.6K/3.6L — handoff/rascunho/revisão-por-mudança já acionados
    // (nesta chamada OU numa anterior, via draftAtualizado.promovido) —
    // nunca mais deixa o LLM sem orientação concreta quando não há mais
    // nenhum campo técnico pendente. Ordem de precedência importa:
    // SPEC_CHANGED_AFTER_REVIEW primeiro (é o estado mais recente/urgente
    // — nunca deixar a Valéria reafirmar um rascunho que acabou de ficar
    // desatualizado nesta mesma chamada).
    customQuoteState: persistence.customQuoteSpecChangedAfterReview
      ? "SPEC_CHANGED_AFTER_REVIEW"
      : persistence.customQuoteDraftCreated
      ? "DRAFT_PENDING_REVIEW"
      : persistence.customQuoteHandoffRequested
      ? "HUMAN_REVIEW_REQUIRED"
      : null,
  });

  const output = buildQualificationOutput(draftAtualizado, qualification, next, persistence);

  return {
    qualificationStatus: output.qualificationStatus,
    nextAction: output.nextAction,
    questionContext: output.questionContext as Record<string, unknown>,
    productCategoryConflict,
    catalogDraftCreated: persistence.catalogDraftCreated,
    quoteReviewCreated: persistence.quoteReviewCreated,
    productMappingReviewRequested: persistence.productMappingReviewRequested,
    unsupportedHandoffRequested: persistence.unsupportedHandoffRequested,
    materialNotFoundHandoffNewlyTriggered: persistence.materialNotFoundHandoffNewlyTriggered,
    materialNotFoundHandoffMaterialText: persistence.materialNotFoundHandoffNewlyTriggered ? materialResolutionAttemptedText : null,
    materialNotFoundHandoffKey: materialNotFoundHandoffKeyForOutput,
    customBriefingReady,
    customQuoteDraftCreated: persistence.customQuoteDraftCreated,
    customQuoteHandoffRequested: persistence.customQuoteHandoffRequested,
    nameIdentification,
    suggestAskName,
    fieldGuardReport,
  };
}

// ── 4. transferir_para_humano (EXTERNAL_EFFECT) ────────────────────────────

export interface TransferirParaHumanoInput {
  /** Texto do cliente — só para a DETECÇÃO determinística (handoff_detector.ts), nunca uma instrução livre do LLM sobre "por que transferir". */
  textoCliente: string;
  pricingUnsupported: boolean | null;
  produtoComplexoSemReceita: boolean | null;
  erroSistemaReal: boolean | null;
}

export interface TransferirParaHumanoOutput {
  requiresHuman: boolean;
  humanReason: HumanReason | null;
  requested: boolean;
  alreadyRequested: boolean;
  /** FASE 3.6B — true quando o handoff era necessário mas não pôde ser solicitado por falta de identidade resolvida (ambiente indeterminado/contexto inválido) — nunca confundir com `requested:false` por o cliente não precisar de humano. */
  handoffIdentityUnresolved: boolean;
}

function validateTransferirParaHumanoInput(raw: unknown): TransferirParaHumanoInput {
  const obj = assertPlainObject(raw, "transferir_para_humano");
  assertOnlyKnownKeys(obj, ["textoCliente", "pricingUnsupported", "produtoComplexoSemReceita", "erroSistemaReal"], "transferir_para_humano");
  return {
    textoCliente: reqString(obj.textoCliente, "textoCliente"),
    pricingUnsupported: optBoolean(obj.pricingUnsupported, "pricingUnsupported"),
    produtoComplexoSemReceita: optBoolean(obj.produtoComplexoSemReceita, "produtoComplexoSemReceita"),
    erroSistemaReal: optBoolean(obj.erroSistemaReal, "erroSistemaReal"),
  };
}

/** FASE 3.4 — mesmo padrão de injeção de `AtualizarQualificacaoDeps` acima, aplicado à única chamada de efeito desta ferramenta. */
export interface TransferirParaHumanoDeps {
  requestQuoteReview: (input: RequestQuoteReviewInput) => Promise<RequestQuoteReviewResult>;
  /** FASE 3.6B — ver nota equivalente em AtualizarQualificacaoDeps. */
  resolveHandoffIdentity: (context: TrustedExecutionContext) => Promise<HandoffIdentityResolution>;
}

export const REAL_TRANSFERIR_PARA_HUMANO_DEPS: TransferirParaHumanoDeps = { requestQuoteReview, resolveHandoffIdentity: resolveAtendimentoIdForHandoff };

export async function executeTransferirParaHumano(
  input: TransferirParaHumanoInput,
  context: TrustedExecutionContext,
  deps: TransferirParaHumanoDeps = REAL_TRANSFERIR_PARA_HUMANO_DEPS
): Promise<TransferirParaHumanoOutput> {
  // SEGURANÇA (seção 3/6 do pedido): o LLM nunca decide "isso merece
  // humano" livremente — só reporta sinais observáveis (texto do cliente,
  // flags já computadas por outros módulos determinísticos); quem decide
  // é sempre handoff_detector.ts, nunca um "motivo" de texto livre do LLM.
  const result = detectHumanHandoff({
    texto: input.textoCliente,
    pricingUnsupported: input.pricingUnsupported ?? undefined,
    produtoComplexoSemReceita: input.produtoComplexoSemReceita ?? undefined,
    erroSistemaReal: input.erroSistemaReal ?? undefined,
  });

  if (!result.requiresHuman) {
    return { requiresHuman: false, humanReason: null, requested: false, alreadyRequested: false, handoffIdentityUnresolved: false };
  }

  // FASE 3.6B — nunca envia context.conversationId (Meta) direto para
  // atdSolicitarHumanoValeria: resolve primeiro o atendimentoId real
  // (idempotente — garante, se preciso, que o atendimento real existe).
  const identity = await deps.resolveHandoffIdentity(context);
  if (!identity.ok) {
    console.warn(`[meta_brain_tools] handoff humano bloqueado — identidade não resolvida (${identity.reason}).`);
    return { requiresHuman: true, humanReason: result.humanReason, requested: false, alreadyRequested: false, handoffIdentityUnresolved: true };
  }

  const quoteReview = await deps.requestQuoteReview({
    conversationId: identity.atendimentoId,
    organizationId: identity.organizationId,
    motivo: result.humanReason ?? "OTHER",
    requestId: `meta_brain_handoff_${identity.atendimentoId}_${result.humanReason ?? "OTHER"}`,
  });

  return { requiresHuman: true, humanReason: result.humanReason, requested: quoteReview.ok, alreadyRequested: quoteReview.jaSolicitado, handoffIdentityUnresolved: false };
}

// ── Registro + executor único ──────────────────────────────────────────────

interface ToolDefinition<TInput, TOutput> {
  name: string;
  effectClass: ToolEffectClass;
  description: string;
  /** JSON Schema equivalente ao contrato TS — formato compatível com OpenAI/Anthropic function-calling. */
  jsonSchema: Record<string, unknown>;
  validateInput: (raw: unknown) => TInput;
  /** FASE 3.5G — `context` é SEMPRE resolvido pelo backend (meta_brain_execution_context.ts), nunca um argumento do modelo — ver `executeTool`. */
  execute: (input: TInput, context: TrustedExecutionContext) => Promise<TOutput>;
}

const TOOLS: ReadonlyArray<ToolDefinition<never, unknown>> = [
  {
    name: "buscar_contexto_da_conversa",
    effectClass: "READ",
    description: "Consulta o estado atual da conversa (identificada automaticamente pelo sistema) — qualificação do catálogo e do briefing técnico (caixa/troféu/placa).",
    jsonSchema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    validateInput: validateBuscarContextoInput,
    execute: executeBuscarContexto,
  },
  {
    name: "consultar_catalogo",
    effectClass: "READ",
    description: "Consulta o catálogo (produto pronto ou referência) de uma categoria — nunca inventa link ausente.",
    jsonSchema: {
      type: "object",
      properties: { categoria: { type: "string" } },
      required: ["categoria"],
      additionalProperties: false,
    },
    validateInput: validateConsultarCatalogoInput,
    execute: executeConsultarCatalogo,
  },
  {
    name: "atualizar_qualificacao",
    effectClass: "EXTERNAL_EFFECT", // classificado pelo pior caso (pode acionar handoff/criar rascunho)
    description: "Registra sinais extraídos da mensagem do cliente e avança a qualificação comercial (catálogo ou personalizado caixa/troféu/placa).",
    jsonSchema: {
      type: "object",
      properties: {
        // FASE 3.6H.3 — achado real (Piloto 02): sem description, o
        // modelo (gpt-5-mini) mandou "category" (inglês) em vez de
        // "categoria" na primeira chamada — rejeitado corretamente pelo
        // validador (VALIDATION_ERROR), mas custou uma chamada extra. A
        // ferramenta de tool-calling da OpenAI NÃO usa "strict mode"
        // aqui (ver llm_provider_openai.ts) — o nome do campo pode
        // divergir do schema sem ser bloqueado pelo próprio provedor;
        // só o backend valida. `description` nunca afeta a validação,
        // só reduz a chance do modelo errar o nome do campo de novo.
        // FASE 3.6L — achado real (auditoria CATEGORIA_PARA_RECEITA):
        // esta description dizia "caixa" (singular) para a categoria caixa
        // mas "trofeus"/"placas" (plural) para as outras duas — o Piloto 03
        // real (OpenAI) seguiu a description e mandou "caixa", que nunca
        // bate com CATEGORIA_PARA_RECEITA (chave "caixas", plural, mesma
        // constante usada pelo pipeline legado V1/V2 catalog_tools.ts) nem
        // com o doc id real em `valeria_catalogos` (confirmado por todos os
        // testes pré-existentes do pipeline legado, nunca alterados nesta
        // rodada: catalog.test.ts, catalog_active_gate.test.ts,
        // qualification_engine.test.ts, product_resolution.test.ts —
        // sempre "caixas"). Corrigido para "caixas", igual às outras duas —
        // nenhuma mudança de comportamento do motor, só da instrução que o
        // LLM recebe.
        categoria: { type: ["string", "null"], description: 'Nome EXATO do campo: "categoria" (nunca "category") — categoria comercial: "caixas", "trofeus" ou "placas".' },
        explicitSkuOrProductId: { type: ["string", "null"] },
        groupNameOrAlias: { type: ["string", "null"] },
        quantity: { type: ["number", "null"] },
        customerExplicitlyRequestsCustom: { type: "boolean", description: "true SÓ quando o cliente pede explicitamente um produto sob medida/fora do catálogo padrão." },
        customerExplicitlyRequestsCatalogInstead: {
          type: "boolean",
          description:
            'true SÓ quando o cliente, já no meio de um pedido personalizado, diz explicitamente que mudou de ideia e prefere um produto pronto do catálogo agora (ex.: "prefiro escolher uma caixa pronta"). NUNCA marque true só porque esta mensagem não repete o pedido de personalização — ausência de sinal é diferente de mudança de intenção.',
        },
        customerExplicitlyRequestsProductChange: {
          type: "boolean",
          description:
            'true SÓ quando o cliente pede EXPLICITAMENTE para trocar/substituir o produto que já estava sendo qualificado por outro de categoria diferente (ex.: "na verdade, prefiro uma caixa em vez da placa", "muda para troféu"). NUNCA marque true para uma simples comparação ("uma placa é mais barata que uma caixa?"), desejo de um SEGUNDO produto além do primeiro, ou qualquer menção ambígua — nesses casos, pergunte ao cliente antes de chamar esta ferramenta de novo com um sinal diferente.',
        },
        clientStatedFirstName: { type: ["string", "null"] },
        visualObservations: {
          type: ["array", "null"],
          items: { type: "string" },
          description:
            "Observações visuais curtas extraídas de uma fotografia enviada pelo cliente NESTA mensagem — SÓ quando houver imagem neste turno. Cada item é uma impressão, nunca um dado confirmado (ex.: 'parece ser uma caixa retangular', 'ambiente com pouca luz, cor pode não estar precisa'). NUNCA inclua medida exata sem referência de escala confiável na foto.",
        },
        customDimensions: {
          type: ["object", "null"],
          properties: { larguraCm: { type: "number" }, alturaCm: { type: "number" }, profundidadeCm: { type: ["number", "null"] } },
          required: ["larguraCm", "alturaCm"],
          additionalProperties: false,
        },
        categoryQualificationSignals: {
          type: ["object", "null"],
          properties: {
            finalidadeUso: { type: ["string", "null"] },
            temTampa: { type: ["boolean", "null"] },
            tampaModelo: { type: ["string", "null"] },
            modeloReferencia: { type: ["string", "null"] },
            arquivoRecebido: { type: ["boolean", "null"] },
            conteudoDesejado: { type: ["string", "null"] },
            temArte: { type: ["boolean", "null"] },
            catalogoReferenciaOferecido: { type: ["boolean", "null"] },
            adesivo: { type: ["boolean", "null"] },
            adesivoBranco: { type: ["boolean", "null"] },
            itensAdicionaisSolicitados: { type: ["array", "null"], items: { type: "string" } },
            prazoSolicitadoISO: { type: ["string", "null"] },
            trofeuTamanhoDesejado: { type: ["string", "null"] },
            trofeuPersonalizacaoTexto: { type: ["string", "null"] },
            placaAmbiente: { type: ["string", "null"], enum: ["interno", "externo", null] },
            placaNecessitaInstalacao: { type: ["boolean", "null"] },
            materialTexto: { type: ["string", "null"] },
            espessura: { type: ["string", "number", "null"] },
          },
          additionalProperties: false,
        },
      },
      required: [],
      additionalProperties: false,
    },
    validateInput: validateAtualizarQualificacaoInput,
    execute: executeAtualizarQualificacao,
  },
  {
    name: "transferir_para_humano",
    effectClass: "EXTERNAL_EFFECT",
    description: "Avalia (deterministicamente) se a conversa precisa de atendimento humano e aciona o handoff quando os critérios reais são atendidos.",
    jsonSchema: {
      type: "object",
      properties: {
        textoCliente: { type: "string" },
        pricingUnsupported: { type: ["boolean", "null"] },
        produtoComplexoSemReceita: { type: ["boolean", "null"] },
        erroSistemaReal: { type: ["boolean", "null"] },
      },
      required: ["textoCliente"],
      additionalProperties: false,
    },
    validateInput: validateTransferirParaHumanoInput,
    execute: executeTransferirParaHumano,
  },
] as unknown as ReadonlyArray<ToolDefinition<never, unknown>>;

export function listToolSchemas(): Array<{ name: string; description: string; jsonSchema: Record<string, unknown> }> {
  return TOOLS.map((t) => ({ name: t.name, description: t.description, jsonSchema: t.jsonSchema }));
}

function findTool(name: string): ToolDefinition<never, unknown> | null {
  return TOOLS.find((t) => t.name === name) ?? null;
}

export type ToolInputValidationResult = { ok: true; data: unknown } | { ok: false; errorMessage: string };

/**
 * FASE 3.3 — usado exclusivamente por `meta_brain_shadow_tools.ts` (modo
 * sombra): valida a entrada com o MESMO validador da ferramenta real
 * (nunca duplica a regra de validação), mas NUNCA chama `tool.execute()` —
 * ou seja, nunca produz o efeito de verdade. Não aplica
 * `assertToolAllowedNow()` (decisão de ambiente é irrelevante aqui: o modo
 * sombra bloqueia a execução de ferramentas WRITE/EXTERNAL_EFFECT de forma
 * estrutural, independente do ambiente resolvido).
 */
export function validateToolInputForShadow(toolName: string, rawArgs: unknown): ToolInputValidationResult {
  const tool = findTool(toolName);
  if (!tool) return { ok: false, errorMessage: `Ferramenta "${toolName}" não implementada em meta_brain_tools.ts.` };
  try {
    return { ok: true, data: tool.validateInput(rawArgs) };
  } catch (e) {
    return { ok: false, errorMessage: (e as Error).message };
  }
}

/**
 * Único ponto de entrada para o futuro orquestrador do cérebro. Ordem
 * FIXA, nunca contornável: (1) a ferramenta precisa existir no registro
 * de classificação E neste arquivo; (2) o CONTEXTO DE EXECUÇÃO CONFIÁVEL
 * precisa ser válido — resolvido pelo backend (`context`, nunca um
 * argumento do modelo), fail-closed (Fase 3.5G); (3) `assertToolAllowedNow`
 * resolve o ambiente AGORA (nunca em cache) e bloqueia se não for
 * permitido; (4) só depois disso a entrada (argumentos do modelo, SEM
 * identificadores de segurança) é validada; (5) só depois disso a
 * implementação real é chamada, com `input` e `context` SEMPRE separados.
 * Nunca lança — sempre devolve um `ToolExecutionResult`.
 */
export async function executeTool(toolName: string, rawArgs: unknown, context: TrustedExecutionContext): Promise<ToolExecutionResult<unknown>> {
  const tool = findTool(toolName);
  if (!tool) {
    return { ok: false, data: null, errorCode: "TOOL_NOT_REGISTERED", errorMessage: `Ferramenta "${toolName}" não implementada em meta_brain_tools.ts.` };
  }

  const contextCheck = validateTrustedExecutionContext(context);
  if (!contextCheck.ok) {
    return { ok: false, data: null, errorCode: "INVALID_EXECUTION_CONTEXT", errorMessage: contextCheck.message };
  }

  try {
    assertToolAllowedNow(toolName); // lança se não está no registro de classificação OU ambiente não permite a classe
  } catch (e) {
    return { ok: false, data: null, errorCode: "ENVIRONMENT_BLOCKED", errorMessage: (e as Error).message };
  }

  let input: unknown;
  try {
    input = tool.validateInput(rawArgs);
  } catch (e) {
    return { ok: false, data: null, errorCode: "VALIDATION_ERROR", errorMessage: (e as Error).message };
  }

  try {
    const data = await tool.execute(input as never, context);
    return { ok: true, data, errorCode: null, errorMessage: null };
  } catch (e) {
    console.error(`[meta_brain_tools] falha ao executar "${toolName}":`, (e as Error).message);
    return { ok: false, data: null, errorCode: "EXECUTION_ERROR", errorMessage: "Erro ao executar a ferramenta." };
  }
}
