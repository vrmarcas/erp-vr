/**
 * meta_brain_shadow_tools.ts — Fase 3.3 (2026-10-21).
 *
 * Executor de ferramentas do MODO SOMBRA — a camada que garante (seção 3
 * do pedido) que o modo sombra nunca produz consequência comercial real,
 * mesmo que o modelo de IA (ou uma injeção de prompt) peça para isso
 * acontecer.
 *
 * Regra única e estrutural, nunca dependente de `environment_guard.ts`:
 *  - PURE / READ → delega para `executeTool()` real (já gated por
 *    `assertToolAllowedNow`, só leitura, nenhum efeito possível por
 *    definição de classe).
 *  - WRITE / EXTERNAL_EFFECT → NUNCA chama a implementação real. A entrada
 *    é validada com o MESMO validador da ferramenta real (reaproveitado
 *    via `validateToolInputForShadow`, nunca duplicado), e o resultado é
 *    sempre um registro estruturado da INTENÇÃO — nunca finge que uma
 *    escrita, um handoff ou um envio aconteceu de verdade.
 *
 * Isto cobre, por construção, toda a lista da seção 3 do pedido (criação
 * de orçamento real, alteração de cliente real, oportunidade real,
 * handoff real, envio de mensagem, escrita em produção, chamada HTTP de
 * produção) — nenhuma delas tem código-fonte algum para executar essas
 * ações fora de `atualizar_qualificacao`/`transferir_para_humano`
 * (EXTERNAL_EFFECT) e `saveTechnicalBriefing`/`saveCatalogDraft` (WRITE,
 * acionadas só de dentro de `atualizar_qualificacao`) — bloquear essas
 * duas ferramentas na raiz bloqueia toda a lista.
 *
 * A classificação usada para decidir é SEMPRE a de
 * `commercial_tools_classification.ts` — nunca o nome da ferramenta, nunca
 * um campo definido pelo próprio chamador.
 */
import { executeTool, validateToolInputForShadow, type ToolErrorCode } from "./meta_brain_tools";
import { findToolClassification, type ToolEffectClass } from "./commercial_tools_classification";

export type ShadowToolErrorCode = ToolErrorCode | "VALIDATION_ERROR";

export interface ShadowToolOutcome {
  ok: boolean;
  data: unknown;
  errorCode: ShadowToolErrorCode | null;
  errorMessage: string | null;
  /** true quando este resultado é uma SIMULAÇÃO (nenhum efeito real executado) — nunca omitido, para que quem gravar/avaliar o resultado nunca confunda com um efeito real. */
  simulated: boolean;
  effectClass: ToolEffectClass | null;
}

export async function executeToolInShadowMode(toolName: string, rawArgs: unknown): Promise<ShadowToolOutcome> {
  const classification = findToolClassification(toolName);
  if (!classification) {
    return {
      ok: false,
      data: null,
      errorCode: "TOOL_NOT_REGISTERED",
      errorMessage: `Ferramenta "${toolName}" não registrada em commercial_tools_classification.ts — modo sombra nunca executa ferramenta sem classificação.`,
      simulated: false,
      effectClass: null,
    };
  }

  if (classification.effectClass === "PURE" || classification.effectClass === "READ") {
    const real = await executeTool(toolName, rawArgs);
    return { ok: real.ok, data: real.data, errorCode: real.errorCode, errorMessage: real.errorMessage, simulated: false, effectClass: classification.effectClass };
  }

  // WRITE / EXTERNAL_EFFECT — NUNCA invoca a implementação real (seção 3: sem exceção).
  const validated = validateToolInputForShadow(toolName, rawArgs);
  if (!validated.ok) {
    return { ok: false, data: null, errorCode: "VALIDATION_ERROR", errorMessage: validated.errorMessage, simulated: true, effectClass: classification.effectClass };
  }

  return {
    ok: true,
    simulated: true,
    errorCode: null,
    errorMessage: null,
    effectClass: classification.effectClass,
    data: {
      shadowSimulated: true,
      toolName,
      effectClass: classification.effectClass,
      validatedArguments: validated.data,
      note: "EFEITO SIMULADO (modo sombra) — nenhuma escrita real, nenhuma chamada HTTP de produção/homologação e nenhum envio foram executados.",
    },
  };
}
