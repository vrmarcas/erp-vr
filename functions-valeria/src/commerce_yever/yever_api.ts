/**
 * commerce_yever/yever_api.ts — cliente MÍNIMO, SOMENTE LEITURA, da API oficial da Yever.
 * Doc: https://docs.yever.com.br/developers/index.html
 *
 * ATENÇÃO — duas coisas diferentes:
 *  (1) RESTRIÇÕES DESTE ADAPTADOR (implementadas e testadas aqui): só GET, só os endpoints da lista
 *      `ALLOWED_ENDPOINTS`, só o host oficial, sem seguir redirecionamentos, credencial nunca enviada a outro
 *      domínio, nunca logada, nenhuma operação de cupom/escrita existe neste código.
 *  (2) PERMISSÕES EFETIVAS DA CREDENCIAL NA YEVER: a documentação não oferece chave com escopo de leitura;
 *      uma chave da Yever pode, em tese, criar/alterar/excluir cupons pela API. Este adaptador NÃO torna a chave
 *      "somente leitura" — apenas garante que ESTE código nunca faz outra coisa. A revogação continua sendo no
 *      painel da Yever (Configurações > API).
 *
 * - O token vem SÓ do Secret Manager (env YEVER_API_TOKEN, ligado apenas à Function `valeriaYeverWebhook`).
 * - Nenhuma ferramenta de IA chama este módulo; o modelo nunca vê a credencial nem a resposta crua.
 * - Sem credencial → { available:false } (pedido fica "pendente de verificação").
 * - 429/5xx/timeout → RetryableApiError.
 */
import { parseOrder, type YeverOrder } from "./yever_payload";

/** Host e caminho base oficiais (fixos). */
export const YEVER_API_ORIGIN = "https://api.yever.com.br";
export const YEVER_API_BASE_DEFAULT = `${YEVER_API_ORIGIN}/api/v1`;

/**
 * Lista EXPLÍCITA do que este adaptador pode chamar. Qualquer outro caminho/método é recusado antes da rede.
 * Cupons, cashback, assinaturas e qualquer escrita estão FORA de propósito.
 */
export const ALLOWED_ENDPOINTS: ReadonlyArray<{ method: "GET"; path: string; params: readonly string[] }> = Object.freeze([
  Object.freeze({ method: "GET" as const, path: "/order/list", params: Object.freeze(["reference", "per_page", "page", "updated_at_inicial", "updated_at_final"]) }),
  Object.freeze({ method: "GET" as const, path: "/cart/list", params: Object.freeze(["per_page", "page", "last_step", "order_status"]) }),
]);

const TOKEN_FORMAT = /^[0-9]+\|[A-Za-z0-9]+$/; // doc: [0-9]+|[a-zA-Z0-9]+

export class RetryableApiError extends Error { constructor(msg: string) { super(msg); this.name = "RetryableApiError"; } }
export class ForbiddenRequestError extends Error { constructor(msg: string) { super(msg); this.name = "ForbiddenRequestError"; } }

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; redirect?: "manual" | "error" | "follow"; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;
export type ApiResult = { available: false; reason: string } | { available: true; order: YeverOrder | null };

/**
 * Base permitida: SEMPRE a oficial em produção/homologação. Só no emulador local (FUNCTIONS_EMULATOR=true)
 * aceita http://127.0.0.1:<porta>/api/v1 — nunca outro host, nunca https de terceiros.
 */
export function resolveBaseUrl(override: string | undefined, isEmulator: boolean): string {
  if (!override) return YEVER_API_BASE_DEFAULT;
  if (isEmulator && /^http:\/\/127\.0\.0\.1:\d{2,5}\/api\/v1$/.test(override)) return override;
  return YEVER_API_BASE_DEFAULT; // override ignorado fora do emulador ou fora do padrão
}

/** Monta a URL de uma chamada PERMITIDA; recusa qualquer outra (antes de qualquer rede). */
export function buildAllowedUrl(base: string, method: string, path: string, params: Record<string, string>): string {
  const ep = ALLOWED_ENDPOINTS.find((e) => e.method === method && e.path === path);
  if (!ep) throw new ForbiddenRequestError(`operação não permitida: ${method} ${path}`);
  for (const k of Object.keys(params)) if (!ep.params.includes(k)) throw new ForbiddenRequestError(`parâmetro não permitido: ${k}`);
  const u = new URL(base + path);
  const okHost = u.origin === YEVER_API_ORIGIN || (u.protocol === "http:" && u.hostname === "127.0.0.1");
  if (!okHost || !u.pathname.startsWith("/api/v1/")) throw new ForbiddenRequestError("destino não permitido");
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

async function getJson(url: string, token: string, f: FetchLike, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    // redirect:"manual" — um 3xx NUNCA é seguido (a credencial não viaja para outro destino).
    const r = await f(url, { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, redirect: "manual", signal: ctl.signal });
    if (r.status >= 300 && r.status < 400) return { status: r.status, body: null };
    return { status: r.status, body: r.status === 200 ? await r.json().catch(() => null) : null };
  } catch {
    throw new RetryableApiError("rede/timeout"); // mensagem fixa: nunca inclui URL com parâmetros nem cabeçalhos
  } finally { clearTimeout(timer); }
}

export async function fetchOrderByReference(reference: string, opts: { token: string | undefined | null; baseUrl?: string; isEmulator?: boolean; fetchImpl?: FetchLike; timeoutMs?: number }): Promise<ApiResult> {
  if (!opts.token) return { available: false, reason: "sem_credencial_api" };
  if (!TOKEN_FORMAT.test(opts.token)) return { available: false, reason: "credencial_formato_invalido" };
  if (!/^\d{10}$/.test(reference)) return { available: true, order: null };
  const base = resolveBaseUrl(opts.baseUrl, opts.isEmulator === true);
  const url = buildAllowedUrl(base, "GET", "/order/list", { reference, per_page: "5" });
  const f: FetchLike = opts.fetchImpl ?? ((u, init) => fetch(u, init) as unknown as ReturnType<FetchLike>);
  const r = await getJson(url, opts.token, f, opts.timeoutMs ?? 8000);
  if (r.status >= 300 && r.status < 400) return { available: false, reason: "api_redirecionou_recusado" };
  if (r.status === 401 || r.status === 403) return { available: false, reason: `api_recusou_${r.status}` };
  if (r.status === 429 || r.status >= 500) throw new RetryableApiError(`http_${r.status}`);
  if (r.status !== 200) return { available: false, reason: `api_http_${r.status}` };
  const body = r.body as { orders?: unknown[] } | null;
  const list = body && Array.isArray(body.orders) ? body.orders : null;
  if (!list) return { available: false, reason: "api_resposta_inesperada" };
  for (const raw of list) {
    if (raw && typeof raw === "object" && String((raw as Record<string, unknown>).reference) === reference) {
      return { available: true, order: parseOrder(raw as Record<string, unknown>) };
    }
  }
  return { available: true, order: null };
}

/**
 * Conciliação diária (2026-12-10): pedidos ATUALIZADOS num intervalo de datas (doc: updated_at_inicial/final, sem
 * horário), paginados (per_page ≤ 500, page ≤ 100 — limites oficiais). Só leitura; mesma trava de destino/credencial.
 */
export async function listOrdersUpdatedBetween(dataInicial: string, dataFinal: string, opts: { token: string | undefined | null; baseUrl?: string; isEmulator?: boolean; fetchImpl?: FetchLike; timeoutMs?: number; maxPaginas?: number }): Promise<{ available: false; reason: string } | { available: true; orders: YeverOrder[]; invalidos: number; paginas: number }> {
  if (!opts.token) return { available: false, reason: "sem_credencial_api" };
  if (!TOKEN_FORMAT.test(opts.token)) return { available: false, reason: "credencial_formato_invalido" };
  const DIA = /^\d{4}-\d{2}-\d{2}$/;
  if (!DIA.test(dataInicial) || !DIA.test(dataFinal) || dataInicial > dataFinal) return { available: false, reason: "periodo_invalido" };
  const base = resolveBaseUrl(opts.baseUrl, opts.isEmulator === true);
  const f: FetchLike = opts.fetchImpl ?? ((u, init) => fetch(u, init) as unknown as ReturnType<FetchLike>);
  const orders: YeverOrder[] = []; let invalidos = 0; let pagina = 1; const max = Math.min(opts.maxPaginas ?? 100, 100);
  for (;;) {
    const url = buildAllowedUrl(base, "GET", "/order/list", { updated_at_inicial: dataInicial, updated_at_final: dataFinal, per_page: "500", page: String(pagina) });
    const r = await getJson(url, opts.token, f, opts.timeoutMs ?? 15000);
    if (r.status >= 300 && r.status < 400) return { available: false, reason: "api_redirecionou_recusado" };
    if (r.status === 401 || r.status === 403) return { available: false, reason: `api_recusou_${r.status}` };
    if (r.status === 429 || r.status >= 500) throw new RetryableApiError(`http_${r.status}`);
    if (r.status !== 200) return { available: false, reason: `api_http_${r.status}` };
    const body = r.body as { orders?: unknown[]; paginate?: { current?: number; last?: number } } | null;
    if (!body || !Array.isArray(body.orders)) return { available: false, reason: "api_resposta_inesperada" };
    for (const raw of body.orders) { const o = raw && typeof raw === "object" ? parseOrder(raw as Record<string, unknown>) : null; if (o) orders.push(o); else invalidos++; }
    const last = Number(body.paginate?.last ?? pagina);
    if (pagina >= last || pagina >= max) return { available: true, orders, invalidos, paginas: pagina };
    pagina++;
  }
}
