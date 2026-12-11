# ValerIA — encerramento da Fase 4 e preparação da Fase 5 (2026-12-11)

## 1. Checklist da Fase 4

| Frente | Situação |
|---|---|
| GPT-6 Luna como modelo principal; Terra desativado; R$ 5/dia | ✅ em produção |
| Etapa 2 (régua 1.2), Etapa 3 e Etapa 4 (desempenho) | ✅ publicadas |
| Hotfix do atendimento humano (P0/P1), widget 1.6.0 | ✅ publicado; Shopify carrega 1.6.0 (desktop e mobile) |
| Horário oficial (seg–sex 9h–18h, Brasília) | ✅ cadastrado e validado (dentro e fora do horário) |
| Etapa 5 — efetividade comercial | ✅ publicada no painel E-commerce (dados reais já coletados + demonstração sintética) |
| Etapa 6 — oportunidades comerciais | ✅ publicada na Central, **modo demonstração** (conversas fictícias) |
| Etapa 7 — conhecimento supervisionado | ✅ publicada na Central, **modo demonstração**, coleção isolada |
| Correção de backlog: cartões coerentes com o texto | ✅ publicada |
| Continuidade site → WhatsApp (P2) | ⏸ pronta e testada, **desligada** — depende da Meta e da política |
| Captura voluntária de contatos (P3) | ⏸ estrutura e testes prontos, **desligada** — depende da política |
| Recuperação comercial (P4) | ⏸ planejador e testes prontos, **sem envio** — depende da política, da Meta e da Yever |
| Política de privacidade consolidada | ⏸ proposta final pronta, **não publicada** — depende da sua aprovação/revisão jurídica |
| Exclusão automática por prazo | ⏸ simulação pronta (nada apagado) — depende de aprovação |
| Etapas 6/7 com conversas reais | ⏸ depende da política aprovada |

**A Fase 4 pode ser encerrada como “operacional”** com tudo que não depende de terceiros publicado. Os itens ⏸ passam para a Fase 5 como ativações condicionadas a aprovação.

### Backlog remanescente (baixo impacto)
- Ordem dos cartões quando a peça não tem nome próprio (ex.: “Porta Toalha de Lavabo”): o cartão pode não seguir a ordem do texto.
- Respostas longas (> 450 caracteres) em listas de 3 produtos.
- Primeira busca ampla lenta (8–9 s no p50 das listas) e picos da OpenAI.
- Teste E2E 26 (limite de sessões por IP) é intermitente por depender da janela de tempo.
- Variante citada sem o preço correspondente (não reproduzida nesta rodada; manter observação).

## 2. Incentivos comerciais (cupons) — planejamento técnico e funcional

Nada é criado, ativado ou alterado nesta rodada. A ValerIA **nunca** inventa desconto, cupom, prazo ou condição: o guard de saída já bloqueia
valores e descontos não verificados, e a base de conhecimento recusa condição comercial.

**Modelo de regra autorizada** (criada só pelo Master, fora da ValerIA):
- `id`, `tipo` (primeira compra · recuperação de carrinho · campanha específica), texto oficial, código do cupom **criado na Shopify/Yever pela equipe**.
- Validade (início/fim), limite de uso total e por cliente, valor mínimo do pedido, produtos/coleções elegíveis.
- **Margem:** desconto máximo por produto calculado a partir do custo (ERP) — a regra é recusada se algum produto elegível ficar abaixo da margem mínima definida.
- **Prevenção de abuso:** uso único por contato/pedido, nunca exibido no chat aberto (só para quem pediu e consentiu), sem combinação com outros cupons, auditoria de quem criou e quando.

**Como a ValerIA usaria:** só oferece uma regra **vigente** cujo `id` exista na lista autorizada (a P3 já recusa condição não autorizada e a P4 só anexa
`incentivoAutorizadoId` existente). A mensuração separa cupom oferecido, usado e venda confirmada.

## 3. Roadmap da Fase 5 — Operação Omnichannel da ValerIA

Princípio: **um cérebro, várias marcas e canais**; reaproveitar o ERP (Atendimentos, CRM, Central, painel E-commerce). Nenhuma reconstrução, nenhum sistema paralelo.

| Ordem | Entrega | Depende de |
|---|---|---|
| 5.1 | Aprovar a política consolidada e publicá-la | **Você** (e revisão jurídica) |
| 5.2 | Ligar a continuidade site → WhatsApp Vitre (código, vínculo, resumo em Atendimentos) | 5.1 + **Meta** (App Review/permissões do número 0970 e webhook de produção) |
| 5.3 | WhatsApp Vitre com a mesma ValerIA (conhecimento Vitre) e atendimento humano integrado | **Meta** |
| 5.4 | Captura voluntária de contatos (WhatsApp primeiro) + lead no CRM existente | 5.1 |
| 5.5 | Recuperação: retomada no site → WhatsApp com consentimento → e-mail nativo da Yever (sem duplicar) | 5.1 + **Meta** + **Yever** (credenciais e webhooks de pedido/pagamento) |
| 5.6 | Venda confirmada e faturamento atribuído no painel (Etapa 5, camada 4) | **Yever** |
| 5.7 | Etapas 6/7 com conversas reais (oportunidades e propostas) | 5.1 |
| 5.8 | WhatsApp VR Marcas (número 6787) com conhecimento VR Marcas; código `VM-` | **Meta** + 5.1 |
| 5.9 | Atendimento no site da VR Marcas (sem substituir o site institucional) | 5.8 + sua aprovação do escopo |
| 5.10 | Incentivos autorizados (regras da seção 2) | Sua definição de regras e margens |
| 5.11 | Exclusão automática por prazo | 5.1 + sua aprovação específica |

### Dependências reais de terceiros
- **Meta:** App Review/permissões e webhook de produção dos números da Vitre (0970) e da VR Marcas (6787). Sem isso, a continuidade
  e o atendimento pelo WhatsApp seguem só como “abrir o WhatsApp com mensagem pronta”.
- **Yever:** credenciais e webhooks (pedido, pagamento, carrinho abandonado). Sem isso, não há venda confirmada, faturamento atribuído
  nem coordenação com o e-mail nativo de recuperação.
- **Privacidade:** aprovação da política consolidada antes de qualquer nova finalidade com dados reais.
