# RASCUNHO para revisão: adendo à Política de Privacidade da Vitre Decor (ValerIA)

> **Não publicado.** Precisa de revisão jurídica e da sua aprovação antes de ir para `vitredecor.com/policies/privacy-policy`.
>
> Na Shopify: Configurações → Políticas → Política de privacidade. Inserir como nova seção, depois de "Como usamos as informações pessoais".
>
> Os trechos marcados **[DEFINIR]** dependem de decisão sua. Não inventei prazos nem procedimentos que não existem.

---

## Assistente virtual (ValerIA) no chat do site

Nosso site oferece um chat com a **ValerIA**, uma assistente virtual baseada em inteligência artificial. Ela ajuda você a encontrar produtos, consultar informações publicadas na loja e, se você quiser, falar com uma pessoa da nossa equipe. A ValerIA se identifica como assistente virtual no início de toda conversa.

**Quais informações tratamos no chat**

- **As mensagens que você escreve** e as respostas da ValerIA ou da nossa equipe.
- **A página da loja em que você estava** quando enviou a mensagem (apenas o endereço da página).
- **Os produtos sugeridos** e os cliques nesses produtos.
- **Um identificador de sessão aleatório**, gravado no armazenamento local do seu navegador. Ele serve para manter a conversa enquanto você navega entre as páginas e expira em até 72 horas.
- **Um código técnico derivado do seu endereço IP**, que muda a cada dia. Ele é usado só para limitar abusos (excesso de mensagens). Não guardamos o endereço IP em si.
- **Somente se você decidir informar:** seu nome, e-mail e/ou WhatsApp, quando pedir atendimento humano. Esses dados só são registrados com a sua autorização expressa no próprio chat.

O chat não pede cadastro, senha, documentos nem dados de pagamento. Não envie esse tipo de informação pela conversa.

**Para que usamos**

- Responder às suas perguntas e recomendar produtos.
- Permitir que uma pessoa da equipe continue o atendimento.
- Melhorar o atendimento e entender quais produtos e dúvidas são mais comuns.
- Prevenir abuso do serviço.

**Quem trata esses dados em nosso nome**

- **Google Cloud / Firebase:** hospedagem e armazenamento das conversas no nosso sistema de atendimento.
- **OpenAI:** processa o texto das mensagens para gerar as respostas da ValerIA.

Esses fornecedores podem estar localizados fora do Brasil. **[DEFINIR/CONFIRMAR]** as condições contratuais de tratamento de dados com a OpenAI e com o Google para a conta usada.

**Por quanto tempo mantemos**

**[DEFINIR]** o prazo de retenção das conversas do chat. Hoje não existe exclusão automática programada.

Você pode **apagar a conversa a qualquer momento** pelo próprio chat: menu "⋯" → **"Apagar esta conversa"**. Isso remove as mensagens e os dados de contato informados na conversa, e encerra a sessão.

**Seus direitos**

Os direitos descritos nesta política também valem para os dados do chat. Para exercê-los, use o contato indicado abaixo.

---

### Fatos técnicos que embasam o texto (para revisão)

| Afirmação | Onde está no código |
|---|---|
| Identificador de sessão no `localStorage` (`vitre_valeria_session_v1`) e status no `sessionStorage` | `vitre-chat/vitre-chat.js` |
| No servidor, só o hash SHA-256 do token | `web_session.ts` |
| Validade da sessão de 72 h | `web_config.ts`: `sessionTtlHours` |
| IP guardado só como hash diário | `hashIp`, em `web_session.ts` |
| Contato só com consentimento explícito | rota `/handoff`; o campo `consentimentoContato` registra o texto e a hora do aceite |
| Página de origem: só o caminho da URL | `pagePath`, sanitizado |
| "Apagar esta conversa" apaga mensagens e contato e revoga a sessão | rota `/forget` |
