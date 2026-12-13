/** Fase 5 — pedido de humano usa a credencial própria (VALERIA_HANDOFF_SECRET); legada só como transição. Sem rede real. */
const _store: Record<string, unknown> = {};
jest.mock("firebase-admin", () => ({
  apps: [true], initializeApp: jest.fn(),
  firestore: () => ({ collection: (c: string) => ({ doc: (d: string) => ({ get: async () => ({ exists: _store[`${c}/${d}`] !== undefined, data: () => _store[`${c}/${d}`] }) }) }) }),
}));
import { requestQuoteReview, HANDOFF_SECRET_NAME } from "../human_handoff";

const INPUT = { conversationId: "atd_sintetico", organizationId: "org_sint", motivo: "teste", requestId: "req_1" };
let fetchMock: jest.Mock;
beforeEach(() => {
  delete process.env[HANDOFF_SECRET_NAME];
  for (const k of Object.keys(_store)) delete _store[k];
  fetchMock = jest.fn(async () => ({ json: async () => ({ ok: true, jaSolicitado: false }) }));
  (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

test("com VALERIA_HANDOFF_SECRET: usa a credencial própria e ignora a legada", async () => {
  process.env[HANDOFF_SECRET_NAME] = "propria_sintetica";
  _store["erp_vr/valeria_config"] = { data: JSON.stringify({ secret: "legada_sintetica" }) };
  const r = await requestQuoteReview(INPUT);
  expect(r.ok).toBe(true);
  const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
  expect(init.headers.Authorization).toBe("Bearer propria_sintetica");
});

test("sem a própria, mas com a legada: transição (avisa no log, sem imprimir o valor)", async () => {
  _store["erp_vr/valeria_config"] = { data: JSON.stringify({ secret: "legada_sintetica" }) };
  const r = await requestQuoteReview(INPUT);
  expect(r.ok).toBe(true);
  expect((fetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer legada_sintetica");
  expect((console.warn as jest.Mock).mock.calls.flat().join(" ")).not.toContain("legada_sintetica");
});

test("sem nenhuma credencial: não chama a rede", async () => {
  const r = await requestQuoteReview(INPUT);
  expect(r).toEqual({ ok: false, jaSolicitado: false, error: "SHARED_SECRET_NOT_CONFIGURED" });
  expect(fetchMock).not.toHaveBeenCalled();
});
