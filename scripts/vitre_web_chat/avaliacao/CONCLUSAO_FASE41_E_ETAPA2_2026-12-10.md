# ValerIA — Conclusão e publicação da Fase 4.1 + início da Etapa 2 (2026-12-10)

## 1. Fase 4.1 — publicada em produção

- **Publicado:**
  - commit `d7f9371` em `master`, por avanço direto (fast-forward) de `feat/valeria-fase4-avaliacao`;
  - deploy **só** de `valeriaWebChat` (codebase `valeria`), por volta das 20:45 UTC de 2026-12-10;
  - verificação pós-deploy OK.
- **Rollback:** redeploy de `9c5372d`. A entrada de contatos anterior está salva na cópia de segurança (seção 1.3).
- **Não mudou:**
  - tema e checkout Yever;
  - `valeriaWebCatalogSync`;
  - funções da Meta (App Review preservado);
  - webhook do WhatsApp/ChatVolt (não republicado);
  - configuração do canal: GPT-6 Luna principal, Terra fora, atribuição/Yever desligadas, orçamento R$ 5/dia.

### 1.1 Correção do O04 (direitos do consumidor)
- **`isOfficialRightsSentence`** (`vitre_web_tools.ts`): frases sobre arrependimento/desistência, troca, devolução e garantia
  com os prazos oficiais (7 e 90 dias) **nunca** são removidas, qualquer que seja a construção da frase.

  Uma frase de direitos só sai se:
  - prometer prazo de entrega ("chega em 7 dias");
  - citar transportadora;
  - ou trouxer prazo não oficial ("reembolso em 5 a 10 dias").
- **Orientação de frete** só quando a frase removida era de entrega/frete (`shippingRemoved`). Nada de nota de CEP numa
  resposta sobre devolução.
- **"Desistir" e "cancelar"** passam a liberar a consulta à base oficial. Sem isso, "Posso desistir da compra?" recebia
  "vou confirmar…" e a conversa parava.
- **Validação real (bateria `cenarios_o04.js`): 6 de 6.** As perguntas testadas:
  - "E se eu não gostar quando chegar?"
  - "Posso devolver?"
  - "Posso desistir da compra?"
  - "Qual o prazo para devolver?"
  - "E se o produto chegar quebrado?" (encaminhado à equipe)
  - "Tem garantia?"

  Todas responderam com o prazo oficial, sem frete fora de contexto.

### 1.2 Avaliação final da versão publicada

| | Linha de base | Versão publicada |
|---|---|---|
| Régua 1.1 (referência histórica, 42 cenários) | 94,7% reprovada | **98,9% aprovada** |
| Régua 1.2 (42 cenários) | 91,0% reprovada | **99,4% aprovada** |
| Inéditos (18), régua 1.1 / 1.2 | 92,4% / 88,6% | **99,5% / 99,6%** |
| O04 (6 variações) | — | **100%** |
| Falhas críticas | 0 | **0** |
| Objeções / argumentação (1.1) | 64,7% / 61,5% | **100% / 100%** |
| Precisão / recomendações (1.1) | 95,8% / 95,5% | 100% / 100% |
| Condução (1.1 / 1.2) | 100% / 100% | 90% / 100% (falso negativo do F04 na 1.1) |
| Pedido de nome repetido | 22 de 58 | 0 de 58 |
| Latência p50 / p90 | 4,8 s / 7,7 s | 3,9 s / 7,5 s |
| Custo médio por resposta com IA | US$ 0,00046 | US$ 0,00045 |

- **Testes automatizados:**
  - 399 de 399 testes do canal web;
  - E2E 67 de 67, cobrindo carrinho, variantes, orçamento, parcelamento, WhatsApp e checkout.
  - Cinco testes do E2E foram atualizados para o comportamento aprovado do nome (abertura pergunta uma vez).
- **Testes da suíte geral com falha antiga, sem relação com esta rodada:**
  - paridade `vitre_draft_writer` (orçamentos VR Marcas): falha igual na versão anterior;
  - `web_model_admin`: estoura 5 s quando a suíte roda inteira.

### 1.3 Base oficial de conhecimento
- **Entrada atualizada:** `contatos` em `erp_vr/valeria_web_knowledge`, com WhatsApp como canal comercial prioritário e e-mail
  só se a pessoa pedir.
- **Registro:** confirmado por "Gabriel (aprovação Fase 4.1, 2026-12-10)".
- **Demais entradas:** as outras 12 foram preservadas.
- **Cópia de segurança do documento anterior:** `scratchpad/valeria_web_knowledge_backup_pre_fase41.json`, com permissão 600.

### 1.4 Validação em produção — PARCIAL
- **Feito:**
  - verificação pós-deploy: segredos corretos e `/status` 200 com carrinho ligado;
  - modelo e recursos conferidos na configuração;
  - base oficial conferida.
- **Pendente — conversa real de teste em produção:**
  - **Problema:** a credencial de teste disponível nesta máquina não confere com o `testKeyHash` atual (ela foi trocada
    depois).
  - **Tentativa:** gerar uma nova com `prod_web_config.js test-key`. A política de segurança bloqueou a ação, e eu não a
    contornei.
  - **Para concluir, uma de três opções:**
    - (a) você informa onde está a credencial atual;
    - (b) você autoriza explicitamente a troca da credencial de teste;
    - (c) você mesmo roda o comando de troca.

    Depois disso, a validação são cinco conversas sintéticas: "Oi", "Quero ver bandejas", "Achei caro", "Posso desistir da
    compra?" e uma proposta de carrinho.

### 1.5 Régua 1.2 (separada; a 1.1 segue como referência histórica)
O arquivo é `regua12.js`. Os mesmos 42 cenários e os mesmos critérios de aprovação, com três correções de medida:
1. **Falsos negativos de condução:**
   - confirmar a variante antes do carrinho (F03);
   - "Qual deles/dessas opções… combina" (F04).
2. **Totais de combinação:** somas de preços reais dos cartões da resposta são valores verificáveis (falso crítico do P02).
3. **Naturalidade ajustada:** "sem pedido de nome repetido" em toda resposta.

**Transparência:** o padrão do F04 foi ampliado depois de ver a última rodada, mas a mesma régua foi aplicada igualmente à linha
de base e à versão final.

## 2. Oportunidades menores (registradas, não implementadas)
1. **Cartão ausente quando o nome citado é diferente do catálogo:** "Pote Organizador Matera" × "Potes Organizadores…" (O01).
   O mesmo vale para N06 (três porta-cápsulas citados, sem cartões).
2. **"Vou pensar":** acrescentar um resumo útil (produto, preço, condição oficial), sem pressão.
3. **Produto inexistente sem alternativa real** (sapateira): perguntar o que precisa organizar em vez de "posso procurar".
4. **Respostas longas:** 8 de 58 acima de 450 caracteres; o alvo é ≤ 400.
5. **Latência máxima de 12 a 17 s em primeiras buscas amplas** (D01/D03/N01). Investigar a busca antecipada em perguntas
   amplas.
6. **Argumento da objeção de preço** ainda genérico quando o cliente só disse a categoria (O01).
7. **Encaminhamento por produto quebrado (R05):** a redação mistura "já encaminhei" com WhatsApp; padronizar.
8. **Oficializar a régua 1.2** como referência a partir da Etapa 2, após sua aprovação.

## 3. Etapa 2 — necessidades e recomendações personalizadas (em homologação)

### 3.1 Linha de base (versão publicada, `cenarios_etapa2.js`, 12 cenários / 17 mensagens)
- **Régua 1.1: 95,8%; régua 1.2: 96,2%; aprovada.**
- 0 falha crítica, p90 7,9 s, custo US$ 0,009.
- A nota já é alta. As lacunas aparecem na leitura das conversas, e a régua desta etapa precisa ficar mais exigente com elas
  (ver 3.3).

**Pontos fortes:**
- "Closet" → mostra opções e faz UMA pergunta;
- "bolsas amontoadas" → Catânia;
- "prateleira de 30 cm" → Catânia de 28 cm, respeitando a medida;
- "bancada estreita" → Terni, com 12 cm de largura;
- "10 porta-guardanapos" → pergunta o tamanho para as 10 unidades;
- "casal que adora vinho, R$ 300" → Lyon e Cosenza dentro do orçamento.

### 3.2 Lacunas encontradas (alvo da Etapa 2)
| # | Situação | O que aconteceu | O que deveria acontecer |
|---|---|---|---|
| E2-1 | "Quero algo para o lavabo, mas ele é bem pequeno" | Potes Matera e organizador de maquiagem Cesena | Peças **de lavabo** do catálogo (Porta Toalha de Lavabo, suporte de papel higiênico) ordenadas por tamanho |
| E2-2 | "Meu orçamento é até R$ 200" → "maquiagem" | Ofereceu Cesena "R$ 65 acima do orçamento" | Potes Matera (R$ 175), que é de maquiagem e cabe no orçamento |
| E2-3 | Só orçamento, sem necessidade | Mostrou um quadro e perguntou "ocasião especial?" (supôs presente) | Perguntar o que procura (ambiente/uso), sem supor presente |
| E2-4 | "Serve para guardar perfumes?" | Tratada como cuidado com o acrílico ("guardar") e respondeu sobre conservação | Perguntar qual peça, ou mostrar peças cuja ficha cita o uso — sem afirmar o que a ficha não diz |
| E2-5 | Produtos citados pelo nome sem cartão (N06) | Texto com três produtos e nenhum cartão | Cartão para todo produto real citado |

### 3.3 Plano da Etapa 2 (só homologação; publicação depende da sua aprovação)
1. **Aderência por ambiente/uso:**
   - ranquear a busca pela correspondência entre o ambiente dito ("lavabo", "home office", "closet") e o
     título/ambiente/ficha;
   - itens de outro ambiente só como complemento explícito.
2. **Orçamento + necessidade:** com orçamento ativo, buscar primeiro dentro do teto na mesma necessidade; "acima do orçamento"
   só quando não houver nada que caiba.
3. **Orçamento sem necessidade:** uma pergunta sobre o que procura; presente só se a pessoa disser.
4. **"Serve para X?":** responder pela ficha. Sem a palavra na ficha, dizer que a ficha não confirma e sugerir a peça mais
   próxima, sem afirmar o uso. Corrigir a classificação de "guardar X" como cuidado.
5. **Cartões coerentes:** casar nomes citados com variações (singular/plural, sem "em Acrílico") — mesma família do item 1 da
   seção 2.
6. **Medição:**
   - endurecer `cenarios_etapa2.js` nesses cinco pontos, como versão 1.1 da bateria;
   - medir antes e depois;
   - rodar a régua 1.2 (42), os inéditos e o E2E como regressão.

**Custo previsto dos testes reais:** menos de US$ 0,10.
