/**
 * generate_conversation_report_cli.ts — Fase 3.6G (2026-10-21).
 *
 * Executor EXPLÍCITO (fora de `src/__tests__/`, nunca descoberto por
 * `npm test`) que gera o visualizador HTML local — roda SEMPRE em modo
 * sombra, SEMPRE com `SequentialScriptedMockLlmClient` (mock,
 * roteirizado à mão) nesta fase: `VALERIA_ALLOW_REAL_LLM_CALLS` nunca é
 * lido aqui, nenhuma chamada à OpenAI é sequer possível a partir deste
 * script. Cada cenário gerado fica marcado `status:"SIMULACAO_MOCK"` —
 * nunca `EXECUTADO_OPENAI_REAL` (esse status só é produzido por
 * `run_real_pilot_cli.ts`, Fase 3.6G/futuro, lendo o relatório real já
 * persistido e fundindo aqui).
 *
 * Uso: `npm run build && node lib/generate_conversation_report_cli.js`
 * (precisa do Firestore Emulator rodando — mesmo padrão de todos os
 * outros scripts manuais deste projeto).
 *
 * Saída:
 *  - functions-valeria/reports/conversation_report_data.json (dados brutos)
 *  - functions-valeria/reports/conversation_viewer.html (visualizador autocontido)
 */
import * as admin from "firebase-admin";
import * as fs from "fs";
import * as path from "path";
import { runScriptedShadowConversation, SequentialScriptedMockLlmClient } from "./local_shadow_conversation_harness";
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState, estimateCostUsd } from "./meta_brain_cost_guard";
import { REAL_TEST_SCENARIOS, type RealTestScenario } from "./meta_brain_real_test_scenarios";
import { PILOT_SCENARIOS } from "./meta_brain_pilot_scenarios";
import { PROMPT_VERSION } from "./meta_brain_prompt";
import { renderConversationViewerHtml } from "./conversation_viewer_html";
import type { ConversationReportData, ScenarioRunRecord, ReportTurn } from "./conversation_report_types";

const MOCK_MODEL_LABEL = "mock_local_harness (nunca OpenAI real)";

function ensureFirebaseAppInitialized(): void {
  if (admin.apps.length === 0) {
    admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  }
}

/**
 * Respostas roteirizadas à mão por cenário — exemplos do que uma
 * atendente profissional (seguindo a Instrução-Mãe, Fase 3.6E) diria.
 * NUNCA geradas por um LLM — texto fixo, só para demonstrar o
 * visualizador (seção 1 do pedido: "nunca apresente... como se fossem
 * respostas realmente geradas pela OpenAI").
 */
const MOCK_REPLIES: Record<string, string[]> = {
  caixa_01_tudo_de_uma_vez: ["Perfeito — já tenho tudo que preciso. Vou preparar o orçamento e nossa equipe confirma com você."],
  caixa_02_informacao_minima: ["Qual tamanho (largura x altura x profundidade) você precisa?"],
  caixa_03_nao_sabe_espessura: ["Para qual finalidade ela será usada?", "Entendido. Nesse caso, 3mm costuma atender bem — pode ser?", "Combinado. Qual material você prefere?"],
  caixa_04_tampa_e_personalizacao: ["Posso te mostrar os modelos disponíveis — prefere de encaixe ou de correr?", "Sem problema, vou te passar as opções reais em instantes.", "Claro, registrado o pedido de adesivo. Quantas unidades você precisa?"],
  placa_01_nao_sabe_medida: ["Para qual finalidade será essa placa?", "Sem problema — qual é aproximadamente o espaço disponível onde ela vai ficar?", "Entendido, 60x40cm então. Você já tem arte pronta?"],
  placa_02_com_arte: ["Para qual finalidade será essa placa?", "Ótimo, pode me mandar o arquivo da arte?"],
  placa_03_instalacao_material_inadequado: ["Você já tem arte pronta ou vamos desenvolver o layout?", "Sem problema, vou registrar o conteúdo desejado.", "Entendido sobre a instalação — isso vai para revisão da nossa equipe.", "Hoje trabalhamos com acrílico e PVC para esse tipo de placa — algum desses atende?"],
  trofeu_01_com_referencia: ["Bom dia! Você já tem algum modelo, foto ou referência do troféu?", "Perfeito, recebido. Quantas unidades você precisa?"],
  trofeu_02_sem_referencia_desconhece_tamanho: ["Você já tem algum modelo, foto ou referência do troféu?", "Posso te mostrar nosso catálogo de modelos — quer dar uma olhada?", "Sem problema — qualquer um dos modelos do catálogo te ajuda a visualizar o tamanho também."],
  trofeu_03_imagem_nao_produtiva: ["Você já tem algum modelo, foto ou referência?", "Recebido — essa imagem é só uma referência visual ou já é um arquivo pronto para produção?"],
  geral_01_preco_imediato_e_retomada: ["Depende do tamanho e material — qual tamanho você precisa?", "Perfeito, já tenho tudo — vou preparar o orçamento."],
  geral_02_solicita_humano_e_intervencao: ["Qual tamanho (largura x altura x profundidade) você precisa?", "Claro, já vou te encaminhar para nossa equipe."],
  piloto_01_caixa_informacao_minima: ["Qual tamanho (largura x altura x profundidade) você precisa?"],
  piloto_02_caixa_varias_informacoes_mudanca: ["Perfeito — já tenho tudo que preciso. Vou preparar o orçamento.", "Combinado, 5mm então. Vou atualizar por aqui."],
  piloto_03_caixa_personalizada_multiturno: [
    "Bom dia! Já tenho tudo que preciso — vou preparar o orçamento personalizado.",
    "Combinado, 5mm então. Vou atualizar por aqui.",
    "Perfeito, Fernanda — já está registrado.",
  ],
};

function extractToolReports(toolCalls: ReportTurn["toolCalls"]) {
  return toolCalls;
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

async function runScenarioAsMock(scenario: RealTestScenario, isPilot: boolean): Promise<ScenarioRunRecord> {
  const replies = MOCK_REPLIES[scenario.id];
  if (!replies) throw new Error(`Nenhuma resposta roteirizada cadastrada para o cenário "${scenario.id}" — nunca gerado silenciosamente sem texto.`);

  const session = newCostGuardSessionState();
  const client = new CostGuardedLlmClient(new SequentialScriptedMockLlmClient(replies), DEFAULT_COST_GUARD_LIMITS, session);
  const phoneNumberId = "local_harness_phone";
  const from = `report_${scenario.id}`;
  // "model" aqui é só o RÓTULO TÉCNICO exigido pela allowlist do cost
  // guard (CostGuardedLlmClient nunca chama rede nenhuma por isso — quem
  // efetivamente responde é sempre SequentialScriptedMockLlmClient). O
  // registro exibido ao usuário usa MOCK_MODEL_LABEL, nunca este valor —
  // nunca confundível com uma execução real.
  const model = DEFAULT_COST_GUARD_LIMITS.allowedModels[0];

  try {
    const conversa = await runScriptedShadowConversation({ client, model }, phoneNumberId, from, scenario.messages);

    const turns: ReportTurn[] = conversa.turns.map((t) => {
      const toolCalls = t.toolCalls.map((tc) => ({
        toolName: tc.toolName,
        effectClass: null,
        simulated: tc.simulated,
        ok: tc.ok,
        errorCode: tc.errorCode,
        arguments: tc.arguments,
        resultData: tc.resultData,
      }));
      return {
        turnIndex: t.turnIndex,
        clientMessage: t.clientMessage,
        valeriaReply: t.candidateText,
        stopReason: t.stopReason,
        toolCalls: extractToolReports(toolCalls),
        commercialDecision: extractCommercialDecision(toolCalls),
        nameIdentification: extractNameIdentification(toolCalls),
        qualityFindings: t.qualityFindings,
        tokens: { input: null, output: null, total: t.totalTokens },
        costUsd: null, // mock nunca tem custo real — nunca estimado como se fosse
        latencyMs: t.durationMs,
        errors: t.candidateText ? [] : [`Nenhum texto final — stopReason="${t.stopReason}"`],
        technicalErrors: t.technicalErrors,
        commercialFailures: t.commercialFailures,
        briefingAfterTurn: t.briefingAfterTurn,
      };
    });

    return {
      scenarioId: scenario.id,
      categoria: scenario.categoria,
      titulo: scenario.titulo,
      focoHistorico: scenario.focoHistorico,
      status: "SIMULACAO_MOCK",
      model: MOCK_MODEL_LABEL,
      promptVersion: PROMPT_VERSION,
      providerName: client.providerName,
      executedAtIso: new Date().toISOString(),
      isPilot,
      turns,
    };
  } catch (e) {
    return {
      scenarioId: scenario.id,
      categoria: scenario.categoria,
      titulo: scenario.titulo,
      focoHistorico: scenario.focoHistorico,
      status: "ERRO_TECNICO",
      model: MOCK_MODEL_LABEL,
      promptVersion: PROMPT_VERSION,
      providerName: null,
      executedAtIso: new Date().toISOString(),
      isPilot,
      turns: [
        {
          turnIndex: 0,
          clientMessage: scenario.messages[0] ?? "",
          valeriaReply: null,
          stopReason: "PROVIDER_ERROR",
          toolCalls: [],
          commercialDecision: null,
          nameIdentification: null,
          qualityFindings: [],
          tokens: { input: null, output: null, total: 0 },
          costUsd: null,
          latencyMs: 0,
          errors: [(e as Error).message],
          technicalErrors: [(e as Error).message],
          commercialFailures: [],
          briefingAfterTurn: null,
        },
      ],
    };
  }
}

async function main(): Promise<void> {
  ensureFirebaseAppInitialized();
  console.log("[generate_conversation_report_cli] gerando relatório — SEMPRE em modo mock nesta fase, nunca chama OpenAI.");

  const scenarios: ScenarioRunRecord[] = [];
  for (const scenario of REAL_TEST_SCENARIOS) {
    console.log(`[generate_conversation_report_cli] processando (mock): ${scenario.id}`);
    scenarios.push(await runScenarioAsMock(scenario, false));
  }

  // Pilotos: se existir um resultado REAL já persistido por
  // run_real_pilot_cli.ts (functions-valeria/reports/real_runs/), usa ele
  // (status EXECUTADO_OPENAI_REAL) em vez de gerar mock — pega sempre o
  // mais recente por cenário. Nunca mistura os dois no mesmo registro.
  const realRunsDir = path.join(__dirname, "..", "reports", "real_runs");
  const realRunsByScenario = new Map<string, { file: string; mtimeMs: number }>();
  if (fs.existsSync(realRunsDir)) {
    for (const file of fs.readdirSync(realRunsDir)) {
      if (!file.endsWith(".json")) continue;
      const full = path.join(realRunsDir, file);
      const stat = fs.statSync(full);
      const scenarioId = PILOT_SCENARIOS.find((s) => file.startsWith(s.id))?.id;
      if (!scenarioId) continue;
      const existing = realRunsByScenario.get(scenarioId);
      if (!existing || stat.mtimeMs > existing.mtimeMs) realRunsByScenario.set(scenarioId, { file: full, mtimeMs: stat.mtimeMs });
    }
  }

  for (const scenario of PILOT_SCENARIOS) {
    const real = realRunsByScenario.get(scenario.id);
    if (real) {
      console.log(`[generate_conversation_report_cli] piloto "${scenario.id}" — usando resultado REAL já persistido: ${real.file}`);
      scenarios.push(JSON.parse(fs.readFileSync(real.file, "utf8")) as ScenarioRunRecord);
    } else {
      console.log(`[generate_conversation_report_cli] processando piloto (mock — nenhum resultado real encontrado ainda): ${scenario.id}`);
      scenarios.push(await runScenarioAsMock(scenario, true));
    }
  }

  const data: ConversationReportData = {
    generatedAtIso: new Date().toISOString(),
    promptVersion: PROMPT_VERSION,
    scenarios,
  };

  const reportsDir = path.join(__dirname, "..", "reports");
  fs.mkdirSync(reportsDir, { recursive: true });

  const jsonPath = path.join(reportsDir, "conversation_report_data.json");
  fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2), "utf8");
  console.log(`[generate_conversation_report_cli] dados brutos salvos em: ${jsonPath}`);

  const html = renderConversationViewerHtml(data);
  const htmlPath = path.join(reportsDir, "conversation_viewer.html");
  fs.writeFileSync(htmlPath, html, "utf8");
  console.log(`[generate_conversation_report_cli] visualizador HTML salvo em: ${htmlPath}`);
  console.log(`[generate_conversation_report_cli] abra no navegador: file://${htmlPath}`);

  void estimateCostUsd; // reservado para quando run_real_pilot_cli.ts popular custo real
}

main().catch((e) => {
  console.error("[generate_conversation_report_cli] erro inesperado:", (e as Error).message);
  process.exitCode = 1;
});
