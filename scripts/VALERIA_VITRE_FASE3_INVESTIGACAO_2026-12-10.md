# ValerIA Vitre 3.0: investigação, arquitetura e MVP de recuperação e atribuição de vendas

Data: 2026-12-10. Escopo: somente leitura. Nada foi alterado em produção, na Shopify ou na Yever, nenhuma mensagem foi enviada e não houve chamada paga à OpenAI.

Branch: `feat/valeria-vitre-sales-recovery`, criado a partir do origin/master 7d4eeb2. Worktree: `~/.claude-safe-worktrees/valeria-vitre-sales-recovery`.

Legenda das evidências:
- **[V-painel]**: visto no painel da loja, em modo leitura.
- **[V-doc]**: documentação oficial.
- **[V-código]**: código do repositório.
- **[I]**: inferência, ainda precisa de prova.

---

## Resumo executivo (1 minuto)

1. **A Yever já entrega o que a Fase 3 precisa: webhooks e API oficiais.** Há `order_created`, `order_paid`, `order_updated` (cancelado, reembolsado, chargeback) e `cart_abandoned`, este último com a etapa do abandono e um link oficial de recuperação (`checkout_url`). Na loja, nenhum webhook e nenhuma chave de API estão configurados.
2. **Toda compra paga na Yever vira pedido na Shopify, pelo canal "Vitre - Yever".**
   - O pedido traz status Pago ou Pagamento pendente, o ID da Yever nas tags, UTMs, `referring_site` e parcelas nos atributos.
   - Portanto existe uma fonte confiável de compra confirmada.
3. **Hoje a Vitre não tem nenhuma recuperação ativa.**
   - Yever: os e-mails de recuperação estão vazios e não há mensagens de carrinho abandonado por WhatsApp.
   - Shopify: o Messaging não está instalado, o Flow não tem fluxos e os checkouts abandonados nativos aparecem como "e-mail não enviado".
   - Não há o que duplicar. A ValerIA também não precisa criar um sistema concorrente: o melhor é **usar a régua nativa da Yever para e-mail e alimentar a ValerIA com os eventos**.
4. **O Web Pixel da Shopify não serve para atribuir compras.**
   - Com checkout externo, os eventos `checkout_*` não disparam na Shopify [V-doc + I].
   - O pixel preparado na Fase 2 deve ser **abandonado como mecanismo de atribuição**.
5. **O ponto ainda não provado é este:** a Yever copia a propriedade oculta `_valeria` (ou um atributo do carrinho) para o pedido? Ninguém documenta isso. Há três caminhos, em camadas (seção F); o primeiro precisa de **um único pedido real assistido** para ser comprovado.
6. **O volume é baixo: 9 pedidos em 30 dias na Shopify.**
   - Receita assistida e recuperada pode ser medida com rigor.
   - Receita **incremental** não tem significância estatística nesse volume. Ela deve ficar explicitamente fora do painel por enquanto.

---

## A. Estado atual da ValerIA em produção (verificado em 2026-12-10)

- **Versões e código:**
  - widget 1.5.6-fase2 servido;
  - Functions `valeriaWebChat` e `valeriaWebCatalogSync` de 8b2c179 (2026-12-10 00:39Z);
  - origin/master 7d4eeb2.
- **Flags:** `/status` mostra `enabled` e `aiEnabled` ligados. `cartAdd`, `cartView`, `complements`, `upsell`, `combos`, `metrics` e `knowledge` estão ligadas. `attribution` está desligada.
- **Limite de IA:** R$ 5/dia, com reserva transacional (`valeria_channel_budget`).
- **Master local:** `ERP VR - go-live` está no master dbd4c25, **99 commits atrás** do origin, com alterações não commitadas. **Não foi tocado.**
- **Uso real (últimos 30 dias, `resumo_metricas_web.js`):** 6 conversas, 1 checkout clicado e US$ 0,02 de IA. Quase tudo isso são os nossos testes, porque o resumo não exclui `isTeste` (defeito, ver B).
- **Desligamento emergencial permanente:** `scripts/VALERIA_VITRE_DESLIGAMENTO_EMERGENCIAL.md`, nesta branch. Tem quatro níveis, opção sem terminal pelo Console do Firebase e opção pela Shopify caso o Firebase esteja fora.

## B. O que já existe e pode ser reaproveitado [V-código]

| Peça | Onde | Uso na Fase 3 |
|---|---|---|
| Eventos com dedupe (`valeria_web_events`, id = sha256(sessão+clientEventId)) | `commerce.ts:240`, `web_atendimento_store.ts:452` | Base do funil: `cart_add/remove/change`, `checkout_click`, `cart_view`, `dismiss`, `product_recommended`, `cart_proposal_*`, `complement/upsell_shown`, `card_click` |
| Agregado diário anônimo `valeria_web_metrics_daily` | idem | Contagens históricas que sobrevivem à exclusão de conversas |
| Contadores por atendimento `webMetrics` | idem | Funil por conversa |
| Tag `_valeria` = `vlr_` + 16 hex do sessionHash | `commerce.ts:117`, widget `:434` (só com `attribution`) | Chave de atribuição. Já está pronta |
| `valeria_web_orders` com dedupe e exclusão no forget | `web_chat_http.ts:363-392` | Reaproveitar a coleção. Trocar a origem: sai o pixel, entra o webhook |
| `webContext` / `resumoComercial` (produtos de interesse, dúvidas pendentes, finalidade, orçamento, presente, personalização, recusados) | `conversation_context.ts`, `web_turn.ts` | Matéria-prima da retomada e das objeções, sem IA nova |
| `encaminhadoWhatsapp` + `whatsapp_intent` (motivo, medidas, quantidade, `clicouEm`, `envioConfirmado:false`) | `web_atendimento_store.ts:328-353` | Funil de personalização. Já distingue intenção de clique |
| Sessão de 72h, `maybeAskContinue`, forget completo, `isTeste` | `web_session.ts`, widget | Regras de continuidade e isolamento já corretas |
| Atendimentos no ERP: aba E-commerce, "Resumo comercial (site)", campos `leadId/clienteId/orcamentoId` (hoje nulos) | `index.html:38895`, `:39726`, `:39752` | Ponto de ligação com CRM e orçamentos |
| `vitre_orcamentos` (status até `pago`) e CRM `crm_leads` | `index.html:26318`, `:28025` | Acompanhar personalizações, sem recriar o CRM |
| `marketing_daily_metrics` (modelo diário já com Rule) | `index.html:44466`, `firestore.rules:85` | Modelo para o painel do ERP |

**Defeitos encontrados, todos pequenos e sem impacto na venda:**
- `resumo_metricas_web.js` não exclui conversas de teste e soma o custo de IA sem filtrar o período.
- `whatsapp_click` está implementado, mas nunca é chamado.
- O ERP não lê `encaminhadoWhatsapp`, `webMetrics` nem `valeria_web_metrics_daily`, e não existe Rule de leitura para `valeria_web_*`.
- A "Inteligência Comercial" do ERP (`pg-inteligencia`) está fora do menu e usa apenas orçamentos.

## C. Capacidades oficiais verificadas da Shopify

- **[V-doc] Carrinho AJAX:** `/cart.js` expõe `token`, `attributes` e `items[].properties`.
  - Propriedades com `_` ficam ocultas na loja, mas visíveis no admin e na Ajax API.
  - Atributos com `__` **não** são expostos na Ajax API, então a Yever não os receberia [I].
- **[V-doc] Web Pixels / Customer Events:** existem `page_viewed`, `product_viewed`, `product_added_to_cart`, `product_removed_from_cart`, `cart_viewed` e `checkout_*`.
  - Os pixels rodam apenas em superfícies da Shopify (loja, checkout Shopify, página de obrigado).
  - [I] Com a Yever, `checkout_started` e `checkout_completed` **não disparam**.
  - Os pixels dependem de consentimento (`customerPrivacy`).
- **[V-doc] Webhooks:** existem `orders/create`, `orders/paid`, `orders/updated`, `orders/cancelled`, `refunds/create` e `carts/create|update`.
  - Assinatura HMAC (`X-Shopify-Hmac-Sha256`).
  - Até 8 retentativas em 4h; a assinatura é apagada após 8 falhas.
  - Duplicatas são possíveis (deduplicar por `X-Shopify-Webhook-Id`) e a ordem de entrega não é garantida.
- **[V-doc] Custom apps:** desde 01/01/2026 não dá mais para criar custom app pelo admin; apps novos vêm do Dev Dashboard. Pedidos são "dados protegidos": para atribuição basta o Nível 1, sem nome, e-mail ou telefone.
- **[V-doc] Status de pagamento:** `displayFinancialStatus` (PAID, PENDING, REFUNDED, PARTIALLY_REFUNDED, VOIDED…), `cancelledAt`, `test`, `sourceName`/`sourceIdentifier`. Num pedido criado pela Yever, o "Pago" é **declarado pela Yever**, não verificado por gateway da Shopify.
- **[V-doc] Checkout abandonado nativo e automações** (Messaging, Flow) **só enxergam o checkout da Shopify.** Não veem a Yever.
- **[V-doc] Cart permalink** `/cart/{variant}:{qty}?storefront=true` aceita `attributes` e `properties` (só no 1º item). Não existe restauração oficial de carrinho pelo token.
- **[V-painel] Apps instalados:**
  - de terceiros: Claude Connector, Microsoft Clarity, Simprosys Google Shopping, BK Reviews, Search & Discovery, ERP Olist, Flow;
  - custom apps do Grupo Arcus: "Vitre - Yever" (é por ele que os pedidos entram), "Dash Ongoing - Vitre" e "Vitre - Catálogo Revisão".

## D. Capacidades oficiais verificadas da Yever

Documentação: https://docs.yever.com.br/developers/index.html

- **[V-doc] API REST** (`https://api.yever.com.br/api/v1`, Bearer token gerado em Configurações > API):
  - endpoints `GET /order/list`, `GET /cart/list` (abandonados), `GET /product/list`, cupons e cashback;
  - filtros por `reference`, `status` e datas;
  - **não há ambiente de homologação**.
- **[V-doc] Webhooks** (Configurações > Webhook):
  - Eventos de pedido: `order_created`, `order_updated`, `order_paid` e `order_sent`.
  - `cart_abandoned`, que só dispara se o nome do cliente tiver sido preenchido. Traz `last_step` (`client`, `delivery`, `shipment`, `payment`, `card_refused`, `order`) e `checkout_url` de recuperação.
  - Status do pedido: `pending_payment`, `paid`, `refunded`, `charged_back`, `canceled`.
  - Pix e boleto pendentes chegam como `order_created` com `pending_payment`.
  - Cada evento tem `event_id`, um UUID que se repete nas retentativas e permite idempotência.
  - Até 4 reenvios (~5, 15, 30 e 50 min).
  - **Autenticação fraca:** só um campo `token` no corpo, sem HMAC.
  - Não há eventos de "checkout iniciado" nem de "Pix gerado".
- **[V-doc] Campos de correlação:**
  - `reference` (pedido e carrinho), `cart_reference`;
  - `products[].variant_id`;
  - `utms`;
  - `marketing_tracking` (`ga_client_id`, `ga_session_id`, `fbp`, `fbc`, `gclid`, `fbclid`).
  - **Não há** campo genérico de metadados nem documentação sobre copiar propriedades do carrinho.
- **[V-painel] Situação na loja:**
  - Configurações > Webhook: **nenhum** cadastrado.
  - Configurações > API: **nenhuma** chave.
  - Integrações conectadas: Shopify, Google Analytics, Google Tag Manager, Melhor Envio.
  - Integrações disponíveis e não usadas: Reportana, ActiveCampaign, RD Station, Klaviyo, Utmify, SMS Funnel e outras.
- **[V-painel] Gestão:** a Yever lista carrinhos abandonados (10 na primeira página, de R$ 13 a R$ 1.490) e cartões recusados, com um ícone para contato manual, e oferece link de pagamento.
- **[V-site oficial] Taxas a partir de:** Pix 0,99%, cartão 3,19–3,49%, checkout 1,40%. Webhooks e API **não têm custo publicado**; [I] o plano atual parece incluí-los, porque as telas estão liberadas.

## E. Automações de recuperação existentes [V-painel]

| Mecanismo | Situação |
|---|---|
| E-mails de recuperação da Yever (até 3 por etapa) | **Não configurado** (lista vazia) |
| Mensagens de carrinho abandonado por WhatsApp na Yever | **Não configurado** (lista vazia) |
| E-mails por status do pedido (Yever) | Existe a tela; o conteúdo não foi auditado |
| Shopify: e-mail de checkout abandonado / Messaging | Messaging não instalado; os 7 checkouts nativos estão "e-mail não enviado / não recuperado" |
| Shopify Flow | Instalado, **sem fluxos** |
| Cupons de recuperação | Nenhum encontrado (a home da Yever mostra "Criar cupom" como concluído, mas não se trata de cupom de recuperação) |
| Apps de recuperação (Reportana, etc.) | Não conectados |
| Recuperação manual pela equipe | Possível pelo ícone de contato na lista de abandonados da Yever; não há evidência de uso |

**Conclusão:** hoje não há duplicidade possível. Quando houver recuperação externa, a régua de e-mail deve ficar com a **Yever** (nativa, sem custo, com link oficial). A ValerIA entra com inteligência (contexto, objeção, produto) e com a recuperação **dentro do site**.

## F. Mecanismo recomendado de atribuição de vendas

São três camadas, da mais forte para a mais fraca. Toda venda recebe o rótulo da camada que a ligou à conversa.

1. **Determinística por item:** ligar a flag `attribution`, que já existe; o widget grava `_valeria` nos itens adicionados pelo chat.
   - Ao receber o pedido (webhook Yever ou Shopify), procurar `_valeria` nas propriedades do item.
   - **Ainda não está provado que a Yever copia a propriedade.** Se copiar, essa camada vale para "Produto adicionado pela ValerIA" e "Receita de itens adicionados".
2. **Determinística por carrinho:** no clique "Finalizar compra" no chat, registrar o `cart.token` da Shopify e o `ga_client_id` (cookie `_ga`, que a Yever já recebe hoje).
   - Cruzar com `marketing_tracking.ga_client_id` e os `variant_id` do pedido em até 7 dias.
   - Rótulo: "pedido com checkout iniciado pelo chat".
3. **Por participação:** mesmo `ga_client_id`, com conversa comercial dentro da janela e sem checkout pelo chat.
   - Rótulo: "pedido assistido por conversa", sempre separado das camadas 1 e 2.

O que **não** fazer:
- Não alterar `utm_*`, para não contaminar Meta Ads, Google Ads e GA4.
- Não colocar token de sessão em URL.
- Não usar o Web Pixel para atribuir compras.

O `_valeria` é um pseudônimo derivado por hash; o token da sessão nunca é exposto.

**Janela e regras explícitas:**
- Janela de 7 dias entre a última interação comercial e a criação do pedido.
- Cada pedido conta uma única vez (chave = `reference` da Yever).
- Prioridade: camada 1 > 2 > 3.

## G. Como comprovar compras efetivamente pagas

- **Fonte primária:** webhook da Yever `order_paid` / `order_updated`, deduplicado por `event_id`.
  - Como o webhook não tem HMAC, **nunca confiar só no corpo.**
  - Ao receber, confirmar com `GET /order/list?reference=` na API da Yever (pull autenticado) **ou** com o pedido Shopify do canal "Vitre - Yever".
- **Pago conta como receita somente quando:** `status=paid`, não cancelado e não de teste.
- **Cancelamentos e reembolsos:** `refunded`, `charged_back` e `canceled` revertem a receita, com lançamento negativo datado.
- **Pix e boleto pendentes:** contam como pedido pendente e **nunca** como receita.
- **Nenhuma confirmação vinda do navegador** é aceita.

## H. Como identificar possíveis abandonos

| Sinal | Tipo | Fonte |
|---|---|---|
| Itens no carrinho pelo chat sem `checkout_click` por 24h | possível abandono (inferido) | eventos existentes |
| `checkout_click` sem pedido em 24h | possível abandono de checkout (inferido) | eventos + webhook |
| `cart_abandoned` da Yever com `last_step` | **abandono confirmado pela Yever** (observado) | webhook |
| `card_refused` | pagamento recusado (observado) | webhook |
| `order_created` com `pending_payment` sem `order_paid` em 48h | Pix/boleto não pago (observado + prazo) | webhook |

Fechar a página **não** é evento. Uma venda posterior sem ação de recuperação **não** é "venda recuperada".

## I. Estratégia recomendada de recuperação dentro do site

- **Gatilho:** só quando o próprio visitante abre o chat ou volta, dentro da sessão de 72h que já existe. Nada de abrir o chat sozinho.
  - No máximo uma sugestão por visita e no máximo duas por oportunidade.
  - Para sempre, se o visitante dispensar.
- **Conteúdo:** montado sem IA, a partir de `resumoComercial` / `webContext` e do `/cart.js` ao vivo.
  - Se o carrinho tem itens: "Você deixou algumas peças no seu carrinho…" com Ver carrinho, Finalizar compra, Tirar dúvida e Dispensar.
  - Se o carrinho está vazio e havia itens: lista dos produtos com **preço e estoque atuais**, e o cliente confirma a adição.
  - Se só havia interesse: retomada neutra ("Você estava escolhendo… quer continuar?").
- **Sem pedido confirmado:** a linguagem é neutra; nunca dizer "você não comprou". Se o pedido já foi pago, não oferecer recuperação.
- **Sessão expirada (72h):** sem retomada personalizada. Não ressuscitar dados.

## J. Estratégia futura de WhatsApp e e-mail

- **E-mail:** usar a régua **nativa da Yever** (até 3 e-mails por etapa, link oficial `checkout_url`, sem custo extra).
  - A Vitre só escreve os textos.
  - O único fundamento é a relação de compra iniciada no checkout, sob responsabilidade da Yever e da Vitre. Revisar com jurídico.
  - A ValerIA **não** manda e-mail próprio, o que evita duplicidade.
- **WhatsApp:**
  - **Opção A, oficial:** Cloud API da Meta (ainda em análise), com **template de marketing aprovado** e opt-in **específico para recuperação/marketing**, separado do consentimento de continuidade do atendimento. Custo por conversa de marketing no Brasil conforme a tabela da Meta; validar o valor vigente antes.
  - **Opção B, sem custo:** a equipe usa o ícone de contato manual da Yever e o resumo da ValerIA no ERP.
  - Em qualquer opção:
    - opt-out ("SAIR") registrado;
    - limite de 1 mensagem por oportunidade;
    - deduplicação contra a régua de e-mail da Yever;
    - nunca para quem já pagou.
- Dados de contato colhidos para o handoff **não** são usados em recuperação sem novo fundamento.

## K. Modelo proposto de inteligência de objeções

Cada objeção é registrada com três dados: `motivo`, `origem` e `evidência`.

- **Origem:**
  - `declarado`: o cliente disse;
  - `indicio`: houve um comportamento observado (por exemplo, perguntou o frete e depois parou; houve `card_refused`; houve `pending_payment` vencido);
  - `hipotese`: inferência comercial, nunca mostrada ao cliente como fato;
  - `desconhecido`.
- **Motivos:** preço, frete, prazo_producao, prazo_entrega, medidas, material, conservacao, forma_pagamento, parcelamento, personalizacao, indecisao, indisponivel, problema_checkout, pagamento_nao_concluido, desconhecido.
- **Como classificar, em ordem:**
  1. Regras determinísticas sobre os intents e o contexto que já existem (perguntas de medida, frete, parcelas, personalização) e sobre os eventos da Yever.
  2. IA **só** no resumo que já é gerado no handoff, que já tem `duvidasPendentes`.
  3. Nenhuma chamada nova à OpenAI por evento.

## L. Integração com atendimentos e CRM do ERP

- **Reaproveitar o próprio documento de atendimento**, sem criar coleção paralela de "oportunidades":
  - novo campo `oportunidade {estado, motivo/origem, abertaEm, encerradaEm, resultado}`;
  - preencher `orcamentoId` / `leadId`, que já existem e estão nulos.
- **Etapas da personalização:**
  - intenção (`encaminhadoWhatsapp.em`) → clique (`clicouEm`) → mensagem recebida (só com a Cloud API ou marcação humana) → atendimento humano → orçamento (`vitre_orcamentos`, status existente) → enviado → aprovado → venda (`pago`).
  - O clique em wa.me **nunca** vira "mensagem enviada".
- **ERP:** um bloco "Oportunidade" no painel "Resumo comercial (site)" que já existe, sem tela nova.

## M. Indicadores que já podem ser medidos (com os dados atuais)

Conversas (excluindo testes, depois da correção), conversas com intenção comercial, nomes informados, produtos recomendados e mais recomendados, cliques em cartões, adições ao carrinho (eventos, itens, R$ no catálogo), complementos, upgrades e combinações mostrados e aceitos, visualizações de carrinho, cliques em finalizar compra, encaminhamentos humanos, intenções de personalização e custo de IA.

Denominadores:
- conversão de recomendação para adição = sessões com adição ÷ sessões com recomendação (por sessão, não por evento);
- conversão de adição para clique = sessões com checkout_click ÷ sessões com adição.

## N. Indicadores que dependem de novas integrações

- **Precisam do webhook ou da API da Yever:** compras confirmadas, receita assistida (por camada), receita de itens adicionados, ticket médio assistido, cancelamentos e reembolsos, abandono confirmado, cartão recusado, Pix não pago, compras e receita recuperadas, taxa de recuperação e custo de IA por compra assistida.
- **Exige metodologia experimental:** receita incremental, com grupo de controle (por exemplo, 10–20% das sessões sem a sugestão de retomada). Com 9 pedidos por mês **não há poder estatístico**; marcar como "não medido".

## O. Custos estimados

- **Infraestrutura:**
  - Webhooks da Yever e da Shopify e chamadas à API são gratuitos (sem custo publicado).
  - Cada webhook é uma invocação de Function, dentro da cota gratuita do Firebase até milhões por mês.
  - Volume esperado: dezenas a centenas de eventos por mês, ou seja, **R$ 0**.
- **IA, custo medido na Fase 2:** cerca de US$ 0,0014 por chamada, ou seja, R$ 0,05–0,10 por conversa típica de 5–8 turnos.

| Volume mensal | Conversas | IA estimada | Webhooks/Functions | Total |
|---|---|---|---|---|
| Atual | ~100 | R$ 5–10 | R$ 0 | **≈ R$ 10** |
| 10× | ~1.000 | R$ 50–100 | R$ 0 | **≈ R$ 100** (respeitando o teto de R$ 5/dia, que limita a cerca de R$ 150/mês) |
| 30× | ~3.000 | bate no teto de R$ 5/dia | R$ 0 | **R$ 150** (teto atual, sem alteração) |

- A recuperação no site, a atribuição e as objeções **não acrescentam chamadas de IA**, porque são determinísticas.
- O WhatsApp oficial, se aprovado depois, tem custo por conversa de marketing da Meta (consultar a tabela vigente).
- O e-mail pela Yever não tem custo informado.

## P. Requisitos de privacidade (antes de ativar; nada foi publicado)

Acrescentar à política:

1. Vínculo pseudonimizado entre a conversa e o pedido, para medir resultados: o identificador `_valeria` no item do carrinho e o identificador técnico do Google Analytics (`_ga`). Indicar finalidade, base legal (legítimo interesse, com teste de balanceamento) e retenção (por exemplo, 12 meses).
2. Uso do contexto da conversa para sugerir a retomada da compra dentro do site, durante o prazo da sessão.
3. Recebimento de dados do pedido vindos da Yever e da Shopify: status, valores e produtos, **sem** nome, CPF, endereço ou cartão, que **não serão armazenados** pela ValerIA.
4. Comunicação de recuperação por e-mail ou WhatsApp, se e quando ativada: fundamento específico, opt-out e frequência.
5. Exclusão: o "Apagar esta conversa" também desfaz os vínculos de atribuição (o forget já apaga `valeria_web_orders`; manter assim).

## Q. Arquitetura proposta

```
Shopify (loja) ──widget── valeriaWebChat (existente)
     │ /cart.js            ├─ eventos (valeria_web_events, dedupe) ─ observados
     │ _valeria (flag)     ├─ checkout_click + cart.token + ga_client_id (novo, flag attribution)
     ▼                     └─ retomada no site (flag onsiteRecovery) ─ determinística
Yever checkout ──webhook──► valeriaCommerceWebhook (NOVA Function, mesmo codebase "valeria")
  order_created/paid/updated, cart_abandoned
     ├─ valida token do corpo + confirma via API Yever (GET /order/list?reference=)
     ├─ idempotência: valeria_commerce_events/{event_id}; ordem por updated_at
     ├─ valeria_web_orders/{reference} (reaproveitada): status, valores, camada de atribuição
     └─ atendimentos/{id}.oportunidade (inferido) + webMetrics/daily (observado)
ERP: painel "Resumo comercial (site)" + bloco Vitre na Inteligência (lê agregados)
```

- Nenhum polling contínuo. A API da Yever é usada só para confirmação pontual e para uma reconciliação diária leve.
- Nada de dado pessoal da Yever é persistido: só `reference`, status, valores, `variant_id` e as chaves de correlação.

## R. MVP recomendado

O MVP é **3.1 + 3.2, enxutos**, porque são os passos que geram valor e prova com menor risco:

1. **Corrigir as métricas:** excluir testes e filtrar o período do custo.
2. **Criar a Function `valeriaCommerceWebhook`,** com flag desligada, testada no emulador e na homologação com payloads da documentação.
3. **Ligar `attribution` e registrar `cart.token` e `ga_client_id` no clique de finalizar compra.**
4. **Prova real:** o primeiro pedido assistido mostra se o `_valeria` chega (camada 1) ou se vale a camada 2.
5. **Retomada no site,** com flag desligada até a validação.
6. **Relatório de funil e receita** pelo script (com camadas e denominadores) **antes** de qualquer painel no ERP.

## S. Etapas de implementação e critérios de conclusão

| Etapa | Entrega | Critério de pronto |
|---|---|---|
| 3.1a | Métricas corrigidas + definições (denominadores, janelas) | Resumo bate com os eventos brutos; testes excluídos |
| 3.1b | Webhook Yever + confirmação por API, flag `commerceWebhook` | Duplicata, evento fora de ordem e evento falso rejeitados (testes); pedido real pago registrado sem dados pessoais |
| 3.1c | Atribuição em camadas, flag `attribution` | 1 pedido assistido real comprovado ponta a ponta, com camada registrada; cancelamento e reembolso revertem |
| 3.2 | Retomada no site, flag `onsiteRecovery` | Mobile e desktop; frequência respeitada; dispensa permanente; nada aparece para quem já pagou; zero chamadas extras de IA |
| 3.3 | Oportunidades + objeções no atendimento + bloco no ERP | Origem (declarado/indício/hipótese) visível; personalização segue intenção → clique → orçamento sem pular etapas |
| 3.4 | Régua de e-mail da Yever (configuração pela Vitre) + plano de WhatsApp oficial | Aprovação expressa; textos revisados; opt-out; sem duplicidade |
| 3.5 | Bloco Vitre/ValerIA na Inteligência do ERP | Só métricas com dados reais; "não medido" explícito |

Todas as flags novas nascem desligadas: `commerceWebhook`, `attribution` (existente), `onsiteRecovery`, `objections`, `customRecovery`, `metricsExtended`, `waRecovery`, `emailRecovery`. Desligar qualquer uma delas não afeta a 2.0.

## T. Decisões que precisam da sua autorização

1. **Cadastrar um webhook na Yever e criar uma chave de API somente leitura** (Configurações > Webhook / API). Eu preparo a URL e você ou eu cadastramos com autorização; o token não é colado no chat.
2. **Ligar a flag `attribution` em produção.** Isso só grava `_valeria` nos itens adicionados pelo chat e é necessário para a prova da camada 1.
3. **Atualizar a política de privacidade** com os itens 1–3 da seção P, antes do passo 2.
4. **Confirmar com o suporte da Yever:**
   - se ela copia as propriedades do item ou os atributos do carrinho para o pedido e o webhook;
   - como validar o `token` do webhook;
   - qual o tempo até o `cart_abandoned`;
   - se o plano atual inclui API e webhooks.
5. **Aceitar o volume baixo:** receita incremental fica como "não medida" até haver volume ou um teste A/B aprovado.
6. **(Fase 3.4) Recuperação externa:** quem ativa a régua de e-mail da Yever e a decisão sobre WhatsApp oficial.

## U. Bloqueadores reais

1. **Propagação do `_valeria` pela Yever:** sem documentação e sem homologação na Yever. A prova exige um pedido real assistido (de um cliente) ou a resposta do suporte. A camada 2 contorna isso parcialmente.
2. **Autenticação do webhook da Yever sem HMAC:** resolvido pela confirmação via API, que por sua vez depende da chave de API (decisão T1).
3. **Custom app da Shopify:** não dá mais para criar pelo admin. Se for preciso o webhook da Shopify (alternativa à Yever), só via Dev Dashboard. **Não é necessário no MVP**, já que a Yever basta.
4. **Volume:** 9 pedidos por mês limita qualquer conclusão estatística.

Não há bloqueador para começar a 3.1a / 3.1b em código, homologação e emulador.

## V. Próximo passo recomendado

Autorizar a **etapa 3.1**, com estes limites:
- desenvolvimento na branch;
- correção das métricas;
- Function de webhook com flag desligada e testada no emulador e na homologação, sem deploy em produção.

Em paralelo, a Vitre pergunta à Yever os quatro pontos do item T4. Com as respostas, decidimos juntos os itens T1–T3 e fazemos a prova com um pedido real.
