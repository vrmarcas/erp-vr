/**
 * meta_brain_tools_troca_de_produto_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 7E (2026-10-26).
 *
 * ACHADO REAL (Etapa 7D, cenário 11): `categoriaComercial` ficava
 * travada no primeiro valor (`mergeTechnicalBriefing`/`categoriaComercialDe`
 * em `meta_brain_tools.ts`), mas `receitaProductId`/`dimensions`/demais
 * campos técnicos da MESMA chamada continuavam sendo aplicados mesmo
 * quando pertenciam a uma categoria diferente da já confirmada —
 * produzindo um briefing tecnicamente inconsistente.
 *
 * Corrigido (ver `executeAtualizarQualificacao`, bloco "Etapa 7E"):
 * substituição EXPLÍCITA de produto (`customerExplicitlyRequestsProductChange`,
 * sinal reportado pelo mock a partir de frases como "na verdade,
 * prefiro"/"muda para") troca a categoria de verdade e invalida os
 * campos específicos da categoria ANTERIOR — preservando só `quantity`.
 * Sem o sinal explícito, categoria divergente nunca é aplicada
 * (`productCategoryConflict` no output) — nem a categoria nem nenhum
 * dado técnico da mensagem são tocados.
 *
 * Testes aqui sempre verificam o DOCUMENTO PERSISTIDO real
 * (`valeria_technical_briefings`/`valeria_briefings`), nunca só `ok:true`.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_troca_de_produto_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7E — troca de produto nunca mistura categorias/dados tecnicamente incompatíveis", () => {
  jest.setTimeout(60000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let conversationIdFor: (phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
    conversationIdFor = require("../meta_brain_execution_context").conversationIdFor;
    VALERIA_META_ORGANIZATION_ID = require("../meta_brain_execution_context").VALERIA_META_ORGANIZATION_ID;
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
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 7E", funcao: "master", ativo: 1 });
  }
  function idsFor(sessionId: string) {
    const from = `cia_sim_${sessionId}`;
    return {
      atendimentoId: atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", from),
      conversationId: conversationIdFor("cia_simulacao_local_3_7k", from),
    };
  }
  /** Lê o documento CANÔNICO (não a projeção flat) — todos os campos reais do TechnicalBriefing. */
  async function lerBriefingCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_technical_briefings").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function iniciarSessao(sessionPrefix: string) {
    const uid = uniq(`uid_7e_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_7e_${sessionPrefix}`);
    return { uid, sessionId, ...idsFor(sessionId) };
  }
  async function enviar(uid: string, sessionId: string, texto: string) {
    return ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid, "master"));
  }

  test("1. Placa → caixa, substituição explícita: categoria muda, dimensões refletem a NOVA categoria (nunca a antiga)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c1");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Na verdade, prefiro uma caixa de papelão, 30 cm de largura por 20 cm de altura.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect((b?.dimensions as any)?.larguraMm).toBe(300);
    expect((b?.dimensions as any)?.alturaMm).toBe(200);
  });

  test("2. Caixa → placa, substituição explícita: categoria muda, dimensões refletem a NOVA categoria", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c2");
    await enviar(uid, sessionId, "Quero uma caixa de papelão com 30 cm de largura por 20 cm de altura.");
    await enviar(uid, sessionId, "Na verdade, prefiro uma placa de acrílico, 80 cm de largura por 50 cm de altura.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect((b?.dimensions as any)?.larguraMm).toBe(800);
    expect((b?.dimensions as any)?.alturaMm).toBe(500);
  });

  test("3. Menção só como comparação: categoria NUNCA muda, dado técnico anterior nunca é tocado", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c3");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Uma caixa custaria mais barato que a placa?");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa"); // nunca muda sem o sinal explícito.
    expect((b?.dimensions as any)?.larguraMm).toBe(800); // dado original preservado.
  });

  test("4. Cliente quer dois produtos: nenhum orçamento multi-item inventado — categoria original preservada, limitação sinalizada", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c4");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    const r2 = await enviar(uid, sessionId, "E também uma caixa de papelão com 30 cm de largura por 20 cm de altura.");
    expect(r2.respostaValeria.text).toMatch(/um pedido por vez|dois produtos/i);
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa"); // nunca mistura os dois produtos no mesmo briefing.
    expect((b?.dimensions as any)?.larguraMm).toBe(800); // dado da placa nunca sobrescrito pela caixa.
  });

  test("5. Mudança ambígua: pede esclarecimento, nunca decide sozinho", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c5");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    const r2 = await enviar(uid, sessionId, "Acho que uma caixa também seria uma opção.");
    expect(r2.respostaValeria.text).toMatch(/confirmar|trocar/i);
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
  });

  test("6. Correção de categoria ANTES de qualquer medida informada: troca limpa, nada a invalidar", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c6");
    await enviar(uid, sessionId, "Quero uma placa de acrílico.");
    await enviar(uid, sessionId, "Na verdade, prefiro uma caixa de papelão.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect((b?.dimensions as any)?.larguraMm).toBeNull();
  });

  test("7. Correção DEPOIS de medidas já confirmadas: medidas antigas são INVALIDADAS, nunca arrastadas", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c7");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Na verdade, prefiro uma caixa de papelão.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    // As medidas de placa (800/500) NUNCA aparecem na caixa sem evidência nova.
    expect((b?.dimensions as any)?.larguraMm).toBeNull();
    expect((b?.dimensions as any)?.alturaMm).toBeNull();
  });

  // Etapa 7F, achado real: a política "quantity sempre preservada" desta
  // etapa (7E) herdava silenciosamente a quantidade antiga quando a
  // mensagem de troca não reafirmava nenhum número — corrigida na Etapa
  // 7F (ver bateria dedicada
  // meta_brain_tools_troca_de_produto_quantidade_firestore_emulator.test.ts).
  test("8. Correção DEPOIS de espessura e quantidade informadas: espessura E quantidade invalidadas (nenhuma reafirmada na mensagem de troca)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c8");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, espessura 5mm, 3 unidades.");
    // Achado real (Etapa 7E): "uma caixa"/"um troféu" falso-positiva como
    // quantidade=1 em RE_QUANTIDADE ("uma" = numeral por extenso + "caixa"
    // está na lista de unidades) — limitação PRÉ-EXISTENTE do mock, nunca
    // desta correção; usa-se aqui "Troca para caixa" (sem artigo logo
    // antes do substantivo) para isolar o comportamento sob teste.
    await enviar(uid, sessionId, "Troca para caixa, por favor.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.thicknessMm).toBeNull(); // espessura da placa nunca reaproveitada para caixa.
    expect(b?.quantity).toBeNull(); // Etapa 7F: nunca mais herdado silenciosamente — "Troca para caixa" não reafirma nenhum número.
  });

  // Etapa 7F, achado real: esta asserção originalmente esperava
  // `quantity:3` ("preservada" pela política antiga da 7E). Auditoria
  // mais fina (Etapa 7F) mostrou que isso HERDAVA silenciosamente a
  // quantidade do produto ANTERIOR quando a mensagem de troca não
  // reafirmava nenhum número — corrigido para `null` (pendente, nunca
  // herdado). Ver bateria dedicada:
  // meta_brain_tools_troca_de_produto_quantidade_firestore_emulator.test.ts.
  test("9. Correção DEPOIS de briefing parcialmente preenchido (combinação): troca para troféu invalida tudo específico de placa, INCLUINDO quantidade (nunca reafirmada nesta mensagem)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c9");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, espessura 5mm, 3 unidades.");
    await enviar(uid, sessionId, "Muda para troféu, por favor."); // ver nota do teste 8 sobre o artigo "um/uma".
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("trofeu");
    expect((b?.dimensions as any)?.larguraMm).toBeNull();
    expect(b?.thicknessMm).toBeNull();
    expect(b?.quantity).toBeNull(); // Etapa 7F: nunca mais herdado silenciosamente.
  });

  test("10. Mudança de produto com dados contraditórios na mesma mensagem: dado da MESMA mensagem tem prioridade sobre o reset", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c10");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Na verdade, prefiro uma caixa de papelão, 30 cm de largura por 20 cm de altura.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    // O reset nunca apaga o dado que a PRÓPRIA mensagem de troca trouxe.
    expect((b?.dimensions as any)?.larguraMm).toBe(300);
    expect((b?.dimensions as any)?.alturaMm).toBe(200);
  });

  test("11. Prova negativa — nenhum campo específico da categoria anterior sobrevive à troca (temTampa/modeloReferencia/temArte/material/productId)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c11");
    await enviar(uid, sessionId, "Quero uma caixa de papelão com 80 cm de largura por 50 cm de altura, com tampa, espessura 5mm.");
    const antes = await lerBriefingCanonico(conversationId);
    expect(antes?.temTampa).toBe(true); // confirma que o dado de fato existia antes da troca.
    await enviar(uid, sessionId, "Na verdade, prefiro uma placa de acrílico.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect(b?.temTampa).toBeNull();
    expect(b?.tampaModelo).toBeNull();
    expect(b?.materialId).toBeNull();
    expect(b?.thicknessMm).toBeNull();
    expect(b?.productId).toBeNull();
  });

  test("12. nextAction/camposFaltando recalculados do zero para a NOVA categoria (troféu tem ordem de campos bem diferente de placa)", async () => {
    const { uid, sessionId } = await iniciarSessao("c12");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    const r2 = await enviar(uid, sessionId, "Na verdade, prefiro um troféu.");
    // Troféu nunca pede largura/altura primeiro — pede modeloReferencia (ver qualification_engine.ts/technical_briefing.ts).
    expect(r2.briefing.camposFaltando[0]).toBe("modeloReferencia");
    expect(r2.briefing.camposFaltando).not.toContain("larguraMm");
  });

  test("13. Correção que NÃO envolve produto: dado confirmado preservado, categoria nunca muda (nunca regride 7D)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c13");
    await enviar(uid, sessionId, "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Na verdade são 90 cm de largura por 50 cm de altura.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect((b?.dimensions as any)?.larguraMm).toBe(900); // correção de medida aplicada normalmente.
  });

  test("14. Handoff humano continua funcionando (nunca regride 7B/7C)", async () => {
    const { uid, sessionId } = await iniciarSessao("c14");
    const r = await enviar(uid, sessionId, "Quero falar com um atendente humano.");
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.modoAtendimento).toBe("humano");
  });

  test("15. Atendimento já sob controle humano permanece bloqueado (nunca regride E19/E20)", async () => {
    const { uid, sessionId } = await iniciarSessao("c15");
    await enviar(uid, sessionId, "Quero falar com um atendente humano.");
    const r2 = await enviar(uid, sessionId, "Alô? Alguém aí?");
    expect(r2.outcome).toBe("skipped_human_in_control");
    expect(r2.respostaValeria).toBeNull();
  });

  test("16. Nenhuma chamada externa real (Meta/OpenAI/Chatvolt) no código alterado desta etapa", () => {
    const fs = require("fs");
    const path = require("path");
    // meta_webhook_local_integration.ts nunca menciona Chatvolt de forma
    // alguma (nem documentação) — mesmo padrão já usado na Etapa 7B.
    const srcWebhook = fs.readFileSync(path.resolve(__dirname, "../meta_webhook_local_integration.ts"), "utf8") as string;
    expect(srcWebhook).not.toMatch(/graph\.facebook\.com/);
    expect(srcWebhook).not.toMatch(/chatvolt/i);
    // meta_brain_tools.ts TEM comentários de documentação mencionando
    // "Chatvolt" (explicando que este registro de ferramentas NÃO
    // depende dele) — nunca uma chamada real. Verifica ausência de
    // padrões de CHAMADA (fetch/HTTP/SDK), não da palavra em si.
    const srcTools = fs.readFileSync(path.resolve(__dirname, "../meta_brain_tools.ts"), "utf8") as string;
    expect(srcTools).not.toMatch(/graph\.facebook\.com/);
    expect(srcTools).not.toMatch(/fetch\(\s*["'`].*chatvolt/i);
    expect(srcTools).not.toMatch(/chatvolt.*\.(com|io)\//i);
  });
});
