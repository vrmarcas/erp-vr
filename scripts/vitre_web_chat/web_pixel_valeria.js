/**
 * Web Pixel PERSONALIZADO (Shopify Admin → Configurações → Eventos do cliente → Adicionar pixel personalizado).
 * PREPARADO, NÃO INSTALADO. Instalar só com autorização (altera a loja inteira, mesmo sendo só leitura).
 *
 * Configuração recomendada no Admin: finalidade "Analytics" (a Shopify só executa o pixel conforme o consentimento
 * do visitante; nada é enviado quando o visitante recusou).
 *
 * O que faz: no `checkout_completed`, procura a marca opaca `_valeria` (vlr_<16 hex>) nas propriedades dos itens
 * (checkout.lineItems[].properties) OU nos atributos do checkout (checkout.attributes). Sem marca = não envia nada.
 * Envia: id do pedido (a Function guarda só o hash), total e total das linhas marcadas, tags. Nenhum dado pessoal.
 * Resultado = "venda assistida" (houve interação com a ValerIA), NUNCA receita incremental.
 *
 * VALIDAÇÃO PENDENTE (documentação da Shopify não garante chaves iniciadas por "_"): ver relatório, seção Web Pixel.
 */
const ENDPOINT = 'https://us-central1-erp-vrmarcas.cloudfunctions.net/valeriaWebChat/pixel'; // homologação: trocar por erp-vrmarcas-homolog
const TAG = /^vlr_[a-f0-9]{16}$/;
analytics.subscribe('checkout_completed', (event) => {
  try {
    const c = event.data && event.data.checkout; if (!c || !c.order || !c.order.id) return;
    const tags = new Set(); let tagged = 0;
    for (const li of (c.lineItems || [])) {
      for (const p of (li.properties || [])) if (p && p.key === '_valeria' && TAG.test(String(p.value))) { tags.add(p.value); tagged += Math.round(Number(li.finalLinePrice && li.finalLinePrice.amount || 0) * 100); }
    }
    for (const a of (c.attributes || [])) if (a && a.key === '_valeria' && TAG.test(String(a.value))) tags.add(a.value);
    if (!tags.size) return;
    const total = Math.round(Number(c.totalPrice && c.totalPrice.amount || 0) * 100);
    fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ type: 'checkout_completed', orderId: String(c.order.id).replace(/^gid:\/\/shopify\//, ''), orderTotalCents: total, taggedRevenueCents: Math.min(tagged, total), tags: [...tags] }) });
  } catch (e) { /* nunca quebra o checkout */ }
});
