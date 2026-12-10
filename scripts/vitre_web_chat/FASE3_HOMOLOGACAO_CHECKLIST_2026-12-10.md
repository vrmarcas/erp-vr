# Fase 3 — checklist de homologação (para validação do Master)

Ambiente: ERP de produção (https://erp-vrmarcas.web.app) com o seu login **Master**, e a loja vitredecor.com.
Marque cada item. Se algo divergir do "esperado", anote o passo e o horário.

## A. Já publicado — validar no ERP (perfil Master)

### A1. IA do CRM (servidor, GPT-6 Luna)
1. Menu **Comercial › CRM** → aba **🔄 Reativação** (ou **✨ Leads Novos**).
2. Clique em um contato → botão **🤖 IA: Gerar Msg**.
- [ ] Aparece uma sugestão de mensagem curta, em português, com o nome e a cidade do contato.
- [ ] Em **Config** não existe mais campo de chave de IA (o card diz que roda no servidor).
- [ ] (Opcional) Um usuário **Comercial** também consegue gerar; um de **Produção** não vê o CRM.

### A2. Painel "ValerIA — E-commerce Vitre"
1. Menu **Comercial › 🛍️ ValerIA — E-commerce Vitre** → **Atualizar** (últimos 30 dias).
- [ ] Visão geral com conversas reais, custo de IA, tempo médio de resposta e % de respostas sem IA.
- [ ] Tabela **Uso por modelo de IA** mostrando `gpt-6-luna`.
- [ ] Seção **Vendas (Yever)** inteira como **"Aguardando integração"** (nenhum zero falso).
- [ ] Integrações: Yever "Aguardando integração"; OpenAI com o consumo de hoje e o limite R$ 5.

### A3. "ValerIA — Modelos de IA"
1. Menu **Comercial › 🧠 ValerIA — Modelos de IA**.
- [ ] Modelo ativo **gpt-6-luna**; o Terra aparece **desabilitado** ("bloqueado até validação comparativa").
- [ ] Critérios de escalonamento e modelo complementar marcados **INATIVO**.
- [ ] Orçamento mostra **R$ 5** com teto R$ 5.
- [ ] (Opcional) Tentar salvar orçamento 6 → mensagem de recusa; salvar sem motivo → recusa. Não é preciso salvar nada.

### A4. Central de Inteligência (MODO DEMONSTRAÇÃO)
1. Menu **Comercial › 💡 Central de Inteligência [DEMO]**.
- [ ] Faixa e título **MODO DEMONSTRAÇÃO**; 8 categorias; 23 oportunidades sintéticas.
- [ ] Filtros por categoria e status funcionam.
- [ ] Altere prioridade/status/responsável/prazo de uma oportunidade → **Salvar** → "✓ salvo".
- [ ] **Criar tarefa (demo)** → a oportunidade mostra "✓ tarefa de demonstração".
- [ ] Menu **Tarefas**: a tarefa aparece **só** no bloco tracejado "Central de Inteligência — MODO DEMONSTRAÇÃO";
      o contador de tarefas e os KPIs **não mudam**; o **Funil Comercial** do CRM **não** ganha nenhum card.
- [ ] Rodapé: histórico administrativo (4 situações), retenção **INATIVA** e o texto da política (rascunho).

## B. Já publicado — validar na loja (vitredecor.com)
- [ ] **Contato**: no chat, escreva "existe algum contato para tirar dúvidas?" → botão **Falar com a Vitre no WhatsApp**
      (abre o número oficial com mensagem pronta, nada é enviado sozinho) e a ValerIA continua respondendo.
- [ ] **Pedido de pessoa**: "quero falar com uma vendedora" → WhatsApp + opção "pode ser por aqui" (só encaminha se você escrever isso).
- [ ] **Continuidade**: "Quero algo para organizar maquiagem" → "Qual desses é o maior?" → "E o mais barato?" → "E aquele primeiro?".
- [ ] **Cartões**: "Qual desses você recomenda?" não mostra cartão solto; "O que combina com ele?" mostra o selo **Sugestão complementar**.
- [ ] **Celular**: repetir um dos fluxos no celular (layout, botão do carrinho, checkout inalterados).
- Ao final, use **⋯ › Apagar esta conversa** para não deixar conversas de validação.

## C. Pronto, DESLIGADO — validar quando aprovar (nada é ativado sem você)
| Item | Onde está | Como será validado |
|---|---|---|
| Lembrete de retomada (versão final) | branch `feat/valeria-retomada-jornada` (widget 1.6.1) | demonstração local; depois liga `journeyResume` só para teste |
| Retenção automática | branch `feat/valeria-fase3-conclusao` (executor + índice) | relatório em **simulação** sobre os dados reais (sem apagar) antes de qualquer execução |
| Central com dados reais | mesmo branch (`ANALISE_REAL_HABILITADA=false`) | primeira execução incremental só gera agregados; você valida a Central antes de ampliar |
| Integração Yever | branch `feat/valeria-yever-revisao-doc` | token + webhook em homologação, conforme procedimento enviado |

## D. Aprovações que liberam os itens da seção C
- [ ] Política de privacidade consolidada (documento único enviado).
- [ ] Respostas da Yever (token, preservação de atributos, testes sem pagamento, fuso/unidade/reembolso parcial).
- [ ] Meta: conclusão do App Review e validação de mensagem real pela API (não bloqueia nada acima).
