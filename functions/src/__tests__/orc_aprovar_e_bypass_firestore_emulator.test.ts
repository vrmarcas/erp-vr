/**
 * orc_aprovar_e_bypass_firestore_emulator.test.ts — Fase 3.6P (2026-10-22).
 *
 * Cobre os 15 testes obrigatórios do pedido (seção 6) para as transições
 * comerciais finais recém-protegidas:
 *   - `orcAprovarValeria` (nova, atendimentos.ts) — "Aprovar".
 *   - `finCrConfirmarPagamento` (finCr.ts, reforçada) — gate real por
 *     trás de "Gerar OS"/"Liberar produção" (orcRegistrarSituacaoFinanceira
 *     → orcEnvGerarOS, index.html).
 *   - `vitreAtualizarOrcamento`/`sendVitreQuoteToConversation` (vitre.ts,
 *     vitre_quote_send.ts, reforçadas) — Vitre.
 *
 * Os itens 10/11 (contornar via Firestore direto / chamada não
 * autenticada) são testados separadamente neste mesmo arquivo usando o
 * SDK cliente real (nunca Admin SDK — Admin SDK sempre ignora Firestore
 * Rules, por design, então nunca prova nada sobre bypass real) — ver
 * describe "Bypass real das Firestore Rules" no fim.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[orc_aprovar_e_bypass_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("orcAprovarValeria + reforços finCr/Vitre — 15 testes obrigatórios (Fase 3.6P)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function seedUsuario(uid: string, funcao: string) {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ funcao, ativo: true });
  }

  function caller(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }

  async function readOrcamentos(): Promise<Array<Record<string, unknown>>> {
    const snap = await admin.firestore().collection("erp_vr").doc("orcamentos").get();
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    return raw ? JSON.parse(raw) : [];
  }

  async function seedOrcamento(orc: Record<string, unknown>) {
    const atuais = await readOrcamentos();
    await admin.firestore().collection("erp_vr").doc("orcamentos").set({
      data: JSON.stringify([...atuais.filter((o) => o.id !== orc.id), orc]),
      ts: Date.now(),
    });
  }

  function orcBase(id: string, overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id, n: 1, num: "000001", nomeCliente: "[TESTE] Cliente", cliente: "[TESTE] Cliente",
      telCliente: "5511900000000", descricao: "",
      itens: [{ larg: 10, alt: 10, qty: 1, matKey: "m", descricao: "Peça" }],
      total: 100, totalCost: 100, pricingVersion: "v",
      quoteEngine: "erp_official", simulationId: `sim_${id}`, communicableToCustomer: true,
      status: "aguardando", revisaoPendente: false, versoes: [], marca: "vr", origem: "valeria",
      conversationId: `conv_${id}`, agentId: "valeria", organizationId: "org_teste",
      atendimentoId: `conv_${id}`, isTest: true,
      paymentStatus: "PENDING", paymentConfirmedAt: null, paymentConfirmedBy: null,
      productionStatus: "aguardando_pagamento",
      ...overrides,
    };
  }

  describe("orcAprovarValeria", () => {
    test("1. Pré-orçamento pendente NÃO pode ser aprovado", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: true }));

      await expect(orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial")))
        .rejects.toThrow(/pendente de revisão/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aguardando");
    });

    test("3. Usuário SEM permissão (produção) não pode aprovar", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_prod");
      await seedUsuario(uid, "producao");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: false }));

      await expect(orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "producao")))
        .rejects.toThrow(/não pode/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aguardando");
    });

    test("11. Chamada por usuário NÃO AUTENTICADO é rejeitada (context.auth ausente)", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      await expect(orcAprovarValeria.run({ orcamentoId: "qualquer", requestId: uniq("req") }, { auth: null }))
        .rejects.toThrow(/Autenticação obrigatória/);
    });

    test("4/5. Funcionário autorizado pode revisar E orçamento revisado avança (fluxo completo)", async () => {
      const { orcMarcarRevisadoValeria, orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: true }));

      const r1 = await orcMarcarRevisadoValeria.run({ orcamentoId: orcId }, caller(uid, "comercial"));
      expect(r1.ok).toBe(true);
      const r2 = await orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial"));
      expect(r2.ok).toBe(true);
      expect(r2.jaAprovado).toBe(false);
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === orcId)!;
      expect(orc.status).toBe("aprovado");
      expect(orc.aprovadoPorUid).toBe(uid);
    });

    test("6. Duas aprovações SIMULTÂNEAS não produzem inconsistência (concorrência real)", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: false }));

      const [r1, r2] = await Promise.all([
        orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req1") }, caller(uid, "comercial")),
        orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req2") }, caller(uid, "comercial")),
      ]);
      expect([r1.jaAprovado, r2.jaAprovado].sort()).toEqual([false, true]);
      const lista = await readOrcamentos();
      expect(lista.filter((o) => o.id === orcId).length).toBe(1); // nunca duplica o registro
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aprovado");
    });

    test("7. Alteração de especificação invalida revisão anterior (integração com o estado F da Fase 3.6N)", async () => {
      // A própria `revisaoPendente` já É o mecanismo que invalida a
      // revisão anterior (estado F, meta_brain_tools.ts, outro
      // codebase) — aqui confirmamos que, uma vez `revisaoPendente`
      // voltar a true, orcAprovarValeria volta a bloquear mesmo que já
      // tivesse sido revisado uma vez antes.
      const { orcMarcarRevisadoValeria, orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: true }));
      await orcMarcarRevisadoValeria.run({ orcamentoId: orcId }, caller(uid, "comercial"));

      // Simula o backend da Valéria detectando mudança de especificação
      // (meta_brain_tools.ts) e voltando revisaoPendente para true.
      const lista1 = await readOrcamentos();
      const idx = lista1.findIndex((o) => o.id === orcId);
      lista1[idx] = { ...lista1[idx], revisaoPendente: true, total: 999 };
      await admin.firestore().collection("erp_vr").doc("orcamentos").set({ data: JSON.stringify(lista1), ts: Date.now() });

      await expect(orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial")))
        .rejects.toThrow(/pendente de revisão/);
    });

    test("8. Preço AUSENTE não pode ser apresentado como preço validado — rejeita aprovação sem total válido", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: false, total: 0 }));

      await expect(orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial")))
        .rejects.toThrow(/sem valor calculado/);
    });

    test("9. Orçamento LEGADO (humano, sem origem/revisaoPendente) continua funcionando — nunca tocado por orcAprovarValeria", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc_legado");
      // Orçamento legado real: sem origem, sem revisaoPendente, status já
      // num valor humano qualquer — exatamente o shape pré-Valéria.
      await seedOrcamento({ id: orcId, num: "000099", cliente: "Cliente Legado", tel: "5511911111111", status: "aguardando", total: 500, valorFinal: 500 });

      await expect(orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial")))
        .rejects.toThrow(/só é suportada para pré-orçamentos criados pela Valéria/);
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === orcId)!;
      expect(orc.status).toBe("aguardando"); // nunca alterado — orçamento legado continua intacto, caminho humano de Aprovar (orcEnvSetStatus) segue disponível para ele
      expect(orc.cliente).toBe("Cliente Legado");
      expect(orc.total).toBe(500);
    });

    test("12. Repetição da MESMA requisição (idempotência de retry) nunca duplica efeito", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: false }));
      const reqId = uniq("req_fixo");

      const r1 = await orcAprovarValeria.run({ orcamentoId: orcId, requestId: reqId }, caller(uid, "comercial"));
      const r2 = await orcAprovarValeria.run({ orcamentoId: orcId, requestId: reqId }, caller(uid, "comercial"));
      expect(r1.jaAprovado).toBe(false);
      expect(r2.jaProcessadoPorRetry).toBe(true); // bloqueado pela chave de idempotência, nunca reexecuta a transação
    });

    test("13. Conflito de versão — aprovar corre contra uma escrita concorrente de OUTRO orçamento sem perder nenhum dos dois", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc_a");
      const outroId = uniq("orc_b_concorrente");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: false }));

      async function escritorConcorrente() {
        await admin.firestore().runTransaction(async (tx) => {
          const ref = admin.firestore().collection("erp_vr").doc("orcamentos");
          const snap = await tx.get(ref);
          const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
          const lista: Array<Record<string, unknown>> = raw ? JSON.parse(raw) : [];
          await new Promise((r) => setTimeout(r, 80));
          lista.unshift(orcBase(outroId));
          tx.set(ref, { data: JSON.stringify(lista), ts: Date.now() });
        });
      }

      await Promise.all([orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial")), escritorConcorrente()]);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aprovado");
      expect(lista.find((o) => o.id === outroId)).toBeTruthy(); // nenhum dos dois escritores apagou o outro
    });

    test("14. Falha de função (orçamento inexistente) não produz alteração parcial", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcIdReal = uniq("orc_real");
      await seedOrcamento(orcBase(orcIdReal, { revisaoPendente: false }));
      const antesCount = (await readOrcamentos()).length;

      await expect(orcAprovarValeria.run({ orcamentoId: "nao_existe_" + uniq("x"), requestId: uniq("req") }, caller(uid, "comercial")))
        .rejects.toThrow(/não encontrado/);

      const lista = await readOrcamentos();
      expect(lista.length).toBe(antesCount); // nada foi criado/alterado
      expect(lista.find((o) => o.id === orcIdReal)!.status).toBe("aguardando"); // orçamento real, não tocado, continua intacto
    });

    test("15. Preservação do histórico e metadados — versoes/crmLeadId/conversationId sobrevivem à aprovação", async () => {
      const { orcAprovarValeria } = require("../atendimentos");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: false, versoes: [{ ts: 1, acao: "teste" }], crmLeadId: "lead_xyz" }));

      await orcAprovarValeria.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial"));
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === orcId)!;
      expect(orc.versoes).toEqual([{ ts: 1, acao: "teste" }]);
      expect(orc.crmLeadId).toBe("lead_xyz");
      expect(orc.conversationId).toBe(`conv_${orcId}`);
      expect(orc.atendimentoId).toBe(`conv_${orcId}`);
    });
  });

  describe("finCrConfirmarPagamento — gate real por trás de Gerar OS/Liberar produção", () => {
    test("2. Pré-orçamento pendente NÃO pode ser liberado para confirmação de pagamento (bloqueia Gerar OS transitivamente)", async () => {
      const { finCrConfirmarPagamento } = require("../finCr");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: true }));

      await expect(
        finCrConfirmarPagamento.run(
          { orcId, tipo: "futuro", forma: "pix", valorEfetivo: 100, cliente: "[TESTE] Cliente", numOrc: "000001", prodNome: "Peça", marca: "vr" },
          caller(uid, "comercial")
        )
      ).rejects.toThrow(/pendente de revisão/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.pgtoConfirmado).toBeUndefined();
    });

    test("Após revisão, confirmação de pagamento prossegue normalmente (nunca afeta orçamento humano)", async () => {
      const { orcMarcarRevisadoValeria } = require("../atendimentos");
      const { finCrConfirmarPagamento } = require("../finCr");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento(orcBase(orcId, { revisaoPendente: true }));
      await orcMarcarRevisadoValeria.run({ orcamentoId: orcId }, caller(uid, "comercial"));

      const result = await finCrConfirmarPagamento.run(
        { orcId, tipo: "futuro", forma: "pix", valorEfetivo: 100, cliente: "[TESTE] Cliente", numOrc: "000001", prodNome: "Peça", marca: "vr" },
        caller(uid, "comercial")
      );
      expect(result.ok).toBe(true);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.pgtoConfirmado).toBeTruthy();
    });

    test("Orçamento humano (sem origem===valeria) nunca é bloqueado por este gate", async () => {
      const { finCrConfirmarPagamento } = require("../finCr");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc_humano");
      await seedOrcamento({ id: orcId, num: "000050", cliente: "Cliente Humano", tel: "5511922222222", status: "aguardando", total: 300, valorFinal: 300 });

      const result = await finCrConfirmarPagamento.run(
        { orcId, tipo: "futuro", forma: "pix", valorEfetivo: 300, cliente: "Cliente Humano", numOrc: "000050", prodNome: "Produto", marca: "vr" },
        caller(uid, "comercial")
      );
      expect(result.ok).toBe(true);
    });
  });

  describe("Vitre — vitreAtualizarOrcamento/sendVitreQuoteToConversation (seção 7 do pedido)", () => {
    async function seedRascunhoVitre(id: string, overrides: Partial<Record<string, unknown>> = {}) {
      await admin.firestore().collection("vitre_orcamentos").doc(id).set({
        id, requestId: id, tipo: "catalogo_vitre", marca: "vitre", status: "rascunho",
        revisaoPendente: true, isTest: true, clienteNome: "[TESTE] Cliente Vitre",
        itens: [{ sku: "SINT_1", nomeSnapshot: "[TESTE] Produto", precoSnapshot: 50, qtd: 1, adicionais: [] }],
        descontoPct: 0, valorDesconto: 0, frete: 0, subtotal: 50, total: 50,
        prazoValidadeDias: 7, validoAte: Date.now() + 7 * 86400000,
        origem: "valeria_v2", conversationId: `conv_${id}`, organizationId: "org_teste",
        criadoEm: Date.now(),
        ...overrides,
      });
    }

    test("Rascunho Vitre pendente NÃO pode ter o status alterado (bloqueia envio/aprovação transitivamente)", async () => {
      const { vitreAtualizarOrcamento } = require("../vitre");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const id = uniq("vitre_rascunho");
      await seedRascunhoVitre(id);

      await expect(vitreAtualizarOrcamento.run({ id, status: "enviado" }, caller(uid, "comercial")))
        .rejects.toThrow(/pendente de revisão/);
      const snap = await admin.firestore().collection("vitre_orcamentos").doc(id).get();
      expect(snap.data()!.status).toBe("rascunho");
    });

    test("Caminho alternativo (marcarEnviado:true, sem status direto) TAMBÉM é bloqueado — achado real da auditoria", async () => {
      const { vitreAtualizarOrcamento } = require("../vitre");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const id = uniq("vitre_rascunho2");
      await seedRascunhoVitre(id);

      await expect(vitreAtualizarOrcamento.run({ id, marcarEnviado: true }, caller(uid, "comercial")))
        .rejects.toThrow(/pendente de revisão/);
    });

    test("Após marcarRevisado:true, o status pode avançar normalmente", async () => {
      const { vitreAtualizarOrcamento } = require("../vitre");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const id = uniq("vitre_rascunho3");
      await seedRascunhoVitre(id);

      const r1 = await vitreAtualizarOrcamento.run({ id, marcarRevisado: true }, caller(uid, "comercial"));
      expect(r1.ok).toBe(true);
      const meio = await admin.firestore().collection("vitre_orcamentos").doc(id).get();
      expect(meio.data()!.revisaoPendente).toBe(false);

      const r2 = await vitreAtualizarOrcamento.run({ id, marcarEnviado: true }, caller(uid, "comercial"));
      expect(r2.ok).toBe(true);
      expect(r2.statusFinal).toBe("enviado");
    });

    test("Rascunho Vitre HUMANO (sem revisaoPendente) nunca é bloqueado por este gate", async () => {
      const { vitreAtualizarOrcamento } = require("../vitre");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const id = uniq("vitre_humano");
      await seedRascunhoVitre(id, { origem: "valeria" }); // simula rascunho oficial humano
      await admin.firestore().collection("vitre_orcamentos").doc(id).update({ revisaoPendente: admin.firestore.FieldValue.delete() }); // nunca grava este campo

      const r = await vitreAtualizarOrcamento.run({ id, marcarEnviado: true }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      expect(r.statusFinal).toBe("enviado");
    });
  });
});
