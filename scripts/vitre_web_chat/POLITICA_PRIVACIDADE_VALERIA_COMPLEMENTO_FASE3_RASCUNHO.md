# Rascunho do complemento à Política de Privacidade da Vitre Decor (ValerIA): mensuração de compras (Fase 3.1)

> **RASCUNHO PARA APROVAÇÃO. NÃO PUBLICAR.**
> Acrescenta-se à seção da ValerIA já publicada (Fase 2). Não substitui nenhum trecho.
> Precisa ser aprovado antes de ligar em produção a marca técnica (`attribution`), o recebimento de eventos da Yever (`yeverEvents`) ou a coleta dos identificadores de jornada (`attributionJourney`).
> Revisão jurídica recomendada.

---

### Mensuração dos resultados da ValerIA

Para saber se a ValerIA está ajudando de verdade os clientes a encontrar e comprar o que procuram, a Vitre Decor mede, de forma pseudonimizada, a relação entre as conversas com a ValerIA e as compras feitas na loja.

**Que informações usamos**
- **Eventos da conversa:** produtos recomendados, produtos adicionados ao carrinho pelo chat, visualização do carrinho e clique em "Finalizar minha compra". São registrados com data e hora e sem o conteúdo das mensagens.
- **Identificadores técnicos:**
  - uma marca técnica pseudônima (`_valeria`) gravada nos itens que você adiciona pelo chat; ela não contém seu nome nem dados de contato e não permite acessar a conversa;
  - quando ativado, um código derivado (resumo criptográfico irreversível) do identificador do seu carrinho na loja e do identificador técnico de navegação do Google Analytics. Não guardamos esses identificadores originais.
- **Dados do pedido recebidos da Yever,** nossa plataforma de checkout e pagamento: número do pedido, situação (pendente, pago, cancelado, reembolsado, contestado), produtos, quantidades e valores (produtos, descontos, frete e total), forma de pagamento, número de parcelas e os parâmetros de campanha que já acompanham o pedido.
  - **Não recebemos nem armazenamos** para esta finalidade nome, CPF, e-mail, telefone, endereço, dados de cartão, códigos Pix ou boleto, nem links de pagamento.

**Para que usamos**
- Medir quantos pedidos pagos tiveram participação comprovada da ValerIA, quanto foi vendido dos itens que ela ajudou a escolher e o custo dessa ajuda.
- Conferir a situação real do pagamento diretamente na Yever, para não contar como venda um pedido que não foi pago, foi cancelado ou foi reembolsado.
- Identificar, de forma agregada, etapas em que compras costumam ser interrompidas, para melhorar produtos, informações e a experiência de compra.

Não usamos essas informações para decisões automatizadas sobre você, para publicidade personalizada nem para enviar mensagens. Qualquer comunicação de recuperação de compra, por e-mail ou WhatsApp, terá informação e fundamento próprios, apresentados antes de qualquer envio.

**Base legal**
Legítimo interesse da Vitre Decor em avaliar e melhorar seu atendimento e sua loja (art. 7º, IX, da LGPD), com dados pseudonimizados e minimizados. Você pode se opor a qualquer momento.

**Compartilhamento entre sistemas**
- As informações circulam apenas entre a loja (Shopify), a plataforma de checkout e pagamento (Yever) e o sistema interno da Vitre Decor (infraestrutura Google Firebase), que é onde fica a mensuração.
- A consulta à Yever é feita por canal autenticado e apenas para leitura.
- Não há venda nem cessão desses dados a terceiros.

**Retenção**

| Registro | Prazo |
|---|---|
| Eventos da conversa | O mesmo da conversa (ver seção de retenção da ValerIA) |
| Registros técnicos de recebimento de eventos | 90 dias |
| Carrinhos abandonados registrados | 180 dias |
| Registros de pedidos usados na mensuração (sem dados pessoais diretos) | Até 5 anos, alinhado aos registros comerciais da loja |

Os registros fiscais e financeiros do pedido mantidos pela Shopify e pela Yever seguem as obrigações legais próprias dessas plataformas e da Vitre Decor, independentemente da ValerIA.

**Exclusão e direitos**
- Ao usar **"Apagar esta conversa"**, apagamos a conversa, os eventos dela e **desfazemos o vínculo** entre a conversa e qualquer pedido: o pedido deixa de ser atribuído à ValerIA e a marca técnica é removida do nosso registro.
- O pedido em si continua existindo como registro comercial da loja, sujeito às obrigações legais aplicáveis, e deixa de ter qualquer ligação com a conversa.
- Você pode exercer seus direitos de acesso, correção, oposição e eliminação pelo e-mail **vitredecor@gmail.com**.

**Atendimento × registros financeiros**
- **Registros de atendimento:** as conversas com a ValerIA e a equipe. Podem ser apagados por você.
- **Registros financeiros:** pedidos, pagamentos, reembolsos e notas. São mantidos pelos prazos legais, mesmo depois da exclusão da conversa, sem vínculo com ela.

---

## Notas internas (não publicar)

1. O consentimento atual do chat refere-se só à **continuidade daquele atendimento**. **Não** autoriza recuperação por WhatsApp ou e-mail; isso exige fundamento próprio e texto separado (Fase 3.4).
2. Ativação: aprovar este texto, publicar, e só então ligar `attribution`, `yeverEvents` e `attributionJourney`.
3. O identificador do GA é usado só como **indício** ("possível"), nunca como prova. Se preferir não tratá-lo, deixe `attributionJourney` desligada: a camada 1 não depende dele.
