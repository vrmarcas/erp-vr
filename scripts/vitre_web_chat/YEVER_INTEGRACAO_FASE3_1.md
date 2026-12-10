# ValerIA Vitre 3.1: integração Yever, atribuição e métricas comerciais

**Situação:** implementado e testado só localmente, no branch `feat/valeria-vitre-sales-recovery`.

- Nada foi publicado nem mesclado, e nenhuma flag foi ligada.
- Nada foi cadastrado na Yever e nenhuma credencial foi gerada.

**Fonte oficial usada:** https://docs.yever.com.br/developers/index.html (consultada em 2026-12-10).

---

## 1. O que entrou nesta etapa

| Peça | Arquivo | Estado |
|---|---|---|
| Correção das métricas: testes excluídos, período em dias de Brasília, custo filtrado, "não medido" ≠ 0 | `scripts/vitre_web_chat/resumo_metricas_web.js` + `lib/metricas_core.js` | Pronto. O script só lê dados, então pode ser usado já, sem deploy |
| Marca de teste e dia (BRT) em cada evento; agregado diário `c` (real) separado de `t` (teste) | `web_atendimento_store.ts` (`recordCommerceEvent`) | Pronto, entra no próximo deploy |
| Validação estrita do webhook, com minimização de dados pessoais | `commerce_yever/yever_payload.ts` | Pronto |
| Estado do pedido: upsert por `reference`, eventos fora de ordem e repetidos | `commerce_yever/yever_state.ts` | Pronto |
| Confirmação financeira pela API oficial (somente leitura) | `commerce_yever/yever_api.ts` | Pronto; depende de credencial |
| Atribuição em camadas (confirmada / possível / não atribuída) | `commerce_yever/attribution.ts` | Pronto; camada 2 isolada em adaptador |
| Shopify como fonte complementar (casamento sem duplicar) | `commerce_yever/shopify_reconcile.ts` | Função pronta, **não conectada** (exige permissão `read_orders`) |
| Endpoint `valeriaYeverWebhook` | `commerce_yever/yever_webhook_http.ts`, `functions.yaml`, `index.ts` | Pronto, **não publicado** |
| Hash do carrinho e do GA no clique "Finalizar compra" (só com a flag `attributionJourney`) | `vitre-chat/vitre-chat.js` (1.6.0-fase3) | Pronto, **não publicado** |
| A exclusão pelo titular desfaz o vínculo conversa↔pedido | `forgetWebConversation` | Pronto |
| `/status` e `/session` expõem só as flags que o navegador usa | `publicFeatures()` | Pronto |

## 2. Correção das métricas existentes

Antes, o resumo:
- somava eventos de conversas de teste ao agregado diário;
- somava o custo de IA de todos os dias, mesmo com o período pedido;
- usava "dias" UTC e mostrava `0` quando não havia fonte.

Agora:
- **Testes:**
  - conversa com `isTeste=true` (marcada só pela credencial de teste do servidor) sai de tudo;
  - um evento é excluído se ele mesmo tiver `isTeste` **ou** se pertencer a uma conversa de teste.
- **Período:** em dias de Brasília (UTC-3), com `--dias N` ou `--de AAAA-MM-DD --ate AAAA-MM-DD`.
- **Custo de IA:** dois números separados.
  - *Conversas reais*: rastros por turno, sem testes.
  - *Total do canal*: o agregado usado no limite diário, que inclui testes e conversas apagadas. Os dois são filtrados pelo período.
- **Conversas × eventos:** cada linha mostra as duas contagens. Os denominadores de conversão são **conversas**.
- **Duplicidade:** eventos únicos pelo id do documento. O servidor já deduplica por `clientEventId`.
- **Sem fonte:** aparece `não medido (motivo)`.
- **Histórico preservado:** nada foi apagado.
  - O agregado diário antigo (`c`) continua como estava.
  - A partir do deploy, `c` recebe só eventos reais e `t` só eventos de teste.
  - O relatório não depende do agregado antigo: usa os eventos brutos.

Resultado em produção (somente leitura, 30 dias até 09/12):

| Indicador | Antes | Agora |
|---|---|---|
| Conversas | 6 | 3 reais (3 de teste excluídas) |
| Custo de IA | US$ 0,0195 | US$ 0,0069 em conversas reais (total do canal: US$ 0,0195) |
| Recomendações / checkout clicado | 3 / 1 | 0 / 0 (eram testes) |

**Problemas diretamente relacionados também corrigidos:**
- `cart_add` não guardava o valor por evento; agora guarda `valueCents`, o preço de catálogo no momento.
- `card_click` e `whatsapp_click` não tinham `dayKey` nem `isTeste`.

## 3. Arquitetura do processamento de eventos Yever

```
Yever ──POST JSON──► valeriaYeverWebhook (codebase valeria, 256 MB, máx. 3 instâncias)
  1. flag features.yeverEvents?  não → 204, não grava nada
  2. corpo ≤ 256 KB · só POST · Content-Type JSON · rate limit por IP (300/min; 20 tokens inválidos/10 min)
  3. envelope {token, event_type, event_id(uuid)} · token comparado em tempo constante (secret YEVER_WEBHOOK_TOKEN)
  4. validação estrita do pedido/carrinho (doc oficial) · eventos fora do escopo (cashback/assinatura) → 200 ignorado
  5. idempotência: valeria_commerce_events/{sha256(event_id)} — processado → 200 "duplicate"; falhou antes → reprocessa
  6. pedido: transação em valeria_web_orders/yv_<reference> (upsert, compara updated_at → ordem não importa)
     └─ flag paymentReconciliation: GET /order/list?reference= (API oficial, Bearer) → estado CONFIRMADO
        · sem credencial → "indisponivel" (pendente de verificação) · não encontrado → "divergente"
        · 429/5xx/timeout → 503 → a Yever reenvia (até 5 tentativas em ~50 min)
     └─ flags attributionItem/attributionJourney: atribuição (só pedido com pagamento confirmado)
     └─ flag abandonmentDetection: liga o pedido ao carrinho abandonado (cart_reference)
  7. carrinho (cart_abandoned, flag abandonmentDetection): valeria_commerce_carts/yv_<reference>
  8. falhas: valeria_commerce_failures (só código e ids técnicos; nunca corpo/token)
```

**Situações distinguidas:**

| Situação | Como é identificada |
|---|---|
| `pedido_criado` | Cartão em análise |
| `pagamento_pendente` | Pix/boleto aguardando pagamento |
| `pagamento_informado_nao_verificado` | O webhook disse "pago", mas a API ainda não confirmou. **Não é receita** |
| `pagamento_confirmado` | A API confirmou o pagamento |
| `pedido_cancelado` | Cancelado sem pagamento |
| `reembolso_integral` | `refunded`, ou cancelado depois de pago |
| `chargeback` | `charged_back` |
| `reembolso_parcial` | **Não existe na doc da Yever.** Só pode vir da fonte complementar Shopify (`PARTIALLY_REFUNDED`) |
| Pagamento recusado | `cart_abandoned` com `last_step=card_refused` (`cardRefused=true`) |
| Abandono seguido de compra | Pedido pago com o mesmo `cart_reference`. Conta como **nativo ou espontâneo**, não como recuperação da ValerIA |

**Retentativas e reconciliação:**
- Erro transitório devolve 503 e a Yever reenvia o mesmo `event_id`. O ledger reprocessa só o que não concluiu.
- Toda mudança de status depois de uma confirmação **exige nova confirmação** pela API.
- Uma reconciliação diária leve (consultando a API por pedidos com `verification` pendente ou indisponível) fica para a homologação; não foi criado nenhum agendamento.

## 4. Mecanismos de segurança

- **Token do webhook** (autenticação oficial da Yever: campo `token` no corpo, sem HMAC — confirmado na doc):
  - comparação por SHA-256 + `timingSafeEqual`;
  - secret ausente ou curto nunca valida;
  - o token nunca é logado, gravado, devolvido nem versionado.
- **Sem assinatura, notificação não é receita:** só a confirmação pela API autenticada torna `everPaid=true`.
- **Secrets no Secret Manager:** `YEVER_WEBHOOK_TOKEN` e `YEVER_API_TOKEN`, ligados só a esta Function (`runWith({secrets})`). O canal de chat não recebe nenhum dos dois.
- **URL alternativa da API** só no emulador (`FUNCTIONS_EMULATOR=true`). Em produção é sempre a oficial.
- **Limites de abuso:**
  - corpo ≤ 256 KB;
  - 300 req/min por IP;
  - 20 tokens inválidos a cada 10 min por IP;
  - `maxInstances: 3`;
  - timeout de 30 s.
- **Minimização:** nada de nome, e-mail, telefone, CPF, endereço, rastreio, códigos/URLs de Pix, boleto ou pagamento, nem do link de checkout. O `ga_client_id` é guardado só como SHA-256.
- **Rules:** as coleções novas caem no `match /{col}/{docId=**} { allow read, write: if false; }`. Só as Functions acessam.
- **Desligamento independente:** cada flag; ver seção 10.

## 5. Modelo de atribuição

| Nível | Mecanismo | Critério | Conta como receita? |
|---|---|---|---|
| **confirmada** | `item_tag` (camada 1) | O item **pago** traz `_valeria` = `vlr_` + 16 hex do hash da sessão, a conversa **não é de teste** e houve `cart_add`/`checkout_click` dessa conversa **antes** do pedido e **≤ 7 dias** antes | Sim |
| **confirmada** | `journey_cart` (camada 2) | O hash do token do carrinho Shopify registrado no clique "Finalizar compra" é igual ao identificador de carrinho trazido pelo pedido. **Adaptador `journeyKeyFromOrder` devolve `null` até a Yever confirmar que expõe esse identificador** | Sim (quando existir) |
| **possivel** | `ga_cookie` | Só o `ga_client_id` (hash) coincide | **Não** |
| **nao_atribuida** | — | Nenhuma ligação confiável, pagamento não confirmado, conversa de teste ou fora da janela | Não |

- Coincidência de produto, valor ou horário **não** é critério.
- O token da sessão **nunca** entra em identificador de atribuição: `_valeria` é um pseudônimo derivado por hash.
- UTMs e parâmetros de anúncio **não são alterados**.
- **Venda recuperada pela ValerIA:** pedido pago ligado a um carrinho abandonado **e** a uma ação de retomada rastreável da ValerIA (`valeriaRecoveryActionAtMs`, que só existirá na etapa 3.2) **e** com atribuição confirmada. Sem isso, a recuperação é `nativa_ou_espontanea` e não é creditada.
- **Exclusão pelo titular:** o pedido (registro da loja) é mantido, mas a atribuição volta a "não atribuída" e a marca sai dos itens.

## 6. Indicadores financeiros (definições)

Valores em centavos. Entram só pedidos com `verification.state = "confirmado"` e `everPaid = true`.

| Indicador | Definição |
|---|---|
| Pedidos pagos | Confirmados no período, pela data de criação do pedido na Yever. Também mostra os "pendentes de verificação" |
| Pedidos assistidos | Pagos com atribuição **confirmada**. As "possíveis" aparecem à parte, sem somar |
| Receita de itens adicionados pelo chat | Soma das linhas com a marca (preço × quantidade), sem frete. Só a camada 1 |
| Receita dos pedidos assistidos | `price_total` dos pedidos assistidos, com detalhamento de produtos, descontos e frete |
| Ticket médio assistido | Receita assistida ÷ pedidos assistidos |
| Vendas / receita recuperadas | Subconjunto dos assistidos com `recovered.tipo = "valeria"`. **Nunca somar** com a receita assistida |
| Cancelamentos e reembolsos | Pedidos pagos que depois ficaram `refunded`, `charged_back` ou `canceled`, com valores |
| Receita líquida assistida | Total pago − reembolsos − chargebacks. Cancelamento após pagamento zera o pedido |
| Custo de IA | Conversas reais do período (rastros) |
| Custo de IA por pedido assistido | Custo de IA real ÷ pedidos assistidos |

**Composição do valor do pedido:**
- produtos = `price_subtotal`;
- descontos = cupom + oferta + leve-X-pague-Y + forma de pagamento;
- frete = `price_shipment` (desconto de frete à parte);
- total pago = `price_total`. Os juros de parcelamento (`price_client_final`) **não** contam como receita.

Receita atribuída **não é** lucro nem receita incremental. Pedidos anteriores à ativação não são reclassificados por aproximação.

## 7. Shopify como fonte complementar

Observado na loja, só leitura: o pedido da Yever entra pelo app custom **"Vitre - Yever"** com:
- status de pagamento e cancelamento;
- atributos de nota (`utm_*`, `referring_site`, `installments`);
- tags com um número de 10 dígitos e o CPF.

O casamento com o pedido Yever exige as duas condições:
1. o número de 10 dígitos das tags é **igual** a um `reference` já recebido;
2. os itens (`variant_id:quantidade`) **batem**.

Mesmo assim, ele só complementa o **mesmo** documento `yv_<reference>`, nunca cria outro pedido.

**Não comprovado:** se esse número é o `reference` do pedido ou um id de cliente.

**Uso previsto:**
- reembolso parcial;
- divergência de status.

**Não conectado:** exige `read_orders` num app autorizado. Não ampliei permissões.

## 8. Recuperação nativa da Yever (integração futura, nada ativado)

- **O que existe:**
  - e-mail de recuperação, até 3 por etapa (Notificações > Recuperação de carrinho);
  - textos de WhatsApp para carrinho abandonado (Notificações > Carrinho abandonado);
  - lista de abandonados com contato manual (Gestão);
  - link oficial `checkout_url` no carrinho e no pedido.
- **Hoje está tudo vazio.**
- **Métricas que a Yever disponibiliza pela API e webhooks:**
  - carrinhos abandonados com `last_step` e `order_status`, que mostra se virou pedido;
  - pedidos com `cart_reference`.
  - Não há na doc um indicador "recuperado pela régua da Yever".
- **Como diferenciar:**
  - nativa da Yever = carrinho abandonado seguido de pedido pago, **sem** ação da ValerIA;
  - ValerIA = ação de retomada rastreável registrada **antes** do pedido, com atribuição confirmada.
  - Hoje toda recuperação vira `nativa_ou_espontanea`.
- **Link oficial:** a ValerIA não grava o `checkout_url`. Ele dá acesso ao checkout do cliente e é tratado como sensível; só guardamos `hasRecoveryUrl`. Para uso futuro dentro do site, o link seria pedido à API no momento da ação, sem armazenar.
- **Interromper a régua quando o pagamento for confirmado:** a régua de e-mail é da Yever, e a doc não descreve um controle de parada. **Pergunta para o suporte** (seção 12). Do nosso lado, a regra é nunca abordar quem tem pedido pago.
- **Custos:** a doc não informa custo para webhooks, API ou e-mail de recuperação. O plano atual mostra as telas liberadas. **Confirmar com o suporte.**

## 9. Custos estimados

**Verificado:**
- no volume atual, o canal gastou **US$ 0,0195** de IA em 30 dias (incluindo testes);
- a Shopify teve ~9 pedidos/mês;
- a etapa 3.1 **não faz chamadas de IA**.

**Estimado (tabela pública do Firebase/Cloud Functions; todas as faixas ficam dentro da cota gratuita):**

| Volume/mês | Webhooks recebidos | Leituras/escritas no Firestore | Chamadas à API Yever | Custo adicional |
|---|---|---|---|---|
| Atual (~10 pedidos, ~20 carrinhos abandonados) | ~60 | ~600 | ~20 | ≈ R$ 0 (cota gratuita) |
| 10× (~100 pedidos) | ~600 | ~6 mil | ~200 | ≈ R$ 0 |
| 100× (~1.000 pedidos) | ~6 mil | ~60 mil | ~2 mil | ≈ R$ 0 a R$ 1 |

- Cada pedido gera ~3 eventos (criado, pago, atualizado) e 1–2 consultas de confirmação.
- Não há polling: a API é chamada só ao receber um evento que precisa de confirmação.
- O limite de IA de R$ 5/dia não muda.
- Novos serviços e custos fixos: nenhum.

## 10. Flags (mapa `features` em `erp_vr/valeria_web_config`)

Todas nascem **desligadas**. Desligar qualquer uma **não afeta** a 2.0.

| Flag | Efeito |
|---|---|
| `yeverEvents` | Endpoint recebe e grava eventos. Desligado: 204, não grava nada |
| `paymentReconciliation` | Confirma na API antes de contar como pago |
| `attributionItem` | Camada 1 no backend. A coleta da marca no navegador continua na flag `attribution` da 2.0 |
| `attributionJourney` | Coleta dos hashes no clique e camada 2 |
| `metricsExtended` | Reservada para o bloco do ERP; o script mostra tudo o que tiver dados |
| `abandonmentDetection` | Registra `cart_abandoned` e o vínculo abandono→pedido |

Para ligar, use o mesmo `prod_web_config.js ... set 'features={...mapa completo...}' --apply`. Atenção: o mapa completo agora tem 14 chaves.

**Não ativados nem criados:**
- recuperação externa;
- disparos;
- e-mails;
- Web Pixel;
- cupons.

## 11. Credenciais e permissões que você precisará configurar (com aprovação prévia)

| Item | Escopo / finalidade | Onde fica | Desativação |
|---|---|---|---|
| **Webhook na Yever** (Configurações > Webhook > Novo webhook) | Eventos: **Pedido** (criado, atualizado, **pago**; "enviado" não é necessário) e **Carrinho abandonado**. Nada de cashback ou assinatura. URL: `https://us-central1-<projeto>.cloudfunctions.net/valeriaYeverWebhook`, primeiro na **homologação** | O `token` exibido pela Yever vai para o secret `YEVER_WEBHOOK_TOKEN` (`firebase functions:secrets:set YEVER_WEBHOOK_TOKEN --project <projeto>`), digitado por você no terminal, nunca no chat | Excluir o webhook na Yever **ou** `yeverEvents=false` |
| **Chave de API** (Configurações > API > Nova API) | A doc **não oferece escopo de leitura**: o token dá acesso a todos os endpoints da loja, **inclusive criar e excluir cupons**. **Risco declarado:** esta integração só usa `GET /order/list`, mas a chave em si permitiria escrita | Secret `YEVER_API_TOKEN` (mesmo comando) | Excluir a chave na Yever (efeito imediato) **ou** `paymentReconciliation=false` |
| **Rotação** | A cada 90 dias ou em suspeita de vazamento: criar a nova chave → `secrets:set` → redeploy só de `valeriaYeverWebhook` → excluir a antiga. Para o webhook: recriar e atualizar o secret | — | — |
| **Shopify `read_orders`** (opcional) | Só se você quiser a reconciliação complementar. Não é necessária no MVP | — | — |
| **Custos** | Nenhum publicado para webhook ou API; confirmar com o suporte | — | — |

**Pedido de aprovação:** usar a chave de API **sem escopo restrito**, ou aguardar a resposta da Yever sobre uma chave somente leitura.

## 12. Pendências que dependem da Yever (isoladas em adaptadores; nada inventado)

| # | Pergunta | Onde está isolada no código |
|---|---|---|
| 1 | O pedido ou webhook traz as **propriedades do item** do carrinho Shopify (`_valeria`)? Em qual campo? | `extractValeriaTags()` |
| 2 | O pedido traz o **token ou atributos do carrinho Shopify**, ou algum identificador personalizado que voltaria no webhook? | `journeyKeyFromOrder()` |
| 3 | Como validar o `token` do webhook: é por webhook ou por loja, e onde aparece? Há assinatura? | `tokenMatches()` contra o secret |
| 4 | Em que fuso vêm `created_at`, `updated_at` e `abandoned_at`? | `parseYeverDate()` assume UTC-3 |
| 5 | Quanto tempo até um carrinho ser marcado como abandonado? | Documentação, sem impacto no código |
| 6 | Existe ambiente de teste ou modo sandbox para webhooks? | Homologação |
| 7 | Existe chave de API **somente leitura**? | Seção 11 |
| 8 | A régua nativa para quando o pedido é pago? Quais métricas ela oferece? | Seção 8 |
| 9 | O número de 10 dígitos nas tags do pedido Shopify é o `reference` do pedido? | `matchShopifyOrder()` |
| 10 | Reembolso parcial: como aparece? | Fonte complementar |
| 11 | Recursos e custos do plano atual (API, webhook, recuperação) | Seção 9 |

## 13. Testes (sem rede real, sem IA paga, sem dados reais)

- **Unitários** (`yever_commerce.test.ts`, `web_metricas_core.test.ts`): 39 casos.
  - Validação estrita e minimização; tokens válido e inválido.
  - Pedido criado, pendente, informado, confirmado, divergente, indisponível e posteriormente aprovado.
  - Eventos fora de ordem e repetidos; reembolso integral, chargeback e cancelamento antes e depois do pagamento.
  - Adaptador da API (só GET, Bearer, 401, 429/503 retentável).
  - Atribuição confirmada, possível e não atribuída; janela; teste; flags.
  - Recuperação nativa versus ValerIA; casamento Shopify sem duplicar; flags desligadas.
  - Métricas: testes excluídos, período BRT, custo filtrado, conversas × eventos, "não medido", receitas separadas, abandono seguido de pagamento.
- **E2E no emulador** (`e2e_yever_webhook.test.js`, API Yever simulada): **19/19**.
- **Suíte completa:** 1202 passando; 1 falha antiga já conhecida (`vitre_draft_writer_parity`, WhatsApp 1.0, não relacionada).
- **E2E da 2.0 + regressão do ERP:** **66/66**, zero chamadas ao ChatVolt.

**Como rodar:**

```bash
cd functions-valeria && npx jest src/__tests__/yever_commerce.test.ts src/__tests__/web_metricas_core.test.ts
E2E_CONFIG=yever node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/e2e_yever_webhook.test.js"
E2E_CONFIG=web-alt node scripts/vitre_web_chat/run_e2e.js     # regressão 2.0 em portas alternativas
```

## 14. Checklist curto de homologação real (cada item precisa de aprovação)

1. Criar os secrets na **homologação** (`erp-vrmarcas-homolog`).
2. Deploy só de `valeriaYeverWebhook` na homologação, com todas as flags desligadas e `/status` inalterado.
3. Cadastrar um webhook **de homologação** na Yever. Sem sandbox, ele recebe eventos reais da loja; por isso fica primeiro só com `yeverEvents=true` (registro) e `paymentReconciliation=true` (confirmação), **sem atribuição**.
4. Esperar 1 pedido real da loja (sem provocar). Conferir:
   - pedido `pagamento_confirmado` com valores iguais aos do painel da Yever;
   - nenhum dado pessoal gravado;
   - duplicatas ignoradas.
5. Ligar `attribution` (marca no navegador) **em produção**, após aprovar o complemento de privacidade, e acompanhar o 1º pedido assistido real para ver se a marca chega (pendência 1).
6. Somente então: `attributionItem` em produção e `abandonmentDetection`.
7. Rodar o resumo com `--de/--ate` e conferir contra o painel da Yever.

## 15. GO / NO-GO para a próxima etapa

- **GO** para a homologação real da 3.1 (itens 1–3 do checklist), assim que você aprovar:
  - a credencial de API sem escopo restrito, ou a espera pela resposta da Yever;
  - o webhook de homologação;
  - o complemento de privacidade.
- **NO-GO** para receita atribuída em produção até a Yever responder as pendências 1–3, ou até um pedido assistido real comprovar a camada 1.
- **NO-GO** para a 3.2 (retomada no site) até a 3.1 confirmar ao menos pedidos pagos em homologação.

---

## 16. Rodada de 2026-12-10: endurecimento, homologação e visão no ERP

### Proteções do adaptador da API (`yever_api.ts`)

Estas são as restrições **do nosso código**. Elas não mudam as permissões da credencial na Yever.

- **Lista explícita de chamadas:** só `GET /order/list` e `GET /cart/list`, com parâmetros permitidos por endpoint. Hoje só `/order/list?reference=` é usado.
- **Recusado antes de qualquer rede:** qualquer outro caminho ou método (cupom, cashback, assinatura, POST, PUT, DELETE).
- **URL fixa:** só `https://api.yever.com.br/api/v1`.
  - O override só vale no emulador, e só para `http://127.0.0.1`.
  - Fora disso, o override é ignorado.
  - Validação de origem contra domínios parecidos (por exemplo `api.yever.com.br.evil…`).
- **Redirecionamento:** `redirect:"manual"`. Um 3xx nunca é seguido, então o token não viaja para outro destino.
- **Erros:** a mensagem é fixa, sem URL, token nem cabeçalhos.
- **Testes estáticos:**
  - o arquivo não contém métodos de escrita nem rotas de cupom, cashback ou assinatura;
  - só `yever_webhook_http.ts` importa o adaptador;
  - as ferramentas da IA (`vitre_web_tools.ts`) não referenciam a Yever;
  - só `valeriaYeverWebhook` tem os secrets `YEVER_*` no manifesto.
- **Permissão efetiva da credencial na Yever:** **não** é somente leitura se a Yever não oferecer escopo. A revogação é no painel.
- **Limitação:** a conta de serviço padrão das Functions de 1ª geração é compartilhada. Antes da produção, recomendamos uma conta de serviço dedicada.

### Homologação isolada

Ver `YEVER_HOMOLOGACAO_ISOLADA.md`. O smoke sintético passou 10/10.

### Visão "ValerIA — E-commerce Vitre" no ERP

- **Callable `valeriaEcommerceMetrics`:**
  - somente leitura, só para master;
  - o papel do claim é conferido em `erp_vr_usuarios`;
  - contas restritas são negadas;
  - não usa secrets.
- **Núcleo de cálculo:** o mesmo do script (`commerce_yever/metricas_core.ts`, fonte única).
- **Página no ERP:**
  - item de menu só para master (fora de `MODULOS`, com hard-deny para os demais perfis);
  - seleção de período, atendimento, funil, custo (inclusive médio por conversa), vendas e estado das integrações;
  - "Aguardando integração" / "Não medido" no lugar de zero.
- **Rules:** não foram alteradas; o navegador recebe só agregados.
- **Publicação:** não publicada. Para usar, é preciso deploy de `valeriaEcommerceMetrics` e do Hosting de produção (autorização futura).
