/**
 * inteligencia/incentivos_core.ts — Fase 5 (passo 5.10): regras de INCENTIVOS COMERCIAIS cadastradas pelo Master.
 * PURO e determinístico. Nesta fase só existe em MODO DEMONSTRAÇÃO (coleção isolada): nenhum cupom real é criado,
 * nada é ativado em produção, nenhum percentual definitivo é sugerido.
 *
 * Princípios:
 *  - A ValerIA NUNCA cria desconto: só pode OFERECER uma regra aprovada, vigente e com canal autorizado
 *    (`ofertaPermitida`). Sem regra válida → nenhuma oferta.
 *  - Margem: calculada sobre o preço LÍQUIDO após desconto, descontando custo do produto (ERP) e os custos
 *    comerciais variáveis (taxas, impostos, Pix, parcelamento, embalagem, frete subsidiado). Custos comerciais não
 *    informados ⇒ a regra NÃO pode ser aprovada (nunca se presume custo zero). Produto elegível sem custo no ERP ⇒
 *    bloqueia a regra.
 *  - Exibir promoção no próprio site (canal "site_exibicao"/"chat_site", para quem já está comprando) é diferente de
 *    ENVIAR por canal externo (WhatsApp, e-mail de recuperação): os externos exigem consentimento do contato e as
 *    ativações da Meta/Yever — aqui ficam sempre bloqueados (`canaisExternosLiberados=false`).
 *  - Toda mudança, concessão e utilização gera auditoria (quem, quando, o quê).
 */

export type TipoIncentivo = "primeira_compra" | "recuperacao_carrinho" | "ticket_medio" | "campanha" | "cliente_recorrente";
export const TIPO_ROTULO: Record<TipoIncentivo, string> = {
  primeira_compra: "Primeira compra", recuperacao_carrinho: "Recuperação de carrinho", ticket_medio: "Aumento de ticket médio",
  campanha: "Campanha promocional", cliente_recorrente: "Cliente recorrente",
};
export type Canal = "site_exibicao" | "chat_site" | "whatsapp" | "recuperacao_whatsapp" | "recuperacao_email";
export const CANAL_ROTULO: Record<Canal, string> = {
  site_exibicao: "Exibição no site (banner/página)", chat_site: "Chat do site (para quem já está conversando)",
  whatsapp: "WhatsApp (atendimento)", recuperacao_whatsapp: "Recuperação por WhatsApp", recuperacao_email: "Recuperação por e-mail (Yever)",
};
export const CANAIS_EXTERNOS: Canal[] = ["whatsapp", "recuperacao_whatsapp", "recuperacao_email"];

export type EstadoRegra = "rascunho" | "aprovada" | "pausada" | "encerrada";

export interface RegraIncentivo {
  id: string; tipo: TipoIncentivo; nome: string;
  /** Texto oficial que a ValerIA pode repetir (nada além dele). */
  textoOficial: string;
  desconto: { tipo: "percentual" | "valor"; valor: number }; // percentual 0–100; valor em centavos
  descontoMaximoCents: number | null;
  margemMinimaPct: number | null; // obrigatória para aprovar
  valorMinimoCompraCents: number | null;
  elegiveis: { produtoIds: string[]; colecoes: string[] }; // vazio = nenhum (nunca "todos" implícito)
  excluidos: { produtoIds: string[] };
  validade: { inicio: number | null; fim: number | null };
  limites: { total: number | null; porCliente: number | null };
  acumulavel: boolean;
  canais: Canal[];
  /** Código criado pela EQUIPE na Shopify/Yever (a ValerIA nunca cria). Opcional na demonstração. */
  codigoCupomExterno: string | null;
  /** Só para ticket médio / recorrente. */
  condicao?: { minimoItens?: number | null; comprasAnteriores?: number | null };
  estado: EstadoRegra;
  usos: { concedidos: number; utilizados: number; porCliente: Record<string, number> };
  auditoria: Array<{ em: number; por: string; acao: string; detalhe?: string }>;
}

/** Custos comerciais variáveis (percentuais sobre o preço líquido; valores em centavos por pedido). null = NÃO informado. */
export interface CustosComerciais {
  taxaGatewayPct: number | null; taxaParcelamentoPct: number | null; descontoPixPct: number | null; impostosPct: number | null;
  embalagemCents: number | null; freteSubsidiadoCents: number | null; outrosPct: number | null;
}
export const CUSTOS_NAO_INFORMADOS: CustosComerciais = { taxaGatewayPct: null, taxaParcelamentoPct: null, descontoPixPct: null, impostosPct: null, embalagemCents: null, freteSubsidiadoCents: null, outrosPct: null };
export function custosFaltantes(c: CustosComerciais): string[] {
  return (Object.keys(CUSTOS_NAO_INFORMADOS) as Array<keyof CustosComerciais>).filter((k) => c[k] == null || !Number.isFinite(c[k] as number) || (c[k] as number) < 0);
}

export interface ProdutoMargem { produtoId: string; nome: string; precoCents: number; custoCents: number | null; colecoes: string[] }

export function produtosElegiveis(r: RegraIncentivo, produtos: ProdutoMargem[]): ProdutoMargem[] {
  const ex = new Set(r.excluidos.produtoIds);
  return produtos.filter((p) => !ex.has(p.produtoId) && (r.elegiveis.produtoIds.includes(p.produtoId) || p.colecoes.some((c) => r.elegiveis.colecoes.includes(c))));
}

export function descontoCents(r: RegraIncentivo, precoCents: number): number {
  const bruto = r.desconto.tipo === "percentual" ? Math.round((precoCents * r.desconto.valor) / 100) : r.desconto.valor;
  return Math.max(0, Math.min(precoCents, r.descontoMaximoCents != null ? Math.min(bruto, r.descontoMaximoCents) : bruto));
}

export interface AnaliseMargem { ok: boolean; bloqueios: string[]; porProduto: Array<{ produtoId: string; nome: string; precoLiquidoCents: number; margemPct: number | null; abaixoDoMinimo: boolean; semCusto: boolean }> }

/** Margem de contribuição após o desconto = (líquido − custo − custos variáveis) / líquido. */
export function analisarMargem(r: RegraIncentivo, produtos: ProdutoMargem[], custos: CustosComerciais): AnaliseMargem {
  const bloqueios: string[] = [];
  const falt = custosFaltantes(custos);
  if (falt.length) bloqueios.push(`CUSTOS_COMERCIAIS_NAO_INFORMADOS: ${falt.join(", ")}`);
  if (r.margemMinimaPct == null) bloqueios.push("MARGEM_MINIMA_NAO_DEFINIDA");
  const el = produtosElegiveis(r, produtos);
  if (!el.length) bloqueios.push("NENHUM_PRODUTO_ELEGIVEL");
  const pctVar = falt.length ? 0 : ((custos.taxaGatewayPct! + custos.taxaParcelamentoPct! + custos.descontoPixPct! + custos.impostosPct! + custos.outrosPct!) / 100);
  const fixo = falt.length ? 0 : custos.embalagemCents! + custos.freteSubsidiadoCents!;
  const porProduto = el.map((p) => {
    const liquido = p.precoCents - descontoCents(r, p.precoCents);
    if (p.custoCents == null || !(p.custoCents > 0)) return { produtoId: p.produtoId, nome: p.nome, precoLiquidoCents: liquido, margemPct: null, abaixoDoMinimo: true, semCusto: true };
    const margem = liquido > 0 && !falt.length ? (liquido - p.custoCents - liquido * pctVar - fixo) / liquido : null;
    const pct = margem == null ? null : Math.round(margem * 1000) / 10;
    return { produtoId: p.produtoId, nome: p.nome, precoLiquidoCents: liquido, margemPct: pct, abaixoDoMinimo: pct == null || (r.margemMinimaPct != null && pct < r.margemMinimaPct), semCusto: false };
  });
  const semCusto = porProduto.filter((x) => x.semCusto).length;
  if (semCusto) bloqueios.push(`PRODUTOS_SEM_CUSTO_NO_ERP: ${semCusto}`);
  const abaixo = porProduto.filter((x) => !x.semCusto && x.abaixoDoMinimo && x.margemPct != null).length;
  if (abaixo) bloqueios.push(`MARGEM_ABAIXO_DO_MINIMO: ${abaixo} produto(s)`);
  return { ok: bloqueios.length === 0, bloqueios, porProduto };
}

/** Validação estrutural (independe de custos). */
export function validarRegra(r: RegraIncentivo): string[] {
  const e: string[] = [];
  if (!r.nome.trim()) e.push("NOME_OBRIGATORIO");
  if (!r.textoOficial.trim() || r.textoOficial.length > 300) e.push("TEXTO_OFICIAL_INVALIDO");
  if (r.desconto.tipo === "percentual" && !(r.desconto.valor > 0 && r.desconto.valor <= 100)) e.push("PERCENTUAL_INVALIDO");
  if (r.desconto.tipo === "valor" && !(Number.isInteger(r.desconto.valor) && r.desconto.valor > 0)) e.push("VALOR_INVALIDO");
  if (r.desconto.tipo === "percentual" && r.descontoMaximoCents == null) e.push("DESCONTO_MAXIMO_OBRIGATORIO_PARA_PERCENTUAL");
  if (!r.validade.inicio || !r.validade.fim || r.validade.fim <= r.validade.inicio) e.push("VALIDADE_OBRIGATORIA");
  if (r.limites.total == null || r.limites.porCliente == null) e.push("LIMITES_OBRIGATORIOS");
  if (!r.canais.length) e.push("CANAL_OBRIGATORIO");
  if (r.tipo === "recuperacao_carrinho" && r.canais.some((c) => c === "site_exibicao")) e.push("RECUPERACAO_NAO_E_EXIBICAO_PUBLICA");
  if (r.tipo === "ticket_medio" && r.valorMinimoCompraCents == null) e.push("TICKET_MEDIO_EXIGE_VALOR_MINIMO");
  if (r.tipo === "cliente_recorrente" && !(r.condicao?.comprasAnteriores && r.condicao.comprasAnteriores >= 1)) e.push("RECORRENTE_EXIGE_COMPRAS_ANTERIORES");
  if (/\b(\d{1,3}\s?%|r\$\s?\d)/i.test(r.textoOficial) && r.desconto.tipo === "percentual" && !r.textoOficial.includes(`${r.desconto.valor}%`)) e.push("TEXTO_OFICIAL_DIVERGE_DO_DESCONTO");
  return e;
}

export type AcaoRegra = { acao: "salvar"; regra: RegraIncentivo } | { acao: "aprovar" } | { acao: "pausar"; motivo: string } | { acao: "reativar" } | { acao: "encerrar"; motivo: string };

/** Ciclo de vida com auditoria. "aprovar" exige regra válida E margem verificada (custos informados). */
export function aplicarAcaoRegra(atual: RegraIncentivo | null, a: AcaoRegra, por: string, produtos: ProdutoMargem[], custos: CustosComerciais, now: number): { ok: true; regra: RegraIncentivo } | { ok: false; erro: string; detalhes?: string[] } {
  const log = (r: RegraIncentivo, acao: string, detalhe?: string): RegraIncentivo => ({ ...r, auditoria: [...r.auditoria, { em: now, por, acao, ...(detalhe ? { detalhe } : {}) }].slice(-200) });
  if (a.acao === "salvar") {
    if (atual && atual.estado !== "rascunho" && atual.estado !== "pausada") return { ok: false, erro: "ESTADO_NAO_PERMITE_EDICAO" };
    const r: RegraIncentivo = { ...a.regra, estado: "rascunho", usos: atual?.usos ?? { concedidos: 0, utilizados: 0, porCliente: {} }, auditoria: atual?.auditoria ?? [] };
    return { ok: true, regra: log(r, atual ? "editada" : "criada") };
  }
  if (!atual) return { ok: false, erro: "REGRA_INEXISTENTE" };
  if (a.acao === "aprovar") {
    if (atual.estado !== "rascunho") return { ok: false, erro: "SO_RASCUNHO_PODE_SER_APROVADO" };
    const ev = validarRegra(atual); if (ev.length) return { ok: false, erro: "REGRA_INVALIDA", detalhes: ev };
    const m = analisarMargem(atual, produtos, custos); if (!m.ok) return { ok: false, erro: "MARGEM_NAO_VERIFICADA", detalhes: m.bloqueios };
    return { ok: true, regra: log({ ...atual, estado: "aprovada" }, "aprovada", "margem verificada") };
  }
  if (a.acao === "pausar") { if (atual.estado !== "aprovada") return { ok: false, erro: "SO_APROVADA_PODE_PAUSAR" }; if (!a.motivo.trim()) return { ok: false, erro: "MOTIVO_OBRIGATORIO" }; return { ok: true, regra: log({ ...atual, estado: "pausada" }, "pausada", a.motivo.slice(0, 200)) }; }
  if (a.acao === "reativar") { if (atual.estado !== "pausada") return { ok: false, erro: "SO_PAUSADA_PODE_REATIVAR" }; return { ok: true, regra: log({ ...atual, estado: "rascunho" }, "voltou_a_rascunho", "precisa de nova aprovação") }; }
  if (a.acao === "encerrar") { if (atual.estado === "encerrada") return { ok: false, erro: "JA_ENCERRADA" }; if (!a.motivo.trim()) return { ok: false, erro: "MOTIVO_OBRIGATORIO" }; return { ok: true, regra: log({ ...atual, estado: "encerrada" }, "encerrada", a.motivo.slice(0, 200)) }; }
  return { ok: false, erro: "ACAO_INVALIDA" };
}

export interface ContextoOferta { canal: Canal; produtoIds: string[]; colecoesPorProduto?: Record<string, string[]>; subtotalCents: number; clienteId: string | null; comprasAnteriores: number | null; jaTemPromocao: boolean; now: number; canaisExternosLiberados: boolean; consentimentoContato: boolean }

/**
 * A ÚNICA forma da ValerIA ter uma condição comercial: regra APROVADA, VIGENTE, no canal autorizado, dentro de
 * limites, valor mínimo, elegibilidade e acumulação. Canal externo só com liberação + consentimento. Retorna o texto
 * oficial (nunca um texto gerado).
 */
export function ofertaPermitida(regras: RegraIncentivo[], c: ContextoOferta): { regraId: string; textoOficial: string; codigoCupomExterno: string | null } | null {
  for (const r of regras) {
    if (r.estado !== "aprovada") continue;
    if (!r.validade.inicio || !r.validade.fim || c.now < r.validade.inicio || c.now > r.validade.fim) continue;
    if (!r.canais.includes(c.canal)) continue;
    if (CANAIS_EXTERNOS.includes(c.canal) && (!c.canaisExternosLiberados || !c.consentimentoContato)) continue;
    if (r.limites.total != null && r.usos.concedidos >= r.limites.total) continue;
    if (c.clienteId && r.limites.porCliente != null && (r.usos.porCliente[c.clienteId] ?? 0) >= r.limites.porCliente) continue;
    if (r.valorMinimoCompraCents != null && c.subtotalCents < r.valorMinimoCompraCents) continue;
    if (!r.acumulavel && c.jaTemPromocao) continue;
    if (r.tipo === "primeira_compra" && c.comprasAnteriores !== 0) continue; // desconhecido ≠ primeira compra
    if (r.tipo === "cliente_recorrente" && !(c.comprasAnteriores != null && c.comprasAnteriores >= (r.condicao?.comprasAnteriores ?? 1))) continue;
    const ex = new Set(r.excluidos.produtoIds);
    const elegivel = (id: string) => r.elegiveis.produtoIds.includes(id) || (c.colecoesPorProduto?.[id] ?? []).some((col) => r.elegiveis.colecoes.includes(col));
    if (!c.produtoIds.length || c.produtoIds.some((id) => ex.has(id) || !elegivel(id))) continue;
    return { regraId: r.id, textoOficial: r.textoOficial, codigoCupomExterno: r.codigoCupomExterno };
  }
  return null;
}

/** Auditoria de concessão/utilização (contadores + log). */
export function registrarEvento(r: RegraIncentivo, tipo: "concessao" | "utilizacao", clienteId: string | null, canal: Canal, por: string, now: number): RegraIncentivo {
  const usos = { ...r.usos, porCliente: { ...r.usos.porCliente } };
  if (tipo === "concessao") { usos.concedidos++; if (clienteId) usos.porCliente[clienteId] = (usos.porCliente[clienteId] ?? 0) + 1; } else usos.utilizados++;
  return { ...r, usos, auditoria: [...r.auditoria, { em: now, por, acao: tipo, detalhe: `canal ${canal}${clienteId ? "; cliente pseudonimizado" : ""}` }].slice(-200) };
}
