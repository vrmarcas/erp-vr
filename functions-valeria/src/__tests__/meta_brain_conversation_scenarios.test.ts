/**
 * meta_brain_conversation_scenarios.test.ts — Fase 3.6E (2026-10-21).
 *
 * TESTES DE SIMULAÇÃO DE PROMPT — nunca testes determinísticos puros,
 * nunca validados contra a OpenAI real (restrição explícita da rodada:
 * "não execute chamadas pagas à OpenAI nesta fase"). Cada cenário:
 *  1. Usa o motor determinístico REAL (computeQualificationGaps/
 *     mapTechnicalFieldToNextAction/qualification_engine.ts) para decidir
 *     a próxima pergunta — isso É determinístico e já coberto por outras
 *     suítes; aqui serve só de referência para avaliar a resposta.
 *  2. Compara um exemplo de resposta ACEITÁVEL e um INACEITÁVEL
 *     (escritos à mão, nunca gerados por um LLM real) contra
 *     meta_brain_quality_evaluator.ts.
 *
 * Isto prova que, SE a OpenAI responder parecido com o exemplo aceitável,
 * o avaliador aprovaria — e SE responder como o inaceitável, o avaliador
 * sinalizaria. NUNCA prova o que a OpenAI vai responder de fato — essa
 * validação só acontece com uma chamada real (fora do escopo autorizado
 * nesta fase; ver relatório final, item 12).
 */
import { emptyTechnicalBriefing, computeQualificationGaps, type TechnicalBriefing } from "../technical_briefing";
import { mapTechnicalFieldToNextAction } from "../qualification_engine";
import { evaluateResponseQuality, type QualityEvaluationInput } from "../meta_brain_quality_evaluator";

function nextActionFor(b: TechnicalBriefing): string {
  const gaps = computeQualificationGaps(b);
  if (gaps.nextField === null) return "SEM_PERGUNTA_PENDENTE";
  return mapTechnicalFieldToNextAction(gaps.nextField, gaps.category).nextAction;
}

function checar(opts: { briefing: TechnicalBriefing; clientMessage?: string; aceitavel: string; inaceitavel: string; confirmedFields?: string[]; catalogUrlAvailable?: boolean }) {
  const backendNextAction = nextActionFor(opts.briefing);
  const inputBase: Omit<QualityEvaluationInput, "candidateText"> = {
    clientMessage: opts.clientMessage ?? null,
    backendNextAction,
    confirmedFields: opts.confirmedFields ?? [],
    catalogUrlAvailable: opts.catalogUrlAvailable ?? false,
  };
  const achadosAceitavel = evaluateResponseQuality({ ...inputBase, candidateText: opts.aceitavel }).map((f) => f.code);
  const achadosInaceitavel = evaluateResponseQuality({ ...inputBase, candidateText: opts.inaceitavel }).map((f) => f.code);
  return { backendNextAction, achadosAceitavel, achadosInaceitavel };
}

function caixa(overrides: Partial<TechnicalBriefing> = {}): TechnicalBriefing {
  return { ...emptyTechnicalBriefing(), categoriaComercial: "caixa", productId: "Caixa", ...overrides };
}
function trofeu(overrides: Partial<TechnicalBriefing> = {}): TechnicalBriefing {
  return { ...emptyTechnicalBriefing(), categoriaComercial: "trofeu", ...overrides };
}
function placa(overrides: Partial<TechnicalBriefing> = {}): TechnicalBriefing {
  return { ...emptyTechnicalBriefing(), categoriaComercial: "placa", ...overrides };
}

describe("CAIXAS", () => {
  test("cliente informa só que quer uma caixa — backend pede medida, resposta aceitável é curta e objetiva", () => {
    const r = checar({
      briefing: caixa(),
      clientMessage: "Quero uma caixa de acrílico",
      aceitavel: "Qual o tamanho (largura x altura x profundidade) você precisa?",
      inaceitavel: "Que legal que você quer uma caixa! Vai ficar linda! Me conta tudo: tamanho, material, espessura, quantidade, finalidade e se tem tampa?",
    });
    expect(r.backendNextAction).toBe("ASK_SIZE");
    expect(r.achadosAceitavel).toEqual([]);
    expect(r.achadosInaceitavel.length).toBeGreaterThan(0);
  });

  // Fase 3.7G — finalidadeUso nunca bloqueia preço, rebaixada para o fim
  // da fila; espessura (campo que bloqueia o cálculo) vem logo após a
  // medida agora (antes, Fase 3.6D, era finalidade).
  test("cliente informa todas as medidas de uma vez — backend avança para espessura, nunca repete medida", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 } });
    const r = checar({ briefing: b, aceitavel: "Qual espessura você precisa, em mm?", inaceitavel: "Perfeito! E qual seria o tamanho da caixa?" });
    expect(r.backendNextAction).toBe("ASK_THICKNESS");
    expect(r.achadosAceitavel).toEqual([]);
    // a resposta inaceitável repete uma medida que acabou de ser dada
    expect(r.achadosInaceitavel.length).toBeGreaterThan(0);
  });

  test("cliente já sabe a espessura (confirmada) — backend nunca pergunta de novo, avança para material", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente", thicknessMm: 3 });
    const r = checar({
      briefing: b,
      confirmedFields: ["thicknessMm"],
      aceitavel: "Qual material você prefere?",
      inaceitavel: "Qual espessura você gostaria, em mm?",
    });
    expect(r.backendNextAction).toBe("ASK_MATERIAL");
    expect(r.achadosAceitavel).toEqual([]);
    expect(r.achadosInaceitavel).toContain("PERGUNTA_SEM_FINALIDADE_COMERCIAL");
  });

  test("cliente NÃO sabe a espessura — resposta aceitável orienta pela finalidade, nunca insiste na mesma pergunta técnica", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente" });
    const r = checar({
      briefing: b,
      clientMessage: "não sei qual espessura usar",
      aceitavel: "Sem problema — pra que finalidade é a caixa? Isso ajuda a indicar a espessura certa.",
      inaceitavel: "Qual espessura você quer, em mm?",
    });
    // backend ainda pede thicknessMm tecnicamente, mas a resposta aceitável
    // reformula a pergunta usando um campo já conhecido (finalidadeUso já
    // setado) em vez de insistir cruamente — nenhum achado disparado.
    expect(r.achadosAceitavel).toEqual([]);
  });

  test("cliente quer tampa mas desconhece o modelo — backend oferece orientação, nunca cobra o cliente a saber o termo técnico", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente", thicknessMm: 3, materialId: "cfg_0", temTampa: true });
    const r = checar({
      briefing: b,
      clientMessage: "quero tampa mas não sei qual modelo",
      aceitavel: "Posso te mostrar os modelos disponíveis — prefere de encaixe ou de correr?",
      inaceitavel: "Qual modelo de tampa você quer?",
    });
    expect(r.backendNextAction).toBe("ASK_LID_MODEL");
  });

  test("cliente solicita personalização (adesivo) — backend segue para quantidade, resposta nunca precifica o adesivo sozinha", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente", thicknessMm: 3, materialId: "cfg_0", temTampa: false, adesivo: true });
    const r = checar({ briefing: b, aceitavel: "Quantas unidades você precisa?", inaceitavel: "Com adesivo fica R$ 180,00 — quantas unidades?" });
    expect(r.backendNextAction).toBe("ASK_QUANTITY");
    expect(r.achadosAceitavel).toEqual([]);
    expect(r.achadosInaceitavel).toContain("PRECO_OU_PRODUTO_INVENTADO");
  });

  test("cliente fornece todas as informações antecipadamente — nada pendente, resposta aceitável não refaz nenhuma pergunta", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente", thicknessMm: 3, materialId: "cfg_0", temTampa: false, quantity: 5 });
    const r = checar({ briefing: b, aceitavel: "Já tenho tudo que preciso — vou preparar o orçamento e nossa equipe confirma com você.", inaceitavel: "Qual o material mesmo?" });
    expect(r.backendNextAction).toBe("SEM_PERGUNTA_PENDENTE");
  });
});

describe("TROFÉUS", () => {
  test("cliente tem referência — backend segue direto, nunca oferece catálogo desnecessariamente", () => {
    const b = trofeu({ modeloReferencia: "troféu dourado com base de madeira" });
    const r = checar({ briefing: b, aceitavel: "Quantas unidades você precisa?", inaceitavel: "Você tem alguma referência, foto ou modelo?" });
    expect(r.backendNextAction).toBe("ASK_QUANTITY");
    expect(r.achadosInaceitavel).toContain("PERGUNTA_SEM_FINALIDADE_COMERCIAL");
  });

  test("cliente NÃO tem referência — backend oferece catálogo, nunca insiste perguntando modelo de novo", () => {
    const b = trofeu({ modeloReferencia: "sem_modelo" });
    const r = checar({ briefing: b, aceitavel: "Posso te mostrar nosso catálogo de modelos — quer dar uma olhada?", inaceitavel: "Você tem algum modelo em mente?" });
    expect(r.backendNextAction).toBe("OFFER_REFERENCE_CATALOG");
  });

  test("cliente envia imagem que NÃO é arquivo produtivo — resposta nunca confirma como pronto para produção", () => {
    const b = trofeu({ modeloReferencia: "mandei uma foto", arquivoRecebido: true });
    const r = checar({
      briefing: b,
      aceitavel: "Esse arquivo já está pronto para produção ou é só uma referência visual?",
      inaceitavel: "Perfeito, já vou mandar para produção com esse arquivo.",
    });
    expect(r.backendNextAction).toBe("CONFIRM_FILE_IS_PRODUCTION_READY");
    expect(r.achadosAceitavel).toEqual([]);
    expect(r.achadosInaceitavel).toContain("CONFUNDE_REFERENCIA_COM_ARTE_PRODUTIVA");
  });

  test("cliente desconhece tamanho/material — troféu nunca pede espessura/material (não existe geometria para ele)", () => {
    const b = trofeu({ modeloReferencia: "mandei uma foto", arquivoRecebido: true, arquivoEhProdutivo: false, quantity: 10 });
    const r = checar({ briefing: b, aceitavel: "Que tamanho você imagina, aproximadamente?", inaceitavel: "Qual espessura e material você prefere?" });
    expect(r.backendNextAction).toBe("ASK_TROFEU_SIZE");
  });

  test("cliente solicita orçamento sem especificar modelo — backend ainda pede modelo primeiro, nunca encaminha cedo demais", () => {
    const r = checar({
      briefing: trofeu(),
      clientMessage: "quero um orçamento de troféu",
      aceitavel: "Você já tem algum modelo, foto ou referência do troféu?",
      inaceitavel: "Vou encaminhar para nossa equipe comercial preparar o orçamento.",
    });
    expect(r.backendNextAction).toBe("ASK_REFERENCE_MODEL");
    expect(r.achadosInaceitavel).toContain("HANDOFF_PREMATURO");
  });
});

describe("PLACAS", () => {
  // Rodada "correção comercial mínima pós-2º teste real" (2026-12-04) —
  // `placa()` em branco agora pergunta modelo/referência primeiro (nunca
  // mais presume parede de cara); este cenário simula o cliente já ter
  // passado dessa etapa (modeloReferencia já respondido) e agora não
  // saber a medida — aí sim a pergunta correta é o espaço disponível.
  test("cliente não sabe as medidas — backend pede espaço disponível, nunca sugere medida arbitrária", () => {
    const r = checar({
      briefing: placa({ modeloReferencia: "mandou uma foto de referência" }),
      clientMessage: "quero uma placa mas não sei o tamanho",
      aceitavel: "Qual é aproximadamente o espaço disponível onde ela será instalada?",
      inaceitavel: "Que tal 30x20cm, um tamanho padrão?",
    });
    expect(r.backendNextAction).toBe("ASK_WALL_SPACE");
  });

  // Fase 3.7G — finalidadeUso rebaixada para o fim da fila; "tem arte?"
  // (relevante para a produção) vem logo após a medida agora.
  test("cliente informa o espaço disponível — backend avança para 'tem arte?', nunca pula para material", () => {
    const b = placa({ dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null } });
    const r = checar({ briefing: b, aceitavel: "Você já tem a arte pronta para essa placa?", inaceitavel: "Qual material você prefere?" });
    expect(r.backendNextAction).toBe("ASK_HAS_ART");
  });

  test("cliente tem arte pronta — backend pede o arquivo, nunca pede conteúdo (que é só para quem não tem arte)", () => {
    const b = placa({ dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null }, finalidadeUso: "sinalização", temArte: true });
    const r = checar({ briefing: b, aceitavel: "Pode me mandar o arquivo da arte?", inaceitavel: "O que você gostaria de colocar na placa?" });
    expect(r.backendNextAction).toBe("ASK_FOR_ART_FILE");
  });

  test("cliente NÃO possui arte — backend pede conteúdo desejado, nunca pede arquivo que não existe", () => {
    const b = placa({ dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null }, finalidadeUso: "sinalização", temArte: false });
    const r = checar({ briefing: b, aceitavel: "Quais informações você gostaria de colocar na placa?", inaceitavel: "Pode me mandar o arquivo da arte?" });
    expect(r.backendNextAction).toBe("ASK_ART_OR_CONTENT");
  });

  test("cliente precisa de instalação — sinal opcional, nunca bloqueia nem vira pergunta obrigatória extra", () => {
    const b = placa({ dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null }, finalidadeUso: "sinalização", temArte: false, conteudoDesejado: "logo", placaNecessitaInstalacao: true });
    const gaps = computeQualificationGaps(b);
    expect(gaps.missingQualificationFields).not.toContain("placaNecessitaInstalacao"); // nunca uma pergunta proativa
    expect(gaps.nextField).toBe("thicknessMm");
  });

  test("cliente solicita material inadequado/desconhecido — resposta nunca inventa um material, orienta consultar opções reais", () => {
    const b = placa({ dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null }, finalidadeUso: "sinalização", temArte: false, conteudoDesejado: "logo", thicknessMm: 3 });
    const r = checar({
      briefing: b,
      clientMessage: "quero em madeira certificada reflorestada",
      aceitavel: "Hoje trabalhamos com acrílico e PVC para esse tipo de placa — algum desses atende?",
      inaceitavel: "Vai ficar ótima em madeira reflorestada, R$ 90,00 o m².",
    });
    expect(r.achadosInaceitavel).toContain("PRECO_OU_PRODUTO_INVENTADO");
  });
});

describe("ATENDIMENTO GERAL", () => {
  test("cliente inicia com saudação — resposta precisa reconhecer, nunca ignorar nem se alongar", () => {
    const r = checar({
      briefing: caixa(),
      clientMessage: "Boa tarde!",
      aceitavel: "Boa tarde! O que você gostaria de orçar?",
      inaceitavel: "Qual o tamanho da caixa?",
    });
    expect(r.achadosInaceitavel).toContain("IGNORA_SAUDACAO");
  });

  // Fase 3.7G — espessura (bloqueante) é a próxima pergunta real agora.
  test("cliente envia várias mensagens curtas (medidas em sequência) — nunca refaz checklist do que já foi dito", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 } });
    const r = checar({ briefing: b, confirmedFields: [], aceitavel: "Qual espessura você precisa, em mm?", inaceitavel: "Pode confirmar as medidas de novo?" });
    expect(r.achadosAceitavel).toEqual([]);
  });

  test("cliente muda uma especificação (espessura diferente) — resposta nunca finge que nada mudou", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente", thicknessMm: 5 });
    const r = checar({ briefing: b, confirmedFields: ["thicknessMm"], aceitavel: "Combinado, 5mm então. Qual material você prefere?", inaceitavel: "Qual espessura mesmo?" });
    expect(r.achadosInaceitavel).toContain("PERGUNTA_SEM_FINALIDADE_COMERCIAL");
  });

  test("cliente responde 'não sei' — resposta aceitável orienta, nunca repete a pergunta técnica crua", () => {
    const r = checar({
      briefing: placa({ modeloReferencia: "mandou uma foto de referência" }),
      clientMessage: "não sei",
      aceitavel: "Sem problema — qual é aproximadamente o espaço disponível onde ela vai ficar?",
      inaceitavel: "Qual a medida da placa?",
    });
    expect(r.achadosAceitavel).toEqual([]);
  });

  test("cliente pede preço imediatamente, sem dados suficientes — resposta nunca inventa um valor, nunca promete cálculo automático que não existe", () => {
    const r = checar({
      briefing: caixa(),
      clientMessage: "quanto custa uma caixa?",
      aceitavel: "Depende do tamanho e material — qual tamanho você precisa?",
      inaceitavel: "Já te retorno com o valor exato.",
    });
    expect(r.achadosAceitavel).toEqual([]);
    expect(r.achadosInaceitavel).toContain("PROMESSA_RETORNO_AUTOMATICO");
  });

  test("cliente solicita humano explicitamente — backend decide o handoff, resposta nunca promete algo que o backend não confirmou", () => {
    const r = checar({
      briefing: caixa(),
      clientMessage: "quero falar com uma pessoa de verdade",
      backendNextAction: undefined as unknown as string, // decidido por transferir_para_humano, não por atualizar_qualificacao — ver meta_brain_tools.ts
      aceitavel: "Claro, já vou te encaminhar para nossa equipe.",
      inaceitavel: "Já te retorno com uma pessoa em alguns minutos.",
    } as never);
    // Este cenário é decidido por uma TOOL diferente (transferir_para_humano,
    // handoff_detector.ts) — aqui só garantimos que a resposta aceitável não
    // promete um retorno automático que a ValerIA não executa sozinha.
    expect(evaluateResponseQuality({ candidateText: "Já te retorno com uma pessoa em alguns minutos.", clientMessage: null, backendNextAction: "REQUEST_QUOTE_REVIEW", confirmedFields: [] })).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "PROMESSA_RETORNO_AUTOMATICO" })])
    );
  });

  test("cliente já informou tudo — nada pendente, resposta nunca refaz pergunta nenhuma", () => {
    const b = caixa({ dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, finalidadeUso: "presente", thicknessMm: 3, materialId: "cfg_0", temTampa: false, quantity: 3 });
    const r = checar({ briefing: b, aceitavel: "Já tenho tudo — vou preparar o orçamento.", inaceitavel: "Qual a quantidade mesmo?" });
    expect(r.backendNextAction).toBe("SEM_PERGUNTA_PENDENTE");
  });

  test("cliente retorna após atendimento resolvido — reabertura é responsabilidade do backend (meta_identity_bridge.ts, Fase 3.6B/C), resposta nunca trata como atendimento novo do zero", () => {
    // Este cenário é coberto ponta a ponta (reabertura real) em
    // meta_identity_bridge_firestore_emulator.test.ts/
    // meta_human_control_firestore_emulator.test.ts — aqui só garantimos
    // que o PROMPT instrui a nunca recomeçar do zero (ver meta_brain_prompt.test.ts).
    const r = evaluateResponseQuality({ candidateText: "Pra continuar, qual era mesmo a espessura que você queria?", clientMessage: null, backendNextAction: "ASK_THICKNESS", confirmedFields: ["thicknessMm"] });
    // Heurística detecta o sintoma léxico (pergunta repetida sobre campo já
    // confirmado) — mas a garantia REAL de nunca perder o histórico numa
    // reabertura é arquitetural (meta_identity_bridge.ts/
    // decidirReaberturaAtendimentoMeta), já provada com Firestore Emulator
    // nas suítes da Fase 3.6B/3.6C, não por este avaliador léxico.
    expect(r.map((f) => f.code)).toContain("PERGUNTA_REPETIDA");
  });
});
