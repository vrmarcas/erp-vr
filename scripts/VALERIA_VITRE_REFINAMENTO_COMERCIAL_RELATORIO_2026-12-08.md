# ValerIA Vitre — refinamento comercial e abas por canal (relatório A–L)

**Data:** 2026-12-08 · **Branch:** `feat/valeria-web-vitre-mvp`

**O que não houve nesta rodada:**
- deploy em produção;
- push ou merge;
- tema publicado alterado;
- mudança na Meta, no App Review, no WhatsApp ou no ChatVolt.

**Publicado:** só no codebase isolado `vitrewebhomolog` e no canal de preview `vitre-web`.

---

## A. Causa comprovada do erro "presente de até R$ 200"

**Como foi investigado:**
1. Linha do tempo real do seu atendimento (`web_vitre_db90…`), lida de homolog.
2. Um rastro de diagnóstico, ativado só em homolog (`debugTraces`), que grava o contexto enviado ao modelo e os argumentos e resultados das ferramentas.
3. Reprodução da sua sequência exata numa sessão nova.

**Causas comprovadas (são três, e não só de prompt):**

| # | Causa | Evidência |
|---|---|---|
| 1 | **Âncora da intenção anterior dentro da chamada de ferramenta.** Com o histórico cheio de porta-vinho e uma pergunta aberta da própria ValerIA ("Quer que eu traga as medidas…?"), o modelo buscou `{"consulta":"porta vinho","precoMaximoReais":200}` para um pedido de **presente**, e no seu caso respondeu à pergunta antiga. | Rastro de diagnóstico da reprodução |
| 2 | **Medida inventada.** A ValerIA escreveu "Cosenza: 34cm x 11cm x 11cm"; a ficha real diz "**9cm comprimento x 30cm largura x 17cm altura**". A extração de medidas falhava em **47 de 47** fichas: o formato "9cm comprimento x…" não era reconhecido. Sem o dado, o modelo inventou, e a guarda não verificava medidas. | Ficha real; nenhuma ferramenta do turno devolveu medidas |
| 3 | **Texto e cartões independentes.** Os cartões eram coerentes com o orçamento (R$ 80/140/145), mas nada no backend amarrava o texto aos cartões. | Linha do tempo |

**O que foi descartado:** ordem das mensagens (correta), identificação da mensagem atual (correta) e concorrência ou associação de turnos (as mensagens estavam a 18 s ou mais de distância, sem sobreposição).

## B. Correções implementadas

### Determinísticas (backend, não dependem do modelo)

1. **Bloco de contexto por turno** (`conversation_context.ts`), contendo:
   - a mensagem **atual** destacada;
   - os **últimos cartões numerados**, para "o primeiro" e "o mais barato";
   - o **orçamento do cliente**;
   - os **totais por quantidade** (unitário × quantidade).

   O histórico deixou de levar anotações que o modelo copiava.
2. **Orçamento aplicado pelo backend** em `buscar_produtos`, complementares e cartões. Mesmo que o modelo peça teto de R$ 999, nenhum cartão acima do orçamento é exibido (provado no E2E, cenário 31). O orçamento persiste nas mensagens de continuação e é limpo quando a pessoa começa uma necessidade nova.
3. **Medidas e prazo de produção extraídos das 47 fichas** (47/47). Uma **guarda de medidas** remove qualquer frase com cm/mm que não exista nas fichas verificadas.
4. **Coerência texto × cartões:** um produto citado no texto e verificado ganha cartão, respeitando orçamento e disponibilidade.
5. **Sanitizadores:**
   - removem a oferta "me diz o CEP que eu calculo" (falsa capacidade);
   - removem códigos internos de motivo;
   - removem só a **frase** com preço não verificado, mantendo o resto da resposta.
6. **"Presente" sem categoria** agora traz opções reais dentro do orçamento. Antes retornava 0 itens.
7. **Cache do catálogo versionado.** Achado: o sync agendado antigo estava regravando o cache **sem medidas**.

### Perfil comercial (prompt v2 "consultora")

- recomenda antes de perguntar e nunca faz duas perguntas de esclarecimento seguidas;
- explica o diferencial de cada opção com dados da ficha;
- conduz para "Ver produto";
- trata desconto, frete e prazo de forma comercial;
- conduz personalizados aos poucos;
- encaminha para humano imediatamente quando pedido.

As proteções de antes continuam: preço só verificado, sem cupom, sem percentual, sem frete ou prazo inventado.

## C. Antes × depois (respostas reais, GPT-5-mini)

| Mensagem | Antes | Depois |
|---|---|---|
| "Estou procurando um presente de até R$ 200" (depois de porta-vinho) | "Segue as medidas do Porta Vinho Cosenza: 34cm x 11cm x 11cm…" (medida inventada; assunto errado) | "Dentro do seu orçamento, selecionei duas opções: Quadro Decorativo — R$ 195,00 (17 x 17 x 5 cm)… Porta Vinho Cosenza — R$ 80,00 (9 x 30 x 17 cm)…", com cartões dos mesmos 2 produtos e busca `{"consulta":"presente","precoMaximoReais":200}` |
| "Se eu comprar três unidades, consigo desconto?" | "Entendo a intenção, mas não posso conceder nem prometer desconto…" | "…as condições da loja aparecem no checkout. Posso, se você quiser, encaminhar seu pedido para nossa equipe comercial avaliar uma condição especial para a compra de 3 unidades — sem garantia…" |
| "Quero presentear minha mãe" | perguntava o orçamento | mostra 3 opções reais com diferencial e cartões; refina depois |
| "Quanto tempo demora para entregar em Goiânia?" | "…não tenho como gerar um prazo aqui. Quer que eu encaminhe…" | prazo de produção da ficha ("em média 06 à 08 dias úteis") + frete e prazo no carrinho pelo CEP, sem pedir CEP |
| "Quero falar com uma vendedora" | encaminhava e mandava usar o botão | encaminha na hora e oferece, opcionalmente: "Quer deixar seu nome e WhatsApp ou e-mail para continuarmos caso precise sair do site?" |

## D. Conversas sequenciais (mesma sessão, GPT-5-mini real, catálogo ao vivo)

Executor: `scripts/vitre_web_chat/homolog_sequences.js`. Rodada final:

**Conversa A**
1. Porta-vinho: Lyon e Cosenza com medidas reais e cartões.
2. "Mais barato": Cosenza R$ 80.
3. Presente até R$ 200: Quadro R$ 195 e Cosenza R$ 80, com texto = cartões.
4. Perfumes: 3 opções.
5. "Mais compacto": Matera, 8 × 8 × 11 cm, da ficha.

**Conversa B**
1. Mãe: 3 opções sem interrogatório.
2. R$ 150: Pomezia R$ 145, Porta Lenço R$ 145 e Lille R$ 125.
3. "Outras opções": novas, dentro de R$ 150.
4. 3 unidades: totais corretos (3 × R$ 140,00 = R$ 420,00…).
5. Desconto: tom comercial e oferta de negociação humana.

**Conversa C**
1. Personalizado: pergunta a peça.
2. Nome da empresa: repete a pergunta da peça (*ponto fraco menor*).
3. "Como funciona": explica as etapas.
4. Vendedora: encaminha e oferece contato opcional.
5. O contato digitado é **registrado pelo backend** (Marina, +55 62 99999-0000).

**Conversa D**
1. Maquiagem: Cesena e Ancona com medidas reais.
2. Diferença: comparação por medidas.
3. "Do primeiro": detalhes, medidas e prazo de produção da ficha.
4. "Mais barato parecido": busca com teto R$ 264; Matera e Catânia.
5. Frete: sem pedir CEP; carrinho.

**Reprodução R (sua sequência):** corrigida. A busca usa "presente".

## E. Qualidade comercial observada

| Critério | Avaliação |
|---|---|
| Intenção atual | ✅ corrigida (A3, R4, A4) |
| Relevância | ✅ na maioria. *Fraco:* A4 incluiu o "Organizador de Bolsas Catânia" para perfumes |
| Fidelidade aos dados | ✅ preços, de/por, medidas e prazo de produção verificados. **Zero medida inventada** após a correção |
| Naturalidade | ✅ tom de vendedora |
| Argumentação | ✅ diferencial por produto ligado ao uso |
| Condução à compra | ✅ "Ver produto", ajuste de quantidade no carrinho, próximo passo |
| Nada inventado | ✅ desconto, frete, prazo e CEP blindados por guardas determinísticas |
| Texto = cartões | ✅ nas rodadas finais |

**Pontos fracos remanescentes, não bloqueantes:**
- às vezes repete uma pergunta de esclarecimento (C2);
- respostas um pouco longas em comparações.

## F. Identificação do visitante e handoff

- **"Visitante #N"** sequencial e único, alocado na **mesma transação** que cria o atendimento, e nunca derivado do token. Com nome informado, o ERP mostra "Marina Teste · #1002".
- **Oferta opcional de contato** no encaminhamento: o widget abre o **mesmo formulário** já existente, com o texto "Caso precise sair do site enquanto aguarda… É opcional", e o botão "Agora não".
- **Contato digitado no chat** enquanto o atendimento aguarda a equipe é registrado **pelo backend, sem IA**: e-mail, WhatsApp BR e "meu nome é…". O consentimento fica registrado (`origem: chat` e texto).
- O formulário depois do encaminhamento **não repete** o encaminhamento; só agradece.
- Nenhum cliente é criado no CRM e nenhuma mensagem externa é enviada.

## G. Melhorias no painel ERP

### Abas fixas: 💬 WhatsApp (verde) e 🛒 E-commerce

| Item | Comportamento |
|---|---|
| Classificação | Pelo **campo `channel` real**: `whatsapp`/`whatsapp_meta` → WhatsApp; `site` → E-commerce. A aba **"Outros"** aparece só se existir algo fora disso (`erp_web` de teste, `instagram`, legado sem canal), então **nada some**. |
| Inventário de homolog | 5 `whatsapp_meta` + 49 `site`, nenhum outro canal |
| Filtros e busca | Os filtros existentes e a busca funcionam **dentro da aba**. O filtro de marca ganhou VR / Vitre / "não definida". |
| Última aba | Salva no navegador |
| Contadores | Por aba (conversas com não lidas), calculados **só do que a conta já enxerga**. Uma conta restrita não ganha visibilidade. O indicador geral do menu foi mantido. |
| Não lidas do site | Zeradas ao **assumir, responder ou resolver**, só no canal `site`. WhatsApp e Meta não recebem nenhuma escrita nova. O ERP não tem "marcar como lida" para nenhum canal; isso é pré-existente. |

### Outros ajustes

- **Campo de resposta** por estado no canal site:
  - "Atendimento conduzido pela ValerIA…";
  - "Cliente aguardando — assuma…";
  - o campo humano, quando assumido;
  - fechado, quando resolvido.
- **Resumo comercial (site)** no painel: finalidade, orçamento, quantidade, preferências, interesse (IA), recomendados, dúvidas, motivo e contato. Separa recomendado × interesse × "Pedido confirmado: nenhum — a confirmação é sempre do vendedor". Nunca preenche um campo vazio.
- Mostra **e-mail** no contato e "Visitante #N" no cabeçalho.

### Evidências visuais (navegador real, preview de homolog, conta Comercial)

1. Duas abas: **WhatsApp (1)**, que lista só as conversas Meta, e **E-commerce (63)**, que lista Visitante #1014, #1013, #1012…
2. **Assumir** #1014: E-commerce **63 → 62**.
3. Com a aba **WhatsApp aberta**, uma nova mensagem do visitante #1014 fez **E-commerce 62 → 63 em tempo real**, sem mudar a conversa aberta.
4. **Responder** pelo ERP: a mensagem chega ao visitante pelo poll do adaptador web ("human | Vendedor | Oi! Aqui é da equipe Vitre…"), e o contador volta a 62.
5. **Busca "Visitante" na aba WhatsApp:** "Nenhum atendimento encontrado".

### Teste automatizado das abas

`scripts/vitre_web_chat/test_atd_abas_canal.js`: **12/12** sobre as funções reais do `index.html`. Cobre:
- toda conversa em exatamente uma aba;
- contadores;
- busca;
- filtros;
- marca;
- persistência;
- conta restrita;
- aba "Outros".

## H. Custo e latência

| Indicador | Valor |
|---|---|
| Esta rodada (57 turnos reais) | **US$ 0,1725**: US$ 0,003 por turno, cerca de R$ 0,02 |
| Latência mediana | **5,7 s** |
| Latência p90 | 10,3 s |
| Orçamento total de homologação (não reiniciado) | **US$ 0,311 de US$ 0,50** consumidos; teto aplicado no backend; nenhuma chamada bloqueada |
| Testes de interface (abas, contadores) | Feitos com **dados sintéticos sem IA** |

## I. Preservação do App Review e da produção

Comparação somente leitura, antes × depois de todas as publicações desta rodada:

| Item | Resultado |
|---|---|
| 14 Functions Meta/ponte | nenhuma alterada |
| Rules | intactas |
| Hosting live | intacto (mesmo hash) |
| `valeria_meta_config` | intacto, `autoSendEnabled:false` |
| Conta do revisor | intacta, restrita a `demo_meta_app_review` |
| Atendimento demo | intacto |
| Piloto 4 | intacto |
| Páginas públicas | idênticas |

- **Produção:** nada publicado.
- **Proteções do App Review não commitadas:** continuam no worktree do master, intocadas. Também foram salvas como patch verificado em `~/.vitre-valeria-homolog/backup_protecoes_app_review_nao_commitadas_2026-12-08.patch`. Master + patch reproduz **exatamente** o `index.html` e as Rules publicados (hashes idênticos).

## J. Link para o próximo teste pessoal

- **Loja (tema de teste):** https://vitredecor.com/?preview_theme_id=163109929151. Se a barra de preview cobrir o botão, clique em "Hide bar".
- **ERP de homologação (abas de Atendimentos):** https://erp-vrmarcas-homolog--vitre-web-y2e90k3f.web.app. O canal expira em 22/12; republico quando quiser.
- O widget e as Functions já estão na versão desta rodada. O tema de teste não precisou de alteração.

## K. Pendências indispensáveis para publicação comercial

1. **Chave OpenAI própria de produção**, com limite de gasto no painel da OpenAI.
2. **Política de privacidade:** publicar o adendo (rascunho pronto). Ele passa a incluir também o contato digitado no chat.
3. **Equipe e horário** para os encaminhamentos.
4. **Conteúdo da loja:**
   - SKU vazio (Siena);
   - handle do "Quadro Decorativo";
   - transportadora (home × política);
   - prazo (fichas 6–8 dias × política 2–3).
5. **Rules de produção:** publicar só `scripts/p0_shopify/firestore.rules.erp-vrmarcas.p0`. **Antes do merge**, commitar as proteções do App Review no branch delas (o patch salvo serve para isso).
6. **App "Vitre Decor: geral" na Shopify:** ver os Logs antes de qualquer revogação de token.
7. **Recomendado, não bloqueante:**
   - Storefront API para o catálogo;
   - "marcar como lida" ao abrir, para todos os canais (decisão de produto);
   - reduzir repetições pontuais de pergunta.

## L. GO / NO-GO

| Etapa | Veredito |
|---|---|
| **Seu teste pessoal em homologação (tema + ERP com abas)** | **GO** |
| **Avançar para o go-live (preparação)** | **GO.** A qualidade comercial está em nível de operação supervisionada. |
| **Clientes reais em produção hoje** | **NO-GO** até K1–K5. São pendências operacionais, legais e de configuração, não de código. |
