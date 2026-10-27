/**
 * run_real_pilot_cli.ts — Fase 3.6G (2026-10-21).
 *
 * Executor do PILOTO com OpenAI real — mesma disciplina de segurança de
 * `run_real_shadow_test_cli.ts` (Fase 3.5C), estendida para conversas de
 * MÚLTIPLOS turnos (`runScriptedShadowConversation`, Fase 3.6F) e para
 * persistir o resultado no formato que o visualizador HTML consome
 * (`conversation_report_types.ts`).
 *
 * NUNCA faz parte da suíte automatizada, nunca roda sozinho. DOIS
 * estágios, cada um com seu próprio interruptor — nunca combinados:
 *  1. VERIFICAÇÃO (sempre, sem custo) — `assertRealCallPreconditions`
 *     (`requireEmulatorOnly:true`) + `checkOpenAiModelAvailability`.
 *  2. CHAMADA PAGA (só com `VALERIA_ALLOW_REAL_LLM_CALLS=true` E
 *     `VALERIA_CONFIRM_PAID_CALL=true`) — roda UM dos 2 cenários piloto
 *     (`VALERIA_PILOT_SCENARIO_ID`, default `piloto_01_caixa_informacao_minima`),
 *     turno a turno, com o cliente REAL.
 *
 * SAÍDA: `functions-valeria/reports/real_runs/<scenarioId>_<timestamp>.json`
 * — um `ScenarioRunRecord` com `status:"EXECUTADO_OPENAI_REAL"`. Rodar
 * `npm run report:conversations` depois disso regenera o visualizador
 * já incluindo este resultado real (nunca precisa editar HTML à mão).
 *
 * NESTA FASE (3.6G): nunca executado — só preparado e testado com mock.
 */
import * as admin from "firebase-admin";
import * as fs from "fs";
import * as path from "path";
import { assertRealCallPreconditions, RECOMMENDED_MODEL } from "./local_shadow_harness";
import { checkOpenAiModelAvailability } from "./meta_brain_model_availability";
import { runScriptedShadowConversation } from "./local_shadow_conversation_harness";
import { executeToolForRealTestHarness } from "./local_real_test_harness_tools";
import { OpenAiToolCallingClient } from "./llm_provider_openai";
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, MULTI_TURN_TEST_COST_GUARD_LIMITS, newCostGuardSessionState, estimateCostUsd, costGuardLimitsFor } from "./meta_brain_cost_guard";
import { PILOT_SCENARIOS } from "./meta_brain_pilot_scenarios";
import { PROMPT_VERSION } from "./meta_brain_prompt";
import { DEFAULT_BRAIN_LIMITS, type BrainLimits } from "./meta_brain_llm";
import { seedSyntheticCaixaCatalog, clearSyntheticCaixaCatalog } from "./synthetic_catalog_fixture";
import type { ConversationTurnReport } from "./local_shadow_conversation_harness";
import type { ScenarioRunRecord, ReportTurn } from "./conversation_report_types";

const CONFIRM_PAID_CALL_ENV_VAR = "VALERIA_CONFIRM_PAID_CALL";
const PILOT_SCENARIO_ENV_VAR = "VALERIA_PILOT_SCENARIO_ID";

function ensureFirebaseAppInitialized(): void {
  if (admin.apps.length === 0) {
    admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  }
}

function extractCommercialDecision(toolCalls: ReportTurn["toolCalls"]): ReportTurn["commercialDecision"] {
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const tc = toolCalls[i];
    if (tc.toolName !== "atualizar_qualificacao" || !tc.ok) continue;
    const data = tc.resultData as Record<string, unknown> | null;
    if (!data) continue;
    return {
      qualificationStatus: (data.qualificationStatus as string) ?? null,
      nextAction: (data.nextAction as string) ?? null,
      questionContext: data.questionContext ?? null,
      missingFields: Array.isArray(data.missingFields) ? (data.missingFields as string[]) : [],
      customQuoteDraftCreated: !!data.customQuoteDraftCreated,
      customQuoteHandoffRequested: !!data.customQuoteHandoffRequested,
    };
  }
  return null;
}

/** Fase 3.6G.1 — nunca inventa: só devolve algo quando `atualizar_qualificacao` realmente trouxe `nameIdentification` nesta chamada. */
function extractNameIdentification(toolCalls: ReportTurn["toolCalls"]): ReportTurn["nameIdentification"] {
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const tc = toolCalls[i];
    if (tc.toolName !== "atualizar_qualificacao" || !tc.ok) continue;
    const data = tc.resultData as Record<string, unknown> | null;
    const ni = data?.nameIdentification as Record<string, unknown> | null | undefined;
    if (!ni) continue;
    return {
      firstName: (ni.firstName as string) ?? null,
      origem: (ni.origem as string) ?? "NAO_IDENTIFICADO",
      nivelConfianca: (ni.nivelConfianca as string) ?? "NENHUMA",
      jaPerguntado: !!ni.jaPerguntado,
      informadoEspontaneamente: !!ni.informadoEspontaneamente,
      suggestAskNameThisTurn: !!data?.suggestAskName,
    };
  }
  return null;
}

function toReportTurns(model: string, turns: ConversationTurnReport[]): ReportTurn[] {
  return turns.map((t) => {
    const toolCalls = t.toolCalls.map((tc) => ({ toolName: tc.toolName, effectClass: null, simulated: tc.simulated, ok: tc.ok, errorCode: tc.errorCode, arguments: tc.arguments, resultData: tc.resultData }));
    const inputTokens = t.llmCalls.reduce((acc, c) => acc + (c.inputTokens ?? 0), 0);
    const outputTokens = t.llmCalls.reduce((acc, c) => acc + (c.outputTokens ?? 0), 0);
    return {
      turnIndex: t.turnIndex,
      clientMessage: t.clientMessage,
      valeriaReply: t.candidateText,
      stopReason: t.stopReason,
      toolCalls,
      commercialDecision: extractCommercialDecision(toolCalls),
      nameIdentification: extractNameIdentification(toolCalls),
      qualityFindings: t.qualityFindings,
      tokens: { input: inputTokens || null, output: outputTokens || null, total: t.totalTokens },
      costUsd: estimateCostUsd(model, { inputTokens, outputTokens }),
      latencyMs: t.durationMs,
      errors: t.candidateText ? [] : [`Nenhum texto final — stopReason="${t.stopReason}"`],
      technicalErrors: t.technicalErrors,
      commercialFailures: t.commercialFailures,
      briefingAfterTurn: t.briefingAfterTurn,
    };
  });
}

async function main(): Promise<void> {
  ensureFirebaseAppInitialized();
  const model = process.env.VALERIA_MODEL_OVERRIDE || RECOMMENDED_MODEL;
  const scenarioId = process.env[PILOT_SCENARIO_ENV_VAR] || PILOT_SCENARIOS[0].id;
  const scenario = PILOT_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    console.error(`[run_real_pilot_cli] cenário piloto "${scenarioId}" não encontrado — opções: ${PILOT_SCENARIOS.map((s) => s.id).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  console.log(`[run_real_pilot_cli] modelo alvo: ${model} | cenário: ${scenario.id} (${scenario.messages.length} turnos)`);

  const precondition = assertRealCallPreconditions({ model, requireEmulatorOnly: true });
  if (!precondition.ok) {
    console.error(`[run_real_pilot_cli] BLOQUEADO antes de qualquer chamada (${precondition.reason}): ${precondition.message}`);
    process.exitCode = 1;
    return;
  }
  console.log("[run_real_pilot_cli] precondições OK (Firestore Emulator confirmado, modelo na allowlist, credencial presente nunca exibida).");

  // FASE 3.6J — semeado AQUI (antes do portão de chamada paga) de
  // propósito: prova que o catálogo sintético carrega de verdade no
  // Emulator mesmo rodando o CLI em modo só-verificação (sem nenhum
  // custo) — "não basta que essas funcionalidades existam isoladamente".
  if (scenario.usesSyntheticCatalog) {
    const seedResult = await seedSyntheticCaixaCatalog();
    if (!seedResult.ok) {
      console.error(`[run_real_pilot_cli] BLOQUEADO — catálogo sintético não pôde ser semeado (${seedResult.reason}): ${seedResult.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`[run_real_pilot_cli] catálogo sintético ([TESTE], categoria "caixa") semeado com sucesso no Firestore Emulator para o cenário "${scenario.id}".`);
  }

  const availability = await checkOpenAiModelAvailability(precondition.apiKey, model);
  if (!availability.available) {
    console.error(`[run_real_pilot_cli] modelo NÃO confirmado disponível (${availability.reason}): ${availability.message} — BLOQUEADO.`);
    process.exitCode = 1;
    return;
  }
  console.log(`[run_real_pilot_cli] modelo confirmado disponível: "${availability.modelId}" (metadados, nunca cobrado).`);

  if (process.env[CONFIRM_PAID_CALL_ENV_VAR] !== "true") {
    console.log(`[run_real_pilot_cli] Verificação concluída — NENHUMA chamada paga foi feita. Defina também ${CONFIRM_PAID_CALL_ENV_VAR}=true para autorizar a conversa real do piloto.`);
    if (scenario.usesSyntheticCatalog) {
      console.log('[run_real_pilot_cli] catálogo sintético permanece semeado no Firestore Emulator (modo só-verificação) — inspecione em http://127.0.0.1:4000/firestore se quiser confirmar manualmente; a próxima execução (verificação ou real) sobrescreve os mesmos documentos (idempotente), e a execução real remove tudo ao final.');
    }
    return;
  }

  console.log(`[run_real_pilot_cli] >>> prosseguindo para a CONVERSA PAGA REAL — "${scenario.id}" (${scenario.messages.length} turnos) <<<`);
  const costGuardLimits = costGuardLimitsFor(scenario.messages.length);
  console.log(
    `[run_real_pilot_cli] cost guard: ${costGuardLimits === MULTI_TURN_TEST_COST_GUARD_LIMITS ? "MULTI_TURN_TEST_COST_GUARD_LIMITS (multi-turno)" : "DEFAULT_COST_GUARD_LIMITS (padrão)"} — maxCalls=${costGuardLimits.maxCallsPerExecution} maxTokens=${costGuardLimits.maxTotalTokensPerExecution} maxCostExecucaoUsd=${costGuardLimits.maxCostUsdPerExecution} maxCostSessaoUsd=${costGuardLimits.maxCostUsdPerSession} (ESTIMATIVA de bloqueio preventivo, nunca a cobrança real — confirme sempre no painel da OpenAI).`
  );
  const session = newCostGuardSessionState();
  const client = new CostGuardedLlmClient(new OpenAiToolCallingClient(precondition.apiKey), costGuardLimits, session);
  // ETAPA 9B — `maxOutputTokens` é um campo próprio de `BrainLimits`
  // (desacoplado de `maxResponseChars`, o teto de CARACTERES do texto
  // final) — ver meta_brain_llm.ts. Sobrescrever `maxResponseChars` aqui
  // inflaria, sem necessidade, o teto de caracteres da resposta.
  const outputTokenBudget = Number(process.env.VALERIA_MAX_OUTPUT_TOKENS || 4000);
  const limits: BrainLimits = { ...DEFAULT_BRAIN_LIMITS, maxOutputTokens: outputTokenBudget };

  const phoneNumberId = "local_harness_phone";
  const from = `pilot_${scenario.id}_${Date.now()}`;
  try {
    // FASE 3.6H.1 — achado real do Piloto 01: usa identidade/nome REAIS
    // (contra o Firestore Emulator, nunca produção — já garantido pela
    // precondição `requireEmulatorOnly` acima) mantendo todo efeito
    // comercial simulado — ver local_real_test_harness_tools.ts.
    const conversa = await runScriptedShadowConversation({ client, model, limits, toolExecutor: executeToolForRealTestHarness }, phoneNumberId, from, scenario.messages);

    const record: ScenarioRunRecord = {
      scenarioId: scenario.id,
      categoria: scenario.categoria,
      titulo: scenario.titulo,
      focoHistorico: scenario.focoHistorico,
      status: "EXECUTADO_OPENAI_REAL",
      model,
      promptVersion: PROMPT_VERSION,
      providerName: client.providerName,
      executedAtIso: new Date().toISOString(),
      isPilot: true,
      turns: toReportTurns(model, conversa.turns),
      usesSyntheticCatalogData: scenario.usesSyntheticCatalog === true,
    };

    const outDir = path.join(__dirname, "..", "reports", "real_runs");
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `${scenario.id}_${Date.now()}.json`);
    fs.writeFileSync(outPath, JSON.stringify(record, null, 2), "utf8");

    console.log(`[run_real_pilot_cli] resultado real salvo em: ${outPath}`);
    console.log(`[run_real_pilot_cli] custo total estimado desta conversa: US$${record.turns.reduce((acc, t) => acc + (t.costUsd ?? 0), 0).toFixed(6)}`);
    console.log(`[run_real_pilot_cli] telemetria do cost guard: chamadas=${session.callsTotal} custoAcumuladoSessaoUsd=${session.costUsd.toFixed(6)}`);
    console.log('[run_real_pilot_cli] rode "npm run report:conversations" agora para o visualizador HTML incluir este resultado real.');
  } finally {
    // Nunca deixa dado sintético para trás, mesmo se a conversa falhar no meio.
    if (scenario.usesSyntheticCatalog) {
      await clearSyntheticCaixaCatalog();
      console.log("[run_real_pilot_cli] catálogo sintético removido do Firestore Emulator ao final da execução.");
    }
  }
}

main().catch((e) => {
  console.error("[run_real_pilot_cli] erro inesperado:", (e as Error).message);
  process.exitCode = 1;
});
