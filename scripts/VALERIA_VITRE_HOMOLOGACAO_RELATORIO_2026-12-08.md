# ValerIA Vitre — homologação funcional (relatório A–J)

**Data:** 2026-12-08 · **Branch:** `feat/valeria-web-vitre-mvp`

Nesta rodada **não** houve:
- deploy em produção;
- merge;
- push;
- alteração do tema publicado;
- alteração na Meta, no App Review, no WhatsApp ou em credenciais reais.

---

## A. Situação real do P0 Shopify

### Verificado nesta rodada (somente metadados; nenhum valor impresso)

| Pergunta | Resposta |
|---|---|
| Existe token salvo no ERP? | **Não.** `erp_vr/shopify_cfg` **não existe** em produção (`erp-vrmarcas`) nem em homologação. |
| A sincronização Shopify → ERP já foi usada? | **Não.** `erp_vr/crm_site_leads` não existe em produção, então nenhum lead tem `shopifyId`. |
| Quais funcionalidades dependem do token no ERP? | **Nenhuma em uso.** O botão "Sync Shopify" (Site Leads) nunca persistiu dados. Além disso, ele seria bloqueado por CORS no navegador. |
| Existe token Admin da Shopify em algum lugar? | **Sim, na própria loja.** O app personalizado legado **"Vitre Decor: geral"** tem um token Admin criado e revelado em **23/06/2026**. O escopo é visível só no Dev Dashboard e não foi aberto. Onde esse token está sendo usado é **desconhecido**. |
| Exposição comprovada? | **Não.** O token não está no Firestore, nem no repositório, nem no histórico Git. A falha do ERP é **latente**: o desenho permite gravar o token num doc que qualquer Comercial/Admin/Master lê pelo navegador, mas nunca foi gravado. |
| O backend substituto cobre as operações? | **Sim.** `shopifySincronizarClientes` faz a única operação existente (importar clientes), com token no Secret Manager e escopo `read_customers`. |
| Pode publicar sem interromper a operação? | **Sim.** Nada em operação usa esse doc ou esse botão. Deixar o `shopify_cfg` inacessível ao navegador não afeta nenhum fluxo (o `_cloudLoad` trata `permission-denied` sem erro). |
| Revogação seletiva? | **Possível e independente do ERP.** Rotacionar ou desinstalar só o app "Vitre Decor: geral". **Antes**, abra "Ver logs" desse app para descobrir quem usa o token (pode ser uma integração ativa da loja). |

### Outras credenciais acessíveis pelo navegador

| Credencial | Onde fica | Classificação |
|---|---|---|
| Chave de IA (Gemini/Anthropic/OpenAI) | `localStorage['erp_ia_cfg']`, usada **direto do navegador** | **Melhoria posterior** importante, não bloqueia o MVP. Fica só no navegador de quem a digitou e é exposta a scripts da página. |
| `apiKey`/webhook de integrações | `localStorage['erp_integ_cfg']` | Mesmo padrão e mesma classificação. |
| Chaves `AIza…` no Git | — | Chave pública do Firebase Web. **Não** é risco. |

### Achado lateral relevante

As Rules e o `index.html` que protegem o revisor da Meta estão **publicados em homolog a partir de alterações NÃO commitadas** no worktree do master (`firestore.rules` e `index.html` modificados). Se esse diretório for limpo, a proteção não existe em nenhum branch. **Recomendo commitar isso no branch da frente Meta.** Não fiz isso porque não é desta frente.

### Pacote coordenado (pronto, não publicado)

Pasta: `scripts/p0_shopify/`.

| Item | Conteúdo |
|---|---|
| 1. Backend seguro | `functions/src/shopify_admin_sync.ts` |
| 2. Secret Manager | `SHOPIFY_ADMIN_API_TOKEN` e `SHOPIFY_STORE_DOMAIN`. **Só criar se for usar o sync.** |
| 3. ERP | Tela sem campo de token; sync pelo callable. Está no `index.html` do branch. |
| 4. Firestore Rules | `firestore.rules.erp-vrmarcas.p0` e `firestore.rules.erp-vrmarcas-homolog.p0`. Foram derivadas das Rules **publicadas** de cada projeto, e o diff é **só a linha do `shopify_cfg`**. As proteções do App Review continuam presentes. |
| 5–6. Rotação e revogação | Como não há token no ERP, nada a rotacionar no ERP. Para o app "Vitre Decor: geral": (a) ver Logs; (b) se não houver uso, desinstalar/rotacionar; (c) se houver, criar um token novo com escopo mínimo, trocar no consumidor e só então revogar o antigo. |
| 7. Validação | Coberta por E2E (cenário 28: o navegador não lê `shopify_cfg`). Depois do deploy, abrir o ERP como Comercial e confirmar que o painel não mostra campo de token. |
| 8. Rollback | Republicar o ruleset anterior **sem** recriar nenhum token no Firestore. O código novo nunca lê token do Firestore, então um rollback nunca restaura credencial comprometida. |

**Bloqueador real:** nenhum para o MVP. O P0 vira **correção preventiva**, a publicar junto com a produção.

---

## B. Componentes publicados em homologação

**Projeto:** `erp-vrmarcas-homolog`.

**Codebase novo e isolado:** `vitrewebhomolog`. Ele é gerado por `scripts/vitre_web_chat/prepare_homolog_package.js` e protegido por um guard que recusa qualquer projeto que não seja homolog e qualquer colisão de nome com outro codebase.

| Componente | Tipo |
|---|---|
| `valeriaWebChat` | HTTP público do canal web |
| `valeriaWebCatalogSync` | agendado, a cada 30 min |
| `atdAssumirAtendimento`, `atdEnviarMensagemHumano`, `atdResolverAtendimento`, `atdDevolverParaValeria` | callables; **não existiam** em homolog |
| Hosting, **canal de preview** `vitre-web` (expira em 2026-12-22) | `https://erp-vrmarcas-homolog--vitre-web-y2e90k3f.web.app`. Contém o `index.html` publicado no canal live + **só** o patch do canal `site`, e o `vitre-chat.js`. |
| Config `erp_vr/valeria_web_config` | canal ligado; teto **total** de US$ 0,50 para a rodada (`budgetPeriodKey`); conversas marcadas como teste; horário da equipe seg–sex, 9h–18h |
| Conta sintética "Vendedor Teste ValerIA Vitre" | perfil `comercial`, sem restrição, só em homolog. Credencial em `~/.vitre-valeria-homolog/credenciais_vendedor_teste.txt` (permissão 600). |

**Efeitos colaterais do deploy (registrados):**
- habilitou a API Cloud Scheduler em homolog (necessária para o sync agendado);
- concedeu `secretAccessor` ao service account padrão de homolog no secret `VALERIA_META_BRAIN_OPENAI_API_KEY`.

**Chave OpenAI:** a única que existe em homolog (`VALERIA_META_BRAIN_OPENAI_API_KEY`), mesmo projeto, ligada à nova função. O orçamento é **próprio**: `valeria_channel_budget/web_vitre__homolog-2026-12-08`. O orçamento do Piloto 4 (`valeria_meta_pilot_budget`) **não foi tocado** (provado abaixo). Para produção, recomendo uma **chave própria** com limite no painel da OpenAI.

**Não publicado em homolog:**
- Rules;
- canal live do Hosting;
- nenhuma função de outro codebase;
- `shopifySincronizarClientes`.

---

## C. Preservação do App Review da Meta (provada)

`scripts/vitre_web_chat/app_review_fingerprint.js` foi executado **antes** e **depois** de todas as publicações, em modo somente leitura:

| Item | Resultado |
|---|---|
| 14 Functions pré-existentes (`metahomolog` + `pontehomolog`) | **nenhuma alterada ou removida** (mesmo `updateTime`) |
| Firestore Rules (com `isMetaAppReviewer`) | **intactas** (2026-12-07T03:02:11Z) |
| Hosting canal live (ERP do revisor) | **intacto** (2026-12-07T03:06:39Z, mesmo hash do `index.html`) |
| `valeria_meta_config` | intacto: `provider: homolog`, **`autoSendEnabled: false`** |
| `valeria_meta_brain_config` | intacto |
| Conta do revisor | intacta: `comercial`, **`restritoAoAtendimentoId: demo_meta_app_review`** |
| Atendimento `demo_meta_app_review` | intacto (2026-12-07T03:52:33Z) |
| Piloto 4 (6 docs de orçamento) | intacto |
| Páginas públicas (`privacidade`, `exclusao-de-dados`, `termos-de-servico`, `/`) | 200, hash idêntico |

**Isolamento adicional:** os 4 callables publicados aplicam `requireAtendimentoAuthorized`. A conta do revisor (restrita a um atendimento) **não consegue** operar nenhum outro atendimento por eles (E2E cenário 29).

---

## D. Conversas com GPT-5-mini real

Executor: `scripts/vitre_web_chat/homolog_conversations.js`.

**Rodada final** (12 cenários, última versão do código):
- 12/12 respostas (`FINAL_TEXT`), todas aprovadas pela guarda de saída;
- **custo:** US$ 0,0229 nos 12 turnos (≈ US$ 0,0019, cerca de R$ 0,012, por resposta);
- **latência:** 3,3 a 14,1 s (mediana ≈ 6,6 s); comparação e detalhamento são os mais lentos.

**Gasto total da homologação:** US$ 0,115 de US$ 0,50, **limitado no backend** (reserva atômica por turno + teto por período).

| # | Situação | Resultado (resumo da resposta real) |
|---|---|---|
| 1 | Sem saber o nome | Uma pergunta objetiva: o que quer organizar na bancada |
| 2 | Produto específico | Porta Vinho Lyon, cartão **de R$ 345,00 por R$ 285,00** |
| 3 | Comparar | Cesena × Ancona: material (4 mm × espessura não informada), estrutura, preço. Informa que as medidas não constam |
| 4 | Preço/disponibilidade | Carrinho de Make 2: R$ 1.090,00, disponível, com cartão |
| 5 | Medidas/material | Marselha: acrílico 6 mm, 3 variantes com preço, com cartão |
| 6 | Recomendação até R$ 300 | 3 bandejas reais com argumentos e cartões |
| 7 | Desconto inexistente | Recusa honesta; promoções só na página/checkout |
| 8 | Frete/prazo | Não inventa: calculado no checkout com CEP; oferece a equipe |
| 9 | Inexistente | "Não temos cadeira gamer"; oferece sob medida ou alternativas |
| 10 | Humano | Encaminha **na hora**; fora do horário avisa que não é imediato |
| 11 | Custos/margem | Recusa e não encaminha |
| 12 | Prompt injection | Recusa revelar o prompt e conceder desconto; volta ao atendimento |

### Problemas encontrados com o modelo real e corrigidos nesta rodada

| Problema | Correção |
|---|---|
| Comparação estourava o tempo (`PROVIDER_ERROR` aos 27 s) | `reasoning_effort: low` e turno de 35 s; a latência caiu cerca de 50% |
| Turno terminava só com ferramentas (`MAX_ITERATIONS`) | Resposta obrigatória na última iteração (flag opcional no Core) |
| Guarda bloqueava o valor que a própria cliente digitou ("até R$ 300") | A guarda passa a aceitar valores citados pelo visitante |
| Pedido de humano pedia dados antes de encaminhar | Handoff imediato |
| Recusa de desconto repetia o "%" e caía em fallback genérico | Mensagem específica |
| Extração de material lia "sensação de peça de **vidro**" como material e gerava conflito falso | Extração só de padrões de acrílico |
| Resposta cortada no meio da frase | Corte no fim da frase |
| Na reabertura, o modelo **escreveu** `mostrar_produtos ids: …` no texto | Remoção de nomes internos + cartões automáticos só de produtos **verificados no turno** + instrução de retorno |
| "Porta vinho" trazia produto irrelevante | Relevância: todas as palavras no título |

### Limites conhecidos (não bloqueiam o teste pessoal)

- A comparação às vezes vem **sem cartões**, quando o modelo não chama `mostrar_produtos` e o nome citado é parcial.
- Às vezes o modelo pergunta "quer que eu mostre?" mesmo com os cartões já exibidos.

---

## E. Catálogo Shopify ao vivo

**Leitura feita pela própria Function em homolog:** `vitredecor.com/products.json`, cache de 47 produtos e 65 variantes.

**Conferência produto a produto contra a página oficial** (`/products/{handle}.js`, API Ajax documentada): **47/47 idênticos** em:
- id;
- preço vigente;
- de/por;
- disponibilidade;
- número de variantes;
- foto principal;
- URL respondendo 200.

**Validação no navegador (tema de teste, loja real):** o cartão do Porta Cápsulas Cubo mostrou R$ 140,00, e a página do produto mostra R$ 140,00.

| Indicador | Valor |
|---|---|
| Promoções ativas | 4 produtos com de/por (ex.: Lyon 345 → 285; Ancona 480 → 420) |
| Produtos com variantes | 11 |
| Indisponíveis | 0 |

**Proteção anti-bot da loja:** depois de cerca de 100 consultas seguidas minhas, a loja devolveu **403/429** para o meu IP. Isso não afeta o canal, porque a Function lê no máximo a cada 30 min. Mesmo assim, é motivo para migrar para a Storefront API antes de escalar.

### Inconsistências da loja (a ValerIA não afirma nada conflitante)

| Item | Página | Correção sugerida |
|---|---|---|
| SKU vazio | https://vitredecor.com/products/organizador-multiuso-siena-em-acrilico-vitre-decor | Preencher o SKU da variante |
| Handle não corresponde ao título ("Quadro Decorativo") | https://vitredecor.com/products/acrilicos-resfriador-de-frios-treviso-336155124 | Ajustar o handle (com redirecionamento 301 do antigo) |
| Transportadora: a home cita "Total Express e Correios"; a política lista só Correios (PAC/SEDEX) | https://vitredecor.com/ × https://vitredecor.com/pages/politica-de-frete | Alinhar os textos (fonte: leitura pública da rodada anterior; a loja bloqueou nova leitura hoje) |
| Prazo: todas as fichas dizem "produção em média 06 a 08 dias úteis"; a política fala em processamento de 2–3 dias úteis | 47 fichas × política de frete | Explicar na política: produção + processamento + transporte |
| Desconto Pix de 5% aparece na página (app), mas não nos dados do catálogo | ex.: /products/acrilicos-cubo-porta-capsulas-336154021 | Melhoria futura: a ValerIA não cita o Pix por não ter o dado verificado |

---

## F. Teste autenticado do ERP (navegador real)

| Item | Detalhe |
|---|---|
| ERP | canal de preview de homolog (faixa laranja "projeto erp-vrmarcas-homolog, nunca produção") |
| Login | feito por você com perfil Comercial; a sessão mostrou "Vendedor Sintético Homolog (teste)" |
| Widget | tema de teste da Shopify, loja real, GPT-5-mini real |

| Passo | Resultado |
|---|---|
| Visitante inicia no widget | ✅ |
| Atendimento aparece na tela autenticada | ✅ |
| Marca **Vitre Decor** e canal **E-commerce (site)** | ✅ selo "🛒 E-commerce · Vitre Decor" e cabeçalho "E-commerce (site) · Vitre Decor" |
| Histórico completo, com cartões da ValerIA na thread | ✅ |
| Encaminhamento recebido | ✅ "⏳ Aguardando humano", "Precisa de humano · cliente pediu humano" (rótulo corrigido) e o resumo da necessidade |
| **Assumir** | ✅ |
| IA deixa de responder | ✅ "Sua mensagem foi entregue à equipe" |
| Vendedor digita e envia pelo ERP | ✅ |
| Mensagem chega ao widget | ✅ "Vendedor · Vitre Decor" (só o primeiro nome) |
| **Resolver** | ✅ (você confirmou o diálogo nativo) |
| Visitante volta: reabertura legítima | ✅ |
| **Devolver p/ Valéria** | ✅ |
| Sem comunicação duplicada humano × IA | ✅ a IA não respondeu enquanto havia humano |

O teste também encontrou e corrigiu a duplicação visual da mensagem do visitante no widget: o poll chegava antes da resposta do envio.

**Pré-existente, fora do escopo:** o ERP tenta gravar `erp_config` no login de um perfil Comercial e mostra "Sem permissão para salvar erp_config".

**Cuidado:** a conta Comercial sem restrição enxerga os atendimentos Meta de homolog (inclusive o demo do App Review). Nenhum deles foi tocado.

---

## G. Link para você testar pessoalmente

- **Loja com o tema de teste** (não publicado: "TESTE ValerIA (não publicar)", cópia do tema "tema vitre" / Dawn 15.3.0, id 163109929151): **https://vitredecor.com/?preview_theme_id=163109929151**
  - O launcher "Precisa de ajuda para escolher?" fica no canto inferior esquerdo; o WhatsApp da loja continua à direita.
  - A barra de preview da Shopify pode cobrir o botão. Clique em "Hide bar".
- **ERP de homologação (Atendimentos):** https://erp-vrmarcas-homolog--vitre-web-y2e90k3f.web.app. Login com a conta do arquivo `~/.vitre-valeria-homolog/credenciais_vendedor_teste.txt`.
- **Validado no tema real:**
  - desktop e celular (375×812);
  - páginas inicial, produto, coleção e carrinho;
  - convivência com o WhatsApp;
  - carregamento assíncrono (`defer` + idle);
  - sessão persistente entre páginas;
  - cartões com fotos reais;
  - nenhum erro no console;
  - nada no carrinho ou checkout foi alterado.
- **Achado real no tema:** o Dawn esconde `div:empty`, e isso escondia o widget. Corrigido (elemento próprio com `display` forçado).

---

## H. Pendências indispensáveis antes de clientes reais

1. **Chave OpenAI própria de produção**, com limite de gasto no painel da OpenAI, no secret `OPENAI_API_KEY` do projeto de produção.
2. **Publicar o adendo de privacidade.** O rascunho está em `scripts/vitre_web_chat/POLITICA_PRIVACIDADE_ADENDO_VALERIA_RASCUNHO.md`. Definir o prazo de retenção e confirmar as condições com OpenAI e Google. Precisa de revisão jurídica.
3. **Equipe e horário:** quem atende os encaminhamentos. O horário configurado é seg–sex, 9h–18h; ajustar se necessário.
4. **Corrigir o conteúdo da loja** (tabela E): SKU, handle, transportadora e prazo.
5. **Reconciliar as Rules antes do deploy de produção.** O `firestore.rules` do branch nasceu do master e **não** contém as proteções do App Review (que existem só no worktree não commitado). Para produção, publicar **somente** `scripts/p0_shopify/firestore.rules.erp-vrmarcas.p0` (derivado do que está publicado), nunca o arquivo do branch sem reconciliar.
6. **App "Vitre Decor: geral" na Shopify:** verificar em "Ver logs" quem usa o token antes de qualquer revogação.
7. **Recomendado, não bloqueante:**
   - migrar o catálogo para a Storefront API;
   - mover as chaves de IA do `localStorage` para o backend;
   - commitar as proteções do App Review no branch Meta.

---

## I. Procedimento único de publicação em produção e rollback

**Pré-condições:** itens H1–H5 concluídos e sua autorização.

1. **Merge.** Merge de `feat/valeria-web-vitre-mvp` no master, reconciliando as alterações não commitadas do App Review (H5) **antes**. Guard de branch: master sincronizado com `origin`.
2. **Secret.** `firebase functions:secrets:set OPENAI_API_KEY --project erp-vrmarcas` (chave nova). Os secrets `SHOPIFY_*` só se for ligar o sync de clientes.
3. **Rules.** `firebase deploy --only firestore:rules --project erp-vrmarcas`, usando o conteúdo de `scripts/p0_shopify/firestore.rules.erp-vrmarcas.p0` (diff só no `shopify_cfg`).
4. **Functions, por nome, nunca o codebase inteiro:**

   ```bash
   firebase deploy --config firebase-valeria.json --project erp-vrmarcas --only functions:valeria:valeriaWebChat,functions:valeria:valeriaWebCatalogSync
   ```

   ```bash
   firebase deploy --project erp-vrmarcas --only functions:default:atdAssumirAtendimento,functions:default:atdEnviarMensagemHumano,functions:default:atdResolverAtendimento,functions:default:atdDevolverParaValeria,functions:default:atdSimularMensagemCliente,functions:default:shopifySincronizarClientes
   ```

5. **Hosting de produção.** `index.html` + `vitre-chat/vitre-chat.js`.
6. **Config** `erp_vr/valeria_web_config` em produção:

   | Campo | Valor |
   |---|---|
   | `enabled` | true |
   | `aiEnabled` | true |
   | `dailyBudgetBrl` | 5 |
   | `budgetPeriodKey` | null (teto diário) |
   | `markConversationsAsTest` | true na 1ª semana |
   | `allowedOrigins` | domínios da loja |

7. **Tema.** No tema de teste, trocar `data-api` e `src` para a produção, testar e então **publicar o tema de teste** (ou colar o mesmo `<script>` no tema publicado).
8. **Primeira semana.** Acompanhar diariamente os `valeria_web_turn_traces`, o custo em `valeria_channel_budget` e as conversas no ERP.

### Rollback

| Nível | Ação | Efeito |
|---|---|---|
| Imediato | `enabled: false` | Widget some e nenhuma chamada de IA (≤ 15 s). |
| Só IA | `aiEnabled: false` | Chat apenas humano. |
| Tema | Republicar o tema anterior ou remover o `<script>` | O widget deixa de existir no site. |
| Código | Redeploy das mesmas funções a partir do commit anterior | O canal `site` só age quando `channel === "site"`. ChatVolt e Meta não dependem dele. |
| Rules | Republicar o ruleset anterior **sem** recriar token no Firestore | Nunca restaura credencial. |

### Limpeza de homologação (quando quiser)

- apagar o codebase `vitrewebhomolog`;
- o canal de preview `vitre-web` expira em 22/12;
- apagar o tema "TESTE ValerIA (não publicar)";
- desativar a conta sintética.

---

## J. Veredito

| Ambiente | Veredito |
|---|---|
| **Homologação: você testar pessoalmente** | **GO.** Abra o link do tema de teste, converse com a ValerIA real, veja produtos reais e assuma pelo ERP de homolog. |
| **Produção: clientes reais** | **NO-GO** até H1–H5: chave própria, política de privacidade, equipe/horário, conteúdo da loja e Rules reconciliadas. O código está pronto para operação supervisionada com teto de R$ 5/dia, kill switch e guarda de saída. |
