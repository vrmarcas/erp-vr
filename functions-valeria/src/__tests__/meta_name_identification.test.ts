/**
 * meta_name_identification.test.ts — Fase 3.6G.1 (2026-10-21).
 * Cobertura pura dos 12 cenários exigidos pela rodada (seção 5).
 */
import { computeNameState, shouldSuggestAskName, isGenericOrDubiousName, firstNameOnly, emptyNameState, type NameIdentificationState } from "../meta_name_identification";

function prev(overrides: Partial<NameIdentificationState> = {}): NameIdentificationState {
  return { ...emptyNameState(), ...overrides };
}

describe("isGenericOrDubiousName", () => {
  test("nomes genéricos/de sistema são rejeitados", () => {
    for (const n of ["Cliente", "WhatsApp User", "teste", "admin", "N/A", "123456", "😀", "www.site.com"]) {
      expect(isGenericOrDubiousName(n)).toBe(true);
    }
  });
  test("nomes reais plausíveis são aceitos", () => {
    for (const n of ["Isabella", "João Pedro", "Maria", "Ana Clara"]) {
      expect(isGenericOrDubiousName(n)).toBe(false);
    }
  });
  test("null/vazio é sempre duvidoso", () => {
    expect(isGenericOrDubiousName(null)).toBe(true);
    expect(isGenericOrDubiousName("")).toBe(true);
  });
});

describe("firstNameOnly", () => {
  test("extrai só o primeiro nome", () => {
    expect(firstNameOnly("João Pedro Silva")).toBe("João");
    expect(firstNameOnly("  Maria  ")).toBe("Maria");
  });
});

// 1. Cliente se apresenta espontaneamente
test("1. cliente se apresenta espontaneamente (sem ter sido perguntado) — origem CLIENTE_CONVERSA, espontâneo", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: "Isabella", whatsappDisplayName: null, previousState: prev() });
  expect(r).toEqual({ firstName: "Isabella", origem: "CLIENTE_CONVERSA", nivelConfianca: "ALTA", jaPerguntado: false, informadoEspontaneamente: true, conflictingConversationName: null });
});

// 2. ERP já possui nome confiável
test("2. ERP já possui nome confiável — origem ERP_CONFIRMADO, nunca pergunta", () => {
  const r = computeNameState({ erpConfirmedName: "Ricardo Alves", conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(r.origem).toBe("ERP_CONFIRMADO");
  expect(r.firstName).toBe("Ricardo");
  expect(r.nivelConfianca).toBe("ALTA");
  expect(shouldSuggestAskName(r)).toBe(false);
});

// 3. Cliente não possui nome identificado
test("3. nenhuma fonte disponível — NAO_IDENTIFICADO", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(r.origem).toBe("NAO_IDENTIFICADO");
  expect(r.nivelConfianca).toBe("NENHUMA");
});

// 4. Valéria pergunta o nome de maneira natural (sugestão só 1x)
test("4. sem nome e nunca perguntado — shouldSuggestAskName:true", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(shouldSuggestAskName(r)).toBe(true);
});

// 5. Cliente ignora a pergunta
test("5. cliente ignora a pergunta (jaPerguntado:true, continua sem nome) — nunca sugere de novo", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev({ jaPerguntado: true }) });
  expect(r.origem).toBe("NAO_IDENTIFICADO");
  expect(shouldSuggestAskName(r)).toBe(false);
});

// 6. Cliente informa o nome no meio da conversa (depois de já ter sido perguntado)
test("6. cliente informa o nome no meio da conversa — aceito, mas NUNCA mais marcado como espontâneo (já tinha sido perguntado)", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: "Marcos", whatsappDisplayName: null, previousState: prev({ jaPerguntado: true }) });
  expect(r.firstName).toBe("Marcos");
  expect(r.origem).toBe("CLIENTE_CONVERSA");
  expect(r.informadoEspontaneamente).toBe(false);
});

// 7. Nome cadastrado é genérico ou duvidoso
test("7. nome do ERP genérico/duvidoso — NUNCA usado, continua NAO_IDENTIFICADO", () => {
  const r = computeNameState({ erpConfirmedName: "Cliente", conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(r.origem).toBe("NAO_IDENTIFICADO");
  expect(r.firstName).toBeNull();
});

// 8. Cliente informa nome diferente do cadastro — FASE 3.6H: achado real
// corrigido. Um nome dito na conversa NUNCA sobrescreve silenciosamente um
// cadastro ERP_CONFIRMADO — a divergência fica preservada em
// `conflictingConversationName` para revisão humana, o nome ativo
// continua o do ERP (ver doc de `computeNameState`).
test("8. cliente informa nome diferente do já confirmado no ERP — nome do ERP é preservado, divergência registrada para revisão (NUNCA sobrescrita automaticamente)", () => {
  const jaConfirmado = computeNameState({ erpConfirmedName: "Ricardo Alves", conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  const atualizado = computeNameState({ erpConfirmedName: "Ricardo Alves", conversationStatedName: "Rick", whatsappDisplayName: null, previousState: jaConfirmado });
  expect(atualizado.firstName).toBe("Ricardo");
  expect(atualizado.origem).toBe("ERP_CONFIRMADO");
  expect(atualizado.conflictingConversationName).toBe("Rick");
});

// 9. Atendimento continua sem nome
test("9. sem nenhuma fonte válida ao longo de vários turnos — continua NAO_IDENTIFICADO, nunca trava o atendimento (isso é garantido pelo chamador nunca bloquear nextAction por causa disso, testado em meta_brain_tools)", () => {
  let estado = prev();
  for (let i = 0; i < 3; i++) {
    estado = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: estado });
  }
  expect(estado.origem).toBe("NAO_IDENTIFICADO");
});

// 10. Valéria não repete o nome excessivamente — fora do escopo desta função pura (é responsabilidade do PROMPT, ver meta_brain_prompt.test.ts); aqui garantimos que o estado nunca força repetição (não existe um contador "quantas vezes usar o nome").
test("10. o estado estruturado nunca inclui instrução de repetir nome (responsabilidade do prompt, não deste módulo)", () => {
  const r = computeNameState({ erpConfirmedName: "Ana Paula", conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(Object.keys(r).sort()).toEqual(["firstName", "informadoEspontaneamente", "jaPerguntado", "nivelConfianca", "origem", "conflictingConversationName"].sort());
});

// 11. Cliente cumprimenta e informa o produto na mesma mensagem (sem nome) — não bloqueia
test("11. mensagem com produto mas sem nome — NAO_IDENTIFICADO, shouldSuggestAskName true (nunca bloqueante, só sugestão)", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(r.origem).toBe("NAO_IDENTIFICADO");
  expect(shouldSuggestAskName(r)).toBe(true); // backend só SUGERE — nunca impede a qualificação de avançar (isso é testado em meta_brain_tools, nunca aqui: esta função nunca mexe em nextAction comercial)
});

// 12. Cliente solicita orçamento imediato — nome nunca deveria ter sido perguntado ainda nesse momento (decisão de QUANDO perguntar é do prompt/momento, não desta função) — aqui garantimos que shouldSuggestAskName nunca lança nem depende de contexto comercial.
test("12. shouldSuggestAskName nunca depende de contexto comercial (só do estado de nome em si) — decisão de bloquear por urgência é do chamador/prompt", () => {
  const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
  expect(() => shouldSuggestAskName(r)).not.toThrow();
});

describe("Fase 3.6H — divergência de nome nunca sobrescreve cadastro ERP, autocorreção de CLIENTE_CONVERSA continua permitida", () => {
  test("divergência contra CLIENTE_CONVERSA (não-ERP) continua sendo aceita como autocorreção do próprio cliente", () => {
    const primeiro = computeNameState({ erpConfirmedName: null, conversationStatedName: "Rick", whatsappDisplayName: null, previousState: prev() });
    const corrigido = computeNameState({ erpConfirmedName: null, conversationStatedName: "Ricardo", whatsappDisplayName: null, previousState: primeiro });
    expect(corrigido.firstName).toBe("Ricardo");
    expect(corrigido.origem).toBe("CLIENTE_CONVERSA");
    expect(corrigido.conflictingConversationName).toBeNull();
  });

  test("se o nome dito na conversa volta a bater com o do ERP, o conflito registrado anteriormente é limpo", () => {
    const jaConfirmado = computeNameState({ erpConfirmedName: "Ricardo Alves", conversationStatedName: null, whatsappDisplayName: null, previousState: prev() });
    const divergente = computeNameState({ erpConfirmedName: "Ricardo Alves", conversationStatedName: "Rick", whatsappDisplayName: null, previousState: jaConfirmado });
    expect(divergente.conflictingConversationName).toBe("Rick");
    const resolvido = computeNameState({ erpConfirmedName: "Ricardo Alves", conversationStatedName: "Ricardo", whatsappDisplayName: null, previousState: divergente });
    expect(resolvido.firstName).toBe("Ricardo");
    expect(resolvido.origem).toBe("ERP_CONFIRMADO");
    expect(resolvido.conflictingConversationName).toBeNull();
  });

  test("jaPerguntado nunca é setado por computeNameState — sempre igual ao previousState, mesmo sugerindo a pergunta", () => {
    const r1 = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev({ jaPerguntado: false }) });
    expect(r1.jaPerguntado).toBe(false);
    expect(shouldSuggestAskName(r1)).toBe(true); // sugestão não é o mesmo que confirmação
    const r2 = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: null, previousState: prev({ jaPerguntado: true }) });
    expect(r2.jaPerguntado).toBe(true);
  });
});

describe("WhatsApp display name — confiança nunca alta, nunca sobrescreve fonte mais forte", () => {
  test("nome de exibição do WhatsApp aceito quando não há nada melhor — confiança MEDIA", () => {
    const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: "Zeca Store", previousState: prev() });
    expect(r.origem).toBe("WHATSAPP_DISPLAY");
    expect(r.nivelConfianca).toBe("MEDIA");
  });
  test("ERP confirmado sempre vence o nome de exibição do WhatsApp", () => {
    const r = computeNameState({ erpConfirmedName: "Fernanda Lima", conversationStatedName: null, whatsappDisplayName: "Fe ✨", previousState: prev() });
    expect(r.origem).toBe("ERP_CONFIRMADO");
  });
  test("nome de exibição genérico/duvidoso nunca é usado", () => {
    const r = computeNameState({ erpConfirmedName: null, conversationStatedName: null, whatsappDisplayName: "+55 16 99999-0000", previousState: prev() });
    expect(r.origem).toBe("NAO_IDENTIFICADO");
  });
});
