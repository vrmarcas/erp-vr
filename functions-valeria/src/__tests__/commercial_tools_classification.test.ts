/**
 * commercial_tools_classification.test.ts — Fase 3.1A. Prova que a
 * política de ambiente por classe de efeito é aplicada de forma
 * determinística, e que uma ferramenta fora do registro nunca é
 * executada "por engano".
 */
jest.mock("firebase-admin", () => ({
  apps: [{}],
  app: () => ({ options: { projectId: (global as unknown as { __TEST_PROJECT_ID__?: string }).__TEST_PROJECT_ID__ ?? null } }),
}));

function setProjectId(id: string | null) {
  (global as unknown as { __TEST_PROJECT_ID__?: string | null }).__TEST_PROJECT_ID__ = id;
}

// Neutraliza sinais ambientais de environment_guard.ts (GCLOUD_PROJECT/
// GOOGLE_CLOUD_PROJECT/FIREBASE_CONFIG) — este arquivo só quer controlar o
// sinal "admin" via setProjectId; sem isso, rodar esta suíte junto de
// outra que exporta essas variáveis (ex.: a suíte do Firestore Emulator)
// contaminaria os casos de "ambiente indeterminado".
const ENV_KEYS = ["GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT", "FIREBASE_CONFIG"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  setProjectId(null);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

import { assertToolAllowedNow, isEffectClassAllowed, findToolClassification, COMMERCIAL_TOOLS_REGISTRY } from "../commercial_tools_classification";

describe("isEffectClassAllowed — política pura", () => {
  test("PURE sempre permitido, mesmo em ambiente indeterminado", () => {
    expect(isEffectClassAllowed("PURE", "indeterminado")).toBe(true);
    expect(isEffectClassAllowed("PURE", "production")).toBe(true);
    expect(isEffectClassAllowed("PURE", "homologacao")).toBe(true);
  });

  test("READ permitido em production/homologacao, nunca em indeterminado", () => {
    expect(isEffectClassAllowed("READ", "production")).toBe(true);
    expect(isEffectClassAllowed("READ", "homologacao")).toBe(true);
    expect(isEffectClassAllowed("READ", "indeterminado")).toBe(false);
  });

  test("WRITE permitido em production/homologacao (projeto já resolvido com certeza), nunca em indeterminado", () => {
    expect(isEffectClassAllowed("WRITE", "production")).toBe(true);
    expect(isEffectClassAllowed("WRITE", "homologacao")).toBe(true);
    expect(isEffectClassAllowed("WRITE", "indeterminado")).toBe(false);
  });

  test("EXTERNAL_EFFECT nunca permitido em indeterminado", () => {
    expect(isEffectClassAllowed("EXTERNAL_EFFECT", "indeterminado")).toBe(false);
  });
});

describe("Registro de ferramentas — cobertura mínima exigida pela Fase 3", () => {
  test.each(["computeQualificationGaps", "resolveProductMatch", "evaluateQuoteEligibility", "requestQuoteReview", "executeReadyCatalogDraftSideEffects"])(
    "%s está classificado no registro",
    (tool) => {
      expect(findToolClassification(tool)).not.toBeNull();
    }
  );

  test("requestQuoteReview e executeReadyCatalogDraftSideEffects são EXTERNAL_EFFECT (nunca classificados como READ/WRITE simples)", () => {
    expect(findToolClassification("requestQuoteReview")?.effectClass).toBe("EXTERNAL_EFFECT");
    expect(findToolClassification("executeReadyCatalogDraftSideEffects")?.effectClass).toBe("EXTERNAL_EFFECT");
  });

  test("nenhuma entrada duplicada no registro", () => {
    const names = COMMERCIAL_TOOLS_REGISTRY.map((e) => e.tool);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("assertToolAllowedNow — checagem em tempo real, nunca em cache", () => {
  test("ferramenta fora do registro → sempre bloqueada, mesmo em produção", () => {
    setProjectId("erp-vrmarcas");
    expect(() => assertToolAllowedNow("ferramenta_inventada_pelo_llm")).toThrow();
  });

  test("EXTERNAL_EFFECT com ambiente indeterminado → bloqueado — a IA não pode contornar via tool-calling", () => {
    setProjectId(null);
    expect(() => assertToolAllowedNow("requestQuoteReview")).toThrow();
  });

  test("EXTERNAL_EFFECT em homologação → permitido passar a checagem de classe (a decisão real/simulada é do gateway, não desta função)", () => {
    setProjectId("erp-vrmarcas-homolog");
    expect(() => assertToolAllowedNow("requestQuoteReview")).not.toThrow();
  });

  test("PURE sempre passa, mesmo sem nenhum projeto resolvido", () => {
    setProjectId(null);
    expect(() => assertToolAllowedNow("computeQualificationGaps")).not.toThrow();
  });

  // Achado real da Etapa 5AB (2026-10-23) — ver nota no código: sem o
  // ajuste `isHomologInternaAutorizado()`, estes dois casos lançavam
  // "BLOQUEADO... não é permitida no ambiente 'indeterminado'", mesmo
  // Master autenticado e mesmo a porta de entrada
  // (`assertSimulacaoCentralAutorizada`) já tendo autorizado a chamada —
  // o bloqueio era silencioso (`executeTool` só devolve `ok:false`, nunca
  // loga), explicando por que `valeria_catalog_drafts`/`valeria_briefings`
  // nunca eram gravados nos testes reais desta etapa.
  test("WRITE/EXTERNAL_EFFECT no projeto real de homologação interna (erp-vrmarcas-cia-interna) → permitido, mesmo resolveRuntimeEnvironment() classificando como indeterminado", () => {
    setProjectId("erp-vrmarcas-cia-interna");
    expect(() => assertToolAllowedNow("atualizar_qualificacao")).not.toThrow();
    expect(() => assertToolAllowedNow("transferir_para_humano")).not.toThrow();
  });

  test("WRITE/EXTERNAL_EFFECT no gêmeo demo- da homologação interna, só sob o Firestore Emulator → permitido", () => {
    setProjectId("demo-erp-vrmarcas-cia-interna");
    process.env.FIRESTORE_EMULATOR_HOST = "localhost:8080";
    try {
      expect(() => assertToolAllowedNow("atualizar_qualificacao")).not.toThrow();
    } finally {
      delete process.env.FIRESTORE_EMULATOR_HOST;
    }
  });

  test("o gêmeo demo- da homologação interna SEM o Firestore Emulator continua bloqueado (nunca uma aceitação genérica de 'qualquer demo-*')", () => {
    setProjectId("demo-erp-vrmarcas-cia-interna");
    expect(() => assertToolAllowedNow("atualizar_qualificacao")).toThrow();
  });

  test("um projeto GCP realmente desconhecido (nunca erp-vrmarcas-cia-interna) continua bloqueado — nunca uma aceitação genérica de 'qualquer indeterminado'", () => {
    setProjectId("algum-outro-projeto-gcp-desconhecido");
    expect(() => assertToolAllowedNow("atualizar_qualificacao")).toThrow();
  });
});
