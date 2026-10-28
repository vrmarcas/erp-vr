/**
 * meta_brain_wiring.ts — rodada "conexão final do GPT-5-mini ao webhook
 * da Meta" (2026-10-28).
 *
 * ÚNICO ponto que decide se `meta_webhook.ts` usa `ValeriaLlmBrain`
 * (cérebro real, chamada paga à OpenAI) ou `NoOpBrain` (padrão, nunca
 * chama nada) — nunca uma segunda implementação de cérebro, nunca uma
 * segunda lógica de tool-calling: reaproveita `ValeriaLlmBrain`
 * (meta_brain_llm.ts, já testado isoladamente), `executeTool` real
 * (meta_brain_tools.ts, já com a ponte Central→ERP wired por padrão),
 * `OpenAiToolCallingClient` (llm_provider_openai.ts) e
 * `CostGuardedLlmClient` (meta_brain_cost_guard.ts) — as MESMAS peças que
 * `run_real_pilot_cli.ts` já usa para pilotos manuais pagos.
 *
 * QUATRO CAMADAS, TODAS OBRIGATÓRIAS (fail-closed se qualquer uma faltar
 * — nunca um "modo degradado" que ainda assim chama a OpenAI):
 *  1. `erp_vr/valeria_meta_brain_config.enabled === true` (Firestore,
 *     meta_brain_config.ts) — decisão de negócio, reversível em segundos.
 *  2. Telefone do remetente em `authorizedNumbers` (mesmo documento) —
 *     allowlist do piloto, nunca "todo mundo".
 *  3. Variável de ambiente `REAL_BRAIN_ACTIVATION_ENV_VAR` === "true" —
 *     só existe se setada EXPLICITAMENTE na configuração de deploy da
 *     Function (nunca no Firestore, nunca por omissão) — garante que
 *     nenhuma mudança só de Firestore liga uma chamada paga sem uma
 *     decisão de deploy separada.
 *  4. Credencial da OpenAI presente no ambiente
 *     (`OPENAI_API_KEY_ENV_VAR`, MESMO nome de secret que
 *     `local_shadow_harness.ts` já usa para pilotos manuais — nunca uma
 *     segunda credencial) — hoje nunca configurada em nenhum pacote
 *     publicado, portanto esta camada por si só já bloqueia qualquer
 *     chamada real até uma decisão de infraestrutura explícita.
 *
 * Mesmo com as 4 camadas satisfeitas, só `provider:"openai"` tem cliente
 * real implementado aqui — `provider:"anthropic"` (padrão do documento)
 * cai em `NoOpBrain`, nunca tenta nada, nunca lança.
 */
import { ValeriaLlmBrain, DEFAULT_BRAIN_LIMITS, type BrainLimits } from "./meta_brain_llm";
import { NoOpBrain, type ValeriaBrain } from "./meta_brain_interface";
import { OpenAiToolCallingClient } from "./llm_provider_openai";
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, type CostGuardSessionState } from "./meta_brain_cost_guard";
import { loadMetaBrainConfig, type MetaBrainConfigDoc } from "./meta_brain_config";
import { OPENAI_API_KEY_ENV_VAR } from "./local_shadow_harness";

/** Camada 3 — só existe setada em deploy explícito; NUNCA no Firestore, nunca por omissão. */
export const REAL_BRAIN_ACTIVATION_ENV_VAR = "VALERIA_META_WEBHOOK_REAL_BRAIN_AUTHORIZED";

export type RealBrainAuthorizationReason =
  | "BRAIN_DISABLED_IN_CONFIG"
  | "PHONE_NOT_IN_PILOT_ALLOWLIST"
  | "ACTIVATION_ENV_FLAG_NOT_SET"
  | "CREDENTIAL_MISSING"
  | "PROVIDER_NOT_SUPPORTED"
  | "MODEL_NOT_ALLOWED"
  | "AUTHORIZED";

/** Decisão PURA, testável sem Firestore/env — mesmo padrão de computeMetaEligibilityReason/computeActivePilotEligibilityReason. Ordem de checagem é a ordem de "menor custo de diagnóstico para o operador", nunca afeta o resultado final (todas são obrigatórias). */
export function computeRealBrainAuthorizationReason(
  cfg: MetaBrainConfigDoc,
  fromNumber: string,
  hasCredential: boolean,
  activationFlagSet: boolean,
  allowedModels: readonly string[]
): RealBrainAuthorizationReason {
  if (!cfg.enabled) return "BRAIN_DISABLED_IN_CONFIG";
  if (!cfg.authorizedNumbers.includes(fromNumber)) return "PHONE_NOT_IN_PILOT_ALLOWLIST";
  if (!activationFlagSet) return "ACTIVATION_ENV_FLAG_NOT_SET";
  if (!hasCredential) return "CREDENTIAL_MISSING";
  if (cfg.provider !== "openai") return "PROVIDER_NOT_SUPPORTED";
  if (!allowedModels.includes(cfg.model)) return "MODEL_NOT_ALLOWED";
  return "AUTHORIZED";
}

export interface ResolvedBrain {
  brain: ValeriaBrain;
  authorization: RealBrainAuthorizationReason;
}

/**
 * Resolvido A CADA evento (nunca cacheado — mesmo frescor de
 * `meta_config.ts`/`active_pilot_config.ts`): uma correção de
 * configuração (desligar o piloto, remover um número da allowlist)
 * precisa ter efeito imediato, nunca esperar um TTL.
 *
 * `session` (CostGuardSessionState) é responsabilidade do CHAMADOR
 * (meta_webhook.ts) — compartilhada entre eventos da MESMA instância
 * quente da Function, para que o teto de custo "por sessão" do cost
 * guard (meta_brain_cost_guard.ts) acumule de verdade entre turnos,
 * nunca reinicie silenciosamente a cada mensagem.
 */
export async function resolveBrainForEvent(fromNumber: string, session: CostGuardSessionState): Promise<ResolvedBrain> {
  const cfg = await loadMetaBrainConfig();
  const activationFlagSet = process.env[REAL_BRAIN_ACTIVATION_ENV_VAR] === "true";
  const apiKey = process.env[OPENAI_API_KEY_ENV_VAR] ?? "";
  const authorization = computeRealBrainAuthorizationReason(cfg, fromNumber, !!apiKey, activationFlagSet, DEFAULT_COST_GUARD_LIMITS.allowedModels);

  if (authorization !== "AUTHORIZED") {
    return { brain: new NoOpBrain(), authorization };
  }

  const client = new CostGuardedLlmClient(new OpenAiToolCallingClient(apiKey), DEFAULT_COST_GUARD_LIMITS, session);
  // Rodada "piloto real restrito" (2026-10-28) — achado real AO VIVO
  // (1ª chamada paga de verdade do piloto): `erp_vr/valeria_meta_brain_config.
  // maxOutputTokens` foi configurado como 1024 (copiado sem perceber de um
  // fixture de teste), reintroduzindo EXATAMENTE o bug já documentado e
  // corrigido na "Etapa 9B" (ver o comentário completo em
  // `BrainLimits.maxOutputTokens`, meta_brain_llm.ts): um orçamento de
  // saída abaixo de ~4.000 tokens é insuficiente para o GPT-5-mini (modelo
  // de raciocínio — tokens de raciocínio interno consomem o MESMO
  // orçamento antes de qualquer texto visível), produzindo
  // TRUNCATED_RESPONSE/MAX_TOKENS sem nunca chegar a uma resposta final.
  // Nunca mais confia cegamente no valor do Firestore para este campo
  // específico — usa o MAIOR entre o configurado e o já comprovado seguro
  // (`DEFAULT_BRAIN_LIMITS.maxOutputTokens`, 4.000), nunca o contrário:
  // um operador pode pedir MAIS tokens de saída se um dia precisar, nunca
  // menos que o piso seguro já provado. `maxResponseChars` (tamanho do
  // texto VISÍVEL enviado ao WhatsApp, já um campo separado desde a
  // Etapa 9B) continua controlando o tamanho da resposta ao cliente —
  // nunca este piso de tokens.
  const safeMaxOutputTokens = Math.max(cfg.maxOutputTokens, DEFAULT_BRAIN_LIMITS.maxOutputTokens);
  const limits: BrainLimits = { ...DEFAULT_BRAIN_LIMITS, maxToolIterations: cfg.maxToolIterations, maxOutputTokens: safeMaxOutputTokens };
  // toolExecutor NÃO é passado — usa o padrão do construtor (`executeTool`
  // real, meta_brain_tools.ts), o MESMO caminho já wired à ponte
  // Central→ERP (REAL_ATUALIZAR_QUALIFICACAO_DEPS). historyLoader/
  // finalSendAuthorizer/briefingEventSeqAllocator também ausentes —
  // preserva exatamente o histórico isolado de homologação que
  // meta_webhook.ts já usa com NoOpBrain, nenhuma mudança de
  // armazenamento por conta desta ligação.
  const brain = new ValeriaLlmBrain(client, cfg.model, limits);
  return { brain, authorization };
}
