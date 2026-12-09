# ValerIA Vitre — Fase 2 (carrinho e conversão) — relatório de 09/12/2026

Branch isolado: `feat/valeria-vitre-commerce-conversion` (worktree `~/.claude-safe-worktrees/valeria-vitre-commerce`), criado de `af936f4` (a versão publicada).
**Nada foi publicado.** Produção, tema ativo, Rules, Meta, números comerciais e limites de IA não foram tocados. Tudo da Fase 2 nasce **desligado** (feature flags).

## A. O que foi implementado

| Área | Entregue |
|---|---|
| Carrinho real | Botão "Adicionar ao carrinho" no cartão (variante, quantidade), "Ver meu carrinho" no chat e "Finalizar minha compra" (checkout oficial). Usa a **Ajax Cart API oficial** (`/cart.js`, `/cart/add.js`, `/cart/change.js`) na mesma origem da loja: nenhuma credencial, nenhum carrinho paralelo. |
| IA só propõe | Ferramentas `propor_carrinho` (adicionar/remover/alterar), `montar_combinacao`, `sugerir_upgrade`, `sugerir_complementares`, `consultar_loja`. O modelo **nunca adiciona**: gera um cartão e o visitante toca. O backend valida produto, variante, estoque e quantidade (1–20); preço/nome/foto vêm do catálogo verificado. |
| Proteções | Variante ambígua → pergunta (não escolhe); preço/estoque conferidos ao vivo em `/products/<handle>.js` antes de adicionar; preço mudou → mostra o novo e pede nova confirmação; duplo clique/retry bloqueado; remoção só de item que está no carrinho; id/variante inventados recusados; propostas validadas também na saída. |
| Cross-sell / upsell / kits | Complementos: reais, disponíveis, dentro do orçamento, sem repetir item do carrinho nem produto dispensado ("Agora não"). Upsell: mesma categoria, mais caro, dentro do teto, só diferenças de ficha. Combinação: 2–5 produtos reais, total pelos preços reais, rotulada "sugestão da ValerIA — não é kit oficial, sem desconto". |
| Contexto | Produto da página, variante selecionada, coleção, carrinho (só ids+quantidades, conferidos no catálogo), recusados, orçamento, nome. **Sem** token de carrinho, e-mail ou telefone ao modelo. |
| Métricas | Eventos pseudonimizados com deduplicação + agregado diário **anônimo** (`valeria_web_metrics_daily`, base da Central de Inteligência). Marca opaca `_valeria` (prefixo do hash da sessão) como propriedade oculta dos itens adicionados. Endpoint `/pixel` para o Web Pixel (`checkout_completed`) = **venda assistida, nunca incremental**. |
| Flags | `features.{cartAdd,cartView,complements,upsell,combos,metrics,knowledge}` na `erp_vr/valeria_web_config`; cada uma liga/desliga sozinha. `enabled`/`aiEnabled` seguem valendo. |
| Identidade | Abertura nova (curta, sem IA/equipe/preços, com "Como posso te chamar?"), cabeçalho "ValerIA · Consultora virtual · Vitre Decor" sem selo, transparência de IA no rodapé, chips comerciais contextuais, "Falar com a equipe" só no menu ⋯. |
| Nome | Só frase explícita ou resposta curta e capitalizada na 1ª mensagem; nunca produto/saudação/pedido. Resposta só com o nome **não gasta IA**. Vai ao ERP (substitui "Visitante #N" mantendo o número), ao contexto e à mensagem do WhatsApp; corrigível; apagado junto com a conversa. |
| Mobile | Botão **com texto** ("Precisa de ajuda para escolher?", versão curta em telas < 360 px), áreas seguras do iOS, sobe sobre barra fixa de compra, recolhe-se se sobrepuser botão de compra/variante, painel inferior (bottom sheet ~82%) com alça, minimizar/fechar/expandir, deslizar para baixo, teclado via `visualViewport`, fonte 16 px (evita zoom do Safari). |
| WhatsApp | Botão → formulário compacto (nome preenchido, WhatsApp opcional + autorização, **resumo editável**, sem e-mail) → `wa.me` do número configurado. Registra intenção, resumo editado e clique; **clique ≠ envio** (`envioConfirmado:false`); sem 2ª fila humana. |
| Conhecimento | Coleções, políticas (troca/devolução etc.) e páginas do sitemap por recuperação seletiva (≤ 3 trechos curtos), conteúdo tratado como dado; frete/prazo/transportadora removidos. |

## B. Reaproveitado
Catálogo e cache Shopify existentes; núcleo conversacional, guardas de saída (preço/medida/link/desconto), teto de IA e transação de reserva; `valeria_web_config` (flags); Atendimentos (aba E-commerce, mensagens de sistema, assumir/responder/resolver); `forgetWebConversation`; scripts `prod_web_config`, `excluir_conversa_web`. Nenhum novo CRM, ERP, cérebro de IA, carrinho ou checkout.

## C–F. Demonstrações (navegador isolado + loja simulada com a Ajax Cart API, backend no Emulator)
- Cartão com quantidade → "✓ Adicionado" → cabeçalho da loja passa a "Carrinho 2" (sincronização com o tema); recarregar a página mantém o carrinho.
- "Ver meu carrinho": linhas, subtotal, "Continuar comprando / Ver meu carrinho / Finalizar minha compra".
- Proposta de remoção a partir do carrinho real; preço alterado na loja → "O preço mudou para R$ 600,00. Toque de novo para confirmar" (nada adicionado); duplo clique adicionou exatamente 2 unidades.
- Produto com variantes → seletor "Escolha a opção"; "a partir de R$ 530,00".
- Mobile 375×812: botão com texto acima da barra fixa de compra; bottom sheet; teclado simulado (visualViewport 440 px) mantém campo e resposta visíveis; fluxo "Marina" → "Prazer, Marina!".
- Complementos, upsell, combinação e conhecimento: cenários E2E (abaixo). **Checkout:** o botão leva a `/checkout` (na loja real, o checkout oficial da Shopify; na demo, página simulada).

## G. Eventos coletados
`product_recommended`, `cart_proposal_*`, `combo_shown`, `complement_shown`, `upsell_shown`, `recommendation_dismissed`, `cart_add` (com origem: card/proposta/combo/complemento/upsell), `cart_remove`, `cart_change`, `cart_view`, `checkout_click`, `whatsapp_intent`, `assisted_order` (via pixel). Custo de IA já existe nos rastros e no teto diário. Níveis: **assistida** (pedido com item `_valeria`), **adicionada diretamente** (receita das linhas com a marca), **atribuída** (regra a definir), **incremental** — *não* medida (exigiria grupo de controle).

## H. Segurança e privacidade
Flags desligadas por padrão; tokens nunca no contexto, URL ou payload; ids numéricos validados; limites de taxa; isolamento por sessão (token + hash); eventos deduplicados; `/forget` apaga nome, resumo, métricas por conversa, eventos e encaminhamento (agregado diário permanece, sem id); `/pixel` valida formato, deduplica por pedido e rotula como não verificado; nenhum dado de pagamento; GPT-5-mini; limites de IA inalterados.

## I. Testes
| Suíte | Resultado |
|---|---|
| Unitários `functions-valeria` | **1027/1028** — a única falha (`vitre_draft_writer_parity`) já falhava antes (pré-existente) |
| E2E Emulator (modelo e loja simulados, sem custo) | **55/55**, incluindo 17 cenários novos (flags, proposta, variante ambígua, manipulação, carrinho como contexto, combinação, upsell, complemento/dispensar/isolamento, eventos deduplicados, pixel, exclusão, rollback por flag, nome, formulário WhatsApp, conhecimento) |
| Regressão ERP (Rules/Atendimentos) | 7/7; abas por canal 12/12 |
| Navegador (viewport móvel emulado) | botão, bottom sheet, teclado simulado, carrinho/remoção/preço/duplo clique |

Mapa dos cenários pedidos: A–C, E–K, M–Q, S: unit + E2E; D: contexto de carrinho (E2E) + sincronização na demo; L: botão `/checkout` (checkout real **não** exercitado); R: E2E (botão/formulário/URL); T: navegador móvel (demo).
**Simulado:** modelo de IA (roteirizado), loja (Ajax Cart simulada), teclado (visualViewport simulado). **Não feito (pendente):** teste com GPT-5-mini real da Fase 2; teste no tema Shopify real não publicado + dispositivo iOS real; Web Pixel real instalado; checkout real. Não gastei saldo de IA da homologação.

## J. Limitações reais
1. O widget **não** pôde ser injetado na página real da loja a partir do `localhost` (bloqueio do navegador); portanto o encaixe com o tema real ficou verificado só pelas medições: na página real do produto (375 px) **não há barra fixa inferior** e "Adicionar ao Carrinho" é um botão em fluxo — a rotina que recolhe o botão da ValerIA sobre botões de compra foi implementada, mas **não** foi vista funcionando na loja real.
2. O tema Dawn customizado da Vitre não tem `cart-drawer`: a sincronização atualiza só `.cart-btn` (`is-empty`) e emite `cart:updated`. Confirmar no tema real.
3. Se o Web Pixel **filtra** propriedades com `_` no `checkout_completed`, a venda assistida cairá para 0 (a doc não diz). Alternativa: propriedade sem `_`, visível no pedido.
4. O pixel precisa ser instalado por um administrador (Configurações → Eventos do cliente → pixel personalizado, com consentimento de analytics). Não instalei.
5. A Central de Inteligência ainda **não lê** `valeria_web_metrics_daily` (sem Rule de leitura nem tela): os dados estão sendo preparados, a visualização fica para a fase seguinte.
6. Parcelamento/Pix/FAQ/cuidados/personalização/história da marca só chegam à ValerIA **se estiverem em Páginas/Políticas da Shopify**; hoje parte disso vive em seções do tema e nas fichas dos produtos (HTML), fora do JSON público. Solução proposta (sem terceira base): publicar essas informações como Páginas da loja; o índice as absorve sozinho a cada 30 min.
7. Política de frete **não** é indexada (prazos/transportadoras divergem) — por decisão anterior.
8. Contato oferecido pelo modelo no fluxo de personalização (ele ainda sugere registrar contato às vezes): não bloqueante.

## K. Inventário do conhecimento da ValerIA
| Informação | Hoje | Fonte |
|---|---|---|
| Produtos, variantes, preços, disponibilidade, fotos, medidas, materiais, descrições, categorias | ✅ | `/products.json` (cache 30 min; sincroniza novos/alterados/estoque) |
| Coleções | ✅ (flag `knowledge`) | `/collections.json` |
| Troca e devolução, contato, termos | ✅ (flag) se publicados em Políticas | `/policies/*` (hoje **vazios** na Shopify, exceto privacidade) |
| Páginas institucionais, FAQ, cuidados, marca | ✅ (flag) **se existirem como Páginas** | sitemap oficial |
| Pagamento, parcelamento, Pix (5%), promoções | ⚠️ só o que está nas fichas; sem fonte oficial própria | seções do tema |
| Frete e prazo | ❌ deliberadamente fora (divergente) | — |
| Personalização | ⚠️ regra do prompt (encaminha ao WhatsApp); sem página oficial | — |

## L. Ativação e rollback (quando autorizada)
1. Deploy em **homologação** (codebase `vitrewebhomolog`, sem tocar o App Review) e tema Shopify **não publicado** apontando para ela; teste real com saldo de homologação (≈ 8 turnos).
2. Em produção, nada muda até `prod_web_config.js set 'features={...}'`. Ordem sugerida: `metrics` → `cartAdd`+`cartView` → `complements` → `upsell`/`combos` → `knowledge`.
3. Rollback de qualquer recurso: `set 'features={"combos":false,...}'` (efeito em ≤ 15 s); `ai-off`/`off` continuam valendo. Conversas e carrinhos dos clientes **não** são apagados.
4. A publicação do widget (arquivo estático) é Hosting do ERP; Functions: `valeria:valeriaWebChat` e `valeriaWebCatalogSync` pela config dedicada; **sem** deploy automático.

## M. GO/NO-GO da Fase 2
**NO-GO para ativar em produção agora; GO para a homologação cloud.** Motivos: falta o teste real (GPT-5-mini + tema real + iOS), a decisão de privacidade abaixo e a verificação do pixel. Todo o código é seguro de publicar com as flags desligadas.

---

# Complemento — respostas pedidas

## Privacidade: o que a política V2 já cobre e o que falta (NÃO publicado)
Cobre: nome opcional (informado na conversa), resumo comercial, encaminhamento voluntário ao WhatsApp, exclusão. **Falta** (sugestões de redação, para sua aprovação):
- "Quando você usa o carrinho pelo chat, enviamos à IA apenas os identificadores e as quantidades dos produtos do seu carrinho e o produto da página em que você está — nunca dados de pagamento." (contexto de carrinho/página → OpenAI).
- "Para entender quais atendimentos ajudaram a vender, registramos eventos de uso (produtos adicionados, cliques para o checkout) com um identificador aleatório da conversa, e, se você comprar com itens adicionados pelo chat, uma marca técnica no pedido."
- Usar o nome "para tratá-lo pelo nome durante a conversa" (já implícito, vale explicitar).

## ChatVolt — inventário (somente leitura; nada foi alterado ou excluído)
| Classe | Itens encontrados |
|---|---|
| **Webhook antigo sem uso** | `valeriaWebhookChatvolt` (0 execuções em 30 dias) e `scripts/rebind_chatvolt_api_key.sh`, `sync_chatvolt_valeria_tools.js` |
| **Functions de ferramentas do agente externo** (`valeria*`, Bearer `VALERIA_BEARER_SECRET`) | ~25 endpoints HTTP (`valeriaGetCatalog`, `valeriaCalcularOrcamento`, `valeriaCriarOrcamento`…) — **0 execuções em 30 dias**; mas a **lógica** (catálogo, cálculo, pré-orçamento, briefing) é o cérebro comercial a **reaproveitar** na integração Meta direta |
| **Secrets** | `CHATVOLT_API_KEY` (ligado a 9 Functions do ERP e ao webhook); `VALERIA_BEARER_SECRET`/`_PREV` (só os endpoints acima) |
| **Ainda usado pelo ERP** | `atdEnviarMensagemHumano`, `atdAssumirAtendimento`, `atdDevolverParaValeria`, `atdRetentarMensagem`, `atdEnviarAnexoManual`, `atdEnviarOrcamentoOficial`, `sendVitreQuoteToConversation`, `orcConfirmarPagamentoValeria`, `atdSimularMensagemCliente` — **enviam pelo transporte ChatVolt** nas conversas de WhatsApp. Para o canal **site** o transporte nunca é usado (por isso funcionam no e-commerce). |
| **Dados a preservar** | `atendimentos`/`mensagens` (inclui as conversas `whatsapp`), `valeria_conversations`, `valeria_briefings`, `valeria_technical_briefings`, `valeria_simulations`, `valeria_pre_orcamentos_revisao`, orçamentos |
| **Reutilizável sem ChatVolt** | núcleo conversacional (`valeria_core`), `web_channel` (guardas, teto, ferramentas), catálogo Vitre, `commercial_quote_orchestrator`, `technical_briefing`, `active_pilot_*` (flags/allowlist) |
| **Código legado provável** | `chatvolt_provider.ts`, `chatvolt_send_adapter.ts`, `chatvolt_attachment_send.ts`, adaptadores no pipeline/shadow |
**Desativação gradual proposta:** (1) trocar, no ERP, o transporte de envio por uma interface `WhatsAppTransport` com implementação Meta (e manter o ChatVolt apenas como fallback desligado); (2) desligar o webhook (`valeriaWebhookChatvolt`) só depois da Meta direta estar recebendo; (3) remover `CHATVOLT_API_KEY` das Functions que deixarem de usá-lo; (4) só então desabilitar/destruir secrets (nunca destruir versões na mesma rodada); (5) manter históricos. Hoje **nada** impede o e-commerce — ele já é 100% próprio. *Observação:* o guard de pós-deploy `verify_valeria_web_prod.js` ainda confere "webhook do ChatVolt não republicado"; deve ser aposentado junto com a limpeza.

## Números comerciais — diagnóstico
- **Vitre …0970:** é o número publicado na loja (rodapé) e usado pelo `wa.me` do e-commerce; confirmado por você. Configurado em `valeria_web_config.whatsappNumber` (somente dígitos; o modelo nunca escreve número).
- **VR Marcas …6787:** nenhuma Function ou secret de produção o referencia; a integração Meta (homologação) é do App Review; `META_APP_ID/SECRET` existem como secrets. **Nada conectado/migrado por mim.**
- O ChatVolt, se ainda tiver algum número vinculado, **não recebe tráfego** (0 execuções do webhook em 30 dias).

## Proposta de integração multinúmero (reaproveita ERP e ValerIA)
1. **Registro de números** (`erp_vr/whatsapp_numbers/{phone_number_id}`): `{marca, displayPhone, provider:'meta', perfilComercial, catalogoId, flags, ativo}`. O `phone_number_id` do webhook da Meta decide marca e perfil — nunca o nome/conteúdo.
2. **Atendimento** já tem `channel`, `marca`, `canalLabel`, `externalConversationId`; acrescentar `numeroComercialId` (+ `displayPhone`) e `provider`. A chave da conversa passa a ser `(phone_number_id, wa_id)` — o mesmo consumidor falando com os dois números gera **duas conversas independentes** (sem fusão).
3. **Perfis**: `vitre_brand_profile` e o perfil VR (já existe no núcleo) selecionados por número; catálogos e ferramentas por marca (VR: calculadora/orçamento; Vitre: catálogo + rascunho).
4. **Transporte de resposta**: interface única `WhatsAppTransport.send(numeroComercialId, …)` — resposta **sempre** pelo número da conversa; guard rejeita envio se `numeroComercialId` ≠ da conversa.
5. **ERP**: aba WhatsApp com filtros *Todos / VR Marcas — 6787 / Vitre Decor — 0970* lendo `numeroComercialId`; aba E-commerce inalterada.
6. **Continuidade site → WhatsApp**: o `wa.me` pode carregar um código curto (ex.: `#V-4F2A`) que só relaciona o briefing registrado ao atendimento do WhatsApp **quando o cliente enviar a mensagem**; sem fundir históricos nem criar cliente duplicado.
7. **Ativação** só com autorização: App Review aprovado → conectar um número por vez, primeiro em modo sombra.
*Não implementado nesta rodada (decisão: proposta).*

## Verificações pendentes do go-live (item 2 do pedido anterior)
Posicionamento/mobile e convivência com o botão fixo: **verificados na demo**; na loja real, medidas feitas (sem barra fixa) mas a rotina de recolhimento não foi vista. `wa.me`: validado pelos testes (URL sem token/identificador); **nenhuma mensagem real foi enviada**. Número …0970 confirmado por você.
