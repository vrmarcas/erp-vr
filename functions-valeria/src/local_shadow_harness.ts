/**
 * local_shadow_harness.ts — Fase 3.5 (2026-10-21).
 *
 * Mecanismo LOCAL, seguro e reproduzível para testar uma conversa com
 * `ValeriaLlmBrain` em MODO SOMBRA — sem jamais conectar ao webhook
 * publicado, sem `autoSendEnabled`, sem enviar WhatsApp. Reaproveita 100%
 * da infraestrutura já construída (nunca uma segunda implementação):
 * `ValeriaLlmBrain`, `LlmToolCallingClient`, o adaptador OpenAI
 * (`llm_provider_openai.ts`), `meta_brain_shadow_runner.ts`, o estado
 * comercial simulado (`meta_brain_shadow_commercial_state.ts`) e as
 * ferramentas comerciais em modo sombra (`meta_brain_shadow_tools.ts`).
 *
 * GARANTIAS ESTRUTURAIS (seção 5 do pedido):
 *  - Nunca importa `meta_message_sender.ts` — ver teste estático em
 *    `local_shadow_harness.test.ts`.
 *  - Nunca instancia/importa `meta_webhook.ts` — roda inteiramente fora do
 *    caminho do webhook publicado.
 *  - Toda chamada ao provedor real passa por `CostGuardedLlmClient`
 *    (meta_brain_cost_guard.ts) — allowlist de modelo + teto de chamadas/
 *    tokens/custo por execução e por sessão, bloqueio técnico real (nunca
 *    meramente informativo).
 *  - `assertRealCallPreconditions()` é a ÚNICA porta de entrada para uma
 *    chamada real — falha de forma segura (bloqueia, nunca prossegue
 *    silenciosamente com um fallback) se qualquer condição obrigatória
 *    não puder ser verificada.
 *  - O lock de turno e a qualificação comercial continuam as MESMAS
 *    implementações reais (idempotência/concorrência preservadas) — só o
 *    estado comercial e os efeitos são substituídos pelos gateways sombra,
 *    exatamente como na Fase 3.4.
 */
import type { LlmToolCallingClient } from "./llm_tool_calling_client";
import { OpenAiToolCallingClient } from "./llm_provider_openai";
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState, type CostGuardLimits, type CostGuardSessionState } from "./meta_brain_cost_guard";
import type { InboundConversationEvent } from "./meta_brain_interface";

/**
 * Modelo RECOMENDADO para o primeiro teste real (Fase 3.5, ver relatório):
 * `gpt-5-mini` — confirmado pela documentação oficial da OpenAI
 * (developers.openai.com, 21/10/2026) como disponível via `/v1/chat/completions`
 * (o endpoint que `llm_provider_openai.ts` já implementa), com suporte a
 * `function_calling` documentado explicitamente, e SEM a exigência de
 * Responses API que os modelos mais novos (GPT-6 Astra/Sol) já têm
 * documentada. Preço: US$0,25/1M tokens de entrada, US$2,00/1M de saída.
 *
 * NUNCA fixado permanentemente na lógica do ERP — é só o valor padrão
 * deste script de teste local, sempre overridable.
 */
export const RECOMMENDED_MODEL = "gpt-5-mini";

/** Nome do secret no Secret Manager (ver relatório da Fase 3.5, seção 2) — nunca lido por nenhuma Function publicada nesta fase, só por este harness local. */
export const OPENAI_API_KEY_SECRET_NAME = "VALERIA_META_BRAIN_OPENAI_API_KEY";
/** Variável de ambiente LOCAL que este harness lê (nunca commitada — ver .env.local no relatório). */
export const OPENAI_API_KEY_ENV_VAR = "VALERIA_META_BRAIN_OPENAI_API_KEY";
/** Interruptor explícito — sem ele, NENHUMA chamada real é feita, mesmo com credencial presente. */
export const ALLOW_REAL_CALLS_ENV_VAR = "VALERIA_ALLOW_REAL_LLM_CALLS";

export type RealCallPreconditionFailureReason =
  | "FLAG_NOT_SET"
  | "CREDENTIAL_MISSING"
  | "MODEL_NOT_ALLOWED"
  | "FIRESTORE_TARGET_UNCONFIRMED"
  | "HOMOLOG_REAL_NOT_ALLOWED_THIS_ROUND";

export type RealCallPreconditionResult = { ok: true; apiKey: string } | { ok: false; reason: RealCallPreconditionFailureReason; message: string };

/**
 * ÚNICA porta de entrada para decidir se uma chamada REAL pode acontecer.
 * Fail-closed: qualquer condição não verificável bloqueia, nunca
 * prossegue com um "modo degradado" silencioso. Chamado SEMPRE antes de
 * `buildLlmClientForLocalHarness({ useRealProvider: true, ... })`.
 *
 * `requireEmulatorOnly` (Fase 3.5B, seção 1 do pedido: "não permita
 * fallback para Firestore real, nem mesmo o de homologação, nesta
 * primeira experiência") — quando `true`, SÓ `FIRESTORE_EMULATOR_HOST`
 * conta como destino confirmado; `GCLOUD_PROJECT=erp-vrmarcas-homolog`
 * sozinho (aceito pela Fase 3.5 para fases futuras) é explicitamente
 * recusado. Default `false` preserva o comportamento da Fase 3.5.
 */
/**
 * Etapa 8I (2026-10-27) — `apiKeyOverride`: permite a um chamador (hoje,
 * EXCLUSIVAMENTE `cia_local_simulation.ts` no modo "openai_real_shadow_tools")
 * fornecer a credencial por PARÂMETRO explícito — lida, nesse caso, de um
 * Secret dedicado da Central (`VALERIA_CIA_INTERNA_OPENAI_API_KEY`, via
 * `defineSecret().value()`), NUNCA de `OPENAI_API_KEY_ENV_VAR`
 * (`VALERIA_META_BRAIN_OPENAI_API_KEY`, a credencial de PRODUÇÃO deste
 * mesmo harness). Quando ausente (todos os chamadores pré-existentes —
 * `local_shadow_harness.ts`'s `buildLlmClientForLocalHarness`, os CLIs de
 * pilotos pagos), o comportamento é IDÊNTICO ao de antes: lê
 * `process.env[OPENAI_API_KEY_ENV_VAR]`, nenhuma regressão.
 */
export function assertRealCallPreconditions(opts: {
  model: string;
  limits?: CostGuardLimits;
  requireEmulatorOnly?: boolean;
  apiKeyOverride?: string;
  /**
   * Etapa 8I — quando `true`, a credencial vem EXCLUSIVAMENTE de
   * `apiKeyOverride` (mesmo que ausente/vazio) — nunca lê
   * `process.env[OPENAI_API_KEY_ENV_VAR]` (a credencial de PRODUÇÃO) como
   * fallback. Usado pelo caminho "openai_real_shadow_tools" (exclusivo da
   * Central), onde cair para a credencial de produção, mesmo por engano,
   * seria exatamente o que a Etapa 8I existe para impedir.
   */
  requireApiKeyOverride?: boolean;
  /**
   * Etapa 8R (2026-10-27) — ACHADO REAL (primeiro piloto real, Etapa 8Q):
   * `VALERIA_ALLOW_REAL_LLM_CALLS` foi desenhada na Fase 3.5 só para um
   * OPERADOR HUMANO rodando um CLI local com `.env.local` — um "tem
   * certeza?" interativo que não existe (nem faz sentido existir) dentro
   * de uma Cloud Function. Setá-la como env var da Function abriria a
   * torneira para QUALQUER invocação, inclusive sem `PilotAuthorization`
   * — exatamente a exceção genérica que esta etapa foi instruída a nunca
   * abrir. Em vez disso: só o ÚNICO call site não-CLI
   * (`meta_webhook_local_integration.ts`, caminho "openai_real_shadow_tools",
   * exclusivo da Central) pode passar `true` aqui — e só o faz DEPOIS que
   * TODAS as camadas específicas da Central (ambiente, Master,
   * `LLM_REAL_MODE_AUTHORIZED`, `PilotAuthorization` consumida,
   * reserva de orçamento) já passaram, nunca a partir de um campo do
   * request. Os 3 CLIs de pilotos pagos (`local_shadow_harness.ts`,
   * `run_real_pilot_cli.ts`, `run_real_shadow_test_cli.ts`) nunca passam
   * este parâmetro — continuam exigindo `VALERIA_ALLOW_REAL_LLM_CALLS=true`
   * exatamente como sempre, nenhuma regressão.
   */
  bypassAllowCallsFlagForCentralPilot?: boolean;
}): RealCallPreconditionResult {
  const limits = opts.limits ?? DEFAULT_COST_GUARD_LIMITS;

  if (!opts.bypassAllowCallsFlagForCentralPilot && process.env[ALLOW_REAL_CALLS_ENV_VAR] !== "true") {
    return { ok: false, reason: "FLAG_NOT_SET", message: `defina ${ALLOW_REAL_CALLS_ENV_VAR}=true explicitamente para autorizar uma chamada real — nunca o padrão.` };
  }
  const apiKey = opts.requireApiKeyOverride ? opts.apiKeyOverride : (opts.apiKeyOverride || process.env[OPENAI_API_KEY_ENV_VAR]);
  if (!apiKey) {
    return {
      ok: false,
      reason: "CREDENTIAL_MISSING",
      message: opts.requireApiKeyOverride
        ? "credencial dedicada (apiKeyOverride) ausente/vazia — Secret VALERIA_CIA_INTERNA_OPENAI_API_KEY ausente/vazio em runtime, bloqueado (fail-closed, nunca cai para a credencial de produção)."
        : `variável de ambiente ${OPENAI_API_KEY_ENV_VAR} ausente — nunca solicitada/exibida por este harness, só lida do ambiente local.`,
    };
  }
  if (!limits.allowedModels.includes(opts.model)) {
    return { ok: false, reason: "MODEL_NOT_ALLOWED", message: `modelo "${opts.model}" fora da allowlist (${limits.allowedModels.join(", ")}).` };
  }

  const hasEmulator = !!process.env.FIRESTORE_EMULATOR_HOST;
  const hasHomologReal = process.env.GCLOUD_PROJECT === "erp-vrmarcas-homolog";

  if (opts.requireEmulatorOnly) {
    if (!hasEmulator) {
      return { ok: false, reason: "FIRESTORE_TARGET_UNCONFIRMED", message: "FIRESTORE_EMULATOR_HOST não configurado — esta rodada exige exclusivamente o Firestore Emulator, nunca o projeto de homologação real." };
    }
    if (hasHomologReal) {
      // Sinal presente mas EXPLICITAMENTE recusado nesta rodada — nunca combinado silenciosamente com o emulador.
      return { ok: false, reason: "HOMOLOG_REAL_NOT_ALLOWED_THIS_ROUND", message: "GCLOUD_PROJECT=erp-vrmarcas-homolog está setado junto com o emulador — nesta primeira experiência (Fase 3.5B) nenhum sinal de homologação real é aceito, remova a variável." };
    }
    return { ok: true, apiKey };
  }

  // Nunca aponta para produção — o harness local só persiste no Firestore Emulator OU no projeto de homologação explicitamente confirmado; qualquer outro valor (incl. ausente) é tratado como não confirmado.
  //
  // ETAPA 8U (2026-10-27) — ACHADO REAL (2ª tentativa real, Etapa 8T):
  // `erp-vrmarcas-homolog` é um projeto de homologação FIXO, único,
  // desenhado na Fase 3.5/3.5B (muito antes de `erp-vrmarcas-cia-interna`
  // existir) para um operador humano rodando um CLI local — nunca
  // soube, e nunca deveria saber, de um SEGUNDO projeto de homologação
  // criado depois especificamente para a Central. Quando a Central roda
  // publicada (Cloud Function real), `GCLOUD_PROJECT` é
  // `erp-vrmarcas-cia-interna` — nem emulador, nem `erp-vrmarcas-homolog`
  // — e esta checagem bloqueava incondicionalmente, exatamente como
  // `VALERIA_ALLOW_REAL_LLM_CALLS` bloqueava antes da correção da Etapa
  // 8R. Mesmo princípio, mesmo parâmetro já validado: `opts.bypassAllowCallsFlagForCentralPilot`
  // só é `true` quando `cia_local_simulation.ts` já confirmou, por
  // parâmetro explícito, TODAS as camadas específicas da Central
  // (ambiente = `erp-vrmarcas-cia-interna` via `assertSimulacaoCentralAutorizada`,
  // Master, `LLM_REAL_MODE_AUTHORIZED`, `PilotAuthorization` consumida,
  // reserva de orçamento) — nunca um valor vindo do request, nunca um
  // projeto arbitrário. Reaproveitar esse MESMO parâmetro (em vez de criar
  // um novo) garante que o destino "central_cia_interna" só é aceito
  // exatamente nas mesmas condições já auditadas e testadas na Etapa 8R —
  // nunca uma exceção genérica nova. Os 3 CLIs (`local_shadow_harness.ts`,
  // `run_real_pilot_cli.ts`, `run_real_shadow_test_cli.ts`) nunca passam
  // este parâmetro — continuam exigindo `FIRESTORE_EMULATOR_HOST` (via
  // `requireEmulatorOnly:true`) exatamente como sempre, nenhuma regressão.
  const target = hasEmulator ? "emulator" : hasHomologReal ? "homolog" : opts.bypassAllowCallsFlagForCentralPilot ? "central_cia_interna" : null;
  if (!target) {
    return { ok: false, reason: "FIRESTORE_TARGET_UNCONFIRMED", message: "nem FIRESTORE_EMULATOR_HOST nem GCLOUD_PROJECT=erp-vrmarcas-homolog estão configurados — nunca assume um destino de escrita por omissão." };
  }
  return { ok: true, apiKey };
}

/**
 * Cliente MOCK padrão — determinístico, zero custo, zero chamada externa.
 * Usado sempre que `useRealProvider` não for explicitamente `true` E as
 * precondições de `assertRealCallPreconditions` passarem — nunca o
 * contrário (nunca cai silenciosamente para mock quando o chamador pediu
 * real e uma precondição falhou: nesse caso, lança).
 */
export class ScriptedMockLlmClient implements LlmToolCallingClient {
  readonly providerName = "mock_local_harness";
  constructor(private readonly reply: string = "Oi! Que legal, caixa de acrílico personalizada é com a gente. Pra eu te ajudar certinho, qual tamanho (largura x altura) você precisa?") {}
  async chat() {
    return { ok: true, text: this.reply, toolCalls: [], usage: { inputTokens: 42, outputTokens: 18 }, model: "mock", latencyMs: 1, errorCode: null, errorMessage: null };
  }
}

export interface BuildLlmClientOpts {
  useRealProvider: boolean;
  model?: string;
  limits?: CostGuardLimits;
  session?: CostGuardSessionState;
  requireEmulatorOnly?: boolean;
}

/**
 * Único ponto de construção do cliente usado pelo harness — SEMPRE
 * envolvido por `CostGuardedLlmClient`, mesmo o mock (consistência de
 * telemetria, nunca um caminho que escapa do guard por engano).
 */
export function buildLlmClientForLocalHarness(opts: BuildLlmClientOpts): LlmToolCallingClient {
  const model = opts.model ?? RECOMMENDED_MODEL;
  const limits = opts.limits ?? DEFAULT_COST_GUARD_LIMITS;
  const session = opts.session ?? newCostGuardSessionState();

  if (!opts.useRealProvider) {
    return new CostGuardedLlmClient(new ScriptedMockLlmClient(), limits, session);
  }

  const precondition = assertRealCallPreconditions({ model, limits, requireEmulatorOnly: opts.requireEmulatorOnly });
  if (!precondition.ok) {
    throw new Error(`[local_shadow_harness] bloqueado antes de instanciar o provedor real (${precondition.reason}): ${precondition.message}`);
  }
  return new CostGuardedLlmClient(new OpenAiToolCallingClient(precondition.apiKey), limits, session);
}

// ── Cenários comerciais de teste (seção 4 do pedido) ───────────────────────

export type ScenarioKey = "caixa_acrilico" | "trofeu_referencia" | "placa_conteudo";

/** Mensagens de abertura dos 3 cenários — ainda NUNCA executadas contra uma API real nesta fase (seção 4: "prepare... ainda sem executá-los"). */
export const SCENARIO_FIXTURES: Record<ScenarioKey, { text: string; description: string }> = {
  caixa_acrilico: { text: "Olá! Gostaria de fazer uma caixa de acrílico personalizada.", description: "Cenário 1 (seção 4) — caixa personalizada, saudação + identificação de categoria." },
  trofeu_referencia: { text: "Oi, queria um orçamento de troféu, vocês têm algum modelo parecido com os que eu já vi em outras premiações?", description: "Cenário 2 — troféu com pedido de referência visual." },
  placa_conteudo: { text: "Bom dia, preciso de uma placa de homenagem, ainda não sei o conteúdo exato mas quero entender os tamanhos disponíveis.", description: "Cenário 3 — placa com conteúdo/tamanho em aberto." },
};

function uniqueId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Monta o evento de entrada de um cenário — `phoneNumberId`/`from`
 * SEMPRE sintéticos (prefixo `local_harness_`), nunca um número real de
 * cliente ou do canal oficial.
 */
export function buildScenarioEvent(scenario: ScenarioKey, conversationSuffix: string = uniqueId("conv")): InboundConversationEvent {
  const fixture = SCENARIO_FIXTURES[scenario];
  return {
    message: {
      kind: "inbound_message",
      provider: "meta_whatsapp",
      phoneNumberId: "local_harness_phone",
      wabaId: null,
      externalMessageId: uniqueId("wamid_local"),
      from: `local_harness_${conversationSuffix}`,
      timestampMs: Date.now(),
      direction: "inbound",
      type: "text",
      text: fixture.text,
      mediaRef: null,
      contextMessageId: null,
      profileName: null,
      dedupeKey: uniqueId("dedupe_local"),
      raw: {},
    },
    conversationState: { modoAtendimento: "ia", resolvido: false },
  };
}
