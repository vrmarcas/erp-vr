/**
 * valeria_core/model_registry.ts — modelos que o CÓDIGO sabe operar com segurança (2026-12-10).
 *
 * Duas camadas, para trocar de modelo compatível sem mudar código e sem abrir brecha:
 *  1. Este registro (código): API exigida, preço conhecido no cost guard e esforço de raciocínio com ferramentas.
 *     Só entra aqui modelo com adaptador implementado e testado.
 *  2. A configuração do canal (Firestore, editável pelo ERP) escolhe o modelo ativo entre os HOMOLOGADOS
 *     (`modelosHomologados`). O backend aceita o modelo só se ele estiver nas duas camadas — qualquer outro valor cai
 *     no padrão seguro.
 * `gpt-6.1-terra` está registrado (adaptador Responses API pronto) mas NÃO está na lista homologada padrão: só entra
 * em produção depois da validação comparativa e de uma decisão explícita.
 */
import { pricingFor } from "./llm_cost_guard";

export type ModelApi = "chat_completions" | "responses";

export interface RegisteredModel {
  id: string;
  api: ModelApi;
  /** Esforço de raciocínio usado quando há ferramentas (Luna no Chat Completions só aceita "none"). */
  effortWithTools: "none" | "low" | "medium";
  /** Níveis de raciocínio que o modelo aceita COM ferramentas (doc oficial). */
  effortsSupported: Array<"none" | "low" | "medium" | "high">;
  descricao: string;
}

export const MODEL_REGISTRY: readonly RegisteredModel[] = [
  { id: "gpt-6-luna", api: "chat_completions", effortWithTools: "none", effortsSupported: ["none"], descricao: "GPT-6 Luna — rápido e econômico (padrão)" },
  { id: "gpt-6.1-terra", api: "responses", effortWithTools: "low", effortsSupported: ["none", "low", "medium", "high"], descricao: "GPT-6.1 Terra — raciocínio maior; ferramentas só via Responses API" },
];

/** Homologados por padrão (quando a config não traz a lista). Terra fica de fora até a validação comparativa. */
export const DEFAULT_HOMOLOGATED = ["gpt-6-luna"] as const;
export const DEFAULT_MODEL = "gpt-6-luna";

export function registeredModel(id: string): RegisteredModel | null {
  return MODEL_REGISTRY.find((m) => m.id === id) ?? null;
}

/** Lista homologada efetiva: só ids registrados E com preço conhecido; vazia/ inválida → padrão. */
export function homologatedModels(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  const ok = Array.from(new Set(list)).filter((id) => !!registeredModel(id) && !!pricingFor(id));
  return ok.length ? ok : [...DEFAULT_HOMOLOGATED];
}

/** Modelo ativo validado no backend: precisa estar homologado (config) e registrado (código). */
export function resolveActiveModel(requested: unknown, homologados: string[]): string {
  return typeof requested === "string" && homologados.includes(requested) && registeredModel(requested) ? requested : DEFAULT_MODEL;
}

/**
 * Trava de código: o Terra só pode virar modelo ATIVO depois da validação comparativa e da aprovação explícita do
 * responsável. Mesmo um Master não consegue ativá-lo pela tela enquanto esta lista não o incluir (mudança de código revisada).
 */
export const ACTIVATION_LOCKED: readonly string[] = ["gpt-6.1-terra"];
