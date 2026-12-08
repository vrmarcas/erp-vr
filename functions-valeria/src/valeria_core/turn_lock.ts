/**
 * valeria_core/turn_lock.ts — ValerIA Core (2026-12-08).
 *
 * Lock por conversa com token de posse (fencing), generalizado de
 * `meta_idempotency.ts::acquireBrainTurnLock/releaseBrainTurnLock` (branch
 * Meta @ c7d39a2) — mesmo algoritmo, coleção parametrizável por canal para
 * nunca misturar locks de canais diferentes. Duas mensagens quase
 * simultâneas da MESMA conversa nunca disparam duas chamadas de IA.
 */
import * as admin from "firebase-admin";
import * as crypto from "crypto";

export const TURN_LOCK_STALE_MS = 60_000;

export type TurnLockResult = { acquired: true; token: string } | { acquired: false; reason: "ALREADY_PROCESSING" };

function sanitizeDocId(key: string): string {
  return key.replace(/[^A-Za-z0-9_\-.]/g, "_").slice(0, 400);
}

export async function acquireTurnLock(collection: string, conversationKey: string, now = Date.now()): Promise<TurnLockResult> {
  const db = admin.firestore();
  const ref = db.collection(collection).doc(sanitizeDocId(conversationKey));
  const token = crypto.randomUUID();
  try {
    await ref.create({ conversationKey, acquiredAt: now, token });
    return { acquired: true, token };
  } catch {
    return db.runTransaction(async (tx): Promise<TurnLockResult> => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        tx.set(ref, { conversationKey, acquiredAt: now, token });
        return { acquired: true, token };
      }
      const data = snap.data() as { acquiredAt?: number } | undefined;
      if (data?.acquiredAt !== undefined && now - data.acquiredAt > TURN_LOCK_STALE_MS) {
        tx.set(ref, { conversationKey, acquiredAt: now, token });
        return { acquired: true, token };
      }
      return { acquired: false, reason: "ALREADY_PROCESSING" };
    });
  }
}

export async function releaseTurnLock(collection: string, conversationKey: string, token: string): Promise<{ released: boolean }> {
  const db = admin.firestore();
  const ref = db.collection(collection).doc(sanitizeDocId(conversationKey));
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { released: false };
      if ((snap.data() as { token?: string } | undefined)?.token !== token) return { released: false };
      tx.delete(ref);
      return { released: true };
    });
  } catch (e) {
    console.error("[valeria_core/turn_lock] release falhou:", (e as Error).message);
    return { released: false };
  }
}
