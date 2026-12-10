# Integração Yever — revisão contra a documentação oficial (10/12/2026)

Fontes: https://docs.yever.com.br/developers/index.html e
https://help.yever.com.br/pt-BR/articles/15556632-monitore-e-recupere-carrinhos-abandonados-na-yever.
Branch: `feat/valeria-yever-revisao-doc` (sobre a Fase 3). **Nada ativado em produção.** Testes só com dados sintéticos.

## 1. Conferência ponto a ponto

| Item | Documentação oficial | Implementação | Situação |
|---|---|---|---|
| Autenticação | `Authorization: Bearer <id>|<chave>`, base `https://api.yever.com.br/api/v1`; sem ambiente de homologação | Bearer, base fixa, formato do token validado, sem redirecionamento | ✅ |
| GET /order/list | filtros `reference`, `status`, datas, `page`/`per_page` (máx. 500); sem filtro por cart_reference | só `?reference=` para confirmar pagamento | ✅ |
| GET /cart/list | `reference`, `last_step`, `order_status`, datas; produtos SEM ids | permitido na lista, não usado ainda (reconciliação diária planejada) | ✅ (uso futuro) |
| order_created | pedido criado pendente; cartão já pago chega junto com order_paid | upsert por reference; "criado" ≠ pago | ✅ |
| order_paid | 1× por pedido pago; **precisa ser habilitado manualmente** no webhook | registra "pago alegado"; receita só após API | ✅ + passo no procedimento |
| order_updated | toda mudança de status (pago, reembolso, chargeback, cancelado); não dispara na criação | aplica só snapshot mais novo; fora de ordem não reverte | ✅ |
| cart_abandoned | só com nome do cliente; `last_step`, `order_status`, `abandoned_at` | grava só etapa, valor, datas, UTMs; sem dados pessoais | ✅ |
| event_id | igual em todas as tentativas (5: segundos, 5, 15, 30, 50 min) | ledger por event_id; reprocessa se a anterior falhou | ✅ |
| Ordem dos eventos | não garantida; upsert por reference | `isNewer` por updated_at + estágio | ✅ |
| cart_reference | UUID, pode ser nulo; não há filtro na API | liga carrinho → pedido; **novo: só conta como recuperação se o pedido nasceu depois do abandono** | ✅ ajustado |
| Estados | pending_payment, paid, refunded, charged_back, canceled | 8 situações internas; cancelado após pago = estorno | ✅ |
| Etapas do abandono | client, delivery, shipment, payment, card_refused, order | todas aceitas; `card_refused` marcado | ✅ |
| Reembolso parcial | não documentado (só `status`) | tratado como integral; parcial só por fonte complementar | ⚠️ pergunta à Yever |
| Fuso de `created_at` | não documentado | assumido Brasília (UTC-3) | ⚠️ pergunta à Yever |
| Unidade dos valores | não declarada (exemplos decimais) | reais → centavos | ⚠️ confirmar |
| Autenticidade do webhook | sem HMAC; só `token` (64) no corpo | comparação em tempo constante, secret dedicado | ✅ (limite do fornecedor) |
| Links de recuperação | painel: "link de recuperação"; API só tem `checkout_url` | não armazenamos URLs (minimização) | ✅ |
| UTMs / marketing_tracking | `utms` (5 campos) e `marketing_tracking` (gclid, fbclid, ga_client_id…; `[]` se vazio) | guardamos UTMs; ga_client_id só como hash e só "possível" | ✅ |

**Duplicidade de vendas:** cada pedido é UM documento (`yv_<reference>`); `order_created` + `order_paid` +
`order_updated` do mesmo pedido apenas atualizam esse documento. Os indicadores contam por reference. Testado:
Pix (3 eventos), cartão fora de ordem, repetição do mesmo pedido na fonte.

## 2. Funil comercial e de recuperação (novo `funil_recuperacao.ts`)
Estágios distintos, nunca somados entre si:
- **Carrinho abandonado** (em aberto): sem pedido pago ligado pelo `cart_reference`; valor em risco e quantidade por etapa.
- **Pedido pendente**: Pix/boleto gerado, cartão em análise, ou "pago" só alegado pelo webhook (sem confirmação da API).
- **Pagamento confirmado**: pago E confirmado por `GET /order/list?reference=` — único que entra em receita.
- **Recuperado**: carrinho abandonado + pedido pago confirmado com o mesmo `cart_reference`, criado depois do abandono;
  origem "ValerIA" só com atribuição confirmada, senão "nativa ou espontânea"; mediana de tempo até a compra.
- **Estornados**: reembolsos, chargebacks, cancelamentos após pago (receita líquida 0); cancelados sem pagamento à parte.

## 3. Relacionar a conversa ao checkout sem sobrescrever UTMs
- **Nunca** usar `utm_*` para a ValerIA (preserva a atribuição das campanhas).
- Caminho determinístico, em ordem de preferência — todos dependem de resposta da Yever (não documentados):
  1. **Propriedade oculta do item** (`_valeria`; o widget publicado já sabe gravá-la no "Adicionar ao carrinho" do chat,
     mas só com a flag `attribution` ligada — hoje DESLIGADA em produção) preservada no pedido → atribuição item a item (camada 1, já implementada; hoje o adaptador retorna vazio).
  2. **Atributo oculto do carrinho Shopify** (ex.: `_valeria_sessao`, hash da sessão, nunca o token) preservado no pedido
     ou no carrinho da Yever → camada 2.
  3. **Parâmetro próprio na URL do checkout** (não-UTM, ex.: `vlr=`) capturado em `marketing_tracking` — só se a Yever
     confirmar que aceita chave personalizada sem afetar as UTMs.
- O `cart_reference` liga carrinho ↔ pedido dentro da Yever, mas a ValerIA não o conhece no clique (ele nasce no
  checkout). Sem 1, 2 ou 3, a ligação seria probabilística → **não usamos**; `ga_client_id` fica só como "possível".

## 4. Recuperação: aproveitar a Yever sem duplicar
- **E-mail nativo da Yever** (até 3 por etapa) e **WhatsApp manual pelo painel** continuam sendo os mecanismos externos;
  o ERP **não envia** nada (disparos externos desativados).
- O ERP **mede**: abandonos por etapa, valor em risco, recuperados e origem, tempo até a compra.
- A ValerIA atua **só dentro do site** (retomada da jornada, já desenvolvida e desligada), sem mensagem externa.
- Para não contar duas vezes: uma venda recuperada é UMA venda (mesmo pedido); a origem "ValerIA" exige atribuição
  confirmada, senão fica "nativa ou espontânea" (inclui e-mail da Yever e WhatsApp manual).
- Cupons: não criamos nem alteramos (o cupom opcional do e-mail nativo é configuração da própria Yever).

## 5. Procedimento — token e webhooks (só após aprovação final)
**Homologação primeiro** (projeto `erp-vrmarcas-homolog`, função `valeriaYeverWebhook` já publicada lá, flags desligadas).
1. **Token da API** — Yever: Configuração › API › Novo token (exibido uma única vez). Cadastrar sem passar pelo chat:
   ```bash
   gcloud secrets versions add YEVER_API_TOKEN --project erp-vrmarcas-homolog --data-file=-
   ```
   (colar o token, Enter, Ctrl+D). Em produção, o mesmo com `--project erp-vrmarcas` (secret a criar).
2. **Webhook** — Yever: tela de configuração de webhook → URL da função
   (`https://us-central1-<projeto>.cloudfunctions.net/valeriaYeverWebhook`), eventos **Pedido criado, Pedido pago
   (marcar manualmente), Pedido atualizado, Carrinho abandonado**. Copiar o token de 64 caracteres do webhook para:
   ```bash
   gcloud secrets versions add YEVER_WEBHOOK_TOKEN --project erp-vrmarcas-homolog --data-file=-
   ```
3. Avisar aqui; eu redeployo a função para ler a versão nova, ligo SOMENTE `yeverEvents` em homologação e valido
   (evento recebido, ledger, token recusado se errado). `paymentReconciliation` liga depois de confirmar o token.
4. Produção só com aprovação final: deploy da função com conta de serviço dedicada, secrets no `erp-vrmarcas`,
   flags uma a uma, painel com "Aguardando integração" saindo item a item.

## 6. Pendências efetivas
**Com a Yever (já perguntadas):** permissões do token (leitura de pedidos/carrinhos sem escrita); preservação de
propriedades de item e atributos do carrinho Shopify no pedido; identificador próprio aceito na URL do checkout sem
afetar UTMs; testes sem pagamento real (não há sandbox). **Somar:** fuso de `created_at`; unidade dos valores; reembolso
parcial; se `checkout_url` do carrinho é o link de recuperação; se o token do webhook é fixo por webhook.
**Internas:** portar o código da Fase 3 para o master atual (o painel publicado já tem "Aguardando integração");
aprovação da política de privacidade (seção Yever) antes da produção; decisão sobre teste com pedido real sem pagamento
(ex.: Pix gerado e não pago) — só com sua autorização explícita.

## 7. Próximos passos para homologar
1. Respostas da Yever → ajustar adaptadores das camadas 1/2/3 (hoje retornam vazio).
2. Token + webhook em homologação (procedimento acima) → validar recebimento real de `cart_abandoned` (carrinho de
   teste sem pagamento, se autorizado) e confirmação por API de um pedido existente.
3. Reconciliação diária por `GET /order/list?updated_at_inicial=` (cobre eventos perdidos após as 5 tentativas).
4. Indicadores reais no painel E-commerce (substituindo "Aguardando integração").
5. Aprovação final → produção.
