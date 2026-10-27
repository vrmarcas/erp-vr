/**
 * cia_llm_real_mode.ts — Etapa 8B (2026-10-26).
 *
 * Preparação (NUNCA ativação) de um segundo modo experimental para a
 * Central de Inteligência — "llm_real" — em que `ValeriaLlmBrain` usaria
 * um provedor de LLM de verdade (gpt-5-mini, já usado nos pilotos
 * históricos — ver functions-valeria/reports/) em vez do cliente
 * roteirizado (`buildScriptedLlmToolCallingClient`, meta_webhook_local_integration.ts).
 *
 * DESENHO MÍNIMO (reaproveita, nunca duplica):
 *  - Motor de qualificação, guards (`confirmed_field_guard.ts`,
 *    `handoff_detector.ts`) e histórico sintético: já compartilhados pelo
 *    próprio `ValeriaLlmBrain` — nenhuma mudança necessária.
 *  - Execução de ferramentas: `executeToolInShadowMode`
 *    (meta_brain_shadow_tools.ts) — JÁ documentado como estruturalmente
 *    compatível com `ValeriaLlmBrain` (ver `BrainToolExecutor` em
 *    meta_brain_llm.ts) e já comprovado (meta_brain_shadow_commercial_parity*.test.ts)
 *    como fiel à decisão real SEM nunca produzir o efeito real —
 *    reaproveitado aqui tal como está, nenhuma terceira implementação.
 *  - Limite de custo: `CostGuardedLlmClient` (meta_brain_cost_guard.ts),
 *    reaproveitado tal como está.
 *
 * BLOQUEIO ESTRUTURAL (seção 3 do pedido da Etapa 8B): `LLM_REAL_MODE_AUTHORIZED`
 * abaixo é `false` nesta etapa — `assertLlmRealModeAuthorized` SEMPRE lança,
 * para QUALQUER chamador, independente de qualquer parâmetro de request
 * (nunca um parâmetro externo liga isto; só uma mudança de CÓDIGO, em uma
 * etapa futura com autorização explícita, pode flipar esta constante).
 * Isto nunca substitui nem afrouxa `assertSimulacaoCentralAutorizada`
 * (ambiente) nem a recusa pré-existente de `VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real`
 * em `cia_local_simulation.ts` — é uma TERCEIRA camada, adicional.
 */
import * as admin from "firebase-admin";
import { assertSimulacaoCentralAutorizada } from "./environment_guard";

/**
 * Nunca true nesta etapa — ver cabeçalho do arquivo. Mantido como
 * constante de módulo (não uma env var) de propósito: uma env var poderia
 * ser setada por engano num ambiente de deploy; só uma mudança de código
 * revisada é aceita para autorizar este modo no futuro.
 */
export const LLM_REAL_MODE_AUTHORIZED = false as const;

export class LlmRealModeNotAuthorizedError extends Error {
  constructor(operation: string) {
    super(
      `BLOQUEADO: modo "llm_real" ainda não foi autorizado (operação="${operation}"). ` +
        `Esta etapa (8B) só preparou a arquitetura e as provas de isolamento — a ativação exige uma etapa futura explícita que mude LLM_REAL_MODE_AUTHORIZED para true no código, nunca um parâmetro de request.`
    );
    this.name = "LlmRealModeNotAuthorizedError";
  }
}

/**
 * Porta de entrada ÚNICA para qualquer tentativa de usar o modo "llm_real"
 * — sempre chamada ANTES de qualquer outra coisa (antes até de resolver
 * ambiente/credencial), para que o bloqueio seja o primeiro efeito
 * observável, nunca um efeito colateral de uma falha posterior. Também
 * reconfirma `assertSimulacaoCentralAutorizada` (nunca presume que, só
 * porque chegou até aqui, o ambiente já foi checado) — defesa em
 * profundidade, nunca uma substituição.
 */
export function assertLlmRealModeAuthorized(operation: string): void {
  assertSimulacaoCentralAutorizada(operation);
  if (!LLM_REAL_MODE_AUTHORIZED) {
    throw new LlmRealModeNotAuthorizedError(operation);
  }
}

// ── Limite financeiro agregado por BATERIA (seção 4 do pedido) ─────────────

/**
 * ACHADO (seção 4 do pedido, "investigue como impor um limite agregado por
 * bateria"): `CostGuardSessionState` (meta_brain_cost_guard.ts) já acumula
 * custo entre várias EXECUÇÕES desde que compartilhem a MESMA instância em
 * memória — mas cada invocação de `ciaSimularMensagemValeria` é uma
 * Cloud Function `onCall` separada, e instâncias de Function não
 * garantem memória compartilhada entre invocações (podem escalar para
 * zero, ou para várias instâncias concorrentes). Um objeto em memória
 * NUNCA é suficiente para um limite real de BATERIA (múltiplas
 * invocações) — precisa de um contador DURÁVEL. Esta seção fecha essa
 * lacuna com um contador persistido no Firestore do próprio projeto
 * ativo (nunca produção — mesma guarda de ambiente de todo este módulo),
 * em uma coleção isolada dedicada, NUNCA lida/gravada por nenhum outro
 * fluxo.
 */
const BATCH_COST_GUARD_COL = "valeria_meta_homolog_batch_cost_guard";

export interface BatchCostGuardState {
  batchId: string;
  costUsdAccumulated: number;
  callsAccumulated: number;
  createdAt: number;
  updatedAt: number;
}

export class BatchCostGuardExceededError extends Error {
  constructor(batchId: string, costUsdAccumulated: number, maxCostUsdPerBatch: number) {
    super(`BLOQUEADO: bateria "${batchId}" já acumulou US$ ${costUsdAccumulated.toFixed(6)} — excede o teto de US$ ${maxCostUsdPerBatch.toFixed(6)} por bateria. Nenhuma chamada adicional ao provedor de LLM é permitida para esta bateria.`);
    this.name = "BatchCostGuardExceededError";
  }
}

/**
 * Lê (ou cria, zerado) o contador durável desta bateria — nunca inventa um
 * valor inicial diferente de zero.
 */
export async function loadOrCreateBatchCostGuardState(batchId: string): Promise<BatchCostGuardState> {
  const ref = admin.firestore().collection(BATCH_COST_GUARD_COL).doc(batchId);
  const snap = await ref.get();
  if (snap.exists) return snap.data() as BatchCostGuardState;
  const now = Date.now();
  const initial: BatchCostGuardState = { batchId, costUsdAccumulated: 0, callsAccumulated: 0, createdAt: now, updatedAt: now };
  await ref.set(initial);
  return initial;
}

/**
 * Checa o teto ANTES de permitir a próxima chamada — nunca depois (um
 * bloqueio "depois de gastar" não é um bloqueio real). Lança
 * `BatchCostGuardExceededError` (nunca um retorno "quase certo") quando o
 * acumulado já atingiu o teto.
 */
export async function assertBatchCostGuardNotExceeded(batchId: string, maxCostUsdPerBatch: number): Promise<BatchCostGuardState> {
  const state = await loadOrCreateBatchCostGuardState(batchId);
  if (state.costUsdAccumulated >= maxCostUsdPerBatch) {
    throw new BatchCostGuardExceededError(batchId, state.costUsdAccumulated, maxCostUsdPerBatch);
  }
  return state;
}

/**
 * Registra, de forma transacional (nunca uma leitura-depois-escrita sem
 * proteção contra corrida — duas execuções da mesma bateria podem rodar
 * concorrentemente), o custo de UMA chamada real já ocorrida. Chamado
 * DEPOIS de cada chamada ao provedor (nunca antes — o custo real só é
 * conhecido depois da resposta, via `usage`), nunca estimado antes do
 * fato.
 */
export async function recordBatchCost(batchId: string, costUsd: number): Promise<BatchCostGuardState> {
  const ref = admin.firestore().collection(BATCH_COST_GUARD_COL).doc(batchId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const current: BatchCostGuardState = snap.exists ? (snap.data() as BatchCostGuardState) : { batchId, costUsdAccumulated: 0, callsAccumulated: 0, createdAt: now, updatedAt: now };
    const next: BatchCostGuardState = { ...current, costUsdAccumulated: current.costUsdAccumulated + costUsd, callsAccumulated: current.callsAccumulated + 1, updatedAt: now };
    tx.set(ref, next);
    return next;
  });
}

/**
 * NOTA DE GOVERNANÇA (seção 4 do pedido: "não considere o alerta de
 * orçamento do Google Cloud uma trava de gasto"): um alerta de orçamento
 * do Google Cloud (Billing Budget) é só uma NOTIFICAÇÃO assíncrona (e-mail/
 * Pub/Sub) depois que o gasto JÁ ocorreu — não impede nenhuma chamada,
 * não é lido por nenhum código deste projeto, e nunca deve ser apresentado
 * como proteção técnica. As únicas travas técnicas reais deste
 * sistema são: (1) `CostGuardedLlmClient` (por execução/sessão em
 * memória), (2) `assertBatchCostGuardNotExceeded` acima (por bateria,
 * durável), ambas verificadas ANTES de qualquer chamada, nunca depois.
 */
export const GOOGLE_CLOUD_BUDGET_ALERT_IS_NOT_A_SPENDING_LIMIT = true as const;
