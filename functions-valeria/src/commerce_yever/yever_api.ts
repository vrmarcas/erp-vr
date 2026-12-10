/**
 * commerce_yever/yever_api.ts — consulta AUTENTICADA e SOMENTE LEITURA à API oficial da Yever.
 * Doc: GET https://api.yever.com.br/api/v1/order/list?reference=<10 dígitos>   Header: Authorization: Bearer <token>
 *
 * - Só usa o endpoint documentado de LISTAGEM de pedidos (nenhum endpoint de escrita é chamado por este código).
 * - O token vem do Secret Manager (env YEVER_API_TOKEN, ligado à Function por `secrets`), nunca de arquivo/log.
 * - Sem credencial → { available:false } e o pedido fica "pendente de verificação" (não entra em receita).
 * - 429/5xx/timeout → erro "retryable" (o webhook responde 5xx e a Yever reenvia; ou a reconciliação tenta depois).
 */
import { parseOrder, type YeverOrder } from "./yever_payload";

export const YEVER_API_BASE_DEFAULT = "https://api.yever.com.br/api/v1";
const TOKEN_FORMAT = /^[0-9]+\|[A-Za-z0-9]+$/; // doc: [0-9]+|[a-zA-Z0-9]+

export class RetryableApiError extends Error { constructor(msg: string) { super(msg); this.name = "RetryableApiError"; } }

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

export type ApiResult = { available: false; reason: string } | { available: true; order: YeverOrder | null };

export async function fetchOrderByReference(reference: string, opts: { token: string | undefined | null; baseUrl?: string; fetchImpl?: FetchLike; timeoutMs?: number }): Promise<ApiResult> {
  if (!opts.token) return { available: false, reason: "sem_credencial_api" };
  if (!TOKEN_FORMAT.test(opts.token)) return { available: false, reason: "credencial_formato_invalido" };
  if (!/^\d{10}$/.test(reference)) return { available: true, order: null };
  const base = (opts.baseUrl || YEVER_API_BASE_DEFAULT).replace(/\/+$/, "");
  const f: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init) as unknown as ReturnType<FetchLike>);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 8000);
  let r: { status: number; json(): Promise<unknown> };
  try {
    r = await f(`${base}/order/list?reference=${encodeURIComponent(reference)}&per_page=5`, { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${opts.token}` }, signal: ctl.signal });
  } catch {
    throw new RetryableApiError("rede/timeout");
  } finally { clearTimeout(timer); }
  if (r.status === 401 || r.status === 403) return { available: false, reason: `api_recusou_${r.status}` };
  if (r.status === 429 || r.status >= 500) throw new RetryableApiError(`http_${r.status}`);
  if (r.status !== 200) return { available: false, reason: `api_http_${r.status}` };
  const body = (await r.json().catch(() => null)) as { orders?: unknown[] } | null;
  const list = body && Array.isArray(body.orders) ? body.orders : null;
  if (!list) return { available: false, reason: "api_resposta_inesperada" };
  // O filtro `reference` é exato pela doc; ainda assim exigimos igualdade (defesa).
  for (const raw of list) {
    if (raw && typeof raw === "object" && String((raw as Record<string, unknown>).reference) === reference) {
      const order = parseOrder(raw as Record<string, unknown>);
      return { available: true, order };
    }
  }
  return { available: true, order: null };
}
