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
import { defineSecret } from "firebase-functions/params";
import { assertSimulacaoCentralAutorizada } from "./environment_guard";

/**
 * Etapa 8I (2026-10-27) — credencial OpenAI EXCLUSIVA de homologação da
 * Central, criada manualmente pelo usuário fora desta automação (Secret
 * Manager, projeto `erp-vrmarcas-cia-interna`, `roles/secretmanager.secretAccessor`
 * limitado a este Secret, concedido só à conta de serviço de execução das
 * 2 Functions `cia_valeria`). Mecanismo nativo do Firebase Functions v2
 * (`firebase-functions/params`) — nunca lido via `process.env` direto,
 * nunca hardcoded, nunca a mesma constante/Secret da credencial de
 * PRODUÇÃO (`VALERIA_META_BRAIN_OPENAI_API_KEY`, usada só pelo harness
 * local de pilotos pagos — `local_shadow_harness.ts`). Declarar este
 * parâmetro aqui NUNCA concede acesso por si só: o acesso de execução real
 * só existe porque o IAM binding já foi concedido manualmente (fora desta
 * automação) à conta de serviço exata que roda a Function — esta etapa não
 * cria nem altera nenhum IAM. `.value()` só pode ser chamado em RUNTIME
 * (dentro do corpo de uma Function), nunca no escopo de módulo.
 */
export const CIA_INTERNA_OPENAI_API_KEY_SECRET = defineSecret("VALERIA_CIA_INTERNA_OPENAI_API_KEY");

/**
 * ETAPA 9D (2026-10-27) — ROLLBACK APÓS SUCESSO TOTAL DA REVALIDAÇÃO.
 * A bateria `piloto_2026-10-27_006_caixa_revalidacao` completou as 3
 * mensagens autorizadas COM SUCESSO — a 3ª mensagem ("É para guardar
 * joias."), que tinha falhado na Etapa 9A com `TRUNCATED_RESPONSE`,
 * completou normalmente (`outcome:"sent"`) após a correção 9B
 * (`maxOutputTokens:4000`, versão 25/26). `finalidadeUso:"guardar
 * joias"` corretamente capturado; `thicknessMm:6` corretamente
 * resolvido mesmo sem material (confirma também a correção de
 * sequenciamento de espessura); `materialId` permanece `null`,
 * honestamente, porque o catálogo de materiais continua ausente neste
 * ambiente — nunca inventado. Custo real total: US$0.01230675 (3
 * chamadas), muito abaixo do teto de US$0.25; `pendingReservedUsd:0` ao
 * final. A bateria foi revogada administrativamente (3/3) imediatamente
 * após a 3ª mensagem, antes deste rollback. Mesmo com sucesso total,
 * esta etapa reverte a constante para `false` por desenho — nenhum
 * parâmetro de request pode flipar isto, só uma mudança de código
 * revisada, com deploy dedicado, como esta.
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
 * memória), (2) `assertBatchCostGuardNotExceeded`/a reserva abaixo (por
 * bateria, durável), ambas verificadas ANTES de qualquer chamada, nunca
 * depois.
 */
export const GOOGLE_CLOUD_BUDGET_ALERT_IS_NOT_A_SPENDING_LIMIT = true as const;

/**
 * NOTA DE GOVERNANÇA (Etapa 8F, seção 4 do pedido: "documente a diferença
 * entre limite interno da aplicação e cobrança efetiva do provedor — não
 * apresente o teto interno como garantia absoluta de faturamento
 * externo"):
 *
 *  - O que ESTE módulo garante (limite INTERNO da aplicação): nenhuma
 *    chamada nova ao provedor é INICIADA por este código quando o pior
 *    caso projetado (gasto já registrado + reservas pendentes + pior caso
 *    desta chamada) ultrapassaria `maxCostUsdPerBatch` — ver
 *    `reserveBatchBudget` abaixo. Isso é uma trava real e preventiva,
 *    testada (Etapa 8C), mas só sobre chamadas que PASSAM por este
 *    código.
 *  - O que ESTE módulo NUNCA pode garantir (cobrança efetiva do
 *    provedor): (1) uma chamada iniciada por qualquer OUTRO caminho (ex.:
 *    outro script, outra credencial, uso manual do painel da OpenAI) nunca
 *    passa por este contador — o teto é por BATERIA desta Central, nunca
 *    um teto de conta inteira; (2) o preço efetivamente cobrado pela
 *    OpenAI pode divergir da tabela usada para o "pior caso" (mudança de
 *    preço não refletida em `KNOWN_MODEL_PRICING`, cobrança mínima por
 *    chamada, taxas/impostos locais) — o valor projetado aqui é uma
 *    ESTIMATIVA de engenharia, nunca o valor exato da fatura; (3) uma
 *    falha de rede DEPOIS da OpenAI já ter processado a requisição (mas
 *    antes da resposta chegar a este código) pode gerar cobrança real sem
 *    que `settleBatchReservation` jamais seja chamado com o custo real
 *    correspondente — ver "LACUNA RESIDUAL DECLARADA" abaixo.
 *
 *  Confirmação de gasto real SEMPRE vem do painel de uso/faturamento do
 *  provedor (platform.openai.com/usage) — nunca deste contador interno.
 *  Este módulo é uma trava de ENGENHARIA (impedir a aplicação de iniciar
 *  gasto descontrolado), não uma garantia FINANCEIRA/contábil.
 */
export const INTERNAL_LIMIT_IS_NOT_A_GUARANTEE_OF_ACTUAL_PROVIDER_BILLING = true as const;

// ── Reserva de orçamento por bateria (Etapa 8C, seção 2) ───────────────────

/**
 * ACHADO HONESTO (Etapa 8C, seção 2 — "avalie explicitamente se o limite é
 * preventivo ou apenas contabiliza custos depois da resposta"):
 * `assertBatchCostGuardNotExceeded`/`recordBatchCost` (acima, Etapa 8B)
 * checam o acumulado ANTES da próxima chamada, mas só REGISTRAM o custo
 * real DEPOIS que a chamada já terminou — o custo da chamada EM ANDAMENTO
 * nunca é descontado do saldo antes de ela acontecer. Isso significa que,
 * sozinho, aquele mecanismo só bloqueia a chamada SEGUINTE depois que o
 * teto já foi ultrapassado — nunca impede que UMA chamada individual
 * ultrapasse o teto (contabilização pós-fato, não reserva preventiva).
 * Prova disto: teste "reserva: sem reserva, uma única chamada pode
 * ultrapassar o teto" abaixo, usando só as funções da Etapa 8B.
 *
 * CORREÇÃO (torna o teto genuinamente preventivo): antes de qualquer
 * chamada, reservar o PIOR CASO conhecido de custo de uma execução
 * (`CostGuardLimits.maxCostUsdPerExecution`, já um teto técnico real de
 * `meta_brain_cost_guard.ts` — nunca um número novo e arbitrário) contra o
 * saldo restante da bateria. Se `acumulado + reservasPendentes + pior_caso
 * > teto`, BLOQUEIA antes mesmo de iniciar a chamada — nenhuma chamada
 * nova pode, sozinha, ultrapassar o teto, porque o pior caso dela já foi
 * descontado do saldo disponível para TODAS as chamadas concorrentes.
 * Depois que a chamada termina (sucesso, falha ou timeout), a reserva é
 * SEMPRE liquidada (`settleBatchReservation`, chamar em `finally`, nunca
 * só no caminho de sucesso) — o custo real (podendo ser zero, numa falha
 * antes de qualqur resposta) substitui a reserva, nunca a soma às duas.
 * Uma reserva nunca liquidada (processo morto entre a reserva e o
 * `finally`) ficaria presa como "pendente" para sempre — ver
 * `releaseStaleReservations` abaixo para o reconhecimento explícito dessa
 * lacuna residual.
 */
export interface BatchReservation {
  reservationId: string;
  batchId: string;
  reservedUsd: number;
  createdAt: number;
}

export class BatchBudgetWouldExceedError extends Error {
  constructor(batchId: string, costUsdAccumulated: number, pendingReservedUsd: number, reservationUsd: number, maxCostUsdPerBatch: number) {
    super(
      `BLOQUEADO (preventivo): bateria "${batchId}" já tem US$ ${costUsdAccumulated.toFixed(6)} gastos + US$ ${pendingReservedUsd.toFixed(6)} reservados em chamadas em andamento; reservar mais US$ ${reservationUsd.toFixed(6)} (pior caso desta chamada) ultrapassaria o teto de US$ ${maxCostUsdPerBatch.toFixed(6)}. A chamada NUNCA é iniciada.`
    );
    this.name = "BatchBudgetWouldExceedError";
  }
}

interface BatchCostGuardStateWithReservation extends BatchCostGuardState {
  pendingReservedUsd?: number;
}

/**
 * Reserva, de forma transacional e ANTES de qualquer chamada ao provedor, o
 * pior caso de custo desta execução. Lança `BatchBudgetWouldExceedError`
 * (fail-closed) se a reserva faria o total projetado (gasto real +
 * reservas pendentes de OUTRAS chamadas concorrentes + esta reserva)
 * ultrapassar o teto da bateria. Também fail-closed se o Firestore não
 * puder ser consultado (a transação relança, nunca engole o erro e segue
 * como se houvesse saldo).
 */
export async function reserveBatchBudget(batchId: string, maxCostUsdPerBatch: number, reservationUsd: number): Promise<BatchReservation> {
  const ref = admin.firestore().collection(BATCH_COST_GUARD_COL).doc(batchId);
  const reservationId = `${batchId}_res_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const current: BatchCostGuardStateWithReservation = snap.exists
      ? (snap.data() as BatchCostGuardStateWithReservation)
      : { batchId, costUsdAccumulated: 0, callsAccumulated: 0, createdAt: now, updatedAt: now, pendingReservedUsd: 0 };
    const pendingReservedUsd = current.pendingReservedUsd ?? 0;
    const projected = current.costUsdAccumulated + pendingReservedUsd + reservationUsd;
    if (projected > maxCostUsdPerBatch) {
      // Lança DENTRO da transação (nenhuma escrita acontece) — a chamada ao
      // provedor nunca é liberada quando o pior caso projetado excede o teto.
      throw new BatchBudgetWouldExceedError(batchId, current.costUsdAccumulated, pendingReservedUsd, reservationUsd, maxCostUsdPerBatch);
    }
    const next: BatchCostGuardStateWithReservation = { ...current, pendingReservedUsd: pendingReservedUsd + reservationUsd, updatedAt: now };
    tx.set(ref, next);
  });
  return { reservationId, batchId, reservedUsd: reservationUsd, createdAt: Date.now() };
}

/**
 * Liquida uma reserva: remove o valor reservado do "pendente" e soma o
 * custo REAL (que pode ser 0, se a chamada falhou antes de qualquer
 * resposta com `usage`) ao acumulado gasto. Idempotente quanto ao
 * `pendingReservedUsd` nunca ficar negativo (clamp em 0 — uma liquidação
 * duplicada ou fora de ordem nunca gera saldo "a mais" artificial).
 * DEVE ser chamada em `finally` por quem reservou — nunca só no caminho de
 * sucesso (ver nota de "execução parcial/falha de rede" no cabeçalho).
 */
export async function settleBatchReservation(reservation: BatchReservation, actualCostUsd: number): Promise<BatchCostGuardState> {
  const ref = admin.firestore().collection(BATCH_COST_GUARD_COL).doc(reservation.batchId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const current: BatchCostGuardStateWithReservation = snap.exists
      ? (snap.data() as BatchCostGuardStateWithReservation)
      : { batchId: reservation.batchId, costUsdAccumulated: 0, callsAccumulated: 0, createdAt: now, updatedAt: now, pendingReservedUsd: 0 };
    const pendingReservedUsd = Math.max(0, (current.pendingReservedUsd ?? 0) - reservation.reservedUsd);
    const next: BatchCostGuardStateWithReservation = {
      ...current,
      costUsdAccumulated: current.costUsdAccumulated + actualCostUsd,
      callsAccumulated: current.callsAccumulated + 1,
      pendingReservedUsd,
      updatedAt: now,
    };
    tx.set(ref, next);
    return next;
  });
}

/**
 * LACUNA RESIDUAL DECLARADA (nunca escondida): se o processo morrer entre
 * `reserveBatchBudget` e o `finally` que chamaria `settleBatchReservation`
 * (ex.: a própria Function ser encerrada à força pelo runtime), a reserva
 * fica presa em `pendingReservedUsd` para sempre, reduzindo o saldo
 * disponível da bateria sem nenhum gasto real correspondente — um
 * "falso bloqueio" (mais seguro, nunca um furo de segurança), mas ainda
 * assim uma lacuna operacional. Esta função NÃO foi chamada
 * automaticamente por nenhum fluxo nesta etapa (exigiria um processo de
 * limpeza agendado, fora do escopo autorizado aqui) — existe só como
 * reconhecimento explícito + ferramenta manual de correção, nunca como
 * afirmação de que o problema já está resolvido.
 */
export async function releaseStaleReservation(batchId: string, reservedUsdToRelease: number): Promise<BatchCostGuardState> {
  const ref = admin.firestore().collection(BATCH_COST_GUARD_COL).doc(batchId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const current: BatchCostGuardStateWithReservation = snap.exists
      ? (snap.data() as BatchCostGuardStateWithReservation)
      : { batchId, costUsdAccumulated: 0, callsAccumulated: 0, createdAt: now, updatedAt: now, pendingReservedUsd: 0 };
    const pendingReservedUsd = Math.max(0, (current.pendingReservedUsd ?? 0) - reservedUsdToRelease);
    const next: BatchCostGuardStateWithReservation = { ...current, pendingReservedUsd, updatedAt: now };
    tx.set(ref, next);
    return next;
  });
}

// ── Autorização de piloto (Etapa 8K, seção 2) ───────────────────────────────

/**
 * ACHADO/DECISÃO EXPLÍCITA (Etapa 8K): o usuário rejeitou explicitamente uma
 * simples troca de `LLM_REAL_MODE_AUTHORIZED` por `true` sem controles
 * adicionais. Esta seção adiciona uma TERCEIRA camada, independente e
 * ADICIONAL às duas já existentes (`assertSimulacaoCentralAutorizada` —
 * ambiente — e `assertLlmRealModeAuthorized` — constante de código) — nunca
 * uma substituição de nenhuma delas. Mesmo com uma `PilotAuthorization`
 * válida, se `LLM_REAL_MODE_AUTHORIZED` continuar `false` (como está agora),
 * o modo `llm_real` continua bloqueado — as três camadas precisam estar
 * simultaneamente satisfeitas.
 *
 * O registro de autorização é criado só por um Master autenticado
 * (`requireMasterCaller`, reaproveitado no call site), nunca aceito como
 * "já válido" vindo do request — `assertPilotAuthorizationValidAndConsumeSlot`
 * NUNCA lê nenhum campo do `data` do chamador além de `batchId` (um handle
 * opaco de correlação, igual ao já usado pelo contador de custo desde a
 * Etapa 8B/8C) — toda autoridade vem exclusivamente do documento Firestore
 * já existente, nunca de nada que o cliente afirme sobre si mesmo.
 */
const PILOT_AUTHORIZATION_COL = "valeria_meta_homolog_pilot_authorization";

export interface PilotAuthorization {
  batchId: string;
  authorizedByUid: string;
  maxConversations: number;
  conversationsUsed: number;
  maxCostUsdPerBatch: number;
  createdAt: number;
  expiresAt: number;
  active: boolean;
  revokedAt: number | null;
  /**
   * ETAPA 8X (2026-10-27) — vínculo de sessão. `null` até a 1ª chamada
   * válida consumir um slot; a partir daí, FIXO para o resto da vida da
   * bateria (nunca "liberado" entre chamadas, nunca reatribuível a outra
   * conversa). Documentos criados ANTES desta etapa não têm este campo —
   * tratado como `null` (nunca lido como já vinculado) só para fins de
   * COMPATIBILIDADE DE LEITURA de registros históricos; isto nunca
   * reativa uma bateria já revogada/expirada/exaurida, que continuam
   * bloqueadas pelas checagens já existentes, sempre avaliadas ANTES do
   * vínculo de sessão.
   */
  boundSessionId: string | null;
}

export class PilotAuthorizationNotFoundError extends Error {
  constructor(batchId: string) {
    super(`BLOQUEADO: nenhuma autorização de piloto encontrada para a bateria "${batchId}" — modo llm_real recusado (fail-closed; nenhum parâmetro de request pode suprir uma autorização ausente).`);
    this.name = "PilotAuthorizationNotFoundError";
  }
}

export class PilotAuthorizationExpiredError extends Error {
  constructor(batchId: string, expiresAt: number) {
    super(`BLOQUEADO: autorização de piloto da bateria "${batchId}" expirou em ${new Date(expiresAt).toISOString()} — modo llm_real recusado.`);
    this.name = "PilotAuthorizationExpiredError";
  }
}

export class PilotAuthorizationRevokedError extends Error {
  constructor(batchId: string) {
    super(`BLOQUEADO: autorização de piloto da bateria "${batchId}" foi revogada (desativação imediata) — modo llm_real recusado.`);
    this.name = "PilotAuthorizationRevokedError";
  }
}

export class PilotAuthorizationExhaustedError extends Error {
  constructor(batchId: string, maxConversations: number) {
    super(`BLOQUEADO: autorização de piloto da bateria "${batchId}" já usou as ${maxConversations} conversas autorizadas — modo llm_real recusado para novas conversas nesta bateria.`);
    this.name = "PilotAuthorizationExhaustedError";
  }
}

export class PilotAuthorizationInvalidParamsError extends Error {
  constructor(reason: string) {
    super(`BLOQUEADO: parâmetros de autorização de piloto inválidos/incompletos (${reason}) — fail-closed, nenhuma autorização parcial é aceita.`);
    this.name = "PilotAuthorizationInvalidParamsError";
  }
}

/**
 * ETAPA 8X — a bateria foi criada para outro UID Master. `authorizedByUid`
 * nunca é alterado por esta checagem; a rejeição é definitiva para este
 * chamador, nunca uma reatribuição implícita de titularidade.
 */
export class PilotAuthorizationCallerMismatchError extends Error {
  constructor(batchId: string) {
    super(`BLOQUEADO: autorização de piloto da bateria "${batchId}" pertence a outro UID Master — modo llm_real recusado para este chamador.`);
    this.name = "PilotAuthorizationCallerMismatchError";
  }
}

/**
 * ETAPA 8X — a bateria já está vinculada a OUTRA conversa (`sessionId`
 * diferente). Uma vez vinculada pela 1ª chamada válida, o vínculo é fixo
 * — nenhum `sessionId` diferente pode consumir slots desta bateria, nunca
 * mesmo após o `sessionId` original "esfriar" ou expirar localmente no
 * cliente.
 */
export class PilotAuthorizationSessionMismatchError extends Error {
  constructor(batchId: string) {
    super(`BLOQUEADO: autorização de piloto da bateria "${batchId}" já está vinculada a outra conversa (sessionId diferente) — modo llm_real recusado para esta sessão.`);
    this.name = "PilotAuthorizationSessionMismatchError";
  }
}

export class PilotAuthorizationInvalidSessionIdError extends Error {
  constructor(reason: string) {
    super(`BLOQUEADO: sessionId inválido/ausente para consumo de slot de piloto (${reason}) — fail-closed, nunca um vínculo de sessão vazio/implícito.`);
    this.name = "PilotAuthorizationInvalidSessionIdError";
  }
}

/**
 * Cria o registro de autorização de piloto — SÓ chamável pelo backend com um
 * `authorizedByUid` já confirmado Master pelo call site (`requireMasterCaller`,
 * nunca verificado aqui de novo com dados do cliente). Fail-closed em
 * QUALQUER parâmetro ausente/inválido (seção 2: "bloqueio por padrão quando
 * qualquer configuração estiver ausente") — nunca cria uma autorização
 * "parcial" com um valor-padrão improvisado.
 */
export async function createPilotAuthorization(params: {
  batchId: string;
  authorizedByUid: string;
  maxConversations: number;
  maxCostUsdPerBatch: number;
  expiresInMs: number;
}): Promise<PilotAuthorization> {
  const { batchId, authorizedByUid, maxConversations, maxCostUsdPerBatch, expiresInMs } = params;
  if (!batchId) throw new PilotAuthorizationInvalidParamsError("batchId ausente");
  if (!authorizedByUid) throw new PilotAuthorizationInvalidParamsError("authorizedByUid ausente");
  if (!Number.isFinite(maxConversations) || maxConversations <= 0) throw new PilotAuthorizationInvalidParamsError("maxConversations deve ser > 0");
  if (!Number.isFinite(maxCostUsdPerBatch) || maxCostUsdPerBatch <= 0) throw new PilotAuthorizationInvalidParamsError("maxCostUsdPerBatch deve ser > 0");
  if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) throw new PilotAuthorizationInvalidParamsError("expiresInMs deve ser > 0 (autorização permanente nunca é aceita)");

  const now = Date.now();
  const authorization: PilotAuthorization = {
    batchId,
    authorizedByUid,
    maxConversations,
    conversationsUsed: 0,
    maxCostUsdPerBatch,
    createdAt: now,
    expiresAt: now + expiresInMs,
    active: true,
    revokedAt: null,
    boundSessionId: null,
  };
  await admin.firestore().collection(PILOT_AUTHORIZATION_COL).doc(batchId).set(authorization);
  return authorization;
}

/**
 * Desativação imediata (seção 2: "possibilidade de desativação imediata") —
 * nunca espera a expiração natural. Idempotente: revogar duas vezes nunca
 * lança, nunca "reativa" por engano.
 */
export async function revokePilotAuthorization(batchId: string): Promise<void> {
  const ref = admin.firestore().collection(PILOT_AUTHORIZATION_COL).doc(batchId);
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const current = snap.data() as PilotAuthorization;
    if (!current.active) return;
    tx.set(ref, { ...current, active: false, revokedAt: Date.now() });
  });
}

/**
 * Porta ÚNICA de verificação+consumo — chamada para CADA conversa que
 * tentaria usar o modo llm_real. Nunca lê nada do `data` do cliente além do
 * que o call site já passa como `batchId`/`callerUid`/`sessionId` (todos já
 * resolvidos pelo backend antes desta chamada — `callerUid` vem de
 * `requireMasterCaller`, nunca de um campo livre do request; `sessionId`
 * já passou pela validação de formato do call site, nunca um valor cru).
 * Transacional: duas conversas concorrentes da MESMA bateria nunca
 * conseguem, juntas, consumir mais que `maxConversations` (prova de corrida
 * nos testes desta etapa) — mesmo padrão transacional já usado por
 * `reserveBatchBudget`.
 *
 * ETAPA 8X (2026-10-27) — ACHADO REAL da Etapa 8W: esta porta aceitava
 * `callerUid` sem jamais compará-lo a nada, e nunca vinculava o consumo de
 * slot a uma conversa específica — qualquer chamador Master que soubesse o
 * `batchId` podia consumir qualquer slot restante, de qualquer `sessionId`.
 * Duas correções, nesta ordem (ambas ANTES de qualquer consumo de slot):
 *  1. `callerUid` precisa ser EXATAMENTE `authorizedByUid` — a bateria
 *     pertence a um único UID Master, nunca "qualquer Master".
 *  2. A 1ª chamada válida desta bateria FIXA `boundSessionId` no próprio
 *     documento, dentro da MESMA transação que consome o slot — nenhuma
 *     chamada posterior com `sessionId` diferente consegue consumir outro
 *     slot (rejeitada ANTES de incrementar `conversationsUsed`, nunca
 *     "gasta" um slot por engano). Como a checagem e a escrita do vínculo
 *     ocorrem na mesma transação Firestore, duas primeiras chamadas
 *     concorrentes com `sessionId` diferentes NUNCA conseguem, as duas,
 *     vincular a bateria: a 2ª a commitar sempre re-lê o documento já
 *     vinculado pela 1ª (retry automático do SDK em conflito de escrita) e
 *     é rejeitada.
 * Documentos históricos sem `boundSessionId` são lidos como não vinculados
 * (`?? null`) só para não quebrar a leitura — isto nunca reativa uma
 * bateria revogada/expirada/exaurida, cujas checagens continuam rodando
 * ANTES do vínculo de sessão, na mesma ordem de sempre.
 */
export async function assertPilotAuthorizationValidAndConsumeSlot(batchId: string, callerUid: string, sessionId: string): Promise<PilotAuthorization> {
  if (!sessionId || !/^[a-zA-Z0-9_-]{1,80}$/.test(sessionId)) {
    throw new PilotAuthorizationInvalidSessionIdError("formato inválido ou ausente");
  }
  const ref = admin.firestore().collection(PILOT_AUTHORIZATION_COL).doc(batchId);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new PilotAuthorizationNotFoundError(batchId);
    const current = snap.data() as PilotAuthorization;
    if (!current.active || current.revokedAt !== null) throw new PilotAuthorizationRevokedError(batchId);
    if (Date.now() > current.expiresAt) throw new PilotAuthorizationExpiredError(batchId, current.expiresAt);
    if (current.conversationsUsed >= current.maxConversations) throw new PilotAuthorizationExhaustedError(batchId, current.maxConversations);
    if (current.authorizedByUid !== callerUid) throw new PilotAuthorizationCallerMismatchError(batchId);
    const boundSessionId = current.boundSessionId ?? null;
    if (boundSessionId !== null && boundSessionId !== sessionId) throw new PilotAuthorizationSessionMismatchError(batchId);
    const next: PilotAuthorization = { ...current, conversationsUsed: current.conversationsUsed + 1, boundSessionId: boundSessionId ?? sessionId };
    tx.set(ref, next);
    return next;
  });
}
