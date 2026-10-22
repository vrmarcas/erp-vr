/**
 * meta_custom_quote_orchestrator.ts — Fase 3.6D (2026-10-21).
 *
 * Conecta o briefing técnico qualificado (caixa/troféu/placa
 * personalizado) ao mecanismo de orçamento JÁ EXISTENTE e JÁ TESTADO do
 * ERP (`action_executor.ts::executeCalculateQuote`/`executeCreateQuote`,
 * que por sua vez reaproveita `quote_core.ts`/`pricing.ts` — NUNCA
 * reimplementados aqui, nem uma fórmula/coeficiente novo).
 *
 * ÚNICA responsabilidade nova deste módulo: corrigir a identidade que
 * `action_executor.ts` recebe. Essas funções foram escritas para o canal
 * Chatvolt, onde `conversationId` JÁ é um `atendimentoId` real (mesmo
 * padrão documentado na Fase 3.6B) — `executeCreateQuote` lê/escreve
 * `atendimentos/{conversationId}` diretamente. O canal Meta usa
 * `phoneNumberId__from`, que nunca é esse id real. Este módulo resolve o
 * `atendimentoId` real (ponte da Fase 3.6B) e o alimenta no lugar de
 * `context.conversationId` — nunca o contrário, nunca uma segunda cópia
 * da lógica de preço/criação de orçamento.
 *
 * REGRA DE OURO (seção 1 do pedido): "não criar fórmulas, coeficientes,
 * valores, SKUs ou regras comerciais presumidas". Este módulo NUNCA
 * decide elegibilidade, preço ou SKU — só prepara a identidade e
 * encaminha o resultado estruturado (nunca um valor numérico) de volta
 * para `meta_brain_tools.ts`, que nunca expõe preço bruto ao LLM.
 *
 * TROFÉU nunca tem cálculo automático (computeTechnicalReadiness sempre
 * `ready:false` para `categoriaComercial==="trofeu"` — decisão já
 * existente, preservada sem alteração) — este módulo nunca tenta
 * `executeCalculateQuote` para troféu; vai direto para handoff humano com
 * o briefing estruturado.
 *
 * ESCOPO DESTA FASE: só grava no Firestore Emulator (restrição explícita
 * da rodada). Gate de ambiente estrito — mais rígido que
 * `assertEnvironmentForExternalEffect` (que permite produção): aqui,
 * SÓ "homologacao" autoriza qualquer escrita; "production"/"indeterminado"
 * bloqueiam sempre, mesmo que `environment_guard.ts` permitisse produção
 * para outros efeitos (handoff humano, por exemplo, já é seguro em
 * produção desde a Fase 3.1A — orçamento automático via canal Meta NUNCA
 * é autorizado nesta fase, em nenhum ambiente real).
 */
import * as admin from "firebase-admin";
import type { TrustedExecutionContext } from "./meta_brain_execution_context";
import { resolveRuntimeEnvironment } from "./environment_guard";
import { resolveOrCreateIdentity } from "./meta_identity_bridge";
import { requestQuoteReview } from "./human_handoff";
import type { TechnicalBriefing, CategoriaComercial } from "./technical_briefing";
import { executeCalculateQuote, executeCreateQuote, type CalculateQuoteExecutionResult, type CreateQuoteExecutionResult } from "./action_executor";
import { loadLastEligibleSimulation } from "./technical_briefing_store";
import { fsRead } from "./kv_store";
import type { Cliente } from "./types";

export type CustomQuoteOutcome =
  | "DRAFT_CREATED_PENDING_REVIEW" // orçamento pré-criado (status "pre_orc_valeria"), handoff acionado — nunca comunicado ao cliente como preço final
  | "NEEDS_MORE_INFO" // motor de preço real sinalizou campos faltantes (não deveria acontecer se customBriefingReady já era true, mas nunca assumido)
  | "REQUIRES_HUMAN_VALIDATION" // item sem fonte canônica de preço, ou identidade/cliente não confirmados — SEMPRE handoff, nunca orçamento
  | "UNSUPPORTED" // fora do que o motor cobre
  | "TEMPORARILY_UNAVAILABLE" // config financeira indisponível — nunca um preço inventado como fallback
  | "ALWAYS_HUMAN_TROFEU" // troféu — nunca calcula automático, por design
  | "ALREADY_PREPARED" // idempotência — já havia sido preparado antes para este atendimento (ver draft.promovido no chamador)
  | "ENVIRONMENT_BLOCKED" // ambiente não é homologação — nunca prossegue
  | "IDENTITY_UNRESOLVED"; // ponte de identidade (Fase 3.6B) não conseguiu resolver — nunca prossegue com um conversationId cru

export interface CustomQuoteResult {
  outcome: CustomQuoteOutcome;
  orcamentoId: string | null;
  atendimentoId: string | null;
  handoffRequested: boolean;
  /** Nunca um valor numérico — só o motivo estruturado, para auditoria/depuração. Jamais repassado ao LLM como preço. */
  reason: string | null;
}

function fail(outcome: CustomQuoteOutcome, reason: string | null = null): CustomQuoteResult {
  return { outcome, orcamentoId: null, atendimentoId: null, handoffRequested: false, reason };
}

async function loadClienteById(clienteId: string | null): Promise<Cliente | null> {
  if (!clienteId) return null;
  const clientes = (await fsRead<Cliente[]>("clientes")) || [];
  return clientes.find((c) => c.id === clienteId) ?? null;
}

async function triggerHumanHandoff(atendimentoId: string, organizationId: string, motivo: string): Promise<boolean> {
  const result = await requestQuoteReview({
    conversationId: atendimentoId, // ver nota de topo — contrato real espera o atendimentoId real aqui, nunca o conversationId da Meta
    organizationId,
    motivo,
    requestId: `meta_custom_quote_${atendimentoId}_${motivo}`,
  });
  return result.ok || result.jaSolicitado;
}

export async function prepareCustomQuote(
  context: TrustedExecutionContext,
  briefing: TechnicalBriefing,
  category: CategoriaComercial,
  opts: { isTest: boolean }
): Promise<CustomQuoteResult> {
  const env = resolveRuntimeEnvironment();
  if (env !== "homologacao") {
    return fail("ENVIRONMENT_BLOCKED", `ambiente atual="${env}" — Fase 3.6D só autoriza homologação/Firestore Emulator.`);
  }

  const identity = await resolveOrCreateIdentity(context);
  if (!identity.ok) {
    return fail("IDENTITY_UNRESOLVED", identity.reason);
  }
  const { atendimentoId, organizationId, clienteId } = identity.record;

  // Troféu nunca precifica automaticamente — vai direto para handoff
  // humano com o briefing já estruturado (nunca tenta quote_core).
  if (category === "trofeu") {
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, "CUSTOM_TROFEU_HUMAN_REQUIRED");
    return { outcome: "ALWAYS_HUMAN_TROFEU", orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: "Troféu não tem receita/geometria automatizada — orçamento sempre humano." };
  }

  const calc: CalculateQuoteExecutionResult = await executeCalculateQuote(atendimentoId, briefing, opts.isTest);

  if (!calc.success) {
    // NUNCA inventa preço/elegibilidade — registra a lacuna real que o
    // motor (pricing.ts/quote_core.ts) já reportou e encaminha para
    // revisão humana simulada (nunca cria orçamento neste ramo).
    const outcomeMap: Record<string, CustomQuoteOutcome> = {
      NEEDS_INFORMATION: "NEEDS_MORE_INFO",
      HUMAN_VALIDATION_REQUIRED: "REQUIRES_HUMAN_VALIDATION",
      UNSUPPORTED: "UNSUPPORTED",
      TEMPORARILY_UNAVAILABLE: "TEMPORARILY_UNAVAILABLE",
    };
    const outcome = (calc.eligibility && outcomeMap[calc.eligibility]) || "REQUIRES_HUMAN_VALIDATION";
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, `CUSTOM_QUOTE_${calc.eligibility ?? "NOT_READY"}`);
    return { outcome, orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: calc.reason };
  }

  // ELIGIBLE — motor real calculou um preço válido. NUNCA apresentado ao
  // cliente nesta fase (restrição explícita): só prepara o rascunho
  // (status "pre_orc_valeria", já o nome real desse estado no schema de
  // orçamentos) e aciona revisão humana — a mesma disciplina de
  // "Valéria não fecha venda sozinha" já aplicada em todo o resto do sistema.
  const lastEligibleSimulation = await loadLastEligibleSimulation(atendimentoId);
  if (!lastEligibleSimulation) {
    // Não deveria acontecer (executeCalculateQuote acabou de persistir isso) — fail-closed mesmo assim, nunca assume.
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, "CUSTOM_QUOTE_SIMULATION_MISSING");
    return { outcome: "REQUIRES_HUMAN_VALIDATION", orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: "Simulação elegível não encontrada logo após o cálculo — tratado como falha de identidade/estado, nunca assumido." };
  }

  const cliente = await loadClienteById(clienteId);
  const create: CreateQuoteExecutionResult = await executeCreateQuote({
    conversationId: atendimentoId,
    agentId: "valeria_meta",
    organizationId,
    cliente,
    lead: null,
    channelPhone: context.from,
    lastEligibleSimulation,
  });

  if (!create.success) {
    // Nomes conhecidos: IDENTITY_NOT_READY (nome/telefone do cliente ainda
    // não confirmados — real e esperado enquanto o canal Meta não tiver
    // resolução de nome confiável, ver auditoria Fase 3.6A diretriz 6) e
    // os códigos de simulação (SIMULATION_*, já idempotentes por
    // construção em action_executor.ts). NUNCA inventa um nome/telefone
    // para contornar — registra a lacuna e encaminha para humano.
    const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, `CUSTOM_QUOTE_${create.errorCode}`);
    return { outcome: "REQUIRES_HUMAN_VALIDATION", orcamentoId: null, atendimentoId, handoffRequested: handoffOk, reason: create.reason };
  }

  const handoffOk = await triggerHumanHandoff(atendimentoId, organizationId, "CUSTOM_QUOTE_READY_FOR_REVIEW");
  return { outcome: "DRAFT_CREATED_PENDING_REVIEW", orcamentoId: create.orcamentoId, atendimentoId, handoffRequested: handoffOk, reason: null };
}
