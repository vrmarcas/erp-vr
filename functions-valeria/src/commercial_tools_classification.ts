/**
 * commercial_tools_classification.ts — Fase 3.1A (2026-10-21).
 *
 * Registro estático de TODA ferramenta comercial que um futuro cérebro de
 * IA poderá invocar (em processo), classificada por tipo de efeito, e a
 * política de quais classes são permitidas em cada ambiente. Esta é a
 * camada que impede a IA de "contornar por tool-calling" — o cérebro
 * nunca decide se uma operação é segura; ele só pode invocar o que
 * `assertToolAllowedInEnvironment` já aprovou, e mesmo isso só depois que
 * `environment_guard.ts` resolveu o ambiente de forma determinística (não
 * fornecida pelo chamador).
 *
 * Classes:
 *  - PURE: função determinística sem I/O (ex.: `computeQualificationGaps`).
 *  - READ: consulta dados (Firestore/HTTP), nunca altera.
 *  - WRITE: altera dados — mas só dentro do PRÓPRIO projeto Firebase (Firestore,
 *    nunca um sistema externo) — seguro em homologação DESDE QUE o projeto
 *    resolvido seja realmente o de homologação (environment_guard.ts).
 *  - EXTERNAL_EFFECT: chamada HTTP/efeito fora do próprio Firestore do
 *    processo — a única classe que exige o gateway injetável
 *    (`commercial_effects_gateway.ts`), nunca executada diretamente.
 */
import { resolveRuntimeEnvironment, isHomologInternaAutorizado, type RuntimeEnvironment } from "./environment_guard";

export type ToolEffectClass = "PURE" | "READ" | "WRITE" | "EXTERNAL_EFFECT";

export interface ToolClassificationEntry {
  tool: string;
  file: string;
  effectClass: ToolEffectClass;
  description: string;
}

/**
 * Inventário definitivo — mantido manualmente, auditado na Fase 3
 * (relatório de consolidação) e na Fase 3.0 (pós-merge). Qualquer função
 * comercial nova usada pelo cérebro precisa ser adicionada aqui antes de
 * ser chamada — é o "contrato de ferramentas" exigido para a Fase 3.1B.
 */
export const COMMERCIAL_TOOLS_REGISTRY: readonly ToolClassificationEntry[] = [
  { tool: "computeQualificationGaps", file: "technical_briefing.ts", effectClass: "PURE", description: "Decide qual pergunta falta, por categoria comercial — sem I/O." },
  { tool: "computeTechnicalReadiness", file: "technical_briefing.ts", effectClass: "PURE", description: "Decide se o personalizado está pronto para cálculo de preço." },
  { tool: "mapTechnicalFieldToNextAction", file: "qualification_engine.ts", effectClass: "PURE", description: "Traduz campo faltante em nextAction/questionContext." },
  { tool: "validateMatchedProduct", file: "qualification_engine.ts", effectClass: "READ", description: "Revalida um productId sugerido contra o catálogo real." },
  { tool: "resolveProductMatch", file: "product_resolution.ts", effectClass: "PURE", description: "Resolve produto/SKU a partir de sinais já extraídos — sem I/O." },
  { tool: "loadVitreProduct", file: "catalog_tools.ts", effectClass: "READ", description: "Lê um produto Vitre do Firestore." },
  { tool: "findGroupOf", file: "catalog_tools.ts", effectClass: "PURE", description: "Busca um grupo de catálogo já carregado em memória." },
  { tool: "resolveClienteNome", file: "catalog_tools.ts", effectClass: "READ", description: "Lê o nome do cliente associado ao telefone do canal." },
  { tool: "getActiveCatalogComercialConfig", file: "catalog_comercial.ts", effectClass: "READ", description: "Lê a config de catálogo de referência (troféu/tampa/placa)." },
  { tool: "evaluateQuoteEligibility", file: "pricing.ts", effectClass: "READ", description: "Calcula preço a partir de config financeira já carregada — não grava nada." },
  { tool: "resolveRecipe", file: "recipes.ts", effectClass: "PURE", description: "Geometria/fórmula de corte — sem I/O." },
  { tool: "detectCommercialIntent / detectUnsupportedComplexity / detectHumanHandoff", file: "confirmation_detector.ts / complexity_detector.ts / handoff_detector.ts", effectClass: "PURE", description: "Heurísticas regex — sem I/O." },
  { tool: "saveTechnicalBriefing (merge)", file: "technical_briefing_store.ts", effectClass: "WRITE", description: "Grava o estado de qualificação no Firestore do projeto ativo." },
  { tool: "executeReadyCatalogDraftSideEffects", file: "commercial_quote_orchestrator.ts", effectClass: "EXTERNAL_EFFECT", description: "Cria rascunho Vitre (WRITE) E aciona handoff via requestQuoteReview (EXTERNAL_EFFECT) — classificado pelo pior caso." },
  { tool: "requestQuoteReview", file: "human_handoff.ts", effectClass: "EXTERNAL_EFFECT", description: "Aciona handoff humano — produção real via HTTP, ou simulado em homologação (commercial_effects_gateway.ts)." },
  // Fase 3.1B — ferramentas nativas do cérebro (meta_brain_tools.ts), expostas ao tool-calling do LLM.
  { tool: "buscar_contexto_da_conversa", file: "meta_brain_tools.ts", effectClass: "READ", description: "Lê o estado de qualificação (catálogo + briefing técnico) da conversa." },
  { tool: "consultar_catalogo", file: "meta_brain_tools.ts", effectClass: "READ", description: "Consulta catálogo de produto pronto ou de referência — nunca inventa link ausente." },
  { tool: "atualizar_qualificacao", file: "meta_brain_tools.ts", effectClass: "EXTERNAL_EFFECT", description: "Orquestra resolveProductMatch/validateMatchedProduct/computeQualificationGaps + aciona rascunho/handoff quando pronto — classificado pelo pior caso." },
  { tool: "transferir_para_humano", file: "meta_brain_tools.ts", effectClass: "EXTERNAL_EFFECT", description: "Avalia handoff via handoff_detector.ts (nunca por decisão livre do LLM) e aciona requestQuoteReview quando legítimo." },
] as const;

/** Política por ambiente — PURE/READ sempre liberados; WRITE liberado só dentro do próprio projeto (garantido por environment_guard já ter resolvido um ambiente válido); EXTERNAL_EFFECT sempre precisa passar pelo gateway (nunca liberado "diretamente", mesmo em produção — é sempre redirecionado). */
export function isEffectClassAllowed(effectClass: ToolEffectClass, env: RuntimeEnvironment): boolean {
  if (env === "indeterminado") return effectClass === "PURE"; // fail-closed: só o que nunca tem I/O
  if (effectClass === "PURE" || effectClass === "READ") return true;
  if (effectClass === "WRITE") return env === "production" || env === "homologacao";
  // EXTERNAL_EFFECT: sempre "permitido" no sentido de que existe uma rota seria
  // (produção real OU simulação em homologação) — a decisão de QUAL rota é do
  // gateway, nunca desta função. Aqui só garantimos que não é indeterminado.
  return env === "production" || env === "homologacao";
}

export function findToolClassification(toolName: string): ToolClassificationEntry | null {
  return COMMERCIAL_TOOLS_REGISTRY.find((e) => e.tool === toolName) ?? null;
}

/**
 * Checagem determinística a ser chamada pelo futuro orquestrador do
 * cérebro ANTES de invocar qualquer ferramenta — nunca decidida pelo
 * próprio modelo. Lança (fail-closed) se a tool não está no registro ou
 * se a classe não é permitida no ambiente resolvido AGORA (nunca em
 * cache, mesmo padrão de `active_pilot_config.ts`).
 */
export function assertToolAllowedNow(toolName: string): ToolClassificationEntry {
  const entry = findToolClassification(toolName);
  if (!entry) {
    throw new Error(`BLOQUEADO: ferramenta "${toolName}" não está no registro de classificação — nunca executada sem classificação explícita.`);
  }
  const envBruto = resolveRuntimeEnvironment();
  // Achado real da Etapa 5AB (2026-10-23) — mesmo achado e mesmo padrão já
  // aplicado em `meta_identity_bridge.ts::resolveOrCreateIdentity` (Etapa
  // 5B): "erp-vrmarcas-cia-interna" é, por desenho, "indeterminado" para
  // `resolveRuntimeEnvironment` (que só conhece produção/
  // "erp-vrmarcas-homolog"/`demo-*`, nunca este projeto dedicado à Central
  // de Inteligência, criado bem depois). Sem este ajuste, TODA ferramenta
  // WRITE/EXTERNAL_EFFECT (`atualizar_qualificacao`, `transferir_para_humano`,
  // `saveTechnicalBriefing`...) era bloqueada SILENCIOSAMENTE (o catch em
  // `executeTool` devolve `ok:false` sem log nenhum) nesse projeto, mesmo
  // com Master autenticado e com `assertSimulacaoCentralAutorizada` já
  // tendo autorizado a chamada na porta de entrada. Nunca uma aceitação
  // genérica de "qualquer indeterminado" — só quando
  // `isHomologInternaAutorizado()` confirma especificamente este
  // `projectId` exato (ou seu gêmeo `demo-` sob o Firestore Emulator).
  const env: RuntimeEnvironment = envBruto === "indeterminado" && isHomologInternaAutorizado() ? "homologacao" : envBruto;
  if (!isEffectClassAllowed(entry.effectClass, env)) {
    throw new Error(`BLOQUEADO: ferramenta "${toolName}" (${entry.effectClass}) não é permitida no ambiente "${env}".`);
  }
  return entry;
}
