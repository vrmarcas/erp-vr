# Política de Privacidade — complemento FINAL para aprovação (2026-12-14)

> **NÃO PUBLICADO. Aguarda a aprovação do dono E a revisão jurídica.** Nada deste documento foi publicado no site, no tema ou na página de políticas da loja.
> Este arquivo **consolida e substitui para fins de aprovação** `POLITICA_PRIVACIDADE_COMPLEMENTO_FASE5_2026-12-11.md` (mesma estratégia: **complementar** a seção já publicada,
> sem substituir nem remover nada) e atualiza o estado ao que existe em 14/12/2026 (`master` b65dfa1, incluindo a retomada no site, PR #14).
>
> Regras deste texto: (1) só entra no "publicar agora" o que está **ativo hoje**; (2) cada finalidade nova tem um bloco **pronto para inserir**, amarrado à sua flag e
> marcado **"NÃO publicar até ativar"**; (3) toda afirmação cita o módulo do código; (4) o que depende de decisão jurídica está marcado — nada aqui é parecer jurídico.
>
> Base da comparação: texto público de `vitredecor.com/policies/privacy-policy` relido em **14/12/2026** (somente leitura). Seção "Assistente virtual (ValerIA) no chat do site",
> subtítulos: *Quais informações tratamos no chat; Para que usamos; Quem trata em nosso nome; Por quanto tempo mantemos; Como apagar a sua conversa; Carrinho e checkout;
> Armazenamento no seu navegador*. O publicado já diz: contato é voluntário e a caixa de autorização começa desmarcada; WhatsApp só abre mensagem pronta; "não medimos nem atribuímos compras";
> dados enviados à OpenAI (transferência internacional); sessão do navegador expira em 72 h; sem prazos numéricos de retenção.

---

## 1. Estado real hoje (o que está no ar × o que não está)

Interruptores: `features.*` e `contactPolicyVersion` em `erp_vr/valeria_web_config` (`web_config.ts`, `commerce.ts`); `flags.*` e `recuperacao.*` em `erp_vr/valeria_yever_config`
(`commerce_yever/yever_flags.ts`, `recuperacao_site.ts`); constantes de código em `inteligencia/retencao_relatorio.ts`. Padrão de tudo: **desligado** (só `true` literal liga).
A coluna "ligado em produção" reflete o que a documentação da Fase 5 registra (nada foi ligado); **o valor atual dos documentos de configuração de produção NÃO foi lido nesta rodada** — conferir com `prod_web_config.js ... show` antes de publicar.

| Finalidade | Interruptor | Código ativo no master? | Ligado em produção (segundo os docs) | Entra no texto |
|---|---|---|---|---|
| Atendimento no chat, carrinho, WhatsApp com mensagem pronta, apagar conversa | — | sim | **sim** (já publicado) | já publicado |
| Pedido de falar com a equipe + horário | — | sim (widget 1.6.0) | sim | **Parte A (publicar)** |
| Contato voluntário (formulário + CRM) | `features.contactCapture` + `contactPolicyVersion` | sim (`captura_contato.ts`, `contato_crm.ts`, rota `/contato`) | **não** | Parte B1 |
| Retomada no site (aviso ao voltar) | `recuperacao.siteResume` | sim (`recuperacao_site.ts`, widget 1.6.2 — **1.6.2 ainda não publicado no tema**) | **não** | Parte B2 |
| Continuidade site → WhatsApp com código | `features.transferCode` | parcial (`transferencia_canais.ts`, `transferencia_whatsapp.ts`; **sem webhook da Meta no master**) | **não** | Parte B3 |
| Atendimento humano pelo WhatsApp oficial (Meta) | — (canal Meta fora do master) | **não** (só na branch `fix/meta-handoff-credencial-propria`) | **não** | Parte B4 |
| Análise de conversas reais (Central de Inteligência) | `ANALISE_CONVERSAS_REAIS_ATIVA = false` (constante) | só dados **sintéticos** (`inteligencia/*`) | **não** | Parte B5 |
| Exclusão/anonimização automática por prazo | `EXCLUSAO_AUTOMATICA_ATIVA = false` (constante) | só simulação (`retencao_relatorio.ts`, `retencao_historico_core.ts`) | **não** | Parte B6 |
| Atribuição de compra / venda confirmada (Yever) | `features.attribution` + `flags.attributionItem/Journey` | sim, desligado (`yever_webhook_http.ts`, `attribution.ts`, `web_chat_http.ts` /pixel) | **não** | Parte B7 |
| Recuperação por canal externo, incentivos/cupons | `recuperacao.externalChannels` (sem efeito) | só simulação/demonstração | **não** | **fora deste complemento** (exige política própria) |

---

## 2. PARTE A — Para publicar AGORA (reflete só o que está ativo)

Três acréscimos pequenos; nenhum descreve recurso inativo. Mantêm-se **inalterados**: identificação "Vitre Decor" (J1), dados tratados, finalidades, direitos, e-mail de contato.

### A1. Em "Assistente virtual (ValerIA) no chat do site", depois do 1º parágrafo
> **Falar com a nossa equipe.** A ValerIA atende apenas aqui, no chat do site; ela **não** conversa pelo WhatsApp. Quando você pede para falar com uma pessoa, ou quando o assunto exige a equipe (por exemplo, um problema com um pedido), o chat mostra um botão que abre o WhatsApp oficial da Vitre Decor com uma mensagem pronta: nada é enviado sem a sua confirmação no próprio WhatsApp, e lá quem responde é a nossa equipe. O pedido também fica registrado no nosso sistema de atendimento, e você pode continuar conversando com a ValerIA no chat. Nossa equipe atende de segunda a sexta-feira, das 9h às 18h (horário de Brasília); fora desse horário, a resposta pode não ser imediata. Se uma pessoa da equipe assumir a sua conversa no chat do site, a ValerIA deixa de responder nela até a equipe devolver o atendimento.

Base no código: botão e pedido de atendimento (`web_chat_http.ts`, `human_handoff.ts`); horário (`TeamHours`/`isTeamAvailable` em `web_config.ts`); modo humano (`modoAtendimento`). **Conferir antes de publicar:** o horário "seg–sex 9h–18h" precisa estar de fato configurado em `teamHours` (o código só traz esse valor como EXEMPLO, `EXAMPLE_TEAM_HOURS`).

### A2. Em "Por quanto tempo mantemos", ao final
> Pedidos, notas fiscais e demais registros de compra seguem os prazos legais próprios e as regras da loja, independentemente do chat.

### A3. Em "Quem trata essas informações em nosso nome", no item OpenAI — **só depois da validação J3**
> Pelas condições do serviço contratado, o conteúdo enviado pelo chat não é usado pela OpenAI para treinar os seus modelos.

Não há como confirmar isso pelo código; depende do contrato/termos vigentes da OpenAI. Se J3 não for confirmada, **não publicar A3**.

---

## 3. PARTE B — Textos prontos, UM POR FINALIDADE. **NÃO publicar até ativar.**

Cada bloco só entra no mesmo dia em que a respectiva flag for ligada e **depois** da aprovação do dono + jurídico. Cada um indica o que **também** precisa mudar no texto já publicado.

### B1. Captura voluntária de contato (WhatsApp/e-mail) → CRM
**Flag:** `features.contactCapture = true` **e** `contactPolicyVersion` = identificador da versão publicada (ex.: `2026-12-politica-v1`) em `erp_vr/valeria_web_config`. Sem a versão, o código não liga (`web_config.ts`; teste `fase5_contato_gate_http.test.ts`).
**NÃO publicar até ativar.**

> **Contato e retorno, só quando você escolher.** Conversar com a ValerIA, ver produtos e comprar nunca exigem telefone ou e-mail. Se você quiser, pode informar seu WhatsApp (ou, como alternativa, seu e-mail) para: receber a seleção de produtos da conversa; receber o link para continuar a compra depois; ou pedir que a equipe retorne o atendimento. Antes de você enviar, o chat informa para que o contato será usado, e usamos o contato **somente para essa finalidade**.
> Guardamos: o WhatsApp ou e-mail informado, a finalidade escolhida, o nome (se você o informou na conversa), a data e a versão desta política vigente na hora. O contato fica em um cadastro de atendimento interno da Vitre Decor (CRM), visível à equipe, e é ligado à sua conversa para que a equipe saiba do que se trata. Se o mesmo contato pedir mais de uma vez, os pedidos são reunidos no mesmo cadastro.
> **Novidades e ofertas são uma autorização separada e opcional.** A caixa para recebê-las vem **desmarcada** e só vale se você a marcar; pedir ajuda ou retorno **não** inscreve você em campanhas.
> Se você apagar a conversa pelo botão do chat, o registro do contato feito por ela é removido; se a equipe já tiver trabalhado esse cadastro no CRM, ele é mantido e apenas deixa de ser ligado à conversa apagada.

Base: `captura_contato.ts` (opções, finalidade declarada, `consentimentoCampanhas.aceito=false` por padrão, só `true` literal conta), `contato_crm.ts` (lead em `erp_vr/crm_leads`, deduplicação, `valeria_contatos_voluntarios`, `esquecerContatoNoDict`), rota `/contato` (`web_chat_http.ts`), formulário no widget (`vitre-chat.js`: "É opcional…", caixa de campanhas desmarcada).
**Também alterar no publicado:** "o contato é usado só para continuar a conversa, não para marketing" → acrescentar a exceção da autorização separada de campanhas.
**Atenção para o dono/jurídico:** o formulário diz que dá para cancelar o recebimento "quando quiser", mas **não existe no código um mecanismo automático de revogação** (desmarcar depois não revoga; é pedido próprio, `p3_contato_crm.test.ts`). O texto precisa indicar um canal real de cancelamento e a equipe precisa de um procedimento para atendê-lo. Quem decide a base legal (consentimento × legítimo interesse) é o jurídico (J2).

### B2. Retomada no site (aviso ao voltar)
**Flag:** `recuperacao.siteResume = true` (`erp_vr/valeria_yever_config`; `recuperacao_site.ts`). Requer publicar o widget 1.6.2 no tema.
**NÃO publicar até ativar.** Segundo `FASE5_PILOTO_RETOMADA_SITE_2026-12-13.md` este degrau não coleta nem envia nada novo e **não exige política**; o texto abaixo é opcional (transparência), a critério do jurídico.

> **Quando você volta ao site.** Se você voltar ao chat depois de um tempo, com produtos já recomendados ou no carrinho e sem pedido concluído, o chat pode mostrar uma lembrança da conversa anterior, no próprio site. Não enviamos mensagem por WhatsApp, e-mail ou outro canal por causa disso, e não oferecemos desconto por esse aviso. Guardamos um registro técnico de que o aviso foi mostrado, para não repeti-lo.

Base: `recuperacao_site.ts` (canal só "site", ambiente fixo sem canal externo; ledger `valeria_recuperacao_tentativas` com `retencaoAte` de 180 dias; intervalo mínimo de 24 h; texto fixo sem cupom/prazo/urgência).
**Atenção:** o campo `retencaoAte` é gravado, mas **não há exclusão automática ativa** (B6); não afirmar que o registro "é apagado em 180 dias" enquanto B6 não estiver ativo.

### B3. Continuidade site → WhatsApp com código
**Flag:** `features.transferCode = true` (`erp_vr/valeria_web_config`) **e** webhook oficial da Meta recebendo mensagens. **Hoje o webhook não existe no master**; só ligar quando houver.
**NÃO publicar até ativar.**

> **Continuar do site para o WhatsApp.** Ao abrir o WhatsApp a partir do chat, a mensagem pronta pode incluir um **código de atendimento** aleatório e temporário (por exemplo, "VT-7KQ2MX"). O código não contém seus dados nem o conteúdo da conversa e vale por até 7 dias. Se você enviar a mensagem com o código, a nossa equipe consegue continuar o seu atendimento sem que você precise repetir tudo: ela vê um resumo do que já foi tratado (produtos de interesse, necessidade, etapa da compra). Sem o código, não ligamos o seu WhatsApp à conversa do site. Registramos o clique no botão como intenção de contato — isso não significa que uma mensagem foi enviada ou recebida.

Base: `transferencia_canais.ts` (código `VT-`/`VM-` de 6 símbolos aleatórios, TTL 7 dias, uso único, bloqueio após 5 códigos inválidos/dia, clique ≠ recebido, **sem associação sem código**), `resumoTransferencia` (conteúdo do resumo), `transferencia_whatsapp.ts` (fila da equipe).
**Também alterar no publicado:** a frase "a equipe retoma pelo nosso sistema" e a descrição do WhatsApp (hoje "só abre mensagem pronta").
**Para o jurídico:** o número de WhatsApp de quem escreve passa a ser tratado pela Vitre (e pela Meta, operadora do canal) — incluir Meta como terceiro (J1/J3) e prever o prazo dos códigos (ver B6).

### B4. Atendimento humano pelo WhatsApp oficial (canal Meta)
**Flag:** não há flag no master — o canal Meta só existe na branch `fix/meta-handoff-credencial-propria` (plano de merge em `FASE5_PILOTO_META_HANDOFF_2026-12-12.md`) e depende de App Review e do webhook de produção da Meta. **NÃO publicar até ativar.**

> **Atendimento da equipe pelo WhatsApp.** Quando você nos escreve no WhatsApp oficial da Vitre Decor, a conversa é atendida pela nossa equipe. As mensagens que você envia e as respostas ficam registradas no nosso sistema de atendimento, ligadas ao seu número de telefone, e passam pela plataforma do WhatsApp (Meta), que trata os dados conforme a política dela. Só respondemos depois que uma pessoa da equipe assume o atendimento.

Base: `transferencia_whatsapp.ts` (`assumirAtendimento`, `responderComoHumano`: só responde depois de assumido, sempre pelo número da marca; atendimento por marca + contato).
**Por que esta frase é provisória:** hoje o publicado diz (e o código confirma) que a ValerIA **não** atende no WhatsApp; se algum dia a ValerIA (IA) responder dentro do WhatsApp, é outra finalidade, com texto próprio (J1: identificação do controlador, VR Marcas). Este bloco cobre **apenas atendimento humano**. Confirmar os termos da Meta/WhatsApp Business antes de redigir a versão final.

### B5. Análise de conversas para inteligência (temas, objeções, oportunidades, melhoria do conhecimento)
**Flag:** **constante de código** `ANALISE_CONVERSAS_REAIS_ATIVA` (hoje `false as const`, `inteligencia/retencao_relatorio.ts`) — ligar exige mudança de código revisada, não configuração. Hoje a Central só consome dados **sintéticos** (`exigirDadosSinteticos`).
**NÃO publicar até ativar.**

> **Relatórios internos para melhorar o atendimento.** Podemos analisar as conversas do chat para gerar relatórios internos com temas e dúvidas frequentes, objeções, produtos procurados e necessidades não atendidas, para melhorar o catálogo, as informações da loja e o atendimento. Os relatórios mostram apenas contagens e categorias — não incluem nomes, contatos ou trechos de conversas — e cada item só aparece se tiver ocorrido em um número mínimo de conversas (hoje, 3). Conversas de teste e conversas que você apagou não entram. Lacunas de informação percebidas podem virar propostas de melhoria do conhecimento da ValerIA; toda proposta é revista e aprovada por uma pessoa da Vitre antes de qualquer mudança, e nada muda automaticamente.

Base: `insights_core.ts` (`minConversas` padrão 3; testes/apagadas omitidas), `propostas_conhecimento.ts` (fila: rascunho → teste → autorização por Master; `publicadoNaBaseOficial: false`), `central_5_7_homologacao.test.ts`.
**Também alterar no publicado:** "Para que usamos" e "Quem trata" (finalidade nova).
**Para o jurídico (J2):** base legal (legítimo interesse exige teste de balanceamento documentado) e se a análise por IA exige menção específica.
**Cuidado:** o limiar mínimo de 3 é decisão do Master ainda não definitiva; se mudar, o texto muda.

### B6. Prazos de retenção e exclusão/anonimização
**Flag:** **constante de código** `EXCLUSAO_AUTOMATICA_ATIVA` (`false as const`, `retencao_relatorio.ts`); hoje `executarRetencao` recusa sempre. **NÃO publicar até ativar — e só depois que a exclusão automática estiver implementada, testada e aprovada.**

Prazos **propostos no código** (`POLITICA_PROPOSTA` em `retencao_historico_core.ts`: conversas 180 d, rastros 90 d, eventos 365 d, testes 7 d; mais, segundo `FASE5_PILOTO_CENTRAL_RETENCAO_INCENTIVOS_2026-12-12.md`, transferências 30 d, tentativas 2 d e contatos 365 d no mesmo módulo). **Não são promessa publicada e dependem de J5.** Texto-modelo:

> **Por quanto tempo guardamos.** (a) Conversas encerradas: até **[180]** dias após o encerramento (conversas em andamento não são apagadas por prazo). (b) Registros técnicos de funcionamento: até **[90]** dias. (c) Eventos de navegação no chat: até **[12 meses]**, depois transformados em números agregados sem identificação. (d) Conversas de teste internas: até **[7]** dias. (e) Códigos de continuidade para o WhatsApp: até **[30]** dias depois de expirar ou serem usados; registros de tentativas inválidas: até **[2]** dias. (f) Contatos informados voluntariamente: até **[12 meses]** sem novo atendimento, ou antes, se você pedir ou cancelar. (g) Pedidos, notas e dados fiscais seguem os prazos legais próprios. Ao fim dos prazos, os dados são excluídos ou anonimizados (ficam só números agregados, sem nome, contato, identificador ou texto).

Valores entre colchetes = proposta, sujeitos à aprovação. Acrescentar apenas os itens cujas coletas estiverem ativas (e, f só com B3/B1). **Atenção ao que já é gravado com prazo:** `valeria_commerce_events` (90 d) e `valeria_web_orders` (5 anos) têm `retencaoAte` no webhook da Yever (`yever_webhook_http.ts`); `valeria_recuperacao_tentativas` (180 d). Se o Firestore tiver política de TTL configurada para esses campos **não foi verificado**.
**Também alterar no publicado:** substituir "pelo tempo necessário" pelos prazos (hoje o publicado não promete prazo numérico — **não** antecipar).

### B7. Atribuição de compras ao chat / venda confirmada (Yever)
**Flag:** `features.attribution` (marca oculta `_valeria` + Web Pixel) em `valeria_web_config` **e** `flags.yeverEvents`, `flags.paymentReconciliation`, `flags.attributionItem` em `valeria_yever_config`. A atribuição só liga depois da prova do identificador (ver `YEVER_PERGUNTAS_PARA_ENVIO_2026-12-14.md` e o ensaio `yever_ensaio_reproduzivel.js`) e da autorização do dono.
**NÃO publicar até ativar.**

> **Compras ligadas ao chat.** Quando você adiciona um produto ao carrinho pelo chat, o item pode receber uma marca técnica oculta (um código aleatório derivado da sessão do chat, sem dados pessoais). Se você concluir e pagar o pedido, nossa plataforma de checkout (Yever) nos informa o estado do pedido e os itens, e usamos a marca para saber se aquela compra veio de uma conversa do chat, para medir a efetividade do atendimento em números agregados. Recebemos o estado e o valor do pedido e os itens; **não** guardamos dados do comprador vindos da plataforma (nome, documento, telefone, e-mail, endereço) nem dados de pagamento. Uma compra só é contada como ligada ao chat com pagamento confirmado e com a marca presente no item pago; coincidência de produto, valor ou horário não é critério. Conversas de teste não entram.

Base: `yever_payload.ts` (minimização: sem cliente/documento/telefone/e-mail/endereço/códigos de pagamento), `yever_state.ts` (só a API confirma pagamento), `attribution.ts` (camada 1 = marca no item pago; "possível" nunca contabilizado), `venda_confirmada.ts` (frete fora do faturamento atribuído), `web_chat_http.ts` `/pixel` (grava `orderHash`, tags e valores).
**Também alterar no publicado:** a frase **"não medimos nem atribuímos compras ao chat"** e a descrição do checkout.
**Para o dono:** incluir a Yever como terceiro (papel de operadora, local de processamento e retenção são as perguntas 10 do documento de perguntas) e decidir se o texto menciona o cookie de analytics (o código usa o hash do `ga_client_id` só como indício "possível", `attribution.ts`).

---

## 4. Ordem de ativação × texto (resumo)
| Ao ligar… | Publicar junto | Também alterar no publicado |
|---|---|---|
| Contato voluntário (5.4) | B1 | exceção de campanhas; canal de cancelamento |
| Retomada no site | B2 (opcional) | — |
| Código site→WhatsApp (5.2) | B3 + B4 | descrição do WhatsApp; Meta como terceiro |
| Análise de conversas reais (5.7) | B5 | "Para que usamos"/"Quem trata" |
| Exclusão automática (5.11) | B6 | "Por quanto tempo mantemos" |
| Atribuição Yever (5.6) | B7 | "não medimos nem atribuímos compras" |

## 5. Pontos que dependem de decisão jurídica (J1–J5, mantidos)
- **J1 Controlador:** Vitre Decor e VR Marcas são a mesma pessoa jurídica? Encarregado (DPO) e canal. Não alterar "Vitre Decor" até validar.
- **J2 Finalidades e bases legais:** contato/retorno (execução de procedimentos preliminares × consentimento); campanhas (consentimento); análise de conversas (legítimo interesse + LIA); atribuição de compras.
- **J3 OpenAI:** não uso para treinamento (A3), retenção de logs do fornecedor, local de processamento, cláusulas de transferência internacional (art. 33 LGPD; Resolução CD/ANPD 19/2024).
- **J4 Segurança:** redação sobre cofre de segredos só após conferir a limpeza técnica (o legado do ChatVolt foi fechado em commits recentes, mas a revisão final está agendada — ver `CHATVOLT_AUDITORIA_DESATIVACAO_2026-12-11.md`).
- **J5 Prazos:** validar os prazos de B6 antes de implementar a exclusão.
- **Novos:** J6 canal e procedimento real de cancelamento de campanhas (B1); J7 papel da Meta e da Yever como operadoras (B3/B4/B7).

## 6. Aprovação (nada é publicado sem os dois campos preenchidos)
- [ ] Dono: aprova a Parte A para publicação agora (A3 só após J3).   Data: ________
- [ ] Revisão jurídica: parecer sobre A1–A3 e J1–J7.   Data: ________
- [ ] Dono + jurídico: aprovam cada bloco B1–B7 **no dia em que a respectiva flag for ligada**.
- [ ] Informar `contactPolicyVersion` (B1) com o identificador da versão efetivamente publicada.

## 7. O que NÃO foi verificado
Configuração atual dos documentos de produção (`valeria_web_config`, `valeria_yever_config`); se existe política de TTL no Firestore; contrato/termos da OpenAI, Meta e Yever; o texto completo do tema (só a seção do chat foi relida, de forma resumida); horário real configurado em `teamHours`.
