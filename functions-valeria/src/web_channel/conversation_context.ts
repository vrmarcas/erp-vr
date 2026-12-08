/**
 * web_channel/conversation_context.ts — estado comercial da conversa, calculado
 * pelo BACKEND (determinístico) a partir das mensagens do visitante e dos
 * cartões já exibidos. Achado comprovado da homologação real (2026-12-08):
 * ao mudar de assunto ("presente de até R$ 200" depois de falar de porta-vinho)
 * o modelo buscou "porta vinho" de novo e respondeu à pergunta antiga. A
 * mensagem atual passa a ser destacada, o orçamento vira restrição aplicada
 * pelas ferramentas e pelos cartões, e os últimos produtos ficam numerados para
 * referências como "o primeiro" / "o mais barato".
 */
import { formatBrl } from "./vitre_web_tools";
import type { CatalogProduct } from "./shopify_catalog";
import { normalizeText } from "./shopify_catalog";

export interface WebConversationState {
  orcamentoMaxCents: number | null;
  orcamentoTexto: string | null;
  quantidade: number | null;
  ultimosProdutosIds: string[];
  contatoInformado: boolean;
}

export const EMPTY_STATE: WebConversationState = { orcamentoMaxCents: null, orcamentoTexto: null, quantidade: null, ultimosProdutosIds: [], contatoInformado: false };

const NUM_WORDS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, doze: 12, quinze: 15, vinte: 20 };

function toCents(raw: string): number | null {
  const v = Number(raw.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(v) && v > 0 && v < 1_000_000 ? Math.round(v * 100) : null;
}

/** Orçamento declarado na mensagem ("até R$ 200", "orçamento é R$ 150", "no máximo 300 reais"). */
export function parseBudgetCents(text: string): number | null {
  const t = text.toLowerCase();
  const NUM = "([0-9]{1,3}(?:\\.[0-9]{3})*(?:,[0-9]{1,2})?|[0-9]+(?:,[0-9]{1,2})?)";
  const pats = [
    new RegExp(`(?:até|ate|no m[aá]ximo|máximo|maximo|limite(?: de)?|or[çc]amento(?: [ée]| de)?(?: at[ée])?|gastar(?: at[ée])?|teto(?: de)?)\\s*(?:de\\s*)?(?:uns?\\s*)?r\\$\\s*${NUM}`),
    new RegExp(`(?:até|ate|no m[aá]ximo|máximo|maximo|limite(?: de)?|or[çc]amento(?: [ée]| de)?|gastar(?: at[ée])?)\\s*(?:uns?\\s*)?${NUM}\\s*(?:reais|conto)`),
    new RegExp(`r\\$\\s*${NUM}\\s*(?:no m[aá]ximo|de or[çc]amento|é o (?:meu )?(?:limite|or[çc]amento))`),
  ];
  for (const re of pats) {
    const m = t.match(re);
    if (m) return toCents(m[1]);
  }
  return null;
}

export function clearsBudget(text: string): boolean {
  return /\b(sem limite|qualquer (valor|pre[çc]o)|pode ser mais caro|mais caros? tamb[eé]m|acima d[eo] (meu )?or[çc]amento|n[aã]o tenho (limite|or[çc]amento))\b/i.test(text);
}

/** Mensagem que inicia uma nova necessidade (o orçamento anterior não se aplica automaticamente). */
export function isNewNeed(text: string): boolean {
  return /\b(quero|procuro|procurando|preciso|gostaria|tem algo|voc[eê]s t[eê]m)\b/i.test(text) && !/\b(outr[ao]s? op[çc][õo]es|mais barat|parecid|desse|dessa|desses|esse|essa|primeiro|segundo|terceiro|unidades?)\b/i.test(text);
}

export function parseQuantity(text: string): number | null {
  const t = normalizeText(text);
  const m = t.match(/\b(\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|doze|quinze|vinte)\s+(unidades?|pecas?|itens?|iguais|dele|dela|deles|delas)\b/);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM_WORDS[m[1]];
  return n && n >= 1 && n <= 500 ? n : null;
}

/** Novo estado a partir do anterior + mensagem atual do visitante. */
export function nextState(prev: WebConversationState, currentText: string): WebConversationState {
  const s: WebConversationState = { ...EMPTY_STATE, ...prev, ultimosProdutosIds: [...(prev.ultimosProdutosIds || [])] };
  const budget = parseBudgetCents(currentText);
  if (budget) { s.orcamentoMaxCents = budget; s.orcamentoTexto = currentText.slice(0, 120); }
  else if (clearsBudget(currentText) || isNewNeed(currentText)) { s.orcamentoMaxCents = null; s.orcamentoTexto = null; }
  const q = parseQuantity(currentText);
  if (q) s.quantidade = q;
  else if (isNewNeed(currentText)) s.quantidade = null;
  return s;
}

/** Bloco de contexto (system) montado pelo backend a cada turno — dados verificados, nunca do modelo. */
export function buildContextBlock(params: {
  currentText: string;
  state: WebConversationState;
  lastProducts: CatalogProduct[];
}): string {
  const { state } = params;
  const linhas: string[] = [];
  linhas.push(`MENSAGEM ATUAL DO CLIENTE (responda a ela; o histórico serve só para entender referências): "${params.currentText.replace(/"/g, "'").slice(0, 400)}"`);
  if (params.lastProducts.length) {
    linhas.push("ÚLTIMOS PRODUTOS EXIBIDOS EM CARTÕES (na ordem; use para 'o primeiro', 'o mais barato', 'esses dois'):");
    params.lastProducts.forEach((p, i) => {
      const preco = p.priceMinCents === p.priceMaxCents ? formatBrl(p.priceMinCents) : `${formatBrl(p.priceMinCents)} a ${formatBrl(p.priceMaxCents)}`;
      linhas.push(`  ${i + 1}. ${p.title} — ${preco}${p.available ? "" : " (indisponível)"} — id ${p.productId}${p.dimensions[0] ? ` — medidas na ficha: ${p.dimensions[0]}` : ""}`);
    });
    linhas.push("  Se a mensagem atual for um assunto novo, NÃO retome esses produtos.");
  }
  if (state.orcamentoMaxCents) {
    linhas.push(`ORÇAMENTO DO CLIENTE: até ${formatBrl(state.orcamentoMaxCents)} por unidade. As buscas e os cartões já vêm dentro desse valor; não ofereça nada acima sem o cliente pedir e não mencione este mecanismo — fale só "dentro do seu orçamento".`);
  }
  if (state.quantidade && state.quantidade > 1) {
    linhas.push(`QUANTIDADE MENCIONADA: ${state.quantidade} unidades. Total = preço unitário × ${state.quantidade}:`);
    for (const p of params.lastProducts) linhas.push(`  ${p.title}: ${state.quantidade} × ${formatBrl(p.priceMinCents)} = ${formatBrl(p.priceMinCents * state.quantidade)}`);
  }
  if (state.contatoInformado) linhas.push("CONTATO DO CLIENTE: já informado (não peça de novo).");
  return `\n\nCONTEXTO DA CONVERSA (montado pelo sistema, dados verificados):\n${linhas.join("\n")}`;
}

/**
 * Contato escrito pelo visitante (determinístico, sem IA). Usado enquanto o atendimento
 * aguarda a equipe — a IA está pausada, mas o contato oferecido não pode se perder.
 */
export function extractContact(text: string): { nome: string | null; email: string | null; telefoneE164: string | null } | null {
  const email = (text.match(/[^\s@<>()]{1,64}@[^\s@<>()]{1,190}\.[a-z]{2,}/i) || [])[0]?.toLowerCase() ?? null;
  let tel: string | null = null;
  const tm = text.match(/(?:\+?55\s*)?\(?\d{2}\)?\s*9?\s*\d{4}[\s.-]?\d{4}/);
  if (tm) {
    const digits = tm[0].replace(/\D/g, "");
    const d = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
    if (d.length === 10 || d.length === 11) tel = `+55${d}`;
  }
  const nm = text.match(/(?:meu nome (?:é|e)|me chamo|aqui (?:é|e) a?o?)\s+([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+){0,3})/);
  const nome = nm ? nm[1].trim().slice(0, 80) : null;
  return email || tel ? { nome, email, telefoneE164: tel } : null;
}
