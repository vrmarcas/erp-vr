# ValerIA — relatório da operação noturna (2026-12-11)

## 1. O que foi implementado
- **Horário oficial:** segunda a sexta, das 9h às 18h, no horário de Brasília. Cadastrado em produção com a sua autorização. Ganhou testes de fronteira: 8h59, 9h, 17h59, 18h e fim de semana.
- **Etapa 5 — efetividade comercial:** foi para o painel “ValerIA — E-commerce Vitre” e reaproveita os eventos que já existem, sem coleta nova.
  - Quatro camadas separadas: o que a ValerIA **apresentou**, o que o visitante **fez**, sinais de **intenção** e **venda confirmada**.
  - A venda confirmada só aparece com pagamento confirmado e vínculo verificável. Hoje ela aparece como “Aguardando integração”, nunca como zero.
  - Também mostra custo por atendimento, custo por recomendação aceita e efetividade por tipo de recomendação: principal, proposta, combo, complemento e opção superior.
  - O botão “Ver demonstração (sintética)” mostra o painel com 40 conversas fictícias.
- **Etapa 6 — oportunidades comerciais:** 8 frentes na Central:
  - produtos inexistentes;
  - necessidades não atendidas;
  - fichas sem o dado;
  - objeções comerciais;
  - recomendações inadequadas;
  - atendimento;
  - desenvolvimento de produtos;
  - e-commerce.

  Cada item traz evidência fictícia, frequência (conversas e %), prioridade, confiança e ação recomendada. O aviso “oportunidade ≠ venda perdida” aparece em todos os itens.
- **Etapa 7 — fila supervisionada:** cada proposta passa por oportunidade → evidência → rascunho com fonte oficial → teste determinístico, sem custo → autorização para publicação futura. Também é possível rejeitar com motivo.
  - Cada edição gera uma versão, e qualquer versão anterior pode ser restaurada.
  - Tudo fica numa coleção isolada de demonstração. A base oficial nunca é alterada.
- **Continuidade site → WhatsApp (P2), desligada:**
  - O código identifica a marca: `VT-` para a Vitre e `VM-` para a VR Marcas.
  - Mensagem reentregue pelo webhook não cria um segundo vínculo.
  - Código de outra marca ou já usado por outro contato não é associado.
  - Quem errar 5 códigos em 24 h fica bloqueado.
  - Na página de Atendimentos foi criado o bloco “Continuidade entre canais”, que só aparece quando existe vínculo real.
- **Captura voluntária de contatos (P3), desligada:**
  - Opções: receber a seleção pelo WhatsApp, pedir retorno, receber o link do carrinho, receber uma condição autorizada.
  - O contato é oferecido uma única vez e nunca depois de recusa.
  - Validação de WhatsApp e e-mail.
  - A autorização de campanhas é separada do pedido de atendimento e começa desmarcada.
  - Monta o lead no formato do CRM existente.
- **Recuperação comercial (P4):** só calcula a ação recomendada, sem enviar nada.
  - Identifica a etapa do abandono e nunca recupera pedido pago.
  - O e-mail fica com a recuperação nativa da Yever, sem duplicar.
  - WhatsApp só com consentimento; o pedido para não receber mensagens é respeitado.
  - Intervalo mínimo entre tentativas e uma tentativa por canal; a mensuração separa tentativa de recuperação.
- **Política de privacidade:** proposta final consolidada, **não publicada**, em `POLITICA_PRIVACIDADE_PROPOSTA_FINAL_2026-12-11.txt`. A simulação de retenção agora cobre as novas coleções.
- **Incentivos e roadmap da Fase 5:** estão em `FASE4_ENCERRAMENTO_E_FASE5_ROADMAP_2026-12-11.md`.

## 2. Publicado em produção (master, sempre avançado sem merge, deploy isolado)
| Commit | O quê |
|---|---|
| (config) | horário oficial `teamHours` |
| ab6e868 | Etapas 6/7 na Central (função `valeriaInteligencia` + Hosting) |
| a92d06a | Etapa 5 (função `valeriaEcommerceMetrics` + Hosting) |
| e8457e3 | Cartões coerentes com o texto + bloco de continuidade em Atendimentos (função `valeriaWebChat` + Hosting) |
| 8d07c8f | Correção da regressão encontrada no teste em produção (função `valeriaWebChat`) |
| 16c9975 | Política consolidada e simulação de retenção na Central (função `valeriaInteligencia`) |

Rollback: cada deploy é isolado. Para voltar, basta republicar o commit anterior; o widget continua 1.6.0.

## 3. Validado em homologação (ERP local, emulador isolado, Master sintético)
- Central: as 8 frentes e os filtros funcionam.
- Fluxo completo da Etapa 7 na tela:
  - o texto ruim foi reprovado no teste e o bom foi aprovado;
  - autorizar, reverter para a versão 1 e consultar o histórico funcionaram.
- Painel E-commerce: a seção da Etapa 5 funciona com os dados reais do emulador e com a demonstração.

## 4. Correções
- **Cartões × texto (lavabo):** cartão de peça que o texto não cita pelo nome sai da resposta.
  - O smoke em produção mostrou que a primeira versão removia o “Porta Toalha de Lavabo”, que não tem nome próprio no título. Foi corrigido e republicado.
  - Smoke final: 3 peças citadas e 3 cartões.
- **E2E:** a lista de recursos padrão agora inclui `transferCode` desligado. O critério não foi afrouxado.

## 5. Testes
- Suíte completa de `functions-valeria`, em emulador limpo: **1427 de 1428**. A única falha é a de paridade da VR Marcas, que já falhava antes.
- E2E do chat: **69 de 69**. O teste 26, de limite por IP, falhou uma vez e passou na repetição; é intermitente porque depende da janela de tempo.
- Testes novos desta rodada:
  - Etapas 6/7: 21;
  - Etapa 5: 6;
  - continuidade: 5 mais os 6 existentes;
  - P3/P4/retenção: 11;
  - cartões: 4;
  - horário: 2.
- As releases do Hosting rodaram todos os testes do ERP e conferiram a produção contra o commit.

## 6. Desempenho
- Nenhuma mudança de desempenho nesta rodada; a prioridade foi a correção comercial.
- Medido no smoke em produção, só com a chave de teste:
  - listas de produtos levaram de 5,3 a 9,6 s;
  - respostas sem IA (pedido de atendimento) levaram de 1,8 a 3,8 s.

## 7. Custos
- Cerca de 11 respostas reais da Luna nos testes em produção, todas com a chave de teste: estimativa ≈ US$ 0,01 (≈ R$ 0,07).
- Bem abaixo dos R$ 2 autorizados. Nenhuma ferramenta ou serviço novo.

## 8. Onde validar
- ERP → **Central de Inteligência** (tag DEMO): seções “Oportunidades comerciais (Etapa 6)” e “Melhoria supervisionada do conhecimento (Etapa 7)”.
- ERP → **ValerIA — E-commerce Vitre**: seção “Efetividade comercial da ValerIA (Etapa 5)” e o botão “Ver demonstração (sintética)”.
- Loja: vitredecor.com → chat → “…” → “Falar com a equipe” / “Iniciar nova conversa”.

## 9 a 13
Estão no checklist e no roadmap de `FASE4_ENCERRAMENTO_E_FASE5_ROADMAP_2026-12-11.md`, resumidos na mensagem final.
