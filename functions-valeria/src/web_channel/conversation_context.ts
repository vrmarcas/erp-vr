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
  /** Produtos que o visitante dispensou ("Agora não"): nunca voltam a ser sugeridos. */
  recusados: string[];
  /** Nome que o visitante informou ("Como posso te chamar?"); null = não informado. */
  nomeCliente: string | null;
  /** O visitante já falou em personalizar (imagem, nome/logo, sob medida): habilita o encaminhamento ao WhatsApp assim que ele decidir enviar. */
  personalizacao?: boolean;
  /** O visitante está comprando um presente (qualificação: destinatário/ocasião/faixa de valor antes de restringir as opções). */
  presente?: boolean;
  /** Já fizemos o convite extra "como posso te chamar?" depois de uma resposta comercial (no máximo uma vez por sessão). */
  nomePerguntado?: boolean;
}

/**
 * Lista de referência ("os últimos produtos") depois do turno. Achado da validação real (2026-12-10): "Qual desses é o
 * maior?" exibia só o cartão do escolhido e a lista virava 1 produto — "E o mais barato?" perdia os outros. Se TODOS os
 * cartões do turno já estavam na lista anterior (resposta sobre o conjunto mostrado), a lista anterior é mantida.
 */
export function nextUltimosProdutos(anteriores: string[], cartoesDoTurno: string[]): string[] {
  if (!cartoesDoTurno.length) return anteriores;
  if (anteriores.length > cartoesDoTurno.length && cartoesDoTurno.every((id) => anteriores.includes(id))) return anteriores;
  return cartoesDoTurno;
}

export const EMPTY_STATE: WebConversationState = { orcamentoMaxCents: null, orcamentoTexto: null, quantidade: null, ultimosProdutosIds: [], contatoInformado: false, recusados: [], nomeCliente: null };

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
    new RegExp(`(?:até|ate|no m[aá]ximo|máximo|maximo|limite(?: de| [ée](?: de)?)?|or[çc]amento(?: [ée]| de)?(?: at[ée])?|gastar(?: at[ée])?|teto(?: de| [ée](?: de)?)?)\\s*(?:de\\s*)?(?:uns?\\s*)?r\\$\\s*${NUM}`),
    new RegExp(`(?:até|ate|no m[aá]ximo|máximo|maximo|limite(?: de| [ée](?: de)?)?|or[çc]amento(?: [ée]| de)?|gastar(?: at[ée])?)\\s*(?:uns?\\s*)?${NUM}\\s*(?:reais|conto)`),
    new RegExp(`r\\$\\s*${NUM}\\s*(?:no m[aá]ximo|de or[çc]amento|é o (?:meu )?(?:limite|or[çc]amento))`),
    // "tenho R$ 600", "só tenho 300 reais", "posso gastar uns 400", "tenho R$ 400 no total"
    new RegExp(`(?:tenho|disponho de|posso (?:gastar|pagar)|consigo gastar|(?:s[óo]|apenas) tenho)\\s*(?:at[ée]\\s*)?(?:uns?\\s*)?r\\$\\s*${NUM}`),
    new RegExp(`(?:tenho|posso (?:gastar|pagar)|consigo gastar)\\s*(?:uns?\\s*)?${NUM}\\s*(?:reais|conto)`),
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

// ── Saudação e intenções determinísticas (sem IA) ────────────────────────────────────────────
const GREET_WORDS = new Set(["oi", "oii", "oiii", "ola", "olaa", "opa", "hey", "hello", "bom", "boa", "dia", "tarde", "noite", "tudo", "bem", "certo", "como", "vai", "e", "ai", "td", "tdb", "voce", "voces", "salve", "eai", "hi"]);
const GREET_HEAD = new Set(["oi", "oii", "oiii", "ola", "olaa", "opa", "hey", "hello", "bom", "boa", "tudo", "td", "tdb", "salve", "eai", "hi", "e", "como"]);
/** Só cumprimento ("Olá", "Oi, bom dia!", "Tudo bem?"): nunca é nome nem pedido de produto. */
export function isGreetingOnly(text: string): boolean {
  const toks = normalizeText(text).split(" ").filter(Boolean);
  if (!toks.length || toks.length > 6) return false;
  if (!toks.every((t) => GREET_WORDS.has(t))) return false;
  return GREET_HEAD.has(toks[0]);
}
/** Menção a personalização / imagem própria / sob medida. */
export function isCustomIntent(text: string): boolean {
  return /personaliz|outra imagem|minha (imagem|arte|foto|logo)|uma imagem (de|do|da)|imagem (de|do|da) [a-z]|gravar|gravacao|nome da (minha )?empresa|sob medida|logomarca|estampa|arte propria|colocar (uma )?(foto|imagem)/.test(normalizeText(text));
}
/** Pedido de medida/tamanho diferente (personalização de medidas — confirmada como possibilidade comercial, sujeita a avaliação). */
export function isMeasureCustom(text: string): boolean {
  return /(aument|diminu|reduz|ampli|mudar|alterar|ajustar|adaptar)[a-z]*\s+(?:as\s+|a\s+|o\s+)?(?:medidas?|tamanho)|medidas?\s+(diferentes?|especiais?|personalizad|sob)|(?:em |numa? )?outra medida|outro tamanho|tamanho diferente|fazer (?:em|com) (?:outra|outro)|sob medida/.test(normalizeText(text));
}
/** Decisão de enviar/continuar a personalização ("quero enviar", "vou mandar a imagem", "pode ser pelo whatsapp"). */
export function isSendIntent(text: string): boolean {
  return /\b(quero|vou|posso|prefiro|gostaria de|pode ser|bora)\b.{0,25}\b(enviar|mandar|anexar|passar)\b|\b(enviar|mandar) (a |minha |uma |essa |a minha )?(imagem|arte|foto|logo)|tenho (a |uma )?(imagem|arte|foto)|\bquero enviar\b|\bpelo whats/.test(normalizeText(text));
}

// ── Qualificação de presente (determinística, sem IA): o que já se sabe e o que ainda falta ─────────────────
const FEM = new Set(["irma", "mae", "avo", "tia", "amiga", "namorada", "esposa", "filha", "prima", "sogra", "madrinha", "noiva", "colega"]);
export interface GiftProgress { gift: boolean; dest: string | null; ocasiao: boolean; budget: boolean; semOrc: boolean; askedOcc: boolean; askedBudget: boolean }
export function giftProgress(userTexts: string[], assistantTexts: string[]): GiftProgress {
  const u = userTexts.map((t) => normalizeText(t));
  const all = u.join(" | ");
  const m = all.match(/\b(?:para|pra)\s+(?:a |o )?(minha|meu|um|uma)\s+(irma|irmao|mae|pai|avo|avos|tia|tio|amig[ao]|namorad[ao]|espos[ao]|marido|filh[ao]|prim[ao]|sogr[ao]|chefe|colega|madrinha|padrinho|noiv[ao]|cunhad[ao]|genro|nora)\b/);
  let dest: string | null = null;
  // Gênero pelo possessivo dito ("minha chefe", "meu colega"); sem possessivo, pela palavra (Fase 4.1: "minha chefe" virava "seu chefe").
  if (m) { const w = m[2]; const orig = w === "irma" ? "irmã" : w === "mae" ? "mãe" : w === "avo" ? "avó" : w; const fem = m[1] === "minha" || m[1] === "uma" ? true : m[1] === "meu" || m[1] === "um" ? false : FEM.has(w) || /a$/.test(w); dest = `${fem ? "sua" : "seu"} ${orig}`; }
  return {
    gift: /\b(presente|presentear)\b/.test(all),
    dest,
    ocasiao: /anivers|casament|natal|formatur|cha de|bodas|dia das|dia dos|noivado|batizado|nascimento|inaugura|amigo secreto|chá|ocasiao/.test(all),
    budget: userTexts.some((t) => !!parseBudgetCents(t)),
    semOrc: /\b(nao sei|nao tenho|sem orcamento|nao definid|qualquer (valor|preco)|pode (me )?mostrar|mostre|algumas opcoes|varias opcoes|nao quero (informar|dizer))\b/.test(all),
    askedOcc: assistantTexts.some((t) => /ocasi[ãa]o especial/i.test(t)),
    askedBudget: assistantTexts.some((t) => /quanto voc[eê] est[aá] pensando|faixa de valor|investir no presente/i.test(t)),
  };
}
/** Produto/categoria concreto citado: o visitante já sabe o que quer — não se interroga. */
export function mentionsConcreteProduct(text: string): boolean {
  return /\b(porta|organizador|bandeja|caixa|suporte|aparador|banco|mesa|cabideiro|penteadeira|colar|vinho|joias?|cafe|espelho|prateleira|nicho|display|carrinho|lyon|monza|ancona|asti|catania|cosenza|grenoble|cahors)\b/.test(normalizeText(text));
}
/** Resposta curta que é só um valor ("500", "uns 300 reais", "R$ 450") dada logo após a pergunta do orçamento. */
export function bareBudgetCents(text: string): number | null {
  const m = text.toLowerCase().match(/^\s*(?:uns?\s*|cerca de\s*|em torno de\s*|mais ou menos\s*|ate\s*|até\s*)?(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+)\s*(?:reais|conto|pila)?\s*[.!]?\s*$/);
  return m ? toCents(m[1]) : null;
}

/**
 * Etapa 2: mensagem que traz SÓ o orçamento ("Meu orçamento é de até R$ 200"), sem dizer o que procura. Nesse caso o orçamento
 * vale para a necessidade que vier a seguir (antes, "Quero algo para maquiagem" o apagava e a ValerIA oferecia item acima do teto).
 */
export function isBudgetOnly(text: string): boolean {
  if (!parseBudgetCents(text)) return false;
  const resto = normalizeText(text).replace(/\br\$?\s*(?=\d)/g, " ").replace(/[0-9.,]+/g, " ")
    .replace(/\b(meu|minha|o|a|e|de|do|da|ate|até|no|maximo|max|orcamento|valor|limite|posso|quero|consigo|pretendo|gastar|investir|pagar|tenho|uns|umas|cerca|mais|menos|ou|reais|real|tipo|por|ai|aí|em|torno|faixa|entre|so|so|somente|apenas|disponivel)\b/g, " ").trim();
  return resto.length === 0;
}

export function nextState(prev: WebConversationState, currentText: string): WebConversationState {
  const s: WebConversationState = { ...EMPTY_STATE, ...prev, ultimosProdutosIds: [...(prev.ultimosProdutosIds || [])], recusados: [...(prev.recusados || [])] };
  const budget = parseBudgetCents(currentText);
  if (budget) { s.orcamentoMaxCents = budget; s.orcamentoTexto = currentText.slice(0, 120); }
  // Necessidade nova apaga o orçamento anterior — exceto quando ele foi dito SOZINHO, à espera da necessidade (Etapa 2).
  else if (clearsBudget(currentText) || (isNewNeed(currentText) && !(prev.orcamentoTexto && isBudgetOnly(prev.orcamentoTexto) && !(prev.ultimosProdutosIds || []).length))) { s.orcamentoMaxCents = null; s.orcamentoTexto = null; }
  if (isCustomIntent(currentText)) s.personalizacao = true;
  if (/\b(presente|presentear)\b/.test(normalizeText(currentText))) s.presente = true;
  const q = parseQuantity(currentText);
  if (q) s.quantidade = q;
  else if (isNewNeed(currentText)) s.quantidade = null;
  return s;
}

/** Espaço disponível dito pelo cliente ("prateleira de 30 cm", "nicho de 40cm de largura") — só com palavra de espaço. */
export function availableSpaceCm(text: string): number | null {
  const t = normalizeText(text);
  const m = t.match(/\b(prateleira|nicho|espaco|bancada|parede|gaveta|armario|largura|comprimento|vao|cabe|caber|mesa)\b[^.?!]{0,40}?\b(\d{1,3})\s?cm\b|\b(\d{1,3})\s?cm\b[^.?!]{0,30}?\b(de largura|de comprimento|de espaco|livres?|disponive)/);
  const n = m ? Number(m[2] ?? m[3]) : NaN;
  return Number.isFinite(n) && n >= 5 && n <= 400 ? n : null;
}

/** Bloco de contexto (system) montado pelo backend a cada turno — dados verificados, nunca do modelo. */
export function buildContextBlock(params: {
  currentText: string;
  state: WebConversationState;
  lastProducts: CatalogProduct[];
  /** Fase 2 (só com recursos ligados): carrinho verificado, produto da página e dispensados. */
  cart?: { lines: Array<{ title: string; variantTitle: string | null; quantity: number; unitCents: number; variantId: string; productId: string }>; subtotalCents: number } | null;
  page?: CatalogProduct | null;
  recusados?: CatalogProduct[];
  collection?: string | null;
  /** Tipo da página (derivado do caminho público): home, coleção, produto, carrinho, presentes… */
  pageKind?: string | null;
  pageVariant?: { title: string; variantTitle: string | null } | null;
}): string {
  const { state } = params;
  const linhas: string[] = [];
  linhas.push(`MENSAGEM ATUAL DO CLIENTE (responda a ela; o histórico serve só para entender referências): "${params.currentText.replace(/"/g, "'").slice(0, 400)}"`);
  if (params.lastProducts.length) {
    linhas.push("ÚLTIMOS PRODUTOS EXIBIDOS EM CARTÕES (na ordem; use para 'o primeiro', 'o mais barato', 'esses dois'):");
    params.lastProducts.forEach((p, i) => {
      const preco = p.priceMinCents === p.priceMaxCents ? formatBrl(p.priceMinCents) : `${formatBrl(p.priceMinCents)} a ${formatBrl(p.priceMaxCents)}`;
      const med = p.dimensions.slice(0, 2).join("; "), mat = p.materials.slice(0, 1).join("");
      linhas.push(`  ${i + 1}. ${p.title} — ${preco}${p.available ? "" : " (indisponível)"} — id ${p.productId}${med ? ` — medidas na ficha: ${med}` : ""}${mat ? ` — material: ${mat}` : ""}`);
    });
    linhas.push("  Preço, medidas e material destes produtos já estão acima (dados da ficha): para comparar ou responder sobre eles, use-os direto — só chame detalhar_produto se precisar de um dado que não está aqui.");
    linhas.push("  Se a mensagem atual for um assunto novo, NÃO retome esses produtos.");
  }
  const espaco = availableSpaceCm(params.currentText);
  if (espaco) linhas.push(`ESPAÇO DISPONÍVEL INFORMADO: ${espaco} cm. Recomende só peças/variantes cuja medida da FICHA caiba (diga a medida) e, se nenhuma couber, diga com naturalidade; nunca deduza medida.`);
  if (state.orcamentoMaxCents) {
    linhas.push(`ORÇAMENTO DO CLIENTE: até ${formatBrl(state.orcamentoMaxCents)} por unidade. As buscas e os cartões já vêm dentro desse valor; não ofereça nada acima sem o cliente pedir (nem tamanho/variante acima do valor) e não mencione este mecanismo — fale só "dentro do seu orçamento".`);
  }
  if (state.quantidade && state.quantidade > 1) {
    linhas.push(`QUANTIDADE MENCIONADA: ${state.quantidade} unidades. Total = preço unitário × ${state.quantidade}:`);
    for (const p of params.lastProducts) linhas.push(`  ${p.title}: ${state.quantidade} × ${formatBrl(p.priceMinCents)} = ${formatBrl(p.priceMinCents * state.quantidade)}`);
  }
  if (params.page) {
    linhas.push(`PÁGINA ATUAL: o visitante está vendo o produto "${params.page.title}" (id ${params.page.productId}). "Esse", "ele", "qual o tamanho" sem outro contexto se referem a ele.`);
  }
  if (params.pageKind) linhas.push(`TIPO DE PÁGINA: ${params.pageKind}. A página atual é contexto AUXILIAR: se a conversa em andamento trata claramente de outro assunto/produto, ela prevalece; referências como "essa", "dessa peça", "o tamanho dela" sem outro contexto = produto da página.`);
  if (params.collection) linhas.push(`COLEÇÃO ATUAL: o visitante está navegando pela coleção "${params.collection}".`);
  if (params.pageVariant) linhas.push(`VARIANTE SELECIONADA NA PÁGINA: ${params.pageVariant.variantTitle ?? params.pageVariant.title}.`);
  if (state.nomeCliente) linhas.push(`NOME DO CLIENTE: ${state.nomeCliente} (use com naturalidade, de vez em quando; não em toda mensagem).`);
  if (params.cart) {
    if (params.cart.lines.length) {
      linhas.push("CARRINHO ATUAL DO VISITANTE (lido no navegador dele e conferido no catálogo; o valor oficial é sempre o do carrinho/checkout da loja):");
      for (const l of params.cart.lines) linhas.push(`  - ${l.quantity}× ${l.title}${l.variantTitle ? ` (${l.variantTitle})` : ""} — ${formatBrl(l.unitCents)} cada — id ${l.productId}, variante ${l.variantId}`);
      linhas.push(`  Subtotal informativo: ${formatBrl(params.cart.subtotalCents)}. Itens do carrinho NÃO são sugeridos de novo. Só adicione/remova via proposta (o visitante confirma com um toque).`);
    } else {
      linhas.push("CARRINHO ATUAL DO VISITANTE: vazio.");
    }
  }
  if (params.recusados && params.recusados.length) {
    linhas.push(`PRODUTOS QUE O CLIENTE DISPENSOU (não sugira de novo, salvo se ele pedir): ${params.recusados.map((p) => p.title).join("; ")}.`);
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


const NAME_STOP = new Set(["oi", "ola", "bom", "boa", "dia", "tarde", "noite", "tudo", "bem", "sim", "nao", "obrigado", "obrigada", "ok", "teste", "ajuda", "preciso", "quero", "procuro", "gostaria", "presente", "presentes", "casa", "cozinha", "maquiagem", "organizacao", "mesa", "posta", "banheiro", "sala", "cafe", "vinho", "joias", "closet", "quadro", "decoracao", "organizador", "oi tudo", "tchau", "por", "favor", "preco", "valor", "frete", "pix", "promocao", "desconto", "cupom", "ver", "olhando", "so", "apenas", "pessoa", "equipe", "humano", "atendente", "vendedora", "whatsapp", "personalizado", "personalizacao", "orcamento", "outro", "outra", "mais", "menos", "barato", "caro", "grande", "pequeno", "tamanho", "cor", "preto", "branco", "transparente", "ola tudo"]);

function titleCaseName(raw: string): string {
  return raw.trim().split(/\s+/).slice(0, 3).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ").slice(0, 40);
}

/**
 * Nome do cliente, SEM IA e sem adivinhação: só (a) frases explícitas ("me chamo X", "meu nome é X",
 * "pode me chamar de X", "na verdade é X") ou (b) resposta curta e capitalizada à pergunta de abertura,
 * quando for a PRIMEIRA mensagem e a palavra não for saudação/produto/termo comum do catálogo.
 * Nunca trata "Procuro porta vinho" ou "Bandeja" como nome.
 */
export function extractVisitorName(text: string, opts: { firstMessage: boolean; vocab: Set<string> }): string | null {
  const t = text.trim().replace(/[.!]+$/, "");
  const ok = (cand: string): string | null => {
    const words = cand.trim().split(/\s+/).filter(Boolean).slice(0, 3);
    if (!words.length || words.some((w) => w.length < 2 || w.length > 20)) return null;
    for (const w of words) { const n = normalizeText(w); if (NAME_STOP.has(n) || opts.vocab.has(n)) return null; }
    return titleCaseName(words.join(" "));
  };
  const explicit = t.match(/(?:me chamo|meu nome (?:é|e|:)|pode me chamar de|aqui (?:é|e) (?:a|o)|na verdade (?:me chamo|meu nome (?:é|e)|é))\s+([A-Za-zÀ-ÿ]{2,20}(?:\s+[A-Za-zÀ-ÿ]{2,20}){0,2})/i);
  if (explicit) {
    const stop = /^(e|mas|que|procuro|quero|preciso|gostaria|queria|estou|to|tô)$/i;
    const parts: string[] = [];
    for (const w of explicit[1].split(/\s+/)) { if (stop.test(w)) break; parts.push(w); }
    return ok(parts.join(" "));
  }
  if (opts.firstMessage && /^[A-ZÀ-Ý][A-Za-zÀ-ÿ]{1,19}(?:\s+[A-ZÀ-Ý][A-Za-zÀ-ÿ]{1,19})?$/.test(t)) return ok(t);
  return null;
}
