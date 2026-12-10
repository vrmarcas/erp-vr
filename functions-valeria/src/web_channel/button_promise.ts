/**
 * web_channel/button_promise.ts — o que fazer quando o TEXTO do modelo promete "o botão abaixo" sem ação estruturada.
 * (Hotfix 2026-12-10: antes, QUALQUER promessa de botão virava encaminhamento ao WhatsApp — inclusive "toque em
 * Adicionar ao carrinho/Ver detalhes" dos cartões, e o chip "Tem opções semelhantes?" acabava no WhatsApp.)
 *
 *  - "whatsapp": a promessa fala de WhatsApp/equipe/orçamento/personalização E há necessidade comercial real
 *                (personalização em curso, intenção de sob medida) ou pedido explícito do cliente.
 *  - "keep":     a promessa se refere aos botões dos CARTÕES que existem nesta resposta.
 *  - "strip":    promessa sem botão correspondente → remove só a(s) frase(s) da promessa (nunca botão fantasma).
 */
const PROMISE = /toque\s+(no|em|nos)\s+(o\s+|os\s+)?bot(ão|ao|ões|oes)|bot(ão|ao|ões|oes)\s+(abaixo|do whatsapp|solicitar|enviar)/i;
const SENTENCES = /[^.!?\n]*[.!?]?/g;
const WA_TOPIC = /whats|equipe|vendedor|atendente|or[cç]amento|personaliz|sob medida/i;
const CARD_TOPIC = /carrinho|adicionar|detalhes|cart[aã]o|cart[oõ]es|op[cç][aã]o|op[cç][oõ]es|variante|escolh/i;
export const EXPLICIT_HUMAN_RE = /\bwhats|\bvendedor|\bvendedora|\batendente|\bhumano|\bfalar com (algu[eé]m|a equipe|uma pessoa)|\bequipe\b/i;

export type ButtonPromiseDecision = "none" | "whatsapp" | "keep" | "strip";

export function decideButtonPromise(replyText: string, o: { cards: number; personalizacao: boolean; customIntent: boolean; visitorText: string; whatsappNumber: boolean }): ButtonPromiseDecision {
  const frases = (replyText.match(SENTENCES) || []).filter((s) => PROMISE.test(s));
  if (!frases.length) return "none";
  const wa = frases.some((s) => WA_TOPIC.test(s) && !CARD_TOPIC.test(s));
  const necessidade = o.personalizacao || o.customIntent || EXPLICIT_HUMAN_RE.test(o.visitorText);
  if (wa && necessidade && o.whatsappNumber) return "whatsapp";
  if (o.cards > 0 && frases.every((s) => CARD_TOPIC.test(s) || !WA_TOPIC.test(s))) return "keep";
  return "strip";
}

export function stripButtonPromises(replyText: string): string {
  return (replyText.match(SENTENCES) || []).filter((s) => !PROMISE.test(s)).join("").replace(/\s{2,}/g, " ").trim();
}
