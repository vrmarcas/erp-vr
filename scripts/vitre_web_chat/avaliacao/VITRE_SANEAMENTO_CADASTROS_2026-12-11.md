# Saneamento de cadastros Vitre — 7 sem correspondência + 4 divergências (2026-12-11, somente leitura)

Fontes: catálogo público da loja (Shopify) e `vitre_produtos` (ERP, todos importados por planilha em 06/08/2026). Nada foi alterado.

| # | Produto / variante (loja) | SKU Shopify | SKU ERP | Preço Shopify | Preço ERP | Custo ERP | Origem provável | Correção recomendada | Onde corrigir | Impacto |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Mesa Lateral Rennes 45×40×45 | MRL003 | MLR003 | R$ 990 | R$ 990 | R$ 200,00 | Letras trocadas no SKU da loja ("MRL" × "MLR"); preço idêntico | Trocar o SKU para **MLR003** | Shopify | Só a identificação muda: pedidos antigos continuam com o SKU antigo; relatórios por SKU passam a casar |
| 2 | Mesa Lateral Rennes 50×40×55 | MRL001 | MLRE001 | R$ 1.175 | R$ 1.175 | R$ 237,00 | SKU diferente para o mesmo item; preço idêntico | Trocar para **MLRE001** (ou padronizar o ERP, se preferir manter o padrão "MLR") | Shopify | Idem |
| 3 | Mesa Lateral Aprilia | MLA0001 | MLA001 | R$ 1.090 | R$ 1.090 | R$ 231,00 | Um zero a mais na loja | Trocar para **MLA001** | Shopify | Idem |
| 4 | Quadro Decorativo Cristalino — Avião | QD002 | — | R$ 195 | — | — | O ERP tem um único SKU (QD001 "Quadrinhos", R$ 195, custo R$ 22) para a família; a loja tem 4 variantes (QD001 = "Jesus") | Cadastrar **QD002** no ERP (custo a confirmar; provavelmente igual ao QD001) | ERP | Sem custo, a variante fica fora da margem e dos incentivos |
| 5 | Quadro Decorativo Cristalino — Bailarina | QD003 | — | R$ 195 | — | — | Idem | Cadastrar **QD003** | ERP | Idem |
| 6 | Quadro Decorativo Cristalino — Cruz de São Bento | QD004 | — | R$ 195 | — | — | Idem | Cadastrar **QD004** | ERP | Idem |
| 7 | Organizador Multiuso Siena | (vazio) | — | R$ 550 | — | — | Produto sem SKU na loja e sem cadastro no ERP. "Siena" no ERP é outro produto (CSS001, Carrinho Bar Siena, R$ 2.150, também na loja) | Criar SKU (ex.: **OMS001**) na loja **e** cadastrar no ERP com custo | Shopify + ERP | Hoje não há como saber custo/margem; criar SKU não afeta pedidos |
| 8 | Porta Guardanapo Crotone 14,5×14,5 | PGC001 | PGC001 | R$ 165 | R$ 195 | R$ 30,00 | **SKUs invertidos entre os sistemas**: no ERP, PGC001 é o de R$ 195 e custo maior (o maior); na loja, PGC001 é o menor (R$ 165) | Inverter os SKUs das duas variantes na loja (14,5 → **PGC002**; 18 → **PGC001**) — confirmar antes qual tamanho é qual no ERP (o cadastro não tem medidas) | Shopify (preferível) | Relatórios antigos por SKU ficam trocados antes/depois; custo e margem passam a bater |
| 9 | Porta Guardanapo Crotone 18×18 | PGC002 | PGC002 | R$ 195 | R$ 165 | R$ 23,00 | Idem | Idem | Shopify | Idem |
| 10 | Porta Cápsulas Cubo | CPC001 | **CPCAP001** | R$ 140 | R$ 140 (CPCAP001) | R$ 27,00 | **SKU duplicado**: a loja usa CPC001, que no ERP é outro produto ("Caixa Porta chás", R$ 210, custo R$ 40,41, caixa 28×18×16). O Cubo existe no ERP como CPCAP001 ("Cubo Porta Cápsulas", R$ 140, caixa 20×20×20) | Trocar o SKU do Cubo na loja para **CPCAP001** | Shopify | Enquanto não corrigir, qualquer cálculo usa o custo errado (R$ 40,41 em vez de R$ 27) |
| 11 | Bandeja Forli 33×25×4 | BFI002 | BFI002 | R$ 278 | R$ 238 | R$ 58,00 | Preço da loja reajustado depois da importação (ERP sem atualização desde 06/08) — ou preço da loja errado | **Confirmar o preço vigente**; se R$ 278 for o correto, atualizar o ERP | ERP (se a loja estiver certa) | Alterar preço na loja muda o que o cliente paga; no ERP muda margem/relatórios |

**CPC001 em detalhe:**
- ERP `vitre_produtos/CPC001`: "Caixa Porta chás", caixa para sachês com 6 nichos, acrílico cast 4 mm, R$ 210, custo R$ 40,41, caixa 28×18×16, ativo.
- ERP `vitre_produtos/CPCAP001`: "Cubo Porta Cápsulas", R$ 140, custo R$ 27, caixa 20×20×20, ativo.
- Loja: "Porta Cápsulas em Acrílico Cubo para Café", SKU **CPC001**, R$ 140. A "Caixa Porta chás" não aparece no catálogo público.

**Observação:** os outros 58 SKUs batem entre os dois sistemas. Há também 77 SKUs no ERP sem variante na loja (produtos da VR, combos ou fora do e-commerce).

## Impostos: 7% × 8,5%
- **DRE:** a constante `FIN_TAXA_IMPOSTO_DRE = 0,085` (index.html) é a alíquota **gerencial** única, regra vigente desde 08/2026: 8,5% sobre 100% das vendas, como se todas tivessem nota. Serve para o resultado gerencial (DRE e dashboards).
- **Orçamentos:** `erp_config.financeiro.impostos` ("Impostos sobre Venda (%)", em Configurações → Financeiro) entra na **formação de preço** dos orçamentos: `venda = custo / (1 − overhead − impostos − margem)`.
- **De onde vem o "7%":** de uma migração antiga que gravava 7 **somente quando o campo estava vazio/zero** (bug de inicialização) e do texto de exemplo "Ex: 7" no campo.
- **Valor real em produção (lido hoje):** **8,5%**, igual ao DRE. **Não há divergência efetiva hoje.** O risco é estrutural: são dois parâmetros separados, então quem mudar um não muda o outro.
- **Recomendação:** a estrutura financeira da Vitre usa `erp_config.financeiro.impostos` (o mesmo dos orçamentos). Unificar a constante do DRE com esse parâmetro exige a sua validação, junto com o contador, sobre o regime e a alíquota efetiva. Nada foi alterado.

## Pix: divergência real encontrada
- `erp_config.vitre.pixDescontoPct` está em **0** em produção. É o padrão dos **orçamentos manuais** da Vitre, editável em Configurações → Catálogo Vitre.
- O chat da loja usa **5% fixo no código**, a regra do checkout Yever.
- São usos diferentes, mas o nome igual confunde. Decisão sua: a estrutura financeira terá um campo próprio de "desconto Pix na loja", e o chat passa a lê-lo quando você aprovar.
