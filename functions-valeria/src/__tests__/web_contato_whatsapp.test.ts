/** Condução de contato (2026-12-10): frase real da produção + variações; sem IA. */
import { detectContactIntent, contactReply, OFERTA_CHAT_MARCA } from "../web_channel/contact_intent";
import { intentToolFlags } from "../web_channel/vitre_web_tools";

describe("intenções de contato", () => {
  test.each([
    "existe algum contato para tirar duvidas?", // frase real
    "Vocês têm WhatsApp?", "Qual o telefone de vocês?", "Tem algum número para falar com a loja?", "Como entro em contato com vocês?", "quais os canais de atendimento?",
  ])("canais: %s", (t) => expect(detectContactIntent(t, "")).toBe("canais"));
  test.each(["Quero falar com uma vendedora", "Falar com alguém da equipe", "Prefiro atendimento com uma pessoa", "posso conversar com um atendente?"])(
    "pedido explícito de pessoa: %s", (t) => expect(detectContactIntent(t, "")).toBe("humano"));
  test.each([
    ["meu pedido chegou quebrado, qual o contato?", "pós-venda segue o fluxo de encaminhamento"],
    ["qual o e-mail de vocês?", "e-mail pedido explicitamente"],
    ["quero personalizar com meu logo, qual o whatsapp?", "personalização segue o fluxo próprio"],
    ["quero um porta vinho", "pergunta comercial comum"],
  ])("fora do atalho: %s (%s)", (t) => expect(detectContactIntent(t, "")).toBeNull());
  test("confirmação só vale logo depois da oferta de equipe no chat", () => {
    const oferta = contactReply("humano");
    expect(oferta).toContain(OFERTA_CHAT_MARCA);
    expect(detectContactIntent("pode ser por aqui", oferta)).toBe("confirmar_chat");
    expect(detectContactIntent("aqui pelo chat", oferta)).toBe("confirmar_chat");
    expect(detectContactIntent("pode ser por aqui", "Outra resposta qualquer")).toBeNull();
  });
  test("respostas oferecem WhatsApp, mantêm a ValerIA e não priorizam e-mail", () => {
    for (const k of ["canais", "humano"] as const) { const r = contactReply(k); expect(r).toMatch(/WhatsApp oficial/); expect(r).toMatch(/sigo/); expect(r).not.toMatch(/e-?mail/i); }
  });
  test("a palavra 'contato' sozinha não libera mais a ferramenta de atendimento humano", () => {
    expect(intentToolFlags("existe algum contato para tirar duvidas?").humano).toBe(false);
    expect(intentToolFlags("quero falar com uma pessoa").humano).toBe(true);
  });
});
