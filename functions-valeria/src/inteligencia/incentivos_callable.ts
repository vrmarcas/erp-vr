/**
 * inteligencia/incentivos_callable.ts — Fase 5 (5.10): Central → "Incentivos comerciais" (SÓ Master, MODO DEMONSTRAÇÃO).
 *  - regras e custos ficam em `valeria_incentivos_demo` (coleção isolada; nada é lido pela ValerIA nem pela loja);
 *  - produtos da demonstração são FICTÍCIOS; nenhum cupom real, nenhuma ativação;
 *  - "prontidão dos dados" lê (somente leitura, só agregados) o custo cadastrado no ERP (`vitre_produtos`) e o
 *    catálogo da loja em cache, para dizer se já dá para calcular o impacto de um desconto.
 */
import * as admin from "firebase-admin";
import { readCatalogSnapshot } from "../web_channel/shopify_catalog";
import {
  aplicarAcaoRegra, analisarMargem, CUSTOS_NAO_INFORMADOS, custosFaltantes, TIPO_ROTULO, CANAL_ROTULO, validarRegra, ofertaPermitida,
  type AcaoRegra, type CustosComerciais, type ProdutoMargem, type RegraIncentivo, type TipoIncentivo, type Canal,
} from "./incentivos_core";
import { calcularVariante, custosParaIncentivos, PARAMETROS_VAZIOS, PARAMETROS_DEMO, VARIANTES_DEMO, ROTULO_PARAMETRO, CENARIOS, type ParametrosFinanceirosVitre } from "./vitre_financeiro_core";

export const INCENTIVOS_DEMO_COL = "valeria_incentivos_demo";
const DIA = 86400_000;

export const PRODUTOS_DEMO: ProdutoMargem[] = [
  { produtoId: "demo_p1", nome: "Organizador Fictício Lumi", precoCents: 18990, custoCents: 4200, colecoes: ["demo_maquiagem"] },
  { produtoId: "demo_p2", nome: "Bandeja Fictícia Terni", precoCents: 12990, custoCents: 3100, colecoes: ["demo_lavabo"] },
  { produtoId: "demo_p3", nome: "Porta Cápsulas Fictício Cubo", precoCents: 9990, custoCents: 2600, colecoes: ["demo_cafe"] },
  { produtoId: "demo_p4", nome: "Kit Fictício Penteadeira", precoCents: 34990, custoCents: 9800, colecoes: ["demo_maquiagem", "demo_kits"] },
  { produtoId: "demo_p5", nome: "Saboneteira Fictícia (sem custo no ERP)", precoCents: 7990, custoCents: null, colecoes: ["demo_lavabo"] },
];

function regraDemo(id: string, tipo: TipoIncentivo, over: Partial<RegraIncentivo>, now: number): RegraIncentivo {
  return {
    id, tipo, nome: `${TIPO_ROTULO[tipo]} (exemplo fictício)`, textoOficial: "Texto oficial a definir pela equipe.",
    desconto: { tipo: "percentual", valor: 10 }, descontoMaximoCents: 3000, margemMinimaPct: null, valorMinimoCompraCents: null,
    elegiveis: { produtoIds: [], colecoes: ["demo_maquiagem"] }, excluidos: { produtoIds: [] },
    validade: { inicio: now, fim: now + 30 * DIA }, limites: { total: 100, porCliente: 1 }, acumulavel: false, canais: ["chat_site"],
    codigoCupomExterno: null, estado: "rascunho", usos: { concedidos: 0, utilizados: 0, porCliente: {} },
    auditoria: [{ em: now, por: "demonstracao", acao: "criada", detalhe: "exemplo fictício — valores ilustrativos, não são sugestão" }], ...over,
  };
}
export function regrasIniciaisDemo(now: number): RegraIncentivo[] {
  return [
    regraDemo("demo_primeira", "primeira_compra", { canais: ["site_exibicao", "chat_site"], elegiveis: { produtoIds: [], colecoes: ["demo_maquiagem", "demo_lavabo"] } }, now),
    regraDemo("demo_recuperacao", "recuperacao_carrinho", { canais: ["recuperacao_whatsapp", "recuperacao_email"], elegiveis: { produtoIds: [], colecoes: ["demo_kits"] } }, now),
    regraDemo("demo_ticket", "ticket_medio", { desconto: { tipo: "valor", valor: 1500 }, descontoMaximoCents: null, valorMinimoCompraCents: 30000, elegiveis: { produtoIds: [], colecoes: ["demo_maquiagem", "demo_kits"] } }, now),
    regraDemo("demo_campanha", "campanha", { canais: ["site_exibicao"], elegiveis: { produtoIds: [], colecoes: ["demo_cafe"] } }, now),
    regraDemo("demo_recorrente", "cliente_recorrente", { condicao: { comprasAnteriores: 1 }, canais: ["chat_site", "whatsapp"], elegiveis: { produtoIds: [], colecoes: ["demo_lavabo"] } }, now),
  ];
}

const db = () => admin.firestore();
async function lerEstadoDemo(now: number): Promise<{ regras: RegraIncentivo[]; custos: CustosComerciais }> {
  const snap = await db().collection(INCENTIVOS_DEMO_COL).get();
  const regras = snap.docs.filter((d) => d.id.startsWith("regra_")).map((d) => d.data() as RegraIncentivo);
  const c = snap.docs.find((d) => d.id === "custos_comerciais");
  // Fase 5: os custos dos incentivos vêm da estrutura financeira (uma fonte só) quando ela estiver completa.
  const pf = snap.docs.find((d) => d.id === "parametros_financeiros");
  const derivados = pf ? custosParaIncentivos({ ...PARAMETROS_VAZIOS, ...(pf.data() as Partial<ParametrosFinanceirosVitre>) }) : null;
  const proprios = c ? { ...CUSTOS_NAO_INFORMADOS, ...(c.data() as Partial<CustosComerciais>) } : CUSTOS_NAO_INFORMADOS;
  return { regras: (regras.length ? regras : regrasIniciaisDemo(now)).sort((a, b) => a.id.localeCompare(b.id)), custos: derivados ?? proprios };
}

function visao(regras: RegraIncentivo[], custos: CustosComerciais) {
  return {
    modo: "DEMONSTRACAO", aviso: "MODO DEMONSTRAÇÃO — produtos e valores fictícios; nenhum cupom real; nada é oferecido a clientes.",
    tipos: TIPO_ROTULO, canais: CANAL_ROTULO, produtos: PRODUTOS_DEMO, custos, custosFaltantes: custosFaltantes(custos),
    regras: regras.map((r) => ({ ...r, validacao: validarRegra(r), margem: analisarMargem(r, PRODUTOS_DEMO, custos) })),
    diferencaCanais: "Exibir no site/chat é para quem já está comprando. WhatsApp e recuperação são ENVIOS externos: exigem consentimento do contato, Meta/Yever ativas e sua autorização — bloqueados nesta fase.",
  };
}

export async function consultarIncentivosDemo(now = Date.now()) {
  const { regras, custos } = await lerEstadoDemo(now);
  return visao(regras, custos);
}

export async function acaoIncentivoDemo(uid: string, raw: unknown, now = Date.now()) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const { regras, custos } = await lerEstadoDemo(now);
  if (o.acao === "custos") {
    const c = (o.custos && typeof o.custos === "object" ? o.custos : {}) as Record<string, unknown>;
    const novo: CustosComerciais = { ...CUSTOS_NAO_INFORMADOS };
    for (const k of Object.keys(novo) as Array<keyof CustosComerciais>) { const v = c[k]; novo[k] = v === null || v === "" || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null; }
    await db().collection(INCENTIVOS_DEMO_COL).doc("custos_comerciais").set({ ...novo, atualizadoPor: uid, atualizadoEm: now });
    return { ok: true, ...visao(regras, novo) };
  }
  if (o.acao === "simularOferta") {
    const ctx = (o.contexto && typeof o.contexto === "object" ? o.contexto : {}) as Record<string, unknown>;
    const canal = String(ctx.canal ?? "chat_site") as Canal;
    const colecoesPorProduto = Object.fromEntries(PRODUTOS_DEMO.map((p) => [p.produtoId, p.colecoes]));
    const oferta = ofertaPermitida(regras, { canal, produtoIds: Array.isArray(ctx.produtoIds) ? (ctx.produtoIds as unknown[]).map(String) : [], colecoesPorProduto, subtotalCents: Number(ctx.subtotalCents) || 0, clienteId: null, comprasAnteriores: ctx.comprasAnteriores == null ? null : Number(ctx.comprasAnteriores), jaTemPromocao: ctx.jaTemPromocao === true, now, canaisExternosLiberados: false, consentimentoContato: false });
    return { ok: true, modo: "DEMONSTRACAO", oferta, explicacao: oferta ? "A ValerIA poderia repetir APENAS este texto oficial." : "Nenhuma regra aprovada, vigente e autorizada para este canal/contexto: a ValerIA não oferece nada." };
  }
  const id = String(o.id ?? "");
  const atual = regras.find((r) => r.id === id) ?? null;
  let acao: AcaoRegra;
  if (o.acao === "salvar") {
    if (!o.regra || typeof o.regra !== "object") return { ok: false, erro: "REGRA_OBRIGATORIA" };
    const r = o.regra as RegraIncentivo;
    if (!/^demo_[a-z0-9_]{2,40}$/.test(String(r.id))) return { ok: false, erro: "ID_DEMO_INVALIDO" };
    acao = { acao: "salvar", regra: { ...r, codigoCupomExterno: r.codigoCupomExterno ? String(r.codigoCupomExterno).slice(0, 40) : null } };
  } else if (o.acao === "aprovar") acao = { acao: "aprovar" };
  else if (o.acao === "pausar") acao = { acao: "pausar", motivo: String(o.motivo ?? "") };
  else if (o.acao === "reativar") acao = { acao: "reativar" };
  else if (o.acao === "encerrar") acao = { acao: "encerrar", motivo: String(o.motivo ?? "") };
  else return { ok: false, erro: "ACAO_INVALIDA" };
  const base = acao.acao === "salvar" ? (regras.find((r) => r.id === (acao as { regra: RegraIncentivo }).regra.id) ?? null) : atual;
  const res = aplicarAcaoRegra(base, acao, uid, PRODUTOS_DEMO, custos, now);
  if (!res.ok) return res;
  // primeira gravação materializa os exemplos (a coleção é só da demonstração)
  const batch = db().batch();
  const todas = [...regras.filter((r) => r.id !== res.regra.id), res.regra];
  for (const r of todas) batch.set(db().collection(INCENTIVOS_DEMO_COL).doc(`regra_${r.id}`), r);
  await batch.commit();
  return { ok: true, ...visao(todas.sort((a, b) => a.id.localeCompare(b.id)), custos) };
}

/** Somente leitura, só agregados: o ERP tem custo suficiente para calcular o impacto de um desconto? */
export async function prontidaoDadosIncentivos() {
  const prods = await db().collection("vitre_produtos").select("sku", "custo", "precoVenda", "status").get();
  const ok = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x > 0;
  const erp = new Map<string, { custo: unknown; preco: unknown }>();
  prods.docs.forEach((d) => erp.set(String(d.get("sku") ?? d.id).trim().toUpperCase(), { custo: d.get("custo"), preco: d.get("precoVenda") }));
  const snap = await readCatalogSnapshot();
  const variantes = snap ? snap.products.flatMap((p) => p.variants.map((v) => ({ sku: v.sku ? v.sku.trim().toUpperCase() : null, priceCents: v.priceCents }))) : [];
  const casadas = variantes.filter((v) => v.sku && erp.has(v.sku));
  const comCusto = casadas.filter((v) => ok(erp.get(v.sku as string)!.custo));
  const precoDiverge = casadas.filter((v) => { const p = erp.get(v.sku as string)!.preco; return ok(p) && Math.abs(Math.round((p as number) * 100) - v.priceCents) > 50; });
  return {
    modo: "LEITURA",
    erp: { produtosCadastrados: prods.size, comCusto: [...erp.values()].filter((x) => ok(x.custo)).length },
    loja: snap ? { variantes: variantes.length, semSku: variantes.filter((v) => !v.sku).length, casadasComErp: casadas.length, comCustoNoErp: comCusto.length, precoErpDiferenteDaLoja: precoDiverge.length } : null,
    custosComerciaisNoErp: { disponiveis: false, faltam: ["taxa do gateway/Yever", "taxa/antecipação do parcelamento", "desconto Pix", "impostos", "embalagem", "frete subsidiado"] },
    conclusao: "O custo do produto existe para a maior parte das variantes da loja, mas o ERP não tem os custos comerciais variáveis. Sem eles, a margem após desconto não é confiável: nenhuma regra pode ser aprovada até a equipe informar esses custos e corrigir as variantes sem custo/SKU.",
  };
}

// ── Fase 5: estrutura financeira da Vitre (DEMONSTRAÇÃO isolada; produtos e parâmetros fictícios) ──────────────
const PF_DOC = "parametros_financeiros";
function visaoFinanceira(p: ParametrosFinanceirosVitre, origem: "vazio" | "salvo") {
  return {
    modo: "DEMONSTRACAO", aviso: "MODO DEMONSTRAÇÃO — parâmetros e produtos fictícios; nenhum cadastro oficial é lido ou alterado.",
    origem, parametros: p, rotulos: ROTULO_PARAMETRO, cenarios: CENARIOS,
    variantes: VARIANTES_DEMO.map((v) => calcularVariante(v, p)),
    alimentaIncentivos: custosParaIncentivos(p) != null,
    destinoFinal: "erp_config.vitre.financeiro (impostos = erp_config.financeiro.impostos; parcelas no formato de erp_config.parcelamento)",
  };
}
export async function consultarFinanceiroDemo() {
  const s = await db().collection(INCENTIVOS_DEMO_COL).doc(PF_DOC).get();
  return s.exists ? visaoFinanceira({ ...PARAMETROS_VAZIOS, ...(s.data() as Partial<ParametrosFinanceirosVitre>) }, "salvo") : visaoFinanceira(PARAMETROS_VAZIOS, "vazio");
}
function limparParametros(raw: unknown): ParametrosFinanceirosVitre {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown) => (v === null || v === "" || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1e9 ? Number(v) : null);
  const parc = Array.isArray(r.parcelamento) ? (r.parcelamento as Array<Record<string, unknown>>).map((x) => ({ parcelas: Number(x.parcelas), taxa: Number(x.taxa) })).filter((x) => Number.isInteger(x.parcelas) && x.parcelas >= 1 && x.parcelas <= 12 && Number.isFinite(x.taxa) && x.taxa >= 0 && x.taxa <= 50) : null;
  const emb = r.embalagemPorCaixaCents && typeof r.embalagemPorCaixaCents === "object" ? Object.fromEntries(Object.entries(r.embalagemPorCaixaCents as Record<string, unknown>).filter(([k, v]) => /^[0-9X.]{3,20}$/i.test(k) && n(v) != null).map(([k, v]) => [k.toUpperCase(), n(v) as number])) : null;
  return { impostosPct: n(r.impostosPct), descontoPixPct: n(r.descontoPixPct), taxaPixPct: n(r.taxaPixPct), taxaYeverPct: n(r.taxaYeverPct), taxaYeverFixaCents: n(r.taxaYeverFixaCents),
    parcelamento: parc && parc.length ? parc : null, antecipacaoPct: n(r.antecipacaoPct), embalagemPorCaixaCents: emb && Object.keys(emb).length ? emb : null,
    freteSubsidiadoCents: n(r.freteSubsidiadoCents), margemMinimaPct: n(r.margemMinimaPct),
    taxaBoletoPct: n(r.taxaBoletoPct), taxaBoletoFixaCents: n(r.taxaBoletoFixaCents), fretePctDoPreco: n(r.fretePctDoPreco) };
}
export async function salvarFinanceiroDemo(uid: string, raw: unknown) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = o.exemplo === true ? PARAMETROS_DEMO : limparParametros(o.parametros);
  await db().collection(INCENTIVOS_DEMO_COL).doc(PF_DOC).set({ ...p, atualizadoPor: uid, atualizadoEm: Date.now() });
  return visaoFinanceira(p, "salvo");
}
