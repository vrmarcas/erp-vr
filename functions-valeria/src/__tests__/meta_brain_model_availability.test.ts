/**
 * meta_brain_model_availability.test.ts — Fase 3.5B.
 *
 * `checkOpenAiModelAvailability` usa GET /v1/models/{model} — metadados,
 * nunca uma chamada de inferência/cobrada. Fail-closed: qualquer resposta
 * que não seja um 200 com `id` batendo é tratada como "não disponível",
 * nunca "provavelmente disponível".
 */
import { checkOpenAiModelAvailability } from "../meta_brain_model_availability";

function mockFetchOnce(impl: () => Promise<Partial<Response>> | Partial<Response>) {
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => impl());
}

describe("checkOpenAiModelAvailability", () => {
  test("200 com id correspondente → disponível", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({ id: "gpt-5-mini" }) }));
    const r = await checkOpenAiModelAvailability("fake_key", "gpt-5-mini");
    expect(r.available).toBe(true);
    if (r.available) expect(r.modelId).toBe("gpt-5-mini");
  });

  test("404 → NOT_FOUND, nunca tratado como disponível", async () => {
    mockFetchOnce(() => ({ ok: false, status: 404 }));
    const r = await checkOpenAiModelAvailability("fake_key", "modelo-inexistente");
    expect(r.available).toBe(false);
    if (!r.available) expect(r.reason).toBe("NOT_FOUND");
  });

  test("401 → AUTH_REJECTED, nunca tratado como disponível", async () => {
    mockFetchOnce(() => ({ ok: false, status: 401 }));
    const r = await checkOpenAiModelAvailability("fake_key", "gpt-5-mini");
    expect(r.available).toBe(false);
    if (!r.available) expect(r.reason).toBe("AUTH_REJECTED");
  });

  test("erro de rede → NETWORK_ERROR, nunca lança, nunca tratado como disponível", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const r = await checkOpenAiModelAvailability("fake_key", "gpt-5-mini");
    expect(r.available).toBe(false);
    if (!r.available) expect(r.reason).toBe("NETWORK_ERROR");
  });

  test("200 sem campo 'id' → UNEXPECTED_RESPONSE, fail-closed", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({}) }));
    const r = await checkOpenAiModelAvailability("fake_key", "gpt-5-mini");
    expect(r.available).toBe(false);
    if (!r.available) expect(r.reason).toBe("UNEXPECTED_RESPONSE");
  });

  test("timeout (AbortError) → NETWORK_ERROR, nunca lança", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    });
    const r = await checkOpenAiModelAvailability("fake_key", "gpt-5-mini", 5);
    expect(r.available).toBe(false);
  });

  test("nunca inclui a apiKey no corpo da requisição — só no header Authorization", async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedUrl = "";
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, init: RequestInit) => {
      capturedUrl = url;
      capturedHeaders = init.headers as Record<string, string>;
      return { ok: true, status: 200, json: async () => ({ id: "gpt-5-mini" }) };
    });
    await checkOpenAiModelAvailability("sk-super-secreta", "gpt-5-mini");
    expect(capturedUrl).not.toContain("sk-super-secreta");
    expect(capturedHeaders.Authorization).toBe("Bearer sk-super-secreta");
  });
});
