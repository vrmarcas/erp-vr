/**
 * meta_media_client.ts — Fase 2 (2026-10-21): cliente de mídia oficial da
 * WhatsApp Cloud API.
 *
 * Fluxo oficial da Meta (2 passos, nunca 1): (1) `GET
 * https://graph.facebook.com/{API_VERSION}/{media-id}` devolve uma URL
 * TEMPORÁRIA (expira em minutos) + metadados; (2) `GET` nessa URL, com o
 * MESMO Bearer token de acesso, baixa os bytes. Protocolo oficial — NÃO
 * reaproveita `chatvolt_attachment_send.ts` (que é um protocolo
 * Chatvolt-específico de URL assinada do nosso Storage, nada a ver com o
 * fluxo de 2 passos da Meta), conforme exigido pela Fase 2.
 *
 * Usa `fetch` global (Node 22, já disponível sem dependência nova).
 */
import * as admin from "firebase-admin";
import { resolveRuntimeEnvironment } from "./environment_guard";

// Rodada "finalizar storage e revisão humana em homologação"
// (2026-10-28) — bucket PRÓPRIO, criado nesta rodada
// (erp-vrmarcas-homolog-valeria-images), nunca o bucket padrão
// .appspot.com/.firebasestorage.app (que nunca existiu neste projeto —
// confirmado via `gcloud storage buckets list`, e os domínios
// reservados do Firebase não podem ser criados por `gcloud storage
// buckets create` direto). Nome EXPLÍCITO, nunca por auto-detecção do
// Admin SDK — único jeito de garantir, sem ambiguidade, que o código
// aponta para o MESMO bucket que foi provisionado e tem a política de
// retenção aplicada. Produção nunca teve este bucket provisionado
// nesta rodada (fora da autorização) — `null` preserva o mesmo
// comportamento de falha controlada que já existia antes (nunca grava
// em nenhum bucket por engano).
export function resolveValeriaImagesBucketName(): string | null {
  return resolveRuntimeEnvironment() === "homologacao" ? "erp-vrmarcas-homolog-valeria-images" : null;
}

/** Único ponto de resolução do bucket de imagens — reaproveitado por todo este módulo e por meta_image_intake.ts, nunca um `admin.storage().bucket()` solto espalhado pelo código. */
export function valeriaImagesBucket(): ReturnType<ReturnType<typeof admin.storage>["bucket"]> {
  const name = resolveValeriaImagesBucketName();
  return name ? admin.storage().bucket(name) : admin.storage().bucket();
}

export const META_API_VERSION = "v21.0";
export const META_GRAPH_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

/** Teto conservador — WhatsApp Cloud API documenta limites por tipo (ex.: 16MB áudio, 100MB doc); usamos um teto único conservador nesta fase e revisamos por tipo quando o cérebro real for integrado. */
export const MAX_MEDIA_BYTES = 16 * 1024 * 1024; // 16 MiB

export type MetaMediaError =
  | "MEDIA_NOT_FOUND"
  | "MEDIA_AUTH_REJECTED"
  | "MEDIA_DOWNLOAD_FAILED"
  | "MEDIA_TOO_LARGE"
  | "MEDIA_UNSUPPORTED_TYPE"
  | "MEDIA_TIMEOUT"
  | "MEDIA_NETWORK_ERROR";

export interface MetaMediaUrlResult {
  ok: boolean;
  url: string | null;
  mimeType: string | null;
  sha256: string | null;
  fileSizeBytes: number | null;
  erro: MetaMediaError | null;
}

const SUPPORTED_MIME_PREFIXES = ["image/", "audio/", "video/", "application/pdf", "text/plain", "application/msword", "application/vnd."];

function isSupportedMime(mime: string | null): boolean {
  if (!mime) return false;
  return SUPPORTED_MIME_PREFIXES.some((p) => mime.startsWith(p));
}

/** Passo 1 — resolve o `media_id` para uma URL temporária + metadados. */
export async function getMediaUrl(mediaId: string, accessToken: string, timeoutMs = 10_000): Promise<MetaMediaUrlResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${META_GRAPH_BASE}/${encodeURIComponent(mediaId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 401 || res.status === 403) {
      return { ok: false, url: null, mimeType: null, sha256: null, fileSizeBytes: null, erro: "MEDIA_AUTH_REJECTED" };
    }
    if (res.status === 404) {
      return { ok: false, url: null, mimeType: null, sha256: null, fileSizeBytes: null, erro: "MEDIA_NOT_FOUND" };
    }
    if (!res.ok) {
      return { ok: false, url: null, mimeType: null, sha256: null, fileSizeBytes: null, erro: "MEDIA_DOWNLOAD_FAILED" };
    }

    const body = (await res.json()) as Record<string, unknown>;
    const mimeType = typeof body.mime_type === "string" ? body.mime_type : null;
    const fileSizeBytes = typeof body.file_size === "number" ? body.file_size : null;
    const url = typeof body.url === "string" ? body.url : null;

    if (!url) {
      return { ok: false, url: null, mimeType, sha256: null, fileSizeBytes, erro: "MEDIA_DOWNLOAD_FAILED" };
    }
    if (!isSupportedMime(mimeType)) {
      return { ok: false, url: null, mimeType, sha256: null, fileSizeBytes, erro: "MEDIA_UNSUPPORTED_TYPE" };
    }
    if (fileSizeBytes !== null && fileSizeBytes > MAX_MEDIA_BYTES) {
      return { ok: false, url: null, mimeType, sha256: null, fileSizeBytes, erro: "MEDIA_TOO_LARGE" };
    }

    return {
      ok: true,
      url,
      mimeType,
      sha256: typeof body.sha256 === "string" ? body.sha256 : null,
      fileSizeBytes,
      erro: null,
    };
  } catch (e) {
    clearTimeout(timer);
    const isAbort = (e as Error)?.name === "AbortError";
    return { ok: false, url: null, mimeType: null, sha256: null, fileSizeBytes: null, erro: isAbort ? "MEDIA_TIMEOUT" : "MEDIA_NETWORK_ERROR" };
  }
}

export interface MetaMediaDownloadResult {
  ok: boolean;
  buffer: Buffer | null;
  erro: MetaMediaError | null;
}

/** Passo 2 — baixa os bytes da URL temporária. Nunca baixa além de MAX_MEDIA_BYTES (checa Content-Length antes de ler o corpo inteiro quando o header está presente). */
export async function downloadMediaBytes(url: string, accessToken: string, timeoutMs = 15_000): Promise<MetaMediaDownloadResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) return { ok: false, buffer: null, erro: "MEDIA_DOWNLOAD_FAILED" };

    const declaredLength = Number(res.headers.get("content-length") ?? "0");
    if (declaredLength > MAX_MEDIA_BYTES) return { ok: false, buffer: null, erro: "MEDIA_TOO_LARGE" };

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > MAX_MEDIA_BYTES) return { ok: false, buffer: null, erro: "MEDIA_TOO_LARGE" };

    return { ok: true, buffer: Buffer.from(arrayBuf), erro: null };
  } catch (e) {
    clearTimeout(timer);
    const isAbort = (e as Error)?.name === "AbortError";
    return { ok: false, buffer: null, erro: isAbort ? "MEDIA_TIMEOUT" : "MEDIA_NETWORK_ERROR" };
  }
}

/**
 * Armazenamento privado — Admin SDK apenas, bucket NUNCA tornado público
 * (mesmo princípio de `chatvolt_attachment_send.ts::uploadFileAndSign`,
 * mas path/coleção própria da homologação Meta). URL assinada só é gerada
 * sob demanda, com TTL curto, nunca persistida como pública.
 */
export async function storeMediaPrivately(buffer: Buffer, destPath: string, contentType: string | null): Promise<{ storagePath: string }> {
  const bucket = valeriaImagesBucket();
  const file = bucket.file(destPath);
  await file.save(buffer, { resumable: false, contentType: contentType ?? "application/octet-stream" });
  return { storagePath: destPath };
}

export async function signPrivateMediaUrl(storagePath: string, ttlMs: number): Promise<string> {
  const bucket = valeriaImagesBucket();
  const [url] = await bucket.file(storagePath).getSignedUrl({ action: "read", expires: Date.now() + ttlMs });
  return url;
}
