# ValerIA — Validação da Fase 4.1 em produção + Etapa 2 em homologação (2026-12-10)

## 1. Credencial de teste e validação da Fase 4.1 em produção

**Escopo da credencial (auditado no código):**
- **Onde é usada:** `testKeyHash` é lido em um único ponto, `isVerifiedTestKey` na criação de sessão do chat do site
  (`POST /session`), e só para marcar a sessão como **teste**.
- **O que não afeta:**
  - não autentica nada;
  - não dá acesso a dados;
  - não é usada por Shopify, Yever, Meta, WhatsApp, ERP nem pelas chaves da OpenAI.
- **Como a troca foi feita:**
  - a gravação (`prod_web_config.js test-key`) atualiza **apenas** o campo `testKeyHash` (máscara de atualização restrita
    a ele);
  - o valor vai direto para um arquivo com permissão 600 e nunca é exibido; só o hash fica na configuração.
- **Efeito da troca:** só invalidou a credencial de teste anterior. Clientes, integrações e credenciais comerciais não mudam.

**Troca executada com a sua autorização.** Validação em produção com cinco conversas sintéticas, todas marcadas como teste
(sessão `isTeste=true`, atendimento `isTeste=true` e `testeVerificado=true`):

| Conversa | Resultado |
|---|---|
| "Oi" | "Oi! Que bom ter você por aqui! Como posso te ajudar hoje?" — sem repetir o pedido de nome |
| "Quero ver bandejas" | Lille, Cannes e Foggia, com medidas, preços e 3 cartões |
| maquiagem → "Achei caro" | Cesena com Pix R$ 251,75 / até 3x de R$ 88,33 sem juros + Potes Matera (R$ 175) como alternativa, com cartões |
| "Posso desistir da compra?" | 7 dias corridos após o recebimento, condições oficiais, sem nota de frete |
| "existe algum contato…?" | Botão "Falar com a Vitre no WhatsApp", sem e-mail |
| "Gostei do porta vinho Cosenza, quero comprar" | Cartão com "Adicionar ao carrinho" (R$ 80) |

**Fase 4.1 validada em produção.** Tempos de 2,9 s a 11,4 s; o caso de 11,4 s foi a primeira busca, com a instância fria.

## 2. Etapa 2 — o que foi implementado (homologação, NÃO publicado)

Branch `feat/valeria-fase4-etapa2`. Só `functions-valeria/src/web_channel` e testes.

| Pedido | Implementação |
|---|---|
| Compreender ambiente e finalidade | Busca: adjetivos ("pequeno", "bonito", "estreito"…) deixam de ser termos de produto; o ambiente da ficha pesa 3× mais; "home office/trabalho/estudo" → ambiente escritório (e "mesa" de trabalho ≠ mesa posta) |
| Respeitar rigorosamente o orçamento | Orçamento dito **sozinho** passa a valer para a necessidade seguinte (antes era apagado); com orçamento ativo, o modelo só recebe o preço das variantes que cabem nele (Fase 4.1) |
| Priorizar dimensões disponíveis | "Prateleira de 30 cm", "bancada com 20 cm livres" → linha de contexto **ESPAÇO DISPONÍVEL** pedindo só peças/variantes cuja medida da ficha caiba |
| Não deduzir presente | Orçamento sem necessidade → resposta sem IA: "Combinado, vou considerar até R$ X. O que você procura — para qual ambiente ou uso?" |
| Armazenamento × cuidados | "guardar/armazenar" só é cuidado quando o objeto é a própria peça ("como guardar o acrílico"); "guardar cápsulas/perfumes" é pedido de produto e não puxa a base de conservação |
| Cartões funcionais | Cartão resolvido pelo **produtoId oficial** a partir do **nome próprio** citado (Matera, Terni, Lille…), tolerando singular/plural e redação diferente; substantivo comum sozinho ("café", "vinho") não gera cartão solto |
| Explicar por que serve / não inventar | Pergunta de uso ("Serve para guardar perfumes?", "Dá pra colocar canetas?") é conferida **nas fichas** pelo backend: lista as peças cuja ficha cita o uso; se nenhuma cita, a ValerIA diz que a ficha não confirma e pergunta tamanho/quantidade |
| Perguntas só quando necessárias | Mantido: uma pergunta por vez; o "orçamento sozinho" é o único caso novo de pergunta, porque sem necessidade não há o que recomendar |

**Testes automatizados:**
- 406 de 406 testes do canal web (7 novos);
- E2E 67 de 67, cobrindo carrinho, variantes, orçamento, parcelamento, WhatsApp e checkout.

## 3. Resultados — antes e depois

**Bateria da Etapa 2 v1.1**
- 15 cenários e 20 mensagens. A bateria foi endurecida **antes** de medir: lavabo, orçamento antes da necessidade, uso pela
  ficha, guardar objetos, espaço disponível e uso sem ficha.
- A mesma bateria rodou na versão publicada (d7f9371) e na candidata.

| Competência (régua 1.2) | Publicada | Candidata |
|---|---|---|
| Precisão | 85,7% | **100%** |
| Necessidades | 88,4% | **100%** |
| Recomendações | 90,6% | **100%** |
| Argumentação | 100% | 100% |
| Continuidade | 85,7% | **100%** |
| Naturalidade | 98,1% | **100%** |
| Encaminhamento | 100% | 100% |
| Latência e custo | 95% | 90% (2 respostas acima de 8 s: 8,3 s e 8,9 s) |
| **Nota geral (1.1 / 1.2)** | **93,0% / 93,6%** | **99,1% / 99,1%** |

**Latência e custo:**
- p50 5,2 s → 5,0 s; p90 6,7 s → 7,6 s; resposta máxima 10,4 s → 8,9 s.
- Custo médio por resposta com IA: US$ 0,00058 → US$ 0,00045.

**Exemplos (antes → depois):**
- **"Meu orçamento é de até R$ 200" → "Quero algo para organizar maquiagem"**
  - *Antes:* mostrava quadro e bandejas; depois, "não encontrei um organizador específico para maquiagem até R$ 200".
  - *Depois:* "Combinado, vou considerar até R$ 200,00. O que você procura…?" → Potes Matera (R$ 175) e Bandeja Forli
    (R$ 198), "dentro do seu orçamento", com cartões.
- **"É para guardar cápsulas de café"**
  - *Antes:* três porta-cápsulas no texto e **nenhum cartão**.
  - *Depois:* os três, com cartões.
- **"Serve para guardar perfumes?"**
  - *Antes:* "Qual peça você está considerando?". Numa rodada anterior, respondeu com conselho de conservação do acrílico.
  - *Depois:* "A ficha cita perfumes para estas opções: Ancona, Siena, Carrinho de Make 2…", com cartões.
- **"Dá pra colocar canetas?"**
  - *Antes:* sugeria o Apoio de Talher.
  - *Depois:* "A ficha das peças não confirma o uso para canetas. Qual é o tamanho ou a quantidade…?"
- **"Quero algo para o lavabo, mas ele é bem pequeno"**
  - *Antes:* potes de maquiagem entre as opções.
  - *Depois:* Caixa Taranto, Bandeja Forli e Porta Lenço, todas com lavabo citado na ficha (conferido), com medidas.

**Regressão da Fase 4.1 com o código da Etapa 2**

| Bateria | Fase 4.1 publicada | Com a Etapa 2 |
|---|---|---|
| 42 oficiais — régua 1.1 | 98,9% | 99,1% |
| 42 oficiais — régua 1.2 | 99,4% | 99,2% (só latência) |
| Inéditos (18) — régua 1.1 | 99,5% | 99,1% (só latência) |
| O04 (6) | 100% | 100% |
| Falhas críticas | 0 | 0 na régua 1.2 |
| Pedido de nome repetido | 0 | 0 |

- **Falha crítica na régua 1.1 (D03, R$ 395):** é um falso positivo, a soma de uma combinação montada pela ferramenta oficial:
  Caixa Gin R$ 190 + Porta Vinho Cosenza R$ 80 + Bandeja Lille R$ 125. É a limitação conhecida que a régua 1.2 corrige.
- **Regressão comercial:** nenhuma em precisão, objeções, argumentação, condução ou encaminhamento.
- **Tempo de resposta:** a variação foi só de tempo. Uma primeira busca levou 18 s (D01), pico já registrado como oportunidade.

**Custo desta rodada:**
- testes reais: US$ 0,056, mais cerca de US$ 0,003 da validação em produção;
- total ≈ US$ 0,06 (≈ R$ 0,33), dentro dos R$ 2 autorizados;
- o limite diário de R$ 5 de produção não foi afetado.

## 4. Pendências e oportunidades (registradas)
1. **Etapa 2 aguarda sua aprovação** para publicação. A publicação seria só a função `valeriaWebChat`, a partir do `master`,
   com o mesmo procedimento da 4.1.
2. **Lavabo:** a ValerIA não começa pela peça mais óbvia (Porta Toalha de Lavabo), embora tudo o que mostra seja de lavabo.
   É possível passar a ordem de aderência ao modelo.
3. **Picos de latência na primeira busca ampla** (D01 18 s, I02 15 s): é a próxima frente de desempenho (Etapa 4).
4. **Oficializar a régua 1.2** como referência a partir de agora.
5. As oportunidades menores da Fase 4.1 seguem registradas em `CONCLUSAO_FASE41_E_ETAPA2_2026-12-10.md`.
