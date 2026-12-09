# ValerIA Vitre 2.0 — homologação real (Fase 2) — relatório

Data: 2026-12-09 · Branch `feat/valeria-vitre-commerce-conversion` (nada em master, nada em produção) · Projeto de homologação `erp-vrmarcas-homolog`.

## A. Tema não publicado
- Tema: **"TESTE ValerIA 2.0 - Fase 2 (nao publicar)"**, id `163138142399`, cópia do tema publicado em 09/12 (Dawn 15.3, botão de WhatsApp comentado, ValerIA no canto inferior direito).
- Link (abra logado no Admin): `https://vitredecor.com/?preview_theme_id=163138142399` · para compartilhar, use "Copy link" na barra de prévia do Admin.
- O widget carrega do canal de preview de homologação (`vitre-web`, expira 2026-12-23) e fala com a Function de homologação. O tema publicado continua apontando para produção.
- Todas as 7 flags estão **ligadas só em homologação**. Produção: nenhuma flag foi tocada.

## B/D. Carrinho real da Shopify (loja real, tema de teste, sessão do navegador sem dados de cliente)
| Teste | Resultado |
|---|---|
| Consulta do carrinho (chat) | OK — subtotal do chat = subtotal da loja = subtotal do checkout (R$ 505,00) |
| Adição / quantidade / duas unidades | OK — 2× Cosenza; marca `_valeria` gravada no item |
| Duplo clique | OK — 2 unidades (não 4); 3 ao alterar (não 6) |
| Alterar quantidade (2→3), remover | OK, pedidos pelo chat, com confirmação por toque |
| Combinação (2 produtos) | OK — adicionada uma vez |
| Contador/ícone do tema | OK — `is-empty` removido; contador numérico aparece na página do carrinho |
| Sincronização chat ↔ carrinho da loja | OK nos dois sentidos (a página `/cart` mostra o que o chat adicionou) |
| Navegação sem perder a sessão | OK — a conversa e o carrinho persistem entre páginas |
| Checkout oficial | OK — "Finalizar minha compra" abre o checkout da Shopify com os mesmos itens/total. **Nada foi preenchido.** |
| Botão antigo após o item sair do carrinho | OK — "Esse item não está mais no carrinho." |
| Mudança de preço / produto indisponível | **Só no simulador** (não alterei preço/estoque da loja real) |
| Isolamento entre dois visitantes | **Só no E2E** (sessões por token); não repeti na loja real |
Observação: o carrinho de teste ficou com itens no Chrome do Gabriel; esvaziar antes de uso pessoal.

## C. GPT-5-mini real — jornadas A–K
Achados reais (todos corrigidos e revalidados exceto onde indicado):
1. Texto mandava "tocar em Ver produto" para comprar, mas os cartões têm "Adicionar ao carrinho" → prompt corrigido (fechamento por "Adicionar ao carrinho").
2. "Algo mais barato" oferecia argola de guardanapo como organizador de maquiagem (uso inventado) → regra: mesma categoria, nunca trocar de categoria; revalidado (resposta honesta "não há mais barato na categoria").
3. Combinação com "organizador de bonés" para maquiagem → regra de pertinência; revalidado ("poucas opções para café até R$ 200", sem combinação forçada).
4. Complemento prometido sem cartão ("Vou mostrar as opções…") → backend agora exibe o complemento/upgrade sugerido (um por vez) e o texto descreve só ele.
5. Recusa ("não quero o Lyon") reexibia o produto recusado e insistia → regra de recusa; revalidado (reconhece e ajuda a finalizar).
6. Pergunta sobre o carrinho não descrevia itens; remoção informava subtotal **errado** (R$ 240 em vez de R$ 505) → o chat descreve itens e subtotal, nunca calcula subtotal pós-alteração; cartão do carrinho aparece junto quando a resposta fala dele (widget 1.3.1).
7. Depois de "Apagar conversa" o campo de mensagem parava de funcionar → nova sessão limpa (widget 1.3.2).
| Jornada | Resultado |
|---|---|
| A nome → produto → carrinho | OK ("Prazer, Marina", cartões com variante/qtd, adição real) |
| B combinação com orçamento | Mecânica OK (cartão, "Adicionar combinação", sem duplicar). Qualidade depende do catálogo: limitada por pertinência |
| C mais barato | OK após correção (honesta) |
| D complemento relevante | **Parcial**: exibe cartão coerente, mas o candidato (Ancona R$ 420 para quem escolheu o Cesena) é substituto, não complemento — limitação da regra de afinidade |
| E upsell | Parcial: diferenças verificáveis corretas (Lyon R$ 285 vs Cosenza) mas o modelo respondeu por comparação, sem acionar a ferramenta → o evento "upgrade apresentado" não foi registrado |
| F recusa | OK após correção |
| G página do produto + medidas | OK (30×10×17 cm, usou a página atual) |
| H produtos no carrinho | OK após correção |
| I personalização → WhatsApp | OK (botão, formulário) |
| J humano pelo site | OK (encaminha na hora, equipe responde no chat) |
| K exclusão | OK no backend: nome → "Visitante #N (dados excluídos)", métricas, eventos e (agora) pedidos assistidos removidos |
Passar pelo output guard **não** foi usado como prova: li cada resposta contra cartões, carrinho e ficha.

## E. Mobile
- **Não validado em iPhone real.** Validado só em viewport emulado (Fase 2 local) e no desktop real (botão com texto, canto inferior direito, painel, minimizar/fechar, cartões, variantes, carrinho, checkout).
- **Para você testar no iPhone:** abra o link do tema (item A) no Safari do celular logado no Admin ou pelo "Copy link". Roteiro: botão "Precisa de ajuda para escolher?" no canto direito; sem sobrepor "Adicionar ao Carrinho"; painel ~82% com o site visível acima; minimizar/fechar/expandir; teclado aberto sem cobrir o campo; rolagem; cartões; variante; adicionar; "Meu carrinho"; voltar à loja.

## F. WhatsApp
Validado na loja real, **sem abrir o WhatsApp** (capturei a URL): nome preenchido; resumo editável; WhatsApp opcional; sem campo de e-mail; autorização marcada; "Voltar" cancela; destino **…0970 (Vitre)**; URL sem token/e-mail; clique ≠ envio; registrado no ERP (intenção, resumo, clique).

## G. Conhecimento comercial
- Pronto: base curada e administrável, sem painel novo — documento `erp_vr/valeria_web_knowledge` (`entries[{id,titulo,texto,confirmadoEm}]`); **só entra o que tem `confirmadoEm`**; passa pelo saneamento (sem URL, e-mail, transportadora, prazo em dias). Vazia por enquanto.
- **Conflito real na própria loja:** parcelamento aparece como "até 6x sem juros" (páginas de produto) e "até 12x sem juros" (FAQ). A ValerIA não escolhe: precisa da sua confirmação. Promoção do Pix (5% OFF) é dinâmica e não será escrita como texto fixo.
- Ver "Pendências" abaixo.

## H. Métricas efetivamente coletadas (comprovadas em homologação)
Conversa iniciada (atendimento), produto recomendado, adição ao carrinho pelo chat (por origem: cartão/proposta/combinação), proposta de carrinho exibida, alteração de quantidade, complemento apresentado, intenção de WhatsApp, visualização do carrinho e **clique para checkout** (1 registrado). Consumo de IA por orçamento. Visão básica: `node scripts/vitre_web_chat/resumo_metricas_web.js --project erp-vrmarcas-homolog` (somente leitura; **sem receita nem conversão**).
Não comprovadas: complemento/upgrade **aceito** em fluxo real (contador por origem existe e está testado no simulador), upgrade apresentado (ver E), venda assistida (ver I).

## I. Atribuição / Web Pixel
- Documentação da Shopify: `checkout.lineItems[].properties` **existe** no evento (só em lojas com Checkout Extensibility), `checkout.attributes` também; **nada** diz que chaves iniciadas por `_` chegam ao pixel. Não vou presumir.
- Não instalei pixel (altera a loja inteira). Código pronto e comentado em `scripts/vitre_web_chat/web_pixel_valeria.js`: lê `_valeria` nas propriedades **e** nos atributos do checkout, só envia com marca, só o que o consentimento permitir (pixel em "Analytics"), guarda hash do pedido e totais.
- Teste seguro sem compra: o evento `checkout_started` dispara ao entrar no checkout (sem pagar) e carrega as mesmas propriedades; instalar uma versão só-log do pixel e abrir o checkout responde à dúvida. Compra concluída exige ambiente de teste da Shopify (pedido de teste/Bogus Gateway), **não feito**.
- Se `_valeria` não chegar: plano B oficial = gravar a marca como atributo do carrinho (`/cart/update.js`), que o checkout expõe. Não implementado.
- **Venda assistida ≠ venda incremental.** Hoje: zero vendas assistidas comprovadas.

## J. Complemento de privacidade (para revisão — NÃO publicado)
> **Contexto da página e do carrinho.** Para recomendar produtos, o assistente recebe, junto com a sua mensagem, o endereço da página que você está vendo e um resumo comercial do carrinho (produtos, quantidades e valores). Esse resumo é enviado ao provedor de inteligência artificial que processa a conversa. Não enviamos dados de pagamento, nome, endereço ou e-mail do checkout.
> **Eventos de uso.** Registramos ações feitas no chat (produto recomendado, produto adicionado ou removido do carrinho pelo assistente, visualização do carrinho, clique em "Finalizar compra", pedido de contato por WhatsApp) para melhorar o atendimento e medir resultados. Esses eventos ficam ligados à sua conversa por um identificador técnico (**pseudonimizado**, não anônimo) e são apagados quando a conversa é apagada.
> **Marcador técnico no carrinho.** Os itens adicionados pelo assistente recebem um marcador técnico oculto, sem dados pessoais, que permite saber se uma compra concluída teve a participação do assistente. [Vale só se o pixel de atribuição for instalado e respeitar o seu consentimento.]
> **Dados agregados.** Mantemos contagens diárias (por exemplo, quantas conversas e quantos produtos foram adicionados) sem identificação da conversa; elas não permitem identificar você e não são apagadas com a conversa.
> **Consentimento e preferências.** O chat não grava cookies de marketing; usa armazenamento local do navegador apenas para manter a conversa. Medições de compra pelo pixel da loja seguem as suas preferências de privacidade na loja.
> **Exclusão.** "Apagar esta conversa" remove mensagens, rastros técnicos, eventos, nome e contato informados, resumo comercial e o registro de pedido associado ao marcador. Pedidos concluídos na loja seguem as regras da loja e da lei.
Verificado em homologação: a exclusão cobre mensagens, eventos, métricas por conversa e contato; **corrigido nesta rodada** para cobrir também pedidos assistidos ligados ao marcador. **Não afirmo "anonimização"**: eventos são pseudonimizados; só o agregado diário é anônimo.

## K. Custo
Orçamento de homologação: US$ 0,50. Antes desta rodada: US$ 0,311. Após os testes: **ver "Custo final" no resumo** (≈ US$ 0,41–0,45 usados; ≈ US$ 0,05–0,09 restantes). Não reiniciei nem ampliei; não usei a chave de produção.

## L. Preservação
- Produção, ERP de produção, tema publicado, atendimentos reais, App Review, Rules, números e limites: **não alterados**. Hosting live de homologação: **não alterado** (só o canal de preview `vitre-web`). Impressão digital do App Review idêntica antes/depois do deploy. Functions Meta/ponte de homologação: sem mudança de `updateTime`.
- Nenhum merge, nenhum push, nenhum deploy em produção. Nenhum secret ou Function excluído. ChatVolt: intocado.

## Pendências (suas decisões, numa lista só)
1. **Parcelamento**: "até 6x" ou "até 12x sem juros"? (a loja diz os dois) e se a ValerIA pode citar parcelamento.
2. **Pix**: confirmar se posso dizer "há desconto à vista no Pix; o valor aparece na página do produto" (sem percentual fixo).
3. Confirmar textos para a base curada: cuidados/limpeza do acrílico, "acrílico risca/amarela?", troca/devolução (7 dias; troca por avaria), prazo de produção (hoje a ValerIA **não** informa prazos), processo de personalização/projeto sob medida, diferenciais.
4. Aprovar o complemento de privacidade (J) e quando publicar.
5. Autorizar instalar o pixel só-log (`checkout_started`) para provar se `_valeria` chega, e/ou ambiente de pedido de teste.
6. Testar o mobile no iPhone (roteiro em E) e dizer se aprova.
7. Complemento (D) e upsell (E): aceitar a qualidade atual ou priorizar regra de afinidade melhor + tool de upgrade obrigatória?
8. Ordem de ativação em produção (sugerida: métricas → carrinho+ver carrinho → complementos → combinações/upsell → conhecimento).
9. Esvaziar o carrinho do Chrome de teste e apagar o tema de teste quando terminar.

## M. GO / NO-GO para publicar a ValerIA 2.0
- **GO condicionado** para ativar em produção, em etapas, **só o núcleo**: carrinho pelo chat + ver carrinho + métricas (funcionam na loja real, sem pedido, com checkout oficial) — depois de: (a) seu teste no iPhone, (b) merge/deploy autorizado por você (guards: merge para `master`, Rules inalteradas, Functions seletivas), (c) copiar o widget v1.3.2 para o Hosting de produção e trocar o tema.
- **NO-GO por enquanto** para: venda assistida/receita (atribuição não comprovada), parcelamento/Pix no chat (conflito de conteúdo), e para vender complemento/upsell como diferencial até a regra de afinidade ser melhorada.
