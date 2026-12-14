/**
 * Piloto de contato voluntário (5.1/5.4) — travas no HANDLER REAL (`handleWebChatRequest`), Firestore em memória:
 *  - /status só anuncia `contactCapture` com flag LIGADA + versão de política válida (fail-closed);
 *  - POST /contato responde 404 sem a versão da política (ou com a flag desligada), mesmo com sessão válida;
 *  - com tudo ligado: campanhas ficam DESMARCADAS por padrão, e dois pedidos do mesmo WhatsApp = 1 lead (dedupe do CRM);
 *  - a versão da política é gravada em cada consentimento.
 * Sem rede, sem Firestore real, sem mensagem a ninguém. (Complementa p3_contato_crm.test.ts, que cobre o núcleo.)
 */
import * as crypto from "crypto";
import { FakeStore, makeFakeAdmin, FieldValueFake } from "./fixtures/fake_firestore";

const mockStore = new FakeStore();
jest.mock("firebase-admin", () => {
  const f = require("./fixtures/fake_firestore");
  return { firestore: () => f.makeFakeAdmin(mockStore).firestore() };
});
jest.mock("firebase-admin/firestore", () => ({ FieldValue: require("./fixtures/fake_firestore").FieldValueFake }));

// O registro no CRM usa o núcleo REAL (aplicarContatoNoDict) sobre um dicionário em memória (a escrita em lote do Firestore real
// não é o objeto deste teste); os efeitos colaterais de mensagem/atendimento são capturados, nunca enviados.
const crm = { dict: {} as Record<string, unknown>, registros: [] as Array<{ atendimentoId: string; registro: { consentimentoCampanhas: { aceito: boolean }; consentimentoAtendimento: { versaoPolitica: string } } }> };
jest.mock("../web_channel/contato_crm", () => {
  const real = jest.requireActual("../web_channel/contato_crm");
  return {
    ...real,
    registrarContatoVoluntario: async (e: { atendimentoId: string; registro: never }) => {
      const r = real.aplicarContatoNoDict(crm.dict, e);
      crm.dict = r.dict;
      crm.registros.push(e as never);
      return { acao: r.acao, leadId: r.leadId };
    },
    esquecerContatoVoluntario: async () => ({ removidos: 0, desvinculados: 0 }),
  };
});
jest.mock("../web_channel/web_atendimento_store", () => ({
  ...jest.requireActual("../web_channel/web_atendimento_store"),
  getAtendimentoNome: async () => "Visitante",
  saveVisitorContact: async () => undefined,
  appendMessage: async () => undefined,
}));

import { handleWebChatRequest } from "../web_channel/web_chat_http";
import { _resetWebConfigCacheForTests } from "../web_channel/web_config";
import { WEB_SESSIONS_COL, hashToken } from "../web_channel/web_session";

void makeFakeAdmin; void FieldValueFake;

const TOKEN = "vws_" + "A".repeat(43);
const ORIGIN = "https://vitredecor.com";
const baseCfg = { enabled: true, aiEnabled: false, allowedOrigins: [ORIGIN] };

function setConfig(over: Record<string, unknown>) {
  mockStore.seed("erp_vr", "valeria_web_config", { ...baseCfg, ...over });
  _resetWebConfigCacheForTests();
}
function mkRes() {
  const r: { code: number; body: any } = { code: 0, body: undefined };
  const res: any = { set: () => res, status: (c: number) => { r.code = c; return res; }, json: (b: unknown) => { r.body = b; return res; }, send: (b: unknown) => { r.body = b; return res; } };
  return { res, r };
}
async function call(method: string, path: string, body: unknown = {}, withSession = true) {
  const { res, r } = mkRes();
  const headers: Record<string, string> = { origin: ORIGIN, "content-type": "application/json" };
  if (withSession) headers["x-valeria-session"] = TOKEN;
  await handleWebChatRequest({ method, path, headers, body, ip: "203.0.113.7" } as never, res as never);
  return r;
}

beforeEach(() => {
  mockStore.reset();
  crm.dict = {}; crm.registros = [];
  const now = Date.now();
  mockStore.seed(WEB_SESSIONS_COL, hashToken(TOKEN), { sessionHash: hashToken(TOKEN), atendimentoId: "web_atd_1", createdAt: now, expiresAt: now + 3600_000, lastMessageAt: null, dayKey: "2026-12-14", messagesToday: 0, marca: "vitre", channel: "site", isTeste: true });
  mockStore.seed("atendimentos", "web_atd_1", {});
});

describe("travas do contato voluntário no handler real", () => {
  test("padrão (sem configuração): /status não anuncia contactCapture e /contato é 404", async () => {
    setConfig({});
    expect((await call("GET", "/status", {}, false)).body.features.contactCapture).toBe(false);
    expect((await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990001" })).code).toBe(404);
  });

  test("flag ligada SEM versão de política: /status esconde a captura e /contato é 404", async () => {
    setConfig({ features: { contactCapture: true } });
    const st = await call("GET", "/status", {}, false);
    expect(st.body.features.contactCapture).toBe(false);
    const r = await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990001" });
    expect(r.code).toBe(404);
    expect(crm.registros).toHaveLength(0);
  });

  test("versão de política SEM a flag: nada liga (a versão sozinha não ativa)", async () => {
    setConfig({ contactPolicyVersion: "2026-12-politica-v1" });
    expect((await call("GET", "/status", {}, false)).body.features.contactCapture).toBe(false);
    expect((await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990001" })).code).toBe(404);
  });

  test("versão inválida (fora do padrão) é tratada como ausente", async () => {
    setConfig({ features: { contactCapture: true }, contactPolicyVersion: "x" });
    expect((await call("GET", "/status", {}, false)).body.features.contactCapture).toBe(false);
    expect((await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990001" })).code).toBe(404);
  });

  test("tudo ligado: /status anuncia; sem WhatsApp/e-mail → 400; opção inválida → 400; nada gravado", async () => {
    setConfig({ features: { contactCapture: true }, contactPolicyVersion: "2026-12-politica-v1" });
    expect((await call("GET", "/status", {}, false)).body.features.contactCapture).toBe(true);
    expect((await call("POST", "/contato", { opcao: "retorno_equipe" })).code).toBe(400);
    expect((await call("POST", "/contato", { opcao: "inventada", whatsapp: "62999990001" })).code).toBe(400);
    expect((await call("POST", "/contato", { opcao: "condicao_autorizada", whatsapp: "62999990001" })).code).toBe(400); // condição comercial não existe hoje
    expect(crm.registros).toHaveLength(0);
  });

  test("tudo ligado: campanhas DESMARCADAS por padrão, versão da política gravada, mesmo WhatsApp 2x = 1 lead (dedupe)", async () => {
    setConfig({ features: { contactCapture: true }, contactPolicyVersion: "2026-12-politica-v1" });
    expect((await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "(62) 99999-0001" })).code).toBe(200);
    expect((await call("POST", "/contato", { opcao: "link_continuar_compra", whatsapp: "62999990001" })).code).toBe(200);
    expect(crm.registros).toHaveLength(2);
    for (const x of crm.registros) {
      expect(x.registro.consentimentoCampanhas.aceito).toBe(false); // pedir ajuda ≠ inscrever em campanhas
      expect(x.registro.consentimentoAtendimento.versaoPolitica).toBe("2026-12-politica-v1");
    }
    expect(Object.keys(crm.dict)).toHaveLength(1);
    const lead = Object.values(crm.dict)[0] as { valeriaSite: { podeReceberCampanhas: boolean } };
    expect(lead.valeriaSite.podeReceberCampanhas).toBe(false);
  });

  test("campanhas só com marcação explícita (true literal); 'true' em texto não vale", async () => {
    setConfig({ features: { contactCapture: true }, contactPolicyVersion: "2026-12-politica-v1" });
    await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990002", aceitaCampanhas: "true" });
    await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990003", aceitaCampanhas: true });
    expect(crm.registros.map((x) => x.registro.consentimentoCampanhas.aceito)).toEqual([false, true]);
  });

  test("sem sessão válida, /contato é 401 (mesmo com tudo ligado)", async () => {
    setConfig({ features: { contactCapture: true }, contactPolicyVersion: "2026-12-politica-v1" });
    expect((await call("POST", "/contato", { opcao: "retorno_equipe", whatsapp: "62999990001" }, false)).code).toBe(401);
  });
});

void crypto;
