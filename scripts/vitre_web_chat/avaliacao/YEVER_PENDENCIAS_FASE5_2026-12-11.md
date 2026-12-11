# Yever — o que já está pronto e o que depende da Yever (Fase 5, 2026-12-11)

Nada foi ligado: sem credencial real, sem webhook cadastrado, sem chamada à Yever. Atribuição financeira DESLIGADA.

## Pronto (reaproveitado da Fase 3, não refeito)
| Peça | Situação |
|---|---|
| Adaptador da API (só `GET /order/list` e `GET /cart/list`; sem cupom, cashback ou escrita) | portado para a branch da Fase 5; testes estáticos garantem só leitura |
| Webhook oficial (token, idempotência, limite por IP, sem dados pessoais persistidos) | portado; **não exportado** no codebase de produção (teste garante). Já rodou em homologação isolada (`yeverhomolog`, smoke sintético 10/10 em 10/12) |
| Estado do pedido + conferência do pagamento na API (o "pago" do webhook sozinho não vale) | portado |
| Atribuição em camadas (marca no item pago; carrinho comprovado; cookie = só "possível") | portado |
| **Novo na Fase 5:** flags próprias (`erp_vr/valeria_yever_config`, tudo desligado, fora do `/status` do chat) | pronto |
| **Novo na Fase 5:** ponte pedido verificado → camada 4 da Etapa 5 (venda confirmada) | pronto, homologado com payloads fictícios (4 testes) |

## Perguntas para a Yever (bloqueiam o passo 5.6)
1. **Propriedades de item:** o pedido mantém as propriedades de linha do carrinho Shopify (`properties._valeria`) em `products[].properties`? Sem isso, a camada 1 (vínculo mais forte) não funciona.
2. **Identificador do carrinho:** o pedido expõe algum identificador do carrinho Shopify de origem (token/ID)? Sem isso, a camada 2 fica desligada.
3. **Credencial somente leitura:** existe token de API restrito a consulta de pedidos/carrinhos?
4. **Webhook:** além do token no corpo, há assinatura (HMAC) ou lista de IPs de origem? Política de reenvio?
5. **Eventos disponíveis:** pago, estornado, chargeback, cancelado e carrinho abandonado — todos? Há ambiente de testes para disparar eventos fictícios?
6. **Recuperação nativa por e-mail:** dá para saber, por carrinho, se o e-mail de recuperação já foi enviado (para a ValerIA não duplicar no WhatsApp)?
7. **Contrato/LGPD:** papel de operador, local de processamento e prazo de retenção dos dados enviados pelo webhook.

## O que depende de você (depois das respostas)
- Autorizar criar a credencial e cadastrar o webhook em produção (roteiro: `scripts/vitre_web_chat/YEVER_CONFIGURACAO_REAL_PASSO_A_PASSO.md`).
- Autorizar publicar o webhook no codebase de produção (hoje propositalmente fora).
- Política: o texto publicado diz "não medimos nem atribuímos compras ao chat" — precisa mudar antes de ligar a atribuição.
- Ligar por etapas: `yeverEvents` → `paymentReconciliation` → (após prova com pedidos reais de teste) `attributionItem`.
