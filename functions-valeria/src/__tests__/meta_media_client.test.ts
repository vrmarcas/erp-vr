/**
 * meta_media_client.test.ts — Fase 2. Cobre cenário 22 (falha de mídia) em
 * suas várias formas: tipo não suportado, tamanho excessivo, 401/403, 404,
 * timeout, erro de rede — e prova que o storage privado nunca fica público.
 *
 * Testado 100% com mock de `fetch` global — nenhuma chamada real à Meta.
 */
jest.mock("firebase-admin", () => ({
  storage: () => ({
    bucket: () => ({
      file: (path: string) => ({
        save: jest.fn(async () => undefined),
        getSignedUrl: jest.fn(async () => [`https://signed.example/${path}?ttl=short`]),
      }),
    }),
  }),
}));

import { getMediaUrl, downloadMediaBytes, storeMediaPrivately, signPrivateMediaUrl, MAX_MEDIA_BYTES } from "../meta_media_client";

function mockFetchOnce(impl: () => Promise<Partial<Response>> | Partial<Response>) {
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => impl());
}

describe("getMediaUrl", () => {
  test("sucesso — tipo suportado, dentro do limite de tamanho", async () => {
    mockFetchOnce(() => ({
      ok: true,
      status: 200,
      json: async () => ({ url: "https://lookaside.fbsbx.com/temp/abc", mime_type: "image/jpeg", file_size: 1024, sha256: "aa" }),
    }));
    const r = await getMediaUrl("media1", "token");
    expect(r.ok).toBe(true);
    expect(r.url).toBe("https://lookaside.fbsbx.com/temp/abc");
  });

  test("401 → MEDIA_AUTH_REJECTED, nunca propaga o token no erro", async () => {
    mockFetchOnce(() => ({ ok: false, status: 401, json: async () => ({}) }));
    const r = await getMediaUrl("media1", "token-secreto-123");
    expect(r.ok).toBe(false);
    expect(r.erro).toBe("MEDIA_AUTH_REJECTED");
    expect(JSON.stringify(r)).not.toContain("token-secreto-123");
  });

  test("403 → MEDIA_AUTH_REJECTED", async () => {
    mockFetchOnce(() => ({ ok: false, status: 403, json: async () => ({}) }));
    const r = await getMediaUrl("media1", "token");
    expect(r.erro).toBe("MEDIA_AUTH_REJECTED");
  });

  test("404 → MEDIA_NOT_FOUND", async () => {
    mockFetchOnce(() => ({ ok: false, status: 404, json: async () => ({}) }));
    const r = await getMediaUrl("media_inexistente", "token");
    expect(r.erro).toBe("MEDIA_NOT_FOUND");
  });

  test("tipo MIME não suportado → MEDIA_UNSUPPORTED_TYPE, url não é exposta", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({ url: "https://x", mime_type: "application/x-msdownload", file_size: 10 }) }));
    const r = await getMediaUrl("media1", "token");
    expect(r.ok).toBe(false);
    expect(r.erro).toBe("MEDIA_UNSUPPORTED_TYPE");
    expect(r.url).toBeNull();
  });

  test("tamanho declarado acima do limite → MEDIA_TOO_LARGE", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({ url: "https://x", mime_type: "video/mp4", file_size: MAX_MEDIA_BYTES + 1 }) }));
    const r = await getMediaUrl("media1", "token");
    expect(r.erro).toBe("MEDIA_TOO_LARGE");
  });

  test("timeout (AbortError) → MEDIA_TIMEOUT", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    const r = await getMediaUrl("media1", "token", 10);
    expect(r.erro).toBe("MEDIA_TIMEOUT");
  });

  test("erro de rede genérico → MEDIA_NETWORK_ERROR, nunca lança para o chamador", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const r = await getMediaUrl("media1", "token");
    expect(r.erro).toBe("MEDIA_NETWORK_ERROR");
  });
});

describe("downloadMediaBytes", () => {
  test("sucesso — baixa os bytes", async () => {
    const payload = Buffer.from("conteudo-fake-da-midia");
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
      ok: true,
      headers: new Map([["content-length", String(payload.length)]]),
      arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
    }));
    const r = await downloadMediaBytes("https://lookaside.fbsbx.com/temp/abc", "token");
    expect(r.ok).toBe(true);
    expect(r.buffer?.toString()).toBe("conteudo-fake-da-midia");
  });

  test("Content-Length acima do limite → rejeita ANTES de ler o corpo inteiro (MEDIA_TOO_LARGE)", async () => {
    const arrayBufferSpy = jest.fn();
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
      ok: true,
      headers: new Map([["content-length", String(MAX_MEDIA_BYTES + 1)]]),
      arrayBuffer: arrayBufferSpy,
    }));
    const r = await downloadMediaBytes("https://x", "token");
    expect(r.erro).toBe("MEDIA_TOO_LARGE");
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  test("resposta HTTP não ok → MEDIA_DOWNLOAD_FAILED", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({ ok: false, headers: new Map() }));
    const r = await downloadMediaBytes("https://x", "token");
    expect(r.erro).toBe("MEDIA_DOWNLOAD_FAILED");
  });
});

describe("storeMediaPrivately / signPrivateMediaUrl — nunca público", () => {
  test("storeMediaPrivately salva via Admin SDK (nunca chama makePublic)", async () => {
    const r = await storeMediaPrivately(Buffer.from("x"), "valeria_meta_homolog_media/conv1/wamid1.jpg", "image/jpeg");
    expect(r.storagePath).toBe("valeria_meta_homolog_media/conv1/wamid1.jpg");
  });

  test("signPrivateMediaUrl gera URL assinada com TTL, nunca uma URL pública permanente", async () => {
    const url = await signPrivateMediaUrl("valeria_meta_homolog_media/conv1/wamid1.jpg", 60_000);
    expect(url).toContain("signed.example");
    expect(url).toContain("ttl=short");
  });
});
