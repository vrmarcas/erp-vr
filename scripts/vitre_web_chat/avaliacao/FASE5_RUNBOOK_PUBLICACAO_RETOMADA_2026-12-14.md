# Runbook — publicação coordenada da retomada no site (valeriaWebChat + widget 1.6.2)

**Execução em produção: fora desta rodada.** Este documento deixa tudo pronto para uma rodada autorizada. Estado verificado em 2026-12-14 (somente leitura):
- Produção serve o widget **1.6.1-fase5** (`https://erp-vrmarcas.web.app/vitre-chat/vitre-chat.js`, `Cache-Control: max-age=3600`).
- `valeriaWebChat` (projeto `erp-vrmarcas`, codebase `valeria`, us-central1, nodejs22) foi atualizada pela última vez em **2026-12-11T17:23Z**.
- `master` contém a retomada desde `b65dfa1` (PR #14), com a flag desligada.

## Achado que simplifica a publicação
O tema da loja carrega o widget **direto do Firebase Hosting** (`<script src="https://erp-vrmarcas.web.app/vitre-chat/vitre-chat.js" defer data-api=…>`; ver `scripts/VALERIA_VITRE_GO_LIVE_2026-12-08.md`). Logo, publicar o widget 1.6.2 = **release de Hosting**. **Não há edição do tema publicado** nem novo snippet.

## Componentes e versões
| Componente | De → Para | Como publica |
|---|---|---|
| Function `valeriaWebChat` | build de 2026-12-11 → `master` ≥ `b65dfa1` (devolve `retomada`, `null` com a flag desligada) | `firebase deploy --config firebase-valeria-web-prod.json --only functions:valeria:valeriaWebChat --project erp-vrmarcas` (guard `guard_valeria_web_prod_deploy.js`; clone limpo de `master`; Java no PATH) |
| Widget `vitre-chat.js` | 1.6.1-fase5 → 1.6.2-fase5 | `bash scripts/release_hosting.sh` (clone limpo, `master` sincronizada; confere o hash do `index.html` em produção) |
| Configuração | `erp_vr/valeria_yever_config.recuperacao.siteResume` ausente/false | só no passo do piloto |
| Índices Firestore | nenhum novo: as consultas são de igualdade em um campo (`atendimentoId`, `jornadaId`, `attribution.atendimentoId`) e `atendimentoId + type` (igualdade dupla, atendida por merge de índices) | — |

Compatibilidade: o servidor novo é aceito pelo widget 1.6.1 (campo extra ignorado); o widget 1.6.2 com servidor antigo mostra o texto genérico de sempre. **A ordem entre os dois não quebra nada.**

## Sequência
0. **Pré-condições** (clone limpo de `origin/master`): `git log -1` mostra `b65dfa1` ou posterior; `npm ci` e `npm run build` em `functions-valeria`; suíte relevante verde (`recuperacao_site*.test.ts`, `p3_contato_crm.test.ts`, `web_*`); `node scripts/assert_chatvolt_fechado.js` verde. Anotar a versão atual da Function e a `etag` do widget (rollback).
1. **Function** `valeriaWebChat` (comando acima). Verificar: `node scripts/vitre_web_chat/verify_valeria_web_prod.js --project erp-vrmarcas` (secret da OpenAI vinculado; nenhum secret Meta/ChatVolt; `/status` responde; ChatVolt intacto).
2. **Hosting** (`release_hosting.sh`). Verificar: `curl -s https://erp-vrmarcas.web.app/vitre-chat/vitre-chat.js | grep 'var VERSION'` → `1.6.2-fase5` (aguardar até 1 h de cache do navegador).
3. **Verificação pós-deploy com a flag DESLIGADA** (nada deve mudar para o visitante):
   - `/status` → inalterado; abrir o chat no site: texto de abertura normal.
   - Conversa teste: voltar com sessão retomada → caixa genérica "Que bom ter você de volta" (sem aviso de carrinho); `valeria_recuperacao_tentativas` continua vazia.
   - `node scripts/assert_chatvolt_fechado.js` e `node scripts/vitre_web_chat/app_review_fingerprint.js` iguais ao antes (App Review intocado).
4. **Piloto** (somente com sua autorização): no Console do Firestore, `erp_vr/valeria_yever_config` → campo `recuperacao` = `{ siteResume: true, externalChannels: false }`. Roteiro:
   1. Conversa com a chave de teste: pedir recomendação, adicionar ao carrinho, fechar.
   2. Atrasar `ultimaInteracaoEm`/`updatedAt` do atendimento em ≥ 2 h (Console) **ou** aguardar 1 h reais.
   3. Reabrir o site em nova aba → aviso de carrinho (uma vez). Recarregar → sem novo aviso.
   4. `valeria_recuperacao_tentativas`: 1 documento `canal=site`, `desfecho=executada`.
   5. Conversa com pedido pago atribuído → nenhum aviso.
   6. Acompanhar 1 dia: nenhuma queixa; tentativas só com `canal=site`.
5. **Desligar (reversão rápida, segundos):** `recuperacao.siteResume=false` → o servidor volta a devolver `null` e o widget mostra o texto genérico.
6. **Reversão de código (se houver problema além da flag):**
   - Widget: reimplantar o Hosting a partir do commit anterior (o release anterior é a base; `firebase hosting:rollback` também serve) — o 1.6.1 volta a ser servido.
   - Function: reimplantar `valeriaWebChat` a partir do commit anterior à `b65dfa1` (versão de 2026-12-11).
   - Kill switch do canal inteiro, se preciso: `prod_web_config.js --project erp-vrmarcas off --apply`.

## O que NÃO muda
Tema publicado, snippet, preços, cupons, política, Meta/App Review, ChatVolt, Yever. Nenhum canal externo é ligado por esta publicação.

## Evidências já obtidas (homologação isolada)
Ver `FASE5_PILOTO_RETOMADA_SITE_2026-12-13.md` (testes, E2E 72/72, emulador 2/2, navegador) e `FASE5_ENSAIO_RETOMADA_TEMPO_REAL_2026-12-14.md` (ensaio com o intervalo real).
