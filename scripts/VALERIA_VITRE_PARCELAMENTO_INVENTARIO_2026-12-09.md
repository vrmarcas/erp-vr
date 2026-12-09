# Parcelamento — inventário para padronização (tema de TESTE 163138142399, nada publicado)

Status: SUSPENSO até o financeiro confirmar o valor mínimo por parcela. Nada abaixo foi publicado.

## Onde está a regra hoje
- Shopify → Configurações → Pagamentos: não há provedor de cartão nativo (só PayPal inativo, Boleto/Pix "ver provedores").
- O checkout de cartão é externo: o tema carrega o snippet `yever-checkout` (layout/theme.liquid). A regra de parcelas e o mínimo por parcela ficam no painel desse checkout/provedor, ao qual não tenho acesso. **O valor mínimo NÃO foi confirmado.**
- O TagPix trata do Pix (preço com desconto) e não do parcelamento no cartão.

## Componentes do tema que exibem parcelamento (cada um calcula de um jeito)
| Local | Como calcula hoje | Observação |
|---|---|---|
| snippets/card-product-miniatura.liquid | `price / 6` (alterado nesta fase de `/12`) | Errado para produtos baratos (R$ 13 → "6x de R$ 2,16") |
| sections/main-product.liquid (`.product__installments`) + assets/product-info.js | "ou 6x de R$ …" atualizado por variante | Sem mínimo por parcela |
| Bloco "Parcelamento 12x" (Liquid personalizado) nos templates ancona/carrinho/monza/lyon | `price / 3` fixo ("em até 3x") | Diverge do main-product |
| sections/audacia.liquid (`price_divided`) | divisão própria | Sem mínimo |
| sections/collection-grid-custom.liquid | `installments_count` (configuração da seção) | Número fixo por configuração |
| CTA das seções ancona/carrinho/lyon/monza (textos fixos) | "R$ 420 · 6x de R$ 70", "R$ 285 · 6x de R$ 47,50", "R$ 270 · 6x de R$ 45,00", "R$ 1.200 · 6x de R$ 200" | Valores fixos: podem violar o mínimo e ficam desatualizados se o preço mudar |
| Acordeão "Qualidades" (4 templates), benefícios "Até 6x sem juros", benefits-grid (6 arquivos), FAQ "Pagamento em até 6x", authority-vitre ("6x") | Texto | Precisa do qualificador "respeitando o valor mínimo por parcela" |

## Proposta (aguardando o valor mínimo)
Um único snippet de cálculo (`vitre-parcelas.liquid`), usado por todos os componentes acima:
parcelas = mín(6, piso(preço vigente da variante ÷ mínimo por parcela)), com no mínimo 1; o valor da parcela é formatado com `money`.
Os textos fixos dos CTAs passam a chamar o snippet com o preço do produto do link. O JS de troca de variante reutiliza o mesmo cálculo.
O carrinho e o checkout continuam sendo a fonte definitiva.

## ValerIA
- Base de conhecimento (homologação): "Oferecemos pagamento em até 6x sem juros, respeitando o valor mínimo por parcela e as condições disponíveis no checkout."
- A trava comercial já bloqueia valores de parcela não verificados (ex.: "6x de R$ 47,50"); teste automatizado cobre isso.
- Parcela por produto só depois que o mínimo for confirmado (cálculo determinístico, nunca pela IA).

---
## ATUALIZAÇÃO — regra oficial confirmada e aplicada (2026-12-09, noite)
Regra Yever (painel client.yever.com.br, confirmada pelo Gabriel): máximo 6x, 1x pré-selecionada, parcela mínima R$ 70,00. Pix 5%.
Fórmula: parcelas = max(1, min(6, piso(preço_em_centavos / 7000))). Abaixo de R$ 140 a linha de parcelamento fica oculta.

Fonte única:
- Tema: `snippets/vitre-parcelas.liquid` (vp_max = 6, vp_min = 7000) + `snippets/vitre-parcelas-js.liquid` (troca de variante/quantidade; renderizado 1x em layout/theme.liquid). Cópias versionadas em `theme-vitre/`.
- Backend ValerIA: `functions-valeria/src/web_channel/installments.ts`, parâmetros em `erp_vr/valeria_web_config.installments` (homolog: {maxParcelas:6, minParcelaCents:7000}).
- Casos compartilhados: `scripts/vitre_web_chat/parcelamento_casos.json` (testados contra o backend E contra o JS do tema).

Componentes migrados para o snippet (tema de TESTE 163138142399, não publicado):
card-product-miniatura (era ÷6), card-product (era ÷6), card-product-custom (coleções, home, busca, relacionados; era ÷N da configuração), main-product (era ÷N; Lyon usava 3), custom-featured-products (era ÷6), audacia (era ÷3), bloco "Parcelamento" dos templates Ancona/Carrinho/Monza/Lyon (era ÷3), CTA das seções Ancona/Carrinho/Lyon/Monza (texto fixo → preço e parcela dinâmicos do produto), textos do Carrinho (hero e FAQ: valor fixo de parcela removido).
Textos genéricos mantidos (condição da loja, "até"): "Até 6x sem juros", "Parcele em até 6x sem juros", FAQ "até 6x sem juros no cartão".
Não alterado: TagPix (o app tem configurações próprias parcelas_sem_juros/taxa_juros nos templates JSON — não exibe parcelas no site; não mexido), Yever, preços, promoções.
