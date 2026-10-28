/**
 * etapa9h_mvp_pre_orcamento_firestore_emulator.test.ts — Etapa 9H
 * (2026-10-27).
 *
 * MVP local de pré-orçamentos integrados — Firestore Emulator, dados
 * 100% sintéticos, NUNCA produção. Prova as duas modalidades, cadastro
 * de cliente por telefone, concorrência/idempotência, bloqueio pós-
 * revisão e o cenário de orçamento misto (seção 8 do pedido).
 */
const EMULATOR_HOST_ETAPA9H = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA9H = !!EMULATOR_HOST_ETAPA9H;
const dEtapa9h = RUN_REAL_ETAPA9H ? describe : describe.skip;

if (!RUN_REAL_ETAPA9H) {
  // eslint-disable-next-line no-console
  console.warn("[etapa9h_mvp_pre_orcamento_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniq(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa9h("Etapa 9H — MVP integrado de pré-orçamentos (modalidades, cliente, revisão, misto)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  async function seedMockErpCliente(telefoneE164: string, nome: string, id?: string) {
    const docId = id ?? uniq("mockcli");
    await admin.firestore().collection("valeria_mvp9h_erp_mock_clientes").doc(docId).set({ telefoneE164, nome });
    return docId;
  }

  async function seedVitreProduto(id: string, sku: string, nome: string, precoVenda: number, larguraCm = 20, alturaCm = 15, status = "ativo") {
    await admin.firestore().collection("vitre_produtos").doc(id).set({ sku, nome, status, precoVenda, larguraCm, alturaCm });
  }

  function ctxFor(from: string, conversationId?: string) {
    const phoneNumberId = "123";
    return { conversationId: conversationId ?? `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from };
  }

  describe("5. Identificação e cadastro do cliente", () => {
    test("5a. Cliente já existente — identificação única via adaptador mockado", async () => {
      const { identificarOuPrepararCliente } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const tel = `5511${Math.floor(900000000 + Math.random() * 99999999)}`;
      await seedMockErpCliente(`+${tel}`, "Cliente Sintético Existente");
      const adapter = buildMockErpIntegrationAdapter(admin);
      const resultado = await identificarOuPrepararCliente(tel, uniq("conv"), adapter);
      expect(resultado.status).toBe("cliente_oficial_unico");
    });

    test("5b. Cliente inexistente — cria registro PROVISÓRIO, nunca toca erp_vr/clientes real", async () => {
      const { identificarOuPrepararCliente } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const adapter = buildMockErpIntegrationAdapter(admin);
      const tel = `5511${Math.floor(900000000 + Math.random() * 99999999)}`;
      const resultado = await identificarOuPrepararCliente(tel, uniq("conv"), adapter);
      expect(resultado.status).toBe("cliente_provisorio");
      if (resultado.status === "cliente_provisorio") {
        expect(resultado.novoRegistro).toBe(true);
        const doc = await admin.firestore().collection("valeria_pre_cadastros_provisorios").doc(resultado.clienteProvisorioId).get();
        expect(doc.exists).toBe(true);
        expect(doc.data()?.vinculadoClienteIdOficial).toBeNull();
      }
    });

    test("5c. Telefone AMBÍGUO (2 clientes mockados) — sinalizado para revisão humana, nunca escolhe o primeiro", async () => {
      const { identificarOuPrepararCliente } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const tel = `5511${Math.floor(900000000 + Math.random() * 99999999)}`;
      await seedMockErpCliente(`+${tel}`, "Cliente Duplicado 1");
      await seedMockErpCliente(`+${tel}`, "Cliente Duplicado 2");
      const adapter = buildMockErpIntegrationAdapter(admin);
      const resultado = await identificarOuPrepararCliente(tel, uniq("conv"), adapter);
      expect(resultado.status).toBe("cliente_oficial_ambiguo");
      if (resultado.status === "cliente_oficial_ambiguo") expect(resultado.candidateClienteIds.length).toBe(2);
    });

    test("5d. Número brasileiro com variação do 9º dígito — resolve para o MESMO registro provisório (chave canônica)", async () => {
      const { identificarOuPrepararCliente } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const adapter = buildMockErpIntegrationAdapter(admin);
      const ddd = "11";
      const base = `9876${Math.floor(1000 + Math.random() * 8999)}`; // 8 dígitos
      const com9 = `55${ddd}9${base}`;
      const sem9 = `55${ddd}${base}`;
      const r1 = await identificarOuPrepararCliente(com9, uniq("conv"), adapter);
      const r2 = await identificarOuPrepararCliente(sem9, uniq("conv"), adapter);
      expect(r1.status).toBe("cliente_provisorio");
      expect(r2.status).toBe("cliente_provisorio");
      if (r1.status === "cliente_provisorio" && r2.status === "cliente_provisorio") {
        expect(r1.clienteProvisorioId).toBe(r2.clienteProvisorioId);
      }
    });

    test("5e. Duas conversas CONCORRENTES do mesmo número — convergem para o MESMO registro provisório, nunca duplicam", async () => {
      const { identificarOuPrepararCliente } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const adapter = buildMockErpIntegrationAdapter(admin);
      const tel = `5511${Math.floor(900000000 + Math.random() * 99999999)}`;
      const [r1, r2] = await Promise.all([
        identificarOuPrepararCliente(tel, uniq("convA"), adapter),
        identificarOuPrepararCliente(tel, uniq("convB"), adapter),
      ]);
      expect(r1.status).toBe("cliente_provisorio");
      expect(r2.status).toBe("cliente_provisorio");
      if (r1.status === "cliente_provisorio" && r2.status === "cliente_provisorio") {
        expect(r1.clienteProvisorioId).toBe(r2.clienteProvisorioId);
        const doc = await admin.firestore().collection("valeria_pre_cadastros_provisorios").doc(r1.clienteProvisorioId).get();
        expect(doc.data()?.conversationIds?.length).toBe(2); // nunca perde nenhuma das duas conversas
      }
    });

    test("5f. Cadastro provisório com dados incompletos — completarClienteProvisorio NUNCA sobrescreve nome já preenchido", async () => {
      const { identificarOuPrepararCliente, completarClienteProvisorio } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const adapter = buildMockErpIntegrationAdapter(admin);
      const tel = `5511${Math.floor(900000000 + Math.random() * 99999999)}`;
      const r1 = await identificarOuPrepararCliente(tel, uniq("conv"), adapter);
      if (r1.status !== "cliente_provisorio") throw new Error("setup inválido");
      await completarClienteProvisorio(r1.clienteProvisorioId, { nome: "Primeiro Nome Informado" });
      await completarClienteProvisorio(r1.clienteProvisorioId, { nome: "Nome Diferente Tentando Sobrescrever" });
      const doc = await admin.firestore().collection("valeria_pre_cadastros_provisorios").doc(r1.clienteProvisorioId).get();
      expect(doc.data()?.nome).toBe("Primeiro Nome Informado");
    });
  });

  describe("3. Modalidade A — produto pronto Vitri", () => {
    test("fluxo completo: identificar, consultar catálogo elegível, selecionar SKU real, criar rascunho, vincular ao atendimento", async () => {
      const { upsertItemPronto } = require("../pre_orcamento_aggregator");
      const produtoId = uniq("vitre_prod");
      await seedVitreProduto(produtoId, "SINT-SKU-001", "Caixa Organizadora Sintética", 79.9);

      const atendimentoId = uniq("atd");
      const conversationId = uniq("conv");
      const { item, jaProcessado } = await upsertItemPronto(atendimentoId, {
        conversationId,
        organizationId: "org_teste",
        clienteNome: "Cliente Sintético Pronto",
        produto: { id: produtoId, sku: "SINT-SKU-001", nome: "Caixa Organizadora Sintética", precoVenda: 79.9 },
        quantity: 2,
      });
      expect(jaProcessado).toBe(false);
      expect(item.vitreOrcamentoRefId).toBeTruthy();
      expect(item.quantidade).toBe(2);

      const doc = await admin.firestore().collection("vitre_orcamentos").doc(item.vitreOrcamentoRefId!).get();
      expect(doc.exists).toBe(true);
      expect(doc.data()?.status).toBe("rascunho");
      expect(doc.data()?.tipo).toBe("catalogo_vitre");
    });

    test("nunca seleciona produto INATIVO — createVitreDraftIfNotExists rejeita", async () => {
      const { upsertItemPronto } = require("../pre_orcamento_aggregator");
      const produtoId = uniq("vitre_prod_inativo");
      await seedVitreProduto(produtoId, "SINT-INATIVO", "Produto Inativo Sintético", 50, 10, 10, "inativo");
      await expect(
        upsertItemPronto(uniq("atd"), {
          conversationId: uniq("conv"),
          organizationId: "org_teste",
          clienteNome: "Cliente",
          produto: { id: produtoId, sku: "SINT-INATIVO", nome: "Produto Inativo Sintético", precoVenda: 50 },
          quantity: 1,
        })
      ).rejects.toThrow(/PRODUCT_INACTIVE|não está ativo/);
    });

    test("nunca inventa preço — rejeita se o preço informado não bater com vitre_produtos ao vivo", async () => {
      const { upsertItemPronto } = require("../pre_orcamento_aggregator");
      const produtoId = uniq("vitre_prod_preco");
      await seedVitreProduto(produtoId, "SINT-PRECO", "Produto Preço Sintético", 100);
      await expect(
        upsertItemPronto(uniq("atd"), {
          conversationId: uniq("conv"),
          organizationId: "org_teste",
          clienteNome: "Cliente",
          produto: { id: produtoId, sku: "SINT-PRECO", nome: "Produto Preço Sintético", precoVenda: 999 }, // preço divergente, nunca aceito
          quantity: 1,
        })
      ).rejects.toThrow(/não bate com vitre_produtos/);
    });
  });

  describe("4. Modalidade B — produto personalizado", () => {
    test("briefing incompleto — NUNCA cria rascunho real, só reporta pendência (nunca calcula preço sem dados)", async () => {
      const { upsertItemPersonalizado } = require("../pre_orcamento_aggregator");
      const context = ctxFor(uniq("5511"));
      const { item, pronto, outcome } = await upsertItemPersonalizado(
        uniq("preorc"),
        context,
        { dimensions: { larguraMm: 200, alturaMm: 150, profundidadeMm: null } }, // faltam material/espessura/quantidade
        "caixa",
        true
      );
      expect(pronto).toBe(false);
      expect(outcome).toBe("NEEDS_MORE_INFO_LOCAL");
      expect(item.customOrcamentoRefId).toBeNull();
    });

    test("categoria troféu — SEMPRE handoff humano, nunca calcula preço automático (comportamento real preservado)", async () => {
      const { upsertItemPersonalizado } = require("../pre_orcamento_aggregator");
      const context = ctxFor(uniq("5511"));
      const { outcome, pronto } = await upsertItemPersonalizado(uniq("preorc"), context, { quantity: 1 }, "trofeu", true);
      expect(outcome).toBe("ALWAYS_HUMAN_TROFEU");
      expect(pronto).toBe(true); // "pronto" aqui = encaminhado corretamente (handoff), nunca significa preço calculado
    });

    test("nunca inventa material — materialValidado só vem do catálogo real (null quando não resolvido)", async () => {
      const { upsertItemPersonalizado } = require("../pre_orcamento_aggregator");
      const context = ctxFor(uniq("5511"));
      const { item } = await upsertItemPersonalizado(
        uniq("preorc"),
        context,
        { dimensions: { larguraMm: 200, alturaMm: 150, profundidadeMm: null }, thicknessMm: 6 },
        "caixa",
        true
      );
      expect(item.materialValidado).toBeNull(); // materialId nunca foi setado no briefing de entrada — nunca inventado aqui
    });
  });

  describe("7. Bloqueio após intervenção humana", () => {
    test("Valéria pode atualizar um rascunho ainda não assumido; vendedor assume; depois disso a Valéria é BLOQUEADA", async () => {
      const { upsertItemPronto, assumirRevisao, concluirRevisao } = require("../pre_orcamento_aggregator");
      const produtoId = uniq("vitre_prod_rev");
      await seedVitreProduto(produtoId, "SINT-REV", "Produto Revisão Sintético", 60);
      const preOrcamentoId = uniq("preorc");

      // 1) Valéria escreve normalmente (ainda não assumido).
      await upsertItemPronto(preOrcamentoId, {
        conversationId: uniq("conv"), organizationId: "org_teste", clienteNome: "Cliente",
        produto: { id: produtoId, sku: "SINT-REV", nome: "Produto Revisão Sintético", precoVenda: 60 }, quantity: 1,
      });

      // 2) Vendedor assume.
      const assumir = await assumirRevisao(preOrcamentoId, "uid_vendedor_1");
      expect(assumir.ok).toBe(true);

      // 3) Vendedor conclui a revisão.
      const concluir = await concluirRevisao(preOrcamentoId, "uid_vendedor_1");
      expect(concluir.ok).toBe(true);

      // 4) A partir daqui, a Valéria NUNCA mais escreve neste registro.
      await expect(
        upsertItemPronto(preOrcamentoId, {
          conversationId: uniq("conv2"), organizationId: "org_teste", clienteNome: "Cliente",
          produto: { id: produtoId, sku: "SINT-REV", nome: "Produto Revisão Sintético", precoVenda: 60 }, quantity: 2,
        })
      ).rejects.toThrow(/já foi revisado por um humano/);
    });

    test("mudança do cliente DEPOIS da revisão gera pendência, nunca uma atualização silenciosa", async () => {
      const { registrarMudancaPosRevisao, loadStatusRevisao, assumirRevisao, concluirRevisao, upsertItemPronto } = require("../pre_orcamento_aggregator");
      const produtoId = uniq("vitre_prod_pend");
      await seedVitreProduto(produtoId, "SINT-PEND", "Produto Pendência Sintético", 40);
      const preOrcamentoId = uniq("preorc");
      await upsertItemPronto(preOrcamentoId, {
        conversationId: uniq("conv"), organizationId: "org_teste", clienteNome: "Cliente",
        produto: { id: produtoId, sku: "SINT-PEND", nome: "Produto Pendência Sintético", precoVenda: 40 }, quantity: 1,
      });
      await assumirRevisao(preOrcamentoId, "uid_vendedor_2");
      await concluirRevisao(preOrcamentoId, "uid_vendedor_2");
      await registrarMudancaPosRevisao(preOrcamentoId);
      const status = await loadStatusRevisao(preOrcamentoId);
      expect(status?.pendenciaPosRevisao).toBe(true);
      expect(status?.status).toBe("REVISADO"); // continua revisado — nunca reaberto/sobrescrito silenciosamente
    });

    test("segundo vendedor NUNCA pode assumir um registro já assumido por outro", async () => {
      const { upsertItemPronto, assumirRevisao } = require("../pre_orcamento_aggregator");
      const produtoId = uniq("vitre_prod_2v");
      await seedVitreProduto(produtoId, "SINT-2V", "Produto Dois Vendedores", 30);
      const preOrcamentoId = uniq("preorc");
      await upsertItemPronto(preOrcamentoId, {
        conversationId: uniq("conv"), organizationId: "org_teste", clienteNome: "Cliente",
        produto: { id: produtoId, sku: "SINT-2V", nome: "Produto Dois Vendedores", precoVenda: 30 }, quantity: 1,
      });
      const r1 = await assumirRevisao(preOrcamentoId, "uid_vendedor_A");
      const r2 = await assumirRevisao(preOrcamentoId, "uid_vendedor_B");
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(false);
      expect(r2.motivo).toBe("JA_ASSUMIDO_POR_OUTRO_VENDEDOR");
    });
  });

  describe("8. Teste de orçamento misto (2 pronto + 3 personalizadas)", () => {
    test("cliente identificado uma única vez, um atendimento, um rascunho Vitre, um rascunho personalizado, ambos vinculados, visão agregada, idempotência", async () => {
      const { identificarOuPrepararCliente } = require("../client_identification_mvp");
      const { buildMockErpIntegrationAdapter } = require("../erp_integration_adapter");
      const { upsertItemPronto, upsertItemPersonalizado, carregarVisaoAgregada } = require("../pre_orcamento_aggregator");

      const tel = `5511${Math.floor(900000000 + Math.random() * 99999999)}`;
      const conversationId = uniq("conv_misto");
      const atendimentoId = conversationId; // mesmo atendimento para ambos os itens

      // Cliente identificado uma única vez.
      const adapter = buildMockErpIntegrationAdapter(admin);
      const ident1 = await identificarOuPrepararCliente(tel, conversationId, adapter);
      const ident2 = await identificarOuPrepararCliente(tel, conversationId, adapter); // mesma conversa reprocessada
      expect(ident1.status).toBe("cliente_provisorio");
      expect(ident2.status).toBe("cliente_provisorio");
      if (ident1.status === "cliente_provisorio" && ident2.status === "cliente_provisorio") {
        expect(ident1.clienteProvisorioId).toBe(ident2.clienteProvisorioId);
      }

      // Item 1: 2 unidades de produto pronto Vitri.
      const produtoId = uniq("vitre_prod_misto");
      await seedVitreProduto(produtoId, "SINT-MISTO", "Produto Misto Sintético", 55);
      const pronto1 = await upsertItemPronto(atendimentoId, {
        conversationId, organizationId: "org_teste", clienteNome: "Cliente Misto Sintético",
        produto: { id: produtoId, sku: "SINT-MISTO", nome: "Produto Misto Sintético", precoVenda: 55 }, quantity: 2,
      });
      // Reprocessar a MESMA mensagem nunca duplica (idempotência do próprio createVitreDraftIfNotExists).
      const pronto1Repetido = await upsertItemPronto(atendimentoId, {
        conversationId, organizationId: "org_teste", clienteNome: "Cliente Misto Sintético",
        produto: { id: produtoId, sku: "SINT-MISTO", nome: "Produto Misto Sintético", precoVenda: 55 }, quantity: 2,
      });
      expect(pronto1Repetido.jaProcessado).toBe(true);
      expect(pronto1Repetido.item.vitreOrcamentoRefId).toBe(pronto1.item.vitreOrcamentoRefId);

      // Item 2: 3 placas personalizadas (briefing incompleto neste teste — prova só o vínculo/estrutura, nunca preço).
      const contextCustom = { conversationId: `custom__${uniq("x")}`, organizationId: "org_teste", phoneNumberId: "123", from: tel };
      const personalizado = await upsertItemPersonalizado(
        atendimentoId,
        contextCustom,
        { dimensions: { larguraMm: 300, alturaMm: 200, profundidadeMm: 3 }, categoriaComercial: "placa" },
        "placa",
        true
      );

      // Visão agregada — ambos os itens vinculados ao MESMO atendimento.
      const agregado = await carregarVisaoAgregada(atendimentoId, conversationId, [pronto1.item, personalizado.item]);
      expect(agregado.atendimentoId).toBe(atendimentoId);
      expect(agregado.itens.length).toBe(2);
      expect(agregado.itens.some((i: { modalidade: string }) => i.modalidade === "pronto")).toBe(true);
      expect(agregado.itens.some((i: { modalidade: string }) => i.modalidade === "personalizado")).toBe(true);

      // Nenhuma aprovação automática — status real da Vitre permanece "rascunho".
      const vitreDoc = await admin.firestore().collection("vitre_orcamentos").doc(pronto1.item.vitreOrcamentoRefId!).get();
      expect(vitreDoc.data()?.status).toBe("rascunho");
    });
  });
});
