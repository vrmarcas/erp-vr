# ValerIA Vitre 2.0 — refinamento final (relatório A–P)

Branch `feat/valeria-vitre-commerce-conversion` (tudo commitado) · homologação `erp-vrmarcas-homolog` · widget **v1.5.0** · prompt `vitre-web-2.4.0-enxuto`. Produção e App Review: **não tocados** (fingerprint idêntico; base de conhecimento **não** gravada em produção; ValerIA 1.0 segue ativa).

## A/B. Conhecimento comercial oficial e manual de conservação
Gravados **só em homologação** em `erp_vr/valeria_web_knowledge`: 13 assuntos — pagamento, parcelamento (6x sem juros), Pix (5%), produção e entrega (6–8 dias úteis + transporte), arrependimento (7 dias, do recebimento), garantia (90 dias, sem limitar direitos legais), personalização (medidas sob avaliação), limpeza, proteção contra arranhões, temperatura e sol, armazenamento, conservação (visão geral), contatos (vitredecor@gmail.com; WhatsApp só pelo botão). Cada entrada tem **fonte, data e responsável pela confirmação, ativo/inativo e data de atualização** ("fornecido e confirmado pelo responsável pela empresa").
Administração sem deploy: `node scripts/vitre_web_chat/conhecimento_admin.js list|seed|set|active --project …` (dry-run por padrão). Só entra o que está **ativo e confirmado**; o conteúdo é dado e não altera regras de segurança; a base confirmada **prevalece** sobre texto da loja (o texto da loja continua saneado, sem prazo/transportadora).
Recuperação seletiva: o backend detecta o assunto e injeta **só 1–3 trechos** (nunca o manual inteiro) no contexto; sem chamada extra à OpenAI. O Pix de 5% e o preço no Pix (5% sobre o preço verificado da Shopify) passam na guarda comercial; outros descontos e cupons continuam bloqueados. A guarda passou a aceitar "6 a 8 dias úteis" só como **produção** (nunca como prazo total) e 7/90 dias de arrependimento/garantia.

## C. Divergências ainda publicadas na loja (nada foi alterado)
| # | Onde | O que diz | Oficial |
|---|---|---|---|
| 1 | **FAQ das páginas de produto** (seção do tema; vista em Forli e Cesena), item "03 Como funciona o pagamento?" | "até 12x sem juros" | 6x |
| 2 | **FAQ das páginas de produto**, rodapé "Fala com a gente" | atendimento@vitredecor.com.br | vitredecor@gmail.com |
| 3 | **/pages/politicas-de-devolucoes-e-reembolso** | "prazo médio de produção de 10 a 30 dias úteis" | 6 a 8 dias úteis |
| 4 | **/pages/politica-de-frete** | pedidos processados em 2 a 3 dias úteis; entrega estimada 5 a 15 dias úteis | 6–8 dias úteis de produção + transporte |
Consistentes com o oficial: página "Formas de Pagamento" (6x, Pix 5%), selos e textos da página de produto (6x, Pix, "Produção sob encomenda: 6 a 8 dias úteis + prazo de envio"), política de devolução (7 dias do recebimento; 90 dias de garantia). A ValerIA **não repete** os itens divergentes: os trechos conflitantes (prazos em dias, transportadora) são removidos do conteúdo da loja.

## D. Teclado no iPhone
Causa provável (a confirmar no seu aparelho): o painel era ancorado por `bottom = innerHeight − vv.height − offsetTop`, com `padding-bottom` de área segura mesmo com o teclado aberto, e sem tratar o deslocamento (`offsetTop`) que o Safari aplica ao revelar o campo — gerava faixa da loja entre o chat e o teclado.
Correção: com o teclado aberto o painel passa a ocupar **exatamente o viewport visual** (`top = visualViewport.offsetTop`, `height = visualViewport.height`, sem padding de área segura), reavaliado nos eventos `resize/scroll` do visualViewport e em 0/120/320/650 ms após focar/desfocar (animação do teclado); ao fechar volta a 82% e a rolagem da loja é restaurada; com zoom manual o ajuste é suspenso. Cabeçalho e campo/Enviar ficam visíveis e o histórico rola.
Teste: lógica verificada com `visualViewport` simulado (390×844): fechado → painel 692 px (82%), base em 844; teclado (508 px) → top 0, base 508, **lacuna 0**; teclado com deslocamento 120 px → top 120, base 508; fechar → volta ao normal. **Não valido como corrigido no Safari real**: depende do seu teste.
Barra de preview: é injetada pela Shopify para `preview_theme_id`; no desktop o `pb=0` a escondeu, no seu iPhone não. **Não afeta clientes** (visitantes não veem a barra). Link alternativo abaixo.

## E. Continuar ou iniciar nova conversa
Nova visita (aba nova ou ausência >30 min) com conversa anterior: "Que bom ter você de volta[, Nome]! 🤍 Quer continuar de onde paramos ou posso te ajudar a encontrar algo novo?" com **Continuar atendimento** e **Iniciar nova conversa** (nome só se o visitante o informou). Não reaparece ao navegar, minimizar ou reabrir na mesma jornada (verificado). Menu do chat: Falar com a equipe · Meu carrinho · **Iniciar nova conversa** · Apagar esta conversa. "Iniciar nova conversa" cria nova sessão, não apaga a anterior, não mexe no carrinho da Shopify e, com atendimento humano em andamento, fica indisponível (mostra o motivo); limite de 8 s entre reinícios e o limite de sessões por IP do servidor continuam valendo. "Apagar" segue sendo a exclusão de dados.

## F. Presentes
"Quero dar um presente" → resposta **sem IA** (0,8 s): "Que especial, [Nome]! 🤍 É um presente para alguém em especial ou para alguma ocasião? Tem uma faixa de valor em mente?" (não repete se já perguntou; não pergunta se já houve orçamento/destinatário/ocasião). "Quero gastar até R$ 500" → três opções reais dentro do orçamento até perto do teto; "Não tenho orçamento definido" → três faixas (acessível, intermediária, sofisticada) de tipos diferentes, com a diferença de valor explicada. Sem desconto de kit, sem oferta de equipe.

## G. Cross-sell
Complemento só pela **matriz de afinidade** (tipo diferente + universo de uso em comum: maquiagem, vinho/bar, café, mesa posta, banheiro, decoração, closet, joias) e nunca o produto de referência/recusados nos cartões. **Asti (bonés)** → hoje só o Organizador de Bolsas Catânia (grupo "closet", afinidade inferida por mim — ajustável); porta-guardanapo e quadro não são mais sugeridos. Sem afinidade (ex.: porta-cápsulas, porta-colar, bandeja Forli) → pergunta de ambiente, sem IA: "Em qual ambiente você pretende usar …? Com isso consigo procurar outras peças que façam sentido para o espaço." Cenários reais: Cesena→Matera; Matera→Cesena/Ancona; Cosenza→Caixa para Gin (upsell Lyon); Lille/Galheteiro→talher/guardanapo; papel higiênico→porta-lenço/toalha de lavabo. Upsell: mesmo tipo + ganho **verificado** (volume ≥15% **ou** mais compartimentos declarados), dentro do orçamento.

## H. Mensagem enviada ao WhatsApp (padrão exato)
```
Olá! Sou Gabriel. Vim pelo atendimento da ValerIA no site da Vitre Decor e gostaria de solicitar um orçamento personalizado.

*Produto:* Organizador de Bonés em Acrílico Asti.

*Personalização:* Gostaria de aumentar as medidas desse organizador para comportar mais bonés.

Gostaria de verificar a viabilidade e receber um orçamento.
```
Com dados informados acrescenta um bloco "*Medidas:* … / *Quantidade:* … / *Finalidade:* … / *Cidade:* …" (só campos preenchidos). Sem "Observações" (ficam no ERP), sem telefone/e-mail, quebras de linha codificadas na URL, destino …0970, link nativo, nada enviado automaticamente. Verificado em homologação com a página do Asti e da Forli.

## I. Produto da página atual
Abrir a página do produto + chat → "Olá! Sou a ValerIA, sua consultora virtual da Vitre. 🤍 Quer saber mais sobre Bandeja Forli para Bancada ou está procurando outras peças para combinar com ela? Como posso te chamar?" — **sem IA**, nome real validado no catálogo pelo handle público da URL (variante vem do formulário e é validada no servidor; preço/estoque nunca vêm do navegador). Chips: "Quais são as medidas? / O que combina com essa peça? / Como posso utilizar este produto? / Tem opções semelhantes?". Na Forli: "Qual o tamanho dessa?" → duas medidas e preços reais; "Quanto fica no Pix?" → 5%, valor final na loja; "Tem como fazer em outra medida?" → resumo + botão do WhatsApp (1 s). Contexto de tipo de página (inicial, coleção, produto, carrinho, presentes) entra no prompt; a página é contexto auxiliar (a conversa em andamento prevalece). Cartão contextual com foto: **não implementado** (priorizei latência/mobile).

## J. Sobreposição do botão
Protege preço, preço promocional, Pix, parcelamento, quantidade, variantes, "Adicionar ao carrinho", comprar agora e checkout. Ordem: botão com texto → **compacto (só o ícone, mesmo canto)** → recolhido; troca só após ~450 ms estável (sem pular na rolagem); usa o retângulo do texto, não do bloco. Teste na Forli (390×844): rolagem 0 normal · 150 compacto · 250–420 recolhido (o botão cobriria a 2ª variante "33X25X4") · ≥520 normal.

## K. Regressão
E2E **61/61** (6 novos: saudação/nome, presente, abertura contextual, personalização, caminho rápido, reservas); unitários **165/165**. Jornadas reais (GPT-5-mini): conhecimento (17 perguntas: 6x, Pix, produção, transporte, arrependimento, garantia, álcool, detergente, sol, micro-ondas, armazenamento, medidas, e-mail) respondidas **fielmente à base**; presente (3 variações), cross-sell (Asti/Cesena), Forli (3 perguntas), WhatsApp (Asti/Forli). Falhas encontradas e corrigidas: Pix bloqueado pela guarda de desconto; código "(pedido_do_cliente)" vazando no texto; dicas inventadas ("papel manteiga") e oferta de produto em pergunta de cuidado → regra "sem dicas fora da base"; pedido de medida diferente não gerava botão → agora determinístico. **Limitação:** respostas de cuidado ainda podem terminar oferecendo produtos (permitido, mas não pedido).

## L. Complemento da privacidade
Texto integral v2 (inclui continuidade, nova conversa × apagar, página atual sem histórico de navegação, WhatsApp, eventos): `scripts/vitre_web_chat/POLITICA_PRIVACIDADE_VALERIA_COMPLEMENTO_FASE2.md` (enviado; **não publicado**).

## M. Consumo e saldo
Usado **US$ 0,6713 de 0,75** (275 chamadas); **saldo US$ 0,079**. Rodada atual ≈ US$ 0,034. Sem aumento de teto e sem chave de produção. Desempenho preservado: prompt 8,5 mil caracteres; deterministas ~0,8–1,2 s; IA 2,3–7 s (conhecimento 2,5–5 s); custo ~US$ 0,001–0,002/resposta.

## N. Link para o teste final no iPhone
**https://vitredecor.com/?preview_theme_id=163138142399&pb=0&_ab=0&_fd=0&_sc=1** — se a barra insistir, use "Copy link" do Admin. Roteiro: abrir a Forli → abrir a ValerIA (abertura contextual) → "Qual o tamanho dessa?" / "Quanto fica no Pix?" / "Tem como fazer em outra medida?" → teclado aberto/digitar/enviar/fechar → sair e voltar (continuar/nova conversa) → Asti → "O que combina com esse produto?" → presente → rolar a página e observar o botão sobre preço/Pix/variantes. WhatsApp: só abrir e fechar (não enviar).

## O. Preservação
ValerIA 1.0, ERP e tema publicado de produção, Rules, App Review, números e chave de produção: não alterados; nenhuma mensagem real enviada; nada de ChatVolt.

## P. GO/NO-GO
**GO para o seu teste final no iPhone.** **GO condicionado à publicação** depois de: (1) seu teste no iPhone (teclado/zoom/botão); (2) aprovação do complemento de privacidade; (3) sua autorização de merge/deploy, de gravar a base oficial em **produção** (`conhecimento_admin.js seed --project erp-vrmarcas --apply`) e de ligar as flags/`perf` em produção; (4) correção das 4 divergências da loja (item C) — recomendada antes do lançamento; (5) decisão sobre Web Pixel/atribuição (não faz parte do núcleo). Risco aberto: afinidade "closet" (bonés↔bolsas) é inferência minha.
