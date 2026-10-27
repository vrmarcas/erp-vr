/**
 * run_real_shadow_test_cli.ts — Fase 3.5C (2026-10-21).
 *
 * Executor EXPLÍCITO para o primeiro teste real da Valéria com um
 * provedor de IA real — NUNCA faz parte da suíte automatizada (fica fora
 * de `src/__tests__/`, nunca descoberto por `npm test`/jest). Só roda
 * quando chamado manualmente: `node lib/run_real_shadow_test_cli.js`
 * (depois de `npm run build`), sempre com as variáveis de ambiente
 * exigidas por `assertRealCallPreconditions`.
 *
 * DOIS ESTÁGIOS, cada um com seu próprio interruptor — nunca combinados:
 *
 *  1. VERIFICAÇÃO (roda sempre que o script é chamado, sem custo): confere
 *     as precondições (`assertRealCallPreconditions`, modo
 *     `requireEmulatorOnly`), depois confirma a disponibilidade do modelo
 *     via `checkOpenAiModelAvailability` (GET /v1/models/{model} — só
 *     metadados, NUNCA uma chamada de inferência/cobrada). A chave nunca é
 *     impressa em lugar nenhum — só usada internamente pelo header
 *     Authorization.
 *
 *  2. CHAMADA PAGA (só roda se, ALÉM de `VALERIA_ALLOW_REAL_LLM_CALLS=true`,
 *     a variável `VALERIA_CONFIRM_PAID_CALL=true` também estiver setada —
 *     uma segunda confirmação explícita e separada, nunca implícita):
 *     executa o cenário único autorizado via `runShadowTurn` com o
 *     cliente REAL, persiste o resultado em modo sombra, nunca envia
 *     nada, nunca aciona efeito comercial real.
 */
import * as admin from "firebase-admin";
import { assertRealCallPreconditions, buildLlmClientForLocalHarness, buildScenarioEvent, RECOMMENDED_MODEL } from "./local_shadow_harness";
import { checkOpenAiModelAvailability } from "./meta_brain_model_availability";
import { runShadowTurn } from "./meta_brain_shadow_runner";
import { newCostGuardSessionState } from "./meta_brain_cost_guard";
import { loadCatalogDraftShadow } from "./meta_brain_shadow_commercial_state";
import { getShadowResult } from "./meta_brain_shadow_store";
import { DEFAULT_BRAIN_LIMITS, type BrainLimits } from "./meta_brain_llm";

const CONFIRM_PAID_CALL_ENV_VAR = "VALERIA_CONFIRM_PAID_CALL";

/**
 * Achado da Fase 3.5D: toda operação de Firestore deste script (via
 * admin.firestore()) precisa de um app inicializado — nenhum outro módulo
 * deste repositório faz isso implicitamente por este script (os testes
 * automatizados sempre chamam admin.initializeApp() no próprio arquivo de
 * teste; este script, por ficar fora de __tests__/, nunca tinha esse
 * `beforeAll` equivalente). SEMPRE usa o projectId demo do emulador —
 * nunca um projeto real, mesmo que GCLOUD_PROJECT esteja setado para
 * outra coisa (requireEmulatorOnly já garante que só o emulador é aceito
 * nesta rodada).
 */
function ensureFirebaseAppInitialized(): void {
  if (admin.apps.length === 0) {
    admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  }
}

function logState(label: string, draft: unknown): void {
  console.log(`[run_real_shadow_test_cli] estado comercial sombra ${label}: ${draft ? JSON.stringify(draft) : "null (nenhum estado ainda)"}`);
}

async function main(): Promise<void> {
  ensureFirebaseAppInitialized();
  const model = process.env.VALERIA_MODEL_OVERRIDE || RECOMMENDED_MODEL;
  console.log(`[run_real_shadow_test_cli] modelo alvo: ${model}`);

  const precondition = assertRealCallPreconditions({ model, requireEmulatorOnly: true });
  if (!precondition.ok) {
    console.error(`[run_real_shadow_test_cli] BLOQUEADO antes de qualquer chamada (${precondition.reason}): ${precondition.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    "[run_real_shadow_test_cli] precondições OK: VALERIA_ALLOW_REAL_LLM_CALLS=true + credencial presente (nunca exibida) + modelo na allowlist + Firestore Emulator confirmado (sem nenhum fallback de homologação real aceito nesta rodada)."
  );

  const availability = await checkOpenAiModelAvailability(precondition.apiKey, model);
  if (!availability.available) {
    console.error(`[run_real_shadow_test_cli] modelo NÃO confirmado disponível (${availability.reason}): ${availability.message} — BLOQUEADO, nenhuma chamada paga será feita.`);
    process.exitCode = 1;
    return;
  }
  console.log(`[run_real_shadow_test_cli] modelo confirmado disponível para esta credencial: "${availability.modelId}" (consulta de metadados GET /v1/models — nunca cobrada).`);
  console.log(
    "[run_real_shadow_test_cli] NOTA IMPORTANTE: esta confirmação prova que o PROJETO da chave tem ACESSO ao modelo — nunca que há saldo/faturamento ativo na conta. Isso só o painel de billing da OpenAI confirma, ou a própria primeira chamada paga (que pode falhar por motivo de saldo mesmo com o modelo acessível)."
  );

  if (process.env[CONFIRM_PAID_CALL_ENV_VAR] !== "true") {
    console.log(`[run_real_shadow_test_cli] Verificação concluída — NENHUMA chamada paga foi feita. Defina também ${CONFIRM_PAID_CALL_ENV_VAR}=true (além de VALERIA_ALLOW_REAL_LLM_CALLS=true) para autorizar a primeira chamada paga de geração de resposta.`);
    return;
  }

  console.log("[run_real_shadow_test_cli] >>> prosseguindo para a CHAMADA PAGA REAL — cenário único autorizado (caixa de acrílico personalizada) <<<");
  const session = newCostGuardSessionState();
  const client = buildLlmClientForLocalHarness({ useRealProvider: true, model, requireEmulatorOnly: true, session });
  const evt = buildScenarioEvent("caixa_acrilico", process.env.VALERIA_SCENARIO_CONVERSATION_SUFFIX);
  console.log(`[run_real_shadow_test_cli] conversa sintética: phoneNumberId=${evt.message.phoneNumberId} from=${evt.message.from} texto="${evt.message.text}"`);

  // Fase 3.5F — teto de saída configurável para este teste (achado da
  // Fase 3.5D/E: modelos de raciocínio podem esgotar o orçamento de
  // max_completion_tokens só em raciocínio interno; 4000 dá margem real
  // para texto visível). Nenhum outro limite é alterado (maxToolIterations/
  // maxWallClockMs/maxTotalTokens/maxToolCallsPerResponse/historyLimit
  // continuam os padrões, "não aumente outros limites sem necessidade").
  // `reasoning_effort` NÃO foi enviado nesta rodada: a documentação oficial
  // confirma o parâmetro de forma genérica, mas nenhuma página específica
  // de gpt-5-mini confirma quais valores de esforço ele aceita — decisão
  // consciente de não enviar um parâmetro não confirmado para este modelo
  // específico (ver relatório da Fase 3.5F).
  //
  // ETAPA 9B — ACHADO REAL: até esta etapa, `maxOutputTokens` derivava de
  // `maxResponseChars` (meta_brain_llm.ts), que é o teto de CARACTERES da
  // resposta final — sobrescrever `maxResponseChars` aqui para subir o
  // orçamento de TOKENS também inflava, sem necessidade, o teto de
  // caracteres do texto final (efeito colateral nunca intencional deste
  // script). `BrainLimits.maxOutputTokens` agora é um campo próprio,
  // desacoplado — sobrescrito aqui, `maxResponseChars` nunca muda.
  const outputTokenBudget = Number(process.env.VALERIA_MAX_OUTPUT_TOKENS || 4000);
  const limits: BrainLimits = { ...DEFAULT_BRAIN_LIMITS, maxOutputTokens: outputTokenBudget };
  console.log(`[run_real_shadow_test_cli] orçamento de tokens de saída (maxOutputTokens): ${outputTokenBudget} | teto total do turno (maxTotalTokens, inalterado): ${limits.maxTotalTokens}`);

  const estadoAntes = await loadCatalogDraftShadow(evt.message.from);
  logState("ANTES da simulação", estadoAntes);

  const { trace, shadowResultId } = await runShadowTurn(client, model, evt, limits);

  const estadoDepois = await loadCatalogDraftShadow(evt.message.from);
  logState("DEPOIS da simulação", estadoDepois);

  console.log(`[run_real_shadow_test_cli] turno concluído — shadowResultId=${shadowResultId} stopReason=${trace.stopReason} iteracoes=${trace.iterationsUsed} tokensTotal=${trace.totalTokens} duracaoMs=${trace.durationMs}`);
  console.log(`[run_real_shadow_test_cli] chamadas ao modelo nesta execução (finish_reason/tokens por chamada): ${JSON.stringify(trace.llmCalls, null, 2)}`);
  console.log(`[run_real_shadow_test_cli] ferramentas chamadas neste turno: ${JSON.stringify(trace.toolCalls, null, 2)}`);
  console.log(`[run_real_shadow_test_cli] resposta candidata EXATA (revisar antes de qualquer aprovação — nunca enviada automaticamente): ${JSON.stringify(trace.finalText)}`);

  const sessionState = session;
  console.log(`[run_real_shadow_test_cli] telemetria do cost guard: chamadas=${sessionState.callsTotal} custoAcumuladoSessaoUsd=${sessionState.costUsd.toFixed(6)}`);
  console.log(`[run_real_shadow_test_cli] telemetria detalhada: ${JSON.stringify(sessionState.telemetry, null, 2)}`);

  const persisted = await getShadowResult(shadowResultId);
  console.log(`[run_real_shadow_test_cli] registro persistido no Firestore Emulator (valeria_meta_brain_shadow_results/${shadowResultId}): ${JSON.stringify(persisted, null, 2)}`);
}

main().catch((e) => {
  console.error("[run_real_shadow_test_cli] erro inesperado:", (e as Error).message);
  process.exitCode = 1;
});
