/**
 * meta_brain_prompt.test.ts — Fase 3.6E (2026-10-21).
 *
 * Prova DETERMINÍSTICA (nunca depende de uma chamada real à OpenAI): o
 * texto do prompt CONTÉM as instruções exigidas pela Instrução-Mãe —
 * nunca prova que o modelo real vai obedecer (isso exige validação
 * futura com LLM real, ver relatório final da Fase 3.6E).
 */
import { VALERIA_SYSTEM_PROMPT, PROMPT_VERSION, buildSystemPrompt } from "../meta_brain_prompt";

describe("PROMPT_VERSION — identificável, Fase 3.6E", () => {
  test("versão foi incrementada em relação à Fase 3.2 (não é mais v1.0.0)", () => {
    expect(PROMPT_VERSION).not.toBe("v1.0.0-fase3.2");
    expect(PROMPT_VERSION).toMatch(/^v\d+\.\d+\.\d+-fase/);
  });

  test("buildSystemPrompt() devolve exatamente VALERIA_SYSTEM_PROMPT", () => {
    expect(buildSystemPrompt()).toBe(VALERIA_SYSTEM_PROMPT);
  });
});

describe("Tom profissional sem entusiasmo artificial — diretrizes 1/28", () => {
  test("lista frases proibidas explicitamente", () => {
    for (const frase of ["Ah, que legal!", "Que incrível!", "Adorei a ideia!"]) {
      expect(VALERIA_SYSTEM_PROMPT).toContain(frase);
    }
  });

  test("instrui a não reagir automaticamente com Certo/Entendi/Perfeito/Ótimo", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/Certo/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/não comece toda mensagem/i);
  });

  test("define o que a Valéria NÃO deve ser (robótica/entrevistadora/bajuladora)", () => {
    expect(VALERIA_SYSTEM_PROMPT.toLowerCase()).toMatch(/robótica/);
    expect(VALERIA_SYSTEM_PROMPT.toLowerCase()).toMatch(/entrevistadora/);
    expect(VALERIA_SYSTEM_PROMPT.toLowerCase()).toMatch(/bajuladora/);
  });
});

describe("Princípio de conversa — diretriz 2", () => {
  test("toda mensagem deve cumprir uma função real (resolver/orientar/coletar/apresentar/avançar/encaminhar)", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/cumprir pelo menos uma função/i);
  });
});

describe("Respostas curtas e uma pergunta por vez — diretrizes 3/7/21/27", () => {
  test("instrui 1-2 frases, no máximo 3", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/1-2 frases/);
  });

  test("instrui uma pergunta por vez, nunca uma lista", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Uu]ma pergunta por vez/);
  });

  test("instrui nunca repetir o que o cliente já disse / aproveitar tudo numa mensagem só", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Nn]unca repita o que o cliente já disse/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/nunca refaça um checklist/);
  });
});

describe("Uso do nome — diretriz 6 (Fase 3.6G.1 — identificação condicional real, nunca mais uma dependência não implementada)", () => {
  test("instrui a usar o nome só quando nameIdentification.firstName vier preenchido pelo backend", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/primeiro nome do cliente SOMENTE quando um resultado de `atualizar_qualificacao` trouxer `nameIdentification`/);
  });

  test("instrui a nunca repetir o nome em toda mensagem / nunca criar intimidade artificial", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/sem repetir em toda mensagem/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/nunca crie intimidade artificial/);
  });

  test("instrui a perguntar o nome só quando suggestAskName:true, nunca interrompendo dúvida urgente/andamento comercial", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/suggestAskName: true/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/não interromper uma dúvida urgente/);
  });

  test("instrui a nunca insistir de novo depois da primeira sugestão, e a continuar normalmente sem nome", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/nunca insista de novo/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/continue o atendimento normalmente sem nome/);
  });
});

describe("Não perguntar por curiosidade — diretriz 8", () => {
  test("exige razão comercial/técnica antes de perguntar", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/razão comercial ou técnica real/);
  });
});

describe("Orientar quando o cliente não sabe — diretriz 10", () => {
  test("instrui a nunca insistir na mesma pergunta técnica — ajudar por outro caminho", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/não souber uma especificação técnica/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Nn]unca exija que o cliente conheça termos técnicos/);
  });
});

describe("Não inventar — diretriz 11 (já existia, preservado)", () => {
  test("lista explicitamente o que nunca deve ser inventado", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Nn]unca invente produto, preço, material/);
  });
});

describe("Não expor problemas internos — diretriz 12", () => {
  test("instrui a nunca mencionar erro técnico/sistema", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Nn]unca diga que teve um problema técnico/);
  });
});

describe("Não prometer ações futuras inexistentes — diretriz 13", () => {
  test("instrui a nunca prometer verificação/retorno que não vai acontecer", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Nn]unca prometa uma ação futura/);
  });
});

describe("Não interromper qualificação prematuramente / handoff — diretriz 19 (já existia, reforçado)", () => {
  test("instrui a continuar qualificando mesmo com pergunta básica pendente", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Ff]altar uma pergunta de qualificação NUNCA é motivo para transferir/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/continue qualificando/);
  });
});

describe("Diferenciar produto pronto de personalizado — diretriz 15 (já existia, reforçado)", () => {
  test("menciona priorização de produto pronto e decisão de existência de produto pronto pelo backend", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/priorizando sempre o que já existe pronto/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/se existe produto pronto aplicável/);
  });
});

describe("Continuidade do atendimento humano — diretriz 26", () => {
  test("instrui a continuar a partir do histórico quando um humano já atendeu, nunca recomeçar do zero", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Nn]unca recomece o atendimento do zero/);
  });
});

describe("Backend decide, LLM verbaliza — diretrizes 23/24 (já existia, preservado)", () => {
  test("nunca enfraquece a regra central de decisão do backend", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/[Oo] backend decide tudo que é dado ou regra de negócio/);
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/sempre siga a próxima ação que a ferramenta/);
  });
});

describe("Arte vs. referência — diretriz 18 (já existia, preservado)", () => {
  test("mantém a distinção entre foto de referência e arquivo produtivo", () => {
    expect(VALERIA_SYSTEM_PROMPT).toMatch(/NUNCA deve ser considerado automaticamente arte pronta/);
  });
});
