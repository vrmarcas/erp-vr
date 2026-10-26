/**
 * handoff_detector.ts — decisão determinística de handoff humano (P1.0).
 *
 * Achado real de auditoria: orchestrator.ts já tem NextCommercialAction=
 * "handoff" e HandoffReasonCode, mas NADA no sistema populava
 * handoffReasonCode — o parâmetro nunca era passado por nenhum chamador.
 * Na prática, handoff só acontecia se o LLM decidisse sozinho chamar
 * transferir_humano/encaminhar_para_vr_personalizado — exatamente o
 * padrão que este projeto inteiro existe para eliminar.
 *
 * Função PURA: classifica o texto do cliente + sinais já calculados
 * (pricing HUMAN_VALIDATION_REQUIRED, rejeição/negociação do confirmation
 * detector) — nunca decide sozinha "isso é complexo demais", só reconhece
 * padrões explícitos e sinais que o próprio backend já computou.
 */

export type HumanReason =
  | "CUSTOMER_REQUEST"
  | "CUSTOM_COMPLEX"
  | "PRICING_UNSUPPORTED"
  | "NEGOTIATION"
  | "DISCOUNT_REQUEST"
  | "COMPLAINT"
  | "PAYMENT_ISSUE"
  | "SYSTEM_ERROR"
  | "OTHER";

export type Priority = "NORMAL" | "HIGH" | "URGENT";

export interface HandoffResult {
  requiresHuman: boolean;
  humanReason: HumanReason | null;
  priority: Priority;
}

function normalize(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Pedido explícito de humano — sempre o motivo mais forte, nunca tenta
// convencer o cliente a continuar com a IA.
//
// Achado real da Etapa 5AJ (2026-10-26): "Quero falar com atendente
// humano." e "Quero falar com atendente." (SEM o artigo "um"/"uma")
// nunca batiam com o padrão original (que exigia o artigo
// obrigatoriamente) — testado ao vivo na interface oficial publicada,
// a Valéria continuou respondendo normalmente. O artigo agora é
// OPCIONAL (`(?:um[a]?\s+)?`) nos padrões "falar com"/"quero"/"preciso
// de", e dois verbos adicionais ("preciso de"/"transfere para") e
// "chamar alguém" foram incluídos — sempre ancorados nos MESMOS 3
// substantivos (pessoa/atendente/humano), nunca uma correspondência
// genérica que pegaria qualquer menção a pessoas. Nunca ampliado para
// capturar frases fora desse escopo (ver CUSTOMER_REQUEST_NEGATION_PATTERNS
// abaixo, para a negativa correspondente — "não quero/preciso falar
// com/de um atendente" nunca deve virar um pedido de handoff).
const CUSTOMER_REQUEST_PATTERNS: RegExp[] = [
  // "alguém" nunca leva artigo ("um alguém" não existe em português) —
  // padrão próprio, sem exigir um[a]/uma antes.
  /\bfalar com alguem\b/,
  /\bchamar alguem\b/,
  /\bfalar com (?:um[a]?\s+)?(pessoa|atendente|humano)\b/,
  /\bquero (?:um[a]?\s+)?(pessoa|atendente|humano)\b/,
  /\bpreciso (?:de\s+)?(?:um[a]?\s+)?(pessoa|atendente|humano)\b/,
  /\btransfer\w*\s+para\s+(?:um[a]?\s+)?(pessoa|atendente|humano)\b/,
  /\batendimento humano\b/,
  /\bnao quero falar com (robo|ia|bot|assistente)\b/,
];

/**
 * Exclusão explícita, checada ANTES de `CUSTOMER_REQUEST_PATTERNS` —
 * nunca uma correspondência ampla "contém a palavra atendente", sempre
 * ancorada na MESMA tripla de substantivos e nos MESMOS verbos acima,
 * só com a negação "não" na frente. Sem isto, tornar o artigo opcional
 * faria "Não quero falar com atendente." casar com
 * `falar com (?:um[a]?\s+)?atendente` (a negação é só um prefixo da
 * mesma substring) — um falso positivo que a rodada anterior nunca
 * tinha, porque o artigo obrigatório coincidentemente blindava esse
 * caso.
 */
const CUSTOMER_REQUEST_NEGATION_PATTERNS: RegExp[] = [
  /\bnao (quero|preciso|vou) falar com (?:um[a]?\s+)?(pessoa|atendente|humano)\b/,
  /\bnao (quero|preciso) (?:de\s+)?(?:um[a]?\s+)?(pessoa|atendente|humano)\b/,
];

// Reclamação — HIGH, tom de insatisfação real.
const COMPLAINT_PATTERNS: RegExp[] = [
  /\breclama(cao|r)\b/,
  /\bpessimo atendimento\b/,
  /\bmuito insatisfeit[oa]\b/,
  /\bnao (funcionou|chegou|recebi)\b/,
  /\bveio (errado|quebrado|com defeito)\b/,
  /\bquero (meu dinheiro de volta|cancelar (o|meu) pedido)\b/,
];

// Pagamento — sempre humano (nunca a IA decide sobre pagamento).
const PAYMENT_PATTERNS: RegExp[] = [
  /\bpix\b.*\b(nao (caiu|confirmou)|problema)\b/,
  /\bproblema (com|no) pagamento\b/,
  /\bboleto\b/,
  /\bcart[aã]o (recusado|negado)\b/,
  /\breembolso\b/,
];

// Negociação/desconto — mesmo espírito de REJECT_PATTERNS do
// confirmation_detector, mas aqui vira sinal de handoff (não só "não
// confirma") quando o cliente insiste em condição comercial especial.
const DISCOUNT_PATTERNS: RegExp[] = [
  /\bdesconto\b/,
  /\bmais barato\b/,
  /\bcondi[cç][aã]o especial\b/,
  /\bnegociar\b/,
  /\bfechar por menos\b/,
];

export function detectHumanHandoff(input: {
  texto: string;
  /** true quando o motor de preço bloqueou por item sem fonte canônica (Bloco C). */
  pricingUnsupported?: boolean;
  /** true quando o produto não corresponde a receita conhecida nem a Troféu GoJovem. */
  produtoComplexoSemReceita?: boolean;
  /** true quando uma ação server-side falhou de forma persistente (após retry). */
  erroSistemaReal?: boolean;
}): HandoffResult {
  const norm = normalize(input.texto);

  if (input.erroSistemaReal) {
    return { requiresHuman: true, humanReason: "SYSTEM_ERROR", priority: "HIGH" };
  }

  const negouPedidoDeHumano = CUSTOMER_REQUEST_NEGATION_PATTERNS.some((p) => p.test(norm));
  if (!negouPedidoDeHumano) {
    for (const p of CUSTOMER_REQUEST_PATTERNS) {
      if (p.test(norm)) return { requiresHuman: true, humanReason: "CUSTOMER_REQUEST", priority: "HIGH" };
    }
  }
  // Pagamento antes de reclamação genérica: "boleto não chegou" é mais
  // específico e acionável como PAYMENT_ISSUE do que COMPLAINT genérico.
  for (const p of PAYMENT_PATTERNS) {
    if (p.test(norm)) return { requiresHuman: true, humanReason: "PAYMENT_ISSUE", priority: "HIGH" };
  }
  for (const p of COMPLAINT_PATTERNS) {
    if (p.test(norm)) return { requiresHuman: true, humanReason: "COMPLAINT", priority: "HIGH" };
  }
  if (input.pricingUnsupported) {
    return { requiresHuman: true, humanReason: "PRICING_UNSUPPORTED", priority: "NORMAL" };
  }
  if (input.produtoComplexoSemReceita) {
    return { requiresHuman: true, humanReason: "CUSTOM_COMPLEX", priority: "NORMAL" };
  }
  for (const p of DISCOUNT_PATTERNS) {
    if (p.test(norm)) return { requiresHuman: true, humanReason: "DISCOUNT_REQUEST", priority: "NORMAL" };
  }

  return { requiresHuman: false, humanReason: null, priority: "NORMAL" };
}
