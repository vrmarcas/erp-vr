# Ensaio da retomada no site com o INTERVALO REAL (2026-12-14) — APROVADO

Ambiente isolado: Firestore/Functions/Auth Emulator (projeto `demo-erp-homolog`, portas 8282/5202), modelo e loja roteirizados (sem rede real), flag `recuperacao.siteResume=true` **só neste emulador**. Código: `master` ≥ `b65dfa1` (PR #14). Script: `scripts/vitre_web_chat/ensaio_retomada_tempo_real.js` (reproduzível: um comando, ~65 min). Resultado bruto: `ensaio_retomada_resultado_2026-12-14.json`.

## Linha do tempo (relógio REAL, horário de Brasília)
| Hora | Evento | Esperado | Obtido |
|---|---|---|---|
| 01:48:29 | **Saída** dos 3 visitantes fictícios (A normal; B com pedido pago atribuído; C em atendimento humano), cada um com recomendação e carrinho | — | A recebeu recomendações "Porta Vinho em Acrílico Cosenza" e "Porta Vinho Lyon em Acrílico" |
| 01:49:29 (+1 min) | A volta | sem aviso (jornada recente) | `retomada: null` ✔ |
| 02:18:30 (+30 min) | A volta | sem aviso | `retomada: null` ✔ |
| **02:49:30 (+61 min)** | **Volta** de A, B e C | A com aviso; B e C sem | A: `etapa: carrinho`, texto "Que bom ter você de volta! Você deixou itens no carrinho. Quer continuar de onde parou?" + os 2 produtos; B e C: `null` ✔ |
| 02:49:30 | A volta de novo | sem aviso (mesmo evento) | `retomada: null` ✔ |
| 02:49:30 | Ledger `valeria_recuperacao_tentativas` | 1 tentativa `site` | 1 documento: `canal=site`, `etapa=carrinho`, `desfecho=executada` (05:49:29Z) ✔ |

Resultado: **aprovado**, 7/7 critérios (1 min sem aviso; 30 min sem aviso; após o intervalo A com aviso; B pedido pago sem aviso; C humano sem aviso; repetição sem aviso; ledger com uma tentativa `site` executada).

## O que foi comprovado com tempo real × com relógio simulado
- **Tempo real (este ensaio):** o intervalo mínimo de 1 h do planejador (jornada recente → sem aviso; após 1 h → aviso), repetição do mesmo evento, pedido pago e atendimento humano, tudo pela mesma rota `/session` que o widget usa.
- **Relógio simulado (13/12):** a caixa no widget, no navegador, e o caso de pedido pago na tela; o intervalo de 24 h entre etapas (Jest).
- **Ainda não comprovado:** a **caixa do widget com a espera real** (o ensaio usa a rota, não um navegador aberto por 1 h), o fluxo com o widget 1.6.2 publicado no site real e o comportamento com a flag ligada em produção — são passos do runbook (`FASE5_RUNBOOK_PUBLICACAO_RETOMADA_2026-12-14.md`). O evento de carrinho foi gravado direto no Firestore do emulador (equivale ao `cart_add` do widget), não por clique.
