/**
 * Fixtures SINTÉTICAS da Yever (formato da doc oficial; nenhum dado real). Nomes/documentos/telefones são fictícios
 * e servem justamente para provar que NÃO são persistidos.
 */
export const TOKEN_OK = "A".repeat(32) + "b".repeat(32); // 64 alfanuméricos (formato documentado)
export const TOKEN_BAD = "Z".repeat(64);
export const API_TOKEN_FAKE = "999|fakeApiTokenParaTestesSomente";

let seq = 0;
export const uuid = () => {
  seq++;
  const h = seq.toString(16).padStart(12, "0");
  return `d3fb385e-5f15-4415-b401-${h}`;
};

export function orderPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    token: TOKEN_OK,
    event_type: "order_created",
    event_id: uuid(),
    reference: "1234567890",
    cart_reference: "41413750-c68f-46f0-ae42-a8f3ad9e4859",
    customer: { name: "Cliente Ficticio", email: "ficticio@example.invalid", phone: "+5511900000000", type: "F", document: "00000000000", birthday: null },
    status: "pending_payment",
    products: [
      { product_id: 111111, product_title: "Produto Teste A", variant_id: 222222222, variant_title: "17X8X24", quantity: 2, price: 165.0, price_cost: 50, image_url: "https://images.example.invalid/a.jpg", is_order_bump: 0 },
      { product_id: 333333, product_title: "Produto Teste B", variant_id: 444444444, variant_title: null, quantity: 1, price: 13.0, price_cost: 5, image_url: null, is_order_bump: 0 },
    ],
    shipping_address: { name: "Cliente Ficticio", phone: "+5511900000000", address1: "Rua Ficticia, 1", address2: "Bairro", city: "Cidade", province_code: "SP", country: "Brazil", country_code: "BR", zip: "00000000" },
    tracking: { code: null, courier: null },
    coupon_code: null,
    currency: "BRL",
    price_initial: 366.0,
    price_subtotal: 343.0,
    price_shipment: 23.0,
    price_coupon_discount: 0,
    price_shipment_discount: 0,
    price_offer_discount: 0,
    price_bxgy_discount: 0,
    price_payment_discount: 17.15,
    price_total: 348.85,
    price_client_final: 348.85,
    payment_method: "pix",
    billet_code: null, billet_url: null,
    pix_code: "00020126-FAKE-PIX", pix_url: "https://example.invalid/pix.png",
    checkout_url: "https://seguro.example.invalid/checkout/products?product_id[0]=1&quantity[0]=1",
    payment_url: "https://seguro.example.invalid/checkout/pix/1234567890",
    is_upsell: 0,
    installments: 1,
    created_at: "2026-12-10 10:00:00",
    updated_at: "2026-12-10 10:00:00",
    utms: { source: "teste", campaign: "campanha_teste", medium: null, content: null, term: null },
    marketing_tracking: { ga_client_id: "1689632475.1712345678", fbp: "fb.1.1.1" },
    price_client: { client: 330.0, yever_base: 18.85, installment_antecipation: 0 },
    ...over,
  };
}

export function cartPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    token: TOKEN_OK,
    event_type: "cart_abandoned",
    event_id: uuid(),
    reference: "41413750-c68f-46f0-ae42-a8f3ad9e4859",
    customer: { name: "Cliente Ficticio", email: "ficticio@example.invalid", phone: "+5511900000000", birthday: null },
    last_step: "payment",
    order_status: null,
    products: [{ product_title: "Produto Teste A", variant_title: "17X8X24", variant_id: 222222222, quantity: 2 }],
    price_total: 330.0,
    checkout_url: "https://seguro.example.invalid/checkout/products?product_id[0]=1",
    abandoned_at: "2026-12-10 09:30:00",
    utms: { source: "teste" },
    ...over,
  };
}
