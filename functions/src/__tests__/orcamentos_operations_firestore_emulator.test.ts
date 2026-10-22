/**
 * orcamentos_operations_firestore_emulator.test.ts — Fase 3.6R (2026-10-22).
 *
 * Testa as 5 novas operações protegidas de `orcamentos_operations.ts`
 * (criar/editar/aprovar genérico/alterar status/excluir) contra o
 * Firestore Emulator real — cobre os cenários 1-5, 7, 12-16, 18 do pedido
 * (os cenários específicos de Valéria/revisão/Vitre já estão cobertos nos
 * outros 2 arquivos desta mesma pasta).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[orcamentos_operations_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("orcamentos_operations.ts — operações protegidas VR Marcas (Fase 3.6R)", () => {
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

  const ITENS_BASE = [{ larg: 10, alt: 10, qty: 1, matKey: "m", descricao: "Peça" }];

  describe("orcCriarOrcamento", () => {
    test("1. Criação por Comercial autorizado — número via contador atômico real", async () => {
      const { orcCriarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const r = await orcCriarOrcamento.run(
        { cliente: "[TESTE] Cliente Criar", itens: ITENS_BASE, valorFinal: 500, requestId: uniq("req") },
        caller(uid, "comercial")
      );
      expect(r.ok).toBe(true);
      expect(r.num).toMatch(/^\d{6}$/);
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === r.orcamentoId)!;
      expect(orc.status).toBe("aguardando");
      expect(orc.cliente).toBe("[TESTE] Cliente Criar");
      expect(orc.criadoPorUid).toBe(uid);
      expect(orc.versoes).toEqual([]);
    });

    test("1b. [FASE 3.6T] precoOrigem explícito — nunca implica validação de preço pelo servidor", async () => {
      const { orcCriarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const r = await orcCriarOrcamento.run(
        { cliente: "[TESTE] PrecoOrigem", itens: ITENS_BASE, valorFinal: 999999, requestId: uniq("req") },
        caller(uid, "comercial")
      );
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === r.orcamentoId)!;
      // O servidor NUNCA rejeita nem corrige um valor absurdo — só torna
      // explícito, no próprio dado, que este valor nunca foi validado.
      expect(orc.valorFinal).toBe(999999);
      expect(orc.precoOrigem).toBe("informado_pelo_comercial_nao_validado_pelo_servidor");
    });

    test("1c. [FASE 3.6T] itens estruturalmente inválidos (sem nenhum indício de item real) são recusados", async () => {
      const { orcCriarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      await expect(
        orcCriarOrcamento.run({ cliente: "[TESTE] Itens Inválidos", itens: ["não é um item", 123], valorFinal: 100, requestId: uniq("req") }, caller(uid, "comercial"))
      ).rejects.toThrow(/forma de item válido/);
      await expect(
        orcCriarOrcamento.run({ cliente: "[TESTE] Itens Vazios", itens: [{}], valorFinal: 100, requestId: uniq("req") }, caller(uid, "comercial"))
      ).rejects.toThrow(/forma de item válido/);
    });

    test("2. Criação SEM permissão (produção) é rejeitada", async () => {
      const { orcCriarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_prod");
      await seedUsuario(uid, "producao");
      await expect(
        orcCriarOrcamento.run({ cliente: "[TESTE] X", itens: ITENS_BASE, valorFinal: 100, requestId: uniq("req") }, caller(uid, "producao"))
      ).rejects.toThrow(/não pode/);
    });

    test("17. Idempotência de retry — mesma requestId nunca cria dois orçamentos", async () => {
      const { orcCriarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const reqId = uniq("req_fixo");
      const payload = { cliente: "[TESTE] Idem", itens: ITENS_BASE, valorFinal: 200, requestId: reqId };
      const r1 = await orcCriarOrcamento.run(payload, caller(uid, "comercial"));
      const r2 = await orcCriarOrcamento.run(payload, caller(uid, "comercial"));
      expect(r1.orcamentoId).toBeTruthy();
      expect(r2.jaProcessadoPorRetry).toBe(true);
      const lista = await readOrcamentos();
      expect(lista.filter((o) => o.cliente === "[TESTE] Idem").length).toBe(1);
    });
  });

  describe("orcEditarOrcamento", () => {
    test("3. Edição por funcionário autorizado — altera só os campos pedidos, preserva o resto", async () => {
      const { orcEditarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000001", cliente: "[TESTE] Original", tel: "5511900000000", valorFinal: 100, total: 100, status: "aguardando", versoes: [], conversationId: "preservar_isto" });

      const r = await orcEditarOrcamento.run({ orcamentoId: orcId, campos: { cliente: "[TESTE] Editado", valorFinal: 150, total: 150 } }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === orcId)!;
      expect(orc.cliente).toBe("[TESTE] Editado");
      expect(orc.valorFinal).toBe(150);
      expect(orc.conversationId).toBe("preservar_isto"); // campo não tocado, preservado
      expect((orc.versoes as unknown[]).length).toBe(1); // histórico de revisão preservado/incrementado
    });

    test("4. Alteração de campo PROIBIDO (status) é rejeitada — nunca sobrescreve o array livremente", async () => {
      const { orcEditarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000002", cliente: "[TESTE] X", status: "aguardando", versoes: [] });

      await expect(
        orcEditarOrcamento.run({ orcamentoId: orcId, campos: { status: "aprovado" } }, caller(uid, "comercial"))
      ).rejects.toThrow(/não editáveis/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aguardando"); // nunca mudou
    });

    test("5. Dois funcionários editando o MESMO orçamento simultaneamente — nenhuma edição se perde silenciosamente, ambas aplicadas em sequência segura", async () => {
      const { orcEditarOrcamento } = require("../orcamentos_operations");
      const uid1 = uniq("uid_com1");
      const uid2 = uniq("uid_com2");
      await seedUsuario(uid1, "comercial");
      await seedUsuario(uid2, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000003", cliente: "[TESTE] X", obs: "", status: "aguardando", versoes: [] });

      await Promise.all([
        orcEditarOrcamento.run({ orcamentoId: orcId, campos: { obs: "Edição A" } }, caller(uid1, "comercial")),
        orcEditarOrcamento.run({ orcamentoId: orcId, campos: { vendedor: "Vendedor B" } }, caller(uid2, "comercial")),
      ]);
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === orcId)!;
      // A transação serializa as duas — a ÚLTIMA a committar venceria no
      // campo em comum (nenhum aqui), mas cada uma mudou um campo
      // DIFERENTE — nunca perde nenhuma das duas (mesma garantia que
      // _orcamentosSalvarComMerge já dava no client, agora nativa).
      expect([orc.obs, orc.vendedor]).toEqual(["Edição A", "Vendedor B"]);
      expect((orc.versoes as unknown[]).length).toBe(2); // histórico das DUAS edições preservado
    });

    test("7. Conflito com versão antiga (baseVersionHash) é detectado e recusado", async () => {
      const { orcEditarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000004", cliente: "[TESTE] X", status: "aguardando", versoes: [] });

      // Outro processo edita primeiro.
      await orcEditarOrcamento.run({ orcamentoId: orcId, campos: { obs: "mudou antes" } }, caller(uid, "comercial"));

      // Chamador original, com um hash calculado ANTES dessa mudança, tenta salvar.
      await expect(
        orcEditarOrcamento.run({ orcamentoId: orcId, campos: { obs: "tentativa desatualizada" }, baseVersionHash: "hash_desatualizado_de_propósito" }, caller(uid, "comercial"))
      ).rejects.toThrow(/CONFLITO_VERSAO/);
    });

    test("12. Edição de orçamento já APROVADO continua permitida (correção pós-aprovação é um fluxo real do ERP)", async () => {
      const { orcEditarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000005", cliente: "[TESTE] X", status: "aprovado", versoes: [] });

      const r = await orcEditarOrcamento.run({ orcamentoId: orcId, campos: { obs: "ajuste pós-aprovação" } }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
    });

    test("16. Falha de validação (campo proibido) nunca deixa escrita parcial", async () => {
      const { orcEditarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000006", cliente: "[TESTE] Intacto", status: "aguardando", versoes: [] });

      await expect(
        orcEditarOrcamento.run({ orcamentoId: orcId, campos: { cliente: "[TESTE] Nunca Deveria Aplicar", crId: "cr_forjado" } }, caller(uid, "comercial"))
      ).rejects.toThrow(/não editáveis/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.cliente).toBe("[TESTE] Intacto"); // nada mudou, nem o campo válido do mesmo payload
    });
  });

  describe("orcAprovarOrcamento (genérico, reaproveita aprovarOrcamentoCore)", () => {
    test("11. Aprovação de orçamento HUMANO (sem origem/revisaoPendente) — funciona normalmente", async () => {
      const { orcAprovarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000007", cliente: "[TESTE] Humano", status: "aguardando", total: 300 });

      const r = await orcAprovarOrcamento.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      expect(r.jaAprovado).toBe(false);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aprovado");
    });

    test("9/10. Pré-orçamento Valéria pendente de revisão — aprovação genérica TAMBÉM é bloqueada (nunca um caminho alternativo contorna a revisão)", async () => {
      const { orcAprovarOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000008", cliente: "[TESTE] Valeria", status: "aguardando", total: 300, origem: "valeria", revisaoPendente: true });

      await expect(orcAprovarOrcamento.run({ orcamentoId: orcId, requestId: uniq("req") }, caller(uid, "comercial")))
        .rejects.toThrow(/pendente de revisão/);
    });
  });

  describe("orcAlterarStatusOrcamento", () => {
    test("Recusar — aguardando→recusado", async () => {
      const { orcAlterarStatusOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000009", cliente: "[TESTE] X", status: "aguardando" });

      const r = await orcAlterarStatusOrcamento.run({ orcamentoId: orcId, novoStatus: "recusado" }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("recusado");
    });

    test("Reverter aprovado→aguardando SEM CR — permitido direto", async () => {
      const { orcAlterarStatusOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000010", cliente: "[TESTE] X", status: "aprovado" });

      const r = await orcAlterarStatusOrcamento.run({ orcamentoId: orcId, novoStatus: "aguardando" }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aguardando");
    });

    test("18. Reverter aprovado→aguardando COM CR pendente — cancela a CR real (reaproveita finCrCancelarAutoAprovacao) antes de reabrir", async () => {
      const { orcAlterarStatusOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      const crId = uniq("cr");
      await seedOrcamento({ id: orcId, num: "000011", cliente: "[TESTE] Com CR", status: "aprovado", crId });
      await admin.firestore().collection("erp_vr").doc("fin_cr").set({
        data: JSON.stringify([{ id: crId, cliente: "[TESTE] Com CR", orcamentoId: orcId, descricao: "teste", valor: 100, vencimento: "", status: "pendente", marca: "vr", metodo: "PIX", osRef: "", dataCriacao: "", dataRecebimento: null }]),
        ts: Date.now(),
      });

      const r = await orcAlterarStatusOrcamento.run({ orcamentoId: orcId, novoStatus: "aguardando" }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      const lista = await readOrcamentos();
      const orc = lista.find((o) => o.id === orcId)!;
      expect(orc.status).toBe("aguardando");
      expect(orc.crId).toBeUndefined(); // vínculo removido

      const crSnap = await admin.firestore().collection("erp_vr").doc("fin_cr").get();
      const crLista = JSON.parse(crSnap.data()!.data as string);
      expect(crLista.find((c: { id: string }) => c.id === crId)).toBeUndefined(); // CR cancelada de verdade, não só desvinculada
    });

    test("18b. Reverter COM CR já RECEBIDO (dinheiro real) é bloqueado — nunca apaga pagamento real", async () => {
      const { orcAlterarStatusOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      const crId = uniq("cr");
      await seedOrcamento({ id: orcId, num: "000012", cliente: "[TESTE] Recebido", status: "aprovado", crId });
      await admin.firestore().collection("erp_vr").doc("fin_cr").set({
        data: JSON.stringify([{ id: crId, cliente: "[TESTE] Recebido", orcamentoId: orcId, descricao: "teste", valor: 100, vencimento: "", status: "recebido", marca: "vr", metodo: "PIX", osRef: "", dataCriacao: "", dataRecebimento: "22/10/2026" }]),
        ts: Date.now(),
      });

      await expect(orcAlterarStatusOrcamento.run({ orcamentoId: orcId, novoStatus: "aguardando" }, caller(uid, "comercial")))
        .rejects.toThrow(/dinheiro real recebido/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)!.status).toBe("aprovado"); // nunca revertido
    });
  });

  describe("orcExcluirOrcamento", () => {
    test("13. Exclusão SEM vínculos — permitida", async () => {
      const { orcExcluirOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000013", cliente: "[TESTE] Sem vinculo", status: "aguardando" });

      const r = await orcExcluirOrcamento.run({ orcamentoId: orcId }, caller(uid, "comercial"));
      expect(r.ok).toBe(true);
      expect(r.jaAusente).toBe(false);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)).toBeUndefined();
    });

    test("13b. Exclusão COM vínculo financeiro (crId) é RECUSADA — achado real: orcEnvExcluir (client) não tinha essa proteção", async () => {
      const { orcExcluirOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000014", cliente: "[TESTE] Com vinculo", status: "aprovado", crId: "cr_real" });

      await expect(orcExcluirOrcamento.run({ orcamentoId: orcId }, caller(uid, "comercial"))).rejects.toThrow(/vínculo/);
      const lista = await readOrcamentos();
      expect(lista.find((o) => o.id === orcId)).toBeTruthy(); // nunca removido
    });

    test("13c. Exclusão COM OS vinculada (osRef) é RECUSADA", async () => {
      const { orcExcluirOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000015", cliente: "[TESTE] Com OS", status: "aprovado", osRef: "ORC-000015" });

      await expect(orcExcluirOrcamento.run({ orcamentoId: orcId }, caller(uid, "comercial"))).rejects.toThrow(/vínculo/);
    });

    test("Idempotência — excluir o mesmo id duas vezes nunca falha", async () => {
      const { orcExcluirOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc");
      await seedOrcamento({ id: orcId, num: "000016", cliente: "[TESTE] X", status: "aguardando" });

      const r1 = await orcExcluirOrcamento.run({ orcamentoId: orcId }, caller(uid, "comercial"));
      const r2 = await orcExcluirOrcamento.run({ orcamentoId: orcId }, caller(uid, "comercial"));
      expect(r1.jaAusente).toBe(false);
      expect(r2.jaAusente).toBe(true);
    });

    test("14/15. Orçamento LEGADO (campos antigos, sem versoes/origem) é editado/excluído sem quebrar", async () => {
      const { orcEditarOrcamento, orcExcluirOrcamento } = require("../orcamentos_operations");
      const uid = uniq("uid_com");
      await seedUsuario(uid, "comercial");
      const orcId = uniq("orc_legado");
      // Shape antigo real: sem versoes[], sem origem, campos no formato humano puro.
      await seedOrcamento({ id: orcId, num: "000017", cliente: "Cliente Legado 2020", tel: "5511999999999", valorFinal: 1000, status: "aguardando" });

      const rEdit = await orcEditarOrcamento.run({ orcamentoId: orcId, campos: { obs: "revisado" } }, caller(uid, "comercial"));
      expect(rEdit.ok).toBe(true);
      const lista1 = await readOrcamentos();
      expect((lista1.find((o) => o.id === orcId)!.versoes as unknown[]).length).toBe(1); // versoes[] nasce mesmo que o orçamento nunca tivesse antes

      const rDel = await orcExcluirOrcamento.run({ orcamentoId: orcId }, caller(uid, "comercial"));
      expect(rDel.ok).toBe(true);
    });
  });
});
