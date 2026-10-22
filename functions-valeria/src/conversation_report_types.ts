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

/**
 * FASE 3.6I — snapshot do TechnicalBriefing/CatalogDraft DEPOIS deste
 * turno (lido do mesmo estado isolado que o executor de ferramentas do
 * cenário usa — sombra/harness de teste, nunca a coleção operacional
 * real). `null` quando o turno não chegou a tocar nenhum estado
 * comercial (ex.: turno sem nenhuma chamada de `atualizar_qualificacao`
 * bem-sucedida) — nunca inventado.
 */
export interface ReportBriefingSnapshot {
  qualificationStatus: string | null;
  resolutionType: string | null;
  quantity: number | null;
  dimensions: { larguraMm: number | null; alturaMm: number | null; profundidadeMm: number | null } | null;
  thicknessMm: number | null;
  materialId: string | null;
  temTampa: boolean | null;
  finalidadeUso: string | null;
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
  /**
   * FASE 3.6I — "erros técnicos separados de falhas comerciais" (seção 5
   * do pedido). `errors` (campo original, preservado) continua existindo
   * com a lista bruta; estes dois campos classificam cada entrada —
   * nunca uma segunda fonte de verdade, só uma categorização derivada do
   * mesmo `stopReason`/`toolCalls` já presentes no turno.
   */
  errors: string[];
  technicalErrors: string[];
  commercialFailures: string[];
  /** `null` quando nenhum estado comercial foi tocado neste turno — ver `ReportBriefingSnapshot`. */
  briefingAfterTurn: ReportBriefingSnapshot | null;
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
  /**
   * FASE 3.6I — "dados sintéticos claramente identificados" (seção 5 do
   * pedido). `true` quando o cenário usa o catálogo sintético
   * (`synthetic_catalog_fixture.ts`, marcador `[TESTE]`) em vez de
   * dados comerciais reais da VR Marcas — nunca omitido silenciosamente.
   */
  usesSyntheticCatalogData?: boolean;
}

export interface ConversationReportData {
  generatedAtIso: string;
  promptVersion: string;
  scenarios: ScenarioRunRecord[];
}
