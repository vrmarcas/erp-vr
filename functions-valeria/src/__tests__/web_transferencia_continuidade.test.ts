import * as admin from "firebase-admin";
import { gerarCodigoTransferencia, extrairCodigoTransferencia, emitirTransferencia, associarTransferenciaRecebida, resumoTransferencia, TENTATIVAS_COL, MAX_FALHAS_DIA } from "../web_channel/transferencia_canais";

describe("Continuidade omnichannel — marca e resumo (puro)", () => {
  test("prefixo identifica a marca; extração aceita as duas marcas", () => {
    expect(gerarCodigoTransferencia(undefined, "vr_marcas")).toMatch(/^VM-[A-Z2-9]{6}$/);
    expect(extrairCodigoTransferencia("código vm-7kq2mx")).toBe("VM-7KQ2MX");
    expect(extrairCodigoTransferencia("código XX-7KQ2MX")).toBeNull();
  });
  test("resumo traz a marca e nada inventado", () => {
    const r = resumoTransferencia({ channel: "site", marca: "vr_marcas" });
    expect(r).toMatchObject({ marca: "vr_marcas", produtosDeInteresse: [], necessidade: null, orcamentoCents: null, responsavel: null });
  });
});

const temEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
(temEmulador ? describe : describe.skip)("Continuidade omnichannel no Firestore Emulator", () => {
  jest.setTimeout(30000);
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); });
  const id = (p: string) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  test("deduplicação: reentrega da mesma mensagem é idempotente; outro contato não usa o mesmo código", async () => {
    const origem = id("site"); await admin.firestore().collection("atendimentos").doc(origem).set({ channel: "site" });
    const codigo = await emitirTransferencia(origem, Date.now());
    const dest = id("wa"), intruso = id("wa");
    expect(await associarTransferenciaRecebida(`oi ${codigo}`, dest)).toEqual({ ok: true, atendimentoOrigemId: origem });
    expect(await associarTransferenciaRecebida(`oi ${codigo}`, dest)).toEqual({ ok: true, atendimentoOrigemId: origem, duplicado: true });
    expect(await associarTransferenciaRecebida(`oi ${codigo}`, intruso)).toEqual({ ok: false, motivo: "JA_USADO" });
    const v = (await admin.firestore().collection("atendimentos").doc(origem).get()).data()!.vinculos;
    expect(v).toHaveLength(1);
  });
  test("marca divergente não associa (código da Vitre recebido no número da VR Marcas)", async () => {
    const origem = id("site"); await admin.firestore().collection("atendimentos").doc(origem).set({ channel: "site" });
    const codigo = await emitirTransferencia(origem, Date.now());
    expect(await associarTransferenciaRecebida(codigo, id("wa"), Date.now(), "vr_marcas")).toEqual({ ok: false, motivo: "MARCA_DIVERGENTE" });
  });
  test("tentativas de adivinhar código: bloqueia o contato após o limite diário, sem associar nada", async () => {
    const dest = id("wa");
    for (let i = 0; i < MAX_FALHAS_DIA; i++) expect((await associarTransferenciaRecebida(`VT-ZZZZZ${"23456789"[i]}`, dest)).ok).toBe(false);
    const origem = id("site"); await admin.firestore().collection("atendimentos").doc(origem).set({ channel: "site" });
    const valido = await emitirTransferencia(origem, Date.now());
    expect(await associarTransferenciaRecebida(valido, dest)).toEqual({ ok: false, motivo: "BLOQUEADO_TENTATIVAS" });
    expect((await admin.firestore().collection(TENTATIVAS_COL).doc(dest).get()).data()!.falhas.length).toBe(MAX_FALHAS_DIA);
  });
});
