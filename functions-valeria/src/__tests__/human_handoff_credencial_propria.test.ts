/**
 * Fase 5B — pedido de humano usa SOMENTE a credencial própria (VALERIA_HANDOFF_SECRET), falha fechado sem ela e NUNCA lê
 * `erp_vr/valeria_config` (credencial legada do ChatVolt). Sem rede real.
 */
const _reads: string[] = [];
const _store: Record<string, unknown> = {};
jest.mock("firebase-admin", () => ({
  apps: [true], initializeApp: jest.fn(),
  firestore: () => ({ collection: (c: string) => ({ doc: (d: string) => ({ get: async () => { _reads.push(`${c}/${d}`); return { exists: _store[`${c}/${d}`] !== undefined, data: () => _store[`${c}/${d}`] }; } }) }) }),
}));
import { requestQuoteReview, HANDOFF_SECRET_NAME } from "../human_handoff";

const INPUT = { conversationId: "atd_sintetico", organizationId: "org_sint", motivo: "teste", requestId: "req_1" };
let fetchMock: jest.Mock;
beforeEach(() => {
  delete process.env[HANDOFF_SECRET_NAME];
  _reads.length = 0;
  for (const k of Object.keys(_store)) delete _store[k];
  _store["erp_vr/valeria_config"] = { data: JSON.stringify({ secret: "legada_sintetica" }) }; // presente de propósito: não pode ser usada
  fetchMock = jest.fn(async () => ({ json: async () => ({ ok: true, jaSolicitado: false }) }));
  (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

test("com VALERIA_HANDOFF_SECRET: usa a credencial própria (Bearer) e não toca no Firestore", async () => {
  process.env[HANDOFF_SECRET_NAME] = "propria_sintetica";
  const r = await requestQuoteReview(INPUT);
  expect(r.ok).toBe(true);
  const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
  expect(init.headers.Authorization).toBe("Bearer propria_sintetica");
  expect(_reads).toEqual([]);
});

test("sem o secret, mesmo com a credencial legada no Firestore: falha FECHADO, não chama a rede e nunca lê erp_vr/valeria_config", async () => {
  const r = await requestQuoteReview(INPUT);
  expect(r).toEqual({ ok: false, jaSolicitado: false, error: "SHARED_SECRET_NOT_CONFIGURED" });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(_reads).toEqual([]);
});

test("secret vazio é tratado como ausente (falha fechado)", async () => {
  process.env[HANDOFF_SECRET_NAME] = "";
  expect((await requestQuoteReview(INPUT)).error).toBe("SHARED_SECRET_NOT_CONFIGURED");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("o valor do secret nunca aparece em logs", async () => {
  process.env[HANDOFF_SECRET_NAME] = "propria_sintetica";
  fetchMock.mockRejectedValueOnce(new Error("rede fora"));
  await requestQuoteReview(INPUT);
  const logs = [...(console.error as jest.Mock).mock.calls, ...(console.warn as jest.Mock).mock.calls].flat().join(" ");
  expect(logs).not.toContain("propria_sintetica");
});
