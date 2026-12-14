# Fase 5B (5.11) — Fontes de proteção da retenção

Data: 2026-12-14. Escopo: SIMULAÇÃO (dry-run) com dados fictícios. Nada é apagado, nada é agendado, análise de conversas reais continua DESLIGADA
(`EXCLUSAO_AUTOMATICA_ATIVA`, `AGENDAMENTO_RETENCAO_ATIVO`, `ANALISE_CONVERSAS_REAIS_ATIVA` = `false` no código; testes garantem).

Código: `functions-valeria/src/inteligencia/retencao_protecao.ts` (regras de proteção) + `retencao_relatorio.ts` (relatório).
Testes: `src/__tests__/retencao_protecao_fontes.test.ts` e `retencao_relatorio.test.ts`.

## Resultado por registro

Cada registro sai em UMA situação, sempre com id da regra de retenção (R*), motivo e, quando couber, ids das regras de proteção (P*) ou de pendência (I*):

| Situação | Significado |
|---|---|
| primeiro_corte | venceu, nenhuma proteção conhecida, nada pendente de verificação |
| protegido | venceu, mas há proteção COMPROVADA por campo existente (P*) ou declarada pelo dono (P0) |
| inconclusivo | venceu, mas o sistema NÃO consegue verificar (I*). Não é apagado nem liberado: tratado como protegido até alguém resolver |
| mantido | ainda dentro do prazo (ou conversa em andamento) |

## Fontes PROVADAS no modelo (implementadas)

| Regra | Fonte (campo existente) | Efeito |
|---|---|---|
| P1 | `atendimentos.status` != resolvido (aberto, aguardando_humano) | protege (atendimento em curso) |
| P2 | `valeria_web_orders.status = pending_payment` (via `attribution.atendimentoId`) | protege (pedido em andamento) |
| P3 | `valeria_web_orders.status = charged_back` / `chargebackCents`, `refunded` / `refundedCents` | protege (disputa/reembolso) |
| P4/P5 | `valeria_web_orders.everPaid = true` + `retencaoAte` futuro (5 anos, gravado em `processOrder`) | protege (pedido confirmado + prazo fiscal) |
| P6 | `atendimentos.orcamentoId` | protege (orçamento vinculado) |
| P7 | `atendimentos.oportunidadeId` / `clienteId` / `leadId` | protege (vínculo CRM) |
| P8 | `atendimentos.exclusaoSolicitadaEm` | protege o registro mínimo que comprova a exclusão pedida pelo titular |
| P9 | `retencaoAte` futuro (atendimento, tentativa de recuperação) | protege |
| P10 | `valeria_contatos_voluntarios.registros[].consentimentoCampanhas.aceito = true` | protege (opt-in vigente) |
| P11 | lead do CRM (`erp_vr/crm_leads`) com etapa diferente de `ia_novo` ou com `valeria` | protege (lead já trabalhado pelo ERP; mesma regra de `esquecerContatoNoDict`) |
| P12 | `valeria_transferencias.status` emitido/clicado e `expiraEm` futuro | protege (código ainda válido) |
| R1 | `isTeste` (gravado só no servidor por credencial/número de teste) | dado de teste segue prazo de teste |
| R8 | `valeria_recuperacao_tentativas.retencaoAte` (180 dias) | prazo do próprio registro |
| R9 | `valeria_web_orders.retencaoAte` | NUNCA entra em corte: no prazo = mantido; depois = inconclusivo |

## Pendências automáticas (inconclusivo)

I0 documento não fornecido · I1 vínculo com pedidos não consultado · I2 status de pedido desconhecido · I3 pago só pelo webhook, sem confirmação da API ·
I4 pedido sem `retencaoAte` · I5 pedido após o prazo fiscal (sem política) · I6 status do atendimento ausente/desconhecido ·
I7 resolvido mas `requiresHuman=true` · I8 contato sem registros · I9 lead do CRM não consultado · I10 lead sem etapa ·
I11 transferência sem status/`expiraEm` · I12 registro sem `retencaoAte` · I13 pedido sem política · I14 resolvido sem data de encerramento.
Convenção: vínculo `undefined` = consulta não feita (pendência); `null`/`[]` = consultado, nada vinculado.

## Fontes que AINDA PRECISAM de definição do dono (não existem no modelo)

1. **Guarda legal / ordem judicial / legal hold.** Não há campo. Hoje só entra se o dono informar (`protecoes: ["guarda_legal"]`, regra P0). Sugestão: campo `guardaLegal: {ate, motivo, por}` em `atendimentos` e nos pedidos, editável só pelo Master.
2. **Opt-out/revogação de campanhas.** Só existe `aceito: true/false` com data; não há revogação posterior. Opt-in aceito é tratado como vigente (protege). Definir onde o opt-out é gravado.
3. **Encerramento de disputa/reembolso/chargeback.** Qualquer ocorrência protege porque não há campo de "disputa encerrada". Reembolso PARCIAL não vem da Yever (só da conciliação Shopify).
4. **Política para pedidos após o prazo fiscal** (`retencaoAte` de 5 anos): hoje vira inconclusivo; definir se anonimiza, arquiva ou apaga, e quem aprova.
5. **Prazos definitivos** de conversas (180), rastros (90), eventos (365), testes (7), transferências (30), tentativas (2), contatos (365): são "PROPOSTOS", dependem da política de privacidade aprovada (5.1).
6. **Prazos da retenção real do chat do site** (`listar_retencao_web.js`: 180 dias sem contato / 365 com contato, a partir da última interação) são DIFERENTES dos prazos propostos aqui (a partir do encerramento). Unificar.
7. **`oportunidadeId`/`clienteId`/`leadId` do atendimento**: protege-se qualquer valor preenchido; confirmar se oportunidade perdida/arquivada deveria liberar.
8. **Rastros/eventos** (`valeria_web_turn_traces`, `valeria_web_events`): sem sinal de proteção; eventos alimentam atribuição de pedido (`yever_webhook_http`). Confirmar se a agregação é feita antes de qualquer corte.
9. **Ordem de exclusão com vínculo cruzado** (atendimento ↔ contato ↔ lead ↔ transferência): a simulação avalia cada registro isoladamente.
10. **Coleções não mapeadas** são ignoradas pelo relatório (sem regra); revisar a lista quando surgirem novas.

## Como usar

`gerarRelatorioRetencao(registros, politica, agora)`: cada `RegistroRetencao` traz `dados` (campos já lidos) e `vinculados` (pedidos/lead já consultados). JSON, CSV (`situacao`: primeiro_corte, protegido, inconclusivo, mantido) e markdown (inclui ressalvas globais). `executarRetencao` recusa sempre.
