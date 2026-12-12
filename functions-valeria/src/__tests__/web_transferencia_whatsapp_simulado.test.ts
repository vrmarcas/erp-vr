/**
 * Fase 5 (5.2/5.3/5.8) — homologação da continuidade site → WhatsApp com PROVEDOR SIMULADO (fake em memória; sem rede,
 * sem Meta, sem Firestore real). Números só por rótulo (Vitre final 0970 / VR Marcas final 6787); contatos sintéticos.
 */
type Doc = Record<string, unknown>;
const store = new Map<string, Doc>();
const ARR = "__arrayUnion__";
function applySet(prev: Doc, value: Doc, merge: boolean): Doc {
  const out: Doc = merge ? { ...prev } : {};
  for (const [k, v] of Object.entries(value)) {
    const au = (v as { [ARR]?: unknown[] } | null)?.[ARR];
    out[k] = au ? [...((out[k] as unknown[]) ?? []), ...au] : v;
  }
  return out;
}
function ref(path: string): any {
  return {
    path,
    id: path.split("/").pop(),
    get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
    set: async (v: Doc, o?: { merge?: boolean }) => { store.set(path, applySet(store.get(path) ?? {}, v, !!o?.merge)); },
    create: async (v: Doc) => { if (store.has(path)) throw new Error("ALREADY_EXISTS"); store.set(path, applySet({}, v, false)); },
    collection: (c: string) => col(`${path}/${c}`),
  };
}
function col(path: string): any { return { doc: (id: string) => ref(`${path}/${id}`) }; }
jest.mock("firebase-admin", () => ({
  apps: [true], initializeApp: jest.fn(),
  firestore: () => ({
    collection: (c: string) => col(c),
    runTransaction: async (fn: (tx: any) => unknown) => {
      const tx = { get: (r: any) => r.get(), set: (r: any, v: Doc, o?: { merge?: boolean }) => { store.set(r.path, applySet(store.get(r.path) ?? {}, v, !!o?.merge)); } };
      return fn(tx);
    },
  }),
}));
jest.mock("firebase-admin/firestore", () => ({ FieldValue: { arrayUnion: (...a: unknown[]) => ({ __arrayUnion__: a }) } }));

import { emitirTransferencia, TRANSFERENCIAS_COL, TENTATIVAS_COL, MAX_FALHAS_DIA, TTL_PADRAO_MS, registrarCliqueTransferencia } from "../web_channel/transferencia_canais";
import { processarMensagemRecebida, responderComoHumano, assumirAtendimento, atendimentoIdWhatsapp, textoParaCliente, type ConfigNumeros, type ProvedorWhatsapp } from "../web_channel/transferencia_whatsapp";

const CFG: ConfigNumeros = {
  vitre: { marca: "vitre", rotulo: "Vitre final 0970", phoneNumberId: "SIM_PNID_VITRE_0970", nomeMarca: "Vitre Decor" },
  vr_marcas: { marca: "vr_marcas", rotulo: "VR Marcas final 6787", phoneNumberId: "SIM_PNID_VR_6787", nomeMarca: "VR Marcas" },
};
const CLIENTE_A = "+5500000000001", CLIENTE_B = "+5500000000002";

class ProvedorFake implements ProvedorWhatsapp {
  enviados: Array<{ phoneNumberId: string; para: string; texto: string }> = [];
  falhar = false;
  async enviarTexto(phoneNumberId: string, para: string, texto: string) {
    if (this.falhar) return { ok: false };
    this.enviados.push({ phoneNumberId, para, texto });
    return { ok: true, id: `sim_${this.enviados.length}` };
  }
}
let prov: ProvedorFake; let seq = 0;
const T0 = 1_800_000_000_000;
const recv = (n: "vitre" | "vr_marcas", de: string, texto: string, id = `m${++seq}`) => ({ phoneNumberId: CFG[n].phoneNumberId, de, texto, providerMessageId: id });
async function atdSite(marca: "vitre" | "vr_marcas" = "vitre", extra: Doc = {}) {
  const id = `site_${++seq}`;
  store.set(`atendimentos/${id}`, { channel: "site", marca, resumoComercial: { necessidade: "quadro para sala", produtosRecomendados: [{ titulo: "Placa 3D" }], orcamentoMaxCents: 50000 }, ...extra });
  const codigo = await emitirTransferencia(id, T0, TTL_PADRAO_MS, marca);
  return { id, codigo };
}
beforeEach(() => { store.clear(); prov = new ProvedorFake(); });

describe("(a) vínculo por código", () => {
  test("código válido associa site ↔ WhatsApp, vincula os dois atendimentos e confirma ao cliente pelo número da marca", async () => {
    const { id, codigo } = await atdSite("vitre");
    const r = await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, `Oi! ${codigo}`), prov, T0 + 1000);
    const destino = atendimentoIdWhatsapp("vitre", CLIENTE_A);
    expect(r).toEqual({ acao: "associado", atendimentoId: destino, atendimentoOrigemId: id, duplicado: false });
    expect(store.get(`${TRANSFERENCIAS_COL}/${codigo}`)).toMatchObject({ status: "recebido", atendimentoDestinoId: destino, canalDestino: "whatsapp" });
    expect((store.get(`atendimentos/${id}`)!.vinculos as unknown[])).toHaveLength(1);
    expect(store.get(`atendimentos/${destino}`)).toMatchObject({ canalOrigem: "site", canalAtual: "whatsapp", marca: "vitre" });
    expect(prov.enviados).toHaveLength(1);
    expect(prov.enviados[0]).toMatchObject({ phoneNumberId: "SIM_PNID_VITRE_0970", para: CLIENTE_A });
  });
  test("clique ≠ recebido: o clique só marca 'clicado'; sem mensagem recebida não há vínculo nem fila", async () => {
    const { id, codigo } = await atdSite();
    expect(await registrarCliqueTransferencia(codigo, T0 + 10)).toBe(true);
    expect(store.get(`${TRANSFERENCIAS_COL}/${codigo}`)).toMatchObject({ status: "clicado", recebidoEm: null, atendimentoDestinoId: null });
    expect(store.get(`atendimentos/${id}`)!.vinculos).toBeUndefined();
    expect([...store.keys()].some((k) => k.startsWith("atendimentos/wa_"))).toBe(false);
    expect(prov.enviados).toHaveLength(0);
  });
});

describe("(b) encaminhamento à equipe humana (modelo `atendimentos`)", () => {
  test("após associar, o atendimento do WhatsApp fica na fila da equipe com o resumo do site (nada inventado)", async () => {
    const { codigo } = await atdSite("vitre");
    await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, codigo), prov, T0 + 1000);
    const d = store.get(`atendimentos/${atendimentoIdWhatsapp("vitre", CLIENTE_A)}`)!;
    expect(d).toMatchObject({ status: "aguardando_humano", requiresHuman: true, humanReason: "continuidade_site", priority: "HIGH" });
    expect(d.resumoContinuidade).toMatchObject({ marca: "vitre", necessidade: "quadro para sala", produtosDeInteresse: ["Placa 3D"], orcamentoCents: 50000, responsavel: null });
    expect([...store.entries()].some(([k, v]) => k.includes("/mensagens/sys_continuidade_") && v.actorType === "system")).toBe(true);
  });
});

describe("(c) resposta humana volta ao cliente pelo provedor simulado", () => {
  async function fluxo(marca: "vitre" | "vr_marcas") {
    const { codigo } = await atdSite(marca);
    await processarMensagemRecebida(CFG, recv(marca, CLIENTE_A, codigo), prov, T0 + 1000);
    return atendimentoIdWhatsapp(marca, CLIENTE_A);
  }
  test("só responde depois de assumir; e só o responsável", async () => {
    const dest = await fluxo("vitre"); prov.enviados.length = 0;
    expect(await responderComoHumano(CFG, dest, "u1", "Olá!", prov, T0 + 2000)).toEqual({ ok: false, motivo: "NAO_ASSUMIDO" });
    await assumirAtendimento(dest, { uid: "u1", nome: "Atendente Teste" }, T0 + 3000);
    expect(await responderComoHumano(CFG, dest, "u2", "Olá!", prov, T0 + 4000)).toEqual({ ok: false, motivo: "RESPONSAVEL_DIFERENTE" });
    expect(prov.enviados).toHaveLength(0);
    const ok = await responderComoHumano(CFG, dest, "u1", "Olá! Sou da equipe, vamos continuar.", prov, T0 + 5000);
    expect(ok).toMatchObject({ ok: true });
    expect(prov.enviados).toEqual([{ phoneNumberId: "SIM_PNID_VITRE_0970", para: CLIENTE_A, texto: "Olá! Sou da equipe, vamos continuar." }]);
    expect(store.get(`atendimentos/${dest}/mensagens/human_${T0 + 5000}`)).toMatchObject({ actorType: "human", deliveryStatus: "sent", provider: "whatsapp" });
    expect(store.get(`atendimentos/${dest}`)).toMatchObject({ modoAtendimento: "humano", requiresHuman: false });
  });
  test("resposta de atendimento da VR Marcas sai SEMPRE pelo número da VR Marcas (6787)", async () => {
    const dest = await fluxo("vr_marcas"); prov.enviados.length = 0;
    await assumirAtendimento(dest, { uid: "u1", nome: "Atendente" });
    await responderComoHumano(CFG, dest, "u1", "Oi", prov);
    expect(prov.enviados[0].phoneNumberId).toBe("SIM_PNID_VR_6787");
  });
  test("falha do provedor: mensagem registrada como 'failed' e resultado FALHA_PROVEDOR (nunca finge envio)", async () => {
    const dest = await fluxo("vitre"); await assumirAtendimento(dest, { uid: "u1", nome: "A" });
    prov.falhar = true;
    expect(await responderComoHumano(CFG, dest, "u1", "Oi", prov, T0 + 9)).toEqual({ ok: false, motivo: "FALHA_PROVEDOR" });
    expect(store.get(`atendimentos/${dest}/mensagens/human_${T0 + 9}`)).toMatchObject({ deliveryStatus: "failed" });
  });
  test("atendimento inexistente", async () => {
    expect(await responderComoHumano(CFG, "wa_vitre_nao_existe", "u1", "x", prov)).toEqual({ ok: false, motivo: "ATENDIMENTO_INEXISTENTE" });
  });
});

describe("recusas — nada é associado", () => {
  const nenhumVinculo = (id: string) => expect(store.get(`atendimentos/${id}`)!.vinculos).toBeUndefined();
  test("código expirado", async () => {
    const { id, codigo } = await atdSite();
    const r = await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, codigo), prov, T0 + TTL_PADRAO_MS + 1);
    expect(r).toMatchObject({ acao: "sem_associacao", motivo: "EXPIRADO" });
    expect(store.get(`${TRANSFERENCIAS_COL}/${codigo}`)!.status).toBe("expirado");
    nenhumVinculo(id);
    expect(prov.enviados[0].texto).toContain("expirou");
    expect(store.get(`atendimentos/${atendimentoIdWhatsapp("vitre", CLIENTE_A)}`)!.requiresHuman).toBeUndefined();
  });
  test("código reutilizado por OUTRO contato → JA_USADO; mesmo contato (reentrega ou nova mensagem) é idempotente", async () => {
    const { id, codigo } = await atdSite();
    await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, codigo, "w1"), prov, T0 + 10);
    const n = prov.enviados.length;
    // reentrega do webhook (mesmo id de mensagem do provedor)
    expect(await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, codigo, "w1"), prov, T0 + 11)).toEqual({ acao: "ignorado", motivo: "MENSAGEM_DUPLICADA" });
    // mesmo contato manda o código de novo em outra mensagem
    expect(await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, codigo, "w2"), prov, T0 + 12)).toMatchObject({ acao: "associado", duplicado: true });
    expect(prov.enviados).toHaveLength(n); // sem nova confirmação
    expect(store.get(`atendimentos/${id}`)!.vinculos).toHaveLength(1);
    // outro contato
    const r = await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_B, codigo), prov, T0 + 13);
    expect(r).toMatchObject({ acao: "sem_associacao", motivo: "JA_USADO" });
    expect(store.get(`atendimentos/${atendimentoIdWhatsapp("vitre", CLIENTE_B)}`)!.requiresHuman).toBeUndefined();
    expect(store.get(`${TRANSFERENCIAS_COL}/${codigo}`)!.atendimentoDestinoId).toBe(atendimentoIdWhatsapp("vitre", CLIENTE_A));
  });
  test("código inválido/desconhecido (formato ok, inexistente)", async () => {
    const r = await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, "oi VT-ZZZZZZ"), prov, T0);
    expect(r).toMatchObject({ acao: "sem_associacao", motivo: "DESCONHECIDO" });
    expect(prov.enviados[0].texto).toContain("Não consegui validar");
  });
  test("código de OUTRA MARCA: VT no número da VR Marcas e VM no da Vitre → MARCA_DIVERGENTE", async () => {
    const vt = await atdSite("vitre"); const vm = await atdSite("vr_marcas");
    expect(vt.codigo).toMatch(/^VT-/); expect(vm.codigo).toMatch(/^VM-/);
    expect(await processarMensagemRecebida(CFG, recv("vr_marcas", CLIENTE_A, vt.codigo), prov, T0 + 1)).toMatchObject({ motivo: "MARCA_DIVERGENTE" });
    expect(await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, vm.codigo), prov, T0 + 2)).toMatchObject({ motivo: "MARCA_DIVERGENTE" });
    nenhumVinculo(vt.id); nenhumVinculo(vm.id);
    expect(store.get(`${TRANSFERENCIAS_COL}/${vt.codigo}`)!.status).toBe("emitido");
    // a resposta nunca cita a outra marca nem revela dado do site
    expect(prov.enviados[0].texto).not.toMatch(/Vitre/); expect(prov.enviados[0].texto).toContain("VR Marcas");
    expect(prov.enviados[1].texto).not.toMatch(/VR Marcas/); expect(prov.enviados[1].texto).toContain("Vitre Decor");
  });
  test("sem código: nada associado, sem resposta automática deste módulo (fluxo normal segue)", async () => {
    const { id } = await atdSite();
    const r = await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, "Oi, quero um orçamento"), prov, T0);
    expect(r).toMatchObject({ acao: "sem_associacao", motivo: "SEM_CODIGO" });
    expect(prov.enviados).toHaveLength(0); nenhumVinculo(id);
    expect(store.get(`atendimentos/${atendimentoIdWhatsapp("vitre", CLIENTE_A)}`)!.requiresHuman).toBeUndefined();
  });
  test("limite de adivinhação: após MAX_FALHAS_DIA tentativas o contato é bloqueado, mesmo com código válido, e não é avisado", async () => {
    for (let i = 0; i < MAX_FALHAS_DIA; i++) await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, `VT-ZZZZZ${"23456789"[i]}`), prov, T0 + i);
    const { id, codigo } = await atdSite();
    const enviadosAntes = prov.enviados.length;
    const r = await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, codigo), prov, T0 + 100);
    expect(r).toMatchObject({ acao: "sem_associacao", motivo: "BLOQUEADO_TENTATIVAS" });
    expect(prov.enviados).toHaveLength(enviadosAntes);
    nenhumVinculo(id);
    expect((store.get(`${TENTATIVAS_COL}/${atendimentoIdWhatsapp("vitre", CLIENTE_A)}`)!.falhas as number[]).length).toBe(MAX_FALHAS_DIA);
    // outro contato não é afetado
    expect(await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_B, codigo), prov, T0 + 101)).toMatchObject({ acao: "associado" });
  });
  test("número desconhecido é ignorado (nenhuma gravação, nenhum envio)", async () => {
    const r = await processarMensagemRecebida(CFG, { phoneNumberId: "OUTRO", de: CLIENTE_A, texto: "VT-ZZZZZZ", providerMessageId: "x" }, prov, T0);
    expect(r).toEqual({ acao: "ignorado", motivo: "NUMERO_DESCONHECIDO" });
    expect(store.size).toBe(0); expect(prov.enviados).toHaveLength(0);
  });
});

describe("separação estrita Vitre × VR Marcas", () => {
  test("mesmo contato nos dois números = dois atendimentos independentes, cada um só com a sua marca", async () => {
    const vt = await atdSite("vitre"); const vm = await atdSite("vr_marcas");
    await processarMensagemRecebida(CFG, recv("vitre", CLIENTE_A, vt.codigo), prov, T0 + 1);
    await processarMensagemRecebida(CFG, recv("vr_marcas", CLIENTE_A, vm.codigo), prov, T0 + 2);
    const a = atendimentoIdWhatsapp("vitre", CLIENTE_A), b = atendimentoIdWhatsapp("vr_marcas", CLIENTE_A);
    expect(a).not.toBe(b);
    expect(store.get(`atendimentos/${a}`)).toMatchObject({ marca: "vitre", numeroRotulo: "Vitre final 0970" });
    expect(store.get(`atendimentos/${b}`)).toMatchObject({ marca: "vr_marcas", numeroRotulo: "VR Marcas final 6787" });
    expect((store.get(`atendimentos/${a}`)!.vinculos as Array<{ atendimentoId: string }>).map((v) => v.atendimentoId)).toEqual([vt.id]);
    expect((store.get(`atendimentos/${b}`)!.vinculos as Array<{ atendimentoId: string }>).map((v) => v.atendimentoId)).toEqual([vm.id]);
    expect(store.get(`atendimentos/${a}`)!.resumoContinuidade).toMatchObject({ marca: "vitre" });
    expect(store.get(`atendimentos/${b}`)!.resumoContinuidade).toMatchObject({ marca: "vr_marcas" });
    expect(prov.enviados.map((e) => e.phoneNumberId)).toEqual(["SIM_PNID_VITRE_0970", "SIM_PNID_VR_6787"]);
  });
  test("textos ao cliente: cada marca só fala o próprio nome; configuração só tem rótulos (final 0970/6787), sem número completo", () => {
    for (const caso of ["ok", "EXPIRADO", "JA_USADO", "DESCONHECIDO", "MARCA_DIVERGENTE"] as const) {
      expect(textoParaCliente(CFG.vitre, caso)).not.toMatch(/VR Marcas/);
      expect(textoParaCliente(CFG.vr_marcas, caso)).not.toMatch(/Vitre/);
    }
    expect(textoParaCliente(CFG.vitre, "SEM_CODIGO")).toBeNull();
    expect(textoParaCliente(CFG.vitre, "BLOQUEADO_TENTATIVAS")).toBeNull();
    expect(JSON.stringify(CFG)).not.toMatch(/\d{10,}/);
    expect(CFG.vitre.rotulo).toMatch(/0970$/); expect(CFG.vr_marcas.rotulo).toMatch(/6787$/);
  });
});
