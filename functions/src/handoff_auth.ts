/**
 * handoff_auth.ts — Fase 5 (2026-12-11): credencial PRÓPRIA do pedido de atendimento humano
 * (`atdSolicitarHumanoValeria`), separada da ponte do ERP (`ERP_BRIDGE_SECRET`) e do legado do ChatVolt
 * (`erp_vr/valeria_config`).
 *
 * Migração gradual e reversível:
 *  - etapa atual: aceita a credencial nova (Secret Manager `VALERIA_HANDOFF_SECRET`) OU a legada, e registra
 *    em log QUAL caminho foi usado (nunca o valor), para provar quando ninguém mais usa a legada;
 *  - etapa futura (só com autorização): remover a aceitação da legada e revogá-la.
 * Fail-closed: sem nenhuma credencial configurada, recusa.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { timingSafeEqual } from "crypto";
import { legadoAceito } from "./legacy_secret_policy";

export const HANDOFF_SECRET_NAME = "VALERIA_HANDOFF_SECRET";

function iguais(a: string, b: string): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function legado(): Promise<string> {
  const doc = await admin.firestore().collection("erp_vr").doc("valeria_config").get();
  const raw = doc.exists ? doc.data()?.data : null;
  if (!raw) return "";
  try { return (JSON.parse(raw) as { secret?: string }).secret || ""; } catch { return ""; }
}

/** Decide o caminho de autenticação (puro, testável). */
export function caminhoHandoff(token: string, novo: string, antigo: string): "handoff" | "legado" | "negado" | "sem_credencial" {
  if (!novo && !antigo) return "sem_credencial";
  if (iguais(token, novo)) return "handoff";
  if (iguais(token, antigo)) return "legado";
  return "negado";
}

export async function checkHandoffAuth(req: functions.https.Request, res: functions.Response): Promise<boolean> {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) { res.status(401).json({ ok: false, error: "Authorization header ausente" }); return false; }
  const c = caminhoHandoff(token, process.env[HANDOFF_SECRET_NAME] || "", (await legadoAceito()) ? await legado() : "");
  if (c === "sem_credencial") { res.status(500).json({ ok: false, error: "Nenhuma credencial configurada." }); return false; }
  if (c === "negado") { res.status(401).json({ ok: false, error: "Token inválido" }); return false; }
  console.log(`[auth] atdSolicitarHumanoValeria via=${c}`); // caminho usado, NUNCA o valor
  return true;
}
