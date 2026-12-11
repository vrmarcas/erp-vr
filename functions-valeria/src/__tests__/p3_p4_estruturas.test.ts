import { podeOferecer, opcoesDisponiveis, normalizarWhatsapp, validarEmail, montarRegistroContato, leadCrmDoContato } from "../web_channel/captura_contato";
import { decidirRecuperacao, etapaDoAbandono, medirRecuperacao, type Jornada, type Ambiente } from "../web_channel/recuperacao_core";

describe("P3 — captura voluntária de contatos (desligada)", () => {
  test("nunca oferece com recurso desligado, após recusa, já informado ou já oferecido", () => {
    const e = { ofertasFeitas: 0, recusou: false, contatoJaInformado: false };
    expect(podeOferecer(e, false)).toEqual({ ok: false, motivo: "RECURSO_DESLIGADO" });
    expect(podeOferecer(e, true)).toEqual({ ok: true });
    expect(podeOferecer({ ...e, recusou: true }, true).ok).toBe(false);
    expect(podeOferecer({ ...e, ofertasFeitas: 1 }, true).ok).toBe(false);
    expect(podeOferecer({ ...e, contatoJaInformado: true }, true).ok).toBe(false);
  });
  test("condição comercial só aparece com condição autorizada vigente", () => {
    expect(opcoesDisponiveis(null)).not.toContain("condicao_autorizada");
    expect(opcoesDisponiveis({ id: "c1", textoOficial: "x", validaAte: 0 }, 1)).not.toContain("condicao_autorizada");
    expect(opcoesDisponiveis({ id: "c1", textoOficial: "x", validaAte: 10 }, 1)).toContain("condicao_autorizada");
    expect(() => montarRegistroContato({ opcao: "condicao_autorizada", whatsapp: "62 99999-0000" }, "v1", [])).toThrow("CONDICAO_NAO_AUTORIZADA");
  });
  test("validações de WhatsApp/e-mail; seleção exige WhatsApp", () => {
    expect(normalizarWhatsapp("(62) 99999-0000")).toBe("5562999990000");
    expect(normalizarWhatsapp("1234")).toBeNull(); expect(validarEmail("a@b.com")).toBe("a@b.com"); expect(validarEmail("a@b")).toBeNull();
    expect(() => montarRegistroContato({ opcao: "selecao_whatsapp", email: "a@b.com" }, "v1", [])).toThrow("WHATSAPP_OBRIGATORIO_PARA_ESTA_OPCAO");
    expect(() => montarRegistroContato({ opcao: "retorno_equipe" }, "v1", [])).toThrow("CONTATO_OBRIGATORIO_PARA_ESTA_OPCAO");
  });
  test("pedido de atendimento ≠ campanhas: opt-in separado, padrão falso; lead do CRM respeita isso", () => {
    const r = montarRegistroContato({ opcao: "retorno_equipe", whatsapp: "62999990000" }, "v1", [], 5);
    expect(r.consentimentoAtendimento).toMatchObject({ em: 5, versaoPolitica: "v1" }); expect(r.consentimentoCampanhas.aceito).toBe(false);
    expect(leadCrmDoContato(r, "a1")).toMatchObject({ canalPreferido: "whatsapp", podeReceberCampanhas: false, etapa: "aguardando_retorno" });
    expect(montarRegistroContato({ opcao: "retorno_equipe", email: "a@b.com", aceitaCampanhas: true }, "v1", []).consentimentoCampanhas.aceito).toBe(true);
  });
});

describe("P4 — recuperação comercial (planejador, sem envio)", () => {
  const H = 3600e3, now = 100 * H;
  const j = (x: Partial<Jornada> = {}): Jornada => ({ id: "j1", atendimentoId: "a1", marca: "vitre", ultimoEvento: now - 2 * H, teveRecomendacao: true, teveCarrinho: true, clicouCheckout: true, iniciouPagamento: false, pagamentoConfirmado: false, pedidoExistente: false, contato: { whatsapp: true, email: true, consentimentoRecuperacao: true, optOut: false }, tentativas: [], ...x });
  const amb = (x: Partial<Ambiente> = {}): Ambiente => ({ metaAtiva: true, yeverAtiva: true, yeverRecuperacaoNativa: true, recuperacaoAutorizada: true, incentivoAutorizadoId: null, ...x });
  test("pago ou com pedido: nunca recupera; nada é enviado em nenhum caso", () => {
    expect(decidirRecuperacao(j({ pagamentoConfirmado: true }), amb(), now).acao).toBe("nenhuma");
    expect(decidirRecuperacao(j({ pedidoExistente: true }), amb(), now).acao).toBe("nenhuma");
    expect(decidirRecuperacao(j(), amb(), now).enviar).toBe(false);
  });
  test("etapa do abandono e espera mínima", () => {
    expect(etapaDoAbandono(j({ iniciouPagamento: true }))).toBe("pagamento");
    expect(etapaDoAbandono(j({ teveCarrinho: false, clicouCheckout: false }))).toBe("recomendacao");
    expect(decidirRecuperacao(j({ ultimoEvento: now - 10 * 60e3 }), amb(), now).acao).toBe("aguardar");
  });
  test("hoje (sem autorização/Meta/Yever): só retomada no site", () => {
    expect(decidirRecuperacao(j(), amb({ recuperacaoAutorizada: false }), now)).toMatchObject({ acao: "retomar_no_site", motivo: "RECUPERACAO_EXTERNA_NAO_AUTORIZADA" });
    expect(decidirRecuperacao(j(), amb({ metaAtiva: false, yeverAtiva: false }), now).acao).toBe("retomar_no_site");
  });
  test("WhatsApp só com consentimento; opt-out respeitado; e-mail fica com a Yever (sem duplicar)", () => {
    expect(decidirRecuperacao(j(), amb(), now)).toMatchObject({ acao: "whatsapp", chaveDedupe: "j1|whatsapp|checkout" });
    expect(decidirRecuperacao(j({ contato: { whatsapp: true, email: true, consentimentoRecuperacao: false, optOut: false } }), amb(), now).acao).toBe("deixar_com_yever");
    expect(decidirRecuperacao(j({ contato: { whatsapp: true, email: true, consentimentoRecuperacao: true, optOut: true } }), amb(), now).motivo).toBe("OPT_OUT_RESPEITADO");
  });
  test("frequência: intervalo mínimo e uma tentativa por canal", () => {
    expect(decidirRecuperacao(j({ tentativas: [{ canal: "whatsapp", em: now - H, chave: "k" }] }), amb(), now).motivo).toBe("INTERVALO_MINIMO");
    expect(decidirRecuperacao(j({ tentativas: [{ canal: "whatsapp", em: now - 30 * H, chave: "k" }] }), amb(), now).acao).toBe("deixar_com_yever");
  });
  test("incentivo só com regra autorizada; mensuração separa recuperada (pago depois) de tentada", () => {
    expect(decidirRecuperacao(j(), amb(), now).incentivoId).toBeNull();
    expect(decidirRecuperacao(j(), amb({ incentivoAutorizadoId: "regra_1" }), now).incentivoId).toBe("regra_1");
    const m = medirRecuperacao([{ decisao: decidirRecuperacao(j(), amb(), now), pagoDepois: true, valorCents: 5000 }, { decisao: decidirRecuperacao(j({ pagamentoConfirmado: true }), amb(), now), pagoDepois: true, valorCents: 9000 }]);
    expect(m).toMatchObject({ jornadas: 2, ignoradasPagas: 1, recuperadas: 1, receitaRecuperadaCents: 5000 });
  });
});

import { planejarRetencao, POLITICA_PROPOSTA } from "../inteligencia/retencao_historico_core";
describe("Retenção (dry-run) cobre as novas estruturas", () => {
  test("transferências, tentativas e contatos voluntários vencem pelos prazos propostos; nada é apagado", () => {
    const D = 86400e3, now = 400 * D;
    const p = planejarRetencao([
      { colecao: "valeria_transferencias", id: "VT-1", createdAt: now - 31 * D }, { colecao: "valeria_transferencias", id: "VT-2", createdAt: now - 5 * D },
      { colecao: "valeria_transferencias_tentativas", id: "w1", createdAt: now - 3 * D },
      { colecao: "valeria_contatos_voluntarios", id: "c1", createdAt: now - 366 * D },
    ], POLITICA_PROPOSTA, now);
    expect(p).toMatchObject({ total: 3, dryRun: true, porColecao: { valeria_transferencias: 1, valeria_transferencias_tentativas: 1, valeria_contatos_voluntarios: 1 } });
  });
});
