import { isGreetingOnly, isCustomIntent, isSendIntent, extractVisitorName, nextState, EMPTY_STATE } from "../web_channel/conversation_context";
import { commercialFallback, forceWhatsappForward, MSG_FALLBACK, MSG_UNAVAILABLE } from "../web_channel/web_turn";
import { runConversationTurn } from "../valeria_core/conversation_engine";
import type { VitreToolContext } from "../web_channel/vitre_web_tools";

describe("saudação e nome (teste real do iPhone)", () => {
  test.each(["Olá", "Oi", "Bom dia", "Boa tarde", "Boa noite", "Tudo bem?", "Olá, tudo bem?", "Oi! Bom dia", "oii"])("'%s' é só cumprimento", (t) => {
    expect(isGreetingOnly(t)).toBe(true);
    expect(extractVisitorName(t, { firstMessage: true, vocab: new Set() })).toBeNull();
  });
  test.each(["Quero dar um presente", "Olá, quero um porta-vinho", "Gabriel", "Preciso de ajuda para escolher"])("'%s' não é cumprimento puro", (t) => {
    expect(isGreetingOnly(t)).toBe(false);
  });
  test("nome após o cumprimento (resposta à pergunta) é aceito", () => {
    expect(extractVisitorName("Gabriel", { firstMessage: true, vocab: new Set() })).toBe("Gabriel");
  });
});

describe("personalização: intenções", () => {
  test("detecta personalização e envio", () => {
    expect(isCustomIntent("Quero outra imagem, tem como personalizar?")).toBe(true);
    expect(isCustomIntent("Outro, uma imagem de um tênis")).toBe(true);
    expect(isCustomIntent("Qual a medida do porta-vinho?")).toBe(false);
    expect(isSendIntent("Quero enviar")).toBe(true);
    expect(isSendIntent("vou mandar a minha imagem")).toBe(true);
    expect(isSendIntent("Quero um porta-vinho")).toBe(false);
  });
  test("estado guarda que houve personalização", () => {
    expect(nextState({ ...EMPTY_STATE }, "tem como personalizar com outra imagem?").personalizacao).toBe(true);
    expect(nextState({ ...EMPTY_STATE }, "quero um presente").personalizacao).toBeFalsy();
  });
});

describe("fallback comercial (nunca handoff por falha pontual)", () => {
  test("com cartões, coerente e sem equipe", () => {
    const t = commercialFallback({ stopReason: "MAX_TOKENS", cards: 1, text: "Quero dar um presente" });
    expect(t).toMatch(/presentear/); expect(t).not.toMatch(/equipe|pessoa/i);
  });
  test("sem cartões, pergunta comercial simples", () => {
    expect(commercialFallback({ stopReason: "EMPTY_RESPONSE", cards: 0, text: "Quero dar um presente" })).toMatch(/ocasião/);
    expect(commercialFallback({ stopReason: "TRUNCATED_RESPONSE", cards: 0, text: "organizar" })).toBe(MSG_FALLBACK);
    expect(MSG_FALLBACK).not.toMatch(/equipe|pessoa/i);
  });
  test("indisponibilidade real é transparente e permite tentar de novo", () => {
    const t = commercialFallback({ stopReason: "PROVIDER_ERROR", cards: 0, text: "oi" });
    expect(t).toBe(MSG_UNAVAILABLE); expect(t).toMatch(/tentar de novo/);
  });
});

describe("botão do WhatsApp montado pelo backend", () => {
  test("resumo só com o que já se sabe, número da Vitre, sem e-mail/token", async () => {
    const forwards: unknown[] = [];
    const ctx = { whatsappNumber: "5562900000970", whatsapp: null, performWhatsappForward: async (w: unknown) => { forwards.push(w); } } as unknown as VitreToolContext;
    await forceWhatsappForward(ctx, { nome: "Gabriel", cartLines: [{ title: "Quadro Decorativo em Acrílico Cristalino | Vitre Decor", variantTitle: "Avião", quantity: 1 }], lastProductTitle: null, visitorTexts: ["Quero outra imagem, tem como personalizar?", "Outro, uma imagem de um tênis", "Quero enviar"], sendImage: true });
    expect(forwards).toHaveLength(1);
    const w = ctx.whatsapp!;
    expect(w.url.startsWith("https://wa.me/5562900000970?text=")).toBe(true);
    const txt = decodeURIComponent(w.url.split("text=")[1]);
    expect(txt).toMatch(/Sou Gabriel/); expect(txt).toMatch(/variante Avião/); expect(txt).toMatch(/1 unidade/); expect(txt).toMatch(/tênis/);
    expect(txt).not.toMatch(/@|token|vlr_/);
    expect(w.label).toBe("Enviar minha imagem pelo WhatsApp");
  });
});

describe("motor: teto de tokens depois das ferramentas ainda redige a resposta", () => {
  test("faz uma última chamada sem ferramentas em vez de descartar o trabalho", async () => {
    let calls = 0; const seenTools: number[] = [];
    const client = {
      chat: async (req: { tools: unknown[] }) => {
        calls++; seenTools.push(req.tools.length);
        if (calls === 1) return { ok: true, text: "", toolCalls: [{ id: "1", toolName: "x", arguments: {} }], finishReason: "tool_calls", usage: { inputTokens: 9000, outputTokens: 100 } };
        if (calls === 2) return { ok: true, text: "", toolCalls: [{ id: "2", toolName: "x", arguments: {} }], finishReason: "tool_calls", usage: { inputTokens: 9000, outputTokens: 100 } };
        return { ok: true, text: "Encontrei opções para presentear.", toolCalls: [], finishReason: "stop", usage: { inputTokens: 9000, outputTokens: 50 } };
      },
    };
    const r = await runConversationTurn<Record<string, never>>({
      client: client as never, model: "m", limits: { maxToolIterations: 5, maxWallClockMs: 30000, maxTotalTokens: 16000, maxResponseChars: 1400, maxOutputTokens: 2500, maxToolCallsPerResponse: 3 },
      systemPrompt: "s", history: [], currentUserMessage: { role: "user", text: "oi" }, tools: [{ name: "x", description: "", jsonSchema: {} }] as never,
      toolExecutor: async () => ({ ok: true, data: {}, errorCode: null, errorMessage: null }), effectClassOf: () => "READ_ONLY", context: {},
    });
    expect(r.stopReason).toBe("FINAL_TEXT"); expect(r.finalText).toMatch(/presentear/);
    expect(seenTools[seenTools.length - 1]).toBe(0);
  });
});
