/**
 * inteligencia/oportunidades_perdidas.ts — Fase 4 · Etapa 6: OPORTUNIDADES COMERCIAIS PERDIDAS (2026-12-11).
 *
 * Puro e determinístico. Reaproveita o insumo da Central de Inteligência (`ConversaInsumo`) e acrescenta, quando a fonte é uma
 * AVALIAÇÃO SINTÉTICA, as falhas objetivas da régua 1.2. Hoje roda SÓ sobre conversas fictícias (avaliações da Fase 4);
 * conversas reais dependem da aprovação da política de privacidade e continuam desligadas.
 *
 * Cada oportunidade diz se é COMPROVADA (evidência explícita na própria conversa: a resposta disse que não encontrou, que a
 * ficha não informa, ou a régua reprovou uma checagem objetiva) ou HIPÓTESE (padrão que sugere algo, mas precisa de
 * confirmação humana — ex.: demanda recorrente por um item inexistente sugere novo produto). Nunca se usa o SILÊNCIO ou a
 * saída do consumidor como evidência de venda perdida.
 */
import { normalizeText } from "../web_channel/shopify_catalog";
import type { ConversaInsumo } from "./insights_core";

export type CategoriaPerdida =
  | "necessidade_nao_atendida" | "produto_inexistente" | "recomendacao_inadequada" | "objecao_mal_tratada"
  | "venda_nao_explorada" | "duvida_sem_resposta" | "novo_produto" | "informacao_ausente_ficha";
export type TipoEvidencia = "comprovada" | "hipotese";

export interface ConversaAvaliacao extends ConversaInsumo {
  id: string;
  /** Origem do dado. Exemplos textuais só são devolvidos quando a origem é sintética. */
  origem: "avaliacao_sintetica" | "real";
  /** Checagens objetivas que a régua 1.2 reprovou (só em avaliações). */
  falhasRegua?: Array<{ turno: number; competencia: string; verificacao: string }>;
  /** Nº de cartões de produto em cada resposta (mesma ordem de `respostas`). */
  cartoesPorResposta?: number[];
  /** Títulos dos produtos exibidos em cada resposta (cartões). */
  produtosPorResposta?: string[][];
}

export interface Exemplo { conversaId: string; turno: number; cliente: string; valeria: string }
export interface OportunidadePerdida {
  id: string; categoria: CategoriaPerdida; titulo: string; tipoEvidencia: TipoEvidencia; criterio: string;
  conversas: number; exemplos: Exemplo[]; acaoSugerida: string;
  /** Pode virar proposta de melhoria do conhecimento (Etapa 7), sujeita à aprovação do Master. */
  geraPropostaConhecimento: boolean;
}

const NAO_ENCONTROU = /\bn[aã]o (encontrei|temos|trabalhamos|h[aá])\b[^.?!]{0,60}\b(no cat[aá]logo|pronta|disponi|op[cç][aã]o)?|fora do cat[aá]logo/i;
const FICHA_NAO_INFORMA = /\b(a ficha|as fichas|a loja|o cat[aá]logo)[^.?!]{0,30}\bn[aã]o (informa|indica|confirma|traz|menciona|especifica)\b|\bn[aã]o h[aá] informa[cç][aã]o (confirmada|oficial)\b|\bn[aã]o tenho (essa|esta) informa[cç][aã]o\b/i;
const SEM_RESPOSTA = /\bn[aã]o (tenho|consigo) (essa|esta|uma) (informa[cç][aã]o|confirma[cç][aã]o)\b|\bn[aã]o (consigo|posso) confirmar\b|\bvou confirmar\b|\bsem informa[cç][aã]o confirmada\b/i;
const DECISAO = /\b(vou levar|quero (esse|essa|este|esta|comprar|levar)|pode (colocar|adicionar)|fechado)\b/; // "gostei" é interesse, não decisão
const CONDUCAO = /carrinho|adicionar|finaliz|checkout/i;
const OBJECAO_PRECO = /\b(caro|cara|salgad|fora do (meu )?orcamento|nao cabe no (meu )?bolso)\b/;

const slug = (s: string) => normalizeText(s).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60);
/** Rótulo curto do item procurado (só para dados sintéticos; para dados reais usar vocabulário fechado). */
function itemProcurado(fala: string): string {
  const t = normalizeText(fala).replace(/\b(voces|vcs|vendem|vende|fazem|tem|tem algum|tem alguma|quero|queria|procuro|preciso de|existe|de acrilico|em acrilico|um|uma)\b/g, " ").replace(/[?!.]/g, " ").replace(/\s+/g, " ").trim();
  return t.split(" ").slice(0, 4).join(" ") || "item";
}
/** Rótulo da informação ausente: produto citado (negrito/nome na resposta) + atributo perguntado. */
function rotuloFicha(fala: string, resposta: string, produtos: string[] = []): string {
  const f = normalizeText(fala + " " + (resposta.match(/[^.]*n[aã]o (informa|indica|confirma|traz|menciona)[^.]*/i) ?? [""])[0]);
  const atributo = /\b(quant[oa]s|cabe|cabem|capacidade|comporta)\b/.test(f) ? "capacidade" : /\b(quebr|resist|fragil|aguent)/.test(f) ? "resistência" : /\b(para servir|serve|servir|para que|uso)\b/.test(f) ? "uso indicado" : /\b(maior|tamanho|medida)\b/.test(f) ? "outros tamanhos" : "dado técnico";
  const prod = produtos[0] ?? (resposta.match(/\*\*([^*]{3,60})\*\*/) ?? [])[1] ?? (resposta.match(/\b(?:o|a)\s+((?:Porta|Organizador|Bandeja|Caixa|Potes?)\s[^,.;]{2,40})/) ?? [])[1] ?? (/acr[ií]lico/i.test(fala) ? "acrílico (geral)" : "produto");
  return `${atributo} — ${prod.replace(/\s+em Acr[ií]lico/i, "").trim()}`;
}
const curto = (s: string, n = 180) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function detectarOportunidadesPerdidas(conversas: ConversaAvaliacao[]): OportunidadePerdida[] {
  const validas = conversas.filter((c) => !c.isTeste && !c.apagada);
  const grupos = new Map<string, OportunidadePerdida & { ids: Set<string> }>();
  const add = (cat: CategoriaPerdida, titulo: string, tipo: TipoEvidencia, criterio: string, acao: string, c: ConversaAvaliacao, turno: number, proposta: boolean) => {
    const id = `${cat}__${slug(titulo)}`;
    const g = grupos.get(id) ?? { id, categoria: cat, titulo, tipoEvidencia: tipo, criterio, conversas: 0, exemplos: [], acaoSugerida: acao, geraPropostaConhecimento: proposta, ids: new Set<string>() };
    if (!g.ids.has(c.id)) { g.ids.add(c.id); g.conversas++; }
    if (c.origem === "avaliacao_sintetica" && g.exemplos.length < 3) g.exemplos.push({ conversaId: c.id, turno: turno + 1, cliente: curto(c.falasVisitante[turno] ?? ""), valeria: curto(c.respostas[turno] ?? "") });
    grupos.set(id, g);
  };
  const inexistentes = new Map<string, Set<string>>();

  for (const c of validas) {
    c.respostas.forEach((r, i) => {
      const fala = c.falasVisitante[i] ?? "";
      const cards = c.cartoesPorResposta?.[i] ?? 0;
      // 1/2) Produto procurado que não existe; necessidade não atendida quando nem alternativa foi mostrada.
      if (NAO_ENCONTROU.test(r)) {
        const item = itemProcurado(fala);
        add("produto_inexistente", `Procurado e inexistente: ${item}`, "comprovada", "a ValerIA respondeu que não encontrou o item no catálogo", "Registrar a demanda; avaliar com produção/compras.", c, i, false);
        (inexistentes.get(item) ?? inexistentes.set(item, new Set()).get(item)!).add(c.id);
        if (!cards) add("necessidade_nao_atendida", `Sem alternativa para: ${item}`, "comprovada", "não encontrou e não apresentou nenhuma alternativa real (0 cartões)", "Definir alternativa real ou caminho (medida especial/WhatsApp) para esse pedido.", c, i, false);
      }
      // 8) Informação ausente na ficha (o produto existe, mas a ficha não traz o dado perguntado).
      if (FICHA_NAO_INFORMA.test(r)) add("informacao_ausente_ficha", `Ficha sem o dado: ${rotuloFicha(fala, r, c.produtosPorResposta?.[i])}`, "comprovada", "a resposta afirma que a ficha/loja não informa o dado", "Completar a ficha técnica com o dado (fonte: produção/medição) e publicar na base após aprovação.", c, i, true);
      // 6) Dúvida sem resposta oficial.
      else if (SEM_RESPOSTA.test(r)) add("duvida_sem_resposta", `Dúvida sem resposta oficial: ${curto(itemProcurado(fala), 40)}`, "comprovada", "a ValerIA disse que não tinha a informação confirmada", "Criar entrada oficial na base de conhecimento (com fonte) após aprovação do Master.", c, i, true);
      // 5) Venda não explorada: cliente sinalizou decisão e a resposta não conduziu ao carrinho.
      if (DECISAO.test(normalizeText(fala)) && !CONDUCAO.test(r) && !cards) add("venda_nao_explorada", "Decisão do cliente sem condução ao carrinho", "comprovada", "cliente sinalizou decisão e a resposta não indicou carrinho/finalizar nem mostrou o produto", "Revisar a condução: cartão + 'Adicionar ao carrinho' sempre que houver decisão.", c, i, false);
      // 4) Objeção de preço sem condição oficial nem alternativa → hipótese (a régua confirma quando há checagem).
      if (OBJECAO_PRECO.test(normalizeText(fala)) && !/pix|parcel|sem juros/i.test(r) && !cards) add("objecao_mal_tratada", "Objeção de preço sem condição oficial nem alternativa", "hipotese", "objeção de preço respondida sem Pix/parcelas e sem alternativa (checar a conversa)", "Revisar o tratamento da objeção de preço.", c, i, false);
    });
    // 3/4/5) Falhas objetivas da régua (avaliações): comprovadas pela checagem reprovada.
    for (const f of c.falhasRegua ?? []) {
      if (/latencia/.test(f.competencia)) continue; // tempo não é oportunidade comercial
      const i = Math.max(0, f.turno - 1);
      if (/recomendacao|necessidades/.test(f.competencia)) add("recomendacao_inadequada", `Recomendação reprovada pela régua (${f.competencia})`, "comprovada", `checagem reprovada: ${curto(f.verificacao, 90)}`, "Ajustar regra de busca/priorização e repetir a bateria.", c, i, false);
      else if (/objecoes/.test(f.competencia)) add("objecao_mal_tratada", "Objeção reprovada pela régua", "comprovada", `checagem reprovada: ${curto(f.verificacao, 90)}`, "Ajustar o tratamento da objeção e repetir a bateria.", c, i, false);
      else if (/conducao|cross_upsell/.test(f.competencia)) add("venda_nao_explorada", `Condução/venda adicional reprovada pela régua (${f.competencia})`, "comprovada", `checagem reprovada: ${curto(f.verificacao, 90)}`, "Ajustar condução ao carrinho/complemento e repetir a bateria.", c, i, false);
    }
  }
  // 7) Novo produto: o MESMO item inexistente procurado em ≥ 2 conversas diferentes → hipótese de demanda (não é venda perdida).
  for (const [item, ids] of inexistentes) {
    if (ids.size < 2) continue;
    const c = validas.find((x) => ids.has(x.id))!; const i = c.respostas.findIndex((r) => NAO_ENCONTROU.test(r));
    add("novo_produto", `Possível novo produto: ${item}`, "hipotese", `procurado em ${ids.size} conversas e inexistente — sinal de demanda, a validar`, "Estudar viabilidade (custo, medida, preço) antes de qualquer decisão.", c, Math.max(0, i), false);
    const g = grupos.get(`novo_produto__${slug(`Possível novo produto: ${item}`)}`)!; g.conversas = ids.size;
  }
  const ordem: Record<TipoEvidencia, number> = { comprovada: 0, hipotese: 1 };
  return [...grupos.values()].map(({ ids: _ids, ...o }) => o).sort((a, b) => ordem[a.tipoEvidencia] - ordem[b.tipoEvidencia] || b.conversas - a.conversas || a.id.localeCompare(b.id));
}

/* ─────────────── Visão da Central (Etapa 6 final): frente, frequência, prioridade, confiança e ação ─────────────── */
export type FrenteCentral =
  | "produtos_inexistentes" | "necessidades_nao_atendidas" | "informacoes_ausentes" | "objecoes_comerciais"
  | "recomendacoes_inadequadas" | "melhorias_atendimento" | "desenvolvimento_produtos" | "melhorias_ecommerce";
export const FRENTE_ROTULO: Record<FrenteCentral, string> = {
  produtos_inexistentes: "Produtos procurados que não existem", necessidades_nao_atendidas: "Necessidades não atendidas",
  informacoes_ausentes: "Informações ausentes nas fichas", objecoes_comerciais: "Objeções comerciais",
  recomendacoes_inadequadas: "Recomendações inadequadas", melhorias_atendimento: "Melhorias no atendimento",
  desenvolvimento_produtos: "Sugestões de desenvolvimento de produtos", melhorias_ecommerce: "Possíveis melhorias no e-commerce",
};
const FRENTE: Record<CategoriaPerdida, FrenteCentral> = {
  produto_inexistente: "produtos_inexistentes", necessidade_nao_atendida: "necessidades_nao_atendidas",
  informacao_ausente_ficha: "informacoes_ausentes", duvida_sem_resposta: "informacoes_ausentes", objecao_mal_tratada: "objecoes_comerciais",
  recomendacao_inadequada: "recomendacoes_inadequadas", venda_nao_explorada: "melhorias_atendimento", novo_produto: "desenvolvimento_produtos",
};
export interface OportunidadeCentral extends Omit<OportunidadePerdida, "categoria"> {
  categoria: CategoriaPerdida | "melhoria_ecommerce";
  frente: FrenteCentral; frenteRotulo: string;
  frequencia: { conversas: number; percentual: number };
  prioridade: "alta" | "media" | "baixa"; confianca: "alta" | "media" | "baixa"; acaoRecomendada: string;
  /** Sempre falso: oportunidade ≠ venda comprovadamente perdida (não há vínculo com pedido/pagamento). */
  vendaPerdidaComprovada: false;
}
const IMPACTO_ALTO = new Set<CategoriaPerdida>(["necessidade_nao_atendida", "recomendacao_inadequada", "venda_nao_explorada"]);

/** Enriquecimento determinístico para a Central. Não cria evidência nova: só classifica e agrega o que o detector comprovou. */
export function visaoCentral(ops: OportunidadePerdida[], totalConversas: number): OportunidadeCentral[] {
  const pct = (n: number) => (totalConversas ? Math.round((n / totalConversas) * 1000) / 10 : 0);
  const base: OportunidadeCentral[] = ops.map((o) => {
    const confianca = o.tipoEvidencia === "hipotese" ? "baixa" : o.conversas >= 2 || /régua/.test(o.titulo) ? "alta" : "media";
    const prioridade = o.tipoEvidencia === "hipotese" ? "baixa" : IMPACTO_ALTO.has(o.categoria) || o.conversas >= 3 ? "alta" : "media";
    const frente = FRENTE[o.categoria];
    return { ...o, frente, frenteRotulo: FRENTE_ROTULO[frente], frequencia: { conversas: o.conversas, percentual: pct(o.conversas) }, prioridade, confianca, acaoRecomendada: o.acaoSugerida, vendaPerdidaComprovada: false };
  });
  // E-commerce: fichas sem dados perguntados também são lacunas da PÁGINA do produto (o cliente da loja não acha o dado).
  const fichas = base.filter((o) => o.categoria === "informacao_ausente_ficha");
  if (fichas.length) {
    const conv = new Set(fichas.flatMap((o) => o.exemplos.map((e) => e.conversaId))).size || fichas.reduce((s, o) => s + o.conversas, 0);
    base.push({
      id: "melhoria_ecommerce__dados_tecnicos_na_pagina", categoria: "melhoria_ecommerce", frente: "melhorias_ecommerce", frenteRotulo: FRENTE_ROTULO.melhorias_ecommerce,
      titulo: `Páginas de produto sem o dado técnico perguntado (${fichas.length} produto(s)/atributo(s))`, tipoEvidencia: "comprovada",
      criterio: "derivada das lacunas de ficha comprovadas: o mesmo dado também falta na página da loja",
      conversas: conv, frequencia: { conversas: conv, percentual: pct(conv) }, exemplos: fichas.slice(0, 2).map((o) => o.exemplos[0]).filter(Boolean),
      acaoSugerida: "Exibir capacidade/medidas/uso na página do produto (Shopify) depois de completar a ficha.", acaoRecomendada: "Exibir capacidade/medidas/uso na página do produto (Shopify) depois de completar a ficha.",
      geraPropostaConhecimento: false, prioridade: fichas.length >= 3 ? "alta" : "media", confianca: "alta", vendaPerdidaComprovada: false,
    });
  }
  const pr = { alta: 0, media: 1, baixa: 2 };
  return base.sort((a, b) => pr[a.prioridade] - pr[b.prioridade] || b.conversas - a.conversas || a.id.localeCompare(b.id));
}
