# Yever — perguntas consolidadas para envio (2026-12-14)

> **NÃO ENVIADO.** Texto pronto para o dono revisar e enviar ao suporte/integrações da Yever. Nada foi enviado, nenhuma chamada foi feita à Yever,
> nenhuma credencial foi usada. Este documento **substitui** `YEVER_MENSAGEM_SUPORTE_2026-12-11.md` (mesmo assunto, agora com reenvio/ordem,
> limites da API, SKU no relatório de Pedidos e antecipação) — enviar só UMA das duas.
>
> **Existe sandbox da Yever já autorizado?** Não. Procurado em `scripts/vitre_web_chat/YEVER_*.md`, `avaliacao/YEVER_*.md` e na configuração
> (`yever_flags.ts`, `yever_api.ts`): nenhuma autorização de sandbox, nenhum ambiente de testes da Yever e nenhuma credencial real cadastrada
> (`YEVER_HOMOLOGACAO_ISOLADA.md`: token do webhook sintético, token de API placeholder, "Webhook na conta comercial da Yever: nenhum").
> Por isso o ensaio (`scripts/vitre_web_chat/yever_ensaio_reproduzivel.js`) usa só fixtures no formato da documentação pública.

---

## PARTE 1 — TEXTO PRONTO PARA ENVIAR

**Assunto:** Integração técnica (webhooks e API) — Vitre Decor — confirmações sobre propriedades de item, eventos, reenvio e limites

Olá, equipe Yever!

Somos a **Vitre Decor** (loja vitredecor.com, Shopify + checkout Yever). Estamos integrando o nosso sistema interno à Yever **somente para leitura**:
receber os webhooks oficiais e consultar `GET /order/list` e `GET /cart/list` para confirmar pedidos e pagamentos. Não vamos criar cupons, alterar
pedidos nem disparar mensagens pela Yever. Já implementamos e testamos o recebimento com payloads de exemplo no formato da documentação
(idempotência por `event_id`, validação do `token` do corpo, upsert por `reference`, confirmação do status na API antes de considerar o pedido pago).

Precisamos destas confirmações para concluir com segurança. Em cada uma, explicamos por que perguntamos.

**1. Propriedades de linha do carrinho (a mais importante).**
Nosso chat adiciona produtos ao carrinho da Shopify com uma propriedade de linha oculta: `properties: { "_valeria": "vlr_<16 caracteres hexadecimais>" }`
(sem dado pessoal).
 a) A propriedade é preservada ao passar pelo checkout da Yever e aparece no pedido, em `products[].properties` ou em outro campo? Qual?
 b) Aparece nos DOIS lugares: no corpo do webhook (`order_created`, `order_paid`, `order_updated`) **e** na resposta de `GET /order/list`?
 c) Propriedades cuja chave começa com `_` são mantidas? Há limite de tamanho ou de quantidade de propriedades por linha?
 d) A preservação é igual para Pix, boleto e cartão, e para pedido de uma ou de várias linhas? Se o cliente alterar a quantidade no checkout, a propriedade continua só na linha certa?
 *Por quê:* é a prova que permite dizer que um pedido pago veio de uma conversa do chat. Sem ela, não afirmamos venda atribuída.

**2. Identificador do carrinho de origem.**
 a) O pedido ou o carrinho abandonado traz algum identificador do carrinho Shopify de origem (cart token, ID, `attributes`/`note_attributes`)? Em qual campo?
 b) O `cart_reference` do pedido é o mesmo `reference` do evento `cart_abandoned` do mesmo carrinho?
 *Por quê:* é a alternativa à pergunta 1 se a propriedade de linha não for preservada.

**3. Tipos de evento, reenvio e ordem.**
 a) Confirmam a lista completa de `event_type` de pedido (criado, atualizado, pago, enviado, e os de cancelamento, reembolso e chargeback) e de carrinho? Reembolso e chargeback chegam como `order_updated` com o `status` novo?
 b) Política de reenvio: quantas tentativas, em quais intervalos, com quais códigos HTTP (2xx encerra? 4xx também?) e por quanto tempo? O `event_id` é sempre o mesmo nos reenvios?
 c) A ordem de chegada é garantida? (A documentação diz que não; confirmam que um `order_paid` pode chegar depois de um `order_updated` mais novo?)
 d) O campo `updated_at` muda a cada alteração do pedido e é confiável para decidir qual evento é mais novo? Em qual fuso (a documentação mostra "2022-12-09 05:46:59" sem fuso)?
 e) Em reembolso parcial, que campo informa o valor reembolsado? (A documentação descreve só o status `refunded`.)
 *Por quê:* nosso estado do pedido compara `updated_at` e ignora evento antigo; se a ordem ou o fuso forem diferentes do que supomos, um pedido reembolsado poderia voltar a "pago".

**4. Carrinho abandonado.**
 a) O `cart_abandoned` é enviado só quando o nome do cliente está preenchido (como diz a documentação)? Há outras condições?
 b) Qual é o tempo de espera até considerar o carrinho abandonado? Ele é reenviado quando o cliente avança de etapa (`last_step`)?
 c) Conseguimos saber, por carrinho, se a Yever já enviou o e-mail/mensagem de recuperação e quando? Dá para desativar a recuperação nativa por carrinho?
 *Por quê:* para não enviar uma segunda mensagem de recuperação em duplicidade e para não creditar ao chat uma compra que a recuperação nativa trouxe.

**5. Limites da API e credencial.**
 a) Qual é o limite de requisições (por minuto/dia) de `GET /order/list` e `GET /cart/list`? Que cabeçalhos informam o limite restante e o tempo de espera (`Retry-After`)?
 b) Quais códigos a API devolve em sobrecarga (429/5xx)? Podemos consultar por `reference` a cada webhook de pedido sem problema?
 c) É possível gerar um token restrito a leitura de pedidos e carrinhos? Validade, rotação e revogação?
 *Por quê:* consultamos a API a cada pedido para confirmar o pagamento; precisamos dimensionar as consultas e as tentativas para respeitar o limite.

**6. Segurança dos webhooks.**
 a) Além do `token` no corpo, os webhooks têm assinatura (HMAC em cabeçalho)?
 b) Existe lista fixa de IPs de origem que possamos liberar?
 *Por quê:* sem assinatura nem lista de IPs, tratamos o webhook como "aviso" e sempre confirmamos na API autenticada antes de contar uma venda.

**7. Ambiente de testes.**
 a) Existe sandbox ou forma de disparar eventos de teste (pedido, pagamento, reembolso, chargeback, carrinho abandonado) sem pedido real e sem cobrança?
 b) Se não, podemos cadastrar o webhook e fazer um pedido real de baixo valor (Pix) e estornar em seguida? Há alguma regra ou custo para isso?
 *Por quê:* hoje só testamos com payloads de exemplo; a prova real da pergunta 1 depende de um pedido de teste.

**8. Relatório de Pedidos e SKU.**
 a) O relatório "Pedidos" (exportação) e a API trazem o **SKU** e o `variant_id` de cada item? Se só um deles, qual?
 b) O `variant_id` da Yever é o `variant_id` da Shopify (o mesmo do nosso catálogo)?
 *Por quê:* conciliamos pedido × produto × custo. Hoje usamos o `variant_id`; se o SKU também vier, ligamos o pedido à margem do produto sem ambiguidade.

**9. Antecipação e recebimento.**
 Confirmem, por favor, que **não há taxa separada de antecipação** no cartão parcelado e que o recebimento em 2 dias corridos vale para qualquer número de parcelas
 (pelos nossos relatórios, o custo da antecipação está embutido na taxa de parcelamento: 6,29% + taxa da parcela; ex.: 6x = 13,10%). A taxa de checkout de 2,49% incide sobre o total (produto + frete)?
 *Por quê:* o cálculo de margem por pedido depende dessas taxas; não queremos subtrair duas vezes o mesmo custo.

**10. Dados pessoais (LGPD).**
 Em relação aos dados da loja, a Yever atua como operadora? Onde os dados são processados e por quanto tempo os dados enviados nos webhooks ficam retidos? Há contrato ou termo de tratamento de dados (DPA)?
 *Por quê:* entra na nossa política de privacidade.

Se houver documentação técnica atualizada (webhooks, API, exemplos de payload com `properties`), agradecemos o link. Obrigado!
Equipe Vitre Decor

---

## PARTE 2 — NOTA INTERNA (NÃO ENVIAR): o que muda conforme a resposta

O que o código faz hoje (módulos citados): `commerce_yever/yever_payload.ts` (só lê a marca se existir `products[].properties`), `yever_state.ts` (upsert por
`reference`, `updated_at` mais novo vence, só a API confirma pagamento), `attribution.ts` (camada 1 = marca; camada 2 = carrinho, `journeyKeyFromOrder` devolve
`null` até a Yever provar; cookie de analytics = só "possível"), `venda_confirmada.ts` (frete fora do faturamento atribuído), `yever_flags.ts` (tudo desligado).

| # | Se a resposta for… | O que muda |
|---|---|---|
| 1 (marca) | **Sim, no webhook e na API, na linha certa, para Pix/boleto/cartão** | Faz-se o pedido de teste (procedimento em `FASE5_PILOTO_YEVER_ATRIBUICAO_RECUPERACAO_2026-12-12.md`, seção 6), confere-se com o critério do ensaio (todos os pagos de conversa real trazem a marca) e, com autorização do dono, liga-se `attributionItem`. Nada de código novo. |
| | Só no webhook ou só na API | Não ligar. O webhook sozinho não prova pagamento nem vínculo (a API é a autoridade). Pedir uniformidade à Yever. |
| | Em todas as linhas, ou só em alguns meios de pagamento | Não ligar: risco de atribuir compra que não é do chat. Investigar com o pedido de teste de 2 variações. |
| | **Não preservada** | Camada 1 inviável. O vínculo fica apenas "possível" (cookie), fora do faturamento; o painel segue "Aguardando integração". Avaliar a camada 2 (pergunta 2) ou atribuição por outra fonte (Shopify). |
| 2 (carrinho) | Existe identificador estável do carrinho Shopify | Implementar `journeyKeyFromOrder` (hoje `null`) + testes, e só então `attributionJourney`. Serve de plano B para a pergunta 1. |
| | Não existe | Camada 2 permanece desligada. |
| 3 (reenvio/ordem/fuso) | Ordem **garantida** e fuso conhecido | Mantém-se o upsert atual; pode-se simplificar. |
| | Ordem não garantida (como na doc) | Já tratado (testes: pago depois do reembolso não reverte). Registrar o limite de tentativas para dimensionar o ledger (`LEDGER_RETENTION_MS` = 90 dias). |
| | Fuso diferente de Brasília (UTC-3) | Ajustar `parseYeverDate` (hoje assume UTC-3): afeta janela de 7 dias e ordenação. |
| | `refunded` parcial existe em campo próprio | Hoje só reembolso integral é suportado; adicionar o campo ao `parseOrder`/`applyOrderSnapshot` e teste de abatimento parcial. |
| 4 (abandono) | Há campo/consulta de "e-mail de recuperação enviado" | Usar para bloquear a retomada duplicada e para classificar a venda como "nativa". |
| | Não há | A retomada da ValerIA fica restrita ao site (sem canal externo), e "recuperada pela ValerIA" só com ação rastreável. |
| 5 (limites) | Limite baixo (ex.: dezenas/min) | Adicionar fila/espaçamento para `fetchOrderByReference`; hoje: uma consulta por evento, 429/5xx → 503 e a Yever reenvia (`RetryableApiError`). |
| | Token somente leitura existe | Usar esse token (hoje a chave pode, em tese, alterar cupons; o adaptador só faz GET, mas a credencial é ampla). |
| 6 (assinatura/IP) | HMAC ou lista de IPs | Adicionar verificação (cabeçalho/IP) além do token do corpo. |
| | Nenhum | Manter: token em tempo constante + limite por IP + confirmação obrigatória na API. |
| 7 (sandbox) | Existe | Repetir `yever_ensaio_reproduzivel.js` contra o sandbox e trocar a premissa "só fixtures". Precisa de autorização do dono para credenciais/webhook. |
| | Não existe (esperado) | Pedido real de baixo valor com `attributionItem` desligado, autorizado pelo dono; estornar depois. |
| 8 (SKU) | SKU na API e/ou relatório | Guardar o SKU no item do pedido (hoje só `variantId`) para conciliar custo e margem. |
| | Só `variant_id` | Manter; conferir se é o mesmo da Shopify. |
| 9 (antecipação) | Sem taxa separada (como observado) | `vitre_financeiro_core` segue sem somar antecipação; documentar. |
| | Há taxa de antecipação | Somar no cálculo de margem (hoje intencionalmente não somado — ver `YEVER_TAXAS_E_FRETE_2026-12-11.md`). |
| 10 (LGPD) | Operadora, região, retenção | Entram na política (J1/J2 em `POLITICA_PRIVACIDADE_COMPLEMENTO_FASE5_2026-12-11.md`) antes de ligar a atribuição. |

**Decisão de produto a registrar (não é pergunta à Yever).** Quando uma linha do pedido leva a marca, o "faturamento atribuído" do painel soma o pedido
**inteiro menos o frete** (no ensaio: R$ 150,00 de um pedido com linha marcada de R$ 100,00 e outra de R$ 50,00), e `taggedItemsCents` guarda só o valor das linhas
marcadas (R$ 100,00). O código hoje (`venda_confirmada.ts`) usa o primeiro critério. Confirmar com o dono qual é a regra desejada antes de ligar a atribuição.
