/**
 * erp_bridge_orchestrator.ts — Ponte Central↔ERP (2026-10-28).
 *
 * Camada de ORQUESTRAÇÃO que conecta os motores reais já testados desta
 * Central (identidade, catálogo, preço — Etapas 3.6B-3.6D/9H) ao ERP
 * REAL via `erp_bridge_client.ts`, em vez de persistir só localmente no
 * Firestore da própria Central (como `createVitreDraftIfNotExists`/
 * `executeCreateQuote` faziam até aqui — ver pre_orcamento_aggregator.ts,
 * Etapa 9H, NUNCA modificado, continua servindo testes 100% locais).
 *
 * NUNCA recalcula preço/elegibilidade — reusa:
 *   - identidade: `meta_identity_bridge.ts::resolveOrCreateIdentity`
 *     (conversa→atendimento real) + `erp_bridge_client.ts` (cliente real
 *     do ERP, nunca um segundo cadastro).
 *   - Vitre pronto: só repassa SKU/quantidade já escolhidos pelo
 *     chamador para o endpoint real do ERP (valeria_vitre.ts) — a
 *     elegibilidade/preço são revalidados AO VIVO pelo próprio ERP
 *     (mesma revalidação que já protege o motor real, nunca confia no
 *     snapshot do chamador).
 *   - personalizado: reusa `executeCalculateQuote` (quote_core.ts/
 *     pricing.ts reais, intocados) para o CÁLCULO; só a PERSISTÊNCIA
 *     final troca de local (Firestore da Central) para remota (ERP real,
 *     via bridge) — único trecho novo é o mapeamento de campos.
 */
import type { TrustedExecutionContext } from "./meta_brain_execution_context";
import { resolveRuntimeEnvironment } from "./environment_guard";
import { resolveOrCreateIdentity, atendimentoIdForMeta } from "./meta_identity_bridge";
import { requestQuoteReview } from "./human_handoff";
import type { TechnicalBriefing, CategoriaComercial } from "./technical_briefing";
import { executeCalculateQuote, type CalculateQuoteExecutionResult } from "./action_executor";
import { loadLastEligibleSimulation } from "./technical_briefing_store";
import { technicalBriefingFingerprint } from "./technical_briefing";
import {
  consultarClientePorTelefoneNoErp,
  prepararCadastroProvisorioNoErp,
  criarRascunhoVitreNoErp,
  criarRascunhoPersonalizadoNoErp,
  type VitreCriarRascunhoInput,
} from "./erp_bridge_client";
import type { CreateVitreDraftInput, CreateVitreDraftResult } from "./vitre_draft_writer";
import type { CustomQuoteResult } from "./meta_custom_quote_orchestrator";
import { VitreDraftRejectedError } from "./vitre_draft_writer";

export type BridgeOutcome =
  | "DRAFT_CREATED_PENDING_REVIEW"
  | "NEEDS_MORE_INFO"
  | "REQUIRES_HUMAN_VALIDATION"
  | "UNSUPPORTED"
  | "TEMPORARILY_UNAVAILABLE"
  | "ALWAYS_HUMAN_TROFEU"
  | "ENVIRONMENT_BLOCKED"
  | "IDENTITY_UNRESOLVED"
  | "BRIDGE_UNAVAILABLE"; // ERP real não respondeu/rejeitou — nunca inventa um id de orçamento.

export interface BridgeResult {
  outcome: BridgeOutcome;
  orcamentoId: string | null;
  atendimentoId: string | null;
  handoffRequested: boolean;
  reason: string | null;
}

function fail(outcome: BridgeOutcome, reason: string | null = null, atendimentoId: string | null = null): BridgeResult {
  return { outcome, orcamentoId: null, atendimentoId, handoffRequested: false, reason };
}

async function triggerHumanHandoff(atendimentoId: string, organizationId: string, motivo: string): Promise<boolean> {
  const result = await requestQuoteReview({ conversationId: atendimentoId, organizationId, motivo, requestId: `erp_bridge_${atendimentoId}_${motivo}` });
  return result.ok || result.jaSolicitado;
}

/**
 * Identifica o cliente pelo telefone confiável do canal (Meta Cloud API
 * já entrega o `from` validado pela própria Meta — nunca um texto extraído
 * de dentro da mensagem). Consulta o ERP real primeiro; só cria um
 * registro PROVISÓRIO isolado (nunca o cadastro oficial) quando o ERP
 * não resolve.
 */
export async function identificarClienteViaErp(telefoneE164: string, atendimentoId: string): Promise<
  | { status: "cliente_oficial_unico"; clienteId: string }
  | { status: "cliente_provisorio"; clienteProvisorioId: string }
  | { status: "cliente_oficial_ambiguo"; candidateClienteIds: string[] }
> {
  const consulta = await consultarClientePorTelefoneNoErp(telefoneE164);
  if (consulta.status === "single_match" && consulta.clienteId) {
    return { status: "cliente_oficial_unico", clienteId: consulta.clienteId };
  }
  if (consulta.status === "ambiguous" && consulta.candidateClienteIds) {
    return { status: "cliente_oficial_ambiguo", candidateClienteIds: consulta.candidateClienteIds };
  }
  const provisorio = await prepararCadastroProvisorioNoErp(telefoneE164, atendimentoId);
  if (provisorio.status !== "cliente_provisorio" || !provisorio.clienteProvisorioId) {
    throw new Error(`IDENTIDADE_NAO_RESOLVIDA: resposta inesperada do ERP ao preparar cadastro provisório (status=${provisorio.status}).`);
  }
  return { status: "cliente_provisorio", clienteProvisorioId: provisorio.clienteProvisorioId };
}

/**
 * Adaptador com a MESMA assinatura de
 * `vitre_draft_writer.ts::createVitreDraftIfNotExists` — troca só o
 * destino da escrita (ERP real via bridge, em vez do Firestore local da
 * Central). Usado para substituir, por injeção de dependência, o import
 * real em `commercial_quote_orchestrator.ts` (único chamador real,
 * `executeReadyCatalogDraftSideEffects`) — nenhuma outra linha desse
 * orquestrador muda (resolução de produto/cliente/elegibilidade
 * continuam 100% as mesmas, nunca reimplementadas aqui).
 */
/**
 * Adaptador com a MESMA assinatura de
 * `commercial_quote_orchestrator.ts::executeReadyCatalogDraftSideEffects`
 * — pensado para `REAL_ATUALIZAR_QUALIFICACAO_DEPS.
 * executeReadyCatalogDraftSideEffects` (meta_brain_tools.ts). Reusa a
 * função real por INJEÇÃO DE DEPENDÊNCIA (parâmetro opcional
 * `draftWriter`, nunca uma cópia/reimplementação) — toda a resolução de
 * produto/cliente/elegibilidade continua a mesma, só a persistência
 * final do rascunho Vitre vai para o ERP real via bridge.
 */
export async function executeReadyCatalogDraftSideEffectsViaErpBridge(
  input: Parameters<typeof import("./commercial_quote_orchestrator").executeReadyCatalogDraftSideEffects>[0]
): ReturnType<typeof import("./commercial_quote_orchestrator").executeReadyCatalogDraftSideEffects> {
  const { executeReadyCatalogDraftSideEffects } = await import("./commercial_quote_orchestrator");
  return executeReadyCatalogDraftSideEffects(input, createVitreDraftViaErpBridge);
}

export async function createVitreDraftViaErpBridge(input: CreateVitreDraftInput): Promise<CreateVitreDraftResult> {
  if (!input.clienteNome || !input.clienteNome.trim()) {
    throw new VitreDraftRejectedError("CLIENT_NAME_MISSING", "clienteNome vazio — rascunho rejeitado, nunca grava sem identificação do cliente.");
  }
  // ACHADO REAL (rodada "preparação final", 2026-10-28, confirmado pelo
  // teste integrado webhook_e2e_check.ts, cenário de atendimento misto):
  // esta função recebe `input.conversationId` no formato CRU da Meta
  // (`conversationIdFor`, phoneNumberId__from — GARANTIDO por
  // `validateTrustedExecutionContext`, nunca mudado aqui), enquanto
  // `prepareCustomQuoteViaErpBridge` (abaixo) persiste o `atendimentoId`
  // RESOLVIDO (`atendimentoIdForMeta`, meta_{organizationId}__
  // phoneNumberId__from). Os dois chegavam ao ERP com valores DIFERENTES
  // de `conversationId` para o MESMO atendimento real — a fila do
  // vendedor (index.html::preOrcValeriaRender, que agrupa por
  // `conversationId`/`atendimentoId` lido de volta do documento) mostrava
  // dois atendimentos separados em vez de um só, e o lock de revisão
  // (keyed pelo atendimentoId resolvido) nunca batia com a linha Vitre.
  // Correção MÍNIMA: recalcula o MESMO `atendimentoId` determinístico
  // (`atendimentoIdForMeta`, já usado pelo lado personalizado — nunca uma
  // segunda fórmula) a partir do `conversationId` cru recebido (que é
  // sempre `phoneNumberId__from`, por construção de
  // `conversationIdFor` — nunca outro formato chega aqui) e envia ESSE
  // valor ao ERP, nunca o cru. Puramente determinístico, sem I/O extra —
  // nunca chama `resolveOrCreateIdentity` (que grava em `atendimentos`)
  // só para isto.
  const separatorIdx = input.conversationId.indexOf("__");
  const atendimentoIdParaErp =
    separatorIdx < 0
      ? input.conversationId // formato inesperado — nunca trava a escrita, só não normaliza (fail-soft, nunca fail-closed aqui).
      : atendimentoIdForMeta(input.organizationId, input.conversationId.slice(0, separatorIdx), input.conversationId.slice(separatorIdx + 2));
  const requestId = `vitre_bridge_${atendimentoIdParaErp}`;
  try {
    const r = await criarRascunhoVitreNoErp({
      conversationId: atendimentoIdParaErp, organizationId: input.organizationId, clienteNome: input.clienteNome,
      requestId, itens: [{ sku: input.produto.sku, qtd: input.quantity }],
    });
    if (!r.ok) {
      const reason = (r.error || "").split(":")[0];
      if (reason === "PRODUTO_NAO_ELEGIVEL" || reason === "PRODUTO_NAO_ENCONTRADO") {
        throw new VitreDraftRejectedError("PRODUCT_INACTIVE", r.error || "Produto recusado pelo ERP.");
      }
      throw new Error(`ERP_REJEITOU_RASCUNHO_VITRE: ${r.error || "motivo desconhecido"}`);
    }
    return { id: r.id || requestId, jaProcessado: !!r.jaProcessado, total: r.total ?? 0 };
  } catch (e) {
    if (e instanceof VitreDraftRejectedError) throw e;
    throw new Error(`BRIDGE_UNAVAILABLE: ${e instanceof Error ? e.message : "erro desconhecido ao criar rascunho Vitre no ERP"}`);
  }
}

/**
 * Vitre pronto: repassa a escolha de SKU/quantidade (já feita pelo
 * chamador contra o catálogo real — ver buscarCatalogoVitreNoErp) para o
 * ERP, que revalida elegibilidade/preço ao vivo antes de criar o
 * rascunho (vitre_orcamentos real).
 */
export async function prepararRascunhoVitreViaErp(input: VitreCriarRascunhoInput): Promise<BridgeResult> {
  try {
    const r = await criarRascunhoVitreNoErp(input);
    if (!r.ok) return fail("REQUIRES_HUMAN_VALIDATION", r.error || "ERP recusou o rascunho Vitre.", input.conversationId);
    const handoffOk = await triggerHumanHandoff(input.conversationId, input.organizationId, "VITRE_READY_FOR_REVIEW");
    return { outcome: "DRAFT_CREATED_PENDING_REVIEW", orcamentoId: r.id || null, atendimentoId: input.conversationId, handoffRequested: handoffOk, reason: null };
  } catch (e) {
    return fail("BRIDGE_UNAVAILABLE", e instanceof Error ? e.message : "Erro desconhecido ao chamar o ERP.", input.conversationId);
  }
}

/**
 * Personalizado: mesma lógica real de `prepareCustomQuote`
 * (meta_custom_quote_orchestrator.ts) até o cálculo — reaproveitado sem
 * alteração (`executeCalculateQuote`). A diferença é só a persistência
 * final: em vez de `executeCreateQuote` (grava local, Firestore da
 * Central), chama o ERP real via bridge.
 */
export async function prepararRascunhoPersonalizadoViaErp(
  context: TrustedExecutionContext,
  briefing: TechnicalBriefing,
  category: CategoriaComercial,
  identidadeCliente: { clienteOficialId: string | null; clienteProvisorioId: string | null },
  clienteNome: string,
  clienteTel: string,
  opts: { isTest: boolean }
): Promise<BridgeResult> {
  const env = resolveRuntimeEnvironment();
  if (env !== "homologacao") {
    return fail("ENVIRONMENT_BLOCKED", `ambiente atual="${env}" — a ponte Central→ERP só está autorizada em homologação/Emulator nesta fase.`);
  }

  const identity = await resolveOrCreateIdentity(context);
  if (!identity.ok) return fail("IDENTITY_UNRESOLVED", identity.reason);
  const { atendimentoId, organizationId } = identity.record;

  if (category === "trofeu") {
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, "CUSTOM_TROFEU_HUMAN_REQUIRED");
    return { outcome: "ALWAYS_HUMAN_TROFEU", orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: "Troféu não tem receita/geometria automatizada — orçamento sempre humano." };
  }

  const calc: CalculateQuoteExecutionResult = await executeCalculateQuote(atendimentoId, briefing, opts.isTest);
  if (!calc.success) {
    const outcomeMap: Record<string, BridgeOutcome> = {
      NEEDS_INFORMATION: "NEEDS_MORE_INFO", HUMAN_VALIDATION_REQUIRED: "REQUIRES_HUMAN_VALIDATION",
      UNSUPPORTED: "UNSUPPORTED", TEMPORARILY_UNAVAILABLE: "TEMPORARILY_UNAVAILABLE",
    };
    const outcome = (calc.eligibility && outcomeMap[calc.eligibility]) || "REQUIRES_HUMAN_VALIDATION";
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, `CUSTOM_QUOTE_${calc.eligibility ?? "NOT_READY"}`);
    return { outcome, orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: calc.reason };
  }

  const simulacao = await loadLastEligibleSimulation(atendimentoId);
  if (!simulacao) {
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, "CUSTOM_QUOTE_SIMULATION_MISSING");
    return { outcome: "REQUIRES_HUMAN_VALIDATION", orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: "Simulação elegível não encontrada logo após o cálculo — tratado como falha, nunca assumido." };
  }

  try {
    const resultado = await criarRascunhoPersonalizadoNoErp({
      conversationId: atendimentoId, organizationId, clienteNome, clienteTel,
      clienteOficialId: identidadeCliente.clienteOficialId, clienteProvisorioId: identidadeCliente.clienteProvisorioId,
      itens: [{
        categoriaComercial: category, descricaoProduto: briefing.productId || category,
        materialValidado: briefing.materialId, espessuraMm: briefing.thicknessMm,
        larguraMm: briefing.dimensions.larguraMm, alturaMm: briefing.dimensions.alturaMm,
        profundidadeMm: briefing.dimensions.profundidadeMm, quantidade: briefing.quantity || 1,
        precoUnitario: briefing.quantity ? simulacao.finalPrice / briefing.quantity : simulacao.finalPrice,
        totalItem: simulacao.finalPrice,
      }],
      total: simulacao.finalPrice,
      // Achado real (2026-10-28): simulacao.simulationId é gerado de novo
      // a cada chamada de executeCalculateQuote, mesmo para o MESMO
      // briefing — usá-lo na chave de idempotência fazia duas chamadas
      // idênticas criarem dois registros no ERP. technicalBriefingFingerprint
      // é estável para o mesmo briefing (mesma lógica que já invalida a
      // simulação quando o briefing muda, ver technical_briefing_store.ts).
      requestId: `erp_bridge_pers_${atendimentoId}_${technicalBriefingFingerprint(briefing)}`,
    });
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, "CUSTOM_QUOTE_READY_FOR_REVIEW");
    return { outcome: "DRAFT_CREATED_PENDING_REVIEW", orcamentoId: resultado.id, atendimentoId, handoffRequested: handoffOk, reason: null };
  } catch (e) {
    return fail("BRIDGE_UNAVAILABLE", e instanceof Error ? e.message : "Erro desconhecido ao chamar o ERP.", atendimentoId);
  }
}

/**
 * Adaptador com a MESMA assinatura de
 * `meta_custom_quote_orchestrator.ts::prepareCustomQuote` — ÚNICO ponto
 * pensado para substituir, por injeção de dependência
 * (`REAL_ATUALIZAR_QUALIFICACAO_DEPS.prepareCustomQuote`, em
 * meta_brain_tools.ts), o caminho que hoje persiste só localmente.
 * Resolve nome (resolveClienteNome, reaproveitado — mesma heurística já
 * usada pelo Vitre, nunca uma segunda) e identidade real no ERP
 * (identificarClienteViaErp) antes de delegar para
 * prepararRascunhoPersonalizadoViaErp.
 */
export async function prepareCustomQuoteViaErpBridge(
  context: TrustedExecutionContext,
  briefing: TechnicalBriefing,
  category: CategoriaComercial,
  opts: { isTest: boolean }
): Promise<CustomQuoteResult> {
  const { resolveClienteNome } = await import("./catalog_tools_helpers");
  const clienteNome = await resolveClienteNome(context.from);
  const clienteTelE164 = context.from.startsWith("+") ? context.from : `+${context.from}`;
  let identidadeCliente: { clienteOficialId: string | null; clienteProvisorioId: string | null } = { clienteOficialId: null, clienteProvisorioId: null };
  try {
    const identidadeErp = await identificarClienteViaErp(clienteTelE164, context.conversationId);
    if (identidadeErp.status === "cliente_oficial_unico") identidadeCliente = { clienteOficialId: identidadeErp.clienteId, clienteProvisorioId: null };
    else if (identidadeErp.status === "cliente_provisorio") identidadeCliente = { clienteOficialId: null, clienteProvisorioId: identidadeErp.clienteProvisorioId };
    // "cliente_oficial_ambiguo": segue sem identidade resolvida — nunca
    // escolhe um candidato sozinha; o rascunho ainda é criado (mesma
    // disciplina de "nunca bloqueia o pré-orçamento por ambiguidade de
    // cadastro", a decisão de qual cliente oficial vincular fica para a
    // revisão humana).
  } catch (e) {
    console.warn(`[erp_bridge_orchestrator] identificação de cliente no ERP falhou (seguindo sem vínculo oficial/provisório): ${e instanceof Error ? e.message : e}`);
  }
  const r = await prepararRascunhoPersonalizadoViaErp(context, briefing, category, identidadeCliente, clienteNome, clienteTelE164, opts);
  // BRIDGE_UNAVAILABLE não existe em CustomQuoteOutcome (contrato real) —
  // mapeado para TEMPORARILY_UNAVAILABLE (já existente, mesma semântica:
  // "nunca inventa preço/elegibilidade, config/serviço indisponível
  // agora") para manter o tipo de retorno 100% compatível com o
  // contrato real que REAL_ATUALIZAR_QUALIFICACAO_DEPS espera.
  const outcome: CustomQuoteResult["outcome"] = r.outcome === "BRIDGE_UNAVAILABLE" ? "TEMPORARILY_UNAVAILABLE" : r.outcome;
  return { outcome, orcamentoId: r.orcamentoId, atendimentoId: r.atendimentoId, handoffRequested: r.handoffRequested, reason: r.reason };
}
