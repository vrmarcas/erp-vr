/**
 * commercial_effects_gateway.test.ts — Fase 3.1A. Cobre os cenários 1, 2,
 * 6, 7, 8, 10 da seção 5 do pedido: homologação nunca chama produção,
 * handoff simulado não cria solicitação real, tentativa de override via
 * parâmetro é rejeitada, e o comportamento de produção permanece
 * byte-a-byte compatível com o `human_handoff.ts` original (pré-Fase 3.1A).
 */
const _store: Record<string, Record<string, unknown>> = {};

jest.mock("firebase-admin", () => ({
  apps: [{}],
  app: () => ({ options: { projectId: (global as unknown as { __TEST_PROJECT_ID__?: string }).__TEST_PROJECT_ID__ ?? null } }),
  firestore: () => ({
    collection: (col: string) => ({
      doc: (id: string) => ({
        get: jest.fn(async () => {
          const key = `${col}/${id}`;
          return { exists: _store[key] !== undefined, data: () => _store[key] };
        }),
        set: jest.fn(async (data: unknown) => {
          _store[`${col}/${id}`] = data as Record<string, unknown>;
        }),
      }),
    }),
  }),
}));

function setProjectId(id: string | null) {
  (global as unknown as { __TEST_PROJECT_ID__?: string | null }).__TEST_PROJECT_ID__ = id;
}

import { getQuoteReviewGateway, ProductionQuoteReviewGateway, SimulatedQuoteReviewGateway } from "../commercial_effects_gateway";
import { requestQuoteReview } from "../human_handoff";

const INPUT = { conversationId: "conv_teste_1", organizationId: "org_teste_1", motivo: "teste", requestId: "req_teste_1" };

// environment_guard.ts também lê GCLOUD_PROJECT/GOOGLE_CLOUD_PROJECT/
// FIREBASE_CONFIG como sinais secundários — este arquivo só quer controlar
// o sinal "admin" (via setProjectId), então neutraliza qualquer valor
// ambiental dessas 3 variáveis (ex.: deixado por uma suíte rodada com o
// Firestore Emulator ativo globalmente) para nunca contaminar os testes
// que esperam "nenhum sinal" ou "só o sinal do admin".
const ENV_KEYS = ["GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT", "FIREBASE_CONFIG"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];

  Object.keys(_store).forEach((k) => delete _store[k]);
  setProjectId(null);
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
    throw new Error("fetch não deveria ser chamado neste teste");
  });
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("getQuoteReviewGateway — fábrica, único ponto de decisão", () => {
  test("ambiente 'production' (erp-vrmarcas) → ProductionQuoteReviewGateway", () => {
    setProjectId("erp-vrmarcas");
    expect(getQuoteReviewGateway()).toBeInstanceOf(ProductionQuoteReviewGateway);
  });

  test("ambiente 'homologacao' (erp-vrmarcas-homolog) → SimulatedQuoteReviewGateway", () => {
    setProjectId("erp-vrmarcas-homolog");
    expect(getQuoteReviewGateway()).toBeInstanceOf(SimulatedQuoteReviewGateway);
  });

  test("ambiente indeterminado → lança (fail-closed), nunca devolve um gateway 'na dúvida' — cenário 3/9", () => {
    setProjectId(null);
    expect(() => getQuoteReviewGateway()).toThrow();
  });

  test("getQuoteReviewGateway() não aceita NENHUM argumento — impossível o chamador (ou o LLM, indiretamente) escolher o ambiente — cenário 8", () => {
    expect(getQuoteReviewGateway.length).toBe(0);
  });
});

describe("Homologação NUNCA chama produção — cenário 1", () => {
  test("SimulatedQuoteReviewGateway nunca chama fetch()", async () => {
    setProjectId("erp-vrmarcas-homolog");
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("requestQuoteReview (ponto de entrada público, usado por commercial_quote_orchestrator.ts) em homologação também nunca chama fetch", async () => {
    setProjectId("erp-vrmarcas-homolog");
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    const result = await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.simulated).toBe(true);
  });
});

describe("Handoff simulado não cria solicitação real — cenário 6", () => {
  test("grava só na coleção isolada de simulação, nunca em valeria_handoffs/atendimentos", async () => {
    setProjectId("erp-vrmarcas-homolog");
    await requestQuoteReview(INPUT);
    const keys = Object.keys(_store);
    expect(keys.some((k) => k.startsWith("valeria_meta_homolog_simulated_effects/"))).toBe(true);
    expect(keys.some((k) => k.includes("valeria_handoffs") || k.includes("atendimentos"))).toBe(false);
  });

  test("resultado simulado é estruturalmente equivalente a um sucesso real (ok:true) — não quebra o chamador", async () => {
    setProjectId("erp-vrmarcas-homolog");
    const result = await requestQuoteReview(INPUT);
    expect(result.ok).toBe(true);
    expect(result.simulated).toBe(true);
  });
});

describe("Rascunho/handoff simulado não cria pedido real — cenário 7 (nível do gateway; criação de rascunho em si é WRITE isolado por projeto, coberto por commercial_tools_classification.test.ts)", () => {
  test("em homologação, nenhuma chamada de rede ocorre em nenhum caminho do gateway", async () => {
    setProjectId("erp-vrmarcas-homolog");
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    await new SimulatedQuoteReviewGateway().requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Tentativa de sobrescrever o ambiente via parâmetro do LLM é rejeitada — cenário 8", () => {
  test("requestQuoteReview(input) não tem (nem aceita) nenhum campo de ambiente/projeto/endpoint no input", () => {
    // Prova estrutural: o tipo de entrada só tem conversationId/organizationId/motivo/requestId.
    const inputWithInjectionAttempt = { ...INPUT, environment: "production", projectId: "erp-vrmarcas", endpoint: "https://evil.example" } as never;
    setProjectId("erp-vrmarcas-homolog");
    // mesmo passando campos extras (que o TS normalmente rejeitaria, aqui forçado via `as never`
    // para simular um chamador que ignora tipos — ex.: dados vindos de JSON de uma tool do LLM),
    // o gateway nunca os lê — a decisão de ambiente é 100% de getQuoteReviewGateway(), que não
    // recebe o `input` de forma alguma antes de decidir qual implementação usar.
    return requestQuoteReview(inputWithInjectionAttempt).then((r) => {
      expect(r.simulated).toBe(true); // continuou em homologação, ignorando a tentativa de override
    });
  });
});

describe("Compatibilidade byte-a-byte com o human_handoff.ts original em produção — cenário 10", () => {
  test("ProductionQuoteReviewGateway chama a MESMA URL/payload/headers do código original pré-Fase-3.1A", async () => {
    setProjectId("erp-vrmarcas");
    process.env.VALERIA_HANDOFF_SECRET = "segredo_teste";
    let capturedUrl = "";
    let capturedInit: RequestInit = {};
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, init: RequestInit) => {
      capturedUrl = url;
      capturedInit = init;
      return { json: async () => ({ ok: true, jaSolicitado: false }) };
    });

    const result = await requestQuoteReview(INPUT);

    expect(capturedUrl).toBe("https://us-central1-erp-vrmarcas.cloudfunctions.net/atdSolicitarHumanoValeria");
    expect(capturedInit.method).toBe("POST");
    expect((capturedInit.headers as Record<string, string>)["Authorization"]).toBe("Bearer segredo_teste");
    expect(JSON.parse(capturedInit.body as string)).toEqual({
      conversationId: INPUT.conversationId,
      organizationId: INPUT.organizationId,
      motivo: INPUT.motivo,
      requestId: INPUT.requestId,
    });
    expect(result).toEqual({ ok: true, jaSolicitado: false, error: undefined });
  });

  test("produção sem secret configurado → SHARED_SECRET_NOT_CONFIGURED, nunca chama fetch (mesmo comportamento original)", async () => {
    setProjectId("erp-vrmarcas");
    delete process.env.VALERIA_HANDOFF_SECRET;
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    const result = await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: false, jaSolicitado: false, error: "SHARED_SECRET_NOT_CONFIGURED" });
  });

  test("produção com falha de rede → REQUEST_FAILED, nunca lança (mesmo comportamento original)", async () => {
    setProjectId("erp-vrmarcas");
    process.env.VALERIA_HANDOFF_SECRET = "segredo_teste";
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const result = await requestQuoteReview(INPUT);
    expect(result).toEqual({ ok: false, jaSolicitado: false, error: "REQUEST_FAILED" });
  });
});

describe("Ambiente indeterminado durante requestQuoteReview — nunca lança para o chamador, nunca fallback inseguro — cenário 3/9", () => {
  test("requestQuoteReview nunca lança (preserva a garantia original da função) mesmo com ambiente indeterminado", async () => {
    setProjectId(null);
    const result = await requestQuoteReview(INPUT);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("ENVIRONMENT_INDETERMINATE");
  });

  test("ambiente indeterminado nunca chama fetch nem grava simulação — bloqueio total", async () => {
    setProjectId(null);
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(Object.keys(_store).some((k) => k.startsWith("valeria_meta_homolog_simulated_effects/"))).toBe(false);
  });

  /**
   * Achado da Etapa 5AC, CORRIGIDO na Etapa 8B (seção 3 do plano da Etapa
   * 8A, item "commercial_effects_gateway.ts estendido"): esta camada
   * resolvia "erp-vrmarcas-cia-interna" (projeto REAL da Central, fora do
   * Emulador) como "indeterminado" e bloqueava TOTALMENTE qualquer efeito
   * EXTERNAL_EFFECT — mesmo o simulado. `getQuoteReviewGateway()` agora
   * recai em `isHomologInternaAutorizado()` (mesmo padrão já usado por
   * `assertToolAllowedNow`) quando `assertEnvironmentForExternalEffect`
   * lança por ambiente indeterminado — SEMPRE para `SimulatedQuoteReviewGateway`,
   * NUNCA para `ProductionQuoteReviewGateway` (produção continua exigindo
   * literalmente `env==="production"`, nunca alcançável por este caminho).
   * Resultado: o futuro modo "llm_real" (ainda bloqueado, ver
   * cia_llm_real_mode.ts) poderá produzir um efeito SIMULADO mesmo quando
   * rodar no projeto real da Central (não só no seu gêmeo `demo-*`), sem
   * nunca abrir um caminho para produção.
   */
  test("'erp-vrmarcas-cia-interna' (projeto real, fora do Emulator) agora resolve para SimulatedQuoteReviewGateway — nunca produção, nunca bloqueio total", async () => {
    setProjectId("erp-vrmarcas-cia-interna");
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    expect(getQuoteReviewGateway()).toBeInstanceOf(SimulatedQuoteReviewGateway);
    const result = await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.simulated).toBe(true);
    expect(Object.keys(_store).some((k) => k.startsWith("valeria_meta_homolog_simulated_effects/"))).toBe(true);
  });

  test("'erp-vrmarcas-cia-interna' NUNCA vira ProductionQuoteReviewGateway, mesmo com o ajuste da Etapa 8B — só env==='production' literal alcança produção", () => {
    setProjectId("erp-vrmarcas-cia-interna");
    expect(getQuoteReviewGateway()).not.toBeInstanceOf(ProductionQuoteReviewGateway);
  });

  test("qualquer OUTRO projeto indeterminado (não autorizado) continua bloqueado — o ajuste da Etapa 8B nunca é uma aceitação genérica", async () => {
    setProjectId("projeto-totalmente-desconhecido");
    const fetchSpy = (global as unknown as { fetch: jest.Mock }).fetch;
    const result = await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: false, jaSolicitado: false, error: "ENVIRONMENT_INDETERMINATE" });
    expect(Object.keys(_store).some((k) => k.startsWith("valeria_meta_homolog_simulated_effects/"))).toBe(false);
  });
});

describe("Fase 5 — credencial própria do pedido de humano (sem o segredo legado do ChatVolt)", () => {
  test("produção ignora erp_vr/valeria_config: sem VALERIA_HANDOFF_SECRET não chama nada, mesmo com o legado presente", async () => {
    setProjectId("erp-vrmarcas");
    delete process.env.VALERIA_HANDOFF_SECRET;
    _store["erp_vr/valeria_config"] = { data: JSON.stringify({ secret: "segredo_legado" }) };
    const fetchSpy = jest.fn();
    (global as unknown as { fetch: jest.Mock }).fetch = fetchSpy;
    const result = await requestQuoteReview(INPUT);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.error).toBe("SHARED_SECRET_NOT_CONFIGURED");
  });
});
