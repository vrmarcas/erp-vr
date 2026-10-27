/**
 * environment_guard_homolog_interna.test.ts — Fase 3.7M (2026-10-23).
 *
 * Testes puros (sem Firestore) de `assertHomologInternaAutorizada` e
 * `assertSimulacaoCentralAutorizada` — a nova autorização restrita ao
 * projeto de homologação interna, e a porta de entrada combinada que
 * nunca enfraquece `assertStrictEmulatorEnvironment`.
 */
describe("Fase 3.7M — assertHomologInternaAutorizada", () => {
  const ORIGINAL_ENV = { ...process.env };

  // Achado real da Etapa 8E: ao rodar sob `firebase emulators:exec`, o
  // próprio CLI já injeta GCLOUD_PROJECT/FIREBASE_CONFIG apontando para o
  // projeto do Emulator (ex. "demo-erp-vrmarcas-meta") ANTES deste arquivo
  // rodar. Os testes abaixo só sobrescreviam GCLOUD_PROJECT/FIRESTORE_EMULATOR_HOST,
  // nunca FIREBASE_CONFIG/GOOGLE_CLOUD_PROJECT — então, só dentro da suíte
  // completa (nunca isolado, nunca sem o Emulator), os sinais ficavam
  // DIVERGENTES e `environment_guard.ts` bloqueava corretamente por
  // desenho ("sinais divergentes = indeterminado, nunca resolve na
  // dúvida"). Isso nunca foi um risco de isolamento — é exatamente o
  // comportamento fail-closed documentado — mas o teste precisa controlar
  // os 4 sinais por completo para testar GCLOUD_PROJECT isoladamente,
  // mesma precaução já usada em `environment_guard.test.ts`.
  beforeEach(() => {
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.FIREBASE_CONFIG;
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    jest.resetModules();
  });

  function freshModule() {
    jest.resetModules();
    return require("../environment_guard") as typeof import("../environment_guard");
  }

  test("projectId exato do homolog_interna real (sem FIRESTORE_EMULATOR_HOST) — autorizado", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas-cia-interna";
    const { assertHomologInternaAutorizada } = freshModule();
    expect(() => assertHomologInternaAutorizada("teste")).not.toThrow();
  });

  test("gêmeo demo- SEM FIRESTORE_EMULATOR_HOST — recusado (nunca aceita o demo- fora do emulador)", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "demo-erp-vrmarcas-cia-interna";
    const { assertHomologInternaAutorizada } = freshModule();
    expect(() => assertHomologInternaAutorizada("teste")).toThrow(/BLOQUEADO/);
  });

  test("gêmeo demo- COM FIRESTORE_EMULATOR_HOST — autorizado (seção 8: testar o caminho antes do projeto existir)", () => {
    process.env.FIRESTORE_EMULATOR_HOST = "localhost:8080";
    process.env.GCLOUD_PROJECT = "demo-erp-vrmarcas-cia-interna";
    const { assertHomologInternaAutorizada } = freshModule();
    expect(() => assertHomologInternaAutorizada("teste")).not.toThrow();
  });

  test("projeto de homologação do ERP já existente (erp-vrmarcas-homolog) — NUNCA autorizado (não é exceção genérica)", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas-homolog";
    const { assertHomologInternaAutorizada } = freshModule();
    expect(() => assertHomologInternaAutorizada("teste")).toThrow(/BLOQUEADO/);
  });

  test("projeto de produção (erp-vrmarcas) — NUNCA autorizado", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas";
    const { assertHomologInternaAutorizada } = freshModule();
    expect(() => assertHomologInternaAutorizada("teste")).toThrow(/BLOQUEADO/);
  });

  test("outro projeto demo- qualquer (não o gêmeo exato) — recusado, mesmo sob o emulador", () => {
    process.env.FIRESTORE_EMULATOR_HOST = "localhost:8080";
    process.env.GCLOUD_PROJECT = "demo-erp-homolog";
    const { assertHomologInternaAutorizada } = freshModule();
    expect(() => assertHomologInternaAutorizada("teste")).toThrow(/BLOQUEADO/);
  });
});

describe("Fase 3.7M — assertSimulacaoCentralAutorizada (porta de entrada combinada)", () => {
  const ORIGINAL_ENV = { ...process.env };
  // Mesmo achado real da Etapa 8E documentado no describe acima.
  beforeEach(() => {
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.FIREBASE_CONFIG;
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    jest.resetModules();
  });
  function freshModule() {
    jest.resetModules();
    return require("../environment_guard") as typeof import("../environment_guard");
  }

  test("emulador de desenvolvimento local comum (demo-erp-homolog) — ainda autorizado, guarda antiga nunca enfraquecida", () => {
    process.env.FIRESTORE_EMULATOR_HOST = "localhost:8080";
    process.env.GCLOUD_PROJECT = "demo-erp-homolog";
    const { assertSimulacaoCentralAutorizada } = freshModule();
    expect(() => assertSimulacaoCentralAutorizada("teste")).not.toThrow();
  });

  test("projeto de homologação interna real — autorizado pela segunda guarda", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas-cia-interna";
    const { assertSimulacaoCentralAutorizada } = freshModule();
    expect(() => assertSimulacaoCentralAutorizada("teste")).not.toThrow();
  });

  test("produção real — recusado pelas DUAS guardas, mensagem de erro cita as duas", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas";
    const { assertSimulacaoCentralAutorizada } = freshModule();
    expect(() => assertSimulacaoCentralAutorizada("teste")).toThrow(/duas guardas/);
  });

  test("erp-vrmarcas-homolog (homologação do ERP, outro propósito) — recusado pelas duas (nunca uma exceção ampla)", () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas-homolog";
    const { assertSimulacaoCentralAutorizada } = freshModule();
    expect(() => assertSimulacaoCentralAutorizada("teste")).toThrow(/duas guardas/);
  });
});
