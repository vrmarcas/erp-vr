# Vitre — conciliação de frete, cupom PRIMEIRA10 e margens por pedido (2026-12-11)

Amostra: 34 pedidos pagos (05/07 a 11/12/2026). Sem dados pessoais. Margens ANTES da embalagem (custo das caixas depende da Actos).

## Frete × etiqueta (Melhor Envio)
- Conciliados 28 de 34 (etiqueta real por código de rastreio). Sem informação: 4 com rastreio que não está nesta conta (12/08, 24/09, 06/10, 08/10) e 2 sem rastreio (25/11, 11/12).
- Frete cobrado R$ 1.866,01; etiquetas R$ 1.650,45; diferença −R$ 215,56 (média −R$ 7,70/pedido; mediana −R$ 6,56). 21 pedidos com etiqueta mais barata (−R$ 324,07), 7 com mais cara (+R$ 108,51), nenhum igual. Etiqueta/frete: mediana 0,85; faixa 0,55 a 1,83.
- Parâmetros mantidos como PROVISÓRIOS: frete 12,3% do preço e subsídio R$ 0.

## Cupom PRIMEIRA10 (24 pedidos)
- Desconto total R$ 1.362,40 = 10,0% do subtotal desses pedidos e 6,8% da venda de lista do período (R$ 20.138,92).
- Acumulou com Pix em 7 pedidos: desconto combinado de 13,3% (mediana) a 13,6% sobre (lista + frete). Pix no total: 12 pedidos, R$ 411,03 (R$ 41,52 sobre o frete).
- Custo líquido do cupom na margem: 81,7% do desconto bruto (o restante volta em taxas e impostos que deixam de incidir).

## Margens (24 pedidos com itens identificados; 19 com etiqueta real)
- Potencial sem cupom R$ 7.598,27 · simulada com descontos R$ 6.709,12 · realizada (19 pedidos) R$ 5.955,10 (= simulada nos mesmos pedidos; o modelo reproduz as taxas reais da Yever com erro máximo de R$ 0,02).
- Margem simulada ≈ 52,8% do produto líquido; potencial ≈ 55,1% do produto de lista (antes da embalagem).
- Não identificados: 6 (preço de lista não fecha com a loja atual) e 4 (item sem SKU/custo no ERP).

## Despesas operacionais no ERP (sem overhead de 40%)
- `erp_config.financeiro.overhead = 40` é o markup de precificação do VR Marcas, não um parâmetro da Vitre.
- Contas a pagar: 52 recorrências (pessoal, operacional, impostos, matéria-prima, mão de obra direta) sem VALOR cadastrado e todas na marca VR.
- `hist_despesas`: importação histórica de 528 linhas, todas pendentes de revisão manual; despesas de ~R$ 40–58 mil/mês em 2026 (jan–jul), sem separação por marca.
- Faltam: valores mensais confirmados, rateio Vitre × VR, pró-labore, plataforma/hospedagem, marketing, embalagem, perdas/trocas.
