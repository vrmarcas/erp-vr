import * as admin from "firebase-admin";
import { detectarOportunidadesPerdidas, visaoCentral, type ConversaAvaliacao } from "../inteligencia/oportunidades_perdidas";
import { gerarPropostas, aplicarAcaoFila, estadoInicial, testarRascunho } from "../inteligencia/propostas_conhecimento";
import { consultarOportunidadesPerdidas, consultarPropostas, acaoPropostaDemo, PROPOSTAS_DEMO_COL } from "../inteligencia/inteligencia_callable";
import avaliacoes from "../inteligencia/avaliacoes_sinteticas.json";

const conversas = (avaliacoes as { conversas: ConversaAvaliacao[] }).conversas;
const props = gerarPropostas(detectarOportunidadesPerdidas(conversas));
const capacidade = props.find((p) => /^capacidade — Porta Cápsulas/.test(p.alvo))!;

describe("Etapa 6 final — visão da Central", () => {
  const v = visaoCentral(detectarOportunidadesPerdidas(conversas), conversas.length);
  test("toda oportunidade tem frente, frequência, prioridade, confiança, ação e nunca é venda perdida comprovada", () => {
    expect(v.length).toBeGreaterThan(0);
    for (const o of v) {
      expect(o.frenteRotulo).toBeTruthy(); expect(o.acaoRecomendada).toBeTruthy();
      expect(["alta", "media", "baixa"]).toContain(o.prioridade); expect(["alta", "media", "baixa"]).toContain(o.confianca);
      expect(o.frequencia.conversas).toBeGreaterThan(0); expect(o.frequencia.percentual).toBeGreaterThan(0);
      expect(o.vendaPerdidaComprovada).toBe(false);
    }
  });
  test("hipótese sempre tem confiança baixa; e-commerce derivado das lacunas de ficha", () => {
    const h = visaoCentral([{ id: "novo_produto__x", categoria: "novo_produto", titulo: "Possível novo produto: x", tipoEvidencia: "hipotese", criterio: "c", conversas: 3, exemplos: [], acaoSugerida: "a", geraPropostaConhecimento: false }], 10);
    expect(h[0]).toMatchObject({ confianca: "baixa", prioridade: "baixa", frente: "desenvolvimento_produtos" });
    expect(v.some((o) => o.frente === "melhorias_ecommerce")).toBe(true);
  });
  test("o callable devolve a visão da Central e os rótulos das 8 frentes", () => {
    const r = consultarOportunidadesPerdidas();
    expect(r.central.length).toBe(v.length); expect(Object.keys(r.frentes)).toHaveLength(8);
  });
});

describe("Etapa 7 final — fila supervisionada", () => {
  const M = "master1";
  test("fluxo completo: salvar → testar → autorizar; nunca publica na base oficial", () => {
    let e = aplicarAcaoFila(capacidade, estadoInicial(), { acao: "salvar", texto: "O Porta Cápsulas Cubo comporta 24 cápsulas.", fonte: "Medição da produção" }, M, 1);
    expect(e).toMatchObject({ status: "rascunho", versaoAtual: 1, publicadoNaBaseOficial: false });
    e = aplicarAcaoFila(capacidade, e, { acao: "testar" }, M, 2);
    expect(e.status).toBe("testada"); expect(e.teste!.aprovado).toBe(true);
    e = aplicarAcaoFila(capacidade, e, { acao: "autorizar" }, M, 3);
    expect(e).toMatchObject({ status: "autorizada", autorizadoPor: M, publicadoNaBaseOficial: false });
    expect(e.historico.map((h) => h.acao)).toEqual(["salvar", "testar", "autorizar"]);
  });
  test("teste reprova texto que não responde à pergunta; não autoriza sem teste aprovado", () => {
    let e = aplicarAcaoFila(capacidade, estadoInicial(), { acao: "salvar", texto: "É uma peça muito bonita de acrílico.", fonte: "Ficha" }, M);
    expect(() => aplicarAcaoFila(capacidade, e, { acao: "autorizar" }, M)).toThrow("TESTE_APROVADO_OBRIGATORIO");
    e = aplicarAcaoFila(capacidade, e, { acao: "testar" }, M);
    expect(e.teste!.aprovado).toBe(false);
    expect(e.teste!.checagens.find((c) => c.nome === "responde à pergunta")!.ok).toBe(false);
    expect(() => aplicarAcaoFila(capacidade, e, { acao: "autorizar" }, M)).toThrow("TESTE_APROVADO_OBRIGATORIO");
  });
  test("editar gera nova versão e invalida o teste; reverter restaura texto antigo como nova versão", () => {
    let e = aplicarAcaoFila(capacidade, estadoInicial(), { acao: "salvar", texto: "O Cubo comporta 24 cápsulas.", fonte: "Produção" }, M);
    e = aplicarAcaoFila(capacidade, e, { acao: "testar" }, M);
    e = aplicarAcaoFila(capacidade, e, { acao: "salvar", texto: "O Cubo comporta 30 cápsulas.", fonte: "Produção" }, M);
    expect(e).toMatchObject({ status: "rascunho", versaoAtual: 2, teste: null });
    e = aplicarAcaoFila(capacidade, e, { acao: "reverter", versao: 1 }, M);
    expect(e.versaoAtual).toBe(3); expect(e.versoes.find((x) => x.v === 3)).toMatchObject({ texto: "O Cubo comporta 24 cápsulas.", origem: "reversao" });
    expect(e.versoes).toHaveLength(3);
  });
  test("rejeitar exige motivo; rejeitada não aceita edição mas pode ser revertida; condição comercial bloqueada", () => {
    let e = aplicarAcaoFila(capacidade, estadoInicial(), { acao: "salvar", texto: "O Cubo comporta 24 cápsulas.", fonte: "Produção" }, M);
    expect(() => aplicarAcaoFila(capacidade, e, { acao: "rejeitar", motivo: "" }, M)).toThrow("MOTIVO_OBRIGATORIO");
    e = aplicarAcaoFila(capacidade, e, { acao: "rejeitar", motivo: "dado não confirmado" }, M);
    expect(() => aplicarAcaoFila(capacidade, e, { acao: "salvar", texto: "Outro texto qualquer aqui.", fonte: "x12" }, M)).toThrow("ESTADO_NAO_PERMITE_EDICAO");
    e = aplicarAcaoFila(capacidade, e, { acao: "reverter", versao: 1 }, M);
    expect(e.status).toBe("rascunho");
    expect(() => aplicarAcaoFila(capacidade, e, { acao: "salvar", texto: "Comporta 24 cápsulas com 10% off hoje.", fonte: "Produção" }, M)).toThrow("CONDICAO_COMERCIAL_NAO_PERMITIDA");
    expect(testarRascunho(capacidade, { v: 1, texto: "O Cubo é inquebrável e comporta 24.", fonte: "P", por: M, em: 0, origem: "edicao" }).aprovado).toBe(false);
  });
});

const temEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
(temEmulador ? describe : describe.skip)("Etapa 7 final no Firestore Emulator — coleção isolada, base oficial intocada", () => {
  jest.setTimeout(30000);
  let db: admin.firestore.Firestore;
  // Projeto próprio do emulador: dados isolados por projectId, então este arquivo nunca colide com outros que também usam
  // `erp_vr/valeria_web_knowledge` (o caminho real continua sendo exercitado, só em outro "projeto" do emulador).
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog-etapa67" }); db = admin.firestore(); });
  afterAll(async () => { await db.doc("erp_vr/valeria_web_knowledge").delete(); await db.collection(PROPOSTAS_DEMO_COL).doc(capacidade.id).delete(); });
  test("salvar/testar/autorizar persistem histórico só na coleção demo", async () => {
    const id = capacidade.id; await db.collection(PROPOSTAS_DEMO_COL).doc(id).delete();
    await db.doc("erp_vr/valeria_web_knowledge").set({ entries: [{ id: "x", titulo: "t", texto: "oficial", confirmadoEm: 1 }] });
    await acaoPropostaDemo("m1", { propostaId: id, acao: "salvar", texto: "O Porta Cápsulas Cubo comporta 24 cápsulas.", fonte: "Medição" }, db);
    await acaoPropostaDemo("m1", { propostaId: id, acao: "testar" }, db);
    const r = await acaoPropostaDemo("m1", { propostaId: id, acao: "autorizar" }, db);
    expect(r.fila).toMatchObject({ status: "autorizada", publicadoNaBaseOficial: false });
    const lista = await consultarPropostas(db);
    expect(lista.propostas.find((p) => p.id === id)!.fila.historico).toHaveLength(3);
    expect((await db.doc("erp_vr/valeria_web_knowledge").get()).data()!.entries).toHaveLength(1);
    await expect(acaoPropostaDemo("m1", { propostaId: id, acao: "salvar", texto: "Outro texto válido aqui.", fonte: "Medição" }, db)).rejects.toThrow("ESTADO_NAO_PERMITE_EDICAO");
  });
});
