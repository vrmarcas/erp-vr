/**
 * Piloto de recuperação — degrau 1 "retomada no próprio site". Executor com adaptadores SIMULADOS.
 * Nenhum canal real existe; nenhuma mensagem é enviada.
 */
import { executarRecuperacao, criarLedgerMemoria, parseRecuperacaoConfig, NO_RECUPERACAO_CONFIG, senderProducaoNaoLigado, CanalNaoLigadoError, type Adaptadores, type EstadoAtual, type RecuperacaoConfig } from "../web_channel/recuperacao_executor";
import type { Ambiente, Jornada } from "../web_channel/recuperacao_core";

const H = 3600e3, now = 1000 * H;
const jornada = (x: Partial<Jornada> = {}): Jornada => ({ id: "j1", atendimentoId: "a1", marca: "vitre", ultimoEvento: now - 2 * H, teveRecomendacao: true, teveCarrinho: true, clicouCheckout: true, iniciouPagamento: false, pagamentoConfirmado: false, pedidoExistente: false, contato: { whatsapp: true, email: true, consentimentoRecuperacao: true, optOut: false }, tentativas: [], ...x });
const amb = (x: Partial<Ambiente> = {}): Ambiente => ({ metaAtiva: false, yeverAtiva: false, yeverRecuperacaoNativa: false, recuperacaoAutorizada: false, incentivoAutorizadoId: null, ...x });
const PILOTO: RecuperacaoConfig = { siteResume: true, externalChannels: false };
const LIVRE: EstadoAtual = { pagamentoConfirmado: false, pedidoExistente: false, optOut: false };

function montar(estado: Partial<EstadoAtual> = {}) {
  const store = criarLedgerMemoria();
  const site = jest.fn(async () => {});
  const wa = jest.fn(async () => {});
  const email = jest.fn(async () => {});
  let est: EstadoAtual = { ...LIVRE, ...estado };
  const ad: Adaptadores = { store, estadoAtual: async () => est, site: { marcarRetomada: site }, whatsapp: { enviar: wa }, email: { enviar: email } };
  return { store, site, wa, email, ad, setEstado: (e: Partial<EstadoAtual>) => { est = { ...est, ...e }; } };
}

describe("flag e configuração (fail-closed)", () => {
  test("padrão desligado; só true literal liga; lixo vira desligado", () => {
    expect(NO_RECUPERACAO_CONFIG).toEqual({ siteResume: false, externalChannels: false, somenteSessoesDeTeste: true });
    expect(parseRecuperacaoConfig(undefined)).toEqual(NO_RECUPERACAO_CONFIG);
    expect(parseRecuperacaoConfig("sim")).toEqual(NO_RECUPERACAO_CONFIG);
    expect(parseRecuperacaoConfig({ siteResume: "true", externalChannels: 1 })).toEqual(NO_RECUPERACAO_CONFIG);
    expect(parseRecuperacaoConfig({ siteResume: true })).toEqual({ siteResume: true, somenteSessoesDeTeste: true, externalChannels: false });
  });
  test("desligado: nada é executado nem gravado, nem consulta estado", async () => {
    const m = montar(); const spy = jest.spyOn(m.store, "reservar");
    const r = await executarRecuperacao(jornada(), amb(), NO_RECUPERACAO_CONFIG, m.ad, now);
    expect(r).toMatchObject({ executou: false, desfecho: "desligada" });
    expect(spy).not.toHaveBeenCalled(); expect(m.site).not.toHaveBeenCalled(); expect(m.store.todas()).toHaveLength(0);
  });
});

describe("degrau 1 — retomada no próprio site", () => {
  test("executa a retomada e registra a tentativa com desfecho", async () => {
    const m = montar();
    const r = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now);
    expect(r).toMatchObject({ executou: true, desfecho: "executada", chave: "j1|site|checkout" });
    expect(m.site).toHaveBeenCalledTimes(1);
    expect(m.store.todas()).toEqual([expect.objectContaining({ chave: "j1|site|checkout", canal: "site", acao: "retomar_no_site", desfecho: "executada", em: now })]);
    expect(m.wa).not.toHaveBeenCalled(); expect(m.email).not.toHaveBeenCalled();
  });
  test("idempotente: repetir a mesma execução não duplica o lembrete", async () => {
    const m = montar();
    await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now);
    const r2 = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now + 1000);
    expect(r2).toMatchObject({ desfecho: "ignorada", motivo: "INTERVALO_MINIMO" }); // frequência
    // mesmo depois do intervalo, a MESMA chave (jornada+canal+etapa) nunca é reexecutada
    const r3 = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now + 48 * H);
    expect(r3).toMatchObject({ desfecho: "duplicada", motivo: "TENTATIVA_JA_REGISTRADA" });
    expect(m.site).toHaveBeenCalledTimes(1);
  });
  test("concorrência: duas execuções simultâneas → só uma age", async () => {
    const m = montar();
    const [a, b] = await Promise.all([executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now), executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now)]);
    expect([a.desfecho, b.desfecho].sort()).toEqual(["duplicada", "executada"]);
    expect(m.site).toHaveBeenCalledTimes(1);
  });
  test("jornada recente demais: aguarda, sem tentativa gravada", async () => {
    const m = montar();
    const r = await executarRecuperacao(jornada({ ultimoEvento: now - 10 * 60e3 }), amb(), PILOTO, m.ad, now);
    expect(r).toMatchObject({ executou: false, desfecho: "ignorada", motivo: "JORNADA_RECENTE" });
    expect(m.store.todas()).toHaveLength(0);
  });
  test("falha do notificador de site: registrada como 'falhou', sem lançar", async () => {
    const m = montar(); m.site.mockRejectedValueOnce(new Error("segredo-interno"));
    const r = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now);
    expect(r).toMatchObject({ executou: false, desfecho: "falhou", motivo: "ADAPTADOR_FALHOU" });
    expect(m.store.todas()[0]).toMatchObject({ desfecho: "falhou", motivo: "ADAPTADOR_FALHOU" });
    expect(JSON.stringify(m.store.todas())).not.toContain("segredo-interno");
  });
});

describe("reconferência NO MOMENTO da execução", () => {
  test("planejada como pendente, mas paga depois → nada executa", async () => {
    const m = montar({ pagamentoConfirmado: true });
    const r = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now);
    expect(r).toMatchObject({ executou: false, desfecho: "ignorada", motivo: "PAGO_OU_PEDIDO_EXISTENTE" });
    expect(m.site).not.toHaveBeenCalled();
  });
  test("pedido existente criado depois do planejamento → nada executa", async () => {
    const m = montar(); m.setEstado({ pedidoExistente: true });
    expect((await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now)).motivo).toBe("PAGO_OU_PEDIDO_EXISTENTE");
    expect(m.site).not.toHaveBeenCalled();
  });
  test("opt-out registrado depois do planejamento é respeitado (nenhum canal externo; no site segue só retomada passiva)", async () => {
    const m = montar({ optOut: true });
    const r = await executarRecuperacao(jornada(), amb({ recuperacaoAutorizada: true, metaAtiva: true }), { siteResume: true, externalChannels: true }, m.ad, now);
    expect(r.decisao?.motivo).toBe("OPT_OUT_RESPEITADO");
    expect(m.wa).not.toHaveBeenCalled();
  });
  test("estado atual indisponível → não age (fail-closed)", async () => {
    const m = montar(); m.ad.estadoAtual = async () => { throw new Error("x"); };
    expect(await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now)).toMatchObject({ executou: false, motivo: "ESTADO_ATUAL_INDISPONIVEL" });
    expect(m.site).not.toHaveBeenCalled();
  });
});

describe("frequência de contato", () => {
  test("intervalo mínimo contra o ledger ATUAL (mesmo que a jornada venha desatualizada)", async () => {
    const m = montar();
    await m.store.reservar({ chave: "j1|site|recomendacao", jornadaId: "j1", atendimentoId: "a1", canal: "site", acao: "retomar_no_site", etapa: "recomendacao", desfecho: "executada", motivo: "x", em: now - 2 * H, incentivoId: null });
    const r = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now);
    expect(r).toMatchObject({ executou: false, motivo: "INTERVALO_MINIMO" });
    expect(m.site).not.toHaveBeenCalled();
  });
  test("passado o intervalo, outra etapa pode ser tentada (chave diferente)", async () => {
    const m = montar();
    await m.store.reservar({ chave: "j1|site|carrinho", jornadaId: "j1", atendimentoId: "a1", canal: "site", acao: "retomar_no_site", etapa: "carrinho", desfecho: "executada", motivo: "x", em: now - 30 * H, incentivoId: null });
    expect((await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now)).desfecho).toBe("executada");
  });
  test("tentativa 'falhou' não consome o intervalo, mas a chave continua reservada (sem repetir às cegas)", async () => {
    const m = montar(); m.site.mockRejectedValueOnce(new Error("x"));
    await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now);
    const r2 = await executarRecuperacao(jornada(), amb(), PILOTO, m.ad, now + 5 * H);
    expect(r2.desfecho).toBe("duplicada");
    expect(m.site).toHaveBeenCalledTimes(1);
  });
});

describe("canais externos (simulados) e recusas", () => {
  const EXT: RecuperacaoConfig = { siteResume: true, externalChannels: true };
  const ambOk = amb({ recuperacaoAutorizada: true, metaAtiva: true, yeverAtiva: true, yeverRecuperacaoNativa: true });
  test("piloto atual: mesmo com tudo autorizado no ambiente, externalChannels=false recusa e registra", async () => {
    const m = montar();
    const r = await executarRecuperacao(jornada(), ambOk, PILOTO, m.ad, now);
    expect(r).toMatchObject({ executou: false, desfecho: "bloqueada", motivo: "CANAIS_EXTERNOS_DESLIGADOS" });
    expect(m.wa).not.toHaveBeenCalled();
    expect(m.store.todas()[0]).toMatchObject({ canal: "whatsapp", desfecho: "bloqueada" });
  });
  test("recuperacaoAutorizada=false: o planejador já rebaixa para o site; WhatsApp nunca é chamado", async () => {
    const m = montar();
    const r = await executarRecuperacao(jornada(), amb({ metaAtiva: true }), EXT, m.ad, now);
    expect(r.decisao?.acao).toBe("retomar_no_site");
    expect(m.wa).not.toHaveBeenCalled();
  });
  test("Meta inativa: WhatsApp recusado na execução (reconferência do ambiente)", async () => {
    const m = montar();
    // o planejador escolhe WhatsApp com metaAtiva=true; reconferimos com metaAtiva=false → cai no rebaixamento/recusa
    const r = await executarRecuperacao(jornada(), amb({ recuperacaoAutorizada: true, metaAtiva: false }), EXT, m.ad, now);
    expect(r.decisao?.acao).not.toBe("whatsapp");
    expect(m.wa).not.toHaveBeenCalled();
  });
  test("tudo ligado (simulação): WhatsApp simulado é chamado uma vez; segunda chamada não repete", async () => {
    const m = montar();
    const r = await executarRecuperacao(jornada(), ambOk, EXT, m.ad, now);
    expect(r).toMatchObject({ executou: true, desfecho: "executada", chave: "j1|whatsapp|checkout" });
    expect(m.wa).toHaveBeenCalledTimes(1);
    await executarRecuperacao(jornada(), ambOk, EXT, m.ad, now + 30 * H);
    expect(m.wa).toHaveBeenCalledTimes(1);
  });
  test("sem consentimento: o planejador não escolhe WhatsApp", async () => {
    const m = montar();
    const r = await executarRecuperacao(jornada({ contato: { whatsapp: true, email: true, consentimentoRecuperacao: false, optOut: false } }), ambOk, EXT, m.ad, now);
    expect(r.decisao?.acao).toBe("deixar_com_yever");
    expect(m.wa).not.toHaveBeenCalled();
  });
  test("Yever com recuperação nativa ativa: o ERP NUNCA envia e-mail — só registra", async () => {
    const m = montar();
    const j = jornada({ contato: { whatsapp: false, email: true, consentimentoRecuperacao: true, optOut: false } });
    const r = await executarRecuperacao(j, ambOk, EXT, m.ad, now);
    expect(r).toMatchObject({ executou: false, desfecho: "registrada", motivo: "RECUPERACAO_NATIVA_YEVER_SEM_DUPLICAR" });
    expect(m.email).not.toHaveBeenCalled(); expect(m.wa).not.toHaveBeenCalled(); expect(m.site).not.toHaveBeenCalled();
    expect(m.store.todas()[0]).toMatchObject({ canal: "email_yever", desfecho: "registrada" });
  });
});

describe("adaptadores de produção: canais externos NÃO ligados", () => {
  test("sender de produção lança CANAL_NAO_LIGADO", async () => {
    await expect(senderProducaoNaoLigado("whatsapp").enviar(jornada(), "k")).rejects.toBeInstanceOf(CanalNaoLigadoError);
    await expect(senderProducaoNaoLigado("whatsapp").enviar(jornada(), "k")).rejects.toMatchObject({ code: "CANAL_NAO_LIGADO" });
  });
  test("sem adaptador de WhatsApp (produção) → 'falhou' com CANAL_NAO_LIGADO, nunca envia", async () => {
    const m = montar(); delete m.ad.whatsapp;
    const r = await executarRecuperacao(jornada(), amb({ recuperacaoAutorizada: true, metaAtiva: true }), { siteResume: true, externalChannels: true }, m.ad, now);
    expect(r).toMatchObject({ desfecho: "falhou", motivo: "CANAL_NAO_LIGADO" });
  });
  test("estático: o executor não importa nenhum cliente de envio (Meta/WhatsApp/e-mail/Yever)", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../web_channel/recuperacao_executor.ts"), "utf8") as string;
    const imports = (src.match(/^import .*$/gm) ?? []).join("\n");
    expect(imports).not.toMatch(/meta_|whatsapp_|mailer|yever_api|axios|twilio|node-fetch/i);
    expect(src).not.toMatch(/\bfetch\(/);
  });
});
