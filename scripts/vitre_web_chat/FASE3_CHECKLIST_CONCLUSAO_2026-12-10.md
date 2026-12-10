# ValerIA — Fase 3: checklist de conclusão (10/12/2026)

Modelo: GPT-6 Luna (principal) · Terra desativado · orçamento R$ 5/dia · App Review da Meta preservado · Yever desativada.

## ✅ Operacional (publicado em produção)
- [x] Chat comercial no GPT-6 Luna, configuração explícita, controle de custo com cache.
- [x] Carrinho (botão oficial), checkout Yever publicado (inalterado).
- [x] "Tem opções semelhantes?" resolvido no chat.
- [x] Continuidade de contexto ("o mais barato", "aquele primeiro", diferenças) e troca sem encaminhamento indevido.
- [x] Otimização de latência (média −22%, p90 −35%, custo −35%) + medição por etapa.
- [x] Cartões coerentes com o texto + selo "Sugestão" (widget 1.5.9 no tema).
- [x] **Contato pelo WhatsApp oficial** sem IA e sem tirar a ValerIA da conversa (publicado hoje, master 9c5372d).
- [x] Cérebro Meta de homologação no Luna (App Review preservado).

## 🟡 Precisa somente da sua validação (com perfil Master, já publicado)
- [ ] IA do CRM — CRM › aba Reativação ou Leads Novos › contato › "🤖 IA: Gerar Msg".
- [ ] Painel — Comercial › "🛍️ ValerIA — E-commerce Vitre".
- [ ] Modelos — Comercial › "🧠 ValerIA — Modelos de IA".
- [ ] Central de Inteligência (demonstração) — Comercial › "💡 Central de Inteligência [DEMO]" e bloco em Tarefas.
- [ ] Lembrete de retomada (versão final, discreta, sem nome/produto) — homologação local; branch `feat/valeria-retomada-jornada`.

## 🔐 Depende da aprovação da política de privacidade
- [ ] Publicar a política consolidada (texto integral enviado; prazos só após a retenção ativa).
- [ ] Ativar a retenção automática — executor pronto e testado no emulador (branch `feat/valeria-fase3-conclusao`), não agendado.
- [ ] Ativar a Central com conversas reais — processamento incremental pronto, trava `ANALISE_REAL_HABILITADA=false`.
- [ ] Ativar a retomada da jornada no site (`features.journeyResume`).
- [ ] Ativar a integração Yever em produção (seção Yever da política).

## 🟠 Depende exclusivamente da Yever
- [ ] Permissões do token (só leitura de pedidos/carrinhos?).
- [ ] Preservação de propriedades de item (`_valeria`) e atributos do carrinho Shopify no pedido → atribuição comprovada.
- [ ] Identificador próprio na URL do checkout sem afetar UTMs.
- [ ] Forma de testar sem pagamento real (não há sandbox).
- [ ] Fuso de `created_at`, unidade dos valores, reembolso parcial, `checkout_url` = link de recuperação?, token do webhook fixo?
- Pronto do nosso lado: parser/estado/dedupe por `event_id`, upsert por `reference`, funil (confirmada / pendente / abandonado /
  recuperada ValerIA / outro canal / sem origem / pagamento tardio / estornos), GA desativado, conciliação diária
  (branch `feat/valeria-yever-revisao-doc`, 51 testes).
- Antes de conectar eventos reais na homologação: secrets dedicados com acesso só da conta de serviço do webhook; flags
  desligadas exceto `yeverEvents`; dados pessoais descartados no recebimento (testado); retenção dos pedidos definida;
  revisão do isolamento homolog × produção (fingerprint do App Review inalterado).

## 🔵 Depende exclusivamente da Meta
- [ ] Conclusão do App Review (solicitação em andamento — não alterada).
- [ ] Validação completa de envio e resposta pelo WhatsApp oficial (API) com mensagem real autorizada.
- Observação: o botão de WhatsApp do site (link oficial `wa.me`) já funciona e não depende da Meta.

## Pendências internas (sem dependência externa)
- [ ] Portar o código Yever da Fase 3 para o master atual antes da homologação com eventos reais.
- [ ] Índice composto do Firestore (`atendimentos`: channel + updatedAt) antes de ativar a retenção em produção.
- [ ] Atualizar o roteador Responses (Terra) no `valeriaWebChat` só quando houver decisão de usar o Terra.
