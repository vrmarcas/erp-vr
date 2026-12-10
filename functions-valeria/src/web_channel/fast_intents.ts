/**
 * web_channel/fast_intents.ts — caminho rápido (SEM IA) para intenções inequívocas.
 * Não é outro "cérebro": só reconhece frases curtas e sem ambiguidade; qualquer dúvida devolve null e a mensagem segue ao fluxo
 * inteligente normal. Efeitos no carrinho continuam sendo PROPOSTAS (o visitante toca para confirmar).
 */
import { normalizeText } from "./shopify_catalog";
import { parseQuantity } from "./conversation_context";
import type { CartCtxLine } from "./commerce";

export type FastIntent =
  | { type: "cart_view" }
  /** Abrir o carrinho OFICIAL da loja (/cart) — resposta com um único botão de navegação (hotfix 2026-12-10). */
  | { type: "cart_open" }
  | { type: "checkout" }
  | { type: "delete_conversation" }
  | { type: "remove"; line: CartCtxLine }
  | { type: "change"; line: CartCtxLine; quantity: number };

const STOP = new Set(["de", "do", "da", "dos", "das", "em", "acrilico", "vitre", "decor", "com", "para", "pra", "um", "uma", "o", "a", "os", "as", "e", "por", "favor", "no", "na", "meu", "minha", "carrinho", "unidade", "unidades", "quantidade", "isso", "esse", "essa", "este", "esta", "item", "produto", "mude", "muda", "altere", "deixe", "deixa", "passe", "tira", "tirar"]);
const words = (s: string) => normalizeText(s).split(" ").filter((w) => w.length >= 3 && !STOP.has(w));

/** Linha do carrinho citada na mensagem; com 1 linha só e nenhuma outra menção a produto, é ela. null se ambíguo. */
function lineMentioned(t: string, cart: CartCtxLine[]): CartCtxLine | null {
  const tw = new Set(words(t));
  const hits = cart.filter((l) => words(l.title).some((w) => tw.has(w) || [...tw].some((x) => x.length >= 5 && w.startsWith(x.slice(0, 5)))));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0 && cart.length === 1 && tw.size === 0) return cart[0];
  return null;
}

export function detectFastIntent(text: string, ctx: { cart: CartCtxLine[]; cartEnabled: boolean }): FastIntent | null {
  const t = normalizeText(text).replace(/\b(quero|queria|posso|gostaria de|pode)\s+(ver|mostrar)\b/, "ver");
  if (!t || t.length > 90) return null;

  // Exclusão da conversa/dados (orientação; a ação é do visitante pelo menu).
  if (/\b(apagar|excluir|deletar|limpar)\b.{0,20}\b(conversa|meus dados|dados|historico)\b/.test(t) && !/\bcarrinho\b/.test(t)) return { type: "delete_conversation" };

  if (!ctx.cartEnabled) return null;
  const ACTION = /\b(adiciona|adicionar|coloca|colocar|quero|comprar|levar|trocar|troca|outro|outra|mais|tem|existe|opcao|opcoes)\b/;

  // Abrir o carrinho oficial ("quero ver / me mostra / ir para o carrinho") — frase curta e inequívoca, ancorada.
  if (/^((quero|queria|gostaria de|pode|posso|vou)\s+)?(ver|abrir|abre|mostra|mostre|mostrar|me mostra|me mostre|me leva (para|pro|ao)|ir (para|pro|ao|no))\s+(o\s+|meu\s+|o meu\s+)?carrinho(\s+(da loja|agora|por favor|pf|pfv))?$/.test(t)) return { type: "cart_open" };

  // Consultar carrinho / subtotal (pergunta direta, sem verbo de ação fora da própria frase do carrinho).
  const CV = /\b(meu carrinho|ver (o )?carrinho|ver meu carrinho|o que (tem|ha|esta) no (meu )?carrinho|quais (itens|produtos) (tem )?no (meu )?carrinho|subtotal|total do carrinho|quanto (esta|ta|deu|ficou|fica) (o |no )?(total|carrinho|tudo)|qual (e )?o total)\b/;
  const cv = t.match(CV);
  if (cv && !ACTION.test(t.replace(CV, " "))) return { type: "cart_view" };

  // Finalizar compra / checkout.
  if (ctx.cart.length && /^(quero |vou |pode |bora |agora )?(finalizar|fechar|concluir)( a| minha| o)?( compra| pedido)?( agora)?$|\b(ir para|abrir|abre|ir ao|ir pro) (o )?checkout\b|^(finalizar|fechar) (compra|pedido)$/.test(t)) return { type: "checkout" };

  // Remover item (só quando UMA linha do carrinho é inequívoca).
  if (ctx.cart.length && /^(tira|tirar|remove|remover|retira|retirar|exclui|excluir|pode tirar|pode remover|quero tirar|quero remover)\b/.test(t)) {
    const line = lineMentioned(t.replace(/^(pode |quero )?(tira|tirar|remove|remover|retira|retirar|exclui|excluir)\b/, ""), ctx.cart);
    if (line) return { type: "remove", line };
  }

  // Alterar quantidade de um item que já está no carrinho ("mude para 3 unidades", "deixa 2 do cosenza").
  if (ctx.cart.length && /^(mude|muda|mudar|altere|altera|alterar|deixe|deixa|deixar|passe|passa|pode mudar|pode alterar|pode deixar)\b/.test(t)) {
    const q = parseQuantity(t) ?? (t.match(/\b(?:para|pra|em)\s+(\d{1,2})\b/)?.[1] ? Number(t.match(/\b(?:para|pra|em)\s+(\d{1,2})\b/)![1]) : null);
    if (q && q >= 1 && q <= 20) {
      const line = lineMentioned(t, ctx.cart);
      if (line && line.quantity !== q) return { type: "change", line, quantity: q };
    }
  }
  return null;
}

const brl = (c: number) => "R$ " + (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nome = (l: CartCtxLine) => `${l.title.replace(/\s*\|\s*Vitre Decor\s*$/i, "")}${l.variantTitle && l.variantTitle !== "Default Title" ? ` (${l.variantTitle})` : ""}`;

export function fastReplyText(i: FastIntent, cart: { lines: CartCtxLine[]; subtotalCents: number }): string {
  switch (i.type) {
    case "cart_view":
      return cart.lines.length
        ? `No seu carrinho: ${cart.lines.map((l) => `${l.quantity}× ${nome(l)} — ${brl(l.unitCents * l.quantity)}`).join("; ")}. Subtotal: ${brl(cart.subtotalCents)}. Frete e prazo aparecem no carrinho ao informar o CEP. Posso ajustar alguma quantidade ou remover um item.`
        : "Seu carrinho está vazio no momento. Quer que eu te ajude a escolher algo?";
    case "cart_open":
      // Sem "botão", "no seu carrinho" ou "finalizar minha compra" no texto: o widget mostra UM link para /cart (ação open_cart),
      // nunca o cartão-resumo duplicado nem o encaminhamento ao WhatsApp.
      return cart.lines.length
        ? `Claro! Seus produtos estão guardados no carrinho da loja (${cart.lines.reduce((n, l) => n + l.quantity, 0)} ${cart.lines.reduce((n, l) => n + l.quantity, 0) === 1 ? "item" : "itens"} · subtotal ${brl(cart.subtotalCents)}). Use "Abrir meu carrinho" aqui embaixo para conferir, alterar quantidades ou calcular o frete.`
        : "Seu carrinho está vazio no momento. Quer que eu te ajude a escolher algo?";
    case "checkout":
      return "Perfeito! Toque em \"Finalizar minha compra\" no cartão do carrinho abaixo para pagar no checkout seguro da loja.";
    case "delete_conversation":
      return "Claro! Para apagar esta conversa e os dados informados nela, toque no menu (⋯) no topo do chat e escolha \"Apagar esta conversa\". Isso remove as mensagens, o nome e o contato desta conversa.";
    case "remove":
      return `Tudo bem — preparei a remoção de ${nome(i.line)} do seu carrinho. Toque no botão do cartão para confirmar; o carrinho mostra o novo total.`;
    case "change":
      return `Certo — preparei a alteração para ${i.quantity} ${i.quantity === 1 ? "unidade" : "unidades"} de ${nome(i.line)}. Toque no botão do cartão para confirmar; o carrinho mostra o novo total.`;
  }
}
