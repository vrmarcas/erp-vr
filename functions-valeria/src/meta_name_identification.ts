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
 */

export type NameOrigin = "ERP_CONFIRMADO" | "CLIENTE_CONVERSA" | "WHATSAPP_DISPLAY" | "NAO_IDENTIFICADO";
export type NameConfidence = "ALTA" | "MEDIA" | "BAIXA" | "NENHUMA";

export interface NameIdentificationState {
  firstName: string | null;
  origem: NameOrigin;
  nivelConfianca: NameConfidence;
  /** true quando a Valéria já sugeriu/perguntou o nome nesta atendimento — nunca insiste de novo depois disso. */
  jaPerguntado: boolean;
  /** true só quando o nome veio de CLIENTE_CONVERSA sem a Valéria ter perguntado antes (ver computeNameState). */
  informadoEspontaneamente: boolean;
}

export function emptyNameState(): NameIdentificationState {
  return { firstName: null, origem: "NAO_IDENTIFICADO", nivelConfianca: "NENHUMA", jaPerguntado: false, informadoEspontaneamente: false };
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

  // Fonte já ALTA confiança — nunca trocada por uma fonte mais fraca.
  if (prev.nivelConfianca === "ALTA" && prev.firstName) {
    // Ainda assim, se o cliente informar um nome DIFERENTE explicitamente
    // nesta conversa, isso é um sinal novo e mais forte que o anterior
    // (ex.: cliente corrige "na verdade me chame de..."). Nunca ignorado.
    if (input.conversationStatedName && !isGenericOrDubiousName(input.conversationStatedName)) {
      const novo = firstNameOnly(input.conversationStatedName);
      if (novo.toLowerCase() !== prev.firstName.toLowerCase()) {
        return { firstName: novo, origem: "CLIENTE_CONVERSA", nivelConfianca: "ALTA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: !prev.jaPerguntado };
      }
    }
    return prev;
  }

  // 1. ERP confirmado
  if (input.erpConfirmedName && !isGenericOrDubiousName(input.erpConfirmedName)) {
    return { firstName: firstNameOnly(input.erpConfirmedName), origem: "ERP_CONFIRMADO", nivelConfianca: "ALTA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: false };
  }

  // 2. Cliente informou na conversa
  if (input.conversationStatedName && !isGenericOrDubiousName(input.conversationStatedName)) {
    return {
      firstName: firstNameOnly(input.conversationStatedName),
      origem: "CLIENTE_CONVERSA",
      nivelConfianca: "ALTA",
      jaPerguntado: prev.jaPerguntado,
      informadoEspontaneamente: !prev.jaPerguntado, // espontâneo = veio sem a Valéria ter perguntado antes
    };
  }

  // 3. Nome de exibição do WhatsApp — nunca confiança alta.
  if (prev.firstName && prev.origem === "WHATSAPP_DISPLAY") return prev; // já tinha um, não reprocessa à toa
  if (input.whatsappDisplayName && !isGenericOrDubiousName(input.whatsappDisplayName)) {
    return { firstName: firstNameOnly(input.whatsappDisplayName), origem: "WHATSAPP_DISPLAY", nivelConfianca: "MEDIA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: false };
  }

  // 4. Nada disponível — preserva jaPerguntado (nunca perde esse controle).
  return { firstName: null, origem: "NAO_IDENTIFICADO", nivelConfianca: "NENHUMA", jaPerguntado: prev.jaPerguntado, informadoEspontaneamente: false };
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
