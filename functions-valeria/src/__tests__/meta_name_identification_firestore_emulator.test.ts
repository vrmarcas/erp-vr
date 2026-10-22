/**
 * meta_name_identification_firestore_emulator.test.ts — Fase 3.6G.1
 * (2026-10-21).
 *
 * Os 12 cenários exigidos (seção 5 do pedido), integrados ponta a ponta
 * via `executeTool("atualizar_qualificacao", ...)` contra o Firestore
 * Emulator real — prova que a ponte de identidade (3.6B) + o motor de
 * nome (meta_name_identification.ts) se conectam de verdade, nunca só em
 * mock. Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver
 * configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_name_identification_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("identificação por nome — Firestore Emulator real (Fase 3.6G.1)", () => {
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

  function ctxFor(from: string, profileName: string | null = null, organizationId = "org_teste") {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId, phoneNumberId, from, profileName };
  }

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", []);
  });

  test("ambiente resolve 'homologacao' de verdade neste processo", () => {
    const { resolveRuntimeEnvironment } = require("../environment_guard");
    expect(resolveRuntimeEnvironment()).toBe("homologacao");
  });

  // 2. ERP já possui nome confiável
  test("2. ERP já possui nome confiável — identificado já na criação, nunca sugere perguntar", async () => {
    const telCliente = "55169" + String(Date.now()).slice(-8);
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", [{ id: "cli_1", nome: "Fernanda Lima", tel: telCliente }]);
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(telCliente);
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true }, context);
    const data = result.data as { nameIdentification: { firstName: string; origem: string }; suggestAskName: boolean };
    expect(data.nameIdentification.firstName).toBe("Fernanda");
    expect(data.nameIdentification.origem).toBe("ERP_CONFIRMADO");
    expect(data.suggestAskName).toBe(false);
  });

  // 3. Cliente não possui nome identificado / 4. Valéria pergunta de maneira natural (sugestão)
  test("3/4. Sem nenhuma fonte — NAO_IDENTIFICADO e suggestAskName:true na primeira chamada, nunca de novo depois", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sem_nome"));
    const r1 = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true }, context);
    const d1 = r1.data as { nameIdentification: { origem: string }; suggestAskName: boolean };
    expect(d1.nameIdentification.origem).toBe("NAO_IDENTIFICADO");
    expect(d1.suggestAskName).toBe(true);

    // 5. Cliente ignora a pergunta — segunda chamada sem nome nenhum: nunca sugere de novo.
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const d2 = r2.data as { suggestAskName: boolean };
    expect(d2.suggestAskName).toBe(false);
  });

  // 1. Cliente se apresenta espontaneamente
  test("1. Cliente se apresenta espontaneamente — identificado como CLIENTE_CONVERSA, espontâneo", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_espontaneo"));
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas", clientStatedFirstName: "Isabella" }, context);
    const data = result.data as { nameIdentification: { firstName: string; origem: string; informadoEspontaneamente: boolean } };
    expect(data.nameIdentification.firstName).toBe("Isabella");
    expect(data.nameIdentification.origem).toBe("CLIENTE_CONVERSA");
    expect(data.nameIdentification.informadoEspontaneamente).toBe(true);
  });

  // 6. Cliente informa o nome no meio da conversa (depois de perguntado)
  test("6. Cliente informa o nome no meio da conversa — aceito, mas não mais 'espontâneo' (já tinha sido perguntado)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_meio"));
    await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context); // 1ª chamada sem nome -> sugere perguntar
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", clientStatedFirstName: "Marcos" }, context);
    const data = r2.data as { nameIdentification: { firstName: string; informadoEspontaneamente: boolean } };
    expect(data.nameIdentification.firstName).toBe("Marcos");
    expect(data.nameIdentification.informadoEspontaneamente).toBe(false);
  });

  // 7. Nome cadastrado é genérico ou duvidoso
  test("7. Nome cadastrado no ERP é genérico — nunca usado, continua NAO_IDENTIFICADO", async () => {
    const telCliente = "55169" + String(Date.now() + 1).slice(-8);
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", [{ id: "cli_generico", nome: "Cliente", tel: telCliente }]);
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(telCliente);
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const data = result.data as { nameIdentification: { origem: string } };
    expect(data.nameIdentification.origem).toBe("NAO_IDENTIFICADO");
  });

  // 8. Cliente informa nome diferente do cadastro
  test("8. Cliente informa nome diferente do cadastrado no ERP — nome da conversa prevalece", async () => {
    const telCliente = "55169" + String(Date.now() + 2).slice(-8);
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", [{ id: "cli_2", nome: "Ricardo Alves", tel: telCliente }]);
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(telCliente);
    await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context); // já resolve ERP_CONFIRMADO na criação
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", clientStatedFirstName: "Rick" }, context);
    const data = r2.data as { nameIdentification: { firstName: string; origem: string } };
    expect(data.nameIdentification.firstName).toBe("Rick");
    expect(data.nameIdentification.origem).toBe("CLIENTE_CONVERSA");
  });

  // 9. Atendimento continua sem nome
  test("9. Vários turnos sem nenhuma fonte válida — atendimento continua normalmente, nextAction nunca bloqueado por falta de nome", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sem_nome_varios"));
    let result = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, customDimensions: { larguraCm: 40, alturaCm: 30 } }, context);
    expect(result.ok).toBe(true);
    result = await executeTool("atualizar_qualificacao", { categoria: "caixas", quantity: 2 }, context);
    expect(result.ok).toBe(true);
    const data = result.data as { nameIdentification: { origem: string }; nextAction: string };
    expect(data.nameIdentification.origem).toBe("NAO_IDENTIFICADO");
    expect(data.nextAction).not.toBe("ESCALATE_UNSUPPORTED"); // nunca escalado/bloqueado por causa do nome
  });

  // 10. Valéria não repete o nome excessivamente — backend nunca sugere de novo (já coberto acima, reforço aqui com 3 chamadas)
  test("10. Mesmo depois de 3 chamadas sem nome, suggestAskName nunca volta a true depois da primeira sugestão", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_nao_insiste"));
    const r1 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const r3 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    expect((r1.data as { suggestAskName: boolean }).suggestAskName).toBe(true);
    expect((r2.data as { suggestAskName: boolean }).suggestAskName).toBe(false);
    expect((r3.data as { suggestAskName: boolean }).suggestAskName).toBe(false);
  });

  // 11. Cliente cumprimenta e informa o produto na mesma mensagem
  test("11. Cliente cumprimenta e já informa o nome e o produto na mesma mensagem — identificado normalmente, qualificação segue", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_cumprimento_produto"));
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, clientStatedFirstName: "João" }, context);
    expect(result.ok).toBe(true);
    const data = result.data as { nameIdentification: { firstName: string } };
    expect(data.nameIdentification.firstName).toBe("João");
  });

  // 12. Cliente solicita orçamento imediato — nunca bloqueado por identificação
  test("12. Cliente pede orçamento imediatamente — qualificação nunca é bloqueada esperando identificação de nome", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_orcamento_imediato"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, quantity: 2 },
      context
    );
    expect(result.ok).toBe(true);
    const data = result.data as { nextAction: string };
    expect(data.nextAction).toBeTruthy(); // segue o fluxo normal de qualificação, nunca trava esperando nome
  });

  // Nome de exibição do WhatsApp — confiança nunca alta
  test("Nome de exibição do WhatsApp (profileName) é usado quando não há nada melhor, confiança MEDIA", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_whatsapp_display"), "Zeca da Loja");
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const data = result.data as { nameIdentification: { firstName: string; origem: string; nivelConfianca: string } };
    expect(data.nameIdentification.origem).toBe("WHATSAPP_DISPLAY");
    expect(data.nameIdentification.nivelConfianca).toBe("MEDIA");
  });

  test("Tentativa de forjar identificadores — clientStatedFirstName nunca substitui a resolução de atendimentoId/organizationId (continua vindo só do TrustedExecutionContext)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_seguranca_nome"));
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas", clientStatedFirstName: "Qualquer Nome" }, context);
    expect(result.ok).toBe(true);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.exists).toBe(true); // o nome nunca influencia qual atendimento é resolvido
  });
});
