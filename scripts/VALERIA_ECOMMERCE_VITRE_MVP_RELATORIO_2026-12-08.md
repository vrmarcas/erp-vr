# ValerIA no e-commerce Vitre Decor — relatório de implementação do MVP

**Data:** 2026-12-08.

**Onde está o trabalho:** branch `feat/valeria-web-vitre-mvp`, no worktree `~/.claude-safe-worktrees/valeria-web-vitre`, com 6 commits sobre o `master` @ `dbd4c25`.

**O que não foi feito:**
- nenhum deploy (nem em produção, nem em homologação);
- o tema Shopify não foi alterado;
- a Meta, o App Review, a conta de revisão e o WhatsApp não foram tocados;
- nenhuma chamada paga;
- nenhuma credencial real foi lida ou alterada.

---

## A. O que foi efetivamente implementado

| # | Entrega | Onde |
|---|---|---|
| 1 | **ValerIA Core**: núcleo conversacional extraído do branch Meta, sem transporte | `functions-valeria/src/valeria_core/` |
| 2 | **Canal web Vitre**: Function `valeriaWebChat` (7 rotas) e sync agendado do catálogo | `functions-valeria/src/web_channel/` |
| 3 | **Perfil de marca Vitre**: consultora de compras, separado do prompt da VR | `web_channel/vitre_brand_profile.ts` |
| 4 | **6 ferramentas** sobre o catálogo real da Shopify: buscar, detalhar, comparar, complementares, mostrar cartões e handoff | `web_channel/vitre_web_tools.ts` |
| 5 | **Widget** próprio, premium, responsivo, em Shadow DOM | `vitre-chat/vitre-chat.js` |
| 6 | **ERP**: canal `site` em Atendimentos (Assumir/Enviar/Resolver/Devolver sem ChatVolt), filtros de canal e marca, cartões na thread | `functions/src/atendimentos.ts`, `index.html` |
| 7 | **P0 Shopify**: sync de clientes no servidor, token em Secret Manager, Rules fechadas | `functions/src/shopify_admin_sync.ts`, `firestore.rules`, `index.html` |
| 8 | Testes: 36 unitários, 28 cenários E2E no Emulator e regressão do ERP | `__tests__/web_vitre_core.test.ts`, `scripts/vitre_web_chat/` |
| 9 | Instalação no tema, procedimento P0 e README do Core | `scripts/vitre_web_chat/INSTALACAO_SHOPIFY.md`, `scripts/SHOPIFY_TOKEN_P0_ROTACAO_2026-12-08.md`, `valeria_core/README.md` |

## B. Módulos da ValerIA reaproveitados

**Reaproveitados do branch Meta** (`c7d39a2`), por extração seletiva, sem merge:

| Módulo de origem | Situação |
|---|---|
| `llm_tool_calling_client.ts` | idêntico |
| `llm_provider_openai.ts` | idêntico + `apiBase` opcional, usado só no Emulator |
| `meta_brain_cost_guard.ts` | idêntico |
| Laço de `ValeriaLlmBrain.runTurn` | virou `runConversationTurn`, com as mesmas garantias de parada, de efeito e de gate humano |
| Lock com fencing | de `meta_idempotency.ts` |
| Reserva atômica de orçamento | de `meta_pilot_budget_guard.ts`, generalizada para teto diário por canal |
| Regras de conduta | seções "Tom" e "Nunca" do prompt v1.10.0 |

**Reaproveitados do `master`:**
- a caixa `atendimentos` + `/mensagens` (mesmo schema e mesma tela);
- os callables do ERP;
- a regra de reabertura `decidirReaberturaAtendimento` (cópia gêmea, no mesmo padrão já usado entre codebases);
- a whitelist "nunca custo/margem" de `valeria_vitre.ts`, como princípio;
- as Rules (`atendimentos` com `write: if false` e deny padrão).

**Não reaproveitado nesta rodada, de propósito:**
- o transporte Meta (webhook, Graph, janela de 24 h);
- as ferramentas de personalizado da VR;
- a visão de imagem do visitante, que ficou fora do MVP.

**Um só cérebro:** o branch Meta passa a consumir o mesmo Core depois do App Review. O roteiro está em `valeria_core/README.md` e não foi executado.

## C. Situação do token Shopify (P0)

**Confirmado:** o token Admin fica em `erp_vr/shopify_cfg`. Qualquer conta **Comercial, Admin ou Master** consegue ler e gravar esse doc pelo navegador (`firestore.rules:215–221`). O ERP carrega o token para a memória no login e chamava a Admin API direto do navegador.

**Escopo do token:** provavelmente `read_customers` e `read_orders`, pelas instruções da tela. Não foi confirmado, porque isso exigiria usar o token.

**Exposição pública: não comprovada.**
- O repositório e todo o histórico Git estão limpos de `shpat_`, `sk-` e `EAA`.
- O Firestore de produção não foi lido, por falta de credencial. Não sei se o token chegou a ser salvo lá.

**Outros segredos no mesmo padrão:** a chave de IA em `localStorage['erp_ia_cfg']`, usada direto do navegador, e a `apiKey` de integrações em `localStorage['erp_integ_cfg']`. Ficam só no navegador de quem as digitou, mas estão expostas a qualquer script da página. São a próxima correção recomendada.

**Correção pronta no branch:**
- callable `shopifySincronizarClientes`, com o token em Secret Manager, escopo `read_customers` e fail-closed;
- a tela não pede nem guarda mais o token;
- as Rules negam o doc a qualquer perfil pelo navegador.

**Bloqueador de segurança até a contenção.** O menor passo possível é publicar **só** o `firestore.rules` deste branch e depois revogar o token antigo. O procedimento completo (passos A–G) está em `scripts/SHOPIFY_TOKEN_P0_ROTACAO_2026-12-08.md`. A importação por CSV continua funcionando, então nada para.

## D. Arquitetura final do MVP

```
vitredecor.com (tema) ── <script defer> vitre-chat.js (Hosting)
        │ fetch HTTPS · token de sessão no header · sem SDK Firebase · sem credencial
        ▼
valeriaWebChat (functions-valeria, codebase "valeria")
  /status /session /message /poll /handoff /event /forget
  kill switch · CORS restrito · rate limit sessão/IP/global · teto diário (reserva atômica)
        │
        ├─ web_turn (adaptador web) ──► ValerIA Core: runConversationTurn
        │                                 ├ OpenAI gpt-5-mini (cost guard por turno)
        │                                 ├ perfil Vitre + 6 ferramentas (catálogo Shopify)
        │                                 └ guarda de saída (preço/desconto/link verificados)
        ├─ catálogo: /products.json público → cache Firestore (30 min, último snapshot bom)
        └─ atendimentos/{web_vitre_…} {channel:"site", marca:"vitre"} + /mensagens
                 ▲
ERP Atendimentos (mesma tela) — Assumir / Enviar / Resolver / Devolver (adaptador "site", sem ChatVolt)
```

### Fontes de verdade

| Dado | Fonte |
|---|---|
| Preço, de/por, disponibilidade, fotos, variantes, URL | Shopify |
| Custo, margem, fornecedor | ERP (nunca lidos pelo canal web) |
| Frete e prazo | checkout e políticas da loja (a ValerIA não informa números) |
| SKU vazio | o produto é identificado pelo `productId`/`variantId` da Shopify, sem casamento inventado com o ERP |

## E. Evidências dos testes

| Bateria | Resultado |
|---|---|
| Unitários novos (`web_vitre_core.test.ts`) | **36/36** |
| Suíte Jest `functions-valeria` completa | **967/968** |
| Suíte Jest `functions` | 9/9 (7 skipped, sem relação com esta mudança) |
| **E2E no Emulator** (`run_e2e.js`) | **28/28** |
| Regressão ERP no Emulator: `test_atendimentos_server`, `test_atendimentos_rules`, `estoque_rules`, `financeiro_novas_colecoes_rules`, `fin_cr_seguranca_por_role`, `kb_os_fin_rules`, `hist_financeiro_rules` | **7/7 arquivos** |
| Testes estáticos do ERP que tocam Atendimentos e o carregamento de config | 8/8 arquivos |
| Navegador (demo local + Emulator), desktop 800×600 e mobile 375×812 | OK, sem erro no console |

A única falha da suíte `functions-valeria` é `vitre_draft_writer_parity`. Ela **falha igual no `master` sem as minhas mudanças**, então é anterior a esta rodada.

Os 2 testes de escopo do ERP falharam só enquanto o diff estava sem commit. Depois do commit, passaram (63/63 e 23/23).

**Cenários E2E** (o resultado fica salvo em `scripts/vitre_web_chat/e2e_last_result.json`):

| Requisito | Cenários |
|---|---|
| Consulta e recomendação | produtos reais: cartões com preço = `variant.price` da loja, URL canônica `vitredecor.com/products/{handle}` e imagem da CDN |
| Nada de dado interno | custo, margem, fornecedor, meta e ids não aparecem no JSON público (um `vitre_produtos` com custo foi semeado de propósito) |
| Preço, link ou desconto inventado | bloqueado |
| Isolamento entre 2 visitantes | inclusive passando o `atendimentoId` do outro |
| Sessão alheia, forjada ou ausente | 401 |
| Abuso | mensagem longa (413), rajada (429), teto diário da sessão, teto de sessões por IP, origem não permitida (403), retry idempotente |
| Kill switch do canal e da IA | zero chamadas de IA nos dois casos |
| Custo | teto diário esgotado ⇒ zero IA e oferta humana. 20 reservas concorrentes ⇒ exatamente 5 aceitas, sem estourar o teto. Custo real reconciliado. |
| Handoff | pedido ao modelo e pelo botão (com consentimento obrigatório) |
| ERP | o vendedor assume, responde e a resposta **chega ao widget**, com **0 chamadas a ChatVolt/WhatsApp** (axios interceptado) |
| IA durante atendimento humano | bloqueada. O vendedor assumindo **no meio** de um turno descarta a resposta da IA. |
| Resolver e reabrir | resolvido ⇒ nova mensagem reabre e devolve à ValerIA. Devolver reabre. |
| LGPD | exclusão pelo visitante: mensagens apagadas, contato anonimizado, sessão revogada |
| Rules | o navegador não lê sessões, config, cache, atendimentos nem `shopify_cfg` |

**O que os testes NÃO provam:**
- **Modelo real.** O LLM foi um servidor local roteirizado que fala o protocolo da OpenAI, porque chamadas pagas não estavam autorizadas. Qualidade de linguagem, aderência ao prompt e resistência do **modelo** a prompt injection ainda precisam de validação com gpt-5-mini real. As defesas do backend (guarda de saída, ferramentas só de leitura, validação de argumentos) foram provadas.
- **Loja ao vivo.** O catálogo foi o snapshot público real da loja (47 produtos, 65 variantes), servido localmente. A leitura ao vivo a partir do Google Cloud não foi testada. A loja já devolveu HTTP 429 em leituras seguidas; o cache de 30 min mitiga isso.
- **Tela Atendimentos com login.** A tela foi validada por testes estáticos e pelos callables, mas não foi aberta visualmente com login no ERP.

## F. Como visualizar e testar o widget (local, sem custo)

```bash
cd ~/.claude-safe-worktrees/valeria-web-vitre
npm --prefix functions-valeria run build && npm --prefix functions run build
node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/dev_stack.js"
```

1. Abra `http://localhost:5055/demo.html`. É uma loja simulada com o botão de WhatsApp. O ambiente se encerra sozinho em 25 min.
2. Para rodar a bateria completa: `node scripts/vitre_web_chat/run_e2e.js`.

Os secrets do Emulator são **falsos** e apagados ao sair.

## G. Como funciona a integração com o ERP

**Na lista de Atendimentos:**
- cada conversa do site aparece com o selo **"🛒 E-commerce · Vitre Decor"** e o cabeçalho "E-commerce (site) · Vitre Decor";
- há filtros novos de **canal** e **marca**;
- enquanto `markConversationsAsTest=true`, as conversas vêm marcadas "🧪 teste" (operação supervisionada).

**Na thread:** aparecem as mensagens do visitante, as da ValerIA (com os cartões que ela mostrou, com link e preço) e as do sistema.

**Fluxo de atendimento:**
- Quando a ValerIA encaminha, ou o visitante pede uma pessoa, o atendimento vai para **⏳ Aguardando humano**, com prioridade alta.
- **Assumir:** a IA silencia na hora, inclusive se estiver no meio de um turno. O visitante vê "Uma pessoa da equipe entrou na conversa".
- **Enviar:** a mensagem chega ao widget em 3–5 s, pelo poll. O visitante vê só o **primeiro nome** do vendedor.
- **Resolver:** encerra. Se o visitante voltar a escrever, o atendimento reabre com a ValerIA.
- **Devolver para a Valéria:** reabre para a IA na hora.
- **Restrições do canal site:** anexo e "simular cliente" ficam bloqueados.

**CRM e pré-orçamento:** os mesmos botões de sempre. O nome e o e-mail ou WhatsApp coletados no handoff (com consentimento registrado) ficam no atendimento.

O vínculo de cliente no CRM **ainda exige telefone** (comportamento existente). Isso funciona quando o visitante deixa o WhatsApp; com só e-mail, o vendedor cadastra manualmente. Isso é uma melhoria pós-MVP.

**O que o canal nunca faz:** orçamento definitivo, OS, lançamento financeiro ou escrita no CRM automáticos.

## H. O que falta para clientes reais

1. **P0:** publicar o `firestore.rules` (contenção) e executar a rotação (passos A–G).
2. **Secret** `OPENAI_API_KEY` no projeto de destino.
3. **Validação com modelo real** em homologação: cerca de 30–50 mensagens roteirizadas, por volta de US$ 0,10–0,30, **com sua autorização**. Inclui tentativas de prompt injection e pedidos de desconto.
4. **Conteúdo da loja**:
   - completar o SKU que falta;
   - alinhar a transportadora (a home diz "Total Express", a política lista só Correios);
   - alinhar prazos (produção de 6–8 dias × processamento de 2–3 dias);
   - opcional: `product_type` e tags.

   A ValerIA só repete o que está publicado.
5. **Política de privacidade** da loja: incluir o assistente virtual (dados da conversa, finalidade, retenção, exclusão pelo próprio chat).
6. **Equipe e horário** para assumir os handoffs, mais um aviso de fora do horário.
7. **Teste visual** no tema duplicado (preview) e da tela Atendimentos com login real.
8. **Recomendado antes de escalar o tráfego:** trocar `/products.json` pela Storefront API oficial (token público de Storefront). A troca é uma implementação da interface `CatalogSource`.

## I. Plano único de publicação e rollback

### Publicação (cada passo depende da sua autorização)

**1. Contenção P0 (produção):** publicar só as Rules, com o guard de branch:

```bash
firebase deploy --only firestore:rules --project erp-vrmarcas
```

O `master` local tem alterações não commitadas em `firestore.rules`, feitas por outra pessoa ou sessão. **Publique a partir deste branch**, não do `master` sujo.

**2. Homologação isolada:** projeto `erp-vrmarcas-homolog`.

> ⚠️ Nesse projeto, as Functions da Meta/App Review estão no **mesmo codebase `valeria`**. Um deploy completo desse codebase **apagaria** essas funções. Publique **só** as duas funções novas:

```bash
firebase deploy --config firebase-valeria.json --project erp-vrmarcas-homolog --only functions:valeria:valeriaWebChat,functions:valeria:valeriaWebCatalogSync
```

Antes desse deploy:
- crie o secret `OPENAI_API_KEY` no projeto;
- crie o doc `erp_vr/valeria_web_config` com `enabled:true`, `aiEnabled:true`, `dailyBudgetBrl:5` e `allowedOrigins` (domínio da loja + preview).

Depois: hosting do widget, tema duplicado na Shopify, e validação com modelo real (H.3).

**3. Produção:**
- merge do branch no `master`;
- secrets: `OPENAI_API_KEY`, e `SHOPIFY_*` se for ligar o sync de clientes;
- deploy das funções `valeriaWebChat`, `valeriaWebCatalogSync` (valeria) e `shopifySincronizarClientes`, `atd*` (default);
- deploy do hosting (ERP + `vitre-chat.js`);
- config com `markConversationsAsTest:true` e teto de R$ 5/dia;
- snippet no tema publicado.

**4. Primeira semana:** operação supervisionada. Revisar diariamente os `valeria_web_turn_traces`, o custo em `valeria_channel_budget` e as conversas na Central de Inteligência.

### Rollback

| Nível | Ação | Efeito |
|---|---|---|
| Imediato | `valeria_web_config.enabled=false` | O widget some e não há nenhuma chamada de IA (≤ 15 s no servidor). |
| Parcial | `aiEnabled=false` | O chat fica só para contato humano. |
| Total | Remover o `<script>` do tema e redeployar o `master` anterior | ChatVolt e Meta não dependem de nada deste canal: o adaptador `site` só age quando `channel==="site"`. |

## J. Veredito GO / NO-GO

| Ambiente | Veredito | Condição |
|---|---|---|
| **Homologação isolada** | **GO** | Com deploy **somente** das 2 funções novas (aviso do item I.2), secret OpenAI de homolog e tema **duplicado**. |
| **Produção, clientes reais** | **NO-GO por enquanto** | Faltam: P0 contido (Rules publicadas e token antigo revogado), validação com o modelo real (H.3), correção do conteúdo da loja (H.4), política de privacidade (H.5) e equipe para handoff (H.6). Com esses itens fechados, o código deste branch está pronto para operação supervisionada, com teto de R$ 5/dia e kill switch. |
