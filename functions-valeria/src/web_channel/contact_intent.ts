/**
 * web_channel/contact_intent.ts — perguntas de CONTATO resolvidas sem IA (2026-12-10).
 *
 * Achado real (produção): "existe algum contato para tirar dúvidas?" ativava a ferramenta de atendimento humano (a
 * palavra "contato") e a resposta oferecia o e-mail e ENCERRAVA a ValerIA (modo humano). Regras agora:
 *  - "canais"          : pergunta sobre contato/telefone/WhatsApp/canais → botão do WhatsApp OFICIAL (número já
 *                        cadastrado) e a ValerIA segue disponível. Nada é enviado: o botão só abre o WhatsApp.
 *  - "humano"          : pedido explícito de pessoa/vendedor → WhatsApp como canal preferencial + opção de chamar a
 *                        equipe aqui no chat. A ValerIA só sai de cena se o cliente CONFIRMAR ("pode ser por aqui").
 *  - "confirmar_chat"  : confirmação logo depois dessa oferta → encaminha à equipe pelo chat.
 * Fora daqui (seguem o fluxo normal): pós-venda/problema com pedido, personalização, pedido explícito de e-mail.
 */
import { normalizeText } from "./shopify_catalog";
import { isCustomIntent } from "./conversation_context";

export type ContactIntent = "canais" | "humano" | "confirmar_chat";
export const OFERTA_CHAT_MARCA = "pode ser por aqui";

const POS_VENDA = /\b(meu pedido|pedido n|numero do pedido|comprei|recebi|chegou|nao chegou|nao veio|quebr|defeit|danific|errad|atras|reembols|cancel|devolu|trocar|troca|reclam|insatisf|problema|rastreio|rastrear|entrega do meu)\b/;
const EMAIL = /\b(e-?mail|email)\b/;
const HUMANO = /\b(falar|conversar|atendimento|atender)\b.{0,30}\b(pessoa|humano|humana|atendente|vendedor|vendedora|alguem|equipe|consultor|consultora|gente de verdade)\b|\b(quero|preciso|prefiro|gostaria de)\b.{0,20}\b(vendedor|vendedora|atendente|humano|pessoa)\b/;
const CANAIS = /\b(contato|contatos|telefone|fone|numero|whats|whatsapp|zap|canal|canais|ligar|sac)\b|\bcomo (eu )?(falo|entro em contato|posso falar|falar) com (voces|a loja|a vitre|a equipe)\b|\btem (algum )?(como|jeito de) falar\b/;
const CONFIRMA = /^(sim[, ]*)?(pode ser )?(por |pelo |no |aqui )?(aqui|chat)( mesmo| pelo chat| no chat)?[.! ]*$|^(prefiro |quero )?(continuar )?(por aqui|aqui pelo chat|pelo chat|aqui no chat)[.! ]*$/;

export function detectContactIntent(text: string, lastAssistantText: string): ContactIntent | null {
  const t = normalizeText(text);
  if (!t || t.length > 140) return null;
  if (lastAssistantText.toLowerCase().includes(OFERTA_CHAT_MARCA) && CONFIRMA.test(t)) return "confirmar_chat";
  if (POS_VENDA.test(t) || EMAIL.test(t) || isCustomIntent(text)) return null;
  if (HUMANO.test(t)) return "humano";
  if (CANAIS.test(t)) return "canais";
  return null;
}

export const CONTACT_BUTTON_LABEL = "Falar com a Vitre no WhatsApp";

export function contactReply(kind: "canais" | "humano"): string {
  return kind === "canais"
    ? "Claro! O canal mais rápido para falar com a equipe da Vitre é o nosso WhatsApp oficial — é só tocar no botão abaixo. E, se quiser, sigo com você por aqui mesmo: posso te ajudar a escolher, comparar ou tirar dúvidas sobre qualquer peça."
    : `Claro! Você pode falar agora com a equipe da Vitre pelo nosso WhatsApp oficial — é só tocar no botão abaixo. Se preferir que a equipe continue aqui no chat, é só me dizer “${OFERTA_CHAT_MARCA}”. Enquanto isso, sigo à disposição para te ajudar.`;
}
