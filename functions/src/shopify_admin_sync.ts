/**
 * shopify_admin_sync.ts — Correção P0 (2026-12-08): token Admin da Shopify
 * fora do navegador.
 *
 * ANTES: o ERP guardava `{url, token}` em `erp_vr/shopify_cfg` (legível e
 * gravável por qualquer perfil Comercial/Admin/Master pelas Rules) e
 * chamava `https://{loja}.myshopify.com/admin/api/.../customers.json`
 * DIRETO do navegador com o header `X-Shopify-Access-Token`.
 *
 * AGORA: o navegador chama este callable autenticado. O token vive só no
 * Secret Manager (`SHOPIFY_ADMIN_API_TOKEN`), o domínio da loja em
 * `SHOPIFY_STORE_DOMAIN` (secret também, para não depender de config
 * pública). Escopo mínimo necessário do token: `read_customers` (nada de
 * escrita, nada de pedidos/produtos). O callable devolve só os campos que
 * a tela Site Leads já usava — nunca o token, nunca o payload bruto.
 *
 * Sem os secrets configurados o callable responde `failed-precondition`
 * (fail-closed) — nunca cai de volta para um token salvo no Firestore.
 */
import * as functions from "firebase-functions";
import axios from "axios";
import { getCallerVerificado, requireRole, writeAudit } from "./auth_helper";

export const SHOPIFY_ADMIN_API_VERSION = "2026-10";
const MAX_PAGES = 20;

export interface ShopifyCustomerLead {
  shopifyId: string;
  nome: string;
  email: string;
  tel: string;
  cidade: string;
  dataCad: string;
  qtdPedidos: number;
  totalPedidos: number;
  origem: "compra" | "cadastro";
}

export function normalizeStoreDomain(raw: string | undefined): string | null {
  const d = String(raw || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(d) ? d : null;
}

export function mapCustomer(c: Record<string, unknown>): ShopifyCustomerLead {
  const addr = (c.default_address ?? {}) as Record<string, unknown>;
  const orders = Number(c.orders_count ?? 0) || 0;
  return {
    shopifyId: String(c.id),
    nome: `${String(c.first_name ?? "")} ${String(c.last_name ?? "")}`.trim(),
    email: String(c.email ?? ""),
    tel: String(c.phone ?? ""),
    cidade: String(addr.city ?? ""),
    dataCad: String(c.created_at ?? new Date().toISOString()),
    qtdPedidos: orders,
    totalPedidos: parseFloat(String(c.total_spent ?? "0")) || 0,
    origem: orders > 0 ? "compra" : "cadastro",
  };
}

/** Extrai o `page_info` do próximo link do header `Link` (paginação por cursor da Admin REST API). */
export function nextPageInfo(linkHeader: string | undefined): string | null {
  if (!linkHeader) return null;
  const m = linkHeader.split(",").find((p) => /rel="next"/.test(p))?.match(/page_info=([^&>]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export const shopifySincronizarClientes = functions
  .runWith({ secrets: ["SHOPIFY_ADMIN_API_TOKEN", "SHOPIFY_STORE_DOMAIN"], timeoutSeconds: 120 })
  .https.onCall(async (_data, context) => {
    const caller = await getCallerVerificado(context);
    requireRole(caller, ["comercial"], "sincronizar clientes da Shopify");

    const token = process.env.SHOPIFY_ADMIN_API_TOKEN;
    const domain = normalizeStoreDomain(process.env.SHOPIFY_STORE_DOMAIN);
    if (!token || !domain) {
      throw new functions.https.HttpsError("failed-precondition", "Integração Shopify ainda não configurada no servidor.");
    }

    const leads: ShopifyCustomerLead[] = [];
    let pageInfo: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const url: string = pageInfo
        ? `https://${domain}/admin/api/${SHOPIFY_ADMIN_API_VERSION}/customers.json?limit=250&page_info=${encodeURIComponent(pageInfo)}`
        : `https://${domain}/admin/api/${SHOPIFY_ADMIN_API_VERSION}/customers.json?limit=250`;
      let resp;
      try {
        resp = await axios.get(url, { headers: { "X-Shopify-Access-Token": token, Accept: "application/json" }, timeout: 20_000 });
      } catch (e) {
        const status = (e as { response?: { status?: number } }).response?.status;
        // Nunca repassa corpo/headers da Shopify ao cliente.
        console.error("[shopifySincronizarClientes] Shopify respondeu erro:", status ?? (e as Error).message);
        throw new functions.https.HttpsError("unavailable", status === 401 || status === 403 ? "Credencial da Shopify recusada — verifique a configuração no servidor." : "Shopify indisponível no momento.");
      }
      const customers = Array.isArray(resp.data?.customers) ? (resp.data.customers as Record<string, unknown>[]) : [];
      customers.forEach((c) => leads.push(mapCustomer(c)));
      pageInfo = nextPageInfo(resp.headers?.link as string | undefined);
      if (!pageInfo) break;
    }
    await writeAudit("erp_audit_server", "shopify_sync_clientes", caller.uid, caller.role, { total: leads.length });
    return { ok: true, total: leads.length, leads };
  });
