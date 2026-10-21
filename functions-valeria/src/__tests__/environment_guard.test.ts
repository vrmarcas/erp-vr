/**
 * environment_guard.test.ts — Fase 3.1A. Cobre os cenários 3, 4, 5, 9 da
 * seção 5 do pedido (projeto indefinido/incorreto/correto, sem fallback
 * inseguro).
 */
import { computeRuntimeEnvironment, resolveRawProjectIdSignals, resolveRuntimeEnvironment } from "../environment_guard";

describe("computeRuntimeEnvironment — decisão pura, sem admin/process.env reais", () => {
  const NONE = { fromAdminApp: null, fromGcloudProjectEnv: null, fromGoogleCloudProjectEnv: null, fromFirebaseConfigEnv: null };

  test("nenhum sinal presente → indeterminado (nunca produção por omissão) — cenário 3", () => {
    expect(computeRuntimeEnvironment(NONE)).toBe("indeterminado");
  });

  test("admin.app().options.projectId === 'erp-vrmarcas-homolog' → homologacao — cenário 5", () => {
    expect(computeRuntimeEnvironment({ ...NONE, fromAdminApp: "erp-vrmarcas-homolog" })).toBe("homologacao");
  });

  test("admin.app().options.projectId === 'erp-vrmarcas' → production", () => {
    expect(computeRuntimeEnvironment({ ...NONE, fromAdminApp: "erp-vrmarcas" })).toBe("production");
  });

  test("projeto desconhecido (nem produção nem homolog, não é demo+emulador) → indeterminado — cenário 4", () => {
    expect(computeRuntimeEnvironment({ ...NONE, fromAdminApp: "algum-outro-projeto-qualquer" })).toBe("indeterminado");
  });

  test("GCLOUD_PROJECT e FIREBASE_CONFIG concordam em homolog → homologacao", () => {
    expect(
      computeRuntimeEnvironment({ ...NONE, fromGcloudProjectEnv: "erp-vrmarcas-homolog", fromFirebaseConfigEnv: "erp-vrmarcas-homolog" })
    ).toBe("homologacao");
  });

  test("sinais DIVERGENTES (admin diz homolog, env diz produção) → indeterminado, nunca escolhe um lado — cenário 9 (nunca fallback inseguro)", () => {
    expect(computeRuntimeEnvironment({ ...NONE, fromAdminApp: "erp-vrmarcas-homolog", fromGcloudProjectEnv: "erp-vrmarcas" })).toBe("indeterminado");
  });

  test("projeto 'demo-*' SEM FIRESTORE_EMULATOR_HOST → indeterminado (nunca homologação só pelo prefixo)", () => {
    const original = process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIRESTORE_EMULATOR_HOST;
    try {
      expect(computeRuntimeEnvironment({ ...NONE, fromAdminApp: "demo-qualquer-coisa" })).toBe("indeterminado");
    } finally {
      if (original !== undefined) process.env.FIRESTORE_EMULATOR_HOST = original;
    }
  });

  test("projeto 'demo-*' COM FIRESTORE_EMULATOR_HOST ativo → homologacao (testes locais/CI)", () => {
    const original = process.env.FIRESTORE_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
    try {
      expect(computeRuntimeEnvironment({ ...NONE, fromAdminApp: "demo-erp-vrmarcas-meta" })).toBe("homologacao");
    } finally {
      if (original === undefined) delete process.env.FIRESTORE_EMULATOR_HOST;
      else process.env.FIRESTORE_EMULATOR_HOST = original;
    }
  });
});

describe("resolveRawProjectIdSignals / resolveRuntimeEnvironment — integração real (admin mockado, process.env real)", () => {
  // Nunca assume um ambiente "limpo" por padrão — se esta suíte rodar junto
  // de outra que exporta GCLOUD_PROJECT/FIREBASE_CONFIG globalmente (ex.: a
  // suíte do Firestore Emulator), essas variáveis já estariam presentes
  // ANTES do primeiro teste, não só entre os testes. Por isso o clear
  // também roda no beforeEach, não só no afterEach.
  const clearEnv = () => {
    delete process.env.GCLOUD_PROJECT;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.FIREBASE_CONFIG;
  };
  beforeEach(clearEnv);
  afterEach(() => {
    clearEnv();
    jest.resetModules();
  });

  test("admin.apps vazio (nunca inicializado) + nenhuma env var → indeterminado", async () => {
    jest.resetModules();
    jest.doMock("firebase-admin", () => ({ apps: [] }));
    const mod = await import("../environment_guard");
    expect(mod.resolveRuntimeEnvironment()).toBe("indeterminado");
  });

  test("admin inicializado com projectId explícito 'erp-vrmarcas-homolog' → homologacao, SEM depender do gcloud default", async () => {
    jest.resetModules();
    jest.doMock("firebase-admin", () => ({
      apps: [{}],
      app: () => ({ options: { projectId: "erp-vrmarcas-homolog" } }),
    }));
    const mod = await import("../environment_guard");
    expect(mod.resolveRuntimeEnvironment()).toBe("homologacao");
  });

  test("GCLOUD_PROJECT setado para produção, admin sem projectId explícito → production (replica Cloud Functions real)", async () => {
    jest.resetModules();
    process.env.GCLOUD_PROJECT = "erp-vrmarcas";
    jest.doMock("firebase-admin", () => ({ apps: [{}], app: () => ({ options: {} }) }));
    const mod = await import("../environment_guard");
    expect(mod.resolveRuntimeEnvironment()).toBe("production");
  });

  test("o projeto 'atual' do gcloud do desenvolvedor NUNCA é consultado — resolveRawProjectIdSignals não chama gcloud, só admin/env", () => {
    // Prova estrutural: a própria função não tem nenhuma chamada a child_process/gcloud.
    const src = resolveRawProjectIdSignals.toString() + resolveRuntimeEnvironment.toString();
    expect(src).not.toMatch(/gcloud|execFileSync|execSync|spawnSync/);
  });
});
