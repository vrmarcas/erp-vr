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
  // Achado real AO VIVO adicional (2ª e 3ª mensagens pagas do piloto,
  // ambas com maxOutputTokens já corrigido): mesmo assim, MAX_TOKENS de
  // novo — desta vez pelo teto CUMULATIVO do turno
  // (`BrainLimits.maxTotalTokens`, soma de entrada+saída de TODAS as
  // chamadas do turno), nunca tocado até agora, ainda em 8.000
  // (DEFAULT_BRAIN_LIMITS). Medido neste mesmo pacote: o prompt de
  // sistema (meta_brain_prompt.ts) sozinho já são ~3.300 tokens
  // estimados, +~1.000 das 4 ferramentas (meta_brain_tools.ts,
  // listToolSchemas()) — ~4.300 tokens de overhead FIXO por chamada,
  // antes de qualquer histórico/mensagem do cliente (bate com os
  // ~3.800-4.000 tokens de entrada observados ao vivo). A diretriz 32 do
  // prompt ("sempre siga a próxima ação que atualizar_qualificacao
  // devolver") e a 34 ("sempre que extrair um sinal relevante, mande em
  // atualizar_qualificacao") exigem, por DESENHO, no mínimo 2 chamadas
  // reais para qualquer mensagem comercial com conteúdo (1 chamada pede
  // a ferramenta, 1 chamada verbaliza o resultado) — nunca um bug, é a
  // arquitetura "backend decide, LLM verbaliza" documentada no próprio
  // prompt. 2 chamadas de ~4.300 tokens de entrada cada já somam
  // ~8.600+, estourando os 8.000 ANTES da 2ª chamada terminar.
  // `maxToolIterations` já permite até 4 chamadas (config do piloto) —
  // o teto cumulativo nunca acompanhou isso. Novo valor, dimensionado
  // para comportar as 4 iterações já permitidas: 4 × (~4.600 entrada,
  // com alguma folga de histórico/resultado de ferramenta crescente) +
  // margem de saída (até 4.000 tokens por chamada, raramente usado por
  // inteiro — picos reais observados: 87/151/284/668) ≈ 20.000.
  // Continua MUITO abaixo do teto financeiro real que já protege cada
  // execução: `DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerExecution=US$0,05`
  // é verificado a cada chamada ANTES de qualquer requisição HTTP —
  // mesmo 4 chamadas no pior caso absoluto (4.600 entrada + 4.000 saída
  // cada) custariam ~4×((4600/1e6)*0,25+(4000/1e6)*2,00)≈US$0,037,
  // ainda abaixo de US$0,05. Ou seja: aumentar este teto de tokens nunca
  // amplia o teto financeiro real — só deixa de cortar o turno ANTES do
  // teto financeiro ter chance de ser a razão de parar.
  const PILOT_SAFE_MAX_TOTAL_TOKENS = 20_000;
  // Otimização de contexto (mesma rodada) — 20 mensagens de histórico
  // (padrão) inclui testes antigos não relacionados (ex.: "teste de
  // recebimento da Valéria", de 21/10) na conversa de hoje. Não é o
  // fator dominante do MAX_TOKENS de hoje (são só 5 mensagens curtas,
  // poucas centenas de tokens no total) — o overhead fixo (prompt+
  // ferramentas) domina, como já medido acima — mas é higiene real para
  // conversas que crescerem: 10 (≈5 trocas recentes) preserva
  // continuidade comercial sem carregar o histórico inteiro
  // indefinidamente. Escopo só deste caminho (resolveBrainForEvent) —
  // nunca o default global (usado também por run_real_pilot_cli.ts/
  // run_real_shadow_test_cli.ts/meta_webhook_local_integration.ts, fora
  // do escopo desta correção).
  const PILOT_SAFE_HISTORY_LIMIT = 10;
  // Achado real AO VIVO adicional (2ª mensagem paga do segundo piloto,
  // 2026-10-28): com os dois tetos de tokens já corrigidos, o turno
  // AINDA terminou sem resposta — desta vez por `maxWallClockMs`
  // (20.000ms, DEFAULT_BRAIN_LIMITS, nunca tocado até agora). Latências
  // reais observadas nas 3 chamadas desse turno: 2.302ms + 3.346ms +
  // 13.096ms = 18.744ms — já perto do teto antigo mesmo sem chegar à 4ª
  // chamada (`maxToolIterations` permitiria). Dimensionamento do novo
  // valor, nunca arbitrário:
  //  - Timeout por chamada à OpenAI: 30.000ms (OpenAiToolCallingClient,
  //    llm_provider_openai.ts) — pior caso de 1 chamada.
  //  - Timeout da Function (Gen1, confirmado via `gcloud functions
  //    describe`): 60.000ms — teto RÍGIDO, controlado pelo GCP, nunca
  //    alterado por este código (mudar isso é decisão de deploy/infra,
  //    fora do escopo desta correção).
  //  - Overhead ANTES do turno começar (assinatura, elegibilidade,
  //    persistência da mensagem, reserva de orçamento, carregamento de
  //    histórico, lock) — medido no mesmo log real: ~5.400ms entre o
  //    início da Function e a 1ª chamada à OpenAI começar.
  //  - Envio real (Graph API): timeout de 15.000ms por tentativa
  //    (meta_message_sender.ts) — tipicamente completa em <1s (medido no
  //    envio real da revisão 11), mas o orçamento precisa reservar
  //    margem para o pior caso de UMA tentativa.
  // Novo valor: 35.000ms — cobre com folga real o padrão já observado
  // (18.744ms) mesmo com uma 4ª chamada adicional de até ~15s, e ainda
  // deixa ~25.000ms de margem abaixo do teto rígido de 60.000ms da
  // Function (60.000 - 35.000 = 25.000, cobrindo os ~5.400ms de
  // overhead inicial + o envio, com folga real) — nunca elevado
  // "indiscriminadamente": dimensionado para o pior caso já medido, não
  // para "o máximo possível".
  // FRENTE 2 (rodada "fechamento de confiabilidade", 2026-12-04) — achado
  // real COMPROVADO do 3º teste real do Piloto 4: uma chamada legítima
  // (briefing completo + ponte ERP) foi abortada aos 30.000ms fixos pelo
  // teto de CHAMADA do provedor (`OpenAiToolCallingClient`, antigo
  // comportamento), não por este teto de TURNO — o turno ainda tinha
  // orçamento de parede sobrando quando a chamada morreu. A correção real
  // (meta_brain_llm.ts::computeCallTimeoutMs) agora deriva o teto de CADA
  // chamada do que resta deste orçamento de TURNO — por isso ele também
  // precisa ser elevado, senão o teto por chamada nunca teria margem para
  // ultrapassar os 30.000ms antigos de qualquer forma. Mesmo método de
  // dimensionamento já documentado abaixo, só com o número final maior:
  //  - Teto rígido real da Function em homologação: 120.000ms
  //    (`FUNCTION_TIMEOUT_SECONDS`, meta_webhook.ts — elevado de 60s numa
  //    rodada anterior, "visão — timeout para imagens"; o comentário
  //    original aqui ainda citava os 60.000ms antigos, já corrigido).
  //  - Overhead medido antes da 1ª chamada à OpenAI: ~5.400ms.
  //  - Envio real (Graph API): até 15.000ms por tentativa, tipicamente <1s.
  //  - Orçamento seguro restante para as chamadas à OpenAI em si:
  //    120.000 - 5.400 (overhead) - 2.000 (margem reservada por
  //    computeCallTimeoutMs para o envio) ≈ 112.600ms.
  // Novo valor: 45.000ms — cobre com folga real o pior caso já observado
  // (a chamada que precisou de mais que 30s) sem se aproximar do teto —
  // deliberadamente conservador, nunca elevado ao máximo teoricamente
  // possível, só ao necessário comprovado.
  const PILOT_SAFE_MAX_WALL_CLOCK_MS = 45_000;
  const limits: BrainLimits = {
    ...DEFAULT_BRAIN_LIMITS,
    maxToolIterations: cfg.maxToolIterations,
    maxOutputTokens: safeMaxOutputTokens,
    maxTotalTokens: PILOT_SAFE_MAX_TOTAL_TOKENS,
    historyLimit: PILOT_SAFE_HISTORY_LIMIT,
    maxWallClockMs: PILOT_SAFE_MAX_WALL_CLOCK_MS,
  };
  // ACHADO REAL (pego por um teste, nunca em produção): existe um
  // SEGUNDO teto cumulativo de 8.000 tokens, independente do acima —
  // `DEFAULT_COST_GUARD_LIMITS.maxTotalTokensPerExecution`
  // (meta_brain_cost_guard.ts), verificado por `CostGuardedLlmClient`
  // ANTES de cada chamada. Elevar só `BrainLimits.maxTotalTokens`
  // (acima) sem elevar este seria inútil — o cost guard bloquearia a 3ª
  // chamada por conta própria (`EXECUTION_TOKEN_LIMIT_EXCEEDED` →
  // `COST_GUARD_BLOCKED`) antes do novo teto do loop ter qualquer
  // chance de ser o motivo real. Mesmo padrão já existente no código
  // (`MULTI_TURN_TEST_COST_GUARD_LIMITS`) para turnos de múltiplas
  // chamadas: eleva só o teto de TOKENS por execução, NUNCA
  // `maxCostUsdPerExecution` (US$0,05, o teto financeiro real,
  // inalterado) nem `maxCostUsdPerSession`/`allowedModels`.
  const pilotSafeCostGuardLimits = { ...DEFAULT_COST_GUARD_LIMITS, maxTotalTokensPerExecution: PILOT_SAFE_MAX_TOTAL_TOKENS };
  const client = new CostGuardedLlmClient(new OpenAiToolCallingClient(apiKey), pilotSafeCostGuardLimits, session);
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
