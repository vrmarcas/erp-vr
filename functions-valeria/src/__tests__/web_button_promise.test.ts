/**
 * Hotfix 2026-12-10 — "Tem opções semelhantes?" não pode acabar no WhatsApp.
 * A promessa de "botão abaixo" só vira WhatsApp com necessidade comercial real ou pedido explícito.
 */
import { decideButtonPromise, stripButtonPromises } from "../web_channel/button_promise";

const base = { cards: 0, personalizacao: false, customIntent: false, visitorText: "Tem opções semelhantes?", whatsappNumber: true };

describe("promessa de botão no texto do modelo", () => {
  test("semelhantes + cartões: 'toque em Adicionar/Ver detalhes' → mantém (cartões existem), nunca WhatsApp", () => {
    const t = "Separei três opções parecidas. Toque no botão Adicionar ao carrinho abaixo da que preferir.";
    expect(decideButtonPromise(t, { ...base, cards: 3 })).toBe("keep");
  });
  test("semelhantes: promessa de WhatsApp SEM necessidade → remove a promessa (não encaminha)", () => {
    const t = "Tenho estas alternativas. Se preferir, toque no botão abaixo para falar com a equipe pelo WhatsApp.";
    expect(decideButtonPromise(t, { ...base, cards: 2 })).toBe("strip");
    expect(stripButtonPromises(t)).toBe("Tenho estas alternativas.");
  });
  test("pedido explícito do cliente → WhatsApp", () => {
    const t = "Claro! Toque no botão abaixo para falar com a equipe pelo WhatsApp.";
    expect(decideButtonPromise(t, { ...base, visitorText: "quero falar com uma vendedora" })).toBe("whatsapp");
    expect(decideButtonPromise(t, { ...base, visitorText: "pode me passar o whatsapp?" })).toBe("whatsapp");
  });
  test("personalização em curso / sob medida → WhatsApp", () => {
    const t = "Perfeito! Toque no botão abaixo para enviar sua arte à equipe.";
    expect(decideButtonPromise(t, { ...base, personalizacao: true, visitorText: "quero enviar" })).toBe("whatsapp");
    expect(decideButtonPromise(t, { ...base, customIntent: true, visitorText: "com o logo da empresa" })).toBe("whatsapp");
  });
  test("sem número de WhatsApp configurado → nunca encaminha (remove a promessa)", () => {
    const t = "Toque no botão abaixo para falar com a equipe pelo WhatsApp.";
    expect(decideButtonPromise(t, { ...base, visitorText: "quero falar com uma vendedora", whatsappNumber: false })).toBe("strip");
  });
  test("sem promessa de botão → nada a fazer", () => {
    expect(decideButtonPromise("Aqui estão as opções semelhantes do catálogo.", { ...base, cards: 3 })).toBe("none");
  });
  test("promessa de botão inexistente sem cartões → remove", () => {
    expect(decideButtonPromise("Toque no botão abaixo para ver mais.", base)).toBe("strip");
  });
  test("proposta de carrinho (botão próprio): 'toque no botão para adicionar' é mantido", () => {
    expect(decideButtonPromise("Preparei o cartão abaixo com os itens. Toque no botão para adicionar.", { ...base, cards: 1, visitorText: "pode colocar 2 no carrinho" })).toBe("keep");
  });
});
