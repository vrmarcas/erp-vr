/**
 * meta_brain_model_availability.ts — Fase 3.5B (2026-10-21).
 *
 * Confirma, via `GET /v1/models/{model}` (endpoint de METADADOS — nunca
 * uma chamada de inferência, nunca gera tokens, nunca é cobrado), se um
 * modelo continua disponível para a organização ANTES de qualquer chamada
 * paga real (seção 2 do pedido da Fase 3.5B: "condicionado à confirmação
 * de que o modelo continua disponível para nossa organização").
 *
 * Fail-closed: qualquer erro de rede/autenticação/resposta inesperada
 * NUNCA é interpretado como "disponível" — só um 200 com o id do modelo
 * batendo conta como confirmado.
 */
const OPENAI_API_BASE = "https://api.openai.com/v1";

export type ModelAvailabilityResult =
  | { available: true; modelId: string }
  | { available: false; reason: "NOT_FOUND" | "AUTH_REJECTED" | "NETWORK_ERROR" | "UNEXPECTED_RESPONSE"; message: string };

export async function checkOpenAiModelAvailability(apiKey: string, model: string, timeoutMs = 15_000): Promise<ModelAvailabilityResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${OPENAI_API_BASE}/models/${encodeURIComponent(model)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 401 || res.status === 403) {
      return { available: false, reason: "AUTH_REJECTED", message: "credencial rejeitada ao consultar a lista de modelos — nunca tratado como 'modelo disponível'." };
    }
    if (res.status === 404) {
      return { available: false, reason: "NOT_FOUND", message: `modelo "${model}" não encontrado/não disponível para esta organização.` };
    }
    if (!res.ok) {
      return { available: false, reason: "UNEXPECTED_RESPONSE", message: `resposta inesperada (HTTP ${res.status}) — fail-closed, nunca assume disponibilidade.` };
    }

    const data = (await res.json()) as { id?: string };
    if (!data.id) {
      return { available: false, reason: "UNEXPECTED_RESPONSE", message: "resposta 200 sem campo 'id' — fail-closed, nunca assume disponibilidade." };
    }
    return { available: true, modelId: data.id };
  } catch (e) {
    clearTimeout(timer);
    return { available: false, reason: "NETWORK_ERROR", message: (e as Error).message || "erro de rede ao consultar disponibilidade do modelo." };
  }
}
