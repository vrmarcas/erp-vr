/**
 * Fase 5B — ponte canal Meta → transferência site→WhatsApp com PROVEDOR META SIMULADO.
 * Sem rede, sem Meta, sem Firestore real (fake em memória). Eventos entram pelo PARSER REAL (`parseMetaWebhookPayload`) com payloads
 * sintéticos. Números só por rótulo (Vitre final 0970 / VR Marcas final 6787); `phone_number_id` e contatos sintéticos.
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
    path, id: path.split("/").pop(),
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

import { parseMetaWebhookPayload } from "../meta_event_parser";
import type { MetaOutboundRequest, MetaSendResult } from "../meta_types";
import type { MetaConfigDoc } from "../meta_config";
import { emitirTransferencia, TRANSFERENCIAS_COL, TTL_PADRAO_MS, MAX_FALHAS_DIA } from "../web_channel/transferencia_canais";
import { assumirAtendimento, atendimentoIdWhatsapp } from "../web_channel/transferencia_whatsapp";
import {
  construirConfigNumeros, ConfigMarcaInvalidaError, processarEventosMetaTransferencia, provedorViaMeta, responderPelaMeta,
  type ConfigMetaPorMarca,
} from "../web_channel/transferencia_whatsapp_meta";

const POR_MARCA: ConfigMetaPorMarca = {
  vitre: { rotulo: "Vitre final 0970", phoneNumberId: "SIM_PNID_VITRE_0970", nomeMarca: "Vitre Decor" },
  vr_marcas: { rotulo: "VR Marcas final 6787", phoneNumberId: "SIM_PNID_VR_6787", nomeMarca: "VR Marcas" },
};
const CFG = construirConfigNumeros(POR_MARCA);
const CLIENTE_A = "5500000000001", CLIENTE_B = "5500000000002";
const T0 = 1_800_000_000_000;

class MetaSimulada {
  enviados: MetaOutboundRequest[] = [];
  falhar = false;
  enviar = async (req: MetaOutboundRequest): Promise<MetaSendResult> => {
    if (this.falhar) return { ok: false, status: "network_error", externalMessageId: null, erro: "NETWORK" };
    this.enviados.push(req);
    return { ok: true, status: "accepted_by_api", externalMessageId: `wamid.SIM${this.enviados.length}`, erro: null };
  };
}
let meta: MetaSimulada; let seq = 0;

/** Payload sintético no formato da Meta, passado pelo parser real. */
function webhook(n: "vitre" | "vr_marcas", de: string, texto: string, id = `wamid.IN${++seq}`) {
  return parseMetaWebhookPayload({
    entry: [{ id: "waba_sim", changes: [{ field: "messages", value: {
      metadata: { phone_number_id: POR_MARCA[n].phoneNumberId },
      messages: [{ id, from: de, timestamp: "1800000000", type: "text", text: { body: texto } }],
    } }] }],
  });
}
async function atdSite(marca: "vitre" | "vr_marcas", extra: Doc = {}) {
  const id = `site_${++seq}`;
  store.set(`atendimentos/${id}`, { channel: "site", marca, resumoComercial: { necessidade: `necessidade ${marca}`, produtosRecomendados: [{ titulo: `produto exclusivo ${marca}` }] }, ...extra });
  return { id, codigo: await emitirTransferencia(id, T0, TTL_PADRAO_MS, marca) };
}
const processar = (evs: ReturnType<typeof webhook>, now = T0 + 1000, metaCfg?: MetaConfigDoc) =>
  processarEventosMetaTransferencia(evs, CFG, provedorViaMeta(meta.enviar), now, metaCfg);
const resultado = (r: Awaited<ReturnType<typeof processar>>) => (r[0] as { resultado: unknown }).resultado;
beforeEach(() => { store.clear(); meta = new MetaSimulada(); });

describe("configuração por marca", () => {
  test("rejeita marca ausente, id vazio e MESMO número para as duas marcas (fail-closed)", () => {
    expect(() => construirConfigNumeros({ vitre: POR_MARCA.vitre })).toThrow(ConfigMarcaInvalidaError);
    expect(() => construirConfigNumeros({ ...POR_MARCA, vitre: { ...POR_MARCA.vitre, phoneNumberId: "  " } })).toThrow("PHONE_NUMBER_ID_VAZIO");
    expect(() => construirConfigNumeros({ ...POR_MARCA, vr_marcas: { ...POR_MARCA.vr_marcas, phoneNumberId: POR_MARCA.vitre.phoneNumberId } })).toThrow("PHONE_NUMBER_ID_COMPARTILHADO");
  });
  test("só rótulos nos dados de config (finais 0970/6787), nenhum número completo", () => {
    expect(JSON.stringify(CFG)).not.toMatch(/\d{10,}/);
    expect(CFG.vitre.rotulo).toMatch(/0970$/); expect(CFG.vr_marcas.rotulo).toMatch(/6787$/);
  });
});

describe.each([["vitre", "VT", "SIM_PNID_VITRE_0970", "Vitre Decor"], ["vr_marcas", "VM", "SIM_PNID_VR_6787", "VR Marcas"]] as const)(
  "fluxo completo pela marca %s (%s-)", (marca, prefixo, pnid, nome) => {
    test("evento Meta com código → vínculo → fila da equipe → assumir → resposta pelo número da marca", async () => {
      const { id, codigo } = await atdSite(marca);
      expect(codigo).toMatch(new RegExp(`^${prefixo}-`));
      const r = await processar(webhook(marca, CLIENTE_A, `Oi! ${codigo}`));
      const destino = atendimentoIdWhatsapp(marca, CLIENTE_A);
      expect(resultado(r)).toEqual({ acao: "associado", atendimentoId: destino, atendimentoOrigemId: id, duplicado: false });
      // fila da equipe, com o resumo DA PRÓPRIA marca
      expect(store.get(`atendimentos/${destino}`)).toMatchObject({ status: "aguardando_humano", requiresHuman: true, humanReason: "continuidade_site", marca });
      expect(store.get(`atendimentos/${destino}`)!.resumoContinuidade).toMatchObject({ marca, produtosDeInteresse: [`produto exclusivo ${marca}`] });
      // confirmação ao cliente: pelo número da marca, no formato de envio da Meta
      expect(meta.enviados).toHaveLength(1);
      expect(meta.enviados[0]).toMatchObject({ kind: "text", phoneNumberId: pnid, to: CLIENTE_A });
      expect(meta.enviados[0].text).toContain(nome);
      expect(meta.enviados[0].idempotencyKey).toMatch(/^transf_[0-9a-f]{32}$/);
      // resposta humana: bloqueada antes de assumir; sai pelo número da marca depois
      expect(await responderPelaMeta(CFG, destino, "u1", "Olá!", meta.enviar, T0 + 2000)).toEqual({ ok: false, motivo: "NAO_ASSUMIDO" });
      await assumirAtendimento(destino, { uid: "u1", nome: "Atendente Teste" }, T0 + 3000);
      meta.enviados.length = 0;
      const ok = await responderPelaMeta(CFG, destino, "u1", "Sou da equipe, vamos continuar.", meta.enviar, T0 + 4000);
      expect(ok).toMatchObject({ ok: true, providerMessageId: "wamid.SIM1" });
      expect(meta.enviados).toHaveLength(1);
      expect(meta.enviados[0]).toMatchObject({ kind: "text", phoneNumberId: pnid, to: CLIENTE_A, text: "Sou da equipe, vamos continuar." });
    });

    test("falha do envio Meta: resposta humana registrada como failed (nunca finge envio)", async () => {
      const { codigo } = await atdSite(marca);
      await processar(webhook(marca, CLIENTE_A, codigo));
      const destino = atendimentoIdWhatsapp(marca, CLIENTE_A);
      await assumirAtendimento(destino, { uid: "u1", nome: "A" });
      meta.falhar = true;
      expect(await responderPelaMeta(CFG, destino, "u1", "Oi", meta.enviar, T0 + 9)).toEqual({ ok: false, motivo: "FALHA_PROVEDOR" });
      expect(store.get(`atendimentos/${destino}/mensagens/human_${T0 + 9}`)).toMatchObject({ deliveryStatus: "failed" });
    });
  });

describe("marca errada → MARCA_DIVERGENTE (VT no número da VR Marcas e VM no da Vitre)", () => {
  test("nada é vinculado, código não é consumido, resposta não cita a outra marca nem revela dados do site", async () => {
    const vt = await atdSite("vitre"); const vm = await atdSite("vr_marcas");
    const r1 = await processar(webhook("vr_marcas", CLIENTE_A, vt.codigo), T0 + 1);
    const r2 = await processar(webhook("vitre", CLIENTE_A, vm.codigo), T0 + 2);
    expect(resultado(r1)).toMatchObject({ acao: "sem_associacao", motivo: "MARCA_DIVERGENTE" });
    expect(resultado(r2)).toMatchObject({ acao: "sem_associacao", motivo: "MARCA_DIVERGENTE" });
    expect(store.get(`atendimentos/${vt.id}`)!.vinculos).toBeUndefined();
    expect(store.get(`atendimentos/${vm.id}`)!.vinculos).toBeUndefined();
    expect(store.get(`${TRANSFERENCIAS_COL}/${vt.codigo}`)!.status).toBe("emitido");
    expect(store.get(`${TRANSFERENCIAS_COL}/${vm.codigo}`)!.status).toBe("emitido");
    expect(store.get(`atendimentos/${atendimentoIdWhatsapp("vr_marcas", CLIENTE_A)}`)!.requiresHuman).toBeUndefined();
    expect(meta.enviados[0].phoneNumberId).toBe("SIM_PNID_VR_6787");
    expect(meta.enviados[0].text).not.toMatch(/Vitre|produto exclusivo/);
    expect(meta.enviados[1].phoneNumberId).toBe("SIM_PNID_VITRE_0970");
    expect(meta.enviados[1].text).not.toMatch(/VR Marcas|produto exclusivo/);
  });
});

describe("códigos expirado / reutilizado / inválido", () => {
  test("expirado", async () => {
    const { id, codigo } = await atdSite("vitre");
    expect(resultado(await processar(webhook("vitre", CLIENTE_A, codigo), T0 + TTL_PADRAO_MS + 1))).toMatchObject({ motivo: "EXPIRADO" });
    expect(store.get(`${TRANSFERENCIAS_COL}/${codigo}`)!.status).toBe("expirado");
    expect(store.get(`atendimentos/${id}`)!.vinculos).toBeUndefined();
    expect(meta.enviados[0].text).toContain("expirou");
  });
  test("reutilizado por OUTRO contato → JA_USADO; reentrega do mesmo wamid e reenvio do mesmo contato são idempotentes", async () => {
    const { id, codigo } = await atdSite("vitre");
    await processar(webhook("vitre", CLIENTE_A, codigo, "wamid.W1"), T0 + 10);
    const n = meta.enviados.length;
    expect(resultado(await processar(webhook("vitre", CLIENTE_A, codigo, "wamid.W1"), T0 + 11))).toEqual({ acao: "ignorado", motivo: "MENSAGEM_DUPLICADA" });
    expect(resultado(await processar(webhook("vitre", CLIENTE_A, codigo, "wamid.W2"), T0 + 12))).toMatchObject({ acao: "associado", duplicado: true });
    expect(meta.enviados).toHaveLength(n);
    expect(resultado(await processar(webhook("vitre", CLIENTE_B, codigo), T0 + 13))).toMatchObject({ motivo: "JA_USADO" });
    expect(store.get(`atendimentos/${id}`)!.vinculos).toHaveLength(1);
    expect(store.get(`atendimentos/${atendimentoIdWhatsapp("vitre", CLIENTE_B)}`)!.requiresHuman).toBeUndefined();
  });
  test("inválido (formato ok, inexistente) e sem código (fluxo normal, sem resposta deste módulo)", async () => {
    expect(resultado(await processar(webhook("vitre", CLIENTE_A, "oi VT-ZZZZZZ")))).toMatchObject({ motivo: "DESCONHECIDO" });
    expect(meta.enviados).toHaveLength(1);
    meta.enviados.length = 0;
    expect(resultado(await processar(webhook("vitre", CLIENTE_B, "quero um orçamento")))).toMatchObject({ motivo: "SEM_CODIGO" });
    expect(meta.enviados).toHaveLength(0);
  });
  test(`bloqueio após ${MAX_FALHAS_DIA} códigos inválidos, sem avisar quem tenta`, async () => {
    for (let i = 0; i < MAX_FALHAS_DIA; i++) await processar(webhook("vitre", CLIENTE_A, `VT-ZZZZZ${"23456789"[i]}`), T0 + i);
    const { id, codigo } = await atdSite("vitre"); const antes = meta.enviados.length;
    expect(resultado(await processar(webhook("vitre", CLIENTE_A, codigo), T0 + 100))).toMatchObject({ motivo: "BLOQUEADO_TENTATIVAS" });
    expect(meta.enviados).toHaveLength(antes);
    expect(store.get(`atendimentos/${id}`)!.vinculos).toBeUndefined();
  });
});

describe("separação de dados e conhecimento entre marcas", () => {
  test("mesmo contato nos dois números = dois atendimentos; vínculos, resumos e números não se cruzam", async () => {
    const vt = await atdSite("vitre"); const vm = await atdSite("vr_marcas");
    await processar(webhook("vitre", CLIENTE_A, vt.codigo), T0 + 1);
    await processar(webhook("vr_marcas", CLIENTE_A, vm.codigo), T0 + 2);
    const a = atendimentoIdWhatsapp("vitre", CLIENTE_A), b = atendimentoIdWhatsapp("vr_marcas", CLIENTE_A);
    expect(a).not.toBe(b);
    const da = store.get(`atendimentos/${a}`)!, db = store.get(`atendimentos/${b}`)!;
    expect(da).toMatchObject({ marca: "vitre", numeroRotulo: "Vitre final 0970" });
    expect(db).toMatchObject({ marca: "vr_marcas", numeroRotulo: "VR Marcas final 6787" });
    expect((da.vinculos as Array<{ atendimentoId: string }>).map((v) => v.atendimentoId)).toEqual([vt.id]);
    expect((db.vinculos as Array<{ atendimentoId: string }>).map((v) => v.atendimentoId)).toEqual([vm.id]);
    // o conhecimento/resumo de uma marca nunca aparece no atendimento da outra
    expect(JSON.stringify(da.resumoContinuidade)).not.toContain("vr_marcas");
    expect(JSON.stringify(db.resumoContinuidade)).not.toContain("produto exclusivo vitre");
    expect(JSON.stringify(da)).not.toContain(vm.id); expect(JSON.stringify(db)).not.toContain(vt.id);
    expect(meta.enviados.map((e) => e.phoneNumberId)).toEqual(["SIM_PNID_VITRE_0970", "SIM_PNID_VR_6787"]);
  });
  test("resposta humana de um atendimento da marca X NUNCA sai pelo número da marca Y", async () => {
    const vm = await atdSite("vr_marcas");
    await processar(webhook("vr_marcas", CLIENTE_A, vm.codigo));
    const dest = atendimentoIdWhatsapp("vr_marcas", CLIENTE_A);
    await assumirAtendimento(dest, { uid: "u1", nome: "A" });
    meta.enviados.length = 0;
    await responderPelaMeta(CFG, dest, "u1", "Oi", meta.enviar);
    expect(meta.enviados.map((e) => e.phoneNumberId)).toEqual(["SIM_PNID_VR_6787"]);
  });
});

describe("filtros do lote de eventos e kill switch", () => {
  test("número desconhecido, status, eco, tipo sem texto: nada gravado, nada enviado", async () => {
    const desconhecido = parseMetaWebhookPayload({ entry: [{ id: "w", changes: [{ field: "messages", value: { metadata: { phone_number_id: "OUTRO" }, messages: [{ id: "wamid.X", from: CLIENTE_A, timestamp: "1800000000", type: "text", text: { body: "VT-ZZZZZZ" } }] } }] }] });
    expect(resultado(await processar(desconhecido))).toEqual({ acao: "ignorado", motivo: "NUMERO_DESCONHECIDO" });
    const status = parseMetaWebhookPayload({ entry: [{ id: "w", changes: [{ field: "messages", value: { metadata: { phone_number_id: POR_MARCA.vitre.phoneNumberId }, statuses: [{ id: "wamid.S", status: "delivered", timestamp: "1800000000", recipient_id: CLIENTE_A }] } }] }] });
    expect(await processar(status)).toMatchObject([{ tipo: "ignorado", motivo: "EVENTO_NAO_MENSAGEM_DE_CLIENTE" }]);
    const semTexto = parseMetaWebhookPayload({ entry: [{ id: "w", changes: [{ field: "messages", value: { metadata: { phone_number_id: POR_MARCA.vitre.phoneNumberId }, messages: [{ id: "wamid.A", from: CLIENTE_A, timestamp: "1800000000", type: "audio", audio: { id: "m1", mime_type: "audio/ogg" } }] } }] }] });
    expect(await processar(semTexto)).toMatchObject([{ tipo: "ignorado", motivo: "SEM_TEXTO" }]);
    expect(store.size).toBe(0); expect(meta.enviados).toHaveLength(0);
  });
  test("legenda de imagem também carrega o código", async () => {
    const { codigo } = await atdSite("vitre");
    const ev = parseMetaWebhookPayload({ entry: [{ id: "w", changes: [{ field: "messages", value: { metadata: { phone_number_id: POR_MARCA.vitre.phoneNumberId }, messages: [{ id: "wamid.IMG", from: CLIENTE_A, timestamp: "1800000000", type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: codigo } }] } }] }] });
    expect(resultado(await processar(ev))).toMatchObject({ acao: "associado" });
  });
  test("metaCfg: provider 'disabled' e phone_number_id não autorizado → ignorado (fail-closed); autorizado → processa", async () => {
    const { codigo } = await atdSite("vitre");
    const base: MetaConfigDoc = { provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: [POR_MARCA.vitre.phoneNumberId], authorizedTestNumbers: [], environment: "dev" };
    expect(await processar(webhook("vitre", CLIENTE_A, codigo), T0, { ...base, provider: "disabled" })).toMatchObject([{ motivo: "CANAL_DESLIGADO" }]);
    expect(await processar(webhook("vitre", CLIENTE_A, codigo), T0, { ...base, authorizedPhoneNumberIds: [] })).toMatchObject([{ motivo: "NUMERO_NAO_AUTORIZADO" }]);
    expect(store.get(`${TRANSFERENCIAS_COL}/${codigo}`)!.status).toBe("emitido");
    expect(await processar(webhook("vitre", CLIENTE_A, codigo), T0 + 1, base)).toMatchObject([{ tipo: "processado" }]);
  });
  test("falha no envio da confirmação não derruba o lote nem vaza o texto da mensagem", async () => {
    const { codigo } = await atdSite("vitre");
    const r = await processarEventosMetaTransferencia(webhook("vitre", CLIENTE_A, codigo), CFG, { enviarTexto: async () => { throw new Error("boom com texto secreto"); } }, T0 + 1);
    expect(r).toEqual([{ dedupeKey: expect.any(String), tipo: "erro", codigo: "FALHA_PROCESSAMENTO" }]);
    expect(JSON.stringify(r)).not.toMatch(/secreto|VT-/);
  });
});
