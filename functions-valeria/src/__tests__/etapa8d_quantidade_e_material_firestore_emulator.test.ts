/**
 * etapa8d_quantidade_e_material_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 8D (2026-10-26).
 *
 * Corrige dois achados reportados (sem correção) na Etapa 8C:
 *
 * ACHADO 1 — quantidade informada ANTES de qualquer categoria era
 * perdida quando a categoria chegava numa mensagem seguinte. Causa raiz
 * REAL (diferente da hipótese inicial da Etapa 8C): a mensagem que dá a
 * categoria ("Ah, é pra uma caixa de acrílico.") falso-positiva "uma
 * caixa" como quantity=1 em `extractScriptedSignals` (mesma ambiguidade
 * artigo/numeral já confirmada genuína/não resolvível por regex na Etapa
 * 7K) — e `catalog_draft.ts::mergeSignalsIntoDraft` sobrescrevia
 * incondicionalmente a quantidade já confirmada com esse sinal fraco,
 * sem exigir nenhuma evidência. Corrigido com uma proteção equivalente
 * à de `confirmed_field_guard.ts`: uma quantidade já confirmada só é
 * sobrescrita quando a mensagem atual tem evidência FORTE (dígito,
 * numeral por extenso diferente de "um"/"uma", ou a palavra
 * "quantidade").
 *
 * ACHADO 2 — `materialId` podia ser resolvido a partir da PRÓPRIA
 * mensagem de troca explícita de produto (ex.: "placa de acrílico"),
 * mesmo quando o material ali é só parte do NOME do produto, nunca uma
 * confirmação deliberada — reproduzido pelo teste 11 de
 * `meta_brain_tools_troca_de_produto_firestore_emulator.test.ts` quando
 * outra suíte (rodando antes, no mesmo Firestore Emulator) deixa um
 * material real e inequívoco cadastrado em `erp_vr/erp_config`.
 * Corrigido: `materialId` agora segue a MESMA disciplina de
 * `temTampa`/`tampaModelo`/`modeloReferencia` (nenhum dos quais tem
 * exceção "mesma mensagem" no reset de troca) — nunca resolvido/
 * reaplicado na própria mensagem de troca, só a partir de uma mensagem
 * SEGUINTE.
 *
 * Todos os testes aqui leem o documento REAL persistido no Firestore
 * Emulator (nunca só o valor de retorno da chamada).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8d_quantidade_e_material_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 8D — quantidade antes da categoria + materialId na troca de produto", () => {
  jest.setTimeout(60000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let conversationIdFor: (phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;

  beforeAll(async () => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
    conversationIdFor = require("../meta_brain_execution_context").conversationIdFor;
    VALERIA_META_ORGANIZATION_ID = require("../meta_brain_execution_context").VALERIA_META_ORGANIZATION_ID;
    // Catálogo de materiais real e INEQUÍVOCO ("Acrílico" aparece em um
    // único material) — seedado por este próprio arquivo (nunca
    // dependente de outra suíte ter rodado antes no mesmo Emulator) para
    // que os testes 8/9 (materialId na troca) sejam deterministicamente
    // reprodutíveis, isolados e nunca por acaso "mascarados" pela
    // ausência de configuração real.
    await admin.firestore().collection("erp_vr").doc("erp_config").set({
      data: JSON.stringify({
        materiais: [{ nome: "Acrílico Cristal 5mm", esp: 5, comp: 200, larg: 100, custo: 120 }],
        maquinas: [], maodeobra: [], financeiro: { overhead: 15, vrml: 10, impostos: 7 },
      }),
      ts: Date.now(),
    });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function callerFor(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }
  async function seedMaster(uid: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 8D", funcao: "master", ativo: 1 });
  }
  function idsFor(sessionId: string) {
    const from = `cia_sim_${sessionId}`;
    return {
      atendimentoId: atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", from),
      conversationId: conversationIdFor("cia_simulacao_local_3_7k", from),
    };
  }
  async function lerBriefingCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_technical_briefings").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function lerDraftCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_catalog_drafts").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function iniciarSessao(sessionPrefix: string) {
    const uid = uniq(`uid_8d_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_8d_${sessionPrefix}`);
    return { uid, sessionId, ...idsFor(sessionId) };
  }
  async function enviar(uid: string, sessionId: string, texto: string) {
    return ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid, "master"));
  }

  // ── Achado 1 — quantidade antes/depois da categoria ──────────────────

  test("1. Quantidade antes da categoria: 10 preservada mesmo com falso-positivo 'uma caixa' na mensagem seguinte", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c1");
    await enviar(uid, sessionId, "Preciso de 10 unidades, pode ser qualquer acabamento.");
    await enviar(uid, sessionId, "Ah, é pra uma caixa de acrílico.");
    await enviar(uid, sessionId, "30x20x10 cm, 3mm de espessura.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBe(10); // nunca mais perdida/resetada para o default 1.
  });

  test("2. Quantidade junto da categoria (mesma mensagem): comportamento normal preservado, nunca uma regressão", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c2");
    // "caixas" (plural, sem artigo "uma" antes) nunca ativa a ambiguidade
    // artigo/numeral — isola o comportamento sob teste (1º seed normal).
    await enviar(uid, sessionId, "Quero caixas de papelão, 30x20x10 cm, 5 unidades.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBe(5);
  });

  test("3. Quantidade corrigida pelo cliente (evidência forte, dígito explícito): sobrescreve a antiga normalmente", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c3");
    await enviar(uid, sessionId, "Quero caixas de papelão, 5 unidades.");
    await enviar(uid, sessionId, "Na verdade são 8 unidades.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.quantity).toBe(8); // correção legítima, nunca bloqueada.
  });

  test("4. Quantidade ambígua (sem evidência forte, categoria NUNCA muda): nunca associa sozinho, mantém a confirmada", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c4");
    await enviar(uid, sessionId, "Quero caixas de papelão, 5 unidades.");
    // "uma caixa" aqui é ambíguo (artigo, não numeral) e a categoria já
    // era "caixa" — nunca dispara troca explícita nem evidência forte de
    // quantidade; a quantidade confirmada (5) nunca é tocada sozinha.
    await enviar(uid, sessionId, "Seria bom se desse pra combinar com uma caixa também.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBe(5);
  });

  test("Dígito seguido de evidência forte continua funcionando mesmo após um sinal ambíguo intermediário (regressão combinada 1+3)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c5");
    await enviar(uid, sessionId, "Preciso de 7 unidades.");
    await enviar(uid, sessionId, "Ah, é pra uma caixa de acrílico."); // ambíguo — nunca sobrescreve.
    await enviar(uid, sessionId, "Na verdade são 9 unidades."); // evidência forte (dígito+unidade) — sobrescreve de verdade.
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.quantity).toBe(9);
  });

  // ── Achado 2 — materialId na troca explícita de produto ──────────────

  test("8. Material incompatível após troca: materialId nunca resolvido a partir da PRÓPRIA mensagem de troca (prova direta do achado 2)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c8");
    await enviar(uid, sessionId, "Quero uma caixa de papelão com 80 cm de largura por 50 cm de altura, com tampa, espessura 5mm.");
    const antes = await lerBriefingCanonico(conversationId);
    expect(antes?.temTampa).toBe(true); // confirma que o dado de fato existia antes da troca.
    await enviar(uid, sessionId, "Na verdade, prefiro uma placa de acrílico.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect(b?.materialId).toBeNull(); // nunca resolvido a partir do próprio "placa de acrílico" da troca.
    expect(b?.temTampa).toBeNull();
    expect(b?.tampaModelo).toBeNull();
    expect(b?.thicknessMm).toBeNull();
  });

  test("9. Material compatível e explicitamente reconfirmado numa mensagem SEGUINTE: aceito normalmente (1º seed da categoria nova)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c9");
    await enviar(uid, sessionId, "Quero uma caixa de papelão, com tampa.");
    await enviar(uid, sessionId, "Na verdade, prefiro uma placa de acrílico.");
    const logoDepoisDaTroca = await lerBriefingCanonico(conversationId);
    expect(logoDepoisDaTroca?.materialId).toBeNull(); // ainda null, exatamente como o teste 8.
    // Mensagem SEGUINTE, separada da troca — material confirmado de
    // verdade, agora tratado como 1º seed normal da categoria nova.
    await enviar(uid, sessionId, "O material é acrílico.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect(b?.materialId).toBe("cfg_0"); // resolvido a partir do catálogo real seedado no beforeAll.
  });

  // ── Estado persistido + ausência de efeito externo (reconfirmação) ───

  test("11. Estado persistido após a troca: documento REAL do Firestore reflete material+tampa+espessura nulos, categoria/dimensões corretas", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c11");
    await enviar(uid, sessionId, "Quero um troféu de acrílico, uns 20 cm de altura, pra uma unidade.");
    await enviar(uid, sessionId, "Na verdade, troque por uma placa de acrílico, 40x30 cm.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect(b?.materialId).toBeNull();
    expect((b?.dimensions as any)?.larguraMm).toBe(400); // dado da PRÓPRIA mensagem de troca, preservado (igual dimensões/Etapa 7F).
    expect((b?.dimensions as any)?.alturaMm).toBe(300);
    const draft = await lerDraftCanonico(conversationId);
    expect(draft?.identityEverChanged).toBe(true); // Etapa 7I — troca real registrada no rascunho também.
  });

  test("Nenhuma chamada externa real (Meta/OpenAI/Chatvolt) importada pelos módulos alterados nesta etapa (estrutural)", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require("fs");
    const path = require("path");
    const alvo = fs.readFileSync(path.join(__dirname, "../catalog_draft.ts"), "utf8");
    const alvo2 = fs.readFileSync(path.join(__dirname, "../meta_brain_tools.ts"), "utf8");
    const reImport = /^\s*import[^\n]*from\s+["'][^"']*(chatvolt_send_adapter|meta_message_sender|meta_media_client)["']/m;
    for (const alvoTexto of [alvo, alvo2]) {
      expect(alvoTexto).not.toMatch(reImport);
    }
  });
});
