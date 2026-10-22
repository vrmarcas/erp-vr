/**
 * conversation_report_types.ts — Fase 3.6G (2026-10-21).
 *
 * Schema único compartilhado entre quem PRODUZ um relatório de conversa
 * (generate_conversation_report_cli.ts, rodando em mock; futuramente
 * run_real_pilot_cli.ts, rodando com OpenAI real) e quem CONSOME
 * (conversation_viewer_html.ts, que embute isto no HTML estático). Nunca
 * duas representações — qualquer novo campo entra aqui primeiro.
 */

export type ScenarioExecutionStatus =
  | "NAO_EXECUTADO"
  | "SIMULACAO_MOCK"
  | "EXECUTADO_OPENAI_REAL"
  | "ERRO_TECNICO";

/** Avaliação humana — sempre separada do resultado original, nunca sobrescreve a transcrição (seção 3 do pedido). Persistida só no navegador (localStorage/export JSON), nunca neste arquivo gerado pelo servidor. */
export type ManualReviewVerdict =
  | "RESPOSTA_ADEQUADA"
  | "RESPOSTA_INADEQUADA"
  | "ERRO_DE_INTERPRETACAO"
  | "PERGUNTA_DESNECESSARIA"
  | "INFORMACAO_INVENTADA"
  | "ENCAMINHAMENTO_PREMATURO"
  | "OUTRO_PROBLEMA";

export interface ReportToolCall {
  toolName: string;
  effectClass: string | null;
  simulated: boolean;
  ok: boolean;
  errorCode: string | null;
  arguments: unknown;
  resultData: unknown;
}

export interface ReportCommercialDecision {
  qualificationStatus: string | null;
  nextAction: string | null;
  questionContext: unknown;
  missingFields: string[];
  customQuoteDraftCreated?: boolean;
  customQuoteHandoffRequested?: boolean;
}

export interface ReportQualityFinding {
  code: string;
  detail: string;
}

/**
 * Fase 3.6G.1 — estado de identificação por nome após este turno. `null`
 * quando a identidade não pôde ser resolvida nesta execução (nunca
 * inventado — ver item 6 do pedido: "não invente esses campos quando os
 * dados não estiverem disponíveis").
 */
export interface ReportNameIdentification {
  firstName: string | null;
  origem: string;
  nivelConfianca: string;
  jaPerguntado: boolean;
  informadoEspontaneamente: boolean;
  suggestAskNameThisTurn: boolean;
}

export interface ReportTurn {
  turnIndex: number;
  clientMessage: string;
  valeriaReply: string | null;
  stopReason: string;
  toolCalls: ReportToolCall[];
  commercialDecision: ReportCommercialDecision | null;
  nameIdentification: ReportNameIdentification | null;
  qualityFindings: ReportQualityFinding[];
  tokens: { input: number | null; output: number | null; total: number };
  costUsd: number | null;
  latencyMs: number;
  errors: string[];
}

export interface ScenarioRunRecord {
  scenarioId: string;
  categoria: string;
  titulo: string;
  focoHistorico: string[];
  status: ScenarioExecutionStatus;
  model: string | null;
  promptVersion: string | null;
  providerName: string | null;
  executedAtIso: string | null;
  isPilot: boolean;
  turns: ReportTurn[];
}

export interface ConversationReportData {
  generatedAtIso: string;
  promptVersion: string;
  scenarios: ScenarioRunRecord[];
}
