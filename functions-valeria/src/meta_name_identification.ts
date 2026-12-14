/**
 * meta_name_identification.ts — Fase 3.6G.1 (2026-10-21).
 *
 * Camada PURA (sem Firestore) que decide, a partir de fontes já
 * resolvidas pelo backend, qual nome (se algum) a Valéria pode usar — e
 * se faz sentido perguntar. Nunca decide por conta própria; só traduz
 * sinais já observáveis num resultado estruturado, mesmo princípio de
 * `qualification_engine.ts` ("backend decide, LLM verbaliza").
 *
 * PRIORIDADE DE FONTES (seção 1 do pedido, nunca alterada por este
 * módulo sozinho — o CHAMADOR é quem resolve cada fonte antes):
 *   1. ERP_CONFIRMADO — cliente identificado de forma inequívoca no ERP
 *      (match_status "single_match" da ponte de identidade, Fase 3.6B) —
 *      confiança ALTA, só se o nome não for genérico/duvidoso.
 *   2. CLIENTE_CONVERSA — o próprio cliente informou explicitamente
 *      nesta conversa — confiança ALTA também (dado real, não inferido),
 *      só se não for genérico/duvidoso.
 *   3. WHATSAPP_DISPLAY — nome de perfil do WhatsApp (`contacts[].profile.name`)
 *      — confiança MÉDIA/BAIXA sempre (apelidos, nomes de empresa, emojis
 *      são comuns; nunca tratado como confirmação).
 *   4. NAO_IDENTIFICADO — nenhuma fonte disponível ou só fontes
 *      duvidosas/genéricas.
 *
 * Fonte já confirmada (ERP/conversa) NUNCA é rebaixada por uma fonte mais
 * fraca chegando depois (ex.: WhatsApp display name não substitui um
 * nome que o próprio cliente já confirmou).
 *
 * FASE 3.6H — ACHADO REAL (auditoria pré-piloto, item 1 do pedido),
 * corrigido aqui: a versão anterior deixava um nome dito na conversa
 * SOBRESCREVER silenciosamente um nome já ERP_CONFIRMADO quando os dois
 * divergiam (tratando como "o cliente corrigiu o próprio nome"). Isso é
 * ERRADO quando a fonte mais forte é um CADASTRO real do ERP — nunca
 * trocado sozinho por um dado conversacional, que pode ser um apelido,
 * erro de digitação do LLM, ou outra pessoa usando o telefone. Agora:
 * divergência contra um nome ERP_CONFIRMADO NUNCA é aplicada
 * automaticamente — fica registrada em `conflictingConversationName`
 * para revisão humana futura, o nome ativo continua o do ERP. Uma
 * divergência contra um nome CLIENTE_CONVERSA anterior (não-ERP)
 * continua sendo aceita como autocorreção do próprio cliente — fonte
 * igualmente fraca, risco muito menor.
 *
 * FASE 3.6H — SEGUNDO ACHADO: `jaPerguntado` NUNCA é setado por este
 * módulo (só repassado de `previousState`, nunca decidido aqui) — o
 * momento de CONFIRMAR que a pergunta foi (de fato) oferecida ao cliente
 * é responsabilidade exclusiva do chamador, e só depois de confirmar que
 * o turno realmente produziu uma resposta final (nunca numa resposta
 * vazia/truncada/com erro) — ver `meta_identity_bridge.ts::confirmNameAskedIfSuggested`
 * e `meta_brain_llm.ts::runTurn`.
 */

export type NameOrigin = "ERP_CONFIRMADO" | "CLIENTE_CONVERSA" | "WHATSAPP_DISPLAY" | "NAO_IDENTIFICADO";
export type NameConfidence = "ALTA" | "MEDIA" | "BAIXA" | "NENHUMA";

export interface NameIdentificationState {
  firstName: string | null;
  origem: NameOrigin;
  nivelConfianca: NameConfidence;
  /**
   * true SÓ depois que o backend CONFIRMOU que uma resposta final de
   * verdade foi produzida depois de sugerir a pergunta — nunca setado
   * por `computeNameState` (que só repassa o valor de `previousState`).
   * Ver nota da Fase 3.6H no topo do arquivo.
   */
  jaPerguntado: boolean;
  /** true só quando o nome veio de CLIENTE_CONVERSA sem a Valéria ter perguntado antes (ver computeNameState). */
  informadoEspontaneamente: boolean;
  /**
   * Fase 3.6H — nome dito pelo cliente nesta conversa que DIVERGE de um
   * nome já ERP_CONFIRMADO (confiança ALTA, fonte real de cadastro) —
   * nunca aplicado automaticamente, só registrado para revisão humana.
   * `null` quando não há divergência pendente.
   */
  conflictingConversationName: string | null;
}

export function emptyNameState(): NameIdentificationState {
  return { firstName: null, origem: "NAO_IDENTIFICADO", nivelConfianca: "NENHUMA", jaPerguntado: false, informadoEspontaneamente: false, conflictingConversationName: null };
}

/**
 * Heurística determinística — nunca perfeita, documentada como tal (mesmo
 * princípio de `meta_brain_quality_evaluator.ts`). Filtra nomes genéricos,
 * de sistema, ou claramente não-pessoais. Nunca inventa uma lista
 * exaustiva — só os padrões mais óbvios/reais.
 */
export function isGenericOrDubiousName(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const name = raw.trim();
  if (name.length < 2 || name.length > 40) return true;
  const lower = name.toLowerCase();
  const GENERIC = [
    "cliente", "whatsapp user", "whatsapp", "usuario", "usuário", "user", "n/a", "na", "desconhecido",
    "sem nome", "não informado", "nao informado", "teste", "test", "admin", "suporte", "atendimento",
  ];
  if (GENERIC.includes(lower)) return true;
  if (/^\d+$/.test(name)) return true; // só números
  if (!/[a-zA-ZÀ-ÿ]/.test(name)) return true; // sem nenhuma letra (emoji puro, símbolos)
  if (/^(https?:\/\/|www\.)/i.test(name)) return true;
  return false;
}

/** Primeiro "token" de um nome completo, usado como primeiro nome preferencial (seção 2 do pedido: "utilize preferencialmente o primeiro nome"). */
export function firstNameOnly(fullName: string): string {
  return fullName.trim().split(/\s+/)[0];
}

export interface NameResolutionInput {
  /** Nome do cliente já casado inequivocamente no ERP (matchStatus "single_match" da ponte 3.6B) — null se não houver match ou se for ambíguo. */
  erpConfirmedName: string | null;
  /** Nome que o cliente informou nesta conversa (sinal extraído pelo LLM, nunca decidido por ele) — null se nenhum sinal nesta chamada. */
  conversationStatedName: string | null;
  /** `contacts[].profile.name` do WhatsApp, quando disponível. */
  whatsappDisplayName: string | null;
  /** Estado JÁ GRAVADO anteriormente para este atendimento — nunca recomeça do zero a cada turno. */
  previousState: NameIdentificationState;
}

/**
 * Resolve o estado de nome para ESTE turno, combinando o que já existia
 * com novos sinais — nunca rebaixa uma fonte mais forte já confirmada.
 */
export function computeNameState(input: NameResolutionInput): NameIdentificationState {
  const prev = input.previousState;
  const statedNameValida = input.conversationStatedName && !isGenericOrDubiousName(input.conversationStatedName) ? firstNameOnly(input.conversationStatedName) : null;

  // Fonte ERP_CONFIRMADO — NUNCA trocada automaticamente por um nome dito
  // na conversa (achado Fase 3.6H). Uma divergência fica registrada para
  // revisão humana, nunca aplicada.
  if (prev.origem === "ERP_CONFIRMADO" && prev.firstName) {
    if (!statedNameValida) return prev; // nenhum sinal novo nesta chamada — preserva o conflito pendente, se houver
    const divergiu = statedNameValida.toLowerCase() !== prev.firstName.toLowerCase();
    // Se o nome dito agora bate com o do ERP, qualquer conflito anterior deixa de fazer sentido — limpo.
    return { ...prev, conflictingConversationName: divergiu ? statedNameValida : null };
  }

  // Fonte CLIENTE_CONVERSA já ALTA — pode ser autocorrigida pelo próprio
  // cliente (fonte igualmente fraca, risco muito menor que sobrescrever um cadastro).
  if (prev.origem === "CLIENTE_CONVERSA" && prev.nivelConfianca === "ALTA" && prev.firstName) {
    if (statedNameValida && statedNameValida.toLowerCase() !== prev.firstName.toLowerCase()) {
      return { firstName: statedNameValida, origem: "CLIENTE_CONVERSA", nivelConfianca: "ALTA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: !prev.jaPerguntado, conflictingConversationName: null };
    }
    return prev;
  }

  // 1. ERP confirmado
  if (input.erpConfirmedName && !isGenericOrDubiousName(input.erpConfirmedName)) {
    const erpNome = firstNameOnly(input.erpConfirmedName);
    const divergiu = statedNameValida && statedNameValida.toLowerCase() !== erpNome.toLowerCase();
    return { firstName: erpNome, origem: "ERP_CONFIRMADO", nivelConfianca: "ALTA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: false, conflictingConversationName: divergiu ? statedNameValida : null };
  }

  // 2. Cliente informou na conversa
  if (statedNameValida) {
    return {
      firstName: statedNameValida,
      origem: "CLIENTE_CONVERSA",
      nivelConfianca: "ALTA",
      jaPerguntado: prev.jaPerguntado,
      informadoEspontaneamente: !prev.jaPerguntado, // espontâneo = veio sem a Valéria ter perguntado antes
      conflictingConversationName: null,
    };
  }

  // 3. Nome de exibição do WhatsApp — nunca confiança alta.
  if (prev.firstName && prev.origem === "WHATSAPP_DISPLAY") return prev; // já tinha um, não reprocessa à toa
  if (input.whatsappDisplayName && !isGenericOrDubiousName(input.whatsappDisplayName)) {
    return { firstName: firstNameOnly(input.whatsappDisplayName), origem: "WHATSAPP_DISPLAY", nivelConfianca: "MEDIA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: false, conflictingConversationName: null };
  }

  // 4. Nada disponível — preserva jaPerguntado (nunca perde esse controle).
  return { firstName: null, origem: "NAO_IDENTIFICADO", nivelConfianca: "NENHUMA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: false, conflictingConversationName: prev.conflictingConversationName };
}

/**
 * Decide se faz sentido SUGERIR que a Valéria pergunte o nome agora —
 * nunca um gate bloqueante (nunca entra em computeQualificationGaps):
 * só true quando ainda não identificado E ainda não perguntado nesta
 * atendimento. O chamador (meta_brain_tools.ts) marca `jaPerguntado:true`
 * no MESMO turno em que sugere — nunca insiste de novo depois disso,
 * independente de o cliente ter respondido ou não (seção 2: "não insista
 * se o cliente não responder").
 */
export function shouldSuggestAskName(state: NameIdentificationState): boolean {
  return state.origem === "NAO_IDENTIFICADO" && !state.jaPerguntado;
}
