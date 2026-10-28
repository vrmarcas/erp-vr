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
import { resolveOrCreateIdentity } from "./meta_identity_bridge";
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
