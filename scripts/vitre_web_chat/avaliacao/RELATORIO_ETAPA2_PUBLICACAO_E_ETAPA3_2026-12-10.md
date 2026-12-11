# ValerIA — Publicação da Etapa 2 + Etapa 3 em homologação (2026-12-10)

## 1. Etapa 2 — publicada e validada em produção
- **Critérios antes de publicar:**
  - Etapa 2 com 99,1%;
  - regressões da 4.1 sem perda comercial (42 oficiais 99,1% na régua 1.1 e 99,2% na 1.2; inéditos 99,1%; O04 100%);
  - p90 de 7,6 s na bateria e 6,1 s nos 42;
  - custo médio de US$ 0,00045 por resposta;
  - 406 de 406 testes e E2E 67 de 67.
- **Publicação (mesmo procedimento da 4.1):**
  - `master` avançado direto (fast-forward) de `d7f9371` para `ee478cd`;
  - deploy **só** de `valeriaWebChat`, a partir do clone limpo;
  - verificação pós-deploy OK: segredos corretos, `/status` 200, webhook do WhatsApp intocado.
- **Rollback:** redeploy de `d7f9371`.
- **Não mudou:**
  - tema e checkout Yever;
  - funções da Meta e App Review;
  - Luna como modelo, Terra e Yever desligados;
  - orçamento de R$ 5/dia.

**Validação em produção** com a credencial de teste (5 conversas, 7 respostas, todas marcadas `isTeste`/`testeVerificado`):

| Critério | Resultado em produção |
|---|---|
| Ambiente | "lavabo bem pequeno" → Caixa Taranto, Bandeja Forli, Potes Matera, com medidas |
| Orçamento | "até R$ 200" → "O que você procura?" → Matera (R$ 175) e Forli (R$ 198), "dentro do seu orçamento" |
| Dimensões | "prateleira de 30 cm" → Catânia de 28 cm; "as versões de 42 e 48 cm não cabem" |
| Finalidade | "Serve para guardar perfumes?" → as três peças cuja ficha cita perfumes |
| Cartões | "guardar cápsulas" → três porta-cápsulas com cartões; "bancada estreita" → Terni, com cartão |

O ajuste menor observado na validação foi registrado no backlog (`REGUA_REFERENCIA_E_BACKLOG.md`):
- no lavabo, a ValerIA não começa pela peça mais óbvia;
- um cartão não corresponde exatamente ao texto.

## 2. Régua 1.2 oficializada
- **A régua 1.2 é a referência daqui em diante:**
  - `executar.js` imprime a nota oficial 1.2 primeiro;
  - `comparar.js` usa a 1.2 por padrão.
- **A régua 1.1** segue calculada em toda execução como histórico (`COMPARAR_REGUA=1.1`).
- **Documento:** `REGUA_REFERENCIA_E_BACKLOG.md`, com o histórico de notas e o backlog de priorização e latência.

## 3. Etapa 3 — cross-selling, upselling e condução ao fechamento (homologação, NÃO publicada)

Branch `feat/valeria-fase4-etapa3`. Só `functions-valeria/src/web_channel`, testes e E2E.

### 3.1 O que foi implementado
| Pedido | Implementação |
|---|---|
| Complementos realmente úteis / não transformar toda conversa em venda | A ferramenta de complemento só é oferecida quando a pessoa **pede** ("o que combina?") ou **acabou de decidir** ("vou levar"). Nunca em "gostei", em pergunta de preço ou política, nem no fechamento ("adicionei, e agora?", "só ele mesmo"). Cartão de complemento fora dessas situações não aparece. |
| Combinações por ambiente | A combinação é recusada pelo backend quando: (a) junta peças que se **substituem** (três porta-cápsulas); (b) junta peça de **outro uso** (organizador de bonés na penteadeira). Nesses casos a ValerIA apresenta as peças como opções. |
| Opção superior com justificativa | A referência certa: "Porta Colar **Monza**" não vira mais "Monza Duplo", e "Organizador de Maquiagem **Cesena**" não vira mais o porta-cápsulas Cesena. A resposta traz as medidas atual → opção e a diferença de preço, calculadas e verificadas pelo backend. |
| Respeito ao orçamento total | "Meu limite **é** R$ 200" passa a ser reconhecido. Se a versão maior passa do teto, a ValerIA diz isso com clareza, sem mostrar o cartão. A soma da combinação continua limitada ao orçamento. |
| Resumo útil no "vou pensar" | Resposta sem IA: produto em foco, preço (e preço "de"), Pix e parcelas oficiais, medida, e "o cartão fica aqui na conversa". Sem pergunta e sem pressão. |
| Condução natural ao carrinho e checkout | No fechamento, a instrução é só o próximo passo (Adicionar ao carrinho → Finalizar minha compra → checkout oficial), sem sugerir mais nada. |
| Sem pressão / priorização | As regras de pressão continuam. "Bolsas e colares" → Catânia e Monza, os dois mais relevantes. |

**Defeito evitado:** o produto citado pelo nome e ainda não exibido não tinha o preço registrado como verificado, e a guarda apagava a resposta do upgrade. Corrigido.

**Regressão encontrada e corrigida durante a rodada:** uma lista de "alternativas do mesmo universo" levou o organizador de bolsas
a ser indicado para bonés. A lista foi removida, porque a ficha manda.

**Testes:**
- 411 de 411 testes do canal web (5 novos);
- E2E 67 de 67;
- o teste 6 foi atualizado: a ferramenta de complemento não é oferecida numa busca comum.

### 3.2 Resultados — antes e depois

Bateria `cenarios_etapa3.js` (15 cenários, 20 mensagens), régua 1.2 oficial:

| Competência | Publicada (ee478cd) | Etapa 3 |
|---|---|---|
| Recomendações | 77,8% | **100%** |
| Tratamento de objeções | 55,6% | **100%** |
| Argumentação | 33,3% | **100%** |
| Cross-selling / upselling | 87,1% | **100%** |
| Condução para compra | 77,3% | **100%** |
| Precisão / necessidades | 100% / 100% | 100% / 100% |
| Naturalidade | 99,1% | 97,4% (uma lista com 4 itens no E08) |
| Latência e custo | 100% | 95% (uma resposta de 8,5 s) |
| **Nota geral (1.2 / 1.1)** | **91,9% / 91,1%, reprovada** | **98,2% / 98,0%, aprovada** |

**Latência e custo:**
- p50 4,0 s → 3,6 s; p90 6,5 s → 5,5 s;
- custo médio por resposta US$ 0,00042 → US$ 0,00016. A diferença vem em parte do cache da OpenAI e em parte do "vou
  pensar" agora responder sem IA.

**Exemplos (antes → depois):**
- **"Gostei do Porta Colar Monza. Tem algum melhor?"**
  - *Antes:* "o que você gostaria de melhorar: capacidade, tamanho ou formato?"
  - *Depois:* "O Porta Colar Duplo Monza tem 16 × 8,5 × 37 cm, contra 10 × 10 × 32 cm do Monza, oferecendo mais comprimento e
    altura para organizar colares. Custa R$ 90 a mais, por R$ 270." O cartão do Duplo aparece.
- **"Meu limite é R$ 200. … tem um maior?"**
  - *Antes (rodada intermediária):* cartão do Duplo (R$ 270) sem explicação.
  - *Depois:* "A versão maior é o Porta Colar Duplo Monza, mas custa R$ 270, acima do seu orçamento. Não há uma opção maior
    desse modelo até R$ 200…" Sem cartão.
- **"Vou pensar melhor, obrigada"**
  - *Antes:* "Claro, fique à vontade. Estou por aqui…"
  - *Depois:* "Claro, sem pressa. Para você decidir com calma: **Porta Vinho Lyon** — R$ 285,00 (de R$ 345,00), no Pix
    R$ 270,75 ou até 4x de R$ 71,25 sem juros · 33 × 30 × 17 cm. O cartão fica aqui na conversa…"
- **"Pronto, adicionei. E agora?"**
  - *Antes:* oferecia a Caixa para Gin e só depois o "Finalizar".
  - *Depois:* "Agora, toque em **Finalizar minha compra** no cartão do carrinho para ir ao checkout oficial."
- **"Gostei do porta vinho Lyon"**
  - *Antes:* já empurrava a Caixa para Gin.
  - *Depois:* só o Lyon, com preço e cartão.
- **"Quero montar o cantinho do café"**
  - *Antes:* "combinação" com potes de **maquiagem**, ou três porta-cápsulas somando R$ 780.
  - *Depois:* os três porta-cápsulas apresentados como **alternativas**. O catálogo não tem outra peça de café que se some a
    eles.
- **"Penteadeira até R$ 500 no total"**
  - *Antes:* Cesena + organizador de **bonés**.
  - *Depois:* Cesena ou Ancona como alternativas, "não um conjunto", dentro do total.

**Regressão (mesmo código da Etapa 3, régua 1.2):**

| Bateria | Antes da Etapa 3 | Com a Etapa 3 |
|---|---|---|
| 42 oficiais | 99,2% | **99,2%** (1.1: 98,2%) |
| Inéditos (18) | 99,2% | **99,6%** |
| O04 (6) | 100% | **100%** |
| Etapa 2 (15) | 99,1% | **99,6%** |
| Falhas críticas | 0 | **0** |
| Pedido de nome repetido | 0 | **0** |

**Custo da rodada (Etapa 2 publicação + Etapa 3):**
- US$ 0,145 (≈ R$ 0,80), dentro dos R$ 2 autorizados;
- o limite diário de R$ 5 de produção não foi afetado; os testes rodam no emulador com limite próprio.

**Observação de latência:** numa rodada intermediária a OpenAI ficou mais lenta, com respostas de 9 a 30 s inclusive sem
ferramentas, e três baterias passaram de 8 s no p90. Repetida a rodada com o mesmo código, o p90 ficou em 5 a 6 s. A frente de
latência continua no backlog.

### 3.3 Limites e próximos passos
- **Combinações reais por ambiente dependem do catálogo.** Para café, só há porta-cápsulas; para penteadeira, a soma de dois
  organizadores passa de R$ 500. A ValerIA agora apresenta alternativas em vez de forçar um conjunto.
- **Publicação da Etapa 3:** aguarda sua aprovação. Seria só `valeriaWebChat`, pelo mesmo procedimento.
- **Backlog** (priorização no lavabo, cartão × texto, latência da primeira busca, respostas longas): em
  `REGUA_REFERENCIA_E_BACKLOG.md`.
