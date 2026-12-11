import * as admin from "firebase-admin";
import { gerarCodigoTransferencia, extrairCodigoTransferencia, emitirTransferencia, registrarCliqueTransferencia, associarTransferenciaRecebida, resumoTransferencia, TRANSFERENCIAS_COL } from "../web_channel/transferencia_canais";
import { buildWhatsappMessage } from "../web_channel/vitre_web_tools";
import { parseFeatures } from "../web_channel/commerce";

describe("P2 — transferência site → WhatsApp (puro)", () => {
  test("código opaco: formato fixo, sem dados da conversa, aleatório", () => {
    const a = gerarCodigoTransferencia(), b = gerarCodigoTransferencia();
    expect(a).toMatch(/^VT-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/); expect(a).not.toBe(b);
  });
  test("extração só com código válido; sem código não há associação", () => {
    expect(extrairCodigoTransferencia("Olá! ... Código do meu atendimento no site: VT-7KQ2MX (para a equipe…)")).toBe("VT-7KQ2MX");
    expect(extrairCodigoTransferencia("oi, vim do site")).toBeNull();
    expect(extrairCodigoTransferencia("VT-0O1IL5")).toBeNull(); // símbolos ambíguos não existem no alfabeto
  });
  test("mensagem pré-preenchida inclui o código só quando informado", () => {
    const base = { motivo: "pedido_do_cliente", produto: null, medidas: null, quantidade: null, personalizacao: null, observacao: null };
    expect(buildWhatsappMessage(base)).not.toMatch(/VT-/);
    expect(buildWhatsappMessage({ ...base, codigoTransferencia: "VT-7KQ2MX" })).toMatch(/Código do meu atendimento no site: VT-7KQ2MX/);
  });
  test("recurso DESLIGADO por padrão", () => { expect(parseFeatures({}).transferCode).toBe(false); expect(parseFeatures({ transferCode: true }).transferCode).toBe(true); });
  test("resumo para a equipe usa só o que o atendimento já guarda (nada inventado)", () => {
    const r = resumoTransferencia({ channel: "site", resumoComercial: { produtosRecomendados: [{ titulo: "Porta Vinho Lyon" }], orcamentoMaxCents: 30000 }, responsavelNome: null });
    expect(r).toMatchObject({ canalOrigem: "site", canalAtual: "site", produtosDeInteresse: ["Porta Vinho Lyon"], orcamentoCents: 30000, necessidade: null, objecoes: [], etapaDaCompra: "recebeu recomendações", responsavel: null });
  });
});

const temEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
(temEmulador ? describe : describe.skip)("P2 — transferência no Firestore Emulator", () => {
  jest.setTimeout(30000); // emulador sob carga (suíte inteira) passa de 5 s
  let db: admin.firestore.Firestore;
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); db = admin.firestore(); });
  test("emitir → clique (intenção) → mensagem recebida associa uma vez; expirado/desconhecido/sem código não associam", async () => {
    await db.collection("atendimentos").doc("site_origem_1").set({ channel: "site", resumoComercial: {} });
    const t0 = Date.now();
    const codigo = await emitirTransferencia("site_origem_1", t0);
    expect(await emitirTransferencia("site_origem_1", t0 + 1000)).toBe(codigo); // reaproveita enquanto válido
    expect(await registrarCliqueTransferencia(codigo, t0 + 2000)).toBe(true);
    let t = (await db.collection(TRANSFERENCIAS_COL).doc(codigo).get()).data()!;
    expect(t.status).toBe("clicado"); expect(t.recebidoEm).toBeNull(); // clique ≠ recebida
    expect(await associarTransferenciaRecebida("Oi! sem código", "wa_dest_1", t0 + 3000)).toEqual({ ok: false, motivo: "SEM_CODIGO" });
    expect(await associarTransferenciaRecebida("Código: VT-ZZZZZZ", "wa_dest_1", t0 + 3000)).toEqual({ ok: false, motivo: "DESCONHECIDO" });
    expect(await associarTransferenciaRecebida(`Olá! Código do meu atendimento no site: ${codigo}`, "wa_dest_1", t0 + 4000)).toEqual({ ok: true, atendimentoOrigemId: "site_origem_1" });
    expect(await associarTransferenciaRecebida(`de novo ${codigo}`, "wa_dest_2", t0 + 5000)).toEqual({ ok: false, motivo: "JA_USADO" });
    t = (await db.collection(TRANSFERENCIAS_COL).doc(codigo).get()).data()!;
    expect(t.status).toBe("recebido"); expect(t.atendimentoDestinoId).toBe("wa_dest_1");
    const orig = (await db.collection("atendimentos").doc("site_origem_1").get()).data()!;
    expect(orig.canalAtual).toBe("whatsapp"); expect(orig.vinculos[0]).toMatchObject({ atendimentoId: "wa_dest_1", canal: "whatsapp" });
    // expirado
    await db.collection("atendimentos").doc("site_origem_2").set({ channel: "site" });
    const c2 = await emitirTransferencia("site_origem_2", t0, 1000);
    expect(await associarTransferenciaRecebida(c2, "wa_dest_3", t0 + 5000)).toEqual({ ok: false, motivo: "EXPIRADO" });
  });
});
