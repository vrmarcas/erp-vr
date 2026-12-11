# ValerIA — Publicação da Etapa 3 + Etapa 4 em homologação (2026-12-10/11)

## 1. Etapa 3 — publicada e validada em produção
- **Ambiente recriado:** a pasta temporária foi limpa entre sessões, levando o clone de release e o arquivo da credencial de
  teste. Recriei um clone limpo a partir do GitHub e conferi que os arquivos locais da Etapa 3 eram idênticos ao commit
  `0b6b216`, sem nenhuma alteração não versionada.
- **Publicação:**
  - `master` avançado direto (fast-forward) de `ee478cd` para `0b6b216`;
  - deploy **só** de `valeriaWebChat`;
  - verificação pós-deploy OK: segredos, `/status` 200, webhook do WhatsApp não republicado.
- **Rollback:** redeploy de `ee478cd`.
- **Credencial de teste:**
  - nova, porque o arquivo anterior foi perdido com a limpeza da pasta temporária;
  - só o hash está na configuração;
  - o valor fica em `~/.valeria/prod_test_key.txt` (permissão 600, fora do projeto e da pasta temporária), para não se perder
    de novo.

**Validação em produção** (7 conversas, 9 respostas, todas marcadas como teste; **0 frases de pressão**):

| Critério | Resultado |
|---|---|
| Complementar | "O que combina com o Cesena?" → Potes Matera, com cartão marcado como sugestão |
| Combinação | Cantinho do café → três porta-cápsulas como **alternativas**, "não um conjunto" |
| Orçamento total | Penteadeira até R$ 500 → Cesena ou Ancona, "opções, não um conjunto" |
| Opção superior | Monza → Monza Duplo: "16 × 8,5 × 37 cm, contra 10 × 10 × 32 cm … diferença de R$ 90" |
| Teto | "Limite de R$ 200, tem um maior?" → nenhuma opção acima do limite, sem cartão |
| "Vou pensar" | Resumo do Lyon: preço, preço "de", Pix, 4x sem juros, medida |
| Carrinho/checkout | "Pronto, adicionei. E agora?" → só "Finalizar minha compra" |

## 2. Etapa 4 — investigação dos gargalos (antes de otimizar)

**Latência, nos dados de produção e de 620 turnos com IA das avaliações:**
- **Onde está o tempo:** o tempo do turno depende do **número de chamadas ao modelo**.
  - 1 chamada: cerca de 3,2 s;
  - 2 chamadas: cerca de 4,7 s;
  - 4 chamadas: cerca de 9,5 s.
- **Onde não está:** contexto, guardas e gravação somam menos de 1 s.
- **Causa principal:** `detalhar_produto`, chamado em **1/3 dos turnos**, muitas vezes de 3 a 4 vezes seguidas, com p90 de
  7,3 a 8,9 s.
  - **Por quê:** a lista da busca antecipada trazia preço e medida, mas não o diferencial da ficha que o prompt pede.
- **Buscas repetidas:** raras (10 de 620). Não eram o problema.

**Cartões:**
- **Casamento por palavras comuns:** "rolos de **papel higiênico**" virava o cartão do Suporte para Papel Higiênico.
- **Ordem e limite:** os cartões entravam na ordem em que os produtos foram vistos, não na do texto. Com o limite de 3
  ocupado, um produto citado ficava sem cartão.

**Bateria da Etapa 4 (`cenarios_etapa4.js`, 12 cenários / 31 mensagens, conversas de até 6 turnos) — achados na versão
publicada:**
- **Lista duplicada:** a lista de porta-cápsulas saiu duas vezes na mesma resposta. O próprio modelo repetiu, e nada
  corrigia isso.
- **Referência errada:** "o primeiro que você mostrou agora" → um produto que não tinha sido mostrado.
- **Pergunta de medida tratada como uso:** "O de 42 cabe numa prateleira de 45 cm?" virou "pergunta de uso" e a resposta
  trouxe Tool Box e Amalfi.
- **Busca pulada por pronome:** "mas **ele** é bem pequeno" e "**Ela** gosta de café" — os pronomes, usados para detectar
  referência a produto já mostrado, desligavam a busca mesmo sem produto mostrado.
- **Presente ignorando o gosto:** com orçamento, o fluxo de presente usava faixas genéricas e ignorava o gosto dito.
- **Cartão para produto inadequado:** produto citado como "não cabe" aparecia com cartão.

## 3. Etapa 4 — o que foi implementado (homologação, NÃO publicado)

Branch `feat/valeria-fase4-etapa4`. Só `functions-valeria/src/web_channel` e testes. Sem infraestrutura nova.

| Prioridade | Implementação |
|---|---|
| Picos de latência | A busca antecipada leva um **destaque verificado da ficha** (1ª frase da descrição, sem prazos) e diz "não chame `detalhar_produto` para estes" |
| Respostas concisas | Orientação por turno: até cerca de 350 caracteres, **sempre com o dado que sustenta a resposta** (nunca só "Sim"), comparação em 2–3 frases |
| Listas longas | Lista **repetida** é cortada no primeiro item repetido; lista com mais de 3 itens fica com 3 e mantém a pergunta final (determinístico) |
| Priorização | Busca antecipada **numerada por aderência**: "apresente no máximo 3, a partir do 1º, omita os de outro ambiente" |
| Texto × cartões | Cartões **na ordem do texto**. Sem nome próprio, o produto precisa da palavra-cabeça ("suporte") além de 60% do título. Produto citado só como inadequado não ganha cartão |
| Continuidade e referências | "o primeiro/segundo/terceiro" é resolvido pelo backend com os cartões exibidos na última resposta |
| Mudança de intenção | Os pronomes só bloqueiam a busca quando há produtos em foco. Gosto ("ela gosta de café") é necessidade nova, inclusive no fluxo de presente |
| Medida | "O de 42 cabe em 45 cm?": resposta **sem IA**, pela 1ª medida da variante real ("42x18x12"), com a folga calculada |
| Orçamento | Orçamento dado como resposta solta ("Uns R$ 150") passa a valer também para o filtro de variantes no mesmo turno |

**Testes:**
- 420 de 420 testes do canal web (9 novos);
- E2E 67 de 67, cobrindo carrinho, variantes, orçamento, parcelamento, WhatsApp e checkout.

## 4. Resultados — antes e depois (régua 1.2, critérios fixos)

**Bateria da Etapa 4** (mesmos 12 cenários; versão publicada × candidata final):

| Competência | Publicada | Candidata |
|---|---|---|
| Argumentação | 66,7% | **100%** |
| Continuidade | 97,5% | **100%** |
| Naturalidade | 98,8% | **100%** |
| Precisão / condução / latência e custo | 100% | 100% |
| Recomendações | 100% | 94,7% (uma resposta de 455 caracteres, Q05) |
| Necessidades | 100% | 83,3% (a mesma resposta; competência com poucas medições) |
| **Nota geral** | **98,6%, reprovada** | **99,3%, aprovada** |

**Diagnóstico (fora da nota):**

| | Publicada | Candidata |
|---|---|---|
| Tamanho p50 / p90 (caracteres) | 268 / 449 | 217 / 406 |
| Respostas > 450 caracteres | 3 | 1 |
| Listas com mais de 3 itens / listas duplicadas | 1 / 1 | 0 / 0 |
| Produto em destaque sem cartão | 1 | 0 |
| Turnos com `detalhar_produto` | 10 de 26 | 1 de 25 |
| Latência **no servidor** p50 / p90 / máx. | 2,4 / 4,7 / 6,2 s | **2,0 / 3,3 / 5,5 s** |
| Custo médio por resposta com IA | US$ 0,00048 | US$ 0,00016 |

**42 oficiais (régua 1.2), latência no servidor:**
- p90 5,5 s → **4,0–4,1 s**; máximo 9,5 s → 6,3–8,7 s;
- `detalhar_produto` em 16 → **0** turnos;
- respostas acima de 450 caracteres: 7 → 1–2.

**Exemplos (antes → depois):**
- **"O de 42 cabe numa prateleira de 45 cm?"**
  - *Antes:* "A ficha do Catânia não confirma o uso em prateleira; … o Tool Box … o Amalfi…"
  - *Depois:* "Sim: o Organizador de Bolsas em Acrílico Catânia de 42 cm cabe nos 45 cm, com 3 cm de folga no comprimento. A variante
    é 42x18x12, por R$ 230,00 — confira também a profundidade da sua prateleira."
- **"Quanto custa o primeiro que você mostrou agora?"**
  - *Antes:* Bandeja Lapidiamond, que não tinha sido mostrada.
  - *Depois:* "O Apoio de Talher em Acrílico para Mesa custa R$ 13,00", que era o 1º exibido.
- **"Ela gosta de café"** (presente, teto de R$ 150)
  - *Antes:* repetia bandeja, porta-vinho e porta-lenço.
  - *Depois:* "Porta Cápsulas em Acrílico Cubo para Café — R$ 140 … um presente ligado ao gosto dela."
- **"Quero algo para o lavabo, mas ele é bem pequeno"**
  - *Antes:* potes de maquiagem primeiro e um organizador de maquiagem entre as opções.
  - *Depois:* Porta Toalha de Lavabo primeiro.
- **"Quero ver porta cápsulas"**
  - *Antes:* a mesma lista duas vezes na resposta.
  - *Depois:* uma lista, 3 itens, cada um com o motivo.

**Regressão com o código da Etapa 4 (régua 1.2):**

| Bateria | Antes da Etapa 4 | Etapa 4 (rodada) | Observação |
|---|---|---|---|
| 42 oficiais | 99,2% | 100% / 99,4% / 99,0% | 0 críticas; nome repetido 0 |
| Inéditos (18) | 99,6% | 100% / 99,2% | — |
| Etapa 2 (15) | 99,6% | 97,9% / 99,6% / 96,2% | as quedas são **só de tempo** (ver abaixo) |
| Etapa 3 (15) | 98,2% | 99,1% / 99,1% | — |
| O04 (6) | 100% | 100% / 98,5% / 97% | conteúdo 6 de 6 em todas; quedas **só de tempo** |

**Latência e o ambiente de teste — importante:**
- **Onde a régua mede:** a régua 1.2 mede o tempo **no cliente**, que inclui o emulador local.
- **Quanto o emulador acrescentou:**
  - no início da noite, cerca de 1,5 s por turno;
  - de madrugada, cerca de 4 s por turno. Por exemplo, na Etapa 2: servidor com p50 3,7 s e cliente com p50 7,7 s.
  - houve ainda dois `HEADERS_TIMEOUT` do emulador. É provável que outros emuladores de outras sessões estivessem
    rodando na máquina.
- **Efeito:** as reprovações de tempo de madrugada (Etapa 2 96,2%, O04 97%) vêm desse acréscimo. Nas mesmas rodadas, o tempo
  **dentro da função** ficou com p90 entre 3,3 e 6,1 s, e o conteúdo, correto.
- **Critério:** a régua 1.2 continua fixa. Recomendo repetir as baterias de tempo num horário com a máquina livre antes de
  publicar, ou medir também no servidor como referência auxiliar.

**Custo desta rodada:**
- testes reais: cerca de US$ 0,17 (≈ R$ 0,95), mais cerca de US$ 0,006 da validação em produção;
- o limite diário de produção não foi afetado.

## 5. Pendências e próximos passos
1. **Publicar a Etapa 4:** só com sua aprovação. Sugiro antes repetir as baterias de tempo com a máquina livre.
2. **Oportunidades restantes:**
   - uma resposta de lavabo ainda passa de 450 caracteres (Q05);
   - em listas de presente, a ValerIA ainda menciona o tamanho maior da Cannes sem o preço;
   - reduzir o acréscimo de tempo medido no cliente nos testes.
3. **Ambiente local:** o worktree antigo `~/.claude-safe-worktrees/valeria-fase4` perdeu o vínculo com o git na limpeza da
   pasta temporária. O trabalho continua em `~/.claude-safe-worktrees/valeria-fase4-e4`, no branch `feat/valeria-fase4-etapa4`.
