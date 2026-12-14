# Fase 5 da ValerIA — consolidado (2026-12-14)

`master` = `b65dfa1` (PR #13 prontidão `e93f56e` + PR #14 retomada). **Nenhum deploy, nenhuma ativação, nenhuma mensagem real.** Todas as funcionalidades novas seguem desligadas em produção. Em produção continuam: widget **1.6.1** (Hosting), `valeriaWebChat` de 2026-12-11.

## PRs
| PR | Entrega | Estado |
|---|---|---|
| [#13](https://github.com/vrmarcas/erp-vr/pull/13) | Prontidão dos 11 passos | **Mesclado** (`e93f56e`) |
| [#14](https://github.com/vrmarcas/erp-vr/pull/14) | Retomada no site (ledger + aviso no widget 1.6.2, flag desligada) | **Mesclado** (`b65dfa1`), sem deploy automático (único workflow do GitHub é o de Pages na `main`, parado desde julho) |
| [#15](https://github.com/vrmarcas/erp-vr/pull/15) | Falha `vitre_draft_writer_parity`: 5 campos de cliente (`clienteTel/Email/Cidade/Documento/Tipo`, null) no payload V2; causa = commit `775fd90` | Aberto |
| [#16](https://github.com/vrmarcas/erp-vr/pull/16) | Ensaio reproduzível da Yever (evento → pedido → pagamento → atribuição desligada até a prova do `_valeria`) + 10 perguntas prontas para a Yever | Aberto |
| [#17](https://github.com/vrmarcas/erp-vr/pull/17) | Retenção: proteções derivadas do modelo, situação `inconclusivo`, relatório por regra | Aberto |
| [#18](https://github.com/vrmarcas/erp-vr/pull/18) | Meta: núcleo puro (parser, config, assinatura, idempotência) + teste de que produção não exporta `meta_*` | Aberto |
| [#19](https://github.com/vrmarcas/erp-vr/pull/19) | Meta: ponte evento → vínculo por código (0970 Vitre × 6787 VR, VT-/VM-), provedor simulado (empilhado no #18) | Aberto |
| [#20](https://github.com/vrmarcas/erp-vr/pull/20) | `VALERIA_HANDOFF_SECRET` vinculado à Function que o usa; fallback legado removido (falha fechado) | Aberto |
| [#21](https://github.com/vrmarcas/erp-vr/pull/21) | Mapa do canal Meta e ordem dos PRs 1–9 | Aberto |
| [#22](https://github.com/vrmarcas/erp-vr/pull/22) | Complemento da política (final para aprovação) + roteiro do piloto de contato + 8 testes do gate | Aberto |
| [#23](https://github.com/vrmarcas/erp-vr/pull/23) | Colisão dos testes de emulador da Central (projectId isolado; passam juntos) | Aberto |
| [#24](https://github.com/vrmarcas/erp-vr/pull/24) | Conferidor da cotação das 29 caixas + testes de incentivos | Aberto |
| (nesta branch) | Ensaio em tempo real, runbook de publicação, prontidão da VR Marcas, este consolidado | ver PR abaixo |

## Os 11 passos
| Passo | Pronto em homologação | Onde foi testado | Falta para o próximo passo |
|---|---|---|---|
| 5.1 Política | Complemento final para aprovação (#22) | Revisão de conteúdo contra o código | Sua revisão + revisão jurídica; publicar; informar `contactPolicyVersion` |
| 5.2 Site → WhatsApp | Módulo de códigos + camada de vínculo (master) + ponte do evento Meta por marca (#19) | Jest com provedor simulado (VT/VM, marca errada, expirado, reutilizado) | Meta liberar o número 0970; webhook fino em homologação (PR 5 do mapa #21) |
| 5.3 WhatsApp Vitre + humano | Handoff com segredo próprio (#20) | Jest (manifesto + falha fechado) | Deploy conjunto código + vínculo; mesclar o restante do canal Meta em PRs (#21) |
| 5.4 Contato voluntário | Formulário, CRM, gate de status | Navegador (13/12), E2E 72/72, 8 testes HTTP (#22) | Política publicada; canal real de cancelamento de campanhas |
| 5.5 Recuperação | Retomada no site com ledger (master) | Jest, emulador, E2E, navegador, **ensaio em tempo real** (abaixo) | Publicar Function + widget 1.6.2 (runbook) e sua autorização para a flag |
| 5.6 Venda confirmada | Handler + atribuição + ensaio reproduzível (#16) | Jest (102 testes Yever) | Yever provar `_valeria`; decidir regra do valor atribuído (pedido − frete × só itens marcados) |
| 5.7 Central | Limiar, fila de propostas, base oficial intocada | Jest + emulador (4/4) + colisão resolvida (#23) | Política (conversas reais) e sua autorização |
| 5.8 WhatsApp VR | Separação 6787 × 0970 testada (#19) | Jest | Meta (6787); front VR emitindo VM- |
| 5.9 Site VR | Registro de prontidão | — (somente leitura) | Suas 5 decisões de escopo |
| 5.10 Incentivos | Simulador, bloqueios, conferidor das 29 caixas (#24) | Jest (28 novos) | Cotação da Actos; margem mínima; sua aprovação |
| 5.11 Exclusão | Relatório com proteções e `inconclusivo` (#17) | Jest | Definir 6 fontes (guarda legal, revogação de campanha, fim de disputa, prazo fiscal, prazos, unificar 180/365) |

## Ordem proposta dos pilotos (dependências reais)
1. **Incentivos/Central (demonstração)** — nada a publicar; destrava com cotação das caixas e margem mínima. Desligar: já desligado (constantes de código).
2. **Contato voluntário (5.4)** — componente: Function `valeriaWebChat` atual (já tem o gate); config: `contactPolicyVersion` + `features.contactCapture`; primeiro teste: roteiro E1–E7 (#22); desligar: `features.contactCapture:false`. Depende da política publicada.
3. **Retomada no site (5.5)** — componentes: `valeriaWebChat` + Hosting (widget 1.6.2); config: `erp_vr/valeria_yever_config.recuperacao.siteResume=true`; primeiro teste: roteiro do runbook (`FASE5_RUNBOOK_PUBLICACAO_RETOMADA_2026-12-14.md`); desligar: `siteResume=false`. **Não depende de política nem de terceiros** — depende só da sua autorização.
4. **Yever eventos + pagamento confirmado (5.6)** — componente: `valeriaYeverWebhook` (codebase próprio); config: `flags.yeverEvents`, `paymentReconciliation` (atribuição desligada); primeiro teste: pedido de teste real conferido contra o painel; desligar: `yeverEvents=false`. Depende da Yever (webhook/credenciais) e depois da prova do `_valeria`.
5. **WhatsApp Vitre 0970 (5.2/5.3)** — componentes: PRs #18→#19→#20 e os seguintes do mapa; config: `features.transferCode` + webhook Meta; primeiro teste: código VT- de um número interno; desligar: `transferCode=false`. Depende da Meta.
6. **WhatsApp VR 6787 (5.8) e site VR (5.9)** — depende da Meta e das suas decisões.
7. **Exclusão automática (5.11)** — por último, com sua aprovação específica e a política.

## O que precisa de você (decisões)
1. Revisar/aprovar o complemento da política (e a revisão jurídica); informar a versão publicada.
2. Autorizar a publicação coordenada da retomada e a ativação da flag (runbook pronto).
3. Regra do faturamento atribuído quando a linha marcada é só parte do pedido: hoje o ensaio mostra **pedido − frete (R$ 150)**; a regra anterior era **só os itens marcados (R$ 100)**.
4. Canal e procedimento real de cancelamento de campanhas (o formulário promete "quando quiser"; o código não revoga automaticamente).
5. As 6 definições de retenção (PR #17) e a unificação dos prazos 180/365.
6. Margem mínima; confirmação dos SKUs pendentes; 5 decisões de escopo da VR (`FASE5_VR_MARCAS_SITE_PRONTIDAO_2026-12-14.md`).
7. Decidir se desvincula `CHATVOLT_API_KEY` do webhook aposentado (hoje mantida para não quebrar `assert_chatvolt_fechado.js`; revisão do ChatVolt em 28/12).

## Pendências externas
- **Meta:** App Review/permissões dos números 0970 e 6787; webhook de produção; templates.
- **Yever:** enviar as 10 perguntas (`YEVER_PERGUNTAS_PARA_ENVIO_2026-12-14.md`, substitui a mensagem de 11/12 — enviar só uma); prova do `_valeria`; SKU no relatório de Pedidos; webhooks/credenciais.
- **Actos:** cotação das 29 caixas (preencher o CSV; rodar `conferir_cotacao_caixas.js`).

## Retomada no site com tempo real
Ver `FASE5_ENSAIO_RETOMADA_TEMPO_REAL_2026-12-14.md`.
