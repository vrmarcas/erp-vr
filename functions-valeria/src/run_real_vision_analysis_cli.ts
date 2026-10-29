/**
 * run_real_vision_analysis_cli.ts — rodada "primeira análise visual
 * real" (2026-10-29).
 *
 * Executor ISOLADO de uma ÚNICA chamada multimodal real (GPT-5-mini),
 * reaproveitando a fotografia JÁ recebida e armazenada em
 * `erp-vrmarcas-homolog` (ver registro `valeria_meta_image_intake`) —
 * NUNCA simula um novo evento do WhatsApp, NUNCA passa por
 * `meta_webhook.ts`/`handleMetaWebhookPost`. Mesma disciplina de
 * segurança de `run_real_pilot_cli.ts`/`run_real_shadow_test_cli.ts`:
 *   1. VERIFICAÇÃO (sempre, sem custo) — `assertRealCallPreconditions`
 *      (aqui com `requireEmulatorOnly:false`, porque o destino real é o
 *      projeto de homologação, nunca o Emulator — mesmo portão já usado
 *      pelos pilotos reais anteriores) + `checkOpenAiModelAvailability`.
 *   2. CHAMADA PAGA (só com `VALERIA_ALLOW_REAL_LLM_CALLS=true` E
 *      `VALERIA_CONFIRM_PAID_CALL=true`) — reserva orçamento dedicado
 *      (parâmetro `budgetConfig` de `runVisionAnalysisOnce`, nunca um
 *      default implícito — `main()` usa
 *      `PILOT_VISION_TEST_2_BUDGET_CONFIG`, meta_pilot_budget_guard.ts,
 *      NUNCA os documentos dos pilotos 1/2/3 nem o da 1ª tentativa já
 *      consumida), faz UMA chamada multimodal (`tools:[]`/
 *      `toolChoice:"none"` — nenhuma ferramenta comercial é alcançável
 *      nesta execução, por construção, nunca por disciplina de prompt)
 *      e anexa as observações visuais ao PRÓPRIO registro de intake
 *      (`attachVisualObservations`, já isolado do `CatalogDraft`).
 *
 * Rodada "corrigir análise visual sem texto" (2026-10-29) — achado real
 * da 1ª tentativa (pilotId `vision_analise_unica_2026-10-29`,
 * `finish_reason="length"`, zero texto visível): `maxOutputTokens`
 * elevado de 1200 para 4000 (mesmo piso de `DEFAULT_BRAIN_LIMITS`) e
 * prompt trocado para `buildVisionOnlySystemPrompt()` (enxuto — nunca
 * carrega negociação/preço/catálogo, que não fazem sentido nesta
 * chamada isolada) — menos tokens de instrução, mais orçamento de saída
 * sobrando pro texto visível.
 *
 * NUNCA importa `sendMetaMessage`/`meta_message_sender.ts` nem
 * `erp_bridge_client.ts`/`erp_bridge_orchestrator.ts` — nenhuma mensagem
 * de WhatsApp, nenhuma escrita no ERP de produção é alcançável por este
 * módulo, estruturalmente (nunca uma garantia só de disciplina de
 * código — ver meta_static_safety.test.ts para o mesmo padrão de prova
 * aplicado ao Chatvolt).
 */
import * as admin from "firebase-admin";
import * as fs from "fs";
import * as path from "path";
import { assertRealCallPreconditions, RECOMMENDED_MODEL } from "./local_shadow_harness";
import { checkOpenAiModelAvailability } from "./meta_brain_model_availability";
import { OpenAiToolCallingClient } from "./llm_provider_openai";
import { CostGuardedLlmClient, newCostGuardSessionState, type CostGuardLimits } from "./meta_brain_cost_guard";
import type { LlmToolCallingClient, LlmChatRequest } from "./llm_tool_calling_client";
import { buildVisionOnlySystemPrompt, PROMPT_VERSION } from "./meta_brain_prompt";
import { describeInboundForLlm } from "./meta_brain_llm";
import { attachVisualObservations } from "./meta_image_intake";
import { valeriaImagesBucket } from "./meta_media_client";
import { resolveLinkedAtendimentoId } from "./meta_image_review_access";
import { reservePilotBudgetForMessage, reconcilePilotBudgetAfterCall, PILOT_VISION_TEST_2_BUDGET_CONFIG, type PilotBudgetConfig } from "./meta_pilot_budget_guard";

const CONFIRM_PAID_CALL_ENV_VAR = "VALERIA_CONFIRM_PAID_CALL";
const EXTERNAL_MESSAGE_ID_ENV_VAR = "VALERIA_VISION_TEST_EXTERNAL_MESSAGE_ID";

/** Nunca lê o resto da chamada nem gasta tokens à toa — US$0,05 cobre com folga uma única análise de imagem com o preço real de gpt-5-mini (mesma ordem de grandeza dos turnos reais já observados, ~US$0,002-0,006). */
export const VISION_TEST_COST_GUARD_LIMITS: CostGuardLimits = {
  allowedModels: [RECOMMENDED_MODEL],
  maxCallsPerExecution: 1,
  maxTotalTokensPerExecution: 8_000,
  maxCostUsdPerExecution: 0.05,
  maxCostUsdPerSession: 0.05,
};

export type RecoverImageResult =
  | { ok: true; dataUrl: string; mimeType: string; caption: string | null; conversationId: string; atendimentoId: string }
  | { ok: false; reason: "INTAKE_NOT_FOUND" | "NOT_STORED" | "NO_LINKED_ATENDIMENTO" | "OBJECT_MISSING_IN_STORAGE"; message: string };

/**
 * Recupera a fotografia JÁ armazenada — NUNCA aceita um `storagePath`
 * arbitrário (só um `externalMessageId`, usado para consultar o
 * registro persistido; o caminho real vem exclusivamente dele). Valida
 * o vínculo com um atendimento REAL (mesma função usada por
 * `vendedorVisualizarFotoAtendimento`, nunca duplicada) antes de
 * devolver qualquer dado da imagem. Nunca gera URL pública/assinada —
 * baixa os bytes direto do bucket privado e monta um `data:` URL em
 * memória, nunca persistido.
 */
export async function recoverAndValidateImage(externalMessageId: string): Promise<RecoverImageResult> {
  const intakeSnap = await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).get();
  if (!intakeSnap.exists) {
    return { ok: false, reason: "INTAKE_NOT_FOUND", message: `nenhum registro de intake para "${externalMessageId}".` };
  }
  const intake = intakeSnap.data() as { status?: string; storagePath?: string | null; mimeType?: string | null; caption?: string | null; conversationId?: string };
  if (intake.status !== "stored" || !intake.storagePath || !intake.mimeType) {
    return { ok: false, reason: "NOT_STORED", message: `registro de intake com status="${intake.status}" — não há foto armazenada para analisar.` };
  }
  if (typeof intake.conversationId !== "string" || !intake.conversationId) {
    return { ok: false, reason: "NO_LINKED_ATENDIMENTO", message: "registro de intake sem conversationId — impossível validar vínculo." };
  }
  const atendimentoId = await resolveLinkedAtendimentoId(intake.conversationId);
  if (!atendimentoId) {
    return { ok: false, reason: "NO_LINKED_ATENDIMENTO", message: "nenhum atendimento real vinculado a esta conversa — nunca inventa o vínculo." };
  }

  const file = valeriaImagesBucket().file(intake.storagePath);
  const [exists] = await file.exists();
  if (!exists) {
    return { ok: false, reason: "OBJECT_MISSING_IN_STORAGE", message: `objeto "${intake.storagePath}" não existe mais no bucket (retenção já atuou ou nunca foi de fato salvo).` };
  }
  const [buffer] = await file.download();
  const dataUrl = `data:${intake.mimeType};base64,${buffer.toString("base64")}`;
  return { ok: true, dataUrl, mimeType: intake.mimeType, caption: intake.caption ?? null, conversationId: intake.conversationId, atendimentoId };
}

/** Monta a requisição exatamente no mesmo formato multimodal usado em produção (meta_brain_llm.ts) — `tools:[]`/`toolChoice:"none"`: nenhuma ferramenta comercial é alcançável nesta chamada, por construção. */
export function buildVisionAnalysisRequest(params: { dataUrl: string; caption: string | null; model: string; maxOutputTokens: number }): LlmChatRequest {
  const userText =
    describeInboundForLlm(null, "image", params.caption) +
    "\n\nAnalise esta fotografia para apoiar um vendedor humano na revisão deste atendimento. Estruture a resposta em até 5 blocos curtos, cada um em uma linha própria, começando pelo rótulo entre colchetes:\n" +
    "[VISÍVEL] o que é visualmente identificável na foto (objeto, ambiente, cores, formato aparente).\n" +
    "[ESPAÇO] características relevantes do espaço/ambiente, se houver.\n" +
    "[LIMITACAO] possíveis limitações de instalação identificáveis visualmente (ex.: acesso estreito, superfície irregular), só se houver algo concreto a apontar.\n" +
    "[INDETERMINADO] o que não pode ser determinado com confiança só pela imagem (ex.: medidas exatas sem referência de escala, material exato, cor exata sob luz diferente).\n" +
    "[CONFIRMAR] quais informações ainda precisam ser confirmadas pelo cliente antes de qualquer orçamento.\n" +
    "Nunca escreva como se tivesse medido, nunca afirme material/preço/prazo/disponibilidade — isso nunca é decidido por você.";
  return {
    model: params.model,
    messages: [
      { role: "system", text: buildVisionOnlySystemPrompt() },
      { role: "user", text: userText, images: [{ url: params.dataUrl }] },
    ],
    tools: [],
    toolChoice: "none",
    maxOutputTokens: params.maxOutputTokens,
  };
}

/** Quebra a resposta em observações individuais — nunca inventa estrutura além do que o próprio texto do modelo já trouxe (uma linha não vazia = uma observação). */
export function parseVisualObservations(text: string | null): string[] {
  if (!text) return [];
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

export type VisionAnalysisOutcome =
  | { status: "BLOCKED_BEFORE_CALL"; reason: string; message: string }
  | { status: "BUDGET_BLOCKED"; reason: string; message: string }
  | { status: "EXECUTED"; ok: boolean; text: string | null; observations: string[]; tokens: { input: number | null; output: number | null }; costUsd: number; latencyMs: number; errorCode: string | null; atendimentoId: string };

/**
 * Orquestra a análise única: recupera a imagem (nunca aceita caminho
 * arbitrário), reserva o orçamento DEDICADO (nunca os pilotos 1/2/3),
 * faz UMA chamada multimodal com o `client` injetado (sempre
 * `CostGuardedLlmClient` em produção — mock nos testes) e grava as
 * observações SÓ no registro de intake. Reconcilia o orçamento sempre
 * que a chamada efetivamente retornou um resultado (mesmo
 * falho/incompleto — requisito explícito: "resultado incerto nunca
 * libera automaticamente a reserva", mesmo padrão de meta_webhook.ts);
 * nunca reconcilia se uma exceção genuína escapar antes disso (reserva
 * fica como está, para investigação manual).
 */
export async function runVisionAnalysisOnce(params: {
  externalMessageId: string;
  from: string;
  client: LlmToolCallingClient;
  model: string;
  maxOutputTokens: number;
  /** Nunca um default implícito — cada execução real precisa dizer explicitamente qual cota isolada usa (nunca reaproveita a de uma tentativa anterior já consumida por engano). */
  budgetConfig: PilotBudgetConfig;
}): Promise<VisionAnalysisOutcome> {
  const recovered = await recoverAndValidateImage(params.externalMessageId);
  if (!recovered.ok) {
    return { status: "BLOCKED_BEFORE_CALL", reason: recovered.reason, message: recovered.message };
  }

  const reserve = await reservePilotBudgetForMessage(params.externalMessageId, params.from, params.budgetConfig);
  if (!reserve.allowed) {
    return { status: "BUDGET_BLOCKED", reason: reserve.reason, message: `orçamento dedicado da análise de visão bloqueou: ${reserve.reason}` };
  }

  const request = buildVisionAnalysisRequest({ dataUrl: recovered.dataUrl, caption: recovered.caption, model: params.model, maxOutputTokens: params.maxOutputTokens });

  let result;
  try {
    result = await params.client.chat(request);
  } catch (e) {
    // Exceção genuína (nunca esperada do CostGuardedLlmClient/OpenAiToolCallingClient,
    // que sempre devolvem um resultado estruturado) — nunca reconcilia,
    // a reserva fica para investigação manual, nunca liberada por engano.
    throw e;
  }

  const costUsd = result.usage.inputTokens != null || result.usage.outputTokens != null ? estimateActualCostFromResult(params.model, result) : 0;
  await reconcilePilotBudgetAfterCall(params.externalMessageId, costUsd, params.budgetConfig);

  const observations = result.ok ? parseVisualObservations(result.text) : [];
  if (observations.length > 0) {
    await attachVisualObservations(recovered.conversationId, observations);
  }

  return {
    status: "EXECUTED",
    ok: result.ok,
    text: result.text,
    observations,
    tokens: { input: result.usage.inputTokens, output: result.usage.outputTokens },
    costUsd,
    latencyMs: result.latencyMs,
    errorCode: result.errorCode,
    atendimentoId: recovered.atendimentoId,
  };
}

/** Custo real desta chamada específica — nunca a estimativa ANTES da chamada (perMessageReserveUsd), sempre o `usage` que o provedor de fato devolveu. Reaproveita a MESMA tabela de preços do cost guard (estimateCostUsd não é exportada hoje — replicada aqui só para o cálculo de reconciliação, nunca duplicando a DECISÃO de bloqueio, que continua exclusiva do CostGuardedLlmClient). */
function estimateActualCostFromResult(model: string, result: { usage: { inputTokens: number | null; outputTokens: number | null } }): number {
  // gpt-5-mini — mesmos valores de meta_brain_cost_guard.ts::MODEL_PRICING (nunca uma tabela nova/divergente).
  const pricing: Record<string, { inputPerMTokUsd: number; outputPerMTokUsd: number }> = {
    "gpt-5-mini": { inputPerMTokUsd: 0.25, outputPerMTokUsd: 2.0 },
  };
  const p = pricing[model];
  if (!p) return 0;
  const inTok = result.usage.inputTokens ?? 0;
  const outTok = result.usage.outputTokens ?? 0;
  return (inTok / 1_000_000) * p.inputPerMTokUsd + (outTok / 1_000_000) * p.outputPerMTokUsd;
}

function ensureFirebaseAppInitialized(): void {
  if (admin.apps.length === 0) {
    const projectId = process.env.GCLOUD_PROJECT || "erp-vrmarcas-homolog";
    admin.initializeApp({ projectId });
  }
}

async function main(): Promise<void> {
  ensureFirebaseAppInitialized();
  const model = process.env.VALERIA_MODEL_OVERRIDE || RECOMMENDED_MODEL;
  const externalMessageId = process.env[EXTERNAL_MESSAGE_ID_ENV_VAR];
  if (!externalMessageId) {
    console.error(`[run_real_vision_analysis_cli] defina ${EXTERNAL_MESSAGE_ID_ENV_VAR} com o externalMessageId real da foto já recebida (ver valeria_meta_image_intake no Firestore).`);
    process.exitCode = 1;
    return;
  }

  // `requireEmulatorOnly:false` — o destino real desta análise É o
  // projeto de homologação (GCLOUD_PROJECT=erp-vrmarcas-homolog),
  // exatamente o mesmo portão já usado pelos pilotos reais anteriores
  // (nunca o Emulator, que não tem a foto real armazenada).
  const precondition = assertRealCallPreconditions({ model, limits: VISION_TEST_COST_GUARD_LIMITS, requireEmulatorOnly: false });
  if (!precondition.ok) {
    console.error(`[run_real_vision_analysis_cli] BLOQUEADO antes de qualquer chamada (${precondition.reason}): ${precondition.message}`);
    process.exitCode = 1;
    return;
  }
  console.log("[run_real_vision_analysis_cli] precondições OK (destino confirmado, modelo na allowlist, credencial presente nunca exibida).");

  const availability = await checkOpenAiModelAvailability(precondition.apiKey, model);
  if (!availability.available) {
    console.error(`[run_real_vision_analysis_cli] modelo NÃO confirmado disponível (${availability.reason}): ${availability.message} — BLOQUEADO.`);
    process.exitCode = 1;
    return;
  }
  console.log(`[run_real_vision_analysis_cli] modelo confirmado disponível: "${availability.modelId}" (metadados, nunca cobrado).`);

  const recoveryCheck = await recoverAndValidateImage(externalMessageId);
  if (!recoveryCheck.ok) {
    console.error(`[run_real_vision_analysis_cli] BLOQUEADO — imagem não recuperável (${recoveryCheck.reason}): ${recoveryCheck.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`[run_real_vision_analysis_cli] imagem recuperada e vínculo validado — atendimentoId="${recoveryCheck.atendimentoId}" mimeType="${recoveryCheck.mimeType}" legenda=${recoveryCheck.caption ? `"${recoveryCheck.caption}"` : "(nenhuma)"}.`);

  if (process.env[CONFIRM_PAID_CALL_ENV_VAR] !== "true") {
    console.log(`[run_real_vision_analysis_cli] Verificação concluída — NENHUMA chamada paga foi feita. Defina também ${CONFIRM_PAID_CALL_ENV_VAR}=true para autorizar a análise visual real única.`);
    return;
  }

  console.log("[run_real_vision_analysis_cli] >>> prosseguindo para a CHAMADA PAGA REAL (análise visual única) <<<");
  const session = newCostGuardSessionState();
  const client = new CostGuardedLlmClient(new OpenAiToolCallingClient(precondition.apiKey), VISION_TEST_COST_GUARD_LIMITS, session);
  // Rodada "corrigir análise visual sem texto" (2026-10-29) — achado
  // real da 1ª tentativa: 1200 tokens de saída eram consumidos
  // INTEIRAMENTE em raciocínio interno do gpt-5-mini
  // (finish_reason="length", reasoningTokens=1200, zero texto visível).
  // 4000 é o MESMO piso já usado pelo cérebro principal
  // (DEFAULT_BRAIN_LIMITS.maxOutputTokens, meta_brain_llm.ts) — nunca um
  // valor novo/arbitrário. `maxOutputTokens` vai DIRETO para
  // `max_completion_tokens` na requisição real à OpenAI (ver
  // llm_provider_openai.ts linha ~134 — nunca `max_tokens`, depreciado,
  // e nunca um campo que o modelo/cost guard reinterprete por conta
  // própria).
  const maxOutputTokens = Number(process.env.VALERIA_MAX_OUTPUT_TOKENS || 4000);

  const outcome = await runVisionAnalysisOnce({
    externalMessageId,
    from: PILOT_VISION_TEST_2_BUDGET_CONFIG.authorizedNumber,
    client,
    model,
    maxOutputTokens,
    budgetConfig: PILOT_VISION_TEST_2_BUDGET_CONFIG,
  });

  const outDir = path.join(__dirname, "..", "reports", "real_runs");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `vision_analise_unica_${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ externalMessageId, model, promptVersion: PROMPT_VERSION, executedAtIso: new Date().toISOString(), outcome }, null, 2), "utf8");
  console.log(`[run_real_vision_analysis_cli] resultado salvo em: ${outPath}`);

  if (outcome.status === "EXECUTED") {
    console.log(`[run_real_vision_analysis_cli] ok=${outcome.ok} custoRealUsd=US$${outcome.costUsd.toFixed(6)} tokens(in/out)=${outcome.tokens.input}/${outcome.tokens.output} latencia=${outcome.latencyMs}ms observações=${outcome.observations.length}`);
  } else {
    console.log(`[run_real_vision_analysis_cli] status=${outcome.status} motivo=${outcome.reason} — ${outcome.message}`);
  }
}

// Só roda `main()` quando este arquivo é executado DIRETAMENTE (node
// lib/run_real_vision_analysis_cli.js) — nunca quando importado por um
// teste (require.main !== module), mesmo padrão necessário aqui porque,
// diferente de run_real_pilot_cli.ts (nunca importado por nenhum
// teste), este módulo exporta funções testadas diretamente
// (recoverAndValidateImage/buildVisionAnalysisRequest/runVisionAnalysisOnce).
if (require.main === module) {
  main().catch((e) => {
    console.error("[run_real_vision_analysis_cli] erro inesperado:", (e as Error).message);
    process.exitCode = 1;
  });
}
