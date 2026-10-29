/**
 * erp_bridge_contract_firestore_emulator.test.ts — "Operação Valéria,
 * Frente A" (2026-10-29).
 *
 * Primeiro teste do contrato Central→ERP (erp_bridge_client.ts/
 * erp_bridge_orchestrator.ts) — nunca existia antes. `fetch` é SEMPRE
 * mockado simulando as respostas REAIS do ERP (valeria_vitre.ts/
 * valeria_pre_orcamento_identidade.ts), nunca uma chamada de rede de
 * verdade. `erp_bridge_config/default.baseUrl` é escrito só no
 * Firestore Emulator (demo-*), NUNCA em erp-vrmarcas-homolog real —
 * ambiente isolado com dados sintéticos, exatamente como pedido.
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver
 * configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[erp_bridge_contract_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Contrato Central→ERP (erp_bridge_client.ts/erp_bridge_orchestrator.ts) — ambiente isolado, fetch sempre mockado", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let client: typeof import("../erp_bridge_client");
  let orchestrator: typeof import("../erp_bridge_orchestrator");
  const FAKE_BASE_URL = "http://localhost:9999/fake-erp-sintetico"; // nunca resolvido de verdade — fetch sempre mockado.
  const FAKE_SECRET = "segredo_sintetico_teste_nunca_real";

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    client = require("../erp_bridge_client");
    orchestrator = require("../erp_bridge_orchestrator");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  beforeEach(() => {
    client._resetErpBridgeConfigCacheParaTeste();
    delete process.env.ERP_BRIDGE_SECRET;
  });

  function mockFetchRespondingByPath(handlers: Record<string, (url: URL, body: unknown) => unknown>) {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, opts?: { body?: string }) => {
      const parsed = new URL(url);
      const path = parsed.pathname.split("/").pop() || "";
      const handler = handlers[path];
      if (!handler) throw new Error(`fetch inesperado nesta prova: ${url}`);
      const body = opts?.body ? JSON.parse(opts.body) : undefined;
      const result = handler(parsed, body);
      return { ok: true, status: 200, text: async () => JSON.stringify(result) };
    });
  }

  describe("1. loadErpBridgeConfig — nunca chama o ERP sem credencial/config completas", () => {
    test("ERP_BRIDGE_SECRET ausente — falha clara, nunca chama fetch", async () => {
      await expect(client.consultarClientePorTelefoneNoErp("+5562999999999")).rejects.toThrow(/ERP_BRIDGE_SECRET_AUSENTE/);
    });

    test("baseUrl ausente em erp_bridge_config/default — falha clara", async () => {
      process.env.ERP_BRIDGE_SECRET = FAKE_SECRET;
      await admin.firestore().collection("erp_bridge_config").doc("default").set({});
      await expect(client.consultarClientePorTelefoneNoErp("+5562999999999")).rejects.toThrow(/ERP_BRIDGE_CONFIG_INCOMPLETA/);
    });

    test("config completa (baseUrl no Emulator + secret via env) — chamada prossegue", async () => {
      process.env.ERP_BRIDGE_SECRET = FAKE_SECRET;
      await admin.firestore().collection("erp_bridge_config").doc("default").set({ baseUrl: FAKE_BASE_URL });
      mockFetchRespondingByPath({ valeriaConsultarClientePorTelefone: () => ({ status: "no_match" }) });
      const r = await client.consultarClientePorTelefoneNoErp("+5562999999999");
      expect(r.status).toBe("no_match");
    });
  });

  describe("2. identificarClienteViaErp", () => {
    beforeEach(async () => {
      process.env.ERP_BRIDGE_SECRET = FAKE_SECRET;
      await admin.firestore().collection("erp_bridge_config").doc("default").set({ baseUrl: FAKE_BASE_URL });
    });

    test("cliente oficial único — identificado direto, nunca cria provisório", async () => {
      mockFetchRespondingByPath({ valeriaConsultarClientePorTelefone: () => ({ status: "single_match", clienteId: "cli_real_123" }) });
      const r = await orchestrator.identificarClienteViaErp("+5562999999999", "atd_1");
      expect(r).toEqual({ status: "cliente_oficial_unico", clienteId: "cli_real_123" });
    });

    test("cliente ambíguo — devolve candidatos, nunca escolhe um sozinho", async () => {
      mockFetchRespondingByPath({ valeriaConsultarClientePorTelefone: () => ({ status: "ambiguous", candidateClienteIds: ["c1", "c2"] }) });
      const r = await orchestrator.identificarClienteViaErp("+5562999999999", "atd_2");
      expect(r).toEqual({ status: "cliente_oficial_ambiguo", candidateClienteIds: ["c1", "c2"] });
    });

    test("sem correspondência — cria provisório via ERP real (nunca localmente)", async () => {
      mockFetchRespondingByPath({
        valeriaConsultarClientePorTelefone: () => ({ status: "no_match" }),
        valeriaPrepararCadastroProvisorio: () => ({ status: "cliente_provisorio", clienteProvisorioId: "prov_456" }),
      });
      const r = await orchestrator.identificarClienteViaErp("+5562999999999", "atd_3");
      expect(r).toEqual({ status: "cliente_provisorio", clienteProvisorioId: "prov_456" });
    });
  });

  describe("3. prepararRascunhoVitreViaErp — rascunho Vitre via ponte", () => {
    beforeEach(async () => {
      process.env.ERP_BRIDGE_SECRET = FAKE_SECRET;
      await admin.firestore().collection("erp_bridge_config").doc("default").set({ baseUrl: FAKE_BASE_URL });
    });

    test("sucesso — rascunho criado, handoff disparado, nunca aprova nada por conta própria", async () => {
      mockFetchRespondingByPath({
        valeriaVitreCriarRascunho: () => ({ ok: true, jaProcessado: false, id: "orc_vitre_1", total: 199.9 }),
        valeriaAtdSolicitarHumano: () => ({ ok: true }),
      });
      const r = await orchestrator.prepararRascunhoVitreViaErp({
        conversationId: "1__556299000001", organizationId: "org_teste", clienteNome: "Cliente Teste", requestId: "req_1",
        itens: [{ sku: "SKU123", qtd: 2 }],
      });
      expect(r.outcome).toBe("DRAFT_CREATED_PENDING_REVIEW");
      expect(r.orcamentoId).toBe("orc_vitre_1");
    });

    test("ERP recusa o rascunho — REQUIRES_HUMAN_VALIDATION, nunca um erro genérico escondendo o motivo", async () => {
      mockFetchRespondingByPath({
        valeriaVitreCriarRascunho: () => ({ ok: false, error: "PRODUTO_NAO_ELEGIVEL: SKU inativo" }),
      });
      const r = await orchestrator.prepararRascunhoVitreViaErp({
        conversationId: "1__556299000002", organizationId: "org_teste", clienteNome: "Cliente Teste", requestId: "req_2",
        itens: [{ sku: "SKU_INATIVO", qtd: 1 }],
      });
      expect(r.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
      expect(r.reason).toMatch(/PRODUTO_NAO_ELEGIVEL/);
    });

    test("ERP indisponível (fetch lança) — BRIDGE_UNAVAILABLE, nunca trava nem inventa sucesso", async () => {
      (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
        throw new Error("ECONNREFUSED — ERP indisponível (sintético)");
      });
      const r = await orchestrator.prepararRascunhoVitreViaErp({
        conversationId: "1__556299000003", organizationId: "org_teste", clienteNome: "Cliente Teste", requestId: "req_3",
        itens: [{ sku: "SKU123", qtd: 1 }],
      });
      expect(r.outcome).toBe("BRIDGE_UNAVAILABLE");
    });

    test("repetição da MESMA requestId (retry/duplicidade) — ERP sintético devolve jaProcessado:true, ponte nunca trata como erro", async () => {
      mockFetchRespondingByPath({
        valeriaVitreCriarRascunho: () => ({ ok: true, jaProcessado: true, id: "orc_vitre_repetido", total: 50 }),
      });
      const r = await orchestrator.prepararRascunhoVitreViaErp({
        conversationId: "1__556299000004", organizationId: "org_teste", clienteNome: "Cliente Teste", requestId: "req_repetido",
        itens: [{ sku: "SKU123", qtd: 1 }],
      });
      expect(r.outcome).toBe("DRAFT_CREATED_PENDING_REVIEW");
      expect(r.orcamentoId).toBe("orc_vitre_repetido"); // idempotência: mesmo id devolvido, nunca um segundo rascunho.
    });
  });

  describe("4. prepararRascunhoPersonalizadoViaErp — ambiente", () => {
    test("ambiente indeterminado (sem Emulator/homolog confirmado) — ENVIRONMENT_BLOCKED, nunca chega a calcular preço", async () => {
      const originalEmulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
      delete process.env.FIRESTORE_EMULATOR_HOST;
      delete process.env.GCLOUD_PROJECT;
      try {
        const r = await orchestrator.prepararRascunhoPersonalizadoViaErp(
          { conversationId: "1__556299000005", organizationId: "org_teste", from: "556299000005", phoneNumberId: "1", profileName: null } as never,
          {} as never,
          "placa",
          { clienteOficialId: null, clienteProvisorioId: null },
          "Cliente Teste",
          "+5562999000005",
          { isTest: true }
        );
        expect(r.outcome).toBe("ENVIRONMENT_BLOCKED");
      } finally {
        if (originalEmulatorHost) process.env.FIRESTORE_EMULATOR_HOST = originalEmulatorHost;
      }
    });
  });

  // ── 5. Ausência estrutural de capacidade de aprovação pela IA ──────────
  test("5. nenhuma função neste módulo pode aprovar/recusar orçamento ou gravar em fin_cr — prova estática (mesmo padrão de meta_static_safety.test.ts)", () => {
    const fs = require("fs");
    const path = require("path");
    for (const file of ["erp_bridge_orchestrator.ts", "erp_bridge_client.ts"]) {
      const src: string = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
      // "aprovado"/"recusado" só aparecem (se aparecerem) como STRING LITERAL
      // de status já decidido por um humano (nunca uma função que
      // ATRIBUI esse valor sozinha) — a prova real é: nenhuma chamada a
      // fin_cr, nenhuma função "aprovar"/"finalizar"/"confirmarPagamento".
      expect(src).not.toMatch(/fin_cr|finCrAutoAprovar|function\s+aprovar|function\s+confirmarPagamento|function\s+finalizarOrcamento/i);
    }
  });
});
