/**
 * meta_signature.ts — Fase 2 (2026-10-21): verificação criptográfica oficial
 * do webhook da Meta (`X-Hub-Signature-256`).
 *
 * A Meta assina o CORPO BRUTO (bytes exatos, antes de qualquer parse JSON)
 * com HMAC-SHA256 usando o App Secret do app Meta for Developers. O verify
 * token de configuração (usado só no GET de assinatura inicial, ver
 * meta_webhook.ts) NUNCA deve ser tratado como autenticação dos POSTs —
 * qualquer um que descobrisse a URL do webhook poderia enviar POSTs
 * forjados sem essa checagem. Esta função é o único mecanismo de
 * autenticação real dos eventos recebidos.
 *
 * Requisito explícito da Fase 2: nunca logar o App Secret nem o header de
 * assinatura recebido — só o resultado booleano da verificação.
 */
import * as crypto from "crypto";

const SIGNATURE_PREFIX = "sha256=";

/**
 * `rawBody` precisa ser o Buffer exato recebido na requisição — nunca um
 * `JSON.stringify(req.body)` reconstruído (reordenação de chaves ou
 * diferenças de espaçamento quebrariam a assinatura). Firebase Functions
 * Gen 1 (`functions.https.onRequest`) já popula `req.rawBody`.
 */
export function verifyMetaSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | string[] | undefined,
  appSecret: string
): boolean {
  if (!rawBody || rawBody.length === 0) return false;
  if (!appSecret) return false;
  if (!signatureHeader) return false;

  const header = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (typeof header !== "string" || !header.startsWith(SIGNATURE_PREFIX)) return false;

  const receivedHex = header.slice(SIGNATURE_PREFIX.length).trim();
  // Hex de SHA-256 tem sempre 64 chars — rejeita cedo qualquer coisa malformada,
  // sem nunca chegar a construir um Buffer de tamanho incompatível para a comparação.
  if (!/^[0-9a-f]{64}$/i.test(receivedHex)) return false;

  const expectedHex = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");

  // timingSafeEqual exige buffers do MESMO tamanho — já garantido pelo regex acima
  // (ambos sempre 64 chars hex = 32 bytes), então nunca lança por tamanho diferente.
  const receivedBuf = Buffer.from(receivedHex.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  try {
    return crypto.timingSafeEqual(receivedBuf, expectedBuf);
  } catch {
    // Defesa extra — nunca deixar uma exceção de comparação virar um 500 não tratado.
    return false;
  }
}

/**
 * Verificação do GET de assinatura inicial do webhook (handshake de
 * configuração, distinto da assinatura HMAC dos POSTs). Decisão pura.
 */
export function verifySubscriptionChallenge(
  mode: string | undefined,
  verifyToken: string | undefined,
  expectedVerifyToken: string
): boolean {
  if (!expectedVerifyToken) return false;
  if (mode !== "subscribe") return false;
  if (typeof verifyToken !== "string") return false;
  // Comparação timing-safe mesmo aqui — o verify token também é um segredo de configuração.
  const a = Buffer.from(verifyToken);
  const b = Buffer.from(expectedVerifyToken);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
