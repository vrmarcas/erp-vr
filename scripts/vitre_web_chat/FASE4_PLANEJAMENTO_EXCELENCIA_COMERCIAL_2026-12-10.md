# Fase 4 — Excelência Comercial e Melhoria Contínua da ValerIA (planejamento)

Premissas: GPT-6 Luna como modelo principal · Terra desativado · orçamento atual (R$ 5/dia) · caminhos determinísticos
primeiro · **nenhum módulo, agente ou ferramenta redundante** · nada publicado nem tratamento real ativado nesta rodada.

## O que já existe e será reaproveitado
| Ativo | Onde | Uso na Fase 4 |
|---|---|---|
| Central de Inteligência (dúvidas, objeções, produtos procurados, falhas, oportunidades com prioridade/status/tarefa) | `inteligencia/*`, página Master | painel único de evolução comercial; fila de melhorias |
| Processamento incremental (desligado) | `processamento_incremental.ts` | alimentar a Central com dados reais após a política |
| Conhecimento oficial curado + recuperação seletiva | `store_knowledge.ts`, `conhecimento_admin.js` | playbook, argumentos e respostas a objeções aprovadas |
| Intenções determinísticas (contato, carrinho, parcelas, presente, "o mais barato") | `fast_intents.ts`, `pre_intents.ts`, `contact_intent.ts` | mais caminhos sem IA para perguntas recorrentes |
| Estado comercial da conversa (orçamento, quantidade, presente, nome, últimos produtos) | `conversation_context.ts` | qualificação leve de necessidades |
| Complementos, opção superior, combinações (regras do catálogo) | `commerce.ts`, `vitre_web_tools.ts` | cross/upsell contextualizados |
| Guardas comerciais (preço, medida, desconto, logística, promessa de botão, cartões coerentes) | `commercial_output_guard.ts`, `button_promise.ts` | qualidade e segurança das respostas |
| Eventos do funil (recomendação → clique → carrinho → checkout) + painel E-commerce | `metricas_core.ts`, painel | medir efetividade das recomendações |
| Bateria real de cenários e comparativo de modelos | `luna_real_tests.js`, `comparativo_modelos_tests.js` | **suíte de avaliação comercial** (mesmos cenários antes/depois) |
| Tela de modelos (Master) | `model_admin_callable.ts` | controle de esforço/orçamento já existente |

## Etapas

### Etapa 0 — Régua de qualidade comercial (base de tudo)
- Transformar a bateria real atual em uma **suíte de avaliação comercial** fixa (~40 cenários: descoberta, presente,
  comparação, objeção de preço/frete/prazo, personalização, pós-venda, contato, fechamento).
- Critérios objetivos por cenário (verificados por regra): produto real citado, preço/medida corretos, uma pergunta por
  vez, próximo passo claro, sem encaminhamento indevido, sem e-mail não pedido, cartões coerentes, tempo e custo.
- Revisão humana por amostragem (você ou a equipe) nos critérios subjetivos (tom premium, naturalidade).
- Custo estimado por rodada: ~US$ 0,02 (Luna). **Independe da Meta e da Yever.**

### Etapa 1 — Playbook comercial, argumentação e objeções (frentes 1, 2, 3)
- Workshop curto com a Vitre para registrar: posicionamento premium, diferenciais por categoria (material, espessura,
  acabamento, produção artesanal, prazos), argumentos aprovados e respostas a objeções (preço, frete, prazo, tamanho,
  qualidade, "vou pensar").
- Tudo entra como **conhecimento oficial curado** (já existente), versionado e aprovado pelo Master — nada de prompt solto.
- Objeções já detectadas pela Central viram gatilhos: quando a objeção é reconhecida, o contexto recebe o argumento
  aprovado (mesma técnica de "informações oficiais confirmadas"), sem chamada extra.
- **Independe da Meta e da Yever.**

### Etapa 2 — Necessidades e recomendações personalizadas (frentes 4, 5)
- Qualificação leve no estado já existente: ambiente/uso, medida disponível, quantidade, ocasião, faixa de valor —
  uma pergunta por vez e só quando muda a recomendação.
- Recomendação ordenada por aderência verificável (uso declarado × ficha do produto × orçamento), usando as buscas atuais.
- **Independe da Meta e da Yever.**

### Etapa 3 — Cross/upsell e condução ao fechamento (frentes 6, 7)
- Ajustar as regras atuais de complemento/opção superior com os dados de aceite ("Agora não" × adição) do painel.
- Sinais de fechamento determinísticos (produto escolhido, dúvida resolvida) → próximo passo claro: carrinho, Pix/parcelas
  oficiais, checkout — sem urgência artificial e sem cupons.
- **Independe da Meta e da Yever** (a confirmação de venda depende da Yever, ver Etapa 5).

### Etapa 4 — Qualidade e continuidade (frente 8)
- Regressões a partir das falhas apontadas pela Central (respostas lentas, guarda acionada, encaminhamento indevido).
- Próximo ganho de latência sem custo: gravações finais em paralelo restantes e menos leituras por mensagem.
- **Independe da Meta e da Yever.**

### Etapa 5 — Efetividade e oportunidades perdidas (frentes 9, 10)
- Sem Yever (já disponível): efetividade por **clique no cartão → adição ao carrinho → clique em finalizar** por tipo de
  recomendação; oportunidade perdida = intenção comercial sem recomendação, produto fora do catálogo, objeção não
  resolvida, conversa abandonada após pergunta de preço/frete.
- Com Yever (depois da integração): conversão confirmada, receita assistida e recuperação comprovada.
- Dados reais na Central **dependem da aprovação da política**; a parte financeira **depende da Yever**.

### Etapa 6 — Base de conhecimento supervisionada (frente 11)
- A Central gera "lacunas de conhecimento" (dúvidas sem resposta oficial, respostas corrigidas pela guarda).
- O Master aprova/edita o texto sugerido no ERP → entra no conhecimento curado com versão e autor.
- A ValerIA nunca aprende sozinha: toda mudança é revisada. **Independe da Meta e da Yever** (com dados reais após a política).

### Etapa 7 — Demandas não previstas (frente 12)
- Conversas que nenhuma regra classificou formam uma fila "não classificadas".
- Rotina noturna em lote: remove dados pessoais, agrupa e usa o **Luna** para sugerir rótulos novos (sem texto do
  cliente na saída); o Master aprova → o rótulo entra no vocabulário determinístico.
- Teto de custo dentro do orçamento atual (ex.: até R$ 0,30/noite do envelope de R$ 5).
- **Depende da aprovação da política** (processa conversas reais); independe da Meta e da Yever.

## Ordem sugerida e dependências
| Ordem | Etapa | Meta | Yever | Política |
|---|---|---|---|---|
| 1 | 0 — Régua de qualidade | não | não | não (sintético/cenários) |
| 2 | 1 — Playbook e objeções | não | não | não |
| 3 | 2 — Necessidades e recomendações | não | não | não |
| 4 | 3 — Cross/upsell e fechamento | não | parcial (venda) | não |
| 5 | 4 — Qualidade e continuidade | não | não | não |
| 6 | 6 — Conhecimento supervisionado | não | não | para dados reais |
| 7 | 5 — Efetividade e oportunidades perdidas | não | sim (financeiro) | sim |
| 8 | 7 — Demandas não previstas | não | não | sim |
Meta: só influencia quando as melhorias forem levadas ao cérebro do WhatsApp (mesmo núcleo, depois do App Review).

## Como saberemos que deu certo (indicadores)
- Suíte comercial: % de critérios atendidos por cenário (meta ≥ 90%), sem regressão entre versões.
- Funil do chat: taxa recomendação → adição ao carrinho e → clique em finalizar (painel atual).
- Encaminhamentos indevidos e respostas corrigidas pela guarda (Central).
- Custo médio por conversa e p90 de tempo de resposta (painel/tela de modelos) dentro do orçamento.

## Primeira entrega proposta (quando autorizar)
Etapa 0 + rascunho do playbook (Etapa 1) para sua revisão — sem publicação e sem dados reais.
