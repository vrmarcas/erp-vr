# Fase 5 da ValerIA — prontidão para piloto (2026-12-12)

Branch de integração: `feat/valeria-fase5-prontidao-piloto` (a partir do master `8f7925f`). **Nada foi publicado, ligado ou enviado**; produção, App Review, Yever, ChatVolt e cupons ficaram como estavam. Tudo com dados sintéticos/emulador.

## Os 11 passos
| Passo | Já existia | Implementado nesta rodada | Prova | Falta para ativar |
|---|---|---|---|---|
| 5.1 Política | Rascunho consolidado + complemento (não publicado) | Trava: sem `contactPolicyVersion` a captura não liga e o `/status` não a anuncia | `p3_contato_crm.test.ts`; E2E | Sua aprovação/revisão jurídica, publicação e informar a versão |
| 5.2 Site → WhatsApp | `transferencia_canais.ts` (códigos VT-/VM-, TTL, uso único) | `transferencia_whatsapp.ts`: vínculo por código, fila da equipe, assumir e responder (provedor simulado) | `web_transferencia_whatsapp_simulado.test.ts` (16) | Webhook da Meta chamando `processarMensagemRecebida` (só existe na branch do canal Meta) + App Review do 0970 |
| 5.3 WhatsApp Vitre + humano | Canal Meta só na branch `fix/meta-handoff-credencial-propria` (162 commits fora do master) | Portado só o pedido de humano com `VALERIA_HANDOFF_SECRET` (fallback legado de transição); plano de merge em blocos | `human_handoff_credencial_propria.test.ts` (3) | Merge do canal Meta (cherry-pick em blocos, conflitos listados no doc), Meta |
| 5.4 Contato voluntário | Formulário, `/contato`, CRM, dedupe | Validado no navegador (Emulator); trava de status; roteiro `fase5_demo_contato.js` | E2E "P3" + tela | Mesmo do 5.1 |
| 5.5 Recuperação | Planejador puro (`enviar:false`) | `recuperacao_executor.ts`: dedupe, reconferência de pago, frequência, opt-out, Yever nativa sem e-mail próprio, canais externos recusados | `recuperacao_executor.test.ts` (23) | Ledger no Firestore + aviso no widget (retomada no site), política, Meta e Yever para canais externos |
| 5.6 Venda confirmada | Webhook, API, atribuição (funções puras) | Cenários completos do handler real com Yever simulada; correção: faturamento atribuído não inclui o frete | `yever_homologacao_cenarios.test.ts` (28), `yever_atribuicao_casos.test.ts` (15) | Webhook e credencial da Yever em produção e a prova de que `_valeria` sobrevive ao checkout |
| 5.7 Etapas 6/7 | Modo demonstração, fila de propostas | Limiar mínimo (3), proposta só vira base após revisão + autorização, nada escreve a base oficial | `central_5_7_homologacao.test.ts` (22) | Política (para conversas reais), sua autorização |
| 5.8 WhatsApp VR Marcas | Código `VM-` no módulo | Separação Vitre 0970 × VR 6787 testada nos dois sentidos | mesmo teste do 5.2 | Meta (6787) + front da VR emitindo `VM-` |
| 5.9 Site VR Marcas | Plugin `vr-comercial` | Só dependências e ponto de integração registrados | doc Meta | Escopo aprovado por você; 5.8 |
| 5.10 Incentivos | Simulador (demo) + núcleo financeiro | Canal, vigência (±1 ms), acúmulo com PRIMEIRA10, margem com pedido único; aprovação bloqueada por dado faltante | `incentivos_homologacao.test.ts` (27) | Custo de embalagem (Actos), margem mínima, sua aprovação, integração com o carrinho |
| 5.11 Exclusão automática | Simulação | Relatório do primeiro corte por regra (R1–R7) com protegidos; exclusão recusa sempre | `retencao_relatorio.test.ts` (12) | Definir as fontes de `protecoes`, sua aprovação específica, política |

## Ativação, teste rápido e desligamento (por frente)
| Frente | Ativar | Teste rápido após o deploy | Desligar |
|---|---|---|---|
| Contato 5.1/5.4 | `contactPolicyVersion` + `features.contactCapture:true` em `erp_vr/valeria_web_config` | `/status` mostra `contactCapture:true`; enviar contato interno; lead "ValerIA — site" no CRM | `features.contactCapture:false` |
| Site→WhatsApp 5.2/5.8 | `features.transferCode:true` + webhook Meta ligado | Código VT- no site → mensagem no número interno → vínculo em Atendimentos | `features.transferCode:false` |
| Yever 5.6 | `erp_vr/valeria_yever_config.flags.yeverEvents` e `paymentReconciliation`; `attributionItem` só após a prova | Pedido de teste → estado no painel como "verificado" | `yeverEvents:false` (204 e nada gravado) |
| Recuperação 5.5 | `recuperacao.siteResume:true` (externos ficam `false`) | Visitante com carrinho volta e vê a retomada; pedido pago não recebe nada | `recuperacao.siteResume:false` |
| Central/Incentivos/Retenção 5.7/5.10/5.11 | Constantes `ANALISE_CONVERSAS_REAIS_ATIVA` e `EXCLUSAO_AUTOMATICA_ATIVA` (código, `false`) | Demonstração na Central; relatório de retenção | Permanecem `false`; incentivos só no modo demonstração |

Detalhes e roteiros em `FASE5_PILOTO_*_2026-12-12.md` (Contato, Meta, Yever, Central).

## Ordem proposta dos pilotos (pelas dependências reais)
1. **Incentivos + Central (5.10/5.7)**, só demonstração: não dependem de terceiros; destravam com custo das caixas e margem mínima.
2. **Contato voluntário (5.4)** com contatos internos: depende só da política publicada.
3. **Retomada no site (5.5, 1ª etapa)**: falta o ledger no Firestore e o aviso no widget; sem canal externo.
4. **Yever eventos e pagamento confirmado (5.6)**, com atribuição desligada; depois a prova do `_valeria` libera a atribuição.
5. **WhatsApp Vitre 0970 (5.2/5.3)**: depende do merge do canal Meta e da Meta; só números internos.
6. **WhatsApp VR 6787 (5.8)** e **site VR (5.9)**.
7. **Exclusão automática (5.11)**: por último, com sua aprovação específica.

## Pendências por responsável
- **Você:** aprovar e publicar a política; informar a versão; margem mínima; escopo do 5.9; aprovar incentivos e exclusão; confirmar SKUs pendentes.
- **Meta:** permissões/App Review e webhook de produção dos números 0970 e 6787; templates.
- **Yever:** prova da propriedade `_valeria` (ou outro identificador); webhooks e credenciais de pedido/pagamento/carrinho; SKU no relatório de Pedidos.
- **Fornecedor de embalagens (Actos):** cotação das 29 caixas.
- **Engenharia (próxima rodada):** merge do canal Meta; ledger e aviso da retomada; fontes de `protecoes`; vincular `VALERIA_HANDOFF_SECRET` e remover o fallback legado.
