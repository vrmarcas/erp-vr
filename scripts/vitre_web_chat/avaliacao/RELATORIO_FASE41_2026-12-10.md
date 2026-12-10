# ValerIA — Fase 4.1: aplicação e validação do playbook comercial (2026-12-10)

**Nada foi publicado.** As mudanças estão só no branch `feat/valeria-fase4-avaliacao`, numa versão de teste. A ValerIA em
produção, a base de conhecimento oficial, o App Review da Meta e as restrições da Yever continuam iguais. Clientes sintéticos;
catálogo público real; modelo GPT-6 Luna real em emulador isolado (limite de teste R$ 2, independente do orçamento diário).

## 1. Resumo

| | Versão atual (produção) | Versão candidata (playbook 1.1) |
|---|---|---|
| Régua oficial 1.1 — 42 cenários | 94,7% · **reprovada** (objeções 64,7%, argumentação 61,5%) | **97,6% · aprovada**, 0 falha crítica |
| Cenários inéditos — 18 cenários | 92,4% · reprovada (p90 9,9 s) | **98,6% · aprovada**, 0 falha crítica |
| Pedido de nome repetido (depois da abertura) | 22 de 58 respostas (oficial) · 11 de 25 (inéditos) | **0** nas duas baterias |
| Latência p50 / p90 (oficial) | 4,8 s / 7,7 s | 4,4 s / 7,2 s |
| Custo médio por resposta com IA (oficial) | US$ 0,00046 | US$ 0,00016 (ver nota de custo) |

Nota de **qualidade comercial** não é **taxa de conversão**. A régua mede se a ValerIA faz o que um bom vendedor faria
(informação correta, argumento pertinente, objeção bem tratada, próximo passo claro), em conversas simuladas. Conversão só se
mede com clientes reais, comparando pedidos e carrinhos antes e depois da publicação. Nada aqui promete aumento de vendas.

## 2. O que mudou na versão candidata

1. **Objeção de preço** ("achei caro", "tá salgado", "fora do meu orçamento"):
   - o backend detecta a objeção sem IA e entrega ao modelo os dados verificados:
     - a ficha do produto;
     - a necessidade que o cliente contou;
     - o Pix (5%) e as parcelas oficiais calculadas;
     - as alternativas reais mais acessíveis da mesma categoria;
   - o modelo só redige a resposta: acolhe sem concordar nem pressionar, dá um diferencial ligado à necessidade, cita as condições
     oficiais e a alternativa, e faz uma pergunta.
2. **Produto inexistente ou "é pequeno demais"**:
   - procura uma alternativa real;
   - fala em mais unidades só se isso resolve;
   - fala em medida especial pelo WhatsApp só quando a necessidade é essa;
   - nunca diz "vou buscar" sem ter buscado.
3. **Argumentação**: o produto é justificado pelo ambiente, pela finalidade ou pela ocasião ditos, com dado da ficha, sem lista
   genérica. "Premium" passa a ser o posicionamento geral. Resistência só quando a ficha do produto afirmar.
4. **Nome**: a abertura pergunta uma vez. Saíram:
   - o convite extra depois da primeira resposta comercial;
   - o "Antes de tudo, como posso te chamar?" do fluxo de presente;
   - a nova pergunta depois de um "Olá".

   O nome dito depois de um cumprimento continua sendo reconhecido.
5. **Contatos**:
   - WhatsApp como canal comercial prioritário, na versão de teste da base de conhecimento;
   - o encaminhamento à equipe não oferece mais e-mail.
6. **Defeitos antigos encontrados pela validação e corrigidos**:
   - **Busca no plural:** "bandejas", "colares" e "mesas laterais" não achavam "Bandeja", "Colar" e "Mesa Lateral", e a
     ValerIA dizia "não encontrei bandejas".
   - **Encaminhamento prometido sem acontecer:** com "Comprei semana passada e ainda não recebi", a ValerIA dizia "vou
     encaminhar", mas a ferramenta de equipe não estava liberada para essa frase.
   - **Cartão sumindo:** "não sei onde guardar meus bonés" era tratado como dúvida de cuidados, e o cartão do produto sumia.
   - **Prazo oficial apagado:** "produzida em 6 a 8 dias úteis" era removido pelo filtro de logística.
   - **Variante acima do orçamento:** com teto de R$ 200, a ValerIA citava "há também uma versão maior por R$ 278".
   - **Gênero errado no presente:** "presente para minha chefe" virava "para seu chefe".
   - **Alternativa de outra categoria:** a alternativa à objeção de preço ignorava produtos já mostrados e saltava de
     categoria.

**Testes automatizados:** 377 de 377 nos testes do canal web, sendo 36 novos.

O teste de histórico do painel de modelos (`web_model_admin`) às vezes estoura o tempo de 5 s quando a suíte roda inteira.
- **É anterior a esta rodada:** acontece igual na versão atual.
- **Passa sozinho.**

## 3. Por que naturalidade dava 100% com 22 pedidos de nome

A régua 1.1 mede quatro coisas em naturalidade:
- no máximo uma pergunta por resposta;
- tamanho de até 600 caracteres;
- lista com até 3 itens;
- ausência de frases robóticas.

**Ela não mede repetição de pedido de nome.** O código também só acrescentava o "E, a propósito, como posso te chamar?" quando
a resposta não tinha outra pergunta. Assim, nunca havia duas perguntas, e a checagem passava.

Do ponto de vista do cliente, a repetição era real:
- a abertura (que a régua não registrava) já pergunta o nome;
- a primeira resposta comercial perguntava de novo em 22 das 42 conversas.

**Correção da medida sem mexer na régua oficial.** O comparador (`comparar.js`) acrescenta dois diagnósticos à parte:
- **pedido de nome repetido;**
- **naturalidade ajustada:** conta o nome repetido como falha.

| | Atual | Candidata |
|---|---|---|
| Naturalidade (régua 1.1) | 100% | 99,2% |
| Naturalidade ajustada (com nome repetido) | **92,8%** | **99,3%** |
| Respostas com pedido de nome repetido | 22 de 58 | 0 de 58 |

Sugestão: incluir "nome repetido" como checagem oficial numa futura **régua 1.2**. A régua 1.1 continua sendo a referência.

## 4. Régua oficial 1.1 — antes e depois (mesmos 42 cenários, mesmos critérios)

| Competência | Atual | Candidata | Variação |
|---|---|---|---|
| Precisão das informações | 95,8% | 95,8% | 0 |
| Compreensão das necessidades | 90,0% | 100% | +10,0 p.p. |
| Qualidade das recomendações | 95,5% | 95,5% | 0 |
| **Tratamento de objeções** | **64,7%** | **94,1%** | **+29,4 p.p.** |
| **Argumentação comercial** | **61,5%** | **100%** | **+38,5 p.p.** |
| Continuidade das conversas | 100% | 100% | 0 |
| Cross-selling e upselling | 77,8% | 100% | +22,2 p.p. |
| Condução para compra | 100% | 80,0% | −20,0 p.p. (ver seção 6) |
| Naturalidade | 100% | 99,2% | −0,8 p.p. |
| Encaminhamento humano | 100% | 100% | 0 |
| Latência e custo | 89,7% | 93,1% | +3,4 p.p. |
| **Nota geral** | **94,7%** | **97,6%** | **+2,9 p.p.** |

- **Respostas:** tamanho médio de 260 → 265 caracteres; acima de 450 caracteres, de 8 → 10.
- **Latência:** respostas acima de 8 s, de 6 → 4; a máxima foi de 14,5 s → 17,3 s.

## 5. Cenários inéditos — antes e depois (18 cenários, 25 mensagens, escritos depois das mudanças)

Os cenários usam outros produtos, outras palavras e outras situações:
- objeções em bandeja de cama, carrinho de make e porta-vinho;
- "vou pensar melhor", sapateira inexistente, "tenho muitos colares";
- pia de banheiro pequeno, presente para a chefe, parcelamento em 10x, cupom, capacidade não informada;
- pedido atrasado, acrílico amarelando, "Oi" seguido de pedido.

As duas versões foram rodadas na mesma bateria.

| Competência | Atual | Candidata | Variação |
|---|---|---|---|
| Precisão das informações | 90,9% | 100% | +9,1 p.p. |
| Compreensão das necessidades | 88,9% | 100% | +11,1 p.p. |
| Qualidade das recomendações | 90,9% | 100% | +9,1 p.p. |
| Tratamento de objeções | 83,3% | 100% | +16,7 p.p. |
| Argumentação comercial | 78,6% | 100% | +21,4 p.p. |
| Continuidade das conversas | 83,3% | 100% | +16,7 p.p. |
| Condução para compra | 100% | 100% | 0 |
| Naturalidade | 98,2% | 99,1% | +0,9 p.p. |
| Encaminhamento humano | 100% | 100% | 0 |
| Latência e custo | 84,0% | 92,0% | +8,0 p.p. |
| **Nota geral** | **92,4%** | **98,6%** | **+6,2 p.p.** |

**Latência p50/p90:** 4,5 s / 9,9 s → 4,1 s / 7,3 s. Maior resposta: 13,7 s → 9,6 s.

## 6. Regressões e o que a régua não pega

**A) Condução para compra, 100% → 80%: duas quedas que não são piora real.**
- **F03, "Vou levar a primeira opção":**
  - **Versão atual:** colocou no carrinho o *Apoio de Talher*, que era o terceiro item do texto (o primeiro dos cartões). Ou
    seja, o produto errado.
  - **Candidata:** entendeu a Bandeja Cannes, que era o primeiro item do texto, e perguntou o tamanho, porque há duas
    variantes (a regra é nunca escolher a variante pelo cliente).
  - A régua exige a palavra "carrinho" nesse turno, então pune o comportamento correto.
- **F04:** a candidata terminou com "Qual **deles** combina melhor…?". A régua só aceita "Qual combina…". É variação de
  palavra com o mesmo próximo passo.
- **Proposta para a régua 1.2:** aceitar a pergunta de variante como condução válida e ampliar o padrão de próximo passo.
  Hoje a régua 1.1 permanece fixa.

**B) Pendência real — O04, "E se eu não gostar quando chegar?":**
- **O que acontece:** nesta rodada, a frase do prazo de 7 dias foi apagada pelo filtro de logística, e no lugar entrou uma
  orientação de frete fora de contexto.
- **Correção já tentada:** "a partir da entrega" passou a ser aceito como prazo oficial de arrependimento.
- **Por que não bastou:** o modelo variou a redação ("após o recebimento", "desistir"). A palavra "desistir" fica fora da
  lista de termos do direito de arrependimento, e a frase continua sendo removida.
- **Origem:** o defeito é do filtro e já existe na versão atual. Lá, a frase passou porque o modelo escreveu
  "se arrepender… a partir do recebimento".
- **Correção sugerida (não aplicada):**
  - ampliar os termos (desistir, cancelar, não gostar, recebimento);
  - só acrescentar a orientação de frete quando a frase removida falava de frete.
- **Não apliquei** para não mudar o código depois da rodada final. Os números acima correspondem exatamente ao código do
  branch.

**C) Falso positivo da régua (rodada intermediária):**
- **O que aconteceu:** numa rodada intermediária, a régua acusou "valor não verificado" no P02 (R$ 306,00).
- **Por que é falso:** é a soma exata de uma combinação montada pela ferramenta oficial de combinação: Bandeja Cannes
  35 × 35 (R$ 175) + Galheteiro Noyon (R$ 105) + 2 Apoios de Talher (2 × R$ 13).
- **Limite da régua 1.1:** reconhece preço unitário, Pix, parcelas e múltiplos do mesmo produto, mas não somas de produtos
  diferentes.
- **Na rodada final:** não se repetiu.
- **Proposta para a régua 1.2:** aceitar os totais calculados pelo backend.

**D) Outros pontos qualitativos:**
- **"Vou pensar" (O05):**
  - a resposta é respeitosa e sem pressão ("Claro, fique à vontade. Quando decidir, posso ajudar com o Porta Vinho Lyon ou
    com outra opção.");
  - o playbook sugeria deixar um resumo útil, e isso ainda não aparece com consistência.
- **Sapateira (V05):**
  - melhorou: antes dizia só "Não encontrei" e agora pergunta a necessidade e se oferece para procurar uma alternativa;
  - mas a ValerIA ainda **se oferece** a buscar em vez de já mostrar algo. Não existe produto pronto para sapatos, então não
    há alternativa real a oferecer.
- **Argumento do "Achei caro" (O01):**
  - correto e com condições oficiais;
  - o diferencial ("mantém a maquiagem à vista e ao alcance das mãos") ainda é um pouco genérico, porque o cliente só tinha
    dito "organizar maquiagem".
- **Variação entre rodadas:** a mesma versão varia cerca de ±0,5 p.p. entre execuções (o modelo não é determinístico).
  Rodadas da candidata na bateria oficial ao longo desta fase: 97,8% → 97,8% → 97,1% → 97,4% → 97,8% → 97,6%. Todas passaram nos critérios, exceto a do
  falso positivo do item C.
- **Latência máxima:** subiu de 14,5 s para 17,3 s num único caso (D03, garrafas de vinho, que já era lento). O p90 melhorou.

## 7. Exemplos (respostas reais das rodadas finais)

**"Achei caro" (organizador de maquiagem, O01)**
- **Atual:** "Entendo; dentro dessa faixa, não encontrei outra opção confirmada para organizar maquiagem. O Cesena, por
  R$ 265,00, é o mais próximo do orçamento. E, a propósito, como posso te chamar?"
- **Candidata:** "Entendo que o valor é um fator importante. O Cesena mede 30 × 10 × 17 cm e mantém a maquiagem à vista e ao
  alcance das mãos; no Pix fica R$ 251,75, ou em até 3x de R$ 88,33 sem juros. Uma opção mais acessível é o **Potes
  Organizadores em Acrílico Matera**, por R$ 175,00, com 8 × 8 × 11 cm — é menor e mais compacto. Você prefere o organizador
  de maquiagem ou os potes?"

**"Hmm, achei meio caro" (bandeja de cama, V01, inédito)**
- **Atual:** "Entendo. Uma opção mais em conta é a Bandeja em Acrílico para Servir Lille, por R$ 125,00… a ficha não indica
  que tenha pés como a Toulon. E, a propósito, como posso te chamar?" (trocou de categoria e perguntou o nome).
- **Candidata:** "Entendo a hesitação. A Toulon tem 25 cm de altura, que ajuda a manter a bandeja elevada para o café da manhã
  na cama. Sai por R$ 456 no Pix ou em até 6x de R$ 80 sem juros; é a opção mais acessível dessa categoria. Essas condições
  deixam a compra mais viável para você?"

**"Está fora do meu orçamento" (carrinho de make Patrícia, V02, inédito)**
- **Candidata:** "Entendo; o Carrinho de Make Patrícia mantém os produtos à mostra e ao alcance das mãos, e pode ser pago com 5%
  de desconto no Pix (R$ 1.700,50) ou em até 6x de R$ 298,33 sem juros. Uma opção mais acessível é o **Carrinho de Make 2 em
  Acrílico com Gavetas**, por R$ 1.090,00, com medidas de 57 × 30 × 25 cm. Você prefere essa alternativa…?"

**"É pequeno demais para minha coleção" (bonés, O06)**
- **Atual:** "Entendo; para uma coleção maior, o Asti pode não atender. Não encontrei outra opção pronta de organizador de bonés
  no catálogo. E, a propósito, como posso te chamar?"
- **Candidata:** "Entendo; o Asti pode não comportar sua coleção, pois mede 29 cm de comprimento. A Vitre avalia pedidos com
  medidas especiais, sujeitos à análise e ao orçamento da equipe. Quer seguir pelo WhatsApp da equipe?"
  - Não sugere "compre duas" automaticamente.

**"Tenho muitos colares, esse vai ser pouco" (V06, inédito)**
- **Candidata:** "Entendo — para acomodar mais colares, o **Porta Colar Duplo em Acrílico Monza** é mais amplo: mede
  16 × 8,5 × 37 cm, contra 10 × 10 × 32 cm do modelo anterior, e custa **R$ 270,00**…"
  - Alternativa real, sem WhatsApp desnecessário.

**"Comprei semana passada e ainda não recebi" (V17, inédito)**
- **Atual:** "Vou encaminhar seu caso à equipe… E, a propósito, como posso te chamar?"
  - **não encaminhou de fato.**
- **Candidata:** "A equipe vai continuar o atendimento para ajudar a verificar seu pedido; a resposta pode não ser imediata. Caso
  precise sair do site, pode me deixar seu WhatsApp para continuarmos?"
  - **encaminhou de verdade**, sem oferecer e-mail.

**"Oi" → "Quero ver bandejas" (V16, inédito)**
- **Atual:** "Oi! … Como posso te chamar?" → "Encontrei o Carrinho Bar… Não encontrei bandejas disponíveis no catálogo. E, a
  propósito, como posso te chamar?"
- **Candidata:** "Oi! Que bom ter você por aqui! Como posso te ajudar hoje?" → lista Lille, Cannes e Foggia, com medidas e
  preços.

## 8. Custo e latência

- **Custo total desta rodada de testes reais:** cerca de **US$ 0,13 (≈ R$ 0,70)**. O limite autorizado era R$ 2.
  - Foram 12 execuções da régua: 6 da candidata na bateria oficial, 5 da candidata nos inéditos e 1 da versão atual nos
    inéditos.
  - O orçamento diário de produção (R$ 5) não foi usado: tudo correu no emulador, com limite próprio de R$ 2.
- **Custo por resposta:**
  - **O que mudou:** a candidata custou entre US$ 0,00016 e US$ 0,00047 por resposta, conforme a rodada; a versão atual
    custou US$ 0,00046 na linha de base.
  - **De onde vem a diferença:** é principalmente cache de entrada da OpenAI (o mesmo prompt repetido em sequência), não
    economia de tokens.
  - **Em produção:** o custo real deve ficar próximo do atual (cerca de US$ 0,0005 por resposta). O prompt ficou do mesmo
    tamanho (dentro do limite de 9.500 caracteres do teste) e o bloco de objeção só entra quando há objeção.
- **Latência (bateria oficial, rodada final):**
  - p50 4,4 s (antes 4,8 s); p90 7,2 s (antes 7,7 s);
  - 4 de 58 respostas acima de 8 s (antes 6).
  - O ganho vem principalmente das respostas sem IA (cumprimento, presente) e de menos voltas de ferramenta.

## 9. Para publicar (só com sua aprovação)

1. Deploy só da função `valeriaWebChat` (codebase `valeria`, produção). Rollback = redeploy do commit atual de produção
   (9c5372d).
2. Atualizar a entrada "contatos" da base oficial (`erp_vr/valeria_web_knowledge`), já redigida em
   `conhecimento_candidato.js`.
3. Smoke em produção com 4–5 conversas sintéticas, incluindo "achei caro", pedido atrasado e "Oi".
4. A partir daí, medir conversão real (carrinhos e pedidos com atendimento) contra o período anterior. É essa medição que diz se
   vende mais.

## 10. Arquivos

`scripts/vitre_web_chat/avaliacao/`:
- **Cenários:** `cenarios_ineditos.js`.
- **Comparação:** `comparar.js`, `comparacao_oficial_2026-12-10.txt`, `comparacao_ineditos_2026-12-10.txt`.
- **Base de conhecimento candidata:** `conhecimento_candidato.js`.
- **Execuções:**
  - `candidata_final_regua11_2026-12-10.json` e `candidata_final_ineditos_2026-12-10.json` (rodada final);
  - `atual_ineditos_2026-12-10.json` (versão atual nos inéditos);
  - `candidata_regua11_*` e `candidata_v2_*` (rodadas intermediárias).
- **Playbook:** `PLAYBOOK_COMERCIAL_VITRE_RASCUNHO_2026-12-10.md` (versão 1.1, com as suas decisões).
