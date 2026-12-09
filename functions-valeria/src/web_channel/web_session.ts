/**
 * web_channel/web_session.ts — sessão do visitante do site + rate limiting.
 *
 * Identidade do visitante = token aleatório de 256 bits gerado pelo
 * SERVIDOR (`vws_…`). O servidor guarda só o SHA-256 do token; o
 * `atendimentoId` é gerado pelo servidor e guardado na sessão — o
 * navegador NUNCA envia nem escolhe `atendimentoId`, papel ou permissão.
 * Sem token válido não há leitura nem escrita de conversa alguma
 * (isolamento real entre visitantes; sessão alheia = 401).
 *
 * IP: só um hash diário (salgado com o dia) é gravado, para rate limit —
 * nunca o IP em claro (minimização de dados pessoais).
 */
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { budgetDayKey } from "../valeria_core/channel_budget_guard";

export const WEB_SESSIONS_COL = "valeria_web_sessions";
export const WEB_RATE_COL = "valeria_web_ratelimits";

export interface WebSession {
  sessionHash: string;
  atendimentoId: string;
  createdAt: number;
  expiresAt: number;
  lastMessageAt: number | null;
  dayKey: string;
  messagesToday: number;
  marca: "vitre";
  channel: "site";
  /** Gravado só na criação, a partir de credencial de teste verificada no servidor. Nunca muda depois. */
  isTeste?: boolean;
  revoked?: boolean;
}

const TOKEN_RE = /^vws_[A-Za-z0-9_-]{43}$/;

export function newSessionToken(): string {
  return "vws_" + crypto.randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

export function hashIp(ip: string, now = Date.now()): string {
  return crypto.createHash("sha256").update(`vitre-web|${budgetDayKey(now)}|${ip}`).digest("hex").slice(0, 32);
}

/**
 * true somente se a credencial apresentada confere com o hash configurado
 * (comparação em tempo constante). Sem hash configurado ou sem header => false.
 */
export function isVerifiedTestKey(presented: unknown, testKeyHash: string | null): boolean {
  if (!testKeyHash || typeof presented !== "string" || presented.length < 24 || presented.length > 200) return false;
  const a = Buffer.from(crypto.createHash("sha256").update(presented).digest("hex"));
  const b = Buffer.from(testKeyHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function createSession(ttlHours: number, now = Date.now(), isTeste = false): Promise<{ token: string; session: WebSession }> {
  const token = newSessionToken();
  const sessionHash = hashToken(token);
  const session: WebSession = {
    sessionHash,
    atendimentoId: `web_vitre_${crypto.randomUUID().replace(/-/g, "")}`,
    createdAt: now,
    expiresAt: now + ttlHours * 3600_000,
    lastMessageAt: null,
    dayKey: budgetDayKey(now),
    messagesToday: 0,
    marca: "vitre",
    channel: "site",
    isTeste: isTeste === true,
  };
  await admin.firestore().collection(WEB_SESSIONS_COL).doc(sessionHash).create(session);
  return { token, session };
}

/** Resolve a sessão a partir do token do visitante. `null` = inválida/expirada (o chamador responde 401). */
export async function resolveSession(token: unknown, now = Date.now()): Promise<WebSession | null> {
  if (!isWellFormedToken(token)) return null;
  const snap = await admin.firestore().collection(WEB_SESSIONS_COL).doc(hashToken(token)).get();
  if (!snap.exists) return null;
  const s = snap.data() as WebSession;
  if (!s || s.expiresAt <= now || s.revoked === true) return null;
  return s;
}

export type SessionMessageGate =
  | { ok: true }
  | { ok: false; reason: "TOO_FAST" | "SESSION_DAILY_LIMIT" };

/**
 * Reserva atômica de UMA mensagem na sessão (intervalo mínimo + teto
 * diário). Transação: duas abas disparando ao mesmo tempo nunca passam
 * juntas pelo intervalo mínimo.
 */
export async function gateSessionMessage(sessionHash: string, limits: { minIntervalMs: number; maxPerDay: number }, now = Date.now()): Promise<SessionMessageGate> {
  const db = admin.firestore();
  const ref = db.collection(WEB_SESSIONS_COL).doc(sessionHash);
  return db.runTransaction(async (tx): Promise<SessionMessageGate> => {
    const snap = await tx.get(ref);
    const s = snap.data() as WebSession;
    const day = budgetDayKey(now);
    const count = s.dayKey === day ? s.messagesToday : 0;
    if (s.lastMessageAt && now - s.lastMessageAt < limits.minIntervalMs) return { ok: false, reason: "TOO_FAST" };
    if (count >= limits.maxPerDay) return { ok: false, reason: "SESSION_DAILY_LIMIT" };
    tx.update(ref, { lastMessageAt: now, dayKey: day, messagesToday: count + 1 });
    return { ok: true };
  });
}

/** Contador de janela fixa (transacional). `true` = dentro do limite (e já contabilizado). */
export async function hitRateLimit(key: string, windowMs: number, max: number, now = Date.now()): Promise<boolean> {
  const db = admin.firestore();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const ref = db.collection(WEB_RATE_COL).doc(`${key}__${windowStart}`.replace(/[^A-Za-z0-9_\-.]/g, "_"));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = snap.exists ? ((snap.data() as { count?: number }).count ?? 0) : 0;
    if (count >= max) return false;
    tx.set(ref, { key, windowStart, count: count + 1, expiresAt: windowStart + windowMs * 2 }, { merge: true });
    return true;
  });
}
