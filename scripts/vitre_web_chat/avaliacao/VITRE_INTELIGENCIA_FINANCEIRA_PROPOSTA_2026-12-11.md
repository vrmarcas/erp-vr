# Inteligência financeira comercial da Vitre — diagnóstico e proposta (2026-12-11)

Somente leitura: nenhum cadastro oficial foi alterado e nenhum valor foi inventado.
Fontes: código do ERP, `vitre_produtos` em produção (só agregados e SKUs) e catálogo público da loja.

## 1. O que existe hoje

| Item | Situação | Onde está | Quem fornece o que falta |
|---|---|---|---|
| Custo de produção por produto/variante | **Existe**: 1 custo por SKU (cada variante é um SKU) | `vitre_produtos/{sku}.custo` (planilha "Preço de Custo" ou edição manual); `lucroBruto`/`margemBruta` derivados | Você: conferir as variantes listadas na seção 2. **Sem histórico de custo**: só o preço tem histórico |
| Correspondência ERP × Shopify | **Parcial**: só pelo SKU, comparado na hora | `vitre_produtos` (não guarda ID da Shopify); catálogo da loja em cache tem `sku` e `variantId` | Corrigir os SKUs listados na seção 2; gravar o vínculo (ver proposta) |
| Taxas da Yever | **Falta** | — | **Recuperável** dos pedidos reais: o pedido da Yever traz `price_client.yever_base` e `installment_antecipation`. Até a integração existir, você informa as taxas do contrato |
| Taxas de cartão e parcelamento | **Parcial, mas de outro contexto**: tabela 1x–12x e "cartão 3,49%" em Config → Financeiro/Parcelamento são parâmetros dos **orçamentos da VR**, com valores-padrão | `erp_config.financeiro`, `erp_config.parcelamento[]` | Você: a taxa (MDR) por parcela da Yever e se há antecipação. Regra comercial já oficial: até 6x sem juros, parcela mínima R$ 70 |
| Desconto no Pix | **Existe (5%)**, mas em 3 lugares não ligados entre si | `erp_config.vitre.pixDescontoPct`; fixo no chat (`web_turn.ts`); comentário em `installments.ts` | Já existe; unificar a fonte. Falta a **taxa** do Pix cobrada pela Yever |
| Impostos | **Existe, mas inconsistente** | DRE usa **8,5% fixo no código**; orçamentos usam `erp_config.financeiro.impostos` (7% após migração) | Você ou o contador: regime e alíquota efetiva **da Vitre** |
| Embalagem | **Falta como custo** | `embalagem` é só o tamanho da caixa (texto) | Você: custo por tamanho de caixa |
| Frete subsidiado | **Falta** | Só o frete cobrado em orçamento manual | Você: política (frete grátis acima de X? subsídio médio por pedido?) e, depois da integração, os valores reais por pedido |
| Margem de contribuição | **Parcial**: fórmula pronta e testada no motor de incentivos (demonstração) | `incentivos_core.ts` | Depende dos itens acima |
| Preço mínimo de venda | **Falta** | Campo `markup` declarado e nunca usado | Calculado (seção 3) após você definir a margem mínima |
| Desconto máximo permitido | **Falta para a Vitre** (`financeiro.descMax` é da VR; `descontoMaximoPct` declarado e nunca usado) | — | Calculado (seção 3) |
| Taxas reais no financeiro | **Falta**: contas a pagar não tem categoria "taxas de cartão/gateway" | `fin_cp` | Criar a categoria (decisão sua) ou usar as taxas que vêm nos pedidos da Yever |

## 2. Variantes sem correspondência e preços divergentes (nada foi corrigido automaticamente)

**7 variantes da loja sem par no ERP**

| Produto na loja | Variante | SKU na loja | Preço | Hipótese |
|---|---|---|---|---|
| Mesa Lateral Rennes | 45X40X45 | MRL003 | R$ 990 | **SKU invertido**: o ERP usa `MLR002`/`MLR003`/`MLRE001` ("MLR", não "MRL") |
| Mesa Lateral Rennes | 50X40X55 | MRL001 | R$ 1.175 | Idem; confirmar qual SKU do ERP corresponde a qual medida |
| Mesa Lateral Aprilia | única | MLA0001 | R$ 1.090 | **Zero a mais**: o ERP tem `MLA001` "Mesa Lateral Aprilia" |
| Quadro em Acrílico Cristalino | Avião | QD002 | R$ 195 | **Faltam no ERP**: só existe `QD001` "Quadrinhos" |
| Quadro em Acrílico Cristalino | Bailarina | QD003 | R$ 195 | Idem |
| Quadro em Acrílico Cristalino | Cruz de São Bento | QD004 | R$ 195 | Idem |
| Organizador Multiuso Siena | única | **sem SKU** | R$ 550 | **Sem SKU na loja**. O ERP só tem "Carrinho Suporte Siena" (`CSS001`); conferir se é o mesmo produto |

**4 divergências de preço (ERP × loja)**

| SKU | Loja | ERP | Hipótese |
|---|---|---|---|
| PGC001 | Crotone 14,5×14,5 — R$ 165 | R$ 195 | **Tamanhos trocados**: o ERP tem PGC001 = 195 e PGC002 = 165; a loja, o contrário. Os SKUs estão invertidos em um dos dois cadastros |
| PGC002 | Crotone 18×18 — R$ 195 | R$ 165 | Idem |
| CPC001 | "Porta Cápsulas Cubo" — R$ 140 | "Caixa Porta chás" — R$ 210 | **Mesmo SKU usado para dois produtos diferentes**. O custo do ERP não serve para o produto da loja até isso ser corrigido |
| BFI002 | Bandeja Forli 33×25×4 — R$ 278 | R$ 238 | Preço da loja provavelmente reajustado. O preço do ERP não é atualizado desde 06/08/2026 |

Também existem **77 SKUs no ERP sem variante na loja** (74 ativos): produtos da VR, combos ou itens fora do e-commerce. Não é erro, mas vale marcar no cadastro o que é vendido na loja.

**Ação recomendada (manual, por você ou pela equipe):**
1. Corrigir os SKUs na Shopify **ou** no ERP: MRL/MLR, MLA0001/MLA001, PGC001/PGC002.
2. Cadastrar QD002 a QD004 com custo.
3. Separar CPC001.
4. Confirmar o preço da BFI002.

## 3. Proposta: um lugar só para os parâmetros financeiros da Vitre

**Onde ficaria:** um documento próprio, `erp_vr/vitre_financeiro_cfg`, com **edição só pelo Master** e **histórico imutável** de cada alteração (quem, quando, valor anterior). O padrão é o mesmo da configuração de modelos da ValerIA.
- Não uso o `erp_config` geral porque as regras atuais permitem ao perfil Comercial gravar nele.
- A tela ficaria em **Configurações → Catálogo Vitre**, onde já existe o desconto Pix.

**Parâmetros (vazio = "não informado"; nada é presumido como zero):**
- taxa da Yever (%) e/ou valor fixo por pedido;
- taxa por número de parcelas (1x a 6x) e antecipação;
- taxa do Pix (%);
- desconto no Pix (%), migrando os 5% atuais para cá como fonte única;
- alíquota efetiva de impostos (%), uma só, resolvendo a divergência 8,5% × 7%;
- custo de embalagem por tamanho de caixa;
- política de frete subsidiado (regra e valor médio);
- margem de contribuição mínima (%).

**Cálculo por variante (visão somente leitura, recalculada a partir do custo do ERP e do preço da loja):**
- preço líquido (cartão, por número de parcelas, e Pix) = preço − desconto Pix − taxas;
- margem de contribuição = (preço líquido − custo − impostos − embalagem − frete subsidiado) / preço líquido;
- preço mínimo = o menor preço que ainda respeita a margem mínima;
- desconto máximo permitido = 1 − preço mínimo / preço atual.

Os incentivos passam a ler esses limites, no lugar dos custos da demonstração.

**Situação de cada variante (sem estimar nada):**
- **completa:** tem custo e SKU que bate;
- **custo ausente**;
- **SKU sem correspondência**;
- **preço divergente:** usa o preço da loja e sinaliza.

**Depois da integração com a Yever:** comparar as taxas informadas por você com as taxas reais de cada pedido (`price_client`) e mostrar a diferença.

**Ordem sugerida:**
1. Você corrige os SKUs da seção 2 e informa os parâmetros.
2. Implemento o documento, a tela (só Master), a visão por variante e os testes.
3. Os incentivos passam a usar os limites reais.
4. Com a Yever ativa, o painel ganha a conferência das taxas reais.

## 4. O que preciso que você informe
1. Taxas do contrato Yever: percentual e/ou valor fixo, por meio de pagamento e por número de parcelas.
2. Se há antecipação de recebíveis e qual a taxa.
3. Regime tributário e alíquota efetiva da Vitre (8,5% do DRE ou 7% dos orçamentos?).
4. Custo de embalagem por tamanho de caixa.
5. Política de frete: frete grátis/subsidiado? Acima de qual valor? Valor médio?
6. Margem de contribuição mínima desejada.
7. Correção dos SKUs da seção 2: quem faz e em qual sistema, Shopify ou ERP.
