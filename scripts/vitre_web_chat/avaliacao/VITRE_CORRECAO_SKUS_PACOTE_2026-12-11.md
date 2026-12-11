# Correção dos SKUs comprovados (Mesa Rennes, Mesa Aprilia, Porta Cápsulas Cubo) — pacote pronto

**Situação:** a correção NÃO foi aplicada. O projeto não tem credencial de escrita na Shopify (`SHOPIFY_ADMIN_API_TOKEN` não
existe no Secret Manager), e eu não crio credenciais na loja. A troca leva cerca de 2 minutos no Admin da Shopify (abaixo).
Depois rode `node scripts/vitre_web_chat/verificar_skus_vitre.js` (somente leitura) para conferir.

## Por que a equivalência está comprovada
Na importação do Catálogo Vitre (GO-LIVE 06/08/2026), a planilha original tinha SKUs duplicados, e foram aprovadas decisões
humanas que renomearam os SKUs **no ERP**. A tabela está em `index.html`, `VITRE_SKU_DECISOES_APROVADAS`, e o relatório em
`scripts/HOMOLOGACAO_P4_CONFLITOS_SKU_2026-08-06.md`. A loja continuou com os SKUs antigos.

| Variante na loja (ID) | SKU hoje (antes) | SKU correto (depois) | Prova |
|---|---|---|---|
| Mesa Lateral Rennes 45×40×45 (45718057320639) | MRL003 | **MLR003** | Mesmo preço (R$ 990) do `MLR003` no ERP; "MRL" é inversão de letras (nenhum SKU "MRL" existe no ERP) |
| Mesa Lateral Rennes 50×40×55 (45718057353407) | MRL001 | **MLRE001** | Decisão aprovada em 06/08: `MLR001` "Mesa Lateral Rennes" (duplicado) → `MLRE001`; mesmo preço (R$ 1.175) |
| Mesa Lateral Aprilia (45718057222335) | MLA0001 | **MLA001** | Único "Aprilia" no ERP; mesmo preço (R$ 1.090); diferença de um zero |
| Porta Cápsulas Cubo (45718057058495) | CPC001 | **CPCAP001** | Decisão aprovada em 06/08: `CPC001` ficou com a Caixa Porta-chás e o Cubo virou `CPCAP001`; mesmas medidas (15×15×15,5 cm) e preço (R$ 140) |

## Impactos verificados
| Área | Impacto |
|---|---|
| **Estoque** | Nenhum. Na Shopify o estoque é da variante (ID), não do SKU. O ERP não sincroniza estoque da loja |
| **Pedidos históricos** | Não mudam. Cada pedido guarda o SKU da época. Relatórios por SKU da Shopify mostrarão o nome antigo até a data da troca e o novo depois |
| **Checkout Yever** | Nenhum. O carrinho e o checkout usam o ID da variante |
| **ValerIA / chat** | Nenhum no atendimento. Cartões e carrinho usam o ID da variante; o catálogo em cache atualiza o SKU em até 30 min. A **inteligência financeira** passa a casar essas variantes com o custo do ERP (+4 variantes) |
| **Catálogo / feeds** | Verificar se algum aplicativo de feed (Google, Meta, marketplace) usa o **SKU** como identificador. Os canais oficiais da Shopify usam o ID da variante por padrão. Se algum usar SKU, o item será recriado no feed |
| **Produção / orçamentos** | Nenhum negativo. O ERP já usa os SKUs corretos; a troca alinha a loja ao ERP |
| **Relatórios do ERP** | Nenhum. O ERP não importa vendas da loja por SKU |

## Como aplicar (Shopify Admin)
Para cada variante: Produtos → abrir o produto → variante → campo **SKU** → trocar do valor "antes" para o "depois" → Salvar.
Não mexa em preço, estoque nem em outras variantes.

## Mantidos pendentes, como você pediu
- Quadros Cristalinos QD002–QD004 (cadastro e custo no ERP).
- Organizador Multiuso Siena (sem SKU e sem cadastro).
- Porta Guardanapo Crotone (confirmar medidas e SKUs).
- Bandeja Forli BFI002 (política de preço).
