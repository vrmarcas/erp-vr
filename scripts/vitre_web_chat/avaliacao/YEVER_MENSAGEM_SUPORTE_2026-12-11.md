# Mensagem para o suporte da Yever (pronta para enviar)

**Assunto:** Integração técnica (webhooks e API) — Vitre Decor — perguntas sobre pedidos, pagamentos, atribuição e carrinho abandonado

Olá, equipe Yever!

Somos a **Vitre Decor** (loja vitredecor.com, Shopify + checkout Yever). Estamos integrando o nosso sistema interno à Yever **somente para leitura**. A integração vai receber os webhooks oficiais e consultar a API para confirmar pedidos e pagamentos. Não vamos criar cupons, alterar pedidos nem disparar mensagens pela Yever.

Já implementamos e testamos com payloads de exemplo no formato da documentação:
- o recebimento dos eventos `order_*` e `cart_abandoned`, com idempotência por `event_id`;
- a validação do `token` do corpo;
- a confirmação do status do pedido por `GET /order/list` antes de considerar um pedido pago.

Para concluir com segurança, precisamos destas confirmações:

**1. Propriedades dos itens do carrinho (atribuição).**
Nossa assistente de vendas adiciona produtos ao carrinho Shopify com uma propriedade de linha oculta: `properties: { "_valeria": "vlr_<16 hex>" }`, sem dado pessoal.
- Essa propriedade é preservada no pedido da Yever, em `products[].properties` (ou em outro campo)?
- Ela aparece tanto no webhook quanto na resposta de `GET /order/list`?
- Propriedades com chave iniciada por `_` são mantidas?

**2. Identificador do carrinho de origem.**
- O pedido (ou o carrinho abandonado) traz algum identificador do carrinho Shopify de origem, como o cart token, o ID do carrinho ou atributos do carrinho (`attributes`/`note_attributes`)?
- Se sim, em qual campo?
- O `cart_reference` do pedido corresponde ao `reference` do evento `cart_abandoned`?

**3. Credencial de API somente leitura.**
- É possível gerar um token restrito à leitura de pedidos e carrinhos (`/order/list`, `/cart/list`)?
- Qual é o prazo de validade do token, e como funciona a rotação e a revogação?
- Há limite de requisições (rate limit)?

**4. Segurança dos webhooks.**
- Além do `token` enviado no corpo, os webhooks têm assinatura (por exemplo, HMAC em cabeçalho)?
- Há uma lista fixa de IPs de origem?
- Qual é a política de reenvio: quantas tentativas, em quais intervalos e com quais códigos HTTP?
- Um webhook pode chegar fora de ordem ou duplicado?

**5. Eventos e ambiente de testes.**
- Confirmam a lista completa de `event_type`: pedido criado, pago, cancelado, estornado/reembolsado, chargeback e carrinho abandonado?
- Existe ambiente de testes (sandbox) ou uma forma de disparar eventos de teste sem pedidos reais?
- Em reembolso parcial, qual campo informa o valor reembolsado?

**6. Recuperação de carrinho nativa (e-mail).**
- Conseguimos saber, por carrinho, se a Yever já enviou o e-mail de recuperação e quando? Por exemplo, por um campo no `cart_abandoned` ou em `GET /cart/list`.
- Dá para configurar a frequência ou desativar a recuperação por carrinho, para evitar duplicidade com outros canais?

**7. Dados pessoais (LGPD).**
- Em relação aos dados da loja, a Yever atua como operadora?
- Onde os dados são processados e armazenados (país/região)?
- Por quanto tempo os dados enviados nos webhooks ficam retidos?
- Há algum contrato ou termo de tratamento de dados (DPA) que possamos consultar?

Se houver documentação técnica atualizada (webhooks, API e exemplos de payload com `properties`), agradecemos o link.

Obrigado!
Equipe Vitre Decor

---
*Nota interna (não enviar):*
- *Por que cada resposta importa:* as respostas 1 e 2 decidem se a "venda confirmada" pode ser atribuída à ValerIA. As respostas 3 e 4 definem a configuração segura. As 5 e 6 definem a recuperação de carrinho sem duplicar mensagens. A 7 entra na política de privacidade.
- *O que a mensagem não contém:* nenhuma credencial, nenhum dado de cliente, nenhum número de pedido real.
