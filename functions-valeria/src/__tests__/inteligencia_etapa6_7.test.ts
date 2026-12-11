import * as admin from "firebase-admin";
import { detectarOportunidadesPerdidas, type ConversaAvaliacao } from "../inteligencia/oportunidades_perdidas";
import { gerarPropostas, decidirProposta } from "../inteligencia/propostas_conhecimento";
import { consultarOportunidadesPerdidas, consultarPropostas, decidirPropostaDemo, PROPOSTAS_DEMO_COL } from "../inteligencia/inteligencia_callable";

const conv = (id: string, falas: string[], respostas: string[], extra: Partial<ConversaAvaliacao> = {}): ConversaAvaliacao =>
  ({ id, origem: "avaliacao_sintetica", falasVisitante: falas, respostas, turnos: [], cartoesPorResposta: respostas.map(() => 0), ...extra });

describe("Etapa 6 — oportunidades perdidas (comprovada × hipótese)", () => {
  const base = [
    conv("a", ["Vocês têm sapateira de acrílico?"], ["Não encontrei sapateira no catálogo."]),
    conv("b", ["Tem sapateira?"], ["Não encontrei sapateira no catálogo."]),
    conv("c", ["Cabem quantas bolsas?"], ["A ficha não informa quantas bolsas cabem."], { produtosPorResposta: [["Organizador de Bolsas em Acrílico Catânia"]] }),
    conv("d", ["Quero esse, vou levar"], ["Ótima escolha."]),
    conv("e", ["Achei caro"], ["Entendo."]),
    conv("f", ["Oi"], ["Oi! Como posso ajudar?"]), // conversa que termina sem nada: NÃO é venda perdida
    conv("g", ["Quero algo para o lavabo"], ["…"], { falhasRegua: [{ turno: 1, competencia: "recomendacao", verificacao: "contém Lavabo" }, { turno: 1, competencia: "latencia_custo", verificacao: "≤ 8 s" }] }),
    conv("t", ["teste"], ["Não encontrei"], { isTeste: true }),
  ];
  const r = detectarOportunidadesPerdidas(base);
  const cat = (c: string) => r.filter((o) => o.categoria === c);
  test("produto inexistente e necessidade não atendida são comprovados pela resposta", () => {
    expect(cat("produto_inexistente")[0]).toMatchObject({ tipoEvidencia: "comprovada", conversas: 2 });
    expect(cat("necessidade_nao_atendida")[0].tipoEvidencia).toBe("comprovada");
  });
  test("item inexistente recorrente vira HIPÓTESE de novo produto (não venda perdida)", () => {
    expect(cat("novo_produto")[0]).toMatchObject({ tipoEvidencia: "hipotese", conversas: 2 });
  });
  test("ficha sem o dado → comprovada e gera proposta de conhecimento", () => {
    expect(cat("informacao_ausente_ficha")[0]).toMatchObject({ titulo: "Ficha sem o dado: capacidade — Organizador de Bolsas Catânia", geraPropostaConhecimento: true });
  });
  test("decisão sem condução ao carrinho → comprovada; objeção sem condição → hipótese", () => {
    expect(cat("venda_nao_explorada")[0].tipoEvidencia).toBe("comprovada");
    expect(cat("objecao_mal_tratada")[0].tipoEvidencia).toBe("hipotese");
  });
  test("falha da régua vira recomendação inadequada; tempo não é oportunidade comercial", () => {
    expect(cat("recomendacao_inadequada")).toHaveLength(1);
    expect(r.some((o) => /latencia/.test(o.criterio))).toBe(false);
  });
  test("silêncio/conversa sem desfecho e conversas de teste nunca geram oportunidade", () => {
    expect(r.some((o) => o.exemplos.some((e) => e.conversaId === "f" || e.conversaId === "t"))).toBe(false);
  });
  test("exemplos textuais só para dados sintéticos", () => {
    const real = detectarOportunidadesPerdidas([{ ...base[0], origem: "real" }]);
    expect(real[0].exemplos).toEqual([]);
  });
});

describe("Etapa 7 — propostas de conhecimento sob aprovação do Master", () => {
  const ops = detectarOportunidadesPerdidas([conv("c", ["Cabem quantas cápsulas?"], ["A ficha não informa quantas cápsulas cabem."], { produtosPorResposta: [["Porta Cápsulas em Acrílico Cubo para Café"]] })]);
  const [p] = gerarPropostas(ops);
  test("proposta nunca traz texto inventado", () => { expect(p).toMatchObject({ tipo: "completar_ficha", textoSugerido: null, status: "pendente_master" }); });
  test("aprovar exige texto e fonte; gera rascunho INATIVO que requer validação com a régua", () => {
    expect(() => decidirProposta(p, { acao: "aprovar", texto: "Comporta cerca de 40 cápsulas.", uid: "m1" })).toThrow("FONTE_OFICIAL_OBRIGATORIA");
    const r = decidirProposta(p, { acao: "aprovar", texto: "Comporta cerca de 40 cápsulas Nespresso.", fonte: "Medição da produção 12/2026", uid: "m1", nome: "Master" });
    expect(r.status).toBe("aprovada_rascunho"); expect(r.rascunho).toMatchObject({ ativo: false, requerValidacaoRegua: true, fonte: "Medição da produção 12/2026" });
  });
  test("condição comercial (desconto, prazo, preço) não entra pela base de conhecimento", () => {
    expect(() => decidirProposta(p, { acao: "aprovar", texto: "Hoje tem 10% de desconto no Cubo.", fonte: "Ficha oficial", uid: "m1" })).toThrow("CONDICAO_COMERCIAL_NAO_PERMITIDA");
  });
  test("rejeitar exige motivo; proposta decidida não é decidida de novo", () => {
    expect(() => decidirProposta(p, { acao: "rejeitar", uid: "m1" })).toThrow("MOTIVO_OBRIGATORIO");
    expect(() => decidirProposta({ ...p, status: "rejeitada" }, { acao: "rejeitar", motivo: "ok", uid: "m1" })).toThrow("PROPOSTA_JA_DECIDIDA");
  });
});

describe("Central (modo demonstração) — conjunto sintético das avaliações", () => {
  test("consulta só dados fictícios e separa comprovadas de hipóteses", () => {
    const c = consultarOportunidadesPerdidas();
    expect(c.modo).toBe("sintetico"); expect(c.conversasAnalisadas).toBeGreaterThan(50);
    expect(c.comprovadas.length).toBeGreaterThan(0); expect(c.aviso).toMatch(/FICTÍCIAS/);
  });
});

const temEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
(temEmulador ? describe : describe.skip)("Etapa 7 no Firestore Emulator — decisão fica em coleção ISOLADA", () => {
  jest.setTimeout(30000); // emulador sob carga (suíte inteira) passa de 5 s
  let db: admin.firestore.Firestore;
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); db = admin.firestore(); });
  test("aprovar grava rascunho inativo só na coleção de demonstração; base oficial intocada", async () => {
    const { propostas } = await consultarPropostas(db);
    const p = propostas[0];
    await db.doc("erp_vr/valeria_web_knowledge").set({ entries: [{ id: "x", titulo: "t", texto: "oficial", confirmadoEm: 1 }] });
    const r = await decidirPropostaDemo("m1", { propostaId: p.id, acao: "aprovar", texto: "Texto de teste aprovado pelo Master.", fonte: "Ficha oficial" }, db);
    expect(r.status).toBe("aprovada_rascunho");
    expect((await db.collection(PROPOSTAS_DEMO_COL).doc(p.id).get()).data()!.rascunho.ativo).toBe(false);
    expect((await db.doc("erp_vr/valeria_web_knowledge").get()).data()!.entries).toHaveLength(1);
    await expect(decidirPropostaDemo("m1", { propostaId: p.id, acao: "rejeitar", motivo: "de novo" }, db)).rejects.toThrow("PROPOSTA_JA_DECIDIDA");
  });
});
