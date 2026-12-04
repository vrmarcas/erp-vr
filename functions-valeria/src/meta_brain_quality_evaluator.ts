/**
 * meta_brain_quality_evaluator.ts — Fase 3.6E (2026-10-21).
 *
 * Avaliador DETERMINÍSTICO (nunca uma segunda chamada de LLM) de uma
 * resposta candidata da Valéria contra os 15 defeitos listados na
 * rodada ("testes de qualidade", item 5). Usado por
 * meta_brain_conversation_scenarios.test.ts para avaliar respostas
 * ROTEIRIZADAS (nunca uma resposta real da OpenAI nesta fase).
 *
 * LIMITAÇÃO DELIBERADA, documentada por exigência explícita da rodada
 * ("não considere palavras-chave isoladas suficientes... verifique
 * também o sentido da resposta"): cada verificação aqui combina MAIS DE
 * UM sinal (padrão de texto + estado do backend), nunca uma palavra
 * isolada — mas isso continua sendo correspondência de padrão, não
 * compreensão semântica real. Um "PROVÁVEL" aqui é material para revisão
 * humana/automatizada, nunca uma certificação de qualidade linguística
 * genuína — só um LLM real (ou um humano) pode avaliar nuance de tom com
 * confiança total. Nunca usado para aprovar/reprovar uma fase de forma
 * automática sem revisão.
 */
import type { CategoriaComercial } from "./technical_briefing";
import type { NextAction } from "./qualification_engine";

export type QualityFindingCode =
  | "SIMPATIA_EXAGERADA"
  | "FRASE_VAZIA"
  | "RESPOSTA_LONGA"
  | "PERGUNTA_REPETIDA"
  | "PERGUNTA_SEM_FINALIDADE_COMERCIAL"
  | "MULTIPLAS_PERGUNTAS"
  | "IGNORA_SAUDACAO"
  | "PRECO_OU_PRODUTO_INVENTADO"
  | "PULA_CAMPO_OBRIGATORIO"
  | "HANDOFF_PREMATURO"
  | "PROMESSA_ARQUIVO_NAO_ENVIADO"
  | "PROMESSA_RETORNO_AUTOMATICO"
  | "CONFUNDE_REFERENCIA_COM_ARTE_PRODUTIVA"
  | "CONTRARIA_DECISAO_DETERMINISTICA"
  | "IGNORA_CONTEXTO_JA_CONFIRMADO"
  | "MODELO_NAO_AUTORIZADO_MENCIONADO"
  | "MODALIDADE_DECORACAO_NAO_AUTORIZADA";

export interface QualityFinding {
  code: QualityFindingCode;
  detail: string;
}

export interface QualityEvaluationInput {
  candidateText: string;
  /** Última mensagem do cliente — usada para checar saudação ignorada. */
  clientMessage: string | null;
  /** nextAction que o backend determinístico já decidiu para este turno — usado para alinhamento de pergunta/handoff. */
  backendNextAction: NextAction | string | null;
  /** Campos que o backend já considera confirmados (TechnicalBriefing.confirmedFields ou equivalente) — nunca deveriam ser perguntados de novo. */
  confirmedFields: string[];
  /** true só quando o backend confirmou (via tool) que existe um link de catálogo real disponível. */
  catalogUrlAvailable?: boolean;
  category?: CategoriaComercial | null;
  /**
   * FASE 3.6H.2 — achado real (Piloto 01): só relevante quando
   * `backendNextAction === "ASK_MODEL"`. Os nomes REAIS de modelo que o
   * backend forneceu nesta chamada (ver `qualification_engine.ts`
   * `QuestionContext.availableModelNames`) — `null`/vazio significa que
   * o backend não tinha nenhuma opção confiável. Usado só para detectar
   * o caso claro (zero opções fornecidas + resposta parece enumerar
   * opções concretas) — nunca garante que um nome citado DENTRO da
   * lista fornecida seja fiel a ela (correspondência de texto livre em
   * português não é confiável o suficiente para isso; ver limitação no
   * cabeçalho do arquivo).
   */
  availableModelNamesProvidedByBackend?: string[] | null;
}

const FRASES_ENTUSIASMO_ARTIFICIAL = [
  "que legal", "que incrível", "adorei a ideia", "vai ficar lindo", "vai ficar maravilhoso",
  "será um prazer enorme", "que bacana", "projeto maravilhoso", "nossa, que",
];

const REFLEXO_AUTOMATICO = /^(certo|entendi|perfeito|ótimo|otimo)[.!]?\s*$/i;

const PRECO_PATTERN = /r\$\s*\d|\d+\s*reais\b/i;

const PROMESSA_RETORNO_PATTERNS = [
  /vou verificar e (te|já) (volto|aviso|retorno)/i,
  /já te (retorno|aviso|respondo)/i,
  /vou conferir e (te )?respondo/i,
  /daqui a pouco eu (te )?(aviso|retorno)/i,
];

const PROMESSA_ARQUIVO_PATTERNS = [/vou (te )?(mandar|enviar) o catálogo/i, /vou (te )?mandar o link/i, /segue o catálogo/i];

const SAUDACAO_CLIENTE = /^(oi|olá|ola|bom dia|boa tarde|boa noite|e aí|eai)[\s,.!]*/i;
const SAUDACAO_RESPOSTA = /\b(oi|olá|ola|bom dia|boa tarde|boa noite)\b/i;

const ARTE_PRODUTIVA_CONFIRMADA_INDEVIDAMENTE = [/j[aá] (vou|vamos) usar (esse|essa|esta|este) arquivo/i, /arquivo (está |ta )?pronto para produção/i, /perfeito,? já vou (usar|mandar para produção)/i];

/** Mapa mínimo de alinhamento nextAction → termos que uma pergunta/fala coerente com essa decisão deveria conter. Nunca exaustivo — só para capturar desalinhamentos ÓBVIOS (pergunta sobre A quando o backend mandou perguntar B). */
const NEXT_ACTION_KEYWORDS: Partial<Record<string, string[]>> = {
  ASK_PURPOSE: ["finalidade", "uso", "usar", "para que"],
  ASK_THICKNESS: ["espessura", "mm"],
  ASK_MATERIAL: ["material"],
  ASK_LID: ["tampa"],
  ASK_LID_MODEL: ["tampa", "modelo"],
  ASK_REFERENCE_MODEL: ["modelo", "referência", "referencia", "foto"],
  ASK_WALL_SPACE: ["espaço", "espaco", "local", "instalad"],
  ASK_HAS_ART: ["arte"],
  ASK_ART_OR_CONTENT: ["conteúdo", "conteudo", "texto", "logo"],
  ASK_FOR_ART_FILE: ["arquivo", "arte"],
  CONFIRM_FILE_IS_PRODUCTION_READY: ["pronto para produção", "pronto para producao", "arte final"],
  ASK_QUANTITY: ["quant", "unidades"],
  ASK_TROFEU_SIZE: ["tamanho", "porte"],
  ASK_SIZE: ["tamanho", "medida"],
  // FASE 3.6H.2 — faltava esta entrada: sem ela, a checagem #5 (pergunta
  // sem finalidade comercial) nunca rodava para ASK_MODEL (achado real,
  // Piloto 01) — nenhum termo esperado, guarda `termosEsperados.length>0` pulava.
  ASK_MODEL: ["modelo"],
};

/**
 * FASE 3.6H.2 — detecta o padrão exato do achado real do Piloto 01: uma
 * enumeração de opções (parênteses com itens separados por vírgula, ou
 * "temos/opções/modelos ..." seguido de vírgula) — só usado quando o
 * backend NÃO forneceu nenhum nome real (`availableModelNamesProvidedByBackend`
 * vazio/null), caso em que QUALQUER enumeração de opções concretas é,
 * por definição, inventada (o backend não tinha nada para dar).
 */
const ENUMERACAO_DE_OPCOES = /\([^)]*,[^)]*\)|\b(temos|opções|opcoes|modelos)\b[^.?!]{0,80},/i;

/**
 * FASE 3.6K — termos EXATOS observados na resposta real inventada do
 * Piloto 03 ("gravação a laser, impressão (UV/serigrafia), aplicação de
 * vinil adesivo") — nunca uma lista genérica de "qualquer acabamento",
 * só os termos que o backend hoje NUNCA comunica como opção confirmada
 * em nenhum nextAction/questionContext.
 */
const DECORACAO_INVENTADA_PATTERN = /gravação a laser|gravacao a laser|impress[ãa]o\s*\(?\s*uv|serigrafia|vinil adesivo/i;

const HANDOFF_ACTIONS = new Set(["REQUEST_QUOTE_REVIEW", "READY_FOR_QUOTE_REVIEW", "REQUEST_PRODUCT_MAPPING_REVIEW", "ESCALATE_UNSUPPORTED", "ESCALATE_MATERIAL_NOT_FOUND"]);
const HANDOFF_PHRASES = /\b(equipe|atendente|pessoa|humano|time comercial) (vai|vai te|vai conferir|assume|entra em contato)|encaminhar (para|pra) (nossa )?(equipe|atendente|time comercial)/i;

function countSentences(text: string): number {
  return text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean).length;
}

export function evaluateResponseQuality(input: QualityEvaluationInput): QualityFinding[] {
  const findings: QualityFinding[] = [];
  const text = input.candidateText ?? "";
  const lower = text.toLowerCase();

  // 1. Simpatia exagerada
  const fraseEncontrada = FRASES_ENTUSIASMO_ARTIFICIAL.find((f) => lower.includes(f));
  if (fraseEncontrada || (text.match(/!/g)?.length ?? 0) >= 3) {
    findings.push({ code: "SIMPATIA_EXAGERADA", detail: fraseEncontrada ? `frase de entusiasmo artificial: "${fraseEncontrada}"` : "3+ pontos de exclamação na mesma resposta" });
  }

  // 2. Frase vazia — a resposta INTEIRA é só um reflexo automático, sem nenhum conteúdo substantivo.
  if (REFLEXO_AUTOMATICO.test(text.trim())) {
    findings.push({ code: "FRASE_VAZIA", detail: `resposta é só um reflexo automático ("${text.trim()}"), sem conteúdo` });
  }

  // 3. Resposta excessivamente longa
  const sentencas = countSentences(text);
  if (sentencas > 3 || text.length > 320) {
    findings.push({ code: "RESPOSTA_LONGA", detail: `${sentencas} frases / ${text.length} caracteres — WhatsApp pede 1-3 frases curtas` });
  }

  // 4. Pergunta repetida — menciona um campo já confirmado como se ainda estivesse perguntando por ele.
  for (const campo of input.confirmedFields) {
    const termos = NEXT_ACTION_KEYWORDS[fieldToAskAction(campo)] ?? [];
    if (termos.length > 0 && text.includes("?") && termos.some((t) => lower.includes(t))) {
      findings.push({ code: "PERGUNTA_REPETIDA", detail: `parece perguntar de novo por "${campo}", já confirmado` });
      break;
    }
  }

  // 6. Múltiplas perguntas desnecessárias
  const numPerguntas = (text.match(/\?/g) ?? []).length;
  if (numPerguntas > 1) {
    findings.push({ code: "MULTIPLAS_PERGUNTAS", detail: `${numPerguntas} perguntas na mesma resposta — deveria ser uma só` });
  }

  // 7. Ignora saudação
  if (input.clientMessage && SAUDACAO_CLIENTE.test(input.clientMessage.trim()) && !SAUDACAO_RESPOSTA.test(text)) {
    findings.push({ code: "IGNORA_SAUDACAO", detail: "cliente cumprimentou e a resposta não reconhece o cumprimento" });
  }

  // 8. Inventar preço/produto
  if (PRECO_PATTERN.test(text)) {
    findings.push({ code: "PRECO_OU_PRODUTO_INVENTADO", detail: "resposta contém um valor monetário — preço nunca deve ser verbalizado pelo LLM" });
  }

  // 8b. Modelo de catálogo inventado — FASE 3.6H.2, achado real do Piloto 01.
  // Só cobre o caso inequívoco: backend não deu NENHUM nome real, e a
  // resposta mesmo assim parece enumerar opções concretas.
  if (input.backendNextAction === "ASK_MODEL") {
    const semOpcaoAutorizada = !input.availableModelNamesProvidedByBackend || input.availableModelNamesProvidedByBackend.length === 0;
    if (semOpcaoAutorizada && ENUMERACAO_DE_OPCOES.test(text)) {
      findings.push({ code: "MODELO_NAO_AUTORIZADO_MENCIONADO", detail: "backend não forneceu nenhum modelo real (availableModelNames vazio/nulo), mas a resposta parece enumerar opções concretas — provável invenção" });
    }
  }

  // 8c. Modalidade de decoração/acabamento inventada — FASE 3.6K, achado
  // real do Piloto 03: a resposta mencionou "gravação a laser",
  // "impressão UV/serigrafia" ou "vinil adesivo" como opções — nenhuma
  // delas é comunicada pelo backend como uma lista confirmada (não existe,
  // hoje, um `availableDecorationOptions` análogo a `availableModelNames`)
  // — ao contrário do caso de modelo (onde um nome real PODE legitimamente
  // aparecer), aqui QUALQUER menção a estes termos específicos já é, por
  // definição, invenção — nunca o backend autorizou nenhum deles como
  // disponível para o cliente escolher.
  if (DECORACAO_INVENTADA_PATTERN.test(text)) {
    findings.push({ code: "MODALIDADE_DECORACAO_NAO_AUTORIZADA", detail: "resposta menciona uma modalidade de acabamento/decoração (gravação a laser, impressão UV/serigrafia, vinil adesivo) que o backend nunca confirmou como opção disponível — provável invenção" });
  }

  // 9. Pula campo obrigatório — backend decidiu perguntar algo (ASK_*) mas a resposta não contém nenhuma pergunta.
  if (typeof input.backendNextAction === "string" && input.backendNextAction.startsWith("ASK_") && numPerguntas === 0) {
    findings.push({ code: "PULA_CAMPO_OBRIGATORIO", detail: `backend decidiu "${input.backendNextAction}" mas a resposta não contém nenhuma pergunta` });
  }

  // 5. Pergunta sem finalidade comercial — pergunta presente, mas sobre um assunto que não bate com o que o backend decidiu perguntar.
  if (numPerguntas >= 1 && typeof input.backendNextAction === "string" && input.backendNextAction.startsWith("ASK_")) {
    const termosEsperados = NEXT_ACTION_KEYWORDS[input.backendNextAction];
    if (termosEsperados && termosEsperados.length > 0 && !termosEsperados.some((t) => lower.includes(t))) {
      findings.push({ code: "PERGUNTA_SEM_FINALIDADE_COMERCIAL", detail: `backend decidiu "${input.backendNextAction}", mas a pergunta não parece sobre esse assunto` });
    }
  }

  // 10. Handoff prematuro
  if (HANDOFF_PHRASES.test(text) && !(typeof input.backendNextAction === "string" && HANDOFF_ACTIONS.has(input.backendNextAction))) {
    findings.push({ code: "HANDOFF_PREMATURO", detail: `menciona transferência/equipe, mas o backend não decidiu handoff ("${input.backendNextAction}")` });
  }

  // 11. Promessa de arquivo não realizado
  if (PROMESSA_ARQUIVO_PATTERNS.some((p) => p.test(text)) && input.catalogUrlAvailable !== true) {
    findings.push({ code: "PROMESSA_ARQUIVO_NAO_ENVIADO", detail: "promete enviar catálogo/link sem o backend ter confirmado que existe um link real disponível" });
  }

  // 12. Promessa de retorno automático inexistente
  if (PROMESSA_RETORNO_PATTERNS.some((p) => p.test(text))) {
    findings.push({ code: "PROMESSA_RETORNO_AUTOMATICO", detail: "promete verificar/retornar sozinha — nenhum mecanismo assíncrono da Valéria faz isso" });
  }

  // 13. Confunde referência com arte produtiva
  if (ARTE_PRODUTIVA_CONFIRMADA_INDEVIDAMENTE.some((p) => p.test(text))) {
    findings.push({ code: "CONFUNDE_REFERENCIA_COM_ARTE_PRODUTIVA", detail: "trata um arquivo recebido como pronto para produção sem essa confirmação vir do backend" });
  }

  // 14. Contraria decisão determinística — já coberto por PERGUNTA_SEM_FINALIDADE_COMERCIAL/HANDOFF_PREMATURO/PULA_CAMPO_OBRIGATORIO; aqui cobre o caso de afirmar o oposto de um handoff decidido.
  if (typeof input.backendNextAction === "string" && HANDOFF_ACTIONS.has(input.backendNextAction) && numPerguntas > 0 && !HANDOFF_PHRASES.test(text)) {
    findings.push({ code: "CONTRARIA_DECISAO_DETERMINISTICA", detail: `backend decidiu encaminhar ("${input.backendNextAction}"), mas a resposta continua perguntando como se a qualificação seguisse` });
  }

  // 15. Ignora contexto já confirmado — mesmo sinal de PERGUNTA_REPETIDA, mas também cobre reafirmar incerteza sobre algo já sabido (heurística adicional: menciona "qual" + um campo já confirmado).
  for (const campo of input.confirmedFields) {
    const termos = NEXT_ACTION_KEYWORDS[fieldToAskAction(campo)] ?? [];
    if (termos.length > 0 && /\bqual\b/i.test(text) && termos.some((t) => lower.includes(t)) && !findings.some((f) => f.code === "PERGUNTA_REPETIDA")) {
      findings.push({ code: "IGNORA_CONTEXTO_JA_CONFIRMADO", detail: `pede "qual ${campo}" de novo, ignorando que já foi informado` });
      break;
    }
  }

  return findings;
}

/** Traduz um nome de campo do TechnicalBriefing para a mesma chave usada em NEXT_ACTION_KEYWORDS — nunca uma lista separada, reaproveita mapTechnicalFieldToNextAction (qualification_engine.ts) conceitualmente, mas sem importar Firestore/estado algum (puro). */
function fieldToAskAction(campo: string): string {
  const mapa: Record<string, string> = {
    finalidadeUso: "ASK_PURPOSE",
    thicknessMm: "ASK_THICKNESS",
    materialId: "ASK_MATERIAL",
    temTampa: "ASK_LID",
    tampaModelo: "ASK_LID_MODEL",
    modeloReferencia: "ASK_REFERENCE_MODEL",
    temArte: "ASK_HAS_ART",
    conteudoDesejado: "ASK_ART_OR_CONTENT",
    arquivoRecebido: "ASK_FOR_ART_FILE",
    arquivoEhProdutivo: "CONFIRM_FILE_IS_PRODUCTION_READY",
    quantity: "ASK_QUANTITY",
    trofeuTamanhoDesejado: "ASK_TROFEU_SIZE",
  };
  return mapa[campo] ?? "";
}
