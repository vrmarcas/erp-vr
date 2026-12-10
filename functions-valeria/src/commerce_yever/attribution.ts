/**
 * commerce_yever/attribution.ts — atribuição comercial (PURO, determinístico, sem IA).
 *
 * Níveis (só "confirmada" alimenta indicadores financeiros oficiais):
 *  - confirmada     : ligação determinística comprovada entre a conversa e o pedido PAGO.
 *      · camada 1 "item_tag"     — o item pago traz a marca `_valeria` (= prefixo do hash da sessão, nunca o token).
 *      · camada 2 "journey_cart" — o hash do token do carrinho Shopify registrado no clique "Finalizar compra" do chat
 *                                   é igual ao identificador de carrinho trazido pelo pedido (SÓ quando a Yever
 *                                   comprovar que expõe esse identificador; até lá o adaptador devolve null).
 *  - possivel       : só indícios (ex.: mesmo ga_client_id) — registrado, NUNCA contabilizado como receita.
 *  - nao_atribuida  : nenhuma ligação confiável.
 *
 * Janela: a interação da ValerIA (adição/clique) deve ocorrer ANTES da criação do pedido e no máximo
 * ATTRIBUTION_WINDOW_DAYS antes dela. Conversas de teste nunca atribuem. Coincidência de produto/valor/horário
 * não é critério.
 */
import type { OrderDoc } from "./yever_state";

export const ATTRIBUTION_WINDOW_DAYS = 7;
export const GA_INDICIO_HABILITADO = false as const;
const WINDOW_MS = ATTRIBUTION_WINDOW_DAYS * 86400_000;

export type Nivel = "confirmada" | "possivel" | "nao_atribuida";
export type Mecanismo = "item_tag" | "journey_cart" | "ga_cookie" | null;

export interface AtendimentoRef { atendimentoId: string; isTeste: boolean }
/** Interação comercial da ValerIA registrada (evento do chat). */
export interface Interacao { atendimentoId: string; isTeste: boolean; type: "cart_add" | "checkout_click"; createdAtMs: number; cartTokenHash?: string | null; gaClientIdHash?: string | null; variantId?: string | null }

export interface AttributionInput {
  order: OrderDoc;
  /** marca `_valeria` → atendimento (resolvido por prefixo de webSessionHash). */
  tagOwners: Record<string, AtendimentoRef | null>;
  /** identificador de carrinho do pedido (hash), via adaptador; null enquanto não comprovado. */
  orderCartTokenHash: string | null;
  /** interações do chat candidatas (do mesmo carrinho ou do mesmo ga hash), já buscadas pelo chamador. */
  interacoes: Interacao[];
  /** camadas habilitadas pelas flags */
  enabled: { item: boolean; journey: boolean };
}

export interface AttributionResult {
  nivel: Nivel;
  mecanismo: Mecanismo;
  atendimentoId: string | null;
  /** soma (centavos) das linhas com a marca da ValerIA — valor de produto, sem frete. */
  taggedItemsCents: number;
  itensComMarca: number;
  janelaDias: number;
  motivo: string;
}

const inWindow = (t: number, orderAt: number) => t <= orderAt && orderAt - t <= WINDOW_MS;

export function attributeOrder(inp: AttributionInput): AttributionResult {
  const o = inp.order;
  const base = { janelaDias: ATTRIBUTION_WINDOW_DAYS, taggedItemsCents: 0, itensComMarca: 0 };
  if (!o.everPaid || o.verification.state !== "confirmado") return { ...base, nivel: "nao_atribuida", mecanismo: null, atendimentoId: null, motivo: "pagamento_nao_confirmado" };
  const orderAt = o.createdAtYever ?? o.paidAtMs ?? 0;

  // Camada 1 — marca no item pago.
  if (inp.enabled.item) {
    const porAtd = new Map<string, { cents: number; n: number }>();
    for (const it of o.items) {
      for (const tag of it.valeriaTags) {
        const owner = inp.tagOwners[tag];
        if (!owner || owner.isTeste) continue;
        const temInteracao = inp.interacoes.some((x) => x.atendimentoId === owner.atendimentoId && !x.isTeste && inWindow(x.createdAtMs, orderAt));
        if (!temInteracao) continue;
        const acc = porAtd.get(owner.atendimentoId) ?? { cents: 0, n: 0 };
        acc.cents += it.lineCents; acc.n += it.quantity;
        porAtd.set(owner.atendimentoId, acc);
        break; // uma linha conta uma vez
      }
    }
    if (porAtd.size) {
      // Mais de uma conversa marcou itens do mesmo pedido: atribui à de maior valor (determinístico; empate → id).
      const [atd, acc] = [...porAtd.entries()].sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0]))[0];
      return { ...base, nivel: "confirmada", mecanismo: "item_tag", atendimentoId: atd, taggedItemsCents: acc.cents, itensComMarca: acc.n, motivo: "marca_no_item_pago" };
    }
  }

  // Camada 2 — mesmo carrinho (identificador técnico), clique no chat dentro da janela.
  if (inp.enabled.journey && inp.orderCartTokenHash) {
    const hit = inp.interacoes
      .filter((x) => x.type === "checkout_click" && !x.isTeste && x.cartTokenHash && x.cartTokenHash === inp.orderCartTokenHash && inWindow(x.createdAtMs, orderAt))
      .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
    if (hit) return { ...base, nivel: "confirmada", mecanismo: "journey_cart", atendimentoId: hit.atendimentoId, motivo: "mesmo_carrinho_clique_no_chat" };
  }

  // Indício por cookie de analytics: DESATIVADO (2026-12-10 — sem atribuição probabilística). Mantido só para documentar.
  if (GA_INDICIO_HABILITADO && o.gaClientIdHash) {
    const hint = inp.interacoes
      .filter((x) => !x.isTeste && x.gaClientIdHash && x.gaClientIdHash === o.gaClientIdHash && inWindow(x.createdAtMs, orderAt))
      .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
    if (hint) return { ...base, nivel: "possivel", mecanismo: "ga_cookie", atendimentoId: hint.atendimentoId, motivo: "apenas_cookie_analytics_coincide" };
  }
  return { ...base, nivel: "nao_atribuida", mecanismo: null, atendimentoId: null, motivo: "sem_ligacao_confiavel" };
}

/**
 * Venda recuperada: pedido PAGO ligado a um carrinho abandonado (cart_reference da Yever).
 *  - "valeria": houve ação de retomada rastreável da ValerIA antes do pedido E a atribuição é confirmada.
 *  - "nativa_ou_espontanea": abandono seguido de compra sem ação rastreável da ValerIA (régua da Yever, retorno
 *    espontâneo…) — NÃO é creditada à ValerIA.
 */
export function classifyRecovery(order: OrderDoc, abandoned: { reference: string; abandonedAtMs: number | null } | null, valeriaRecoveryActionAtMs: number | null, attribution: AttributionResult): { tipo: "valeria" | "nativa_ou_espontanea"; cartReference: string } | null {
  if (!abandoned || !order.everPaid || order.cartReference !== abandoned.reference) return null;
  const orderAt = order.createdAtYever ?? order.paidAtMs ?? 0;
  // Revisão 2026-12-10 (doc oficial): só é recuperação se o pedido nasceu DEPOIS do abandono (pedido anterior ao
  // abandono do mesmo carrinho não é venda recuperada).
  if (abandoned.abandonedAtMs != null && orderAt && orderAt < abandoned.abandonedAtMs) return null;
  const valeria = attribution.nivel === "confirmada" && valeriaRecoveryActionAtMs != null && valeriaRecoveryActionAtMs <= orderAt
    && (abandoned.abandonedAtMs == null || valeriaRecoveryActionAtMs >= abandoned.abandonedAtMs);
  return { tipo: valeria ? "valeria" : "nativa_ou_espontanea", cartReference: abandoned.reference };
}
