/**
 * meta_brain_turn_trace_store.ts — rodada "fechamento de confiabilidade"
 * (2026-12-04).
 *
 * FRENTE 1 do pedido: observabilidade estruturada e SEGURA de cada turno
 * real do cérebro (`ValeriaLlmBrain`), para responder perguntas como "por
 * que a Valéria perguntou X e não Y neste turno" sem precisar reproduzir o
 * cenário localmente (o que, no 3º teste real, foi necessário e só
 * parcialmente conclusivo para o Achado 1 — ver `BrainTurnTrace`,
 * meta_brain_llm.ts, que já existe mas nunca é persistido no caminho real
 * do webhook, só usado pelo modo sombra).
 *
 * REGRA DE SEGURANÇA (nunca relaxada por nenhuma função deste arquivo):
 *   - NUNCA grava texto do cliente, texto final da Valéria, argumentos crus
 *     de ferramenta, imagens/base64, tokens/credenciais.
 *   - Só nomes de ferramentas, códigos de ação/pergunta, nomes de CAMPOS
 *     (nunca seus VALORES), booleanos de decisão, contadores e timestamps.
 *   - `sanitizeTurnTrace` é um ALLOWLIST explícito (nunca um blocklist) —
 *     qualquer chave nova em `resultData` que não esteja nesta lista é
 *     ignorada por padrão, nunca copiada "por precaução".
 *   - Retenção LIMITADA em homologação: `expiresAt` é gravado para que uma
 *     política de TTL do Firestore (configuração de infraestrutura, fora
 *     do escopo de um código local — não aplicada nesta rodada) possa
 *     apagar automaticamente; sem essa política, o campo só documenta a
 *     intenção, nunca apaga nada por si só.
 *   - Melhor esforço: nunca lança, nunca bloqueia o turno, nunca é uma
 *     chamada adicional ao provedor de LLM.
 */
import * as admin from "firebase-admin";
import type { BrainTurnTrace, BrainTurnToolCallTrace } from "./meta_brain_llm";

const COL = "valeria_meta_turn_traces";

/** Retenção de homologação — 14 dias (documentação do TTL pretendido, ver nota de segurança acima). */
export const TURN_TRACE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

/** Um resumo SEGURO de uma chamada de ferramenta — só códigos/nomes/booleanos, nunca valor de campo. */
export interface SafeToolCallSummary {
  toolName: string;
  ok: boolean;
  errorCode: string | null;
  /** Presente só quando o resultado da ferramenta expôs algum destes sinais conhecidos (allowlist — ver sanitizeToolResultData). */
  nextAction: string | null;
  nextField: string | null;
  qualificationGapsPresent: string[] | null;
  categoriaComercial: string | null;
  suggestAskName: boolean | null;
  handoffRequested: boolean | null;
  customBriefingReady: boolean | null;
  productCategoryConflict: boolean | null;
}

export interface SafeTurnTraceSummary {
  turnId: string | null;
  promptVersion: string;
  model: string;
  startedAt: number;
  durationMs: number;
  stopReason: string;
  iterationsUsed: number;
  totalTokens: number;
  toolsRequested: string[];
  toolsExecuted: string[];
  toolCalls: SafeToolCallSummary[];
  llmCallCount: number;
  llmFinishReasons: Array<string | null>;
  hadFinalText: boolean;
  /** Motivo de contingência — o próprio `stopReason` quando a resposta NÃO foi enviada (hadFinalText=false); `null` quando houve resposta real. */
  contingencyReason: string | null;
}

const SAFE_STRING_KEYS = ["nextAction", "nextField", "categoriaComercial"] as const;
const SAFE_BOOLEAN_KEYS_DIRECT: Record<string, keyof Pick<SafeToolCallSummary, "suggestAskName" | "customBriefingReady" | "productCategoryConflict">> = {
  suggestAskName: "suggestAskName",
  customBriefingReady: "customBriefingReady",
  productCategoryConflict: "productCategoryConflict",
};
/** Qualquer uma destas chaves booleanas, se presente E true, já basta para marcar `handoffRequested:true` — nunca o inverso (ausência não prova "não solicitado": fica null). */
const HANDOFF_BOOLEAN_KEYS = ["quoteReviewCreated", "productMappingReviewRequested", "unsupportedHandoffRequested", "customQuoteHandoffRequested", "requested"];
const SAFE_STRING_ARRAY_KEYS = ["qualificationGaps", "missingFields", "missingQualificationFields"];

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/**
 * Extrai, de forma ALLOWLIST, só os sinais seguros conhecidos do resultado
 * de uma ferramenta — nunca copia nada fora desta lista. Olha também um
 * nível dentro de `catalogDraft`/`technicalBriefing` (forma devolvida por
 * `buscar_contexto_da_conversa`, meta_brain_tools.ts) para os mesmos sinais.
 */
function sanitizeToolResultData(resultData: unknown): Omit<SafeToolCallSummary, "toolName" | "ok" | "errorCode"> {
  const out: Omit<SafeToolCallSummary, "toolName" | "ok" | "errorCode"> = {
    nextAction: null,
    nextField: null,
    qualificationGapsPresent: null,
    categoriaComercial: null,
    suggestAskName: null,
    handoffRequested: null,
    customBriefingReady: null,
    productCategoryConflict: null,
  };
  if (!resultData || typeof resultData !== "object") return out;
  const obj = resultData as Record<string, unknown>;

  for (const key of SAFE_STRING_KEYS) {
    const v = obj[key];
    if (typeof v === "string") (out as Record<string, unknown>)[key] = v;
  }
  for (const [srcKey, dstKey] of Object.entries(SAFE_BOOLEAN_KEYS_DIRECT)) {
    const v = obj[srcKey];
    if (typeof v === "boolean") (out as Record<string, unknown>)[dstKey] = v;
  }
  for (const key of SAFE_STRING_ARRAY_KEYS) {
    const v = obj[key];
    if (isStringArray(v)) {
      out.qualificationGapsPresent = v;
      break;
    }
  }
  for (const key of HANDOFF_BOOLEAN_KEYS) {
    if (obj[key] === true) {
      out.handoffRequested = true;
      break;
    }
  }

  // Forma nested de buscar_contexto_da_conversa (BuscarContextoOutput) —
  // mesmas chaves seguras, um nível abaixo.
  const nested = obj.technicalBriefing;
  if (nested && typeof nested === "object") {
    const n = nested as Record<string, unknown>;
    if (out.nextField === null && typeof n.nextField === "string") out.nextField = n.nextField;
    if (out.categoriaComercial === null && typeof n.categoriaComercial === "string") out.categoriaComercial = n.categoriaComercial;
    if (out.qualificationGapsPresent === null && isStringArray(n.qualificationGaps)) out.qualificationGapsPresent = n.qualificationGaps;
  }
  const nestedDraft = obj.catalogDraft;
  if (nestedDraft && typeof nestedDraft === "object") {
    const d = nestedDraft as Record<string, unknown>;
    if (out.qualificationGapsPresent === null && isStringArray(d.missingFields)) out.qualificationGapsPresent = d.missingFields;
  }

  return out;
}

function sanitizeToolCall(t: BrainTurnToolCallTrace): SafeToolCallSummary {
  return {
    toolName: t.toolName,
    ok: t.ok,
    errorCode: t.errorCode,
    ...sanitizeToolResultData(t.resultData),
  };
}

/** Pura, sem I/O — testável isoladamente (ver meta_brain_turn_trace_store.test.ts). */
export function sanitizeTurnTrace(trace: BrainTurnTrace): SafeTurnTraceSummary {
  const toolCalls = trace.toolCalls.map(sanitizeToolCall);
  return {
    turnId: trace.turnId,
    promptVersion: trace.promptVersion,
    model: trace.model,
    startedAt: trace.startedAt,
    durationMs: trace.durationMs,
    stopReason: trace.stopReason,
    iterationsUsed: trace.iterationsUsed,
    totalTokens: trace.totalTokens,
    toolsRequested: trace.toolCalls.map((t) => t.toolName),
    toolsExecuted: trace.toolCalls.filter((t) => t.ok).map((t) => t.toolName),
    toolCalls,
    llmCallCount: trace.llmCalls.length,
    llmFinishReasons: trace.llmCalls.map((c) => c.finishReason),
    hadFinalText: trace.stopReason === "FINAL_TEXT",
    contingencyReason: trace.stopReason === "FINAL_TEXT" ? null : trace.stopReason,
  };
}

/**
 * Melhor esforço, nunca lança — mesma disciplina de
 * `meta_image_intake.ts::attachVisualObservations`/`persistImageIntakeRecord`.
 * Nunca chamado antes da decisão comercial estar fechada (sempre DEPOIS que
 * `reply`/`trace` já foram calculados) — não pode, por construção, alterar
 * nenhuma decisão deste turno nem gerar uma chamada adicional ao provedor.
 */
export async function persistTurnTraceHomolog(conversationId: string, summary: SafeTurnTraceSummary): Promise<void> {
  try {
    const db = admin.firestore();
    const docId = summary.turnId ?? `notrace_${conversationId}_${summary.startedAt}`;
    await db
      .collection(COL)
      .doc(docId)
      .set(
        {
          conversationId,
          ...summary,
          createdAt: Date.now(),
          expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + TURN_TRACE_RETENTION_MS),
        },
        { merge: true }
      );
  } catch (e) {
    console.error("[meta_brain_turn_trace_store] falha ao persistir rastro do turno (best-effort, nunca bloqueia o atendimento):", (e as Error).message);
  }
}
