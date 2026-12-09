# Política de Privacidade da Vitre Decor — seção "Assistente virtual ValerIA" (versão final para revisão)

> **NÃO PUBLICADO.** O texto está pronto para revisão jurídica e para a sua aprovação.
>
> **Onde inserir na Shopify.** Admin da Shopify → **Configurações → Políticas → Política de privacidade**. Inclua como nova seção logo **depois de "Como usamos as informações pessoais"** e antes de "Segurança e retenção das informações". Depois clique em **Salvar**. A página pública fica em `https://vitredecor.com/policies/privacy-policy`, que é o link "Privacidade" do chat.
>
> **Quando publicar.** Antes de ativar o chat para clientes reais (item I.7 do checklist).
>
> Cada frase foi conferida com a implementação real (tabela ao final). O texto não traz nenhum prazo, procedimento ou condição que o sistema não cumpra hoje. Os dois pontos de decisão estão no fim deste arquivo.

---

## Assistente virtual (ValerIA) no chat do site

Nosso site oferece um chat com a **ValerIA**, uma assistente virtual com inteligência artificial da Vitre Decor. No início de toda conversa, ela informa que é uma assistente virtual. A ValerIA ajuda você a encontrar produtos e a consultar as informações publicadas na loja. Se você quiser, ela encaminha a conversa para uma pessoa da nossa equipe. Preços e condições finais são sempre os exibidos na página do produto e no checkout.

### Quais informações tratamos no chat

- **Mensagens da conversa.** Guardamos o que você escreve e as respostas da ValerIA e da nossa equipe.
- **Resumo do atendimento.** Ele é preparado a partir da conversa para que a equipe dê continuidade sem pedir tudo de novo. Pode incluir:
  - os produtos de interesse;
  - a quantidade;
  - a finalidade da compra, por exemplo "presente";
  - a faixa de valor que você mencionou;
  - as dúvidas pendentes.
- **Página de origem.** Registramos apenas o endereço da página da loja em que você estava ao escrever.
- **Produtos sugeridos.** Registramos quais produtos foram mostrados no chat e quando você clica neles.
- **Identificador de sessão.** É um código aleatório gravado no armazenamento local do seu navegador. Ele mantém a conversa enquanto você navega pelo site e **expira em até 72 horas**. Nossos servidores guardam apenas uma versão cifrada (hash) desse código.
- **Código técnico derivado do endereço IP.** Ele muda todo dia e serve apenas para limitar abusos, como excesso de mensagens. **Não armazenamos o endereço IP em si.**
- **Dados de contato, somente se você quiser informá-los.** Você pode deixar nome, e-mail ou WhatsApp de duas formas:
  - no formulário "Falar com a equipe", marcando a autorização "Autorizo a Vitre Decor a me contatar sobre este atendimento";
  - escrevendo-os na própria conversa enquanto aguarda a equipe.

  Registramos a data e a forma como o contato foi informado. Esses dados são usados **apenas para dar continuidade a esse atendimento**. Eles não são incluídos em listas de marketing nem no nosso cadastro de clientes.

O chat **não pede** cadastro, senha, documentos nem dados de pagamento. Por favor, não envie esse tipo de informação na conversa.

### Para que usamos essas informações

- Responder às suas perguntas e recomendar produtos do nosso catálogo.
- Permitir que uma pessoa da nossa equipe comercial continue o seu atendimento, inclusive pelo contato que você informar.
- Acompanhar a qualidade e o funcionamento do atendimento automático.
- Prevenir abusos e controlar o uso do serviço.

### Quem trata essas informações em nosso nome

- **Google Cloud / Firebase.** Executa o nosso sistema de atendimento. O banco de dados das conversas está na região do Brasil (São Paulo), e o processamento das mensagens do chat ocorre em servidores do Google nos Estados Unidos.
- **OpenAI.** Recebe o texto da conversa e as informações dos produtos da loja para gerar as respostas da ValerIA. O processamento acontece **nos Estados Unidos**.
- **Shopify.** Hospeda a nossa loja, conforme descrito nesta política.

Por isso, há **transferência internacional de dados**, especialmente para os Estados Unidos. Esses fornecedores tratam as informações em nome da Vitre Decor, para prestar esses serviços, nos termos dos contratos de tratamento de dados que mantemos com eles.

### Por quanto tempo mantemos

Não há exclusão automática das conversas do chat.

- **Conversas e dados de contato.** As conversas, o resumo do atendimento e os dados de contato informados permanecem no nosso sistema de atendimento pelo tempo necessário ao atendimento e ao relacionamento comercial, até que você peça a exclusão ou que a nossa equipe os remova.
- **Identificador de sessão.** Expira em até 72 horas.
- **Código derivado do IP.** Muda a cada dia.

### Como apagar a sua conversa

- **Pelo próprio chat, a qualquer momento.** Abra o menu **"⋯" → "Apagar esta conversa"** e confirme. Isso apaga as mensagens, o resumo do atendimento e os dados de contato informados na conversa, e encerra a sessão. Guardamos apenas o registro de que a exclusão foi feita, com a data e sem conteúdo.
- **Pelo e-mail vitredecor@gmail.com.** Use esta opção se você não tiver mais acesso à conversa, por exemplo se trocou de navegador ou de aparelho. Informe o e-mail ou o WhatsApp que deixou no chat, ou a data e o horário aproximados da conversa, para localizarmos o atendimento.

### Seus direitos

Nos termos da Lei Geral de Proteção de Dados (Lei nº 13.709/2018), você pode solicitar:
- a confirmação da existência de tratamento;
- o acesso aos seus dados;
- a correção de dados incompletos ou desatualizados;
- a anonimização, o bloqueio ou a eliminação de dados;
- a portabilidade;
- informações sobre com quem os compartilhamos;
- a revogação do consentimento dado para contato.

Esses direitos se somam aos descritos na seção "Seus direitos e opções" desta política.

### Contato

Para dúvidas sobre o chat ou para exercer seus direitos, escreva para **vitredecor@gmail.com**.

---

## Conferência com a implementação (para o revisor)

| Afirmação do texto | Comprovação |
|---|---|
| A ValerIA se identifica no início | `VITRE_DISCLOSURE_MESSAGE` (`vitre_brand_profile.ts`), enviada em toda sessão nova |
| Mensagens e resumo do atendimento | Subcoleção `atendimentos/{id}/mensagens` e campo `resumoComercial` (`web_atendimento_store.ts`, `web_turn.ts`) |
| Página de origem: só o caminho da URL | `sanitizePagePath` → `origemPagina` |
| Produtos mostrados e cliques | Rota `/event` → coleção `valeria_web_events` |
| Sessão de 72 h, só o hash no servidor | `sessionTtlHours: 72`; `hashToken` (`web_session.ts`); `localStorage` `vitre_valeria_session_v1` |
| IP só como código diário | `hashIp` = SHA-256 de (dia + IP) (`web_session.ts`) |
| Contato pelas duas vias, com data e origem registradas | `saveVisitorContact(…, "chat" \| "formulario")` grava `consentimentoContato {origem, em, texto}` |
| Não vai ao cadastro de clientes / marketing | Nenhuma escrita em clientes/CRM no canal web; o contato fica só no atendimento |
| Armazenamento no Brasil | Firestore de produção `erp-vrmarcas` em `southamerica-east1` (São Paulo), verificado em 2026-12-08 |
| Processamento nos EUA | Functions do canal em `us-central1`; API da OpenAI |
| Sem exclusão automática | Não existe rotina agendada de expurgo (verificado no código) |
| "Apagar esta conversa" apaga mensagens, resumo, contato e sessão | `forgetWebConversation` (corrigido nesta rodada para incluir resumo, contexto, rastros e eventos), coberto pelo teste E2E 25 |
| Exclusão por e-mail | A equipe usa `scripts/vitre_web_chat/excluir_conversa_web.js` (mesmo efeito, simulação por padrão) |
| E-mail de contato | Já é o contato publicado na política atual da loja (lido em 2026-12-08) |

---

## Os dois pontos de decisão (antes de publicar)

**1. Transferência internacional (LGPD, art. 33).** O texto acima diz apenas que ela existe e que é feita sob os contratos de tratamento. Para que isso seja verdade, confirme com o seu jurídico:
- **OpenAI.** O *Data Processing Addendum* (DPA) da OpenAI precisa estar aceito na organização dona da chave de produção. Ele é oferecido no painel da plataforma, para clientes da API.
- **Google Cloud / Firebase.** Vale o *Cloud Data Processing Addendum* (CDPA), aceito nos termos da conta Google Cloud do projeto `erp-vrmarcas`.
- **Mecanismo da LGPD.** Verificar se esses contratos bastam como mecanismo de transferência, ou se é preciso incorporar as cláusulas-padrão contratuais da ANPD (Resolução CD/ANPD nº 19/2024). Esta é uma questão jurídica. Eu não afirmo que os contratos já as contêm.

Também não afirmo nada sobre o prazo que a OpenAI guarda os dados nem sobre uso para treinamento. Isso depende dos termos e das configurações da conta: confira na própria organização OpenAI.

**2. Retenção.** Hoje não existe exclusão automática, e o texto não promete nenhuma. Recomendação proporcional à finalidade, para adotar como prática interna:

| Categoria | Recomendação | Como cumprir hoje |
|---|---|---|
| Conversas anônimas (sem contato, sem pedido) | Até 6 meses | Exclusão manual periódica pelo script `excluir_conversa_web.js` (por visitante) |
| Conversas com dados de contato | Até 12 meses após a última interação, ou até o pedido do titular | Idem; o pedido do titular é atendido na hora |
| Solicitações comerciais que viraram orçamento ou venda | Enquanto durar o relacionamento e os prazos legais de consumo | O pedido em si fica na Shopify ou no ERP, não no chat |
| Dados técnicos (sessão, código de IP, rastros de turno, eventos) | Sessão: 72 h (já automático). Demais: até 90 dias | Limpeza manual; o código de IP já muda a cada dia |
| Registros sujeitos a obrigação legal | Marco Civil da Internet, art. 15: registros de acesso a aplicações por 6 meses. O chat não guarda IP (só um código diário irreversível), e o acesso à loja é registrado pela Shopify | Validar com o seu jurídico se isso é suficiente |

Só declare prazos na política **depois** de implantar a exclusão automática correspondente (não faz parte desta rodada). Até lá, mantenha o texto como está acima. Ele é verdadeiro hoje.
