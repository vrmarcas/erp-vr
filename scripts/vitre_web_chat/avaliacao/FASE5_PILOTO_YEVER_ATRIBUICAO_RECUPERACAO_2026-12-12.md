# Fase 5 — Piloto Yever, atribuição e recuperação (passos 5.5 e 5.6) — 2026-12-12

Estado: **tudo pronto em código e testado com Yever SIMULADA; nada ligado, nada publicado, nenhuma chamada real.**
Branch: `feat/valeria-fase5-prontidao-yever`. Este documento é o roteiro do piloto; o que depende da Yever está na seção 6.

## 1. O que existe agora

| Peça | Arquivo | Estado |
|---|---|---|
| Webhook, estado do pedido, API (só leitura), atribuição, venda confirmada | `functions-valeria/src/commerce_yever/*` | pronto (Fase 3/5), desligado |
| Homologação ponta a ponta com Yever simulada (handler real + Firestore em memória + `fetch` falso) | `src/__tests__/yever_homologacao_cenarios.test.ts` (28 testes) | novo |
| Casos de borda de atribuição (confirmada/possível/nenhuma, reembolso, teste, disputa, janela, frete) | `src/__tests__/yever_atribuicao_casos.test.ts` (15 testes) | novo |
| Executor da recuperação (degrau 1: retomada no site) | `src/web_channel/recuperacao_executor.ts` + `recuperacao_executor.test.ts` (23 testes) | novo, **sem gatilho em produção** |
| Correção: frete fora do "faturamento atribuído" | `commerce_yever/venda_confirmada.ts` | novo (ver 3.3) |

## 2. Configuração do piloto (nomes exatos)

Tudo fica em um único documento: **`erp_vr/valeria_yever_config`** (ausente/ilegível = tudo desligado; só `true` literal liga).

| Campo | Para que serve | Valor no piloto |
|---|---|---|
| `flags.yeverEvents` | recebe e registra webhooks da Yever | `false` até o passo 1 do roteiro |
| `flags.paymentReconciliation` | confirma o pedido na API da Yever antes de contar como pago | `false` → ligar no passo 2 |
| `flags.attributionItem` | camada 1: marca `_valeria` no item pago | **`false` até a prova da seção 6** |
| `flags.attributionJourney` | camada 2: carrinho comprovado | `false` (a Yever não comprovou identificador de carrinho; o adaptador devolve `null`) |
| `flags.abandonmentDetection` | registra carrinhos abandonados informados pela Yever | `false` → ligar no passo 2 |
| `flags.metricsExtended` | indicadores ampliados no painel | `false` |
| `recuperacao.siteResume` | **degrau 1** da recuperação: retomada no próprio site | `false` → `true` só no passo 4 |
| `recuperacao.externalChannels` | degrau 2: WhatsApp/e-mail | **`false` — fora do piloto** |

Também são pré-requisitos (fora deste documento): secrets `YEVER_WEBHOOK_TOKEN` e `YEVER_API_TOKEN` na Function do webhook; e, no chat, a flag `features.attribution` (que faz o widget gravar `_valeria` nos itens) — hoje desligada.

Mesmo com `externalChannels=true`, nenhum envio acontece: o executor só chama remetentes **injetados** e o adaptador de produção (`senderProducaoNaoLigado`) lança `CANAL_NAO_LIGADO`. Canais externos também exigem `recuperacaoAutorizada` (ambiente), Meta ativa e consentimento.

## 3. Garantias comprovadas pelos testes

### 3.1 Webhook/API simulados (homologação)
Evento duplicado (mesmo `event_id`: 200 sem reprocessar, 1 só consulta à API); fora de ordem (pago depois de reembolsado não reverte; criado depois de pago não rebaixa); webhook diz pago mas API diz pendente (vale a API, sem receita); API recusa/sem credencial/pedido ausente (pendente de verificação, sem receita); API 503 (webhook responde 503 e o mesmo evento é reprocessado até confirmar); cancelamento antes e depois do pagamento; reembolso, chargeback; carrinho abandonado (sem dados pessoais; compra depois = "nativa/espontânea"); vínculo conversa × pedido; nenhum dado pessoal nem token persistido.

### 3.2 Atribuição
Só `nivel = confirmada` (marca no item pago, conversa real, interação até 7 dias antes do pedido; ou carrinho comprovado) entra no "faturamento atribuído à ValerIA". `possivel` (só cookie) aparece à parte (`possiveisNaoContabilizados`) e nunca soma. Reembolso/chargeback/cancelamento zeram o líquido (parcial desconta só o reembolsado); conversa de teste nunca atribui (nem na origem, nem no painel); várias conversas no mesmo pedido: fica com a de maior valor marcado (empate: menor id), pedido contado uma vez; janela de 7 dias exatos vale, +1 ms expira; interação depois do pedido não conta.

### 3.3 Frete
Antes: `faturamentoAtribuidoCents` somava o total do pedido **com frete** (o painel recebia `totalCents` cheio). Agora `pedidosParaEfetividade` entrega valor líquido pago **menos o frete efetivamente pago** (frete − desconto de frete). `taggedItemsCents` (só itens marcados) já excluía frete. Nenhuma tela mudou; só o número que chega a ela.

### 3.4 Recuperação (executor)
Desligado por padrão (nada executado nem gravado); chave de dedupe reservada antes de agir (concorrência: só uma execução); reconferência no momento de executar (pago, pedido existente, opt-out, ledger atual); intervalo mínimo de 24 h e uma tentativa por canal/etapa; com recuperação nativa da Yever o ERP **nunca envia e-mail** — só registra `registrada`; canais externos recusados com `RECUPERACAO_EXTERNA_NAO_AUTORIZADA`, `CANAIS_EXTERNOS_DESLIGADOS`, `META_INATIVA` ou falta de consentimento; falha de adaptador vira `falhou` (sem vazar detalhe). Toda tentativa é registrada com desfecho: `executada`, `registrada`, `bloqueada`, `falhou`.

## 4. Roteiro do piloto (quando houver autorização do dono)

Cada passo só depois de o anterior ter sido conferido. Nada disto foi feito.

1. **Eventos sem atribuição** — cadastrar o webhook na Yever (autorização específica, roteiro em `YEVER_CONFIGURACAO_REAL_PASSO_A_PASSO.md`) e ligar `flags.yeverEvents`. Conferir 1 pedido real contra o painel da Yever.
2. **Conferência de pagamento + abandono** — ligar `paymentReconciliation` e `abandonmentDetection`. Critério: pedidos pagos no painel da Yever == pedidos "pagamento_confirmado" no ERP, por 3 a 7 dias.
3. **Atribuição** — só depois da prova da seção 6: ligar `features.attribution` (chat) e `attributionItem`.
4. **Recuperação no site** — `recuperacao.siteResume=true`. Observa-se por 7 dias: tentativas `executada`, nenhuma em jornada paga, nenhuma repetida.
5. **(Fora do piloto)** WhatsApp: exige `recuperacaoAutorizada`, Meta ativa, política publicada, remetente real implementado e nova aprovação.

Antes do passo 3, o texto publicado da política ("não medimos nem atribuímos compras ao chat") precisa mudar.

## 5. Como desligar

Qualquer ponto, sem deploy: editar `erp_vr/valeria_yever_config`.
- Parar recuperação: `recuperacao.siteResume=false` (o executor para na próxima chamada, sem gravar nada).
- Parar atribuição: `flags.attributionItem=false` (e `features.attribution=false` no chat para o widget parar de gravar a marca). O que já foi atribuído permanece como histórico.
- Parar tudo da Yever: `flags.yeverEvents=false` → o webhook responde 204 e não grava nada (a Yever não reenvia). Documento apagado = tudo desligado.
- Revogar de vez: remover o webhook e a credencial no painel da Yever (Configurações > API).

## 6. Prova que ainda precisamos obter da Yever

**Pergunta:** a propriedade de linha `_valeria` (ou outro identificador confiável) gravada no item no carrinho da Shopify **sobrevive ao checkout da Yever** e aparece no pedido, no webhook e na API?

**Por que não está respondida:** a documentação pública da Yever não descreve propriedades de item (`products[].properties`). O adaptador só lê o campo se existir. **Os relatórios de taxas/valores já conciliados (`YEVER_TAXAS_E_FRETE_2026-12-11.md` e os relatórios de recebíveis) são evidência para taxas e valores, NÃO para atribuição**: eles não dizem nada sobre o que acontece com propriedades de item. A atribuição precisa de evidência própria, abaixo.

### Procedimento do pedido de teste (a ser feito depois, pelo dono)
Pré-condição: ambiente de teste/loja com autorização do dono; compra real de baixo valor, pelo método mais barato (Pix), com produto barato; pode ser estornada depois. Webhook cadastrado e `yeverEvents` ligado, **`attributionItem` desligado**.

1. No chat do site (conversa real, **não** modo teste interno) pedir uma recomendação e clicar "Adicionar ao carrinho" em um produto. Com `features.attribution` ligada, o item entra com a propriedade `_valeria = vlr_<16 hex>`.
2. Anotar: horário, produto, a marca (pelo painel/Network do navegador: corpo de `/cart/add.js` — nunca copiar token de sessão).
3. Clicar "Finalizar compra" e concluir o pagamento pela Yever.
4. Repetir o teste em **2 variações**: (a) produto adicionado pelo chat e checkout direto; (b) produto adicionado pelo chat + outro produto adicionado manualmente no site (para ver se só a linha marcada leva a marca).
5. Coletar a evidência (sem dados pessoais):
   - payload do webhook `order_created`/`order_paid` do pedido: `products[].properties` (ou campo equivalente) — recortar só `products[]`, remover cliente/endereço;
   - resposta de `GET /order/list?reference=<ref>` no mesmo trecho (a API autenticada confirma o mesmo?);
   - o que aparece na tela de pedido do painel da Yever e no pedido da Shopify (se a Yever criar o pedido lá): propriedades da linha;
   - o `reference` do pedido, horário e a marca anotada no passo 2.
6. Anotar também, se existir em qualquer fonte, um identificador de carrinho/token da Shopify no pedido (para a camada 2).

### Tabela de decisão

| Resultado | Decisão |
|---|---|
| Marca presente no webhook **e** na API, na linha certa (e só nela) | Camada 1 **confirmada**. Pode ligar `attributionItem` (passo 3 do roteiro). |
| Marca só no webhook, não na API (ou ao contrário) | Não ligar. Pedir à Yever uniformidade; hoje o webhook sozinho não prova nada. |
| Marca presente, mas em todas as linhas ou em linhas erradas | Não ligar; investigar (risco de atribuir compra que não é da ValerIA). |
| Marca **não preservada** | Camada 1 inviável. Atribuição fica **apenas "possível"** (cookie de analytics, não contabilizado). Avaliar camada 2 se houver identificador de carrinho; senão manter faturamento atribuído "Aguardando". |
| Identificador de carrinho Shopify presente e estável (sem marca) | Implementar `journeyKeyFromOrder` (hoje devolve `null`) e testar; só então `attributionJourney`. |
| Resultado inconsistente entre as 2 variações | Repetir; sem prova, tratar como "não preservada". |

Enquanto a evidência não existir, o número "faturamento atribuído à ValerIA" permanece "Aguardando integração" no painel (nunca zero inventado) e os indicadores de venda continuam sem afirmar causalidade.

## 7. Limites e o que NÃO foi verificado

- Nada foi testado contra a Yever real; a API/webhook são simulações construídas a partir da documentação pública.
- O executor não tem gatilho: nenhuma Function/agenda o chama; o ledger de produção (Firestore) e o notificador de site do widget ainda **não foram implementados** (só o ledger em memória, para testes). Ligar `siteResume` hoje não faz nada visível até esses adaptadores existirem.
- Reembolso parcial só entra por fonte complementar (Shopify); a Yever documenta apenas reembolso integral.
- "Recuperada" = pagamento confirmado depois da tentativa; não prova causalidade.
