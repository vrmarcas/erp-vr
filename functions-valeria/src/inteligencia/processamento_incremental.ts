/**
 * inteligencia/processamento_incremental.ts — transição da Central para DADOS REAIS (2026-12-10). DESLIGADO:
 * `ANALISE_REAL_HABILITADA = false` e nenhuma rotina chama isto. Só liga com a política aprovada + mudança de código revisada.
 *
 * Desenho:
 *  - Incremental: lê só conversas alteradas depois do cursor (`updatedAt`), em lotes limitados.
 *  - Exclui testes e conversas apagadas (a exclusão pelo visitante remove o conteúdo antes de qualquer análise).
 *  - Agrega por DIA apenas contagens por rótulo de vocabulário fechado — nenhum id de conversa, nome, contato ou trecho.
 *    Por isso os agregados não precisam ser apagados junto com a conversa (não identificam ninguém).
 *  - Exibição: soma os dias do período e só mostra itens com o mínimo de conversas (k-anonimato simples).
 *  - Custo: análise determinística (regras), ZERO chamada de IA; teto de conversas por execução.
 *  - Acesso: só pela callable Master `valeriaInteligencia` (mesmo controle da demonstração).
 */
import { computeInsights, type ConversaInsumo } from "./insights_core";
import { oportunidadesDeResumo, type ResumoInsights } from "./oportunidades";

export const ANALISE_REAL_HABILITADA = false as const;
export const LIMITE_POR_EXECUCAO = 500;

export interface ConversaReal extends ConversaInsumo { updatedAt: number }
export interface AgregadoDia { dia: string; conversas: number; excluidas: number; resumo: ResumoInsights }

const brt = (ms: number) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);

/** Próximo lote após o cursor (ordem estável por updatedAt), já sem testes/apagadas. */
export function selecionarLote(conversas: ConversaReal[], cursor: number, limite = LIMITE_POR_EXECUCAO) {
  const novas = conversas.filter((c) => c.updatedAt > cursor).sort((a, b) => a.updatedAt - b.updatedAt).slice(0, limite);
  return { lote: novas.filter((c) => !c.isTeste && !c.apagada), ignoradas: novas.filter((c) => c.isTeste || c.apagada).length, cursor: novas.length ? novas[novas.length - 1].updatedAt : cursor };
}

/** Agrega o lote por dia com mínimo 1 (contagens brutas por rótulo); o mínimo de exibição é aplicado na soma. */
export function agregarPorDia(lote: ConversaReal[], categoriasCatalogo: string[]): AgregadoDia[] {
  const porDia = new Map<string, ConversaReal[]>();
  for (const c of lote) { const k = brt(c.updatedAt); (porDia.get(k) ?? porDia.set(k, []).get(k)!).push(c); }
  return [...porDia.entries()].map(([dia, cs]) => {
    const r = computeInsights(cs, { minConversas: 1, categoriasCatalogo });
    return { dia, conversas: r.conversasAnalisadas, excluidas: r.excluidas, resumo: r };
  });
}

type Lista = Array<{ rotulo: string; conversas: number }>;
const somaLista = (listas: Lista[], min: number): Lista => {
  const m = new Map<string, number>();
  for (const l of listas) for (const x of l) m.set(x.rotulo, (m.get(x.rotulo) ?? 0) + x.conversas);
  return [...m.entries()].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([rotulo, conversas]) => ({ rotulo, conversas }));
};

/** Soma os dias do período, aplica o mínimo de ocorrências e gera oportunidades acionáveis (mesmas regras da demonstração). */
export function consolidarPeriodo(dias: AgregadoDia[], minConversas = 3) {
  const n = dias.reduce((s, d) => s + d.conversas, 0);
  const pick = (k: keyof Pick<ResumoInsights, "duvidasFrequentes" | "objecoesComerciais" | "produtosProcurados" | "oportunidadesDeProduto" | "melhoriasSugeridas">) => somaLista(dias.map((d) => d.resumo[k] as Lista), minConversas);
  const resumo: ResumoInsights = {
    conversasAnalisadas: n, excluidas: dias.reduce((s, d) => s + d.excluidas, 0), minimoPorItem: minConversas,
    duvidasFrequentes: pick("duvidasFrequentes"), objecoesComerciais: pick("objecoesComerciais"), produtosProcurados: pick("produtosProcurados"),
    oportunidadesDeProduto: pick("oportunidadesDeProduto"), melhoriasSugeridas: pick("melhoriasSugeridas"),
    taxas: { semResultadoNoCatalogo: null, comAdicaoAoCarrinho: null },
  };
  return oportunidadesDeResumo(resumo);
}
