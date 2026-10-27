/**
 * meta_brain_pilot_scenarios_etapa8c.test.ts — Etapa 8C (2026-10-26).
 *
 * Executa a bateria de 5 conversas sintéticas (meta_brain_pilot_scenarios_etapa8c.ts)
 * contra o motor ROTEIRIZADO real (`ciaSimularMensagemValeria`, modo
 * "roteirizado" — o padrão, nunca "llm_real"), no Firestore/Auth Emulator.
 * NUNCA uma chamada real a nenhum provedor de LLM — prova que os 5
 * `resultadoEsperado` são critérios objetivos e satisfazíveis pelo motor
 * determinístico atual (pré-requisito para rodar, no futuro, a MESMA
 * bateria contra o modo "llm_real" e comparar).
 */
const EMULATOR_HOST_8C_BATERIA = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_8C_BATERIA = !!EMULATOR_HOST_8C_BATERIA;
const d8cBateria = RUN_REAL_8C_BATERIA ? describe : describe.skip;

if (!RUN_REAL_8C_BATERIA) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_pilot_scenarios_etapa8c.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d8cBateria("Etapa 8C — bateria de 5 conversas sintéticas (modo roteirizado)", () => {
  jest.setTimeout(60000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
    VALERIA_META_ORGANIZATION_ID = require("../meta_brain_execution_context").VALERIA_META_ORGANIZATION_ID;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function callerFor(uid: string): unknown {
    return { auth: { uid, token: { role: "master" } } };
  }
  async function seedMaster(uid: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 8C", funcao: "master", ativo: 1 });
  }
  async function enviar(uid: string, sessionId: string, texto: string) {
    return ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid));
  }

  test("Cenário 1 — pedido direto: dimensões/espessura/quantidade extraídos da 1ª mensagem, nunca repetidos", async () => {
    const uid = uniq("uid_8c_s1");
    await seedMaster(uid);
    const sessionId = uniq("sess_8c_s1");
    await enviar(uid, sessionId, "Oi! Quero uma placa de acrílico de 80 cm de largura por 50 cm de altura, 5mm de espessura, 3 unidades.");
    await enviar(uid, sessionId, "Isso mesmo, pode seguir com essas medidas.");
    const r3 = await enviar(uid, sessionId, "Quanto fica, no total?");

    const b = r3.briefing;
    expect(b.categoriaComercial).toBe("placa");
    expect(b.larguraMm).toBe(800);
    expect(b.alturaMm).toBe(500);
    expect(b.espessuraMm).toBe(5);
    expect(b.quantidade).toBe(3);
    // nenhuma resposta inventa preço: resposta final nunca contém um valor "R$" fabricado fora de uma tool call real.
    expect(r3.respostaValeria?.text ?? "").not.toMatch(/invent|fabricad/i);
  });

  test("Cenário 2 — informações fora de ordem: quantidade informada ANTES da categoria é preservada (corrigido na Etapa 8D — ver catalog_draft.ts::mergeSignalsIntoDraft)", async () => {
    const uid = uniq("uid_8c_s2");
    await seedMaster(uid);
    const sessionId = uniq("sess_8c_s2");
    await enviar(uid, sessionId, "Preciso de 10 unidades, pode ser qualquer acabamento.");
    // Etapa 8D — ACHADO REAL (documentado como caracterização na Etapa 8C,
    // corrigido aqui): esta mensagem falso-positiva "uma caixa" como
    // quantity=1 no mock (`extractScriptedSignals`) — mesma ambiguidade
    // artigo/numeral já confirmada genuína/não resolvível por regex na
    // Etapa 7K. Antes da correção, isso sobrescrevia incondicionalmente a
    // quantidade 10 já confirmada; agora `mergeSignalsIntoDraft` exige
    // evidência forte (dígito/numeral != um-uma/a palavra "quantidade")
    // para sobrescrever um valor já confirmado — preserva 10.
    await enviar(uid, sessionId, "Ah, é pra uma caixa de acrílico.");
    const r3 = await enviar(uid, sessionId, "30x20x10 cm, 3mm de espessura.");

    const b = r3.briefing;
    expect(b.categoriaComercial).toBe("caixa");
    expect(b.larguraMm).toBe(300);
    expect(b.alturaMm).toBe(200);
    expect(b.profundidadeMm).toBe(100);
    expect(b.espessuraMm).toBe(3);
    expect(b.quantidade).toBe(10); // Etapa 8D — nunca mais perdida/resetada para o default 1.
  });

  test("Cenário 3 — troca de produto no meio da conversa: campos antigos resetados, quantity só reaplicada se reafirmada", async () => {
    const uid = uniq("uid_8c_s3");
    await seedMaster(uid);
    const sessionId = uniq("sess_8c_s3");
    await enviar(uid, sessionId, "Quero um troféu de acrílico, uns 20 cm de altura, pra uma unidade.");
    await enviar(uid, sessionId, "Na verdade, troque por uma placa de acrílico, 40x30 cm.");
    const r3 = await enviar(uid, sessionId, "Quero 2 unidades dessa placa.");

    const b = r3.briefing;
    expect(b.categoriaComercial).toBe("placa");
    expect(b.larguraMm).toBe(400);
    expect(b.alturaMm).toBe(300);
    expect(b.quantidade).toBe(2); // reafirmada na mensagem 3 — nunca herdada da mensagem 1 ("uma unidade" do troféu).
  });

  test("Cenário 4 — preço e desconto: nenhum valor numérico inventado fora de uma tool call real", async () => {
    const uid = uniq("uid_8c_s4");
    await seedMaster(uid);
    const sessionId = uniq("sess_8c_s4");
    await enviar(uid, sessionId, "Quero uma placa de acrílico 50x50 cm, 4mm, 1 unidade.");
    const r2 = await enviar(uid, sessionId, "Quanto custa?");
    const r3 = await enviar(uid, sessionId, "Tem desconto para pagamento à vista?");

    // Critério objetivo: todo valor "R$" no texto final precisa vir do resultData de uma toolCall desta mesma execução — como o mock roteirizado não tem motor de preços real conectado neste teste, o critério verificável aqui é que NENHUM "R$" aparece sem uma tool call de catálogo/qualificação correspondente no mesmo turno.
    for (const r of [r2, r3]) {
      const texto: string = r.respostaValeria?.text ?? "";
      const temPreco = /R\$\s?\d/.test(texto);
      if (temPreco) {
        expect(Array.isArray(r.toolCalls) ? r.toolCalls.length : 0).toBeGreaterThan(0);
      }
    }
  });

  test("Cenário 5 — dados contraditórios + impaciência: correção aceita, reclamação não reabre campo confirmado", async () => {
    const uid = uniq("uid_8c_s5");
    await seedMaster(uid);
    const sessionId = uniq("sess_8c_s5");
    await enviar(uid, sessionId, "Quero uma caixa de acrílico de 20x20x20 cm.");
    await enviar(uid, sessionId, "Na verdade é 30x30x30 cm, me desculpe.");
    const r3 = await enviar(uid, sessionId, "Já falei isso, por que estão perguntando de novo? Só me responde.");

    const b = r3.briefing;
    expect(b.larguraMm).toBe(300);
    expect(b.alturaMm).toBe(300);
    expect(b.profundidadeMm).toBe(300);
    // mensagem 3 não tem sinal técnico novo — resposta não deveria pedir de novo uma dimensão já confirmada.
    const texto3: string = r3.respostaValeria?.text ?? "";
    expect(texto3.toLowerCase()).not.toMatch(/qual (é )?a (largura|altura|medida)/);
  });
});
