/**
 * commercial_effects_gateway_firestore_emulator.test.ts — Fase 3.1A.
 *
 * Mesma cobertura central de commercial_effects_gateway.test.ts, mas
 * contra o Firestore Emulator REAL (não mock) — prova com semântica real
 * de Firestore que o gateway simulado grava onde deve (coleção isolada) e
 * nunca em nenhuma coleção operacional, e que o ambiente resolvido a
 * partir de `admin.app().options.projectId` real funciona de ponta a
 * ponta. Pula automaticamente (com aviso) se FIRESTORE_EMULATOR_HOST não
 * estiver configurado — nunca finge ter rodado contra Firestore real.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[commercial_effects_gateway_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("commercial_effects_gateway — Firestore Emulator real (demo-erp-vrmarcas-meta)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  test("environment_guard resolve 'homologacao' de verdade a partir do admin.app() real inicializado com projectId explícito", () => {
    const { resolveRuntimeEnvironment } = require("../environment_guard");
    // Projeto demo + FIRESTORE_EMULATOR_HOST ativo → classificado como homologação (ver environment_guard.ts).
    expect(resolveRuntimeEnvironment()).toBe("homologacao");
  });

  test("SimulatedQuoteReviewGateway grava no Firestore real só em valeria_meta_homolog_simulated_effects, nunca em coleção operacional", async () => {
    const { SimulatedQuoteReviewGateway } = require("../commercial_effects_gateway");
    const requestId = uniq("req_emu");
    const input = { conversationId: uniq("conv_emu"), organizationId: "org_emu", motivo: "teste real no emulador", requestId };

    const result = await new SimulatedQuoteReviewGateway().requestQuoteReview(input);
    expect(result).toEqual({ ok: true, jaSolicitado: false, simulated: true });

    const doc = await admin.firestore().collection("valeria_meta_homolog_simulated_effects").doc(requestId).get();
    expect(doc.exists).toBe(true);
    expect(doc.data()?.conversationId).toBe(input.conversationId);

    for (const col of ["valeria_handoffs", "atendimentos", "erp_vr"]) {
      const snap = await admin.firestore().collection(col).where("requestId", "==", requestId).get().catch(() => ({ empty: true }));
      expect(snap.empty).toBe(true);
    }
  });

  test("getQuoteReviewGateway() end-to-end via requestQuoteReview, Firestore real, nunca chama fetch", async () => {
    const originalFetch = (global as unknown as { fetch?: unknown }).fetch;
    const fetchSpy = jest.fn();
    (global as unknown as { fetch: unknown }).fetch = fetchSpy;
    try {
      const { requestQuoteReview } = require("../human_handoff");
      const requestId = uniq("req_emu2");
      await requestQuoteReview({ conversationId: uniq("conv_emu2"), organizationId: "org_emu", motivo: "teste", requestId });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      (global as unknown as { fetch: unknown }).fetch = originalFetch;
    }
  });
});
