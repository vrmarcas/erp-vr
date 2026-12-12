/**
 * Fase 5 · 5.7 — homologação da Central de Inteligência com dados SINTÉTICOS.
 * Nenhuma conversa real; nenhum Firestore real (o único uso de db é um fake em memória).
 */
import * as fs from "fs";
import * as path from "path";
import { computeInsights, type ConversaInsumo } from "../inteligencia/insights_core";
import { gerarOportunidades } from "../inteligencia/oportunidades";
import { detectarOportunidadesPerdidas, type ConversaAvaliacao } from "../inteligencia/oportunidades_perdidas";
import { gerarPropostas, aplicarAcaoFila, estadoInicial, decidirProposta, type PropostaConhecimento, type AcaoFila, type EstadoProposta } from "../inteligencia/propostas_conhecimento";
import { conversasSinteticas, CATEGORIAS_CATALOGO_SINTETICAS } from "../inteligencia/dados_sinteticos";
import { exigirDadosSinteticos, ANALISE_CONVERSAS_REAIS_ATIVA } from "../inteligencia/retencao_relatorio";
import avaliacoes from "../inteligencia/avaliacoes_sinteticas.json";

const conv = (n: number, falas: string[], respostas: string[] = ["Separei opções."], extra: Partial<ConversaInsumo> = {}): ConversaInsumo[] =>
  Array.from({ length: n }, () => ({ falasVisitante: falas, respostas, turnos: [], ...extra }));

describe("5.7 — limiar mínimo de agregados (k-anonimato simples, minConversas=3)", () => {
  const tema = (n: number) => computeInsights([...conv(n, ["Qual o prazo de entrega?"]), ...conv(20, ["oi"])], { minConversas: 3 }).duvidasFrequentes;
  test("abaixo do limiar (2): NÃO aparece", () => expect(tema(2)).toEqual([]));
  test("no limiar (3): aparece com a contagem", () => expect(tema(3)).toEqual([{ rotulo: "prazo de produção/entrega", conversas: 3 }]));
  test("acima do limiar (4): aparece", () => expect(tema(4)[0]).toEqual({ rotulo: "prazo de produção/entrega", conversas: 4 }));
  test("vale para objeções, produtos procurados, oportunidades de produto e melhorias", () => {
    const mk = (n: number) => computeInsights([
      ...conv(n, ["achei muito caro, tem desconto?", "quero porta vinho"], ["Não encontrei porta vinho."], { turnos: [{ stopReason: "PROVIDER_ERROR" }] }), ...conv(10, ["oi"])], { minConversas: 3, categoriasCatalogo: ["porta vinho"] });
    const abaixo = mk(2), no = mk(3);
    for (const k of ["objecoesComerciais", "produtosProcurados", "oportunidadesDeProduto", "melhoriasSugeridas"] as const) { expect(abaixo[k]).toEqual([]); expect(no[k].length).toBeGreaterThan(0); }
  });
  test("o limiar vale também para as oportunidades da Central (nada é gerado abaixo dele)", () => {
    const { oportunidades } = gerarOportunidades([...conv(2, ["Qual o prazo de entrega?", "muito caro"]), ...conv(10, ["oi"])]);
    expect(oportunidades).toEqual([]);
  });
  test("conversas de teste e apagadas não contam para chegar ao limiar", () => {
    const r = computeInsights([...conv(2, ["Qual o prazo?"]), ...conv(5, ["Qual o prazo?"], ["ok"], { isTeste: true }), ...conv(5, ["Qual o prazo?"], ["ok"], { apagada: true })]);
    expect(r.duvidasFrequentes).toEqual([]); expect(r.conversasAnalisadas).toBe(2); expect(r.excluidas).toBe(10);
  });
  test("a saída nunca contém trechos de fala, nomes ou ids de conversa", () => {
    const s = JSON.stringify(computeInsights([...conv(5, ["Meu nome é Maria Souza, CPF 123.456.789-00, prazo?"])]));
    expect(s).not.toMatch(/Maria|Souza|123\.456|CPF/);
  });
});

describe("5.7 — análise de conversas (oportunidades, perdidas, objeções) com o conjunto sintético", () => {
  const { oportunidades, resumo } = gerarOportunidades(conversasSinteticas(), { categoriasCatalogo: CATEGORIAS_CATALOGO_SINTETICAS });
  test("detecta oportunidades, objeções e necessidade não atendida; ignora teste/apagada", () => {
    expect(resumo.conversasAnalisadas).toBe(56); expect(resumo.excluidas).toBe(2);
    const cats = new Set(oportunidades.map((o) => o.categoria));
    for (const c of ["duvida_recorrente", "objecao_comercial", "necessidade_nao_atendida", "novo_produto", "falha_atendimento"]) expect(cats.has(c as never)).toBe(true);
    expect(oportunidades.every((o) => o.evidencias.conversas >= 3)).toBe(true);
  });
  const conversas = (avaliacoes as { conversas: ConversaAvaliacao[] }).conversas;
  test("oportunidades perdidas: cada uma traz tipo de evidência e critério; hipótese nunca é 'comprovada'", () => {
    const ops = detectarOportunidadesPerdidas(conversas);
    expect(ops.length).toBeGreaterThan(0);
    for (const o of ops) { expect(["comprovada", "hipotese"]).toContain(o.tipoEvidencia); expect(o.criterio.length).toBeGreaterThan(5); }
    expect(ops.filter((o) => o.categoria === "novo_produto").every((o) => o.tipoEvidencia === "hipotese")).toBe(true);
  });
  test("origem 'real' NUNCA devolve exemplos textuais (só contagens)", () => {
    const reais = conversas.map((c) => ({ ...c, origem: "real" as const }));
    const ops = detectarOportunidadesPerdidas(reais);
    expect(ops.length).toBeGreaterThan(0);
    expect(ops.every((o) => o.exemplos.length === 0)).toBe(true);
  });
});

describe("5.7 — fila de propostas: revisão + autorização do Master antes de qualquer efeito", () => {
  const conversas = (avaliacoes as { conversas: ConversaAvaliacao[] }).conversas;
  const props = gerarPropostas(detectarOportunidadesPerdidas(conversas));
  const p: PropostaConhecimento = props.find((x) => /^capacidade — Porta Cápsulas/.test(x.alvo))!;
  const run = (e: EstadoProposta, a: AcaoFila, t = 1000) => aplicarAcaoFila(p, e, a, "master_1", t);
  const texto = "O Porta Cápsulas Cubo comporta 40 cápsulas, conforme medição de produção.";

  test("toda proposta nasce pendente, sem texto sugerido pela automação e nunca publicada", () => {
    expect(props.length).toBeGreaterThan(0);
    for (const x of props) { expect(x.status).toBe("pendente_master"); expect(x.textoSugerido).toBeNull(); }
    expect(estadoInicial()).toMatchObject({ status: "pendente_master", publicadoNaBaseOficial: false, autorizadoPor: null });
  });
  test("não é possível autorizar sem rascunho e sem teste aprovado (revisão obrigatória)", () => {
    expect(() => run(estadoInicial(), { acao: "autorizar" })).toThrow("TESTE_APROVADO_OBRIGATORIO");
    const rasc = run(estadoInicial(), { acao: "salvar", texto, fonte: "Medição de produção" });
    expect(() => run(rasc, { acao: "autorizar" })).toThrow("TESTE_APROVADO_OBRIGATORIO"); // salvo mas não testado
    const ruim = run(run(estadoInicial(), { acao: "salvar", texto: "Cabe bastante coisa aqui dentro, sem número.", fonte: "Medição" }), { acao: "testar" });
    expect(ruim.teste?.aprovado).toBe(false);
    expect(() => run(ruim, { acao: "autorizar" })).toThrow("TESTE_APROVADO_OBRIGATORIO"); // teste reprovado
  });
  test("fluxo completo: salvar → testar → autorizar registra o Master e MESMO ASSIM não publica na base oficial", () => {
    let e = run(estadoInicial(), { acao: "salvar", texto, fonte: "Medição de produção" });
    e = run(e, { acao: "testar" }); expect(e.teste?.aprovado).toBe(true);
    e = run(e, { acao: "autorizar" }, 2000);
    expect(e).toMatchObject({ status: "autorizada", autorizadoPor: "master_1", autorizadoEm: 2000, publicadoNaBaseOficial: false });
    expect(e.historico.map((h) => h.acao)).toEqual(["salvar", "testar", "autorizar"]);
  });
  test("editar após o teste invalida o teste (nova versão exige novo teste antes de autorizar)", () => {
    let e = run(run(estadoInicial(), { acao: "salvar", texto, fonte: "Medição" }), { acao: "testar" });
    e = run(e, { acao: "salvar", texto: texto + " Atualizado.", fonte: "Medição" });
    expect(e.teste).toBeNull(); expect(() => run(e, { acao: "autorizar" })).toThrow("TESTE_APROVADO_OBRIGATORIO");
  });
  test("rejeição deixa a base intacta: exige motivo, não gera rascunho e bloqueia edição/autorização", () => {
    expect(() => run(estadoInicial(), { acao: "rejeitar", motivo: "" })).toThrow("MOTIVO_OBRIGATORIO");
    const e = run(estadoInicial(), { acao: "rejeitar", motivo: "Dado não confirmado" });
    expect(e).toMatchObject({ status: "rejeitada", versoes: [], autorizadoPor: null, publicadoNaBaseOficial: false });
    expect(() => run(e, { acao: "salvar", texto, fonte: "x fonte" })).toThrow("ESTADO_NAO_PERMITE_EDICAO");
    expect(() => run(e, { acao: "autorizar" })).toThrow("TESTE_APROVADO_OBRIGATORIO");
    const r = decidirProposta(p, { acao: "rejeitar", motivo: "não confirmado", uid: "m" });
    expect(r).toMatchObject({ status: "rejeitada", rascunho: null });
  });
  test("aprovação legada gera só rascunho INATIVO (ativo:false) que exige régua; proposta já decidida não decide de novo", () => {
    const r = decidirProposta(p, { acao: "aprovar", texto, fonte: "Medição", uid: "m" }, 5);
    expect(r.rascunho).toMatchObject({ ativo: false, requerValidacaoRegua: true });
    expect(() => decidirProposta({ ...p, status: "aprovada_rascunho" }, { acao: "rejeitar", motivo: "abc", uid: "m" })).toThrow("PROPOSTA_JA_DECIDIDA");
  });
  test("EXPIRAÇÃO: proposta que ninguém autoriza fica pendente/rascunho para sempre — o tempo nunca promove nem publica", () => {
    let e = run(estadoInicial(), { acao: "salvar", texto, fonte: "Medição" }, 1000);
    e = run(e, { acao: "testar" }, 1000);
    const DEPOIS_DE_UM_ANO = 1000 + 365 * 86400e3;
    // sem ação do Master, nenhuma função avança o estado: a única transição para "autorizada" é a ação explícita
    expect(e.status).toBe("testada"); expect(e.autorizadoPor).toBeNull(); expect(e.publicadoNaBaseOficial).toBe(false);
    expect(() => run(e, { acao: "reverter", versao: 99 }, DEPOIS_DE_UM_ANO)).toThrow("VERSAO_INEXISTENTE");
    const antes = JSON.stringify(e); run(e, { acao: "testar" }, DEPOIS_DE_UM_ANO); expect(JSON.stringify(e)).toBe(antes); // transições não mutam o estado original
    const rej = run(e, { acao: "rejeitar", motivo: "Prazo vencido sem confirmação" }, DEPOIS_DE_UM_ANO);
    expect(rej.status).toBe("rejeitada"); expect(rej.publicadoNaBaseOficial).toBe(false);
  });
  test("condições comerciais são recusadas (salvar, aprovar e teste)", () => {
    for (const t of ["Use o cupom BEMVINDO para ganhar desconto no pedido.", "Frete grátis para todo o Brasil nesta peça.", "Entrega em 3 dias úteis garantida pela loja.", "Custa R$ 120 com 15% off hoje."])  {
      expect(() => run(estadoInicial(), { acao: "salvar", texto: t, fonte: "Política" })).toThrow("CONDICAO_COMERCIAL_NAO_PERMITIDA");
      expect(() => decidirProposta(p, { acao: "aprovar", texto: t, fonte: "Política", uid: "m" })).toThrow("CONDICAO_COMERCIAL_NAO_PERMITIDA");
    }
  });
  test("a ValerIA/automação NUNCA escreve na base oficial: código-fonte da Central/fila não referencia a coleção oficial em escrita", () => {
    const dir = path.join(__dirname, "..", "inteligencia");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const src = fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(src).not.toMatch(/valeria_web_knowledge/); // só aparece em comentários/documentação
    }
    // nenhum módulo da fila importa algo que escreva na base curada (store_knowledge é só leitura)
    const fila = fs.readFileSync(path.join(dir, "propostas_conhecimento.ts"), "utf8");
    expect(fila).not.toMatch(/firebase-admin|firestore|\.set\(|\.update\(|\.delete\(/);
  });
  test("a fila grava só na coleção isolada da demonstração (fake em memória): nunca em erp_vr", async () => {
    const { acaoPropostaDemo, PROPOSTAS_DEMO_COL } = await import("../inteligencia/inteligencia_callable");
    const gravados: string[] = [];
    const docs = new Map<string, unknown>();
    const fake = { collection: (c: string) => ({ doc: (id: string) => ({ __k: `${c}/${id}` }) }), runTransaction: async (fn: (tx: unknown) => unknown) => fn({ get: async (r: { __k: string }) => ({ data: () => docs.get(r.__k) }), set: (r: { __k: string }, v: unknown) => { gravados.push(r.__k); docs.set(r.__k, v); } }) };
    const r = await acaoPropostaDemo("master_1", { propostaId: p.id, acao: "salvar", texto, fonte: "Medição" }, fake as never, 1);
    expect((r as { ok: boolean }).ok).toBe(true);
    expect(gravados.length).toBe(1); expect(gravados[0].startsWith(`${PROPOSTAS_DEMO_COL}/`)).toBe(true);
    expect(gravados.some((k) => k.startsWith("erp_vr/"))).toBe(false);
  });
});

describe("5.7 — análise de conversas reais permanece DESLIGADA", () => {
  test("a guarda recusa qualquer origem que não seja sintética", () => {
    expect(ANALISE_CONVERSAS_REAIS_ATIVA).toBe(false);
    for (const o of ["real", "producao", "", undefined, null]) expect(() => exigirDadosSinteticos(o)).toThrow("ANALISE_REAL_DESLIGADA");
    expect(() => exigirDadosSinteticos("sintetico")).not.toThrow();
  });
  test("a Central só consome o conjunto sintético: não há leitura de conversas reais no código", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "inteligencia", "inteligencia_callable.ts"), "utf8");
    expect(src).toMatch(/conversasSinteticas\(\)/); expect(src).toMatch(/modo "real" não existe/);
    expect(src).not.toMatch(/collection\("(atendimentos|valeria_web_conversations|valeria_web_turn_traces)"\)/);
  });
});
