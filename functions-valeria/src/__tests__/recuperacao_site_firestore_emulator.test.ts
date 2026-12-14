/**
 * Fase 5 (5.5) — ledger de tentativas da retomada no FIRESTORE EMULATOR: a criação atômica garante que a mesma chave nunca
 * executa duas vezes, mesmo com chamadas simultâneas. Dados sintéticos; só roda com FIRESTORE_EMULATOR_HOST local.
 */
import * as admin from "firebase-admin";
import { criarLedgerFirestore, tentarRetomadaNoSite, TENTATIVAS_RECUPERACAO_COL } from "../web_channel/recuperacao_site";
import type { Tentativa } from "../web_channel/recuperacao_executor";

const temEmulador = !!process.env.FIRESTORE_EMULATOR_HOST && /^(127\.0\.0\.1|localhost)/.test(process.env.FIRESTORE_EMULATOR_HOST);
(temEmulador ? describe : describe.skip)("ledger da retomada no site (Firestore Emulator)", () => {
  jest.setTimeout(60000);
  let db: admin.firestore.Firestore;
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); db = admin.firestore(); });
  const t = (chave: string): Tentativa => ({ chave, jornadaId: "atd_emu", atendimentoId: "atd_emu", canal: "site", acao: "retomar_no_site", etapa: "carrinho", desfecho: "reservada", motivo: "reservada", em: Date.now(), incentivoId: null });

  test("20 reservas simultâneas da MESMA chave: exatamente uma é criada", async () => {
    const ledger = criarLedgerFirestore(() => db);
    const chave = `atd_emu|site|carrinho|${Date.now()}`;
    const rs = await Promise.all(Array.from({ length: 20 }, () => ledger.reservar(t(chave))));
    expect(rs.filter((r) => r.criada)).toHaveLength(1);
    expect(rs.filter((r) => !r.criada).every((r) => !r.criada && r.existente.chave === chave)).toBe(true);
    await ledger.concluir(chave, "executada", "teste");
    const lista = await ledger.listarPorJornada("atd_emu");
    expect(lista.find((x) => x.chave === chave)!.desfecho).toBe("executada");
  });

  test("fluxo real no emulador: ligado → um aviso; repetido → null; pedido pago → null", async () => {
    const atd = `atd_emu_${Date.now()}`; const NOW = Date.now(); const ant = NOW - 3 * 3600_000;
    await db.collection("atendimentos").doc(atd).set({ isTeste: true, ultimaInteracaoEm: ant, updatedAt: ant, resumoComercial: { produtosRecomendados: [{ titulo: "Porta Vinho Lyon" }] } });
    await db.collection("valeria_web_events").doc(`e_${atd}`).set({ atendimentoId: atd, type: "cart_add", createdAt: ant });
    const cfg = { siteResume: true, externalChannels: false };
    expect((await tentarRetomadaNoSite(atd, NOW, { cfg, db: () => db }))!.etapa).toBe("carrinho");
    expect(await tentarRetomadaNoSite(atd, NOW + 1000, { cfg, db: () => db })).toBeNull();
    const ant2 = `${atd}_pago`;
    await db.collection("atendimentos").doc(ant2).set({ isTeste: true, ultimaInteracaoEm: ant, updatedAt: ant, resumoComercial: { produtosRecomendados: [{ titulo: "X" }] } });
    await db.collection("valeria_web_events").doc(`e_${ant2}`).set({ atendimentoId: ant2, type: "cart_add", createdAt: ant });
    await db.collection("valeria_web_orders").doc(`yv_${ant2}`).set({ everPaid: true, attribution: { atendimentoId: ant2, nivel: "confirmada" } });
    expect(await tentarRetomadaNoSite(ant2, NOW, { cfg, db: () => db })).toBeNull();
    const reservadas = (await db.collection(TENTATIVAS_RECUPERACAO_COL).where("atendimentoId", "==", ant2).get()).size;
    expect(reservadas).toBe(0);
  });
});
