/**
 * inteligencia/oportunidades.ts — transforma os agregados de `computeInsights` em OPORTUNIDADES acionáveis
 * (categoria, evidências numéricas, prioridade sugerida e status), para a Central de Inteligência do ERP (2026-12-10).
 * Puro e determinístico; evidências são só números/indicadores — nunca trechos de conversa.
 */
import { computeInsights, type ConversaInsumo, type InsightsOpcoes } from "./insights_core";

export type CategoriaOportunidade =
  | "duvida_recorrente" | "objecao_comercial" | "produto_procurado" | "necessidade_nao_atendida"
  | "novo_produto" | "marketing" | "falha_atendimento" | "melhoria_valeria";
export type Prioridade = "alta" | "media" | "baixa";
export type StatusOportunidade = "nova" | "em_analise" | "em_execucao" | "concluida" | "descartada";
export const STATUS_VALIDOS: readonly StatusOportunidade[] = ["nova", "em_analise", "em_execucao", "concluida", "descartada"];

export interface Oportunidade {
  id: string; categoria: CategoriaOportunidade; titulo: string; acaoSugerida: string;
  evidencias: { conversas: number; percentualDasConversas: number; sinais: string[] };
  prioridade: Prioridade; status: StatusOportunidade;
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60);
const prioridadePor = (pct: number): Prioridade => (pct >= 15 ? "alta" : pct >= 7 ? "media" : "baixa");

const ACOES_TEMA: Record<string, { acao: string; mkt?: string }> = {
  "prazo de produção/entrega": { acao: "Deixar o prazo de produção visível na página do produto e no carrinho.", mkt: "Comunicar o prazo (produção artesanal) em posts e no e-mail de pedido." },
  "frete": { acao: "Revisar a explicação do frete no carrinho.", mkt: "Testar campanha de frete com valor mínimo." },
  "troca e devolução": { acao: "Resumo da política de troca acessível na página do produto.", mkt: "Usar a garantia como argumento de confiança nos anúncios." },
  "pagamento/parcelamento": { acao: "Destacar parcelamento e Pix na página do produto.", mkt: "Campanha destacando 5% no Pix." },
  "medidas": { acao: "Padronizar medidas (L × A × P) e foto com escala nas fichas." },
  "personalização": { acao: "Página de pedidos personalizados com exemplos e prazos.", mkt: "Conteúdo mostrando peças personalizadas para empresas." },
  "cuidados e limpeza": { acao: "Cartão de cuidados no envio e FAQ na loja." },
  "cores e variantes": { acao: "Mostrar todas as variantes com foto na ficha." },
};
const ACOES_OBJECAO: Record<string, string> = {
  "preço alto": "Reforçar valor percebido (material, durabilidade) e destacar Pix/parcelamento.",
  "frete/prazo": "Explicar prazo/frete antes do checkout; avaliar política de frete.",
  "tamanho não serve": "Oferecer tamanhos alternativos ou sob medida.",
  "dúvida de qualidade": "Mostrar espessura/material e depoimentos de clientes.",
  "prefere falar com pessoa": "Garantir resposta rápida da equipe no horário comercial.",
};

export type ResumoInsights = ReturnType<typeof computeInsights>;

export function gerarOportunidades(conversas: ConversaInsumo[], opts: InsightsOpcoes = {}): { oportunidades: Oportunidade[]; resumo: ResumoInsights } {
  return oportunidadesDeResumo(computeInsights(conversas, opts));
}

/** Mesmas regras a partir de um resumo já agregado (processamento incremental de dados reais). */
export function oportunidadesDeResumo(r: ResumoInsights): { oportunidades: Oportunidade[]; resumo: ResumoInsights } {
  const n = Math.max(1, r.conversasAnalisadas);
  const out: Oportunidade[] = [];
  const add = (categoria: CategoriaOportunidade, titulo: string, acaoSugerida: string, conversasN: number, sinais: string[]) => {
    const pct = Math.round((conversasN / n) * 1000) / 10;
    out.push({ id: `${categoria}__${slug(titulo)}`, categoria, titulo, acaoSugerida, evidencias: { conversas: conversasN, percentualDasConversas: pct, sinais }, prioridade: prioridadePor(pct), status: "nova" });
  };
  for (const d of r.duvidasFrequentes) {
    add("duvida_recorrente", `Dúvida recorrente: ${d.rotulo}`, ACOES_TEMA[d.rotulo]?.acao ?? "Responder na página do produto/FAQ.", d.conversas, ["tema detectado nas mensagens do visitante"]);
    if (ACOES_TEMA[d.rotulo]?.mkt) add("marketing", `Marketing: ${d.rotulo}`, ACOES_TEMA[d.rotulo]!.mkt!, d.conversas, ["dúvida recorrente vira mensagem de campanha"]);
  }
  for (const o of r.objecoesComerciais) add("objecao_comercial", `Objeção: ${o.rotulo}`, ACOES_OBJECAO[o.rotulo] ?? "Preparar argumento comercial.", o.conversas, ["objeção expressa pelo visitante"]);
  for (const p of r.produtosProcurados) add("produto_procurado", `Procurado: ${p.rotulo}`, "Garantir destaque, estoque e fotos dessa categoria.", p.conversas, ["categoria do catálogo citada pelo visitante"]);
  for (const o of r.oportunidadesDeProduto) {
    add("necessidade_nao_atendida", `Não atendida: ${o.rotulo}`, "Avaliar com produção se a peça é viável.", o.conversas, ["a ValerIA respondeu que não encontrou a peça"]);
    if (o.conversas >= 5) add("novo_produto", `Novo produto: ${o.rotulo}`, "Estudar lançamento (custo, medida, preço) — demanda recorrente.", o.conversas, ["necessidade não atendida recorrente (≥ 5 conversas)"]);
  }
  for (const m of r.melhoriasSugeridas) {
    const falha = /falha|lenta|guarda/.test(m.rotulo);
    add(falha ? "falha_atendimento" : "melhoria_valeria", falha ? `Falha no atendimento: ${m.rotulo}` : `Melhoria da ValerIA: ${m.rotulo}`, falha ? "Investigar os rastros técnicos do período." : "Ajustar regra/prompt da ValerIA e validar com testes.", m.conversas, ["indicador operacional dos rastros"]);
  }
  const peso: Record<Prioridade, number> = { alta: 0, media: 1, baixa: 2 };
  out.sort((a, b) => peso[a.prioridade] - peso[b.prioridade] || b.evidencias.conversas - a.evidencias.conversas);
  return { oportunidades: out, resumo: r };
}
