# ValerIA Vitre: pacote de produção (2026-12-08)

Branch `release/valeria-web-vitre-prod` (topo da branch). Nada foi publicado, enviado ao GitHub (push) ou integrado ao master.

## A. O pacote está pronto

| Item | Estado |
|---|---|
| **Código** | Integrado sem conflitos. A branch `fix/meta-app-review-protecoes-publicadas` está incluída (proteções do App Review, páginas legais e guard; idênticas byte a byte ao que está publicado em homolog). |
| **Testes no código integrado** | Unidade 992/993 (1 falha que já existe no master: `vitre_draft_writer_parity`) · E2E 36/36 · Atendimentos + Rules no Emulator 7/7 · abas 12/12 |
| **Alterações desta rodada** | Só a guarda de **prazo e transportadora** (sua decisão do item 2). Unidade 61/61, E2E 36/36. |
| **Rules de produção** | O publicado (`d892dbc6…`, 26/08) é idêntico ao snapshot reconciliado. O release só **acrescenta restrições**: P0 Shopify, exclusão da conta de revisão (o UID é de homolog, então não tem efeito em produção) e leitura de `valeria_pre_orcamentos_revisao` restrita a comercial e master. |
| **Hosting de produção** | Versão atual `ef32d76618cd1902` (29/11, commit `68f68b8`). Não há nenhum arquivo servido fora do git: um deploy a partir de uma cópia limpa não perde nada. |
| **Secret OpenAI** | **Não existe** em produção (verificado). Só o código e a declaração estão prontos. |
| **Teto de R$ 5/dia** | Aplicado no backend por **reserva atômica em transação** antes de cada chamada. Fica em `dailyBudgetBrl` (5 reais) ÷ `usdBrlRate` (6,5) = **US$ 0,77/dia**, com reserva de US$ 0,02 por turno. O E2E 17 prova que 20 chamadas concorrentes nunca passam do teto. Não depende do painel da OpenAI. |

### Manifesto: o que entra em produção

O master local tem 5 commits ainda não publicados, de outra frente: `2a2c489`, `218ef07`, `f60bac3`, `94f6764` e `dbd4c25`. Eles entram no master e no GitHub, mas não têm efeito em produção:
- **No Hosting**, só atuam em conversas `whatsapp_meta`. Produção tem 0 dessas (são 3 `whatsapp` e 23 `erp_web`).
- **As Functions** deles (`vendedor*`, pré-orçamento) **não** estão no deploy seletivo.

Os outros 38 commits são da ValerIA Web, do P0 Shopify e do App Review. A lista completa sai com `git log --no-merges 68f68b8..release/valeria-web-vitre-prod`.

| Componente | O que publica |
|---|---|
| **Rules** | `firestore.rules` do release |
| **Functions `default` (5)** | `atdAssumirAtendimento`, `atdEnviarMensagemHumano`, `atdResolverAtendimento`, `atdDevolverParaValeria`, `atdSimularMensagemCliente`. Elas passam a suportar o canal `site` e aplicam a restrição por atendimento. |
| **Functions `valeria` (2, novas)** | `valeriaWebChat` e `valeriaWebCatalogSync` |
| **Hosting** | ERP com as abas WhatsApp / E-commerce, mais o widget em `/vitre-chat/vitre-chat.js` |
| **Fora do deploy** | `shopifySincronizarClientes` (sincronização de clientes: nunca configurada em produção, fica desligada); ChatVolt; Meta; `functions_ponte_homolog` |

## B. O que realmente impede o go-live

1. Chave OpenAI e secret de produção (item D).
2. Seção de privacidade publicada na Shopify (item E).
3. Sua autorização para integrar ao master, fazer push e deploy (item I).

Só isso. O conteúdo da loja **não bloqueia**:

| Inconsistência | Situação | Bloqueia? |
|---|---|---|
| SKU vazio (Siena) | A ValerIA usa o ID e o handle da Shopify, nunca o SKU | Não. Corrigir quando puder. |
| Transportadora: home "Total Express e Correios" × política "PAC/SEDEX" | A ValerIA **não cita nenhuma transportadora** (guarda determinística nova) | Não. Alinhar os textos depois. |
| Prazos: fichas "produção 6–8 dias úteis" × política "processamento 2–3 + entrega 5–15" e "estoque físico" | A ValerIA **não informa prazo em dias**. Encaminha para o carrinho (CEP) ou para a equipe. | Não. Definir o prazo oficial depois. |
| Políticas nativas da Shopify vazias (Envio, Reembolso, Contato) e "7 dias para troca" só nas fichas | A ValerIA não usa essas políticas | Não para a ValerIA. Recomendo preencher (obrigação do e-commerce, fora deste escopo). |
| Handle "resfriador-de-frios-treviso" num Quadro; Pix 5% fora do catálogo | Sem impacto: a ValerIA não cita o Pix nem usa o handle como nome | Não |

## C. Decisões comerciais suas

1. **Horário do atendimento humano.**
   - Hoje não há horário configurado: a ValerIA atende 24 h e, ao encaminhar, diz apenas que a resposta "pode não ser imediata", oferecendo deixar contato voluntariamente.
   - Para configurar, mande o horário. O comando é `node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas set 'teamHours={"days":[1,2,3,4,5],"start":"HH:MM","end":"HH:MM","label":"…"}' --apply`.
2. **Quem atende o E-commerce.**
   - Podem atender hoje **8 contas ativas: 7 master e 1 comercial**. Há ainda 2 comerciais desativados e 2 de produção, sem acesso.
   - Não existe permissão por canal (e não vou criar): qualquer comercial ou master vê as duas abas. O responsável pelo E-commerce é definido por combinação interna.
   - Para incluir um vendedor: ERP → menu **Criação de Usuários** (master) → perfil **Comercial**.
3. **Privacidade.** Os 2 pontos do item E.
4. **Data e hora da ativação supervisionada** e quem acompanha a primeira hora.
5. **Teste × conversa real — resolvido no código (commit "conversa real nunca é teste").** Não existe mais flag global. Só vira teste uma sessão criada com o header `X-Valeria-Test-Key` cuja credencial confere com `testKeyHash` (só o hash fica na config; `prod_web_config.js test-key <arquivo>` gera; `test-key-off` desliga). Todo visitante do site é real (`isTeste=false`). A limpeza de teste do ERP recusa qualquer conversa do site sem o marcador `testeVerificado`, gravado só pelo servidor. E2E 37/37 com o cenário novo 5b.

**Operação, como já está:**
- A ValerIA funciona 24 h, dentro dos tetos.
- O atendimento humano usa o ERP, aba E-commerce.
- Avisos: o contador do menu, os contadores por aba e o toast de "solicitou atendimento humano" (com o ERP aberto).
- Se o cliente sai do site, a conversa continua por 72 h no mesmo navegador, e a resposta do vendedor aparece quando ele volta. Se ele deixou contato, o vendedor retoma pelo WhatsApp ou e-mail.
- **Limitação registrada (sem mudança):** conversas do WhatsApp/ChatVolt antigo nunca incrementam `naoLidas`, então o contador da aba WhatsApp fica em 0 para elas. Na aba E-commerce o contador funciona.

## D. Chave OpenAI: passo a passo

1. Acesse **https://platform.openai.com** com a conta da **organização** que paga a API. Não use a organização ou o projeto da integração Meta / Piloto 4.
2. Vá em **Settings → Projects → Create project** e use o nome **`ValerIA Vitre - Produção`**.
3. Dentro do projeto, em **Limits**:
   - restrinja os modelos permitidos a **gpt-5-mini**, se a opção existir;
   - defina um orçamento mensal com alerta (ex.: US$ 30). Isso é só um alarme: o teto real é o do backend.
4. Vá em **API keys → Create new secret key**:
   - **Owned by:** *Service account* (não depende de uma pessoa), com o nome `valeria-vitre-prod-erp`, no projeto acima;
   - **Permissions:** *Restricted*, se disponível, com *Models: Read* e *Model capabilities: Write*. Se não houver essa opção, use *All*, restrita ao projeto.
5. Copie a chave (a OpenAI mostra uma única vez). **Não cole no chat.** No Terminal do Mac, rode o comando abaixo. Ele lê a área de transferência, cria o secret e limpa a área de transferência:
   ```bash
   pbpaste | tr -d ' \r\n' | gcloud secrets create VALERIA_VITRE_OPENAI_API_KEY --project erp-vrmarcas --replication-policy=automatic --data-file=- && pbcopy < /dev/null
   ```
6. Verifique, sem custo e sem exibir a chave:
   ```bash
   node scripts/vitre_web_chat/check_openai_key.js --project erp-vrmarcas
   ```
   O esperado é `HTTP 200 — chave válida; gpt-5-mini disponível`. Esse comando roda a partir da cópia limpa do repositório usada no deploy.
   - O deploy concede à Function o acesso ao secret automaticamente.
   - O pós-deploy confirma que a Function recebeu o secret (só o nome, nunca o valor).
7. **Para desligar:**
   - kill switch (item G1), que é imediato e não precisa mexer na chave;
   - se a chave vazar: **revogue** em API keys, crie uma nova e rode `gcloud secrets versions add VALERIA_VITRE_OPENAI_API_KEY --project erp-vrmarcas --data-file=-` (mesmo padrão do passo 5).

## E. Privacidade: texto final para revisão

O texto está em [`scripts/vitre_web_chat/POLITICA_PRIVACIDADE_VALERIA_FINAL_PARA_REVISAO.md`](vitre_web_chat/POLITICA_PRIVACIDADE_VALERIA_FINAL_PARA_REVISAO.md).
- **Onde colar:** Shopify → Configurações → Políticas → Política de privacidade, como nova seção depois de "Como usamos as informações pessoais".
- **O que ele não afirma:**
  - nenhuma exclusão automática;
  - nenhum local exclusivo de processamento (diz Brasil para o banco de dados e EUA para o processamento);
  - nenhuma garantia contratual que não foi verificada.

**Os 2 pontos de decisão:**
1. **Transferência internacional.** Confirmar com o seu jurídico:
   - que o *DPA* da OpenAI está aceito na organização da chave;
   - que o *CDPA* do Google Cloud cobre o `erp-vrmarcas`;
   - se é preciso incorporar as cláusulas-padrão da ANPD (Resolução CD/ANPD nº 19/2024).
2. **Retenção.** Recomendação interna:

   | Categoria | Prazo recomendado |
   |---|---|
   | Conversas anônimas | 6 meses |
   | Com contato | 12 meses após a última interação |
   | Que viraram venda | Ficam no ERP / Shopify |
   | Dados técnicos | 90 dias (sessão: 72 h, já automático) |
   | Marco Civil (art. 15) | O chat não guarda IP; validar com o jurídico |

   A exclusão hoje é manual, por pedido ou periódica, com `excluir_conversa_web.js`. A política **não declara prazo** até existir exclusão automática.

## F. Checklist de publicação coordenada

| # | Passo | Comando ou ação | Critério de OK |
|---|---|---|---|
| 1 | Estado de produção | Hosting `ef32d76618cd1902`; Rules `d892dbc6…` igual ao snapshot; `valeriaWebhookChatvolt` com a data de atualização anotada | Nada mudou desde 08/12 |
| 2 | Backup | Anotar as duas versões acima e `git tag prod-antes-valeria-web 68f68b8` | Tag criada |
| 3 | Revisão e integração | Na cópia go-live: conferir que os 3 arquivos modificados e as 3 páginas legais são idênticos aos do commit `b1f4375`/`619cb55`; descartá-los (já estão versionados); `git merge --ff-only release/valeria-web-vitre-prod`; `git push origin master` | master = topo do release = origin/master |
| 4 | Cópia limpa | `git clone --branch master https://github.com/vrmarcas/erp-vr.git ~/deploy-erp-vr` + `npm ci` em `functions` e em `functions-valeria` | `git status` vazio |
| 5 | Secret e config | Item D; depois `prod_web_config.js --project erp-vrmarcas init --apply` | Secret existe; config com `enabled:false` |
| 6 | Rules | `firebase deploy --only firestore:rules --project erp-vrmarcas` | ERP abre e as abas carregam |
| 7 | Functions `default` | `firebase deploy --only functions:default:atdAssumirAtendimento,functions:default:atdEnviarMensagemHumano,functions:default:atdResolverAtendimento,functions:default:atdDevolverParaValeria,functions:default:atdSimularMensagemCliente,functions:default:atdLimparConversaTeste --project erp-vrmarcas` | 6 atualizadas, nenhuma removida |
| 8 | Functions Web | `firebase deploy --config firebase-valeria-web-prod.json --only functions:valeria:valeriaWebChat,functions:valeria:valeriaWebCatalogSync --project erp-vrmarcas` (**nunca** `firebase-valeria.json`, que republica o ChatVolt) | O guard passa; o pós-deploy mostra `enabled=false` e **ChatVolt não republicado** |
| 9 | Hosting | `bash scripts/release_hosting.sh` | ERP com as abas e o widget em `/vitre-chat/vitre-chat.js` |
| 10 | WhatsApp, ChatVolt e Meta intactos | `node scripts/vitre_web_chat/verify_valeria_web_prod.js --project erp-vrmarcas`; `node scripts/vitre_web_chat/app_review_fingerprint.js` | 3 secrets do ChatVolt vinculados; homolog e App Review inalterados (nenhum passo toca `erp-vrmarcas-homolog`) |
| 11 | Tema (sem publicar) | Shopify → Temas → **Duplicar o tema ATUAL**; no `theme.liquid` da cópia, antes de `</body>`, colar o snippet abaixo | Prévia da cópia sem o chat (canal ainda desligado) |
| 12 | Teste controlado | `prod_web_config.js … on-supervised --apply`; na **prévia** do tema: 1 pergunta de produto, 1 "presente até R$ 200", 1 "falar com a equipe" (≈ US$ 0,01); no ERP: aba E-commerce → Assumir → responder → o visitante recebe; "Apagar esta conversa" | Tudo OK; o cliente real ainda não vê o chat (só a prévia tem o widget) |
| 13 | Publicar o tema | Shopify → **Publicar** a cópia | O chat aparece no site |
| 14 | Ativação supervisionada | Acompanhar a aba E-commerce na 1ª hora e no 1º dia; checar o custo do dia em `valeria_channel_budget` | Sem resposta indevida; custo abaixo do teto |

Snippet do tema de produção:
```html
<script src="https://erp-vrmarcas.web.app/vitre-chat/vitre-chat.js" defer
        data-api="https://us-central1-erp-vrmarcas.cloudfunctions.net/valeriaWebChat"
        data-privacy-url="https://vitredecor.com/policies/privacy-policy"></script>
```

A publicação não interfere no App Review: a revisão da Meta roda em `erp-vrmarcas-homolog`, e nenhum passo acima usa esse projeto.

## G. Rollback

**G1. Kill switch emergencial pelo celular** (segundos; independente dos outros canais; preserva tudo):
1. Abra https://console.firebase.google.com/project/erp-vrmarcas/firestore/databases/-default-/data/~2Ferp_vr~2Fvaleria_web_config
2. **Parar só as respostas automáticas (recomendado):** campo `aiEnabled` → `false`. O chat continua aberto; a equipe segue respondendo e concluindo pelo ERP; o visitante é avisado de que uma pessoa vai responder.
3. **Parar o canal inteiro:** campo `enabled` → `false`. O widget some e o visitante não recebe mais nada (nem resposta humana) — use só se o problema for o próprio chat.
- Pelo terminal: `prod_web_config.js --project erp-vrmarcas ai-off --apply` (ou `off --apply`).

Efeito:
- quem tenta enviar mensagem recebe "chat pausado" na hora;
- o widget **some** em até 5 minutos, no próximo carregamento de página;
- nenhum outro canal lê esse documento.

Para manter só o atendimento humano, sem IA, use `ai-off`. O kill switch foi validado em modo de simulação (`dry-run`); o comportamento do canal desligado está coberto pelo E2E.

**G2. Rollback completo** (só se necessário):
1. **Widget:** G1, depois Shopify → Temas → publicar de novo o tema anterior (ou remover o snippet).
2. **ERP:** Firebase Console → Hosting → histórico → **Reverter** para `ef32d76618cd1902`.
3. **Functions Web:** só depois que a aba E-commerce não tiver atendimento aberto (até lá, G1 com `aiEnabled=false` basta): `firebase functions:delete valeriaWebChat valeriaWebCatalogSync --project erp-vrmarcas`.
4. **Não reverter:** as Rules e as 5 Functions `default` (são correções de segurança e só acrescentam o canal `site`). O secret não é restaurado: em caso de vazamento, revogue e crie uma chave nova.

Nenhum passo toca o WhatsApp, o ChatVolt ou o App Review. As conversas recebidas continuam no ERP; nada é apagado.

## H. GO/NO-GO

| Etapa | Veredito |
|---|---|
| Pacote técnico | **GO**: pronto e testado |
| Publicação comercial | **GO condicionado** às 3 pendências do item B. Nenhuma depende de desenvolvimento. |

## I. O que você precisa fazer ou autorizar (lista única)

1. Criar a chave OpenAI e o secret (item D, passos 1–6) e me avisar só "secret criado".
2. Revisar os 2 pontos de privacidade (item E) e publicar a seção na Shopify, ou autorizar que eu a publique.
3. Informar o horário da equipe ou manter o modo sem horário. Confirmar quem atende o E-commerce.
4. **Autorizar a publicação**, que cobre o checklist F inteiro:
   - descartar na cópia go-live os 3 arquivos modificados e as 3 páginas legais (já versionados e idênticos);
   - merge fast-forward para o master;
   - push para o GitHub;
   - deploy de Rules, das 5 Functions `default`, das 2 Functions Web e do Hosting;
   - criar a config desligada;
   - teste controlado (≈ US$ 0,01 na chave de produção);
   - publicar a cópia do tema;
   - ativação supervisionada.

## Adendo 08/12 — revisão dos 5 commits Meta do master local

| Commit | O que é | Decisão |
|---|---|---|
| `dbd4c25` | `requireAtendimentoAuthorized` em `auth_helper.ts` (+ 2 Functions de pré-orçamento) | **Dependência indispensável:** os callables humanos do canal site (`atendimentos.ts`) a chamam. Só restringe contas com `restritoAoAtendimentoId` (conta de revisão); contas normais inalteradas (regressão ERP 7/7). As 2 Functions de pré-orçamento **não** são publicadas. |
| `94f6764` | guard e config de Hosting de homologação | Só arquivos de homolog; nenhum vai a produção (`firebase-*.json` agora ignorado pelo Hosting). |
| `2a2c489`, `218ef07`, `f60bac3` | painel Meta (Assumir/Resolver/Enviar e fotos via projeto de homolog) | **Revertidos no release** (commit "revert(painel)…"): o `index.html` de produção não contém esse código. Continuam no master local/homolog. |

## Adendo 09/12 — limpeza manual mensal (política interna de retenção)

Política interna inicial: sem contato 6 meses; com contato 12 meses; registros técnicos 90 dias; sessão 72 h (automático); obrigações legais conforme a lei.

Uma vez por mês, no terminal, na pasta do ERP:
1. `node scripts/vitre_web_chat/listar_retencao_web.js --project erp-vrmarcas` — só leitura; lista as conversas vencidas e já mostra o comando de cada uma. Conversas ligadas a orçamento ou ainda abertas aparecem como "[revisar]" e não devem ser apagadas sem decisão humana.
2. Para cada vencida: rodar o comando mostrado **sem** `--apply` (simulação), conferir, e repetir com `--apply`. O efeito é o mesmo do botão "Apagar esta conversa" (mensagens, resumo, contexto, contato, rastros e cliques).
3. Pedido de titular por e-mail: `excluir_conversa_web.js --project erp-vrmarcas --email <e-mail> [--apply]` ou `--visitante N`, no mesmo dia.

Registros técnicos de 90 dias (`valeria_web_turn_traces`, `valeria_web_events` de conversas não excluídas) e a limpeza automática não fazem parte desta rodada; até lá, a política pública não declara prazos.
