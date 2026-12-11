/**
 * inteligencia/vitre_financeiro_real.ts — Fase 5: inteligência financeira da Vitre com DADOS REAIS (só Master).
 *
 * Fontes (sem duplicar o que o ERP já tem):
 *  - custo de produção e caixa: `vitre_produtos/{sku}` (somente leitura);
 *  - preço de venda: catálogo da loja em cache (`vitre_shopify_catalog_cache`, somente leitura) — o preço que o cliente paga;
 *  - impostos: `erp_config.financeiro.impostos` (o MESMO parâmetro dos orçamentos; hoje 8,5% = DRE) — somente leitura aqui;
 *  - demais parâmetros comerciais da Vitre + desconto Pix da LOJA: `erp_vr/vitre_financeiro_cfg` (gravação só pelo Master,
 *    com histórico imutável em `vitre_financeiro_cfg_historico`).
 * Não altera preço, cadastro, DRE nem regra de orçamento. Custo desconhecido NUNCA vira zero.
 */
import * as admin from "firebase-admin";
import { readCatalogSnapshot } from "../web_channel/shopify_catalog";
import { calcularVariante, CENARIOS, PARAMETROS_VAZIOS, ROTULO_PARAMETRO, faltantes, normCaixa, type ParametrosFinanceirosVitre, type ResultadoVariante } from "./vitre_financeiro_core";

export const CFG_DOC = "vitre_financeiro_cfg";
export const HIST_COL = "vitre_financeiro_cfg_historico";
const db = () => admin.firestore();

/** Parâmetros que o Master grava aqui (impostos NÃO: vêm de erp_config.financeiro.impostos). */
export type ParametrosGravaveis = Omit<ParametrosFinanceirosVitre, "impostosPct"> & { descontoPixLojaPct: number | null };

export function limparGravaveis(raw: unknown): ParametrosGravaveis {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown, max = 1e9) => (v === null || v === "" || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Math.round(Number(v) * 100) / 100 : null);
  const parc = Array.isArray(r.parcelamento) ? (r.parcelamento as Array<Record<string, unknown>>).map((x) => ({ parcelas: Number(x.parcelas), taxa: Number(x.taxa) }))
    .filter((x) => Number.isInteger(x.parcelas) && x.parcelas >= 1 && x.parcelas <= 12 && Number.isFinite(x.taxa) && x.taxa >= 0 && x.taxa <= 50) : null;
  const emb = r.embalagemPorCaixaCents && typeof r.embalagemPorCaixaCents === "object"
    ? Object.fromEntries(Object.entries(r.embalagemPorCaixaCents as Record<string, unknown>).map(([k, v]) => [normCaixa(k) as string, n(v)]).filter(([k, v]) => /^[0-9X.]{3,20}$/.test(String(k)) && v != null)) as Record<string, number>
    : null;
  return {
    descontoPixLojaPct: n(r.descontoPixLojaPct, 30), descontoPixPct: null, // o cenário Pix usa descontoPixLojaPct (fonte única)
    taxaPixPct: n(r.taxaPixPct, 50), taxaYeverPct: n(r.taxaYeverPct, 50), taxaYeverFixaCents: n(r.taxaYeverFixaCents),
    parcelamento: parc && parc.length ? parc : null, antecipacaoPct: n(r.antecipacaoPct, 50),
    embalagemPorCaixaCents: emb && Object.keys(emb).length ? emb : null, freteSubsidiadoCents: n(r.freteSubsidiadoCents), margemMinimaPct: n(r.margemMinimaPct, 95),
    taxaBoletoPct: n(r.taxaBoletoPct, 50), taxaBoletoFixaCents: n(r.taxaBoletoFixaCents), fretePctDoPreco: n(r.fretePctDoPreco, 300),
  };
}

async function impostosDoErp(): Promise<number | null> {
  const s = await db().collection("erp_vr").doc("erp_config").get();
  try { const v = JSON.parse(String(s.get("data") ?? "{}"))?.financeiro?.impostos; return typeof v === "number" && v >= 0 && v <= 50 ? v : null; } catch { return null; }
}

export interface VarianteLoja { sku: string | null; produto: string; variante: string | null; precoCents: number }
export interface ProdutoErp { sku: string; nome: string; custo: number | null; precoVenda: number | null; embalagem: string | null }

/** PURO: monta a visão a partir dos dados (testável sem Firestore). */
export function montarVisao(loja: VarianteLoja[], erp: ProdutoErp[], gravados: ParametrosGravaveis, impostosPct: number | null) {
  const p: ParametrosFinanceirosVitre = { ...PARAMETROS_VAZIOS, ...gravados, descontoPixPct: gravados.descontoPixLojaPct, impostosPct };
  const porSku = new Map(erp.map((x) => [x.sku.trim().toUpperCase(), x]));
  const variantes = loja.map((v) => {
    const e = v.sku ? porSku.get(v.sku.trim().toUpperCase()) : undefined;
    const r: ResultadoVariante = calcularVariante({ sku: v.sku && e ? v.sku : v.sku && !e ? null : null, nome: v.produto, variante: v.variante, precoLojaCents: v.precoCents,
      custoCents: e && typeof e.custo === "number" && e.custo > 0 ? Math.round(e.custo * 100) : null, caixa: e?.embalagem ?? null }, p);
    const situacao = !v.sku ? "sem_sku" : !e ? "sku_sem_correspondencia" : r.situacao;
    const precoDivergente = !!(e && typeof e.precoVenda === "number" && Math.abs(Math.round(e.precoVenda * 100) - v.precoCents) > 50);
    const minimo = p.margemMinimaPct;
    const insuficiente = r.cenarios.filter((c) => c.calculado && minimo != null && (c.margemPct as number) < minimo).map((c) => c.cenario);
    return { ...r, sku: v.sku, situacao, caixa: e?.embalagem ?? null, precoErpCents: e && typeof e.precoVenda === "number" ? Math.round(e.precoVenda * 100) : null, precoDivergente, margemInsuficienteEm: insuficiente,
      confiavel: situacao === "completa" && !precoDivergente };
  });
  const cont = (f: (x: typeof variantes[number]) => boolean) => variantes.filter(f).length;
  const completude = {
    variantesLoja: variantes.length, comSku: cont((x) => !!x.sku), comCorrespondenciaErp: cont((x) => x.situacao !== "sem_sku" && x.situacao !== "sku_sem_correspondencia"),
    comCustoProducao: cont((x) => !["sem_sku", "sku_sem_correspondencia", "custo_ausente"].includes(x.situacao)),
    comCustoEmbalagem: cont((x) => ["completa", "parametros_faltando"].includes(x.situacao)), calculaveis: cont((x) => x.situacao === "completa"),
    confiaveis: cont((x) => x.confiavel), precoDivergente: cont((x) => x.precoDivergente),
    caixasSemCusto: Array.from(new Set(variantes.filter((x) => x.situacao === "embalagem_sem_custo" && x.caixa).map((x) => normCaixa(x.caixa) as string))).sort(),
    parametrosFaltando: Array.from(new Set(CENARIOS.flatMap((c) => faltantes(p, c)))).map((k) => ROTULO_PARAMETRO[k]).concat(p.margemMinimaPct == null ? [ROTULO_PARAMETRO.margemMinimaPct] : []),
  };
  const porMeio = CENARIOS.map((c) => {
    const ms = variantes.map((v) => v.cenarios.find((x) => x.cenario === c.id)).filter((x) => x && x.calculado).map((x) => x!.margemPct as number);
    return { cenario: c.id, rotulo: c.rotulo, calculadas: ms.length, margemMediaPct: ms.length ? Math.round((ms.reduce((a, b) => a + b, 0) / ms.length) * 10) / 10 : null, margemMinimaObservadaPct: ms.length ? Math.min(...ms) : null };
  });
  const produtos = Array.from(new Set(variantes.map((v) => v.nome))).map((nome) => {
    const vs = variantes.filter((v) => v.nome === nome);
    const ms = vs.flatMap((v) => v.cenarios.filter((c) => c.calculado).map((c) => c.margemPct as number));
    return { produto: nome, variantes: vs.length, calculaveis: vs.filter((v) => v.situacao === "completa").length, margemMinPct: ms.length ? Math.min(...ms) : null, margemMaxPct: ms.length ? Math.max(...ms) : null };
  });
  return { parametros: { ...gravados, impostosPct }, origemImpostos: "Configurações → Financeiro (erp_config.financeiro.impostos)", completude, porMeio, produtos, variantes,
    insuficientes: variantes.filter((v) => v.margemInsuficienteEm.length) };
}

export async function consultarFinanceiroReal() {
  const [cfgSnap, impostos, prods, snap, hist] = await Promise.all([
    db().collection("erp_vr").doc(CFG_DOC).get(), impostosDoErp(),
    db().collection("vitre_produtos").select("sku", "nome", "custo", "precoVenda", "embalagem").get(), readCatalogSnapshot(),
    db().collection(HIST_COL).orderBy("em", "desc").limit(30).get(),
  ]);
  const gravados = limparGravaveis(cfgSnap.exists ? cfgSnap.data() : {});
  const erp: ProdutoErp[] = prods.docs.map((d) => ({ sku: String(d.get("sku") ?? d.id), nome: String(d.get("nome") ?? ""), custo: typeof d.get("custo") === "number" ? d.get("custo") : null,
    precoVenda: typeof d.get("precoVenda") === "number" ? d.get("precoVenda") : null, embalagem: typeof d.get("embalagem") === "string" ? d.get("embalagem") : null }));
  const loja: VarianteLoja[] = snap ? snap.products.flatMap((p) => p.variants.map((v) => ({ sku: v.sku, produto: p.title.split(" | ")[0], variante: v.title && !/^default title$/i.test(v.title) ? v.title : null, precoCents: v.priceCents }))) : [];
  return { modo: "REAL", catalogoAtualizadoEm: snap?.fetchedAt ?? null, ...montarVisao(loja, erp, gravados, impostos),
    historico: hist.docs.map((d) => ({ em: d.get("em"), por: d.get("porNome") || "Master", alteracoes: d.get("alteracoes") })) };
}

/** Grava os parâmetros (só Master) com histórico imutável do que mudou. */
export async function salvarFinanceiroReal(uid: string, nome: string, raw: unknown) {
  const novo = limparGravaveis((raw as { parametros?: unknown })?.parametros);
  const ref = db().collection("erp_vr").doc(CFG_DOC);
  await db().runTransaction(async (tx) => {
    const atual = await tx.get(ref);
    const antes = limparGravaveis(atual.exists ? atual.data() : {});
    const alteracoes = (Object.keys(novo) as Array<keyof ParametrosGravaveis>).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(novo[k]))
      .map((k) => ({ campo: k, antes: antes[k] ?? null, depois: novo[k] ?? null }));
    if (!alteracoes.length) return;
    tx.set(ref, { ...novo, atualizadoPor: uid, atualizadoEm: Date.now() });
    tx.create(db().collection(HIST_COL).doc(), { em: Date.now(), por: uid, porNome: nome.slice(0, 80), alteracoes });
  });
  return consultarFinanceiroReal();
}
