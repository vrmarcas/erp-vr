/**
 * orc_valeria_actions_firestore_emulator.test.ts — Fase 3.6O (2026-10-22).
 *
 * PRIMEIRA suíte de testes automatizados deste codebase (`functions/`) —
 * confirmado por auditoria (Fase 3.6N) que nenhum `__tests__` existia
 * antes. Infraestrutura mínima (jest.config.js/tsconfig.test.json, mesmo
 * preset de `functions-valeria/`) adicionada só para cobrir os 2
 * escritores corrigidos na Fase 3.6N (concorrência) + a política de
 * revisão nova da Fase 3.6O.
 *
 * Seção 5 do pedido: "valide concorrência, idempotência, preservação
 * dos demais orçamentos e tratamento de conflitos" para
 * `orcConfirmarPagamentoValeria` e `atdLimparConversaTeste`.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[orc_valeria_actions_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Ações sobre pré-orçamentos da Valéria — concorrência, idempotência, política de revisão (Fase 3.6O)", () => {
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

  async function seedComercial(uid: string) {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ funcao: "comercial", ativo: true });
  }

  async function seedMaster(uid: string) {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ funcao: "master", ativo: true });
  }

  function callerComercial(uid: string) {
    return { auth: { uid, token: { role: "comercial" } } } as never;
  }

  function callerMaster(uid: string) {
    return { auth: { uid, token: { role: "master" } } } as never;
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

  function orcValeriaBase(id: string, overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id, n: 1, nomeCliente: "[TESTE] Cliente", telCliente: "5511900000000",
      descricao: "", total: 100, totalCost: 100, pricingVersion: "v",
      quoteEngine: "erp_official", simulationId: `sim_${id}`, communicableToCustomer: true,
      status: "aguardando", revisaoPendente: false, marca: "vr", origem: "valeria",
      conversationId: `conv_${id}`, agentId: "valeria", organizationId: "org_teste",
      atendimentoId: `conv_${id}`, isTest: true,
      paymentStatus: "PENDING", paymentConfirmedAt: null, paymentConfirmedBy: null,
      productionStatus: "aguardando_pagamento",
      ...overrides,
    };
  }

  describe("orcConfirmarPagamentoValeria", () => {
    test("1. Bloqueia confirmação enquanto revisaoPendente:true — política de revisão aplicada no backend", async () => {
      const { orcConfirmarPagamentoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_pendente");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: true }));

      await expect(orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid))).rejects.toThrow(
        /pendente de revisão humana/
      );
      const orcamentos = await readOrcamentos();
      const orc = orcamentos.find((o) => o.id === orcId)!;
      expect(orc.paymentStatus).toBe("PENDING"); // nunca confirmado
    });

    test("2. Confirma normalmente quando revisaoPendente:false", async () => {
      const { orcConfirmarPagamentoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_revisado");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: false }));

      const result = await orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      expect(result.ok).toBe(true);
      const orcamentos = await readOrcamentos();
      const orc = orcamentos.find((o) => o.id === orcId)!;
      expect(orc.paymentStatus).toBe("CONFIRMED");
    });

    test("3. Idempotência — confirmar duas vezes nunca falha nem duplica efeito", async () => {
      const { orcConfirmarPagamentoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_idem");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: false }));

      const r1 = await orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      const r2 = await orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      expect(r1.jaConfirmado).toBe(false);
      expect(r2.jaConfirmado).toBe(true);
    });

    test("4. Concorrência real — duas confirmações simultâneas no MESMO orçamento nunca corrompem o array nem perdem outros orçamentos", async () => {
      const { orcConfirmarPagamentoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_concorrente");
      const outroId = uniq("orc_outro_preservado");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: false }));
      await seedOrcamento(orcValeriaBase(outroId, { revisaoPendente: false }));

      const [r1, r2] = await Promise.all([
        orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid)),
        orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid)),
      ]);
      // Uma das duas confirma de fato, a outra reconhece já confirmado — nunca as duas "confirmam" do zero nem nenhuma falha.
      expect([r1.jaConfirmado, r2.jaConfirmado].sort()).toEqual([false, true]);

      const orcamentos = await readOrcamentos();
      expect(orcamentos.find((o) => o.id === orcId)!.paymentStatus).toBe("CONFIRMED");
      expect(orcamentos.find((o) => o.id === outroId)).toBeTruthy(); // preservado, nunca apagado pela corrida
    });

    test("5. Conflito real — confirmação corre contra uma escrita concorrente de outro orçamento (escritor transacional externo) sem perder nenhum dos dois", async () => {
      const { orcConfirmarPagamentoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_conflito_a");
      const concorrenteId = uniq("orc_conflito_b");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: false }));

      async function escritorConcorrente() {
        await admin.firestore().runTransaction(async (tx) => {
          const ref = admin.firestore().collection("erp_vr").doc("orcamentos");
          const snap = await tx.get(ref);
          const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
          const lista: Array<Record<string, unknown>> = raw ? JSON.parse(raw) : [];
          await new Promise((r) => setTimeout(r, 80));
          lista.unshift(orcValeriaBase(concorrenteId));
          tx.set(ref, { data: JSON.stringify(lista), ts: Date.now() });
        });
      }

      await Promise.all([orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid)), escritorConcorrente()]);

      const orcamentos = await readOrcamentos();
      expect(orcamentos.find((o) => o.id === orcId)!.paymentStatus).toBe("CONFIRMED");
      expect(orcamentos.find((o) => o.id === concorrenteId)).toBeTruthy(); // nenhum dos dois escritores apagou o outro
    });
  });

  describe("orcMarcarRevisadoValeria", () => {
    test("6. Marca revisaoPendente:false, audita, e libera orcConfirmarPagamentoValeria", async () => {
      const { orcMarcarRevisadoValeria, orcConfirmarPagamentoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_a_revisar");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: true }));

      const r1 = await orcMarcarRevisadoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      expect(r1.ok).toBe(true);
      expect(r1.jaRevisado).toBe(false);

      const orcamentos = await readOrcamentos();
      const orc = orcamentos.find((o) => o.id === orcId)!;
      expect(orc.revisaoPendente).toBe(false);
      expect(orc.revisadoPorUid).toBe(uid);

      const confirmResult = await orcConfirmarPagamentoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      expect(confirmResult.ok).toBe(true); // agora liberado
    });

    test("7. Idempotência — marcar como revisado duas vezes nunca falha", async () => {
      const { orcMarcarRevisadoValeria } = require("../atendimentos");
      const uid = uniq("uid_comercial");
      await seedComercial(uid);
      const orcId = uniq("orc_revisar_2x");
      await seedOrcamento(orcValeriaBase(orcId, { revisaoPendente: true }));

      const r1 = await orcMarcarRevisadoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      const r2 = await orcMarcarRevisadoValeria.run({ orcamentoId: orcId }, callerComercial(uid));
      expect(r1.jaRevisado).toBe(false);
      expect(r2.jaRevisado).toBe(true);
    });
  });

  describe("atdLimparConversaTeste — orçamentos de teste", () => {
    async function seedAtendimentoTeste(atendimentoId: string) {
      await admin.firestore().collection("atendimentos").doc(atendimentoId).set({ isTeste: true });
    }

    test("8. Remove SÓ os orçamentos de teste vinculados a este atendimento — preserva os demais, mesmo sob concorrência", async () => {
      const { atdLimparConversaTeste } = require("../atendimentos");
      const uid = uniq("uid_master");
      await seedMaster(uid);
      const atendimentoId = uniq("atd_teste");
      await seedAtendimentoTeste(atendimentoId);

      const orcTesteId = uniq("orc_teste_remover");
      const orcRealId = uniq("orc_real_preservado");
      await seedOrcamento({ ...orcValeriaBase(orcTesteId), conversationId: atendimentoId, isTest: true });
      await seedOrcamento({ ...orcValeriaBase(orcRealId), isTest: false }); // outro atendimento, nunca de teste

      await atdLimparConversaTeste.run({ atendimentoId }, callerMaster(uid));

      const orcamentos = await readOrcamentos();
      expect(orcamentos.find((o) => o.id === orcTesteId)).toBeUndefined(); // removido
      expect(orcamentos.find((o) => o.id === orcRealId)).toBeTruthy(); // preservado
    });

    test("9. Concorrência — limpeza corre contra uma escrita concorrente de outro orçamento sem perder nenhum dos dois", async () => {
      const { atdLimparConversaTeste } = require("../atendimentos");
      const uid = uniq("uid_master");
      await seedMaster(uid);
      const atendimentoId = uniq("atd_teste_concorrente");
      await seedAtendimentoTeste(atendimentoId);

      const orcTesteId = uniq("orc_teste_remover_c");
      await seedOrcamento({ ...orcValeriaBase(orcTesteId), conversationId: atendimentoId, isTest: true });

      const concorrenteId = uniq("orc_concorrente_durante_limpeza");
      async function escritorConcorrente() {
        await admin.firestore().runTransaction(async (tx) => {
          const ref = admin.firestore().collection("erp_vr").doc("orcamentos");
          const snap = await tx.get(ref);
          const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
          const lista: Array<Record<string, unknown>> = raw ? JSON.parse(raw) : [];
          await new Promise((r) => setTimeout(r, 80));
          lista.unshift(orcValeriaBase(concorrenteId));
          tx.set(ref, { data: JSON.stringify(lista), ts: Date.now() });
        });
      }

      await Promise.all([atdLimparConversaTeste.run({ atendimentoId }, callerMaster(uid)), escritorConcorrente()]);

      const orcamentos = await readOrcamentos();
      expect(orcamentos.find((o) => o.id === orcTesteId)).toBeUndefined(); // removido
      expect(orcamentos.find((o) => o.id === concorrenteId)).toBeTruthy(); // nunca apagado pela limpeza concorrente
    });

    test("10. Idempotência — limpar a mesma conversa duas vezes nunca falha", async () => {
      const { atdLimparConversaTeste } = require("../atendimentos");
      const uid = uniq("uid_master");
      await seedMaster(uid);
      const atendimentoId = uniq("atd_teste_2x");
      await seedAtendimentoTeste(atendimentoId);

      const r1 = await atdLimparConversaTeste.run({ atendimentoId }, callerMaster(uid));
      expect(r1.jaLimpo).toBeFalsy();
      const r2 = await atdLimparConversaTeste.run({ atendimentoId }, callerMaster(uid));
      expect(r2.ok).toBe(true);
      expect(r2.jaLimpo).toBe(true);
    });
  });
});
