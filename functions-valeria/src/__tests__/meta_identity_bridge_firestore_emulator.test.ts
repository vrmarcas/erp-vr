/**
 * meta_identity_bridge_firestore_emulator.test.ts — Fase 3.6B (2026-10-21).
 *
 * Os 15 cenários exigidos pela rodada, todos contra o Firestore Emulator
 * real (nunca mock de lógica de negócio) — mesmo padrão de
 * `meta_brain_tools_firestore_emulator.test.ts`. Pula automaticamente se
 * FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_identity_bridge_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("meta_identity_bridge — Firestore Emulator real (Fase 3.6B)", () => {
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

  function ctxFor(from: string, organizationId = "org_teste") {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId, phoneNumberId, from };
  }

  async function seedClientes(clientes: Array<{ id: string; nome: string; tel: string }>): Promise<void> {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", clientes);
  }

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", []); // isola cada teste — nunca herda clientes de um teste anterior
  });

  test("ambiente resolve 'homologacao' de verdade neste processo", () => {
    const { resolveRuntimeEnvironment } = require("../environment_guard");
    expect(resolveRuntimeEnvironment()).toBe("homologacao");
  });

  // 1. Cliente novo
  test("1. Cliente novo (telefone não cadastrado) — cria atendimento real com clienteId:null, nunca cria cliente", async () => {
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("5516988880001"));
    const result = await resolveOrCreateIdentity(context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).toBe(true);
    expect(result.record.clienteId).toBeNull();
    expect(result.record.matchStatus).toBe("no_match");

    const atdDoc = await admin.firestore().collection("atendimentos").doc(result.record.atendimentoId).get();
    expect(atdDoc.exists).toBe(true);
    expect(atdDoc.data()?.clienteId).toBeNull();

    const clientesDepois = await require("../kv_store").fsRead("clientes");
    expect(clientesDepois).toEqual([]); // nunca criou um cliente — política lead-first preservada
  });

  // 2. Cliente existente
  test("2. Cliente existente (telefone cadastrado) — associa clienteId real, nunca inventa um id", async () => {
    // FASE 3.6C — achado real: `uniq(prefix).slice(0, 11)` fatiava só o
    // PREFIXO fixo (o timestamp/random ficava fora dos 11 caracteres),
    // produzindo sempre o MESMO telefone em toda execução — como o
    // Firestore Emulator é um processo de longa duração reaproveitado por
    // várias invocações de teste nesta rodada, isso colidia com estado de
    // uma execução anterior (a ponte de identidade é idempotente por
    // telefone/organização, então a segunda execução via de regra
    // devolvia o registro JÁ existente da vez anterior, com o cliente
    // errado). Corrigido construindo um telefone único de verdade a cada
    // execução (DDD fixo "16" + 9 dígitos derivados do timestamp atual).
    const fromPhone = "55169" + String(Date.now()).slice(-8);
    await seedClientes([{ id: "cli_existente_1", nome: "Cliente Real", tel: fromPhone }]);
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = ctxFor(fromPhone);
    const result = await resolveOrCreateIdentity(context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.clienteId).toBe("cli_existente_1");
    expect(result.record.matchStatus).toBe("single_match");
  });

  // 3. Mesmo cliente com mensagens repetidas
  test("3. Mesmo cliente, mensagens repetidas — idempotente: mesma chamada 3x nunca cria um segundo atendimento", async () => {
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_repetida"));
    const r1 = await resolveOrCreateIdentity(context);
    const r2 = await resolveOrCreateIdentity(context);
    const r3 = await resolveOrCreateIdentity(context);
    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    if (!r1.ok || !r2.ok || !r3.ok) return;
    expect(r1.record.atendimentoId).toBe(r2.record.atendimentoId);
    expect(r2.record.atendimentoId).toBe(r3.record.atendimentoId);
    expect(r1.created).toBe(true);
    expect(r2.created).toBe(false);
    expect(r3.created).toBe(false);
  });

  // 4. Mensagens simultâneas
  test("4. Mensagens simultâneas (concorrência real) — duas resoluções em paralelo para a mesma conversa nova convergem para UM único atendimento", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_simultanea"));
    const [r1, r2] = await Promise.all([resolveOrCreateIdentity(context), resolveOrCreateIdentity(context)]);
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;
    expect(r1.record.atendimentoId).toBe(r2.record.atendimentoId);
    // exatamente um dos dois criou, nunca os dois (nem nenhum)
    expect([r1.created, r2.created].filter(Boolean).length).toBe(1);

    const expectedId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const snaps = await admin.firestore().collection("atendimentos").where("providerConversationId", "==", context.conversationId).get();
    expect(snaps.size).toBe(1);
    expect(snaps.docs[0].id).toBe(expectedId);
  }, 25000);

  // 5. Número com 12 e 13 dígitos
  test("5. Telefone com 12 dígitos (sem 9º) no cadastro casa com 13 dígitos (com 9º) vindos da Meta — mesmo cliente", async () => {
    const ddd = "16";
    const numeroBase = "9" + String(Date.now()).slice(-8); // único por execução — ver nota do cenário 2
    const telCadastro12 = `55${ddd}${numeroBase.slice(1)}`; // 12 dígitos, sem o 9
    const fromMeta13 = `55${ddd}${numeroBase}`; // 13 dígitos, com o 9 (o que a Meta manda)
    await seedClientes([{ id: "cli_12e13", nome: "Cliente Migrado", tel: telCadastro12 }]);
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const result = await resolveOrCreateIdentity(ctxFor(fromMeta13));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.clienteId).toBe("cli_12e13");
  });

  // 6. Telefones ambíguos
  test("6. Telefones ambíguos (dois clientes com a mesma chave canônica) — NUNCA associa automaticamente, marca ambiguous", async () => {
    const ddd = "16";
    const numero8 = String(Date.now()).slice(-8); // único por execução — ver nota do cenário 2
    await seedClientes([
      { id: "cli_ambiguo_a", nome: "Cliente A", tel: `55${ddd}9${numero8}` },
      { id: "cli_ambiguo_b", nome: "Cliente B (mesma chave canônica)", tel: `55${ddd}${numero8}` },
    ]);
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const result = await resolveOrCreateIdentity(ctxFor(`55${ddd}9${numero8}`));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.matchStatus).toBe("ambiguous");
    expect(result.record.clienteId).toBeNull();
    expect(result.record.candidateClienteIds?.sort()).toEqual(["cli_ambiguo_a", "cli_ambiguo_b"]);

    const atdDoc = await admin.firestore().collection("atendimentos").doc(result.record.atendimentoId).get();
    expect(atdDoc.data()?.clienteId).toBeNull(); // nunca associa o "primeiro" em caso de ambiguidade real
  });

  // 7. Atendimento existente (sem passar pela ponte antes — pré-existente no ERP)
  test("7. Atendimento real já existente sob outro fluxo — a ponte nunca sobrescreve um atendimento pré-existente", async () => {
    const context = ctxFor(uniq("conv_atd_existente"));
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({
      id: atendimentoId, channel: "whatsapp_meta", status: "aberto", modoAtendimento: "valeria",
      clienteId: "cliente_ja_vinculado_manualmente", nome: "Pré-existente", createdAt: Date.now(), updatedAt: Date.now(),
    });
    const result = await resolveOrCreateIdentity(context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.data()?.clienteId).toBe("cliente_ja_vinculado_manualmente"); // preservado, nunca sobrescrito
    expect(atdDoc.data()?.nome).toBe("Pré-existente");
  });

  // 8. Atendimento resolvido
  test("8. Atendimento 'resolvido' + nova mensagem do cliente → reabre (status volta a 'aberto', modoAtendimento volta a 'valeria')", async () => {
    const context = ctxFor(uniq("conv_resolvido"));
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    await resolveOrCreateIdentity(context); // cria o atendimento primeiro
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({ status: "resolvido", modoAtendimento: "humano", responsavelUid: "uid_antigo" }, { merge: true });

    const result = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reopened).toBe(true);

    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.data()?.status).toBe("aberto");
    expect(atdDoc.data()?.modoAtendimento).toBe("valeria");
    expect(atdDoc.data()?.responsavelUid).toBeNull();
  });

  // 9. Atendimento sob controle humano (com trava permanente) — nunca reabre a IA
  test("9. Atendimento resolvido com travaHumanaPermanente:true — reabre o atendimento (status), mas NUNCA devolve o controle para a IA", async () => {
    const context = ctxFor(uniq("conv_trava"));
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({ status: "resolvido", modoAtendimento: "humano", travaHumanaPermanente: true }, { merge: true });

    const result = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reopened).toBe(true); // status reabre...

    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.data()?.status).toBe("aberto");
    expect(atdDoc.data()?.modoAtendimento).toBe("humano"); // ...mas o controle humano permanece, por causa da trava
  });

  // 10. Handoff simulado
  test("10. Handoff simulado — resolveAtendimentoIdForHandoff devolve um atendimentoId real e garante que o atendimento existe", async () => {
    const { resolveAtendimentoIdForHandoff, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_handoff_sim"));
    const result = await resolveAtendimentoIdForHandoff(context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.atendimentoId).toBe(atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from));
    const atdDoc = await admin.firestore().collection("atendimentos").doc(result.atendimentoId).get();
    expect(atdDoc.exists).toBe(true);
  });

  // 11. Retomada após erro
  test("11. Retomada após erro — uma segunda chamada (simulando retry depois de uma falha downstream não relacionada) devolve a MESMA identidade, nunca cria um segundo atendimento", async () => {
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_retry"));
    const primeira = await resolveOrCreateIdentity(context);
    expect(primeira.ok).toBe(true);
    // Simula uma segunda tentativa depois de uma falha hipotética em outra
    // parte do pipeline (ex.: envio da mensagem) — a resolução de
    // identidade em si precisa ser idempotente e nunca duplicar.
    const retry = await resolveOrCreateIdentity(context);
    expect(retry.ok).toBe(true);
    if (!primeira.ok || !retry.ok) return;
    expect(retry.record.atendimentoId).toBe(primeira.record.atendimentoId);
    expect(retry.created).toBe(false);
  });

  // 12. Ausência de identificadores confiáveis
  test("12. Contexto sem identificadores confiáveis (campo vazio) → ok:false, nunca cria nada", async () => {
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const semFrom = { conversationId: "123__", organizationId: "org_teste", phoneNumberId: "123", from: "" };
    const result = await resolveOrCreateIdentity(semFrom);
    expect(result).toEqual({ ok: false, reason: "INVALID_CONTEXT" });
  });

  // 13. Tentativa de forjar identificadores pelo LLM
  test("13. Tentativa de forjar identificadores (campos extras simulando injeção do LLM) — SEMPRE ignorados, atendimentoId continua derivado só de phoneNumberId/organizationId/from reais", async () => {
    const { resolveOrCreateIdentity, atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_forjado"));
    const forjado = { ...context, atendimentoId: "ATENDIMENTO_FORJADO_PELO_LLM", clienteId: "CLIENTE_FORJADO_PELO_LLM", organizationId: context.organizationId };
    const result = await resolveOrCreateIdentity(forjado as typeof context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const esperado = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    expect(result.record.atendimentoId).toBe(esperado);
    expect(result.record.atendimentoId).not.toBe("ATENDIMENTO_FORJADO_PELO_LLM");
    expect(result.record.clienteId).not.toBe("CLIENTE_FORJADO_PELO_LLM");
  });

  // 14. Idempotência (reforço explícito, além do cenário 3)
  test("14. Idempotência — bridgeId e atendimentoId nunca mudam entre chamadas, nenhum documento duplicado é criado na coleção real", async () => {
    const { resolveOrCreateIdentity, bridgeDocId } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_idempotencia"));
    await resolveOrCreateIdentity(context);
    await resolveOrCreateIdentity(context);
    const bId = bridgeDocId(context.organizationId, context.phoneNumberId, context.from);
    const atdSnaps = await admin.firestore().collection("atendimentos").where("providerConversationId", "==", context.conversationId).get();
    expect(atdSnaps.size).toBe(1);
    const bridgeDoc = await admin.firestore().collection("meta_identity_bridges").doc(bId).get();
    expect(bridgeDoc.exists).toBe(true);
  });

  // 15. Isolamento entre conversas (incl. entre organizações, mesmo telefone)
  test("15. Isolamento entre conversas — conversas diferentes, e organizações diferentes com o MESMO telefone, nunca compartilham atendimento", async () => {
    const { resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const fromA = uniq("conv_isolamento_a");
    const fromB = uniq("conv_isolamento_b");
    const rA = await resolveOrCreateIdentity(ctxFor(fromA));
    const rB = await resolveOrCreateIdentity(ctxFor(fromB));
    expect(rA.ok && rB.ok).toBe(true);
    if (!rA.ok || !rB.ok) return;
    expect(rA.record.atendimentoId).not.toBe(rB.record.atendimentoId);

    const mesmoTelefone = uniq("conv_isolamento_mesmo_tel");
    const rOrg1 = await resolveOrCreateIdentity(ctxFor(mesmoTelefone, "org_um"));
    const rOrg2 = await resolveOrCreateIdentity(ctxFor(mesmoTelefone, "org_dois"));
    expect(rOrg1.ok && rOrg2.ok).toBe(true);
    if (!rOrg1.ok || !rOrg2.ok) return;
    expect(rOrg1.record.atendimentoId).not.toBe(rOrg2.record.atendimentoId); // isolamento por organização, mesmo telefone/número idênticos
  });
});
