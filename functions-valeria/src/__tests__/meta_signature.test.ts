/**
 * meta_signature.test.ts — Fase 2. Cobre cenários 1-5 e 3 do checklist
 * obrigatório (challenge válido/inválido, assinatura válida/ausente/incorreta).
 * Testado 100% com mock — nenhuma chamada de rede, nenhuma dependência de emulador.
 */
import * as crypto from "crypto";
import { verifyMetaSignature, verifySubscriptionChallenge } from "../meta_signature";

const APP_SECRET = "segredo_de_teste_fase2";

function sign(body: Buffer, secret: string): string {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

describe("verifyMetaSignature", () => {
  test("assinatura válida — calculada com o mesmo App Secret e corpo", () => {
    const body = Buffer.from(JSON.stringify({ entry: [] }));
    const header = sign(body, APP_SECRET);
    expect(verifyMetaSignature(body, header, APP_SECRET)).toBe(true);
  });

  test("assinatura ausente — rejeitada", () => {
    const body = Buffer.from(JSON.stringify({ entry: [] }));
    expect(verifyMetaSignature(body, undefined, APP_SECRET)).toBe(false);
  });

  test("assinatura incorreta (App Secret diferente) — rejeitada", () => {
    const body = Buffer.from(JSON.stringify({ entry: [] }));
    const header = sign(body, "outro_secret_errado");
    expect(verifyMetaSignature(body, header, APP_SECRET)).toBe(false);
  });

  test("assinatura calculada sobre corpo diferente do recebido — rejeitada (prova que valida o corpo BRUTO)", () => {
    const bodyAssinado = Buffer.from(JSON.stringify({ entry: [{ a: 1 }] }));
    const bodyRecebido = Buffer.from(JSON.stringify({ entry: [{ a: 2 }] }));
    const header = sign(bodyAssinado, APP_SECRET);
    expect(verifyMetaSignature(bodyRecebido, header, APP_SECRET)).toBe(false);
  });

  test("header malformado (sem prefixo sha256=) — rejeitada sem lançar exceção", () => {
    const body = Buffer.from("{}");
    expect(verifyMetaSignature(body, "abcdef", APP_SECRET)).toBe(false);
  });

  test("header com hex de tamanho inválido — rejeitada sem lançar exceção (nunca derruba timingSafeEqual por tamanho)", () => {
    const body = Buffer.from("{}");
    expect(verifyMetaSignature(body, "sha256=abc123", APP_SECRET)).toBe(false);
  });

  test("corpo vazio — rejeitada", () => {
    expect(verifyMetaSignature(Buffer.alloc(0), sign(Buffer.alloc(0), APP_SECRET), APP_SECRET)).toBe(false);
  });

  test("App Secret vazio — rejeitada (nunca autentica com segredo ausente)", () => {
    const body = Buffer.from("{}");
    const header = sign(body, "");
    expect(verifyMetaSignature(body, header, "")).toBe(false);
  });
});

describe("verifySubscriptionChallenge (handshake GET)", () => {
  const TOKEN = "verify_token_homolog_fase2";

  test("challenge válido — mode=subscribe e verify_token correto", () => {
    expect(verifySubscriptionChallenge("subscribe", TOKEN, TOKEN)).toBe(true);
  });

  test("challenge inválido — verify_token incorreto", () => {
    expect(verifySubscriptionChallenge("subscribe", "token_errado", TOKEN)).toBe(false);
  });

  test("challenge inválido — mode diferente de 'subscribe'", () => {
    expect(verifySubscriptionChallenge("unsubscribe", TOKEN, TOKEN)).toBe(false);
  });

  test("challenge inválido — verify_token ausente", () => {
    expect(verifySubscriptionChallenge("subscribe", undefined, TOKEN)).toBe(false);
  });

  test("challenge inválido — token esperado não configurado (string vazia)", () => {
    expect(verifySubscriptionChallenge("subscribe", TOKEN, "")).toBe(false);
  });
});
