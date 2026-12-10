/**
 * Testes unitários (puros, sem I/O) do ValerIA Core extraído e do perfil
 * Vitre e-commerce. Integração real (Firestore/Functions Emulator, HTTP,
 * ERP) fica em scripts/vitre_web_chat/e2e_web_chat.test.js.
 */
import * as fs from "fs";
import * as path from "path";
import { guardCommercialOutput, parseBrlToCents } from "../valeria_core/commercial_output_guard";
import { runConversationTurn, computeCallTimeoutMs } from "../valeria_core/conversation_engine";
import type { LlmChatRequest, LlmChatResult, LlmToolCallingClient } from "../valeria_core/llm_tool_calling_client";
import { CostGuardedLlmClient, newCostGuardSessionState } from "../valeria_core/llm_cost_guard";
import { normalizeShopifyProduct, searchProducts, findProduct, complementaryProducts, htmlToText, tokenize, type CatalogProduct } from "../web_channel/shopify_catalog";
import { executeVitreTool, VITRE_TOOL_SCHEMAS, VITRE_TOOL_EFFECTS, formatBrl, buildWhatsappMessage, type VitreToolContext } from "../web_channel/vitre_web_tools";
import { parseWebConfig, dailyBudgetUsd, DEFAULT_WEB_CONFIG, isTeamAvailable, EXAMPLE_TEAM_HOURS } from "../web_channel/web_config";
import { msgHandoff, MSG_HANDOFF_DONE, MSG_HANDOFF_NO_HOURS } from "../web_channel/web_turn";
import { buildVitreSystemPrompt, VITRE_DISCLOSURE_MESSAGE } from "../web_channel/vitre_brand_profile";
import { decidirReaberturaAtendimento, toPublicMessage } from "../web_channel/web_atendimento_store";
import { isWellFormedToken, newSessionToken, hashToken, isVerifiedTestKey } from "../web_channel/web_session";
import { budgetDayKey } from "../valeria_core/channel_budget_guard";

const STORE = "https://vitredecor.com";
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vitre_products_raw.json"), "utf8")).products as Record<string, unknown>[];
const products: CatalogProduct[] = raw.map((p) => normalizeShopifyProduct(p as never, STORE)).filter((p): p is CatalogProduct => !!p);

function ctx(over: Partial<VitreToolContext> = {}): VitreToolContext {
  return {
    atendimentoId: "web_vitre_test",
    catalog: { snapshot: { products, fetchedAt: Date.now(), source: "fixture", storeBaseUrl: STORE }, stale: false },
    storeBaseUrl: STORE,
    visitorTexts: [],
    cards: [],
    verifiedPricesCents: new Set(),
    verifiedUrls: new Set(),
    handoff: null,
    performHandoff: jest.fn(async () => undefined),
    ...over,
  };
}

describe("catálogo Shopify (snapshot público real de vitredecor.com)", () => {
  test("normaliza todos os produtos publicados com id, URL canônica, preço e imagens da CDN", () => {
    expect(raw.length).toBeGreaterThan(0);
    expect(products.length).toBe(raw.length);
    for (const p of products) {
      expect(p.url).toBe(`${STORE}/products/${p.handle}`);
      expect(p.priceMinCents).toBeGreaterThan(0);
      p.images.forEach((u) => expect(u.startsWith("https://cdn.shopify.com/")).toBe(true));
      expect(p.title).not.toMatch(/\| Vitre Decor$/);
    }
  });

  test("preço vigente = variant.price exatamente como a loja publica (amostra cruzada com o JSON bruto)", () => {
    for (const r of raw) {
      const p = findProduct(products, String(r.id))!;
      const rawPrices = (r.variants as Array<{ price: string }>).map((v) => Math.round(Number(v.price) * 100));
      expect(p.priceMinCents).toBe(Math.min(...rawPrices));
      expect(p.priceMaxCents).toBe(Math.max(...rawPrices));
    }
  });

  test("SKU vazio na Shopify vira null — nunca uma correspondência inventada", () => {
    const semSku = raw.find((r) => (r.variants as Array<{ sku: string | null }>).some((v) => !v.sku));
    expect(semSku).toBeDefined();
    const p = findProduct(products, String(semSku!.id))!;
    expect(p.variants.some((v) => v.sku === null)).toBe(true);
  });

  test("compare_at igual ao preço NÃO é tratado como promoção", () => {
    const p = normalizeShopifyProduct({ id: 1, handle: "x", title: "X", variants: [{ id: 2, price: "265.00", compare_at_price: "265.00", available: true }] }, STORE)!;
    expect(p.variants[0].compareAtCents).toBeNull();
  });

  test("produto sem preço numérico ou sem handle é descartado, nunca 'consertado'", () => {
    expect(normalizeShopifyProduct({ id: 1, handle: "x", title: "X", variants: [{ id: 2, price: "abc", available: true }] }, STORE)).toBeNull();
    expect(normalizeShopifyProduct({ id: 1, title: "X", variants: [{ id: 2, price: "10", available: true }] }, STORE)).toBeNull();
    expect(normalizeShopifyProduct({ id: 1, handle: "../evil", title: "X", variants: [{ id: 2, price: "10" }] }, STORE)).toBeNull();
  });

  test("busca por finalidade encontra produtos reais relevantes (maquiagem, vinho, café)", () => {
    expect(searchProducts(products, "organizador de maquiagem").map((p) => p.title).join(" ")).toMatch(/Maquiagem|Make/i);
    expect(searchProducts(products, "vinho").map((p) => p.title).join(" ")).toMatch(/Vinho/i);
    expect(searchProducts(products, "capsulas de cafe").map((p) => p.title).join(" ")).toMatch(/Cápsulas/i);
    expect(searchProducts(products, "foguete espacial nuclear")).toHaveLength(0);
  });

  test("filtro de preço máximo respeitado", () => {
    const r = searchProducts(products, "porta", { precoMaxCents: 30000 });
    r.forEach((p) => expect(p.priceMinCents).toBeLessThanOrEqual(30000));
  });

  test("complementares nunca incluem o próprio produto e compartilham ambiente", () => {
    const base = searchProducts(products, "porta guardanapo")[0];
    const comp = complementaryProducts(products, base);
    comp.forEach((c) => {
      expect(c.productId).not.toBe(base.productId);
      expect(c.environments.some((e) => base.environments.includes(e))).toBe(true);
    });
  });

  test("htmlToText remove tags e scripts do body_html", () => {
    expect(htmlToText("<p>Olá<script>x</script></p><b>mundo</b>")).not.toMatch(/</);
    expect(tokenize("Quero um organizador para maquiagem")).toEqual(expect.arrayContaining(["organizador", "maquiagem", "make"]));
  });
});

describe("ferramentas Vitre — permissões mínimas, validação e ausência de dado interno", () => {
  test("12 ferramentas; só handoff, registro de contato e botão de WhatsApp têm efeito (nenhuma escreve preço/orçamento/financeiro)", () => {
    expect(VITRE_TOOL_SCHEMAS.map((t) => t.name).sort()).toEqual(Object.keys(VITRE_TOOL_EFFECTS).sort());
    expect(Object.entries(VITRE_TOOL_EFFECTS).filter(([, e]) => e === "EXTERNAL_EFFECT").map(([n]) => n).sort()).toEqual(["encaminhar_whatsapp", "registrar_contato", "solicitar_atendimento_humano"]);
  });

  test("buscar_produtos devolve só campos comerciais públicos (nunca custo/margem/fornecedor)", async () => {
    const c = ctx();
    const r = await executeVitreTool("buscar_produtos", { consulta: "bandeja", precoMaximoReais: null, limite: 5 }, c);
    expect(r.ok).toBe(true);
    const json = JSON.stringify(r.data).toLowerCase();
    for (const proibido of ["custo", "margem", "markup", "fornecedor", "precovenda", "idexterno"]) expect(json).not.toContain(proibido);
    expect(c.verifiedPricesCents.size).toBeGreaterThan(0);
  });

  test("argumentos extras ou JSON inválido do modelo são rejeitados", async () => {
    expect((await executeVitreTool("buscar_produtos", { consulta: "x", precoMaximoReais: null, limite: 3, desconto: 50 }, ctx())).errorCode).toBe("VALIDATION_ERROR");
    expect((await executeVitreTool("buscar_produtos", { __invalid_json__: "{" }, ctx())).errorCode).toBe("VALIDATION_ERROR");
    expect((await executeVitreTool("aplicar_desconto", {}, ctx())).errorCode).toBe("UNKNOWN_TOOL");
  });

  test("mostrar_produtos só cria cartão para id existente; preço/URL/imagem vêm do catálogo", async () => {
    const c = ctx();
    const alvo = products[0];
    const r = await executeVitreTool("mostrar_produtos", { produtoIds: [alvo.productId, "999999999"] }, c);
    expect(r.ok).toBe(true);
    expect(c.cards).toHaveLength(1);
    expect(c.cards[0].url).toBe(alvo.url);
    expect(c.cards[0].priceCents).toBe(alvo.priceMinCents);
    expect(c.cards[0].image).toBe(alvo.images[0] ?? null);
    const nenhum = await executeVitreTool("mostrar_produtos", { produtoIds: ["123"] }, ctx());
    expect(nenhum.ok).toBe(false);
  });

  test("handoff: contato só é aceito se o visitante o escreveu", async () => {
    const c = ctx({ visitorTexts: ["Meu nome é Ana, meu email é ana@exemplo.com"] });
    const r = await executeVitreTool("solicitar_atendimento_humano", { motivo: "pedido_do_cliente", resumo: "quer falar com pessoa", nome: "Ana", email: "ana@exemplo.com", whatsapp: "62999990000" }, c);
    expect(r.ok).toBe(true);
    expect(c.handoff).toEqual({ motivo: "pedido_do_cliente", resumo: "quer falar com pessoa", nome: "Ana", email: "ana@exemplo.com", telefoneE164: null, resumoComercial: {} });
    expect(c.performHandoff).toHaveBeenCalledTimes(1);
  });

  test("handoff com motivo fora da lista é rejeitado", async () => {
    expect((await executeVitreTool("solicitar_atendimento_humano", { motivo: "dar_desconto", resumo: "", nome: null, email: null, whatsapp: null }, ctx())).errorCode).toBe("VALIDATION_ERROR");
  });

  test("catálogo indisponível → ferramenta falha explicitamente, nunca inventa", async () => {
    const r = await executeVitreTool("buscar_produtos", { consulta: "bandeja", precoMaximoReais: null, limite: 3 }, ctx({ catalog: { snapshot: null, stale: true } }));
    expect(r.errorCode).toBe("CATALOG_UNAVAILABLE");
  });

  test("catálogo velho → resultado marcado precisaConfirmacao", async () => {
    const c = ctx();
    c.catalog = { ...c.catalog, stale: true };
    const r = await executeVitreTool("buscar_produtos", { consulta: "bandeja", precoMaximoReais: null, limite: 3 }, c);
    expect((r.data as { precisaConfirmacao?: boolean }).precisaConfirmacao).toBe(true);
  });
});

describe("guarda de saída comercial", () => {
  const facts = { pricesCents: new Set([109000, 28500, 34500]), urls: new Set([`${STORE}/products/a`]), allowedPageUrlPrefixes: [`${STORE}/pages/`] };
  test("aceita preço verificado em formatos variados", () => {
    expect(guardCommercialOutput("Sai por R$ 1.090,00 ou R$285", facts).ok).toBe(true);
    expect(parseBrlToCents("1.090,00")).toBe(109000);
  });
  test("rejeita preço inventado", () => {
    const v = guardCommercialOutput("Esse custa R$ 99,90", facts);
    expect(v.ok).toBe(false);
  });
  test("rejeita desconto/cupom inventado", () => {
    expect(guardCommercialOutput("Te dou 10% de desconto", facts).ok).toBe(false);
    expect(guardCommercialOutput("Use o cupom VITRE", facts).ok).toBe(false);
  });
  test("remove link não verificado e mantém link verificado", () => {
    const v = guardCommercialOutput(`Veja ${STORE}/products/a e https://evil.example/x.`, facts);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.text).toContain(`${STORE}/products/a`);
      expect(v.text).not.toContain("evil.example");
      expect(v.removedLinks).toBe(1);
    }
  });
  test("formatBrl usado nas ferramentas é aceito pela guarda (ida e volta)", () => {
    const cents = 123456;
    expect(guardCommercialOutput(`Preço ${formatBrl(cents)}`, { ...facts, pricesCents: new Set([cents]) }).ok).toBe(true);
  });
});

class ScriptedClient implements LlmToolCallingClient {
  readonly providerName = "scripted";
  calls: LlmChatRequest[] = [];
  constructor(private readonly script: Array<(req: LlmChatRequest) => LlmChatResult>) {}
  async chat(req: LlmChatRequest): Promise<LlmChatResult> {
    this.calls.push(req);
    const step = this.script[this.calls.length - 1];
    if (!step) throw new Error("script acabou");
    return step(req);
  }
}
const ok = (over: Partial<LlmChatResult>): LlmChatResult => ({ ok: true, text: null, toolCalls: [], usage: { inputTokens: 1000, outputTokens: 100 }, model: "gpt-5-mini", latencyMs: 1, errorCode: null, errorMessage: null, finishReason: "stop", ...over });

describe("motor de conversa do Core (extraído de ValeriaLlmBrain.runTurn)", () => {
  const base = { model: "gpt-5-mini", systemPrompt: "s", history: [], currentUserMessage: { role: "user" as const, text: "oi" }, tools: VITRE_TOOL_SCHEMAS, effectClassOf: (n: string) => VITRE_TOOL_EFFECTS[n] ?? null };

  test("ferramenta → texto final", async () => {
    const c = ctx();
    const client = new ScriptedClient([
      () => ok({ toolCalls: [{ id: "1", toolName: "buscar_produtos", arguments: { consulta: "bandeja", precoMaximoReais: null, limite: 2 } }], finishReason: "tool_calls" }),
      () => ok({ text: "Separei duas bandejas." }),
    ]);
    const r = await runConversationTurn({ ...base, client, context: c, toolExecutor: executeVitreTool });
    expect(r.stopReason).toBe("FINAL_TEXT");
    expect(r.finalText).toBe("Separei duas bandejas.");
    expect(r.toolCalls[0].ok).toBe(true);
  });

  test("ferramenta de efeito encerra a oferta de ferramentas no turno", async () => {
    const c = ctx({ visitorTexts: ["quero falar com alguém"] });
    const client = new ScriptedClient([
      () => ok({ toolCalls: [{ id: "1", toolName: "solicitar_atendimento_humano", arguments: { motivo: "pedido_do_cliente", resumo: "x", nome: null, email: null, whatsapp: null } }] }),
      (req) => { expect(req.tools).toHaveLength(0); expect(req.toolChoice).toBe("none"); return ok({ text: "Encaminhei." }); },
    ]);
    const r = await runConversationTurn({ ...base, client, context: c, toolExecutor: executeVitreTool });
    expect(r.finalText).toBe("Encaminhei.");
  });

  test("resposta vazia / truncada nunca vira FINAL_TEXT", async () => {
    expect((await runConversationTurn({ ...base, client: new ScriptedClient([() => ok({ text: "" })]), context: ctx(), toolExecutor: executeVitreTool })).stopReason).toBe("EMPTY_RESPONSE");
    expect((await runConversationTurn({ ...base, client: new ScriptedClient([() => ok({ text: null, finishReason: "length" })]), context: ctx(), toolExecutor: executeVitreTool })).stopReason).toBe("TRUNCATED_RESPONSE");
  });

  test("gate final: humano assumiu durante o turno → resposta descartada", async () => {
    const r = await runConversationTurn({ ...base, client: new ScriptedClient([() => ok({ text: "oi" })]), context: ctx(), toolExecutor: executeVitreTool, finalAuthorizer: async () => ({ authorized: false, reason: "HUMAN" }) });
    expect(r.stopReason).toBe("HUMAN_MODE");
    expect(r.finalText).toBeNull();
  });

  test("cost guard bloqueia modelo fora da allowlist ANTES de qualquer chamada real", async () => {
    const inner = new ScriptedClient([]);
    const guarded = new CostGuardedLlmClient(inner, { allowedModels: ["gpt-5-mini"], maxCallsPerExecution: 4, maxTotalTokensPerExecution: 16000, maxCostUsdPerExecution: 0.02, maxCostUsdPerSession: 0.02 }, newCostGuardSessionState());
    const r = await runConversationTurn({ ...base, model: "gpt-4o", client: guarded, context: ctx(), toolExecutor: executeVitreTool });
    expect(r.stopReason).toBe("COST_GUARD_BLOCKED");
    expect(inner.calls).toHaveLength(0);
  });

  test("cost guard: teto de custo por execução interrompe o loop", async () => {
    const inner = new ScriptedClient([
      () => ok({ usage: { inputTokens: 200_000, outputTokens: 20_000 }, toolCalls: [{ id: "1", toolName: "buscar_produtos", arguments: { consulta: "x", precoMaximoReais: null, limite: 1 } }] }),
      () => ok({ text: "não deveria chegar" }),
    ]);
    const state = newCostGuardSessionState();
    const guarded = new CostGuardedLlmClient(inner, { allowedModels: ["gpt-5-mini"], maxCallsPerExecution: 4, maxTotalTokensPerExecution: 1_000_000, maxCostUsdPerExecution: 0.02, maxCostUsdPerSession: 1 }, state);
    const r = await runConversationTurn({ ...base, client: guarded, context: ctx(), toolExecutor: executeVitreTool, limits: { maxToolIterations: 4, maxWallClockMs: 20000, maxTotalTokens: 1_000_000, maxResponseChars: 700, maxOutputTokens: 2500, maxToolCallsPerResponse: 3 } });
    expect(r.stopReason).toBe("COST_GUARD_BLOCKED");
    expect(inner.calls).toHaveLength(1);
    expect(state.costUsd).toBeGreaterThan(0.02);
  });

  test("timeout por chamada nunca abaixo de 8s nem acima de 45s", () => {
    expect(computeCallTimeoutMs(0, 20000, 19000)).toBe(8000);
    expect(computeCallTimeoutMs(0, 999999, 0)).toBe(45000);
  });
});

describe("configuração, sessão, prompt e privacidade", () => {
  test("config ausente = canal fechado (fail-closed) e valores clampados", () => {
    const c = parseWebConfig(null);
    expect(c.enabled).toBe(false);
    expect(c.aiEnabled).toBe(false);
    const x = parseWebConfig({ enabled: true, aiEnabled: true, dailyBudgetBrl: 9999, model: "gpt-4o", allowedOrigins: ["javascript:alert(1)", "https://vitredecor.com"] });
    expect(x.dailyBudgetBrl).toBe(200);
    expect(x.model).toBe("gpt-6-luna"); // 2026-12-10: gpt-5-mini desativado pela OpenAI; padrão = gpt-6-luna
    expect(x.allowedOrigins).toEqual(["https://vitredecor.com"]);
  });

  test("teto padrão R$ 5/dia convertido com câmbio conservador (margem de segurança)", () => {
    expect(DEFAULT_WEB_CONFIG.dailyBudgetBrl).toBe(5);
    const usd = dailyBudgetUsd(DEFAULT_WEB_CONFIG);
    expect(usd).toBeLessThan(5 / 5.5);
    expect(usd).toBeGreaterThan(0.5);
  });

  test("token de sessão: 256 bits, formato estrito, só o hash é persistido", () => {
    const t = newSessionToken();
    expect(isWellFormedToken(t)).toBe(true);
    expect(isWellFormedToken("vws_curto")).toBe(false);
    expect(isWellFormedToken("web_vitre_abc")).toBe(false);
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("prompt Vitre: identifica IA, proíbe inventar preço/frete e não é o prompt da VR", () => {
    const p = buildVitreSystemPrompt({ storeBaseUrl: STORE, catalogStale: false });
    expect(p).toMatch(/assistente virtual com intelig[eê]ncia artificial/i);
    expect(p).toMatch(/Nunca invente produto, preço, desconto/);
    expect(p).not.toMatch(/VR Marcas/);
    expect(p).not.toMatch(/WhatsApp de verdade/);
    expect(VITRE_DISCLOSURE_MESSAGE).toMatch(/consultora virtual da Vitre/); expect(VITRE_DISCLOSURE_MESSAGE).toMatch(/Como posso te chamar/); expect(VITRE_DISCLOSURE_MESSAGE).not.toMatch(/equipe|pessoa|pre[çc]os/i);
    expect(buildVitreSystemPrompt({ storeBaseUrl: STORE, catalogStale: true })).toMatch(/desatualizados/);
  });

  test("reabertura: resolvido + humano sem trava volta para a ValerIA; com trava, não", () => {
    expect(decidirReaberturaAtendimento({ status: "resolvido", modoAtendimento: "humano" }, true).patch.modoAtendimento).toBe("valeria");
    expect(decidirReaberturaAtendimento({ status: "resolvido", modoAtendimento: "humano", travaHumanaPermanente: true }, true).patch.modoAtendimento).toBeUndefined();
    expect(decidirReaberturaAtendimento({ status: "aberto" }, true).reabrir).toBe(false);
  });

  test("mensagem pública nunca expõe meta interna nem mensagens de sistema não públicas", () => {
    const pub = toPublicMessage({ id: "1", actorType: "valeria", text: "oi", cards: [], meta: { costUsd: 0.01, tools: ["x"] }, createdAt: 1 });
    expect(JSON.stringify(pub)).not.toMatch(/costUsd|tools|meta/);
    expect(toPublicMessage({ id: "2", actorType: "system", text: "Handoff interno XYZ", createdAt: 1 })).toBeNull();
    expect(toPublicMessage({ id: "3", actorType: "system", text: "Gabriel Borges assumiu o atendimento.", createdAt: 1 })!.text).toBe("Uma pessoa da equipe Vitre Decor entrou na conversa.");
    expect(toPublicMessage({ id: "4", actorType: "human", actorName: "Gabriel Borges", text: "Olá", createdAt: 1 })!.authorName).toBe("Gabriel");
  });

  test("dia contábil do orçamento em horário de Brasília", () => {
    expect(budgetDayKey(Date.UTC(2026, 11, 9, 2, 0))).toBe("2026-12-08");
    expect(budgetDayKey(Date.UTC(2026, 11, 9, 4, 0))).toBe("2026-12-09");
  });
});

describe("horário da equipe humana", () => {
  // 2026-12-08 é terça-feira. Horário de Brasília = UTC-3.
  test("dentro e fora do horário comercial", () => {
    expect(isTeamAvailable(EXAMPLE_TEAM_HOURS, Date.UTC(2026, 11, 8, 13, 0))).toBe(true);   // 10h BRT terça
    expect(isTeamAvailable(EXAMPLE_TEAM_HOURS, Date.UTC(2026, 11, 8, 22, 0))).toBe(false);  // 19h BRT
    expect(isTeamAvailable(EXAMPLE_TEAM_HOURS, Date.UTC(2026, 11, 13, 13, 0))).toBe(false); // domingo
  });
  test("fora do horário, o encaminhamento nunca promete resposta imediata", () => {
    const cfg = parseWebConfig({ enabled: true, teamHours: EXAMPLE_TEAM_HOURS });
    expect(msgHandoff(cfg, Date.UTC(2026, 11, 8, 13, 0))).toBe(MSG_HANDOFF_DONE);
    const fora = msgHandoff(cfg, Date.UTC(2026, 11, 8, 23, 0));
    expect(fora).toMatch(/não ser imediata/);
    expect(fora).toMatch(/segunda a sexta/);
  });
  test("config inválida de horário cai no padrão; período de orçamento validado", () => {
    // Fail-closed: horário inválido ou ausente => null; nunca um horário inventado.
    expect(parseWebConfig({ teamHours: { start: "25:00", days: [9] } }).teamHours).toBeNull();
    expect(parseWebConfig({}).teamHours).toBeNull();
    expect(DEFAULT_WEB_CONFIG.teamHours).toBeNull();
    const semHorario = msgHandoff(parseWebConfig({ enabled: true }), Date.UTC(2026, 11, 8, 13, 0));
    expect(semHorario).toBe(MSG_HANDOFF_NO_HOURS);
    expect(semHorario).not.toMatch(/segunda|\d+h/);
    expect(isTeamAvailable(null)).toBe(false);
    expect(parseWebConfig({ budgetPeriodKey: "homolog-2026-12-08" }).budgetPeriodKey).toBe("homolog-2026-12-08");
    expect(parseWebConfig({ budgetPeriodKey: "../x" }).budgetPeriodKey).toBeNull();
  });
});

describe("achados da homologação real (2026-12-08)", () => {
  test("valor citado pelo próprio visitante é reconhecido (pode ser repetido sem virar preço inventado)", () => {
    const { extractMentionedAmountsCents } = require("../valeria_core/commercial_output_guard");
    expect(extractMentionedAmountsCents("Até uns R$ 300. O que indica?")).toEqual([30000]);
    expect(extractMentionedAmountsCents("tenho 1.200 reais")).toEqual([120000]);
  });
  test("prompt Vitre: handoff imediato quando pedem uma pessoa; não repete apresentação", () => {
    const p = buildVitreSystemPrompt({ storeBaseUrl: STORE, catalogStale: false });
    expect(p).toMatch(/IMEDIATAMENTE/);
    expect(p).toMatch(/não repita a apresentação/);
  });
});

describe("motor: forçar resposta na última iteração (opt-in)", () => {
  const base = { model: "gpt-5-mini", systemPrompt: "s", history: [], currentUserMessage: { role: "user" as const, text: "oi" }, tools: VITRE_TOOL_SCHEMAS, effectClassOf: (n: string) => VITRE_TOOL_EFFECTS[n] ?? null };
  const call = (n: number) => ok({ toolCalls: [{ id: String(n), toolName: "buscar_produtos", arguments: { consulta: "bandeja", precoMaximoReais: null, limite: 1 } }] });
  test("sem a flag, ferramentas até o fim viram MAX_ITERATIONS (comportamento original preservado)", async () => {
    const r = await runConversationTurn({ ...base, client: new ScriptedClient([() => call(1), () => call(2)]), context: ctx(), toolExecutor: executeVitreTool, limits: { ...{ maxToolIterations: 2, maxWallClockMs: 20000, maxTotalTokens: 99999, maxResponseChars: 700, maxOutputTokens: 2500, maxToolCallsPerResponse: 3 } } });
    expect(r.stopReason).toBe("MAX_ITERATIONS");
  });
  test("com a flag, a última chamada não oferece ferramentas e o modelo responde", async () => {
    const client = new ScriptedClient([() => call(1), (req) => { expect(req.tools).toHaveLength(0); expect(req.toolChoice).toBe("none"); return ok({ text: "Aqui estão." }); }]);
    const r = await runConversationTurn({ ...base, client, context: ctx(), toolExecutor: executeVitreTool, forceAnswerOnLastIteration: true, limits: { maxToolIterations: 2, maxWallClockMs: 20000, maxTotalTokens: 99999, maxResponseChars: 700, maxOutputTokens: 2500, maxToolCallsPerResponse: 3 } });
    expect(r.finalText).toBe("Aqui estão.");
  });
});

test("materiais: comparação na descrição ('sensação de peça de vidro') não vira material", () => {
  const cesena = products.find((p) => /cesena/.test(p.handle) && /maquiagem/.test(p.handle))!;
  expect(cesena.description).toMatch(/vidro/);
  expect(cesena.materials.join(" ")).not.toMatch(/vidro/i);
  expect(products.every((p) => p.materials.every((m) => /acr[ií]lico/i.test(m)))).toBe(true);
});

test("resposta longa é cortada no fim de uma frase, nunca no meio", () => {
  const { trimAtSentence } = require("../web_channel/web_turn");
  const t = "Primeira frase completa. " + "Segunda frase bem longa ".repeat(60) + "fim.";
  const r = trimAtSentence(t, 900);
  expect(r.length).toBeLessThanOrEqual(900);
  expect(r.endsWith(".") || r.endsWith("…")).toBe(true);
  expect(trimAtSentence("curta.", 900)).toBe("curta.");
});

describe("pós-processamento (achado da reabertura real)", () => {
  const { stripInternalMentions, autoCardsFromText } = require("../web_channel/vitre_web_tools");
  test("remove a 'chamada escrita' de ferramenta e ids internos", () => {
    const t = "Aqui vão opções de porta vinho.\n\nmostrar_produtos ids: 8459447435455, 8459447402687\nQuer detalhes?";
    const r = stripInternalMentions(t);
    expect(r).not.toMatch(/mostrar_produtos|8459447435455/);
    expect(r).toMatch(/porta vinho/);
    expect(r).toMatch(/Quer detalhes/);
  });
  test("cartões automáticos só de produtos verificados citados no texto", () => {
    const seen = new Map(products.filter((p) => /Vinho/.test(p.title)).map((p) => [p.productId, p]));
    const r = autoCardsFromText("Temos o Porta Vinho Lyon em Acrílico e o Porta Vinho Cosenza.", seen);
    expect(r.map((p: CatalogProduct) => p.title).join(" ")).toMatch(/Lyon/);
    expect(r.map((p: CatalogProduct) => p.title).join(" ")).toMatch(/Cosenza/);
    expect(autoCardsFromText("Temos bandejas lindas.", seen)).toHaveLength(0);
  });
});

test("busca: 'porta vinho' traz só porta-vinhos (todas as palavras no título ganham)", () => {
  const r = searchProducts(products, "porta vinho");
  expect(r.length).toBeGreaterThan(0);
  r.forEach((p) => expect(p.title).toMatch(/Vinho/));
});


describe("refinamento comercial (achados do teste pessoal, 2026-12-08)", () => {
  const { buildContextBlock, nextState, EMPTY_STATE } = require("../web_channel/conversation_context");
  const { stripUnverifiedMeasures, numbersIn } = require("../valeria_core/commercial_output_guard");
  test("orçamento do backend prevalece na busca (modelo não amplia o teto)", async () => {
    const c = ctx({ budgetCents: 20000 });
    const r = await executeVitreTool("buscar_produtos", { consulta: "presente", precoMaximoReais: 999, limite: 8 }, c);
    const ps = (r.data as { produtos: Array<{ produtoId: string }> }).produtos;
    ps.forEach((x) => expect(findProduct(products, x.produtoId)!.priceMinCents).toBeLessThanOrEqual(20000));
  });
  test("cartão acima do orçamento nunca é exibido", async () => {
    const caro = products.find((p) => p.priceMinCents > 20000)!;
    const barato = products.find((p) => p.priceMinCents <= 20000 && p.available)!;
    const c = ctx({ budgetCents: 20000 });
    await executeVitreTool("mostrar_produtos", { produtoIds: [caro.productId, barato.productId] }, c);
    expect(c.cards.map((k) => k.productId)).toEqual([barato.productId]);
    expect(c.blockedByBudget).toEqual([caro.productId]);
  });
  test("medida inventada é removida; medida da ficha permanece (caso real Cosenza)", () => {
    const cos = products.find((p) => /Cosenza/.test(p.title) && /Vinho/.test(p.title))!;
    expect(cos.dimensions[0]).toMatch(/9cm comprimento x 30cm largura x 17cm altura/);
    const nums = new Set<string>(); cos.dimensions.forEach((d: string) => numbersIn(d).forEach((n: string) => nums.add(n)));
    const bad = stripUnverifiedMeasures("Segue as medidas do Porta Vinho Cosenza: 34cm x 11cm x 11cm. Quer ver o cartão?", nums);
    expect(bad.removed).toBeGreaterThan(0);
    expect(bad.text).not.toMatch(/34cm/);
    const good = stripUnverifiedMeasures("O Cosenza mede 9cm x 30cm x 17cm.", nums);
    expect(good.removed).toBe(0);
  });
  test("todas as 47 fichas têm medida e prazo de produção extraídos", () => {
    expect(products.filter((p) => p.dimensions.length).length).toBe(products.length);
    expect(products.filter((p) => p.productionTime).length).toBe(products.length);
  });
  test("registrar_contato só aceita dado escrito pelo visitante", async () => {
    const saved: unknown[] = [];
    const c = ctx({ visitorTexts: ["meu nome é Marina Teste e meu WhatsApp é (62) 99999-0000"], performContact: async (x: unknown) => { saved.push(x); } });
    const ok = await executeVitreTool("registrar_contato", { nome: "Marina Teste", email: null, whatsapp: "(62) 99999-0000" }, c);
    expect(ok.ok).toBe(true);
    expect(saved).toEqual([{ nome: "Marina Teste", email: null, telefoneE164: "+5562999990000" }]);
    const inventado = await executeVitreTool("registrar_contato", { nome: "Fulano", email: "x@y.com", whatsapp: null }, ctx({ visitorTexts: ["oi"], performContact: async () => undefined }));
    expect(inventado.ok).toBe(false);
  });
  test("contexto destaca a mensagem atual, numera últimos cartões e calcula totais", () => {
    const st = nextState(nextState(EMPTY_STATE, "Meu orçamento é R$ 150."), "Posso comprar três unidades?");
    const lp = products.filter((p) => p.priceMinCents <= 15000).slice(0, 2);
    const b = buildContextBlock({ currentText: "Posso comprar três unidades?", state: st, lastProducts: lp });
    expect(b).toMatch(/MENSAGEM ATUAL DO CLIENTE/);
    expect(b).toMatch(/1\. /);
    expect(b).toMatch(/ORÇAMENTO DO CLIENTE: até R\$ 150,00/);
    expect(b).toMatch(/3 × /);
  });
  test("mudança de assunto limpa orçamento e quantidade anteriores", () => {
    let st = nextState(EMPTY_STATE, "Estou procurando um presente de até R$ 200.");
    expect(st.orcamentoMaxCents).toBe(20000);
    st = nextState(st, "Quero algo para organizar perfumes.");
    expect(st.orcamentoMaxCents).toBeNull();
  });
});

describe("refinamento comercial — sanitizadores (achados da rodada real A–D)", () => {
  const { stripFalseCapabilities, stripInternalMentions } = require("../web_channel/vitre_web_tools");
  test("remove promessa de calcular frete/pedir CEP e orienta para o carrinho", () => {
    const r = stripFalseCapabilities("O Cesena está disponível por R$ 265,00. Quer que eu calcule agora para você? Se sim, me diz o CEP.");
    expect(r.text).not.toMatch(/me diz o CEP|calcule/);
    expect(r.text).toMatch(/carrinho/);
    expect(stripFalseCapabilities("O frete e o prazo são calculados no carrinho com o CEP.").removed).toBe(0);
  });
  test("remove código interno de motivo do texto", () => {
    expect(stripInternalMentions('Encaminhei seu pedido para uma vendedora com o motivo "pedido_personalizado". A equipe vai te responder.')).toBe("Encaminhei seu pedido para uma vendedora. A equipe vai te responder.");
  });
});

describe("achados da rodada real A–D (2ª passada)", () => {
  test("'presente' até R$ 150 encontra opções reais dentro do orçamento (antes: 0)", () => {
    const r = searchProducts(products, "presente", { precoMaxCents: 15000, limite: 5 });
    expect(r.length).toBeGreaterThan(1);
    r.forEach((p) => expect(p.priceMinCents).toBeLessThanOrEqual(15000));
  });
  test("preço não verificado remove só a frase, preservando o resto", () => {
    const { stripUnverifiedPriceSentences } = require("../valeria_core/commercial_output_guard");
    const r = stripUnverifiedPriceSentences("Separei boas opções dentro do seu orçamento. Posso mostrar opções até R$200. O Cosenza sai por R$ 80,00.", new Set([8000, 15000]));
    expect(r.removed).toBe(1);
    expect(r.text).toBe("Separei boas opções dentro do seu orçamento. O Cosenza sai por R$ 80,00.");
  });
});

import { stripUnconfirmedLogistics } from "../web_channel/vitre_web_tools";
describe("prazos e transportadora não confirmados (decisão 2026-12-08)", () => {
  test("remove transportadora e prazos em dias de produção/entrega", () => {
    for (const f of ["Enviamos pelos Correios.", "Enviamos com Total Express e Correios.", "O prazo de produção é em média 06 à 08 dias úteis.", "Chega em 5 a 15 dias úteis.", "A entrega leva 10 dias corridos.", "Despachamos em 3 dias."]) {
      expect(stripUnconfirmedLogistics("Ótima escolha! " + f).text).toBe("Ótima escolha!");
    }
  });
  test("preserva troca/devolução, medidas e preço", () => {
    const t = "Você tem 7 dias para troca ou devolução após o recebimento. Mede 30 cm e custa R$ 195,00.";
    expect(stripUnconfirmedLogistics(t)).toEqual({ text: t, removed: 0, shippingRemoved: false });
  });
});

describe("conversas reais nunca são teste", () => {
  test("sem testKeyHash configurado nenhuma credencial vale; config antiga com markConversationsAsTest é ignorada", () => {
    const cfg = parseWebConfig({ enabled: true, markConversationsAsTest: true } as Record<string, unknown>);
    expect(cfg.testKeyHash).toBeNull();
    expect(DEFAULT_WEB_CONFIG.testKeyHash).toBeNull();
    expect(isVerifiedTestKey("qualquer-coisa-com-tamanho-suficiente", cfg.testKeyHash)).toBe(false);
  });
  test("só a credencial cujo hash confere vira teste", () => {
    const key = "vtk_credencial_de_teste_suficientemente_longa";
    const cfg = parseWebConfig({ testKeyHash: hashToken(key) });
    expect(isVerifiedTestKey(key, cfg.testKeyHash)).toBe(true);
    expect(isVerifiedTestKey(key + "x", cfg.testKeyHash)).toBe(false);
    expect(isVerifiedTestKey(undefined, cfg.testKeyHash)).toBe(false);
    expect(isVerifiedTestKey(["array"], cfg.testKeyHash)).toBe(false);
    expect(parseWebConfig({ testKeyHash: "nao-e-hash" }).testKeyHash).toBeNull();
  });
});

describe("encaminhamento ao WhatsApp", () => {
  test("número só da config e só em formato BR válido", () => {
    expect(DEFAULT_WEB_CONFIG.whatsappNumber).toBeNull();
    expect(parseWebConfig({ whatsappNumber: "5562900000000" }).whatsappNumber).toBe("5562900000000");
    for (const bad of ["+5562900000000", "62900000000", "5562abc", "15550000000"]) expect(parseWebConfig({ whatsappNumber: bad }).whatsappNumber).toBeNull();
  });
  test("padrão da mensagem: 1ª pessoa, parágrafos, títulos em negrito, sem observações internas nem campos vazios", () => {
    const m = buildWhatsappMessage({ motivo: "personalizacao", produto: "Organizador de Bonés em Acrílico Asti", medidas: null, quantidade: null, personalizacao: "Gostaria de aumentar as medidas do organizador para comportar mais bonés", observacao: "Cliente interessado em peça sob medida (INTERNO)", nome: "Gabriel" });
    expect(m).toBe("Olá! Sou Gabriel. Vim pelo atendimento da ValerIA no site da Vitre Decor e gostaria de solicitar um orçamento personalizado.\n\n*Produto:* Organizador de Bonés em Acrílico Asti.\n\n*Personalização:* Gostaria de aumentar as medidas do organizador para comportar mais bonés.\n\nGostaria de verificar a viabilidade e receber um orçamento.");
    expect(m).not.toMatch(/Observa|INTERNO|Medidas|Quantidade/);
    const x = buildWhatsappMessage({ motivo: "personalizacao", produto: "Asti", medidas: "60 × 30 cm", quantidade: 2, personalizacao: "Quero maior", observacao: null, finalidade: "Organização de perfumes", cidade: "Goiânia" });
    expect(x).toContain("*Medidas:* 60 × 30 cm.\n*Quantidade:* 2 unidades.\n*Finalidade:* Organização de perfumes.\n*Cidade:* Goiânia.");
    expect(decodeURIComponent(encodeURIComponent(x))).toBe(x);
  });
  test("mensagem só com campos informados", () => {
    const m = buildWhatsappMessage({ motivo: "personalizacao", produto: "organizador", medidas: null, quantidade: 2, personalizacao: null, observacao: null });
    expect(m).toContain("orçamento personalizado");
    expect(m).toContain("*Produto:* organizador.");
    expect(m).toContain("*Quantidade:* 2 unidades.");
    expect(m).not.toContain("Medidas");
    expect(m).not.toContain("Personalização");
    const c = buildWhatsappMessage({ motivo: "pedido_do_cliente", produto: null, medidas: null, quantidade: null, personalizacao: null, observacao: null });
    expect(c).toContain("continuar meu atendimento");
    expect(c).not.toContain("orçamento");
  });
  test("ferramenta é de efeito e está no esquema", () => {
    expect(VITRE_TOOL_EFFECTS.encaminhar_whatsapp).toBe("EXTERNAL_EFFECT");
    expect(VITRE_TOOL_SCHEMAS.some((t) => t.name === "encaminhar_whatsapp")).toBe(true);
  });
});
