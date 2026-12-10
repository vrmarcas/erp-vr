/**
 * inteligencia/insights_core.ts — Central de Inteligência Estratégica (núcleo PURO, sem rede, 2026-12-10).
 *
 * NÃO ATIVADO: nenhuma rotina lê dados reais com esta finalidade até a política de privacidade consolidada ser aprovada.
 * Desenvolvido e testado só com dados sintéticos.
 *
 * Privacidade por desenho:
 *  - saída só com CONTAGENS e rótulos de um vocabulário fechado (temas, objeções, categorias do catálogo);
 *  - nunca devolve trechos de mensagens, nomes, contatos ou ids de conversa;
 *  - conversas de teste, apagadas pelo visitante ou com menos de `minConversas` ocorrências por item são omitidas
 *    (k-anonimato simples: um item raro poderia identificar alguém).
 */
import { normalizeText } from "../web_channel/shopify_catalog";

export interface ConversaInsumo {
  isTeste?: boolean;
  apagada?: boolean;
  /** Textos escritos pelo visitante (só usados em memória; nunca devolvidos). */
  falasVisitante: string[];
  /** Respostas da ValerIA (para detectar "não encontrei" / encaminhamentos). */
  respostas: string[];
  /** Rastros por turno: motivo de parada, guarda, duração. */
  turnos: Array<{ stopReason?: string; guardResult?: string | null; durationMs?: number; tools?: string[] }>;
  encaminhadoHumano?: boolean;
  encaminhadoWhatsapp?: boolean;
  adicionouCarrinho?: boolean;
}

const TEMAS: Array<[string, RegExp]> = [
  ["prazo de produção/entrega", /\b(prazo|demora|quando chega|entrega|producao)\b/],
  ["frete", /\b(frete|envio|correios|cep)\b/],
  ["troca e devolução", /\b(troca|trocar|devolu|devolver|arrepend|garantia)\b/],
  ["pagamento/parcelamento", /\b(parcel|vezes|pix|boleto|cartao|pagamento)\b/],
  ["medidas", /\b(medida|tamanho|dimens|cabe|caber|altura|largura|cm)\b/],
  ["personalização", /\b(personaliz|logo|gravar|gravacao|nome|sob medida|brinde)\b/],
  ["cuidados e limpeza", /\b(limp|risca|amarel|cuidado|lavar)\b/],
  ["cores e variantes", /\b(cor|cores|fume|preto|branco|transparente|variante)\b/],
];
const OBJECOES: Array<[string, RegExp]> = [
  ["preço alto", /\b(caro|cara|muito caro|salgado|mais barat|desconto|cupom)\b/],
  ["frete/prazo", /\b(frete caro|demora muito|muito tempo|prazo longo)\b/],
  ["tamanho não serve", /\b(pequeno demais|muito pequeno|grande demais|nao cabe|nao serve)\b/],
  ["dúvida de qualidade", /\b(quebra|fragil|resistente|qualidade|aguenta)\b/],
  ["prefere falar com pessoa", /\b(falar com (uma )?(pessoa|vendedor|atendente|humano))\b/],
];

export interface InsightsOpcoes { minConversas?: number; categoriasCatalogo?: string[]; latenciaLentaMs?: number }

const conta = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const ranking = (m: Map<string, number>, min: number) => [...m.entries()].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([rotulo, conversas]) => ({ rotulo, conversas }));

export function computeInsights(conversas: ConversaInsumo[], o: InsightsOpcoes = {}) {
  const min = o.minConversas ?? 3;
  const lento = o.latenciaLentaMs ?? 8000;
  const cats = (o.categoriasCatalogo ?? []).map((c) => [c, normalizeText(c)] as const).filter(([, n]) => n.length >= 3);
  const validas = conversas.filter((c) => !c.isTeste && !c.apagada);
  const temas = new Map<string, number>(), procurados = new Map<string, number>(), objecoes = new Map<string, number>(), oportunidades = new Map<string, number>(), melhorias = new Map<string, number>();
  let semResultado = 0, comCarrinho = 0;
  for (const c of validas) {
    const fala = normalizeText(c.falasVisitante.join(" \n "));
    for (const [rot, re] of TEMAS) if (re.test(fala)) conta(temas, rot);
    for (const [rot, re] of OBJECOES) if (re.test(fala)) conta(objecoes, rot);
    for (const [cat, n] of cats) if (fala.includes(n)) conta(procurados, cat);
    // Oportunidade de produto: a ValerIA disse que não encontrou; o rótulo é a CATEGORIA do catálogo citada pelo
    // visitante (vocabulário fechado) ou "item fora do catálogo" — nunca o texto livre.
    const naoEncontrou = c.respostas.some((r) => /\bn[aã]o encontrei\b|\bn[aã]o temos\b|fora do cat[aá]logo/i.test(r));
    if (naoEncontrou) {
      semResultado++;
      const cat = cats.find(([, n]) => fala.includes(n));
      conta(oportunidades, cat ? `procuram "${cat[0]}" e não encontram a peça desejada` : "item fora do catálogo atual");
    }
    if (c.adicionouCarrinho) comCarrinho++;
    // Melhorias para a ValerIA (operacionais; sem conteúdo de conversa).
    const set = new Set<string>();
    for (const t of c.turnos) {
      const sr = String(t.stopReason ?? "");
      if (/PROVIDER_ERROR|COST_GUARD|MAX_WALL/.test(sr)) set.add("falha/limite do provedor de IA");
      if (/UNVERIFIED_PRICE|PRICE_SENTENCE|MEASURE_STRIPPED/.test(String(t.guardResult ?? ""))) set.add("resposta corrigida pela guarda (preço/medida sem verificação)");
      if ((t.durationMs ?? 0) >= lento) set.add(`resposta lenta (≥ ${Math.round(lento / 1000)} s)`);
      if ((t.tools ?? []).some((x) => /:(VALIDATION_ERROR|NOT_NEEDED)$/.test(x))) set.add("ferramenta chamada sem necessidade/argumento inválido");
    }
    if (c.encaminhadoHumano && !/\b(pessoa|vendedor|atendente|humano|quebr|defeit|pedido)\b/.test(fala)) set.add("encaminhamento ao vendedor sem pedido explícito");
    for (const s of set) conta(melhorias, s);
  }
  const n = validas.length;
  return {
    conversasAnalisadas: n,
    excluidas: conversas.length - n,
    minimoPorItem: min,
    duvidasFrequentes: ranking(temas, min),
    objecoesComerciais: ranking(objecoes, min),
    produtosProcurados: ranking(procurados, min),
    oportunidadesDeProduto: ranking(oportunidades, min),
    melhoriasSugeridas: ranking(melhorias, min),
    taxas: {
      semResultadoNoCatalogo: n ? Math.round((semResultado / n) * 1000) / 10 : null,
      comAdicaoAoCarrinho: n ? Math.round((comCarrinho / n) * 1000) / 10 : null,
    },
  };
}
