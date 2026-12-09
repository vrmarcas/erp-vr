# Complemento da Fase 2 à seção "Assistente virtual (ValerIA) no chat do site" — v2 (atualizado em 09/12, após o teste final) — PARA APROVAÇÃO (NÃO PUBLICADO)

> Texto integral para colar na seção já aprovada (V2). Cada bloco diz **onde entra**. Itens entre [colchetes] só valem se a funcionalidade correspondente for ligada (pixel de venda, medição). Nada aqui foi publicado na loja.

---

## 1) Acrescentar à lista "Quais informações tratamos no chat"

- **Contexto da página atual:** além do endereço da página, a ValerIA recebe o nome do produto que você está vendo e a variante selecionada na página, para responder perguntas como "qual a medida deste produto?".
- **Resumo comercial do seu carrinho:** quando o carrinho pelo chat está ativo, a ValerIA recebe, junto com a sua mensagem, os itens do seu carrinho (produto, variante, quantidade e valor) para poder ajudar, por exemplo, a conferir o subtotal ou sugerir um complemento. **Esse resumo é enviado ao provedor de inteligência artificial** que gera as respostas (ver "Quem trata essas informações"). Não enviamos nome, e-mail, endereço, telefone nem dados de pagamento do checkout.
- **Ações no carrinho feitas pelo chat:** o chat só **propõe** adicionar, remover ou alterar itens; a alteração acontece quando **você toca no botão de confirmação**. Registramos essas ações (por exemplo, "produto adicionado pelo chat", "carrinho visualizado", "clique em Finalizar compra", "sugestão dispensada") para melhorar o atendimento e medir seus resultados.
- **Eventos de interação:** produtos recomendados, cliques em produtos, adição ao carrinho, uso de complementos e combinações sugeridas, pedido de contato por WhatsApp e consumo do serviço de inteligência artificial. Esses registros ficam associados à sua conversa por um identificador técnico (**pseudonimizado**: ele não revela quem você é, mas permite ligar os registros à mesma conversa). **Eles não são anônimos** enquanto a conversa existir.
- **Dados agregados:** mantemos contagens diárias, sem identificação de conversa (por exemplo, "quantos produtos foram adicionados ao carrinho pelo chat no dia"). Elas **não permitem identificar você** e não são apagadas junto com a conversa.
- **Seu nome, se você quiser dizê-lo:** quando o chat pergunta "Como posso te chamar?" e você responde, usamos o nome para tratá-lo com naturalidade, mostrá-lo à nossa equipe e preencher a mensagem de WhatsApp. Informar o nome não é obrigatório.
- [**Marcador técnico no carrinho:** os itens adicionados pelo chat recebem uma marca técnica oculta (um código derivado do identificador da sessão, sem dados pessoais) que permite saber, depois da compra, se o chat participou dela. Essa verificação usa o pixel da loja e **respeita as suas preferências de privacidade**: se você não autorizou medições, nada é enviado.]

## 2) Acrescentar à lista "Para que usamos essas informações"

- Ajudar você a montar o carrinho e a concluir a compra no checkout oficial da loja, sem sair do site.
- Sugerir produtos que combinam com o que você escolheu (complementos, combinações e opções superiores), sempre a partir dos produtos reais da loja e do seu orçamento.
- Medir, de forma pseudonimizada ou agregada, se o chat ajuda a vender (conversas, produtos recomendados, adições ao carrinho, cliques para o checkout). [Medir a participação do chat em compras concluídas.] Essas medições mostram participação do chat, **não** provam que a compra aconteceu por causa dele.

## 3) Acrescentar em "Quem trata essas informações em nosso nome" (OpenAI)

Substituir o item da OpenAI por:
- **OpenAI:** recebe o texto da conversa, as informações dos produtos da loja, **a página em que você está e o resumo comercial do seu carrinho (produtos, quantidades e valores)** para gerar as respostas da ValerIA. O processamento ocorre fora do Brasil, incluindo os Estados Unidos.

## 4) Acrescentar em "Por quanto tempo mantemos"

- Eventos de interação e marcações de carrinho ligados à conversa são mantidos **enquanto a conversa existir** e apagados junto com ela.
- Os dados **agregados** (sem identificação da conversa) podem ser mantidos por mais tempo, pois não identificam você.
- [Registros de compras concluídas associados ao marcador do chat guardam apenas um código do pedido (hash), o valor e o marcador; são apagados junto com a conversa a que se referem.]

## 5) Substituir "Como apagar a sua conversa" (primeiro item)

- **Pelo próprio chat:** abra o menu **"⋯" → "Apagar esta conversa"** e confirme (ou peça no chat "quero apagar minha conversa" e siga a orientação). Isso elimina do nosso sistema de atendimento as mensagens, o nome, o resumo e o contexto do atendimento, os dados de contato e a autorização de contato informados, os registros técnicos de funcionamento das respostas, **os eventos de interação (cliques, carrinho, sugestões)**, **as métricas ligadas à conversa**, [o registro de compra associado ao marcador do chat,] o resumo de um eventual encaminhamento ao WhatsApp, e encerra a sessão. Mantemos apenas um registro mínimo, sem o conteúdo da conversa, de que a exclusão ocorreu. **O seu carrinho na loja não é alterado:** ele pertence à loja e segue as regras dela. Os dados agregados sem identificação não são apagados.

## 6) Novo bloco: "Carrinho e checkout"

O chat usa o **carrinho oficial da loja**: ele não cria outro carrinho nem guarda seus dados de pagamento. Quando você toca em "Finalizar minha compra", você é levado ao checkout seguro da loja, onde preços, frete e prazo são calculados. Pagamento, endereço e dados pessoais da compra são tratados pela loja e pelos meios de pagamento, conforme esta política. A ValerIA **nunca** pede nem recebe dados de pagamento.

## 7) Novo bloco: "Preferências e consentimento"

- O chat **não usa cookies de marketing** nem rastreia você em outros sites. Ele guarda no seu navegador apenas um identificador para manter a conversa (armazenamento local) e um marcador de leitura do carrinho no momento do uso.
- [Medições de compra feitas pelo pixel da loja seguem as suas escolhas de privacidade/cookies na loja.]
- Informar nome e contato é **voluntário**; a autorização de contato vem desmarcada. Você pode apagar a conversa quando quiser (item "Como apagar a sua conversa").
- Para exercer seus direitos (acesso, correção, eliminação, revogação etc.), escreva para vitredecor@gmail.com.

## 8) O que mudou em relação à V2 (para o seu controle)
Acrescentamos: contexto da página e variante; resumo do carrinho enviado à OpenAI; ações e eventos de interação (pseudonimizados) e dados agregados (anônimos); nome opcional; bloco de carrinho/checkout; bloco de preferências; exclusão ampliada (eventos e métricas por conversa) e esclarecimento de que o carrinho da loja não é alterado.

## 9) O que a exclusão cobre HOJE (verificado em homologação)
Mensagens; nome ("Visitante #N (dados excluídos)"); resumo e contexto; contato e consentimento; rastros técnicos dos turnos; eventos (`valeria_web_events`); métricas por conversa (`webMetrics`); encaminhamento ao WhatsApp; [pedido assistido ligado ao marcador]. **Não** apaga: agregado diário anônimo (`valeria_web_metrics_daily`) e o registro mínimo de que houve exclusão.
**Atenção operacional:** apagar a conversa também apaga os rastros usados para avaliar desempenho — consolide métricas anônimas antes de apagar conversas de teste.

---

## 10) Atualizações desta versão (continuidade, nova conversa, página atual e WhatsApp)

**Acrescentar a "Quais informações tratamos no chat":**
- **Página atual e produto que você está vendo:** ao abrir o chat, a ValerIA identifica o produto da página (pelo endereço público da página e pela variante selecionada) para responder "qual o tamanho dessa?" sem você repetir o nome. A cada mensagem, enviamos apenas a página em que você está no momento, **não o seu histórico de navegação**. Os dados do produto (preço, disponibilidade) vêm sempre da loja, não do seu navegador.
- **Continuidade da conversa:** o chat guarda, no seu navegador, um identificador da conversa e o horário da última atividade, para que você possa voltar e continuar de onde parou. Quando você retorna depois de um tempo, perguntamos se quer **continuar o atendimento** ou **iniciar uma nova conversa**. Usamos o seu nome nessa pergunta apenas se você mesmo o tiver informado.

**Substituir/acrescentar em "Como apagar a sua conversa" um parágrafo sobre "Iniciar nova conversa":**
- **"Iniciar nova conversa" é diferente de "Apagar esta conversa".** Iniciar uma nova conversa começa uma nova sessão e **não mistura** o assunto anterior com o novo; **não apaga** a conversa anterior (ela continua guardada pelo prazo descrito nesta política), **não altera o seu carrinho** da loja e **não encerra** um atendimento com a nossa equipe que esteja em andamento (nesse caso, a nova conversa fica indisponível até o atendimento terminar). Para **eliminar** os dados de uma conversa, use "Apagar esta conversa" (ou peça pelo e-mail vitredecor@gmail.com).

**Acrescentar em "Encaminhamento ao WhatsApp, se você escolher":**
- A mensagem pré-preenchida é escrita em primeira pessoa, com o **nome (se informado), o produto, o pedido de personalização e, se você disse, medidas, quantidade, finalidade e cidade**. Você vê e pode editar o texto antes de abrir o WhatsApp. **Não incluímos telefone, e-mail nem outros dados pessoais na mensagem nem no endereço do link**, e nada é enviado sem o seu toque no WhatsApp. Internamente, guardamos no atendimento um resumo estruturado (motivo do encaminhamento, produtos recomendados e anotações) para a equipe dar continuidade; ele não aparece na mensagem que você envia.
- Ao tocar em "Continuar pelo WhatsApp", a conversa passa a seguir os termos do próprio WhatsApp.

**Sem uso de marketing:** nenhum desses dados é usado para campanhas de marketing; esse uso exigiria autorização e fundamento próprios, que hoje não existem.

## 11) Checklist solicitado (o texto cobre)
Nome opcional ✔ (item 1) · continuidade da sessão ✔ (item 10) · início de nova conversa ✔ (item 10) · contexto da página atual ✔ (itens 1 e 10) · contexto comercial do carrinho ✔ (item 1) · encaminhamento voluntário ao WhatsApp ✔ (item 10) · eventos comerciais ✔ (itens 1 e 2) · exclusão dos dados associados ✔ (itens 5 e 9) · diferença entre reiniciar e eliminar ✔ (item 10) · dados anônimos × pseudonimizados ✔ (item 1).
