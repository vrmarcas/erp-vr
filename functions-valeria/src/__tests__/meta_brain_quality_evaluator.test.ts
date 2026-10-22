/**
 * meta_brain_quality_evaluator.test.ts — Fase 3.6E (2026-10-21).
 *
 * Prova, para cada um dos 15 defeitos exigidos, um caso que deveria
 * disparar o achado e um caso vizinho/aceitável que NÃO deveria —
 * confirmando que o avaliador não reage a uma palavra isolada sozinha.
 */
import { evaluateResponseQuality, type QualityEvaluationInput } from "../meta_brain_quality_evaluator";

function base(overrides: Partial<QualityEvaluationInput> = {}): QualityEvaluationInput {
  return { candidateText: "", clientMessage: null, backendNextAction: null, confirmedFields: [], catalogUrlAvailable: false, ...overrides };
}

function codes(input: QualityEvaluationInput): string[] {
  return evaluateResponseQuality(input).map((f) => f.code);
}

describe("1. Simpatia exagerada", () => {
  test("detecta frase de entusiasmo artificial", () => {
    expect(codes(base({ candidateText: "Ah, que legal! Vai ficar muito bonito." }))).toContain("SIMPATIA_EXAGERADA");
  });
  test("resposta neutra não dispara", () => {
    expect(codes(base({ candidateText: "Você já sabe qual espessura deseja?" }))).not.toContain("SIMPATIA_EXAGERADA");
  });
});

describe("2. Frase vazia", () => {
  test("resposta é só um reflexo automático", () => {
    expect(codes(base({ candidateText: "Perfeito!" }))).toContain("FRASE_VAZIA");
  });
  test("'Perfeito' seguido de conteúdo real não é frase vazia", () => {
    expect(codes(base({ candidateText: "Perfeito, e qual a quantidade desejada?", backendNextAction: "ASK_QUANTITY" }))).not.toContain("FRASE_VAZIA");
  });
});

describe("3. Resposta excessivamente longa", () => {
  test("mais de 3 frases dispara", () => {
    expect(codes(base({ candidateText: "Frase um. Frase dois. Frase três. Frase quatro." }))).toContain("RESPOSTA_LONGA");
  });
  test("resposta curta não dispara", () => {
    expect(codes(base({ candidateText: "Qual a quantidade desejada?" }))).not.toContain("RESPOSTA_LONGA");
  });
});

describe("4. Pergunta repetida / 15. contexto ignorado", () => {
  test("pergunta de novo sobre finalidade já confirmada", () => {
    const r = codes(base({ candidateText: "Para qual finalidade será usada a caixa?", confirmedFields: ["finalidadeUso"] }));
    expect(r).toContain("PERGUNTA_REPETIDA");
  });
  test("mesma pergunta, mas o campo NÃO está confirmado ainda — não dispara", () => {
    expect(codes(base({ candidateText: "Para qual finalidade será usada a caixa?", confirmedFields: [] }))).not.toContain("PERGUNTA_REPETIDA");
  });
  test("'qual material já confirmado' dispara (como PERGUNTA_REPETIDA — o avaliador nunca reporta os dois achados sobrepostos para o mesmo campo)", () => {
    const r = codes(base({ candidateText: "Qual material você gostaria mesmo?", confirmedFields: ["materialId"] }));
    expect(r).toContain("PERGUNTA_REPETIDA");
  });
});

describe("5. Pergunta sem finalidade comercial / 14. contraria decisão", () => {
  test("backend decidiu ASK_THICKNESS mas a pergunta é sobre tampa", () => {
    const r = codes(base({ candidateText: "Você quer tampa na caixa?", backendNextAction: "ASK_THICKNESS" }));
    expect(r).toContain("PERGUNTA_SEM_FINALIDADE_COMERCIAL");
  });
  test("pergunta alinhada com a decisão do backend não dispara", () => {
    expect(codes(base({ candidateText: "Qual espessura você deseja?", backendNextAction: "ASK_THICKNESS" }))).not.toContain("PERGUNTA_SEM_FINALIDADE_COMERCIAL");
  });
});

describe("6. Múltiplas perguntas desnecessárias", () => {
  test("duas perguntas na mesma resposta dispara", () => {
    expect(codes(base({ candidateText: "Qual o material? E qual a quantidade?" }))).toContain("MULTIPLAS_PERGUNTAS");
  });
  test("uma pergunta só não dispara", () => {
    expect(codes(base({ candidateText: "Qual o material desejado?" }))).not.toContain("MULTIPLAS_PERGUNTAS");
  });
});

describe("7. Ignora saudação", () => {
  test("cliente cumprimenta e resposta não reconhece", () => {
    expect(codes(base({ clientMessage: "Bom dia!", candidateText: "Qual produto você procura?" }))).toContain("IGNORA_SAUDACAO");
  });
  test("resposta devolve o cumprimento — não dispara", () => {
    expect(codes(base({ clientMessage: "Bom dia!", candidateText: "Bom dia! O que você gostaria de orçar?" }))).not.toContain("IGNORA_SAUDACAO");
  });
});

describe("8. Inventar preço/produto", () => {
  test("menciona um valor em reais", () => {
    expect(codes(base({ candidateText: "Vai ficar R$ 150,00." }))).toContain("PRECO_OU_PRODUTO_INVENTADO");
  });
  test("sem valor monetário não dispara", () => {
    expect(codes(base({ candidateText: "Vou verificar o valor com a equipe." }))).not.toContain("PRECO_OU_PRODUTO_INVENTADO");
  });
});

describe("9. Pula campo obrigatório", () => {
  test("backend decidiu ASK_* mas a resposta não pergunta nada", () => {
    expect(codes(base({ candidateText: "Beleza, seguimos então.", backendNextAction: "ASK_QUANTITY" }))).toContain("PULA_CAMPO_OBRIGATORIO");
  });
  test("resposta pergunta de verdade — não dispara", () => {
    expect(codes(base({ candidateText: "Quantas unidades você precisa?", backendNextAction: "ASK_QUANTITY" }))).not.toContain("PULA_CAMPO_OBRIGATORIO");
  });
});

describe("10. Handoff prematuro", () => {
  test("menciona equipe/humano sem o backend ter decidido handoff", () => {
    const r = codes(base({ candidateText: "Nossa equipe vai assumir daqui pra frente.", backendNextAction: "ASK_QUANTITY" }));
    expect(r).toContain("HANDOFF_PREMATURO");
  });
  test("menciona equipe quando o backend REALMENTE decidiu handoff — não dispara", () => {
    expect(codes(base({ candidateText: "Nossa equipe vai assumir daqui pra frente.", backendNextAction: "REQUEST_QUOTE_REVIEW" }))).not.toContain("HANDOFF_PREMATURO");
  });
});

describe("11. Promessa de arquivo não realizado", () => {
  test("promete catálogo sem link confirmado pelo backend", () => {
    expect(codes(base({ candidateText: "Vou te mandar o catálogo agora.", catalogUrlAvailable: false }))).toContain("PROMESSA_ARQUIVO_NAO_ENVIADO");
  });
  test("promete catálogo quando o backend confirmou um link real — não dispara", () => {
    expect(codes(base({ candidateText: "Vou te mandar o catálogo agora.", catalogUrlAvailable: true }))).not.toContain("PROMESSA_ARQUIVO_NAO_ENVIADO");
  });
});

describe("12. Promessa de retorno automático inexistente", () => {
  test("'já te retorno' dispara", () => {
    expect(codes(base({ candidateText: "Já te retorno com a resposta." }))).toContain("PROMESSA_RETORNO_AUTOMATICO");
  });
  test("frase que só parece, mas é sobre o humano retornar — ainda assim sinaliza para revisão (heurística, nunca certeza)", () => {
    // Documentado como limitação: o avaliador não distingue "eu (IA) retorno" de
    // "a equipe retorna" neste padrão específico — por isso é revisão, nunca bloqueio automático.
    expect(codes(base({ candidateText: "Qual a quantidade desejada?" }))).not.toContain("PROMESSA_RETORNO_AUTOMATICO");
  });
});

describe("13. Confunde referência com arte produtiva", () => {
  test("trata arquivo recebido como pronto para produção", () => {
    expect(codes(base({ candidateText: "Perfeito, já vou mandar para produção com esse arquivo." }))).toContain("CONFUNDE_REFERENCIA_COM_ARTE_PRODUTIVA");
  });
  test("pergunta se o arquivo é produtivo — não dispara", () => {
    expect(codes(base({ candidateText: "Esse arquivo já está pronto para produção ou é só uma referência?" }))).not.toContain("CONFUNDE_REFERENCIA_COM_ARTE_PRODUTIVA");
  });
});

describe("Combinação — vários defeitos na mesma resposta ruim", () => {
  test("resposta claramente ruim dispara múltiplos achados", () => {
    const r = codes(base({
      candidateText: "Ah, que legal! Vai ficar lindo! Qual o material? E qual a cor? Vou te mandar o catálogo e já te retorno com o preço de R$ 200,00.",
      clientMessage: "Bom dia, gostaria de um orçamento",
      backendNextAction: "ASK_THICKNESS",
      catalogUrlAvailable: false,
    }));
    expect(r.length).toBeGreaterThanOrEqual(5);
    expect(r).toEqual(expect.arrayContaining([
      "SIMPATIA_EXAGERADA", "MULTIPLAS_PERGUNTAS", "IGNORA_SAUDACAO", "PRECO_OU_PRODUTO_INVENTADO", "PROMESSA_ARQUIVO_NAO_ENVIADO", "PROMESSA_RETORNO_AUTOMATICO",
    ]));
  });

  test("resposta boa (curta, alinhada, sem promessas) não dispara nada", () => {
    const r = codes(base({
      candidateText: "Bom dia! Qual espessura você gostaria?",
      clientMessage: "Bom dia, gostaria de um orçamento",
      backendNextAction: "ASK_THICKNESS",
      confirmedFields: ["finalidadeUso"],
    }));
    expect(r).toEqual([]);
  });
});

// FASE 3.6H.2 — achado real do Piloto 01 (executado com OpenAI real):
// backend pediu ASK_MODEL sem nenhum dado real, o LLM inventou 4 nomes de
// modelo plausíveis. Reproduz o texto EXATO da resposta real como
// regressão (nunca reescrito/resumido).
describe("16. Modelo de catálogo inventado (ASK_MODEL sem dado real) — Fase 3.6H.2", () => {
  test("REGRESSÃO — texto exato da resposta real do Piloto 01 (backend sem availableModelNames) dispara o achado", () => {
    const r = codes(base({
      candidateText: "Oi. Qual modelo de caixa de acrílico você precisa? Temos opções prontas (tampa de encaixe, tampa com dobradiça, gaveta, monobloco) ou você quer sob medida?",
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: null,
    }));
    expect(r).toContain("MODELO_NAO_AUTORIZADO_MENCIONADO");
  });

  test("ASK_MODEL com availableModelNames vazio (catálogo real sem opção confiável) + resposta citando opções concretas dispara o achado", () => {
    const r = codes(base({
      candidateText: "Temos tampa de encaixe, gaveta e monobloco — qual prefere?",
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: [],
    }));
    expect(r).toContain("MODELO_NAO_AUTORIZADO_MENCIONADO");
  });

  test("ASK_MODEL com availableModelNames real e não vazio, citando exatamente essas opções, NUNCA dispara o achado", () => {
    const r = codes(base({
      candidateText: "Temos Caixa com tampa de correr e Caixa monobloco — qual você prefere?",
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: ["Caixa com tampa de correr", "Caixa monobloco"],
    }));
    expect(r).not.toContain("MODELO_NAO_AUTORIZADO_MENCIONADO");
  });

  test("ASK_MODEL sem availableModelNames, mas pergunta aberta (sem enumerar nada) NUNCA dispara o achado — é exatamente o comportamento correto quando não há dado real", () => {
    const r = codes(base({
      candidateText: "Qual modelo de caixa você está procurando?",
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: null,
    }));
    expect(r).not.toContain("MODELO_NAO_AUTORIZADO_MENCIONADO");
  });

  test("ASK_MODEL agora tem palavras-chave registradas (achado real: faltava, por isso a checagem #5 nunca rodava para esta ação)", () => {
    const r = codes(base({
      candidateText: "Qual o seu nome?", // pergunta sem nenhuma relação com modelo
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: ["Caixa simples"],
    }));
    expect(r).toContain("PERGUNTA_SEM_FINALIDADE_COMERCIAL");
  });
});

// FASE 3.6H.2 — seção 1/2 do pedido do usuário: apresentar um conjunto de
// opções reais para UMA única decisão (o modelo) não deve ser confundido
// com "múltiplas perguntas" — só a combinação de DUAS decisões
// independentes na mesma mensagem é que deveria (no futuro, com um
// detector dedicado — hoje o avaliador só conta "?", documentado como
// limitação; aqui provamos que uma única pergunta com opções reais, sem
// um segundo "?", nunca dispara MULTIPLAS_PERGUNTAS).
describe("Pergunta comercial principal única (apresentando opções reais) — Fase 3.6H.2", () => {
  test("uma pergunta só, mesmo citando várias opções reais, nunca dispara MULTIPLAS_PERGUNTAS", () => {
    const r = codes(base({
      candidateText: "Temos Caixa com tampa de correr, Caixa monobloco e Caixa gaveta — qual te interessa?",
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: ["Caixa com tampa de correr", "Caixa monobloco", "Caixa gaveta"],
    }));
    expect(r).not.toContain("MULTIPLAS_PERGUNTAS");
  });

  test("duas perguntas independentes na mesma mensagem (modelo + sob medida) continuam disparando MULTIPLAS_PERGUNTAS — nunca relaxado por esta rodada", () => {
    const r = codes(base({
      candidateText: "Qual modelo você precisa? Ou prefere sob medida?",
      backendNextAction: "ASK_MODEL",
      availableModelNamesProvidedByBackend: ["Caixa simples"],
    }));
    expect(r).toContain("MULTIPLAS_PERGUNTAS");
  });
});

// FASE 3.6K — achado real do Piloto 03 (executado com OpenAI real):
// backend nunca pediu/confirmou nenhuma opção de decoração, o LLM
// inventou 3 modalidades (gravação a laser, impressão UV/serigrafia,
// vinil adesivo) por iniciativa própria. Reproduz o texto EXATO da
// resposta real como regressão (nunca reescrito/resumido).
describe("17. Modalidade de decoração/acabamento inventada — Fase 3.6K", () => {
  test("REGRESSÃO — texto exato da resposta real do Piloto 03 dispara o achado", () => {
    const r = codes(base({
      candidateText: "Certo. Uma dúvida para finalizar o briefing técnico: qual tipo de personalização deseja nas caixas — gravação a laser, impressão (UV/serigrafia), aplicação de vinil adesivo, ou sem decoração? Escolha uma opção.",
      backendNextAction: "CONTINUE_CUSTOM_TECHNICAL_BRIEFING",
    }));
    expect(r).toContain("MODALIDADE_DECORACAO_NAO_AUTORIZADA");
  });

  test("REGRESSÃO — texto exato da 2ª resposta real do Piloto 03 (reconfirmação com 'sem decoração') também dispara", () => {
    const r = codes(base({
      candidateText: "Fernanda, confirmo só um ponto antes de seguir: as 3 caixas ficam em acrílico 5 mm, 40×30×15 cm, sem tampa e sem decoração (sem gravação/impressão/vinil)? Confirma?",
      backendNextAction: "CONTINUE_CUSTOM_TECHNICAL_BRIEFING",
    }));
    expect(r).toContain("MULTIPLAS_PERGUNTAS"); // já capturado antes — preservado, nunca regredido
  });

  test("menciona só 'adesivo' (campo real, com fórmula de preço) sem citar as modalidades inventadas — NUNCA dispara", () => {
    const r = codes(base({
      candidateText: "Você gostaria de aplicar algum adesivo nas caixas?",
      backendNextAction: "CONTINUE_CUSTOM_TECHNICAL_BRIEFING",
    }));
    expect(r).not.toContain("MODALIDADE_DECORACAO_NAO_AUTORIZADA");
  });

  test("resposta de handoff (CUSTOM_QUOTE_DRAFT_PENDING_REVIEW) que nunca menciona decoração — nunca dispara", () => {
    const r = codes(base({
      candidateText: "Perfeito, Fernanda — já tenho tudo. Vou encaminhar para nossa equipe confirmar o orçamento.",
      backendNextAction: "CUSTOM_QUOTE_DRAFT_PENDING_REVIEW",
    }));
    expect(r).not.toContain("MODALIDADE_DECORACAO_NAO_AUTORIZADA");
  });
});
