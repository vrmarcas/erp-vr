/**
 * catalog_tools.ts — ValerIA 2.0, Fase C.1 (endurecimento operacional, 2026-09-19).
 *
 * As 2 Tools HTTP autorizadas (seção 9/10 do plano): `valeriaGetCatalog` e
 * `valeriaUpdateCatalogQualification`. A segunda agora EXECUTA
 * deterministicamente as transições que antes exigiam o LLM chamar uma
 * segunda Tool (endurecimento operacional 2026-09-19 — ver
 * qualification_engine.ts para o porquê): catálogo completo → cria o
 * rascunho Vitre + aciona QUOTE_REVIEW nesta MESMA chamada;
 * personalizado → semeia o TechnicalBriefing existente nesta MESMA
 * chamada (mesmo codebase, reuso direto de technical_briefing_store.ts).
 *
 * Exportadas em index.ts a partir da Fase E (2026-09-19) — ainda NÃO
 * cadastradas como Tool no agente Chatvolt (isso é um checkpoint separado,
 * pendente de revisão explícita do prompt/Tools antes de qualquer troca
 * na configuração real do agente).
 *
 * ACHADO — Fase E.1, checkpoint pré-merge (2026-09-20): auditoria real do
 * código confirmou que `valeriaGetCatalog` devolvia `urlCatalogo` direto
 * de `CatalogConfig`, sem nenhum gate de vencimento — `catalog.ts`'s
 * `getActiveCatalogConfig` só filtra por `ativo`, nunca por `validUntil`.
 * Hoje isso está mascarado porque os 6 catálogos têm `urlCatalogo:null`,
 * mas não havia proteção de RUNTIME equivalente a `catalog_validity.ts`
 * (isCatalogSendable), que já existe e já era testado — só nunca tinha
 * sido conectado a este módulo. Corrigido reusando esse módulo (nenhuma
 * regra nova): `buildCatalogAvailabilityPayload` decide `sendable` e só
 * devolve `urlCatalogo` quando `sendable===true` — o LLM nunca recebe uma
 * URL de catálogo vencido, e nunca precisa comparar datas.
 */
import * as admin from "firebase-admin";
import * as functions from "firebase-functions";

import { pipeline } from "./pipeline";
import { ok, err } from "./response";
import { getActiveCatalogConfig, getAllActiveCatalogConfigs, catalogGroupsFromConfig, CatalogConfig } from "./catalog";
import { getActiveCatalogComercialConfig } from "./catalog_comercial";
import { isCatalogSendable } from "./catalog_validity";
import { computeQualificationGaps } from "./technical_briefing";
import type { CategoriaComercial } from "./technical_briefing";
import {
  loadCatalogDraft,
  saveCatalogDraft,
  markCatalogDraftPromoted,
  emptyCatalogDraft,
  mergeSignalsIntoDraft,
  computeQualificationState,
  FieldUpdate,
  formatPersonalizationForObservacoes,
} from "./catalog_draft";
import { resolveProductMatch, ResolutionSignals, CatalogGroup, ResolutionResult } from "./product_resolution";
import { validateMatchedProduct, computeNextAction, buildQualificationOutput, QualificationPersistence } from "./qualification_engine";
import { evaluateValeriaV2ProductEligibility, V2EligibilityProductInput } from "./valeria_v2_eligibility";
import { createVitreDraftIfNotExists, deriveIsTest } from "./vitre_draft_writer";
import { requestQuoteReview, HANDOFF_SECRET_NAME } from "./human_handoff";
import { loadTechnicalBriefing, saveTechnicalBriefing, mergeTechnicalBriefing } from "./technical_briefing_store";
import { buildCustomTechnicalBriefingPatch } from "./custom_briefing_patch";
import { fsRead } from "./kv_store";
import { encontrarPorTelefone } from "./telefone";
import type { Cliente } from "./types";
import { valeriaV2EnabledForPhone } from "./feature_flags";
import { parseUpdateQualificationBody } from "./qualification_body_parser";
import { FieldParseError } from "./http_field_parsers";

if (!admin.apps.length) admin.initializeApp();

const VITRE_COL = "vitre_produtos";
const SECRET_NAMES = ["VALERIA_BEARER_SECRET", "VALERIA_BEARER_SECRET_PREV"];
const RUN_OPTS = functions.runWith({ secrets: SECRET_NAMES, timeoutSeconds: 30, memory: "256MB" });
// Só valeriaUpdateCatalogQualification chega a `requestQuoteReview` (pedido de humano) → só ela recebe VALERIA_HANDOFF_SECRET.
// valeriaGetCatalog continua com RUN_OPTS (sem o secret): menor privilégio.
const RUN_OPTS_HANDOFF = functions.runWith({ secrets: [...SECRET_NAMES, HANDOFF_SECRET_NAME], timeoutSeconds: 30, memory: "256MB" });

/**
 * Categoria → nome de receita (PLAN_RECIPES) para o TechnicalBriefing.
 * Escopo deliberadamente mínimo (só "caixas" existe hoje, Fase D trará
 * mais categorias reais) — nunca inventar mapeamento para categoria não
 * homologada.
 *
 * ISOLAMENTO V1×V2 (Fase D.2.1, 2026-09-19 — decisão: Modelo 11/Go!Jovem
 * migra para catálogo-first, hardcode legado NÃO é deletado, mas V2 nunca
 * o aciona): "trofeus" É DE PROPÓSITO omitido daqui. `mergeTechnicalBriefing`
 * (technical_briefing_store.ts:85) detecta `isTrofeuGoJovemAlias(patch.productId)`
 * e, se bater, sobrescreve productId/material/espessura/dimensões para o
 * envelope hardcoded do Troféu GoJovem — MAS só quando `patch.productId`
 * é uma string que bate no alias. Como esta categoria não está mapeada
 * aqui, `buildCustomTechnicalBriefingPatch` nunca inclui `productId` no
 * patch para personalização estrutural de troféu — logo o hardcode legado
 * nunca é acionado pelo fluxo V2 (só o Tool legado
 * `atualizar_briefing_tecnico`, chamado apenas pelo prompt V1, pode
 * disparar isso). O caminho PADRÃO (EXACT_CATALOG_MATCH, sem
 * personalização estrutural) nem chega perto do TechnicalBriefing — vai
 * direto para vitre_draft_writer.ts. Ver
 * __tests__/trofeu_v1_v2_isolation.test.ts para a prova.
 */
const CATEGORIA_PARA_RECEITA: Record<string, string> = { caixas: "Caixa" };

/**
 * Rodada "qualificação comercial" (2026-10-21) — categoria comercial
 * (CategoriaComercial, technical_briefing.ts) a partir da `categoria`
 * (string livre que o LLM manda, igual já alimenta CATEGORIA_PARA_RECEITA
 * acima). Independente do mapa de receita de propósito — "trofeus" NUNCA
 * entra em CATEGORIA_PARA_RECEITA (isolamento do hardcode legado Troféu
 * GoJovem, ver comentário logo acima), mas precisa de uma categoria
 * comercial própria para a qualificação progressiva funcionar. Default
 * "caixa" quando a categoria não é reconhecida — preserva o
 * comportamento geométrico de sempre para qualquer categoria nova ainda
 * não mapeada aqui (nunca quebra silenciosamente).
 */
function categoriaComercialDe(categoria: string | null): CategoriaComercial {
  if (categoria === "trofeus") return "trofeu";
  if (categoria === "placas") return "placa";
  return "caixa";
}

/** Exportada na Fase E.2.35 (antes privada) — reusada por commercial_quote_orchestrator.ts, mesma implementação, nenhuma mudança de comportamento. */
export async function loadVitreProduct(productId: string): Promise<V2EligibilityProductInput | null> {
  const snap = await admin.firestore().collection(VITRE_COL).doc(productId).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() as Omit<V2EligibilityProductInput, "id">) };
}

/** Exportada na Fase E.2.35 (antes privada) — reusada por commercial_quote_orchestrator.ts, mesma implementação, nenhuma mudança de comportamento. */
export function findGroupOf(groups: CatalogGroup[], catalogGroupId: string | null): CatalogGroup | null {
  if (!catalogGroupId) return null;
  return groups.find((g) => g.catalogGroupId === catalogGroupId) || null;
}

/**
 * Decide o que `valeriaGetCatalog` pode expor sobre disponibilidade de
 * envio — função PURA (relógio sempre injetado, nunca `new Date()` aqui
 * dentro), reusa `isCatalogSendable` (catalog_validity.ts) sem reimplementar
 * a regra. `catalogKnown` = o documento existe e está `ativo` (o backend já
 * pode reconhecer/qualificar o modelo); `sendable` = pode ser apresentado
 * como catálogo vigente ao cliente. Decisão mais segura (seção 6, Fase
 * E.1 checkpoint): quando `sendable===false`, `urlCatalogo` NUNCA é
 * devolvido, mesmo que esteja preenchido no documento — o LLM nunca recebe
 * uma URL de catálogo vencido para decidir sozinho se pode mandar.
 */
export function buildCatalogAvailabilityPayload(
  config: Pick<CatalogConfig, "ativo" | "urlCatalogo" | "validUntil">,
  now: Date
): { catalogKnown: boolean; sendable: boolean; urlCatalogo: string | null; validUntil: string | null } {
  const sendable = isCatalogSendable({ ativo: config.ativo, urlCatalogo: config.urlCatalogo, validUntil: config.validUntil }, now);
  return {
    catalogKnown: true,
    sendable,
    urlCatalogo: sendable ? config.urlCatalogo : null,
    validUntil: config.validUntil,
  };
}

/** Exportada na Fase E.2.35 (antes privada) — reusada por commercial_quote_orchestrator.ts, mesma implementação, nenhuma mudança de comportamento. */
export async function resolveClienteNome(channelPhone: string | null | undefined): Promise<string> {
  if (!channelPhone) return "Cliente WhatsApp";
  try {
    const clientes = await fsRead<Cliente[]>("clientes");
    const cliente = clientes ? encontrarPorTelefone(channelPhone, clientes, (c) => c.tel) : null;
    return cliente?.nome || "Cliente WhatsApp";
  } catch {
    return "Cliente WhatsApp";
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. VALERIA_GET_CATALOG — seção 10 do plano.
// Não retorna custo/margem/dados internos; não lista tamanho cujo SKU Vitre
// não seja elegível para a V2 (evaluateValeriaV2ProductEligibility — NÃO o
// gate legado produtoElegivelValeria/ativoValeria, ver valeria_v2_eligibility.ts).
// Estar referenciado no grupo (t.vitreProductId) já é a homologação V2.
// ─────────────────────────────────────────────────────────────────────────────
export const valeriaGetCatalog = RUN_OPTS.https.onRequest(async (req, res) => {
  const ppl = await pipeline(req, res, "valeriaGetCatalog");
  if (!ppl) return;
  const { ctx } = ppl;

  // H (endurecimento operacional) — gate de feature flag: nenhuma lógica
  // V2 roda para fora da allowlist, mesmo que a Tool já esteja deployada.
  if (!(await valeriaV2EnabledForPhone(ctx.channelPhone ?? null))) {
    res.status(403).json(err("V2_DISABLED", "ValerIA 2.0 não está habilitada para este número.", { communicableToCustomer: false }));
    return;
  }

  try {
    const body = req.body as Record<string, unknown>;
    const categoria = String(body["categoria"] || "").trim();
    if (!categoria) {
      res.status(400).json(err("MISSING_CATEGORIA", "Informe a categoria do catálogo.", { communicableToCustomer: false }));
      return;
    }

    const config = await getActiveCatalogConfig(categoria);
    if (!config) {
      // Rodada "qualificação comercial" (2026-10-21) — categoria não é um
      // catálogo Vitre (SKU/preço fixo) — pode ser um catálogo de
      // REFERÊNCIA (troféu, tampa de caixa, placa — catalog_comercial.ts),
      // sem SKU nenhum, só um link para apresentar como referência visual.
      // Mesmo contrato de disponibilidade/sendable, nunca inventa link.
      const configComercial = await getActiveCatalogComercialConfig(categoria);
      if (configComercial) {
        const disponibilidadeComercial = buildCatalogAvailabilityPayload(configComercial, new Date());
        res.json(
          ok(
            {
              categoria,
              disponivel: true,
              ...disponibilidadeComercial,
              mensagemPadrao: configComercial.mensagemPadrao ?? null,
              grupos: [], // catálogo de referência não tem modelos/tamanhos/SKU estruturados
            },
            { communicableToCustomer: false, verified: true }
          )
        );
        return;
      }
      res.json(
        ok(
          { categoria, disponivel: false, catalogKnown: false, sendable: false, urlCatalogo: null, validUntil: null, grupos: [] },
          { communicableToCustomer: false, verified: true }
        )
      );
      return;
    }
    const disponibilidade = buildCatalogAvailabilityPayload(config, new Date());

    const grupos = [];
    for (const g of config.grupos) {
      const tamanhosElegiveis: Array<{ tamanho: string; larguraCm: number; alturaCm: number; profundidadeCm: number | null; productId: string; sku: string; nome: string; precoVenda: number | null }> = [];
      for (const t of g.tamanhos) {
        const produto = await loadVitreProduct(t.vitreProductId);
        const eligibility = evaluateValeriaV2ProductEligibility(produto, { homologadoNoGrupoV2: true, catalogGroupId: g.catalogGroupId });
        if (!eligibility.eligible || !produto || !produto.id) continue; // nunca lista produto inelegível para V2 como opção
        tamanhosElegiveis.push({
          tamanho: t.tamanho,
          larguraCm: t.larguraCm,
          alturaCm: t.alturaCm,
          profundidadeCm: t.profundidadeCm ?? null,
          productId: produto.id, // ID real — necessário para o pipeline (seção 10: "pode retornar IDs")
          sku: produto.sku || t.vitreProductSku, // SKU comercial — distinto do id (contrato Fase C)
          nome: produto.nome || g.nome,
          precoVenda: produto.precoVenda ?? null, // preço de catálogo publicado — nunca custo/margem
        });
      }
      // Fase D.2.2: grupo continua sendo OFERECIDO mesmo sem nenhum tamanho
      // elegível — é um modelo comercial conhecido do catálogo (a ValerIA
      // precisa reconhecer "Modelo 07" mesmo sem SKU no ERP). `tamanhos:[]`
      // sinaliza catálogo comercial sem produto operacional; a Tool de
      // qualificação (valeriaUpdateCatalogQualification) trata isso como
      // CATALOG_KNOWN_NO_OPERATIONAL_MATCH, nunca inventa SKU/preço.
      grupos.push({
        catalogGroupId: g.catalogGroupId,
        nome: g.nome,
        aliases: g.aliases,
        materialPadrao: g.materialPadrao ?? null,
        espessuraPadraoMm: g.espessuraPadraoMm ?? null,
        catalogSubtype: g.catalogSubtype ?? null,
        operationallyMapped: tamanhosElegiveis.length > 0,
        tamanhos: tamanhosElegiveis,
      });
    }

    res.json(
      ok(
        { categoria, disponivel: grupos.length > 0, ...disponibilidade, grupos },
        { communicableToCustomer: false, verified: true }
      )
    );
  } catch (e) {
    console.error("[valeriaGetCatalog]", (e as Error).message);
    res.status(500).json(err("INTERNAL_ERROR", "Erro ao consultar catálogo."));
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. VALERIA_UPDATE_CATALOG_QUALIFICATION — seção 11/12/13 do plano.
// O LLM manda sinais extraídos (nunca uma decisão final); o backend resolve
// (resolveProductMatch), REVALIDA qualquer productId candidato contra o
// Firestore (validateMatchedProduct — nunca confia cego), funde no draft,
// calcula o que falta e devolve nextAction/questionContext estruturados
// (nunca texto pronto).
// ─────────────────────────────────────────────────────────────────────────────
export const valeriaUpdateCatalogQualification = RUN_OPTS_HANDOFF.https.onRequest(async (req, res) => {
  const ppl = await pipeline(req, res, "valeriaUpdateCatalogQualification");
  if (!ppl) return;
  const { ctx } = ppl;

  // H (endurecimento operacional) — gate de feature flag: nenhuma
  // transição determinística (rascunho/handoff/TechnicalBriefing) roda
  // para fora da allowlist, mesmo que a Tool já esteja deployada.
  if (!(await valeriaV2EnabledForPhone(ctx.channelPhone ?? null))) {
    res.status(403).json(err("V2_DISABLED", "ValerIA 2.0 não está habilitada para este número.", { communicableToCustomer: false }));
    return;
  }

  try {
    const body = req.body as Record<string, unknown>;

    // Fase E.2 — borda HTTP: aceita tipos nativos OU as mesmas strings que
    // o ChatVolt manda (schema JSON dele só comprova "type":"string" —
    // ver http_field_parsers.ts). Depois deste ponto, todo o resto do
    // pipeline (resolveProductMatch, mergeSignalsIntoDraft,
    // qualification_engine...) recebe exatamente os mesmos tipos nativos
    // de sempre — nenhuma lógica de negócio muda.
    let parsedBody;
    try {
      parsedBody = parseUpdateQualificationBody(body);
    } catch (e) {
      if (e instanceof FieldParseError) {
        res.status(400).json(err("VALIDATION_ERROR", e.message, { communicableToCustomer: false }));
        return;
      }
      throw e;
    }

    // Fase E.1.2 — derivado UMA VEZ por chamada, direto do atendimento real
    // (nunca inferido/vindo do LLM); só usado quando o draft ainda não
    // existe — um draft já persistido carrega isTest do turno em que foi
    // criado (mergeSignalsIntoDraft preserva o campo em todo turno seguinte).
    const draftAtual = (await loadCatalogDraft(ctx.conversationId)) || emptyCatalogDraft(ctx.conversationId, null, await deriveIsTest(ctx.conversationId));

    const categoria = parsedBody.categoria || draftAtual.category || null;
    const configs = categoria ? [await getActiveCatalogConfig(categoria)].filter(Boolean) : await getAllActiveCatalogConfigs();
    const groups: CatalogGroup[] = configs.flatMap((c) => catalogGroupsFromConfig(c!));

    const signals: ResolutionSignals = {
      categoria,
      explicitSkuOrProductId: parsedBody.explicitSkuOrProductId,
      groupNameOrAlias: parsedBody.groupNameOrAlias,
      catalogSizeLabel: parsedBody.catalogSizeLabel,
      exactDimensionsCm: parsedBody.exactDimensionsCm,
      vagueSizeHintCm: parsedBody.vagueSizeHintCm,
      customerExplicitlyRequestsCustom: parsedBody.customerExplicitlyRequestsCustom,
      contextCatalogGroupId: draftAtual.baseCatalogGroupId || draftAtual.catalogGroupId || null,
      contextMatchedProductId: draftAtual.matchedProductId || draftAtual.baseProductId || null,
      contextMatchedProductSku: draftAtual.matchedProductSku || draftAtual.baseProductSku || null,
      clientConfirmedSuggestedOption: parsedBody.clientConfirmedSuggestedOption,
      // Fase E.2.42 — mesmo array que já alimenta fieldUpdate.personalization
      // abaixo, também repassado ao resolver para a decisão
      // cosmético×estrutural (regra 4b de product_resolution.ts).
      personalization: parsedBody.personalization,
    };

    let resolution: ResolutionResult = resolveProductMatch(signals, groups);

    // SEGURANÇA (seção 12): todo matchedProductId candidato é revalidado
    // contra o Firestore antes de ser aceito — nunca confiamos no SKU só
    // porque resolveProductMatch (que nem sabe se o produto está
    // ativo/elegível hoje — ele só sabe geometria de catálogo) devolveu um.
    let matchedProductName: string | null = null;
    if (resolution.matchedProductId) {
      const group = findGroupOf(groups, resolution.catalogGroupId);
      const produto = await loadVitreProduct(resolution.matchedProductId);
      const validation = validateMatchedProduct(resolution.matchedProductId, group, produto);
      if (!validation.valid) {
        console.warn(
          `[valeriaUpdateCatalogQualification] productId candidato rejeitado (${validation.reasonCode}): ${resolution.matchedProductId}`
        );
        resolution = {
          ...resolution,
          resolutionType: "AMBIGUOUS",
          matchedProductId: null,
          matchedProductSku: null,
          clientConfirmed: false,
          matchConfidence: 0,
          reasonCode: `REJECTED_${validation.reasonCode}`,
        };
      } else {
        matchedProductName = produto!.nome || null;
      }
    }

    const fieldUpdate: FieldUpdate = {
      category: categoria,
      quantity: parsedBody.quantity,
      customDimensions: parsedBody.customDimensions,
      personalization: parsedBody.personalization,
      desiredDeadline: parsedBody.desiredDeadline,
      deliveryData: parsedBody.deliveryData,
    };

    const draftAtualizado = mergeSignalsIntoDraft(draftAtual, resolution, fieldUpdate, "CUSTOMER");
    const qualification = computeQualificationState(draftAtualizado);
    draftAtualizado.qualificationStatus = qualification.qualificationStatus;
    draftAtualizado.missingFields = qualification.missingFields;

    await saveCatalogDraft(draftAtualizado);

    const persistence: QualificationPersistence = {
      qualificationUpdated: true,
      technicalBriefingUpdated: false,
      catalogDraftCreated: false,
      quoteReviewCreated: false,
      productMappingReviewRequested: false,
      unsupportedHandoffRequested: false,
    };

    // ── Transição determinística 1: catálogo completo → cria rascunho Vitre
    // + aciona QUOTE_REVIEW NESTA MESMA CHAMADA (seções 3/5 do endurecimento
    // — elimina LLM precisar chamar criar_rascunho_vitre depois). Idempotente
    // via doc id determinístico (vitre_draft_writer.ts) — B/C dos testes.
    if (qualification.qualificationStatus === "READY_CATALOG_DRAFT" && !draftAtualizado.promovido) {
      const produtoFinal = await loadVitreProduct(draftAtualizado.matchedProductId!);
      const groupFinal = findGroupOf(groups, draftAtualizado.catalogGroupId);
      const validacaoFinal = validateMatchedProduct(draftAtualizado.matchedProductId, groupFinal, produtoFinal);
      // Revalidação final antes de gastar dinheiro/ação real (seção 15 —
      // nunca forçar draft como pronto sem essa checagem, mesmo que já
      // tenha passado por aqui antes: dados podem ter mudado entre chamadas).
      if (validacaoFinal.valid && produtoFinal?.precoVenda) {
        const clienteNome = await resolveClienteNome(ctx.channelPhone);
        const draftResult = await createVitreDraftIfNotExists({
          conversationId: ctx.conversationId,
          organizationId: ctx.organizationId,
          clienteNome,
          produto: { id: produtoFinal.id!, sku: produtoFinal.sku || draftAtualizado.matchedProductSku!, nome: produtoFinal.nome || "", precoVenda: produtoFinal.precoVenda },
          quantity: draftAtualizado.fields.quantity!,
          // Fase E.2.42 — personalização cosmética (ex.: "Quero essa caixa M
          // com meu logo") preserva o SKU/preço Vitre (product_resolution.ts,
          // regra 4b) mas precisa chegar à revisão humana de algum jeito —
          // reaproveita o campo observacoes já existente e já lido de volta
          // pelo wizard Vitre (vitreOrcAbrirRascunho), nunca um adicional
          // pago/preço alterado automaticamente.
          observacoes: formatPersonalizationForObservacoes(draftAtualizado.fields.personalization),
        });
        persistence.catalogDraftCreated = true;

        const quoteReviewResult = await requestQuoteReview({
          conversationId: ctx.conversationId,
          organizationId: ctx.organizationId,
          motivo: "QUOTE_REVIEW",
          requestId: `valeria2_quote_review_${ctx.conversationId}`,
        });
        persistence.quoteReviewCreated = quoteReviewResult.ok || quoteReviewResult.jaSolicitado;

        await markCatalogDraftPromoted(ctx.conversationId, "vitre_rascunho", draftResult.id);
        draftAtualizado.promovido = true;
        draftAtualizado.promovidoParaTipo = "vitre_rascunho";
        draftAtualizado.promovidoParaId = draftResult.id;
      }
    } else if (
      // ── Transição determinística 1b (Fase D.2.2): modelo comercial
      // CONHECIDO, mas sem productId operacional — qualificação comercial
      // completa (normalmente só quantidade) → NUNCA cria vitre_orcamentos,
      // só aciona revisão humana com motivo PRODUCT_MAPPING_REQUIRED.
      qualification.qualificationStatus === "READY_FOR_PRODUCT_MAPPING_REVIEW" &&
      !draftAtualizado.promovido
    ) {
      const mappingReviewResult = await requestQuoteReview({
        conversationId: ctx.conversationId,
        organizationId: ctx.organizationId,
        motivo: "PRODUCT_MAPPING_REQUIRED",
        requestId: `valeria2_product_mapping_${ctx.conversationId}`,
      });
      persistence.productMappingReviewRequested = mappingReviewResult.ok || mappingReviewResult.jaSolicitado;

      await markCatalogDraftPromoted(ctx.conversationId, "product_mapping_review", draftAtualizado.catalogGroupId || "sem_grupo");
      draftAtualizado.promovido = true;
      draftAtualizado.promovidoParaTipo = "product_mapping_review";
      draftAtualizado.promovidoParaId = draftAtualizado.catalogGroupId;
    } else if (
      // ── Transição determinística 1c (Fase E.2.42) — categoria fora de
      // qualquer catálogo ativo. Antes desta fase, UNSUPPORTED não
      // disparava nada deterministicamente — dependia só do LLM dizer a
      // frase canônica (ESCALATE_UNSUPPORTED), sem nenhuma escrita real.
      // Nunca cria vitre_orcamentos nem orçamento VR automático — só
      // encaminha para revisão humana, mesmo padrão de PRODUCT_MAPPING_REQUIRED.
      qualification.qualificationStatus === "UNSUPPORTED" &&
      !draftAtualizado.promovido
    ) {
      const unsupportedResult = await requestQuoteReview({
        conversationId: ctx.conversationId,
        organizationId: ctx.organizationId,
        motivo: "UNSUPPORTED_PRODUCT",
        requestId: `valeria2_unsupported_${ctx.conversationId}`,
      });
      persistence.unsupportedHandoffRequested = unsupportedResult.ok || unsupportedResult.jaSolicitado;

      await markCatalogDraftPromoted(ctx.conversationId, "unsupported_handoff", categoria || "categoria_desconhecida");
      draftAtualizado.promovido = true;
      draftAtualizado.promovidoParaTipo = "unsupported_handoff";
      draftAtualizado.promovidoParaId = categoria || "categoria_desconhecida";
    } else if (draftAtualizado.promovido) {
      // C. chamada repetida depois de já promovido — não recria nada, só reporta
      // o que já tinha sido feito (diferencia por tipo, nunca mistura os dois).
      if (draftAtualizado.promovidoParaTipo === "vitre_rascunho") {
        persistence.catalogDraftCreated = true;
        persistence.quoteReviewCreated = true;
      } else if (draftAtualizado.promovidoParaTipo === "product_mapping_review") {
        persistence.productMappingReviewRequested = true;
      } else if (draftAtualizado.promovidoParaTipo === "unsupported_handoff") {
        persistence.unsupportedHandoffRequested = true;
      }
    }

    // ── Transição determinística 2: personalizado → semeia o
    // TechnicalBriefing existente NESTA MESMA CHAMADA (seção 7 — mesmo
    // codebase, reuso direto, sem cadeia LLM→atualizar_briefing_tecnico).
    // Rodada "qualificação comercial" (2026-10-21) — calculado fora do `if`
    // abaixo para alimentar `computeNextAction` mesmo quando o briefing já
    // existia de um turno anterior (ROUTED_TO_CUSTOM se repete turno a
    // turno enquanto a qualificação não termina).
    let technicalNextField: string | null = null;
    let technicalCategoryAtual: CategoriaComercial | null = null;

    if (qualification.qualificationStatus === "ROUTED_TO_CUSTOM") {
      const receita = categoria ? CATEGORIA_PARA_RECEITA[categoria] : null;
      const groupCustom = findGroupOf(groups, draftAtualizado.baseCatalogGroupId);
      const atual = await loadTechnicalBriefing(ctx.conversationId);
      // Setado só UMA vez (primeiro seed) — turnos seguintes mandam
      // undefined e mergeTechnicalBriefing preserva o que já foi gravado.
      const categoriaComercialParaPatch = atual.categoriaComercial == null ? categoriaComercialDe(categoria) : undefined;
      const patch = buildCustomTechnicalBriefingPatch({
        baseCatalogGroupId: draftAtualizado.baseCatalogGroupId,
        baseProductId: draftAtualizado.baseProductId,
        baseProductSku: draftAtualizado.baseProductSku,
        receitaProductId: receita,
        quantity: draftAtualizado.fields.quantity,
        customDimensions: draftAtualizado.fields.customDimensions,
        espessuraPadraoMmDoGrupo: groupCustom?.espessuraPadraoMm ?? null,
        thicknessMmAtual: atual.thicknessMm,
        isTest: draftAtualizado.isTest,
        categoriaComercial: categoriaComercialParaPatch,
        categorySignals: parsedBody.categoryQualificationSignals,
      });
      const atualizado = mergeTechnicalBriefing(atual, patch);
      await saveTechnicalBriefing(ctx.conversationId, atualizado);
      persistence.technicalBriefingUpdated = true;
      const gaps = computeQualificationGaps(atualizado);
      technicalNextField = gaps.nextField;
      technicalCategoryAtual = gaps.category;
      // A criação real do orçamento personalizado (draft_valeria) continua
      // sendo responsabilidade do pipeline já existente (orchestrator/
      // action_executor), acionado automaticamente na PRÓXIMA chamada de
      // buscar_contexto_da_conversa — que o prompt já instrui a ValerIA a
      // chamar a cada turno. Não duplicamos essa lógica aqui (seção 9: menor
      // mudança possível) — ver relatório desta etapa para o detalhamento.
    }

    const groupOfDraft = findGroupOf(groups, draftAtualizado.catalogGroupId);
    const next = computeNextAction(qualification, {
      matchedProductName,
      suggestedOptionLabel: resolution.suggestedOption ? `${resolution.suggestedOption.tamanho} (${resolution.suggestedOption.larguraCm}x${resolution.suggestedOption.alturaCm}cm)` : null,
      groupName: groupOfDraft?.nome ?? null,
      catalogDraftCreatedThisCall: persistence.catalogDraftCreated,
      technicalNextField,
      technicalCategory: technicalCategoryAtual,
    });

    const output = buildQualificationOutput(draftAtualizado, qualification, next, persistence);

    res.json(ok(output, { communicableToCustomer: false, verified: true }));
  } catch (e) {
    console.error("[valeriaUpdateCatalogQualification]", (e as Error).message);
    res.status(500).json(err("INTERNAL_ERROR", "Erro ao atualizar qualificação de catálogo."));
  }
});
