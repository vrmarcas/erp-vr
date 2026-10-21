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
import { assertRealCallPreconditions, buildLlmClientForLocalHarness, buildScenarioEvent, RECOMMENDED_MODEL } from "./local_shadow_harness";
import { checkOpenAiModelAvailability } from "./meta_brain_model_availability";
import { runShadowTurn } from "./meta_brain_shadow_runner";

const CONFIRM_PAID_CALL_ENV_VAR = "VALERIA_CONFIRM_PAID_CALL";

async function main(): Promise<void> {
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
  const client = buildLlmClientForLocalHarness({ useRealProvider: true, model, requireEmulatorOnly: true });
  const evt = buildScenarioEvent("caixa_acrilico");
  const { trace, shadowResultId } = await runShadowTurn(client, model, evt);
  console.log(`[run_real_shadow_test_cli] turno concluído — shadowResultId=${shadowResultId} stopReason=${trace.stopReason} tokensTotal=${trace.totalTokens}`);
  console.log(`[run_real_shadow_test_cli] resposta candidata (revisar antes de qualquer aprovação — nunca enviada automaticamente): ${trace.finalText ?? "(nenhuma — ver stopReason)"}`);
}

main().catch((e) => {
  console.error("[run_real_shadow_test_cli] erro inesperado:", (e as Error).message);
  process.exitCode = 1;
});
