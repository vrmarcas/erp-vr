# Rascunho do complemento à Política de Privacidade da Vitre Decor (ValerIA): mensuração de compras (Fase 3.1)

> **RASCUNHO PARA APROVAÇÃO — NÃO PUBLICAR.** Revisão 2 (2026-12-10).
> Acrescenta-se à seção da ValerIA já publicada (Fase 2); não substitui nenhum trecho dela.
> Só depois de aprovado e publicado podem ser ligados em produção:
> - a marca técnica nos itens (`attribution`);
> - o recebimento de eventos da Yever (`yeverEvents`, `paymentReconciliation`);
> - a coleta dos códigos de jornada (`attributionJourney`).
>
> Revisão jurídica recomendada.

---

### Mensuração dos resultados da ValerIA

A Vitre Decor quer saber se a ValerIA ajuda de fato os clientes a encontrar e comprar o que procuram. Para isso, relacionamos as conversas com a ValerIA às compras feitas na loja, usando identificadores **pseudonimizados**.

Pseudonimizado não significa anônimo. Os identificadores abaixo não revelam, sozinhos, quem você é, mas continuam sendo dados pessoais pela Lei Geral de Proteção de Dados (LGPD) e são tratados como tal.

#### Que informações usamos

1. **Eventos da conversa.** Produtos recomendados, produtos adicionados ao carrinho pelo chat, visualização do carrinho e clique em "Finalizar minha compra", com data e hora. Não incluem o texto das mensagens.
2. **Marca técnica nos itens.** Quando você adiciona um produto pelo chat, gravamos no item do carrinho uma marca pseudônima (`_valeria`), derivada por função criptográfica do identificador da sua sessão de conversa. Ela não contém seu nome nem seus contatos e não dá acesso à conversa. Serve para reconhecer, no pedido pago, os itens escolhidos com ajuda da ValerIA.
3. **Códigos de jornada,** só se essa medição for ativada. No clique em "Finalizar minha compra", o chat calcula no seu navegador e envia:
   - um código derivado (*hash*) do identificador do seu carrinho na loja;
   - um código derivado do identificador de navegação do Google Analytics, que a loja e a plataforma de checkout já utilizam.

   Não guardamos os identificadores originais. Os códigos derivados também são dados pseudonimizados. O código ligado ao Google Analytics **nunca é usado sozinho como prova** de que uma compra veio de uma conversa.
4. **Dados do pedido recebidos da Yever,** nossa plataforma de checkout e pagamento:
   - número do pedido e situação (aguardando pagamento, pago, cancelado, reembolsado ou contestado);
   - produtos e quantidades;
   - valores de produtos, descontos, frete e total;
   - forma de pagamento e número de parcelas;
   - parâmetros de campanha que já acompanham o pedido (utm);
   - etapa em que um checkout foi interrompido, quando a Yever registra um carrinho abandonado.

   **Não recebemos nem armazenamos** para esta finalidade: nome, CPF, e-mail, telefone, endereço, dados de cartão, códigos Pix ou boleto, nem links de pagamento ou de checkout.

#### Para que usamos

- **Confirmar o pagamento.** Antes de considerar uma compra como paga, consultamos a situação do pedido diretamente na Yever, por canal autenticado e apenas de leitura. Notificações não confirmadas não contam como venda. Cancelamentos, reembolsos e contestações são registrados e descontados.
- **Atribuição comercial.** Medimos quantos pedidos pagos tiveram participação **comprovada** da ValerIA (por exemplo, o item pago traz a marca técnica de uma conversa real dos últimos 7 dias) e quanto foi vendido desses itens. Indícios sem comprovação ficam registrados como "possíveis" e **não** entram nos resultados oficiais.
- **Melhoria da loja,** de forma agregada: entender em que etapas as compras costumam ser interrompidas, para melhorar produtos, informações e a experiência de compra.

Não usamos essas informações para decisões automatizadas que produzam efeitos jurídicos ou significativos sobre você, para publicidade personalizada nem para enviar mensagens.

Hoje **não há** comunicação de recuperação de compra por e-mail ou WhatsApp feita a partir desses dados. Se isso vier a existir, será informado antes, com fundamento e opções próprias.

#### Base legal

Legítimo interesse da Vitre Decor em avaliar e melhorar seu atendimento e sua loja (art. 7º, IX, da LGPD), com dados pseudonimizados e limitados ao necessário. Você pode se opor a esse tratamento a qualquer momento.

#### Compartilhamento entre sistemas

As informações circulam apenas entre:
- a loja virtual (Shopify);
- a plataforma de checkout e pagamento (Yever);
- o sistema interno da Vitre Decor, hospedado na infraestrutura Google Firebase, onde a mensuração é feita.

A consulta à Yever é autenticada e somente de leitura. Não vendemos nem cedemos esses dados a terceiros.

#### Retenção

| Registro | Prazo |
|---|---|
| Eventos da conversa | O mesmo prazo da conversa (ver a seção de retenção da ValerIA) |
| Registros técnicos de recebimento de eventos da Yever | Até 90 dias |
| Registros de checkouts interrompidos | Até 180 dias |
| Registros de pedidos usados na mensuração (sem dados de contato) | Até 5 anos, prazo compatível com os registros comerciais da loja |

#### Exclusão e seus direitos

- Ao usar **"Apagar esta conversa"**, apagamos a conversa e seus eventos e **desfazemos o vínculo** entre ela e qualquer pedido: o pedido deixa de ser atribuído à ValerIA, e a marca técnica é removida do nosso registro de mensuração.
- O pedido continua existindo como registro comercial da loja, sem ligação com a conversa.
- Você pode pedir acesso, correção, oposição, eliminação e informações sobre compartilhamento pelo e-mail **vitredecor@gmail.com**.

#### Registros de atendimento e registros financeiros

- **Registros de atendimento:** as conversas com a ValerIA e com a equipe. Você pode apagá-los.
- **Registros financeiros e fiscais:** pedidos, pagamentos, reembolsos e notas. São mantidos pela Vitre Decor, pela Shopify e pela Yever pelos prazos exigidos em lei, mesmo depois da exclusão de uma conversa, e sem vínculo com ela.

---

## Notas internas (não publicar)

1. O consentimento atual do chat cobre só a **continuidade daquele atendimento**. Ele **não** autoriza recuperação por WhatsApp ou e-mail, que exigirá fundamento e texto próprios (Fase 3.4).
2. **Retenção automática:** os documentos já têm o campo `retencaoAte`, mas a política de TTL do Firestore **ainda não está configurada**. Configurar antes de ativar em produção, para que os prazos acima sejam cumpridos automaticamente, ou rodar uma limpeza programada.
3. O item 3 (códigos de jornada) só vale se `attributionJourney` for ligada. Se preferir não tratar o identificador do Google Analytics, mantenha essa flag desligada; a camada 1 não depende dele.
4. Os prazos de 90, 180 dias e 5 anos são propostas técnicas; ajuste com o jurídico.
