# Fase 5B — Mapa do canal Meta e ordem de PRs (2026-12-14)

Escopo: passos 5.2, 5.3, 5.8. Nada foi publicado, nenhuma mensagem real enviada, nenhuma API real (Meta/WhatsApp/Yever/OpenAI) chamada, nenhum Firestore de produção tocado, nada ativado. Tudo validado com fakes em memória e dados sintéticos. Números só como rótulo: **Vitre final 0970**, **VR Marcas final 6787**.

Origem do código: `origin/fix/meta-handoff-credencial-propria` (162 commits que a `master` não tem). Merge completo **não** é feito (conflitos em `functions/package-lock.json`, `functions/src/atendimentos.ts`, `finCr.ts`, `index.ts`, `tsconfig.test.json`, `index.html`, `firebase-valeria.json`); a integração é por **portagem de arquivos em PRs pequenos** (`git show <branch>:<path>`), preservando o conteúdo. Ver também `FASE5_PILOTO_META_HANDOFF_2026-12-12.md` (seção 1.4).

## 1. Estado de PRs

| # | Branch | Entrega | Base | PR | Estado |
|---|---|---|---|---|---|
| 1 | `feat/valeria-meta-1-nucleo-puro` | Núcleo puro do canal Meta (7 módulos + 7 testes) + trava "Meta não exportada pela produção" | `master` | [#18](https://github.com/vrmarcas/erp-vr/pull/18) | aberto |
| 2 | `feat/valeria-meta-2-ponte-transferencia` | Ponte evento Meta → `transferencia_whatsapp` com provedor simulado; Vitre 0970 × VR Marcas 6787 | PR 1 (empilhado) | [#19](https://github.com/vrmarcas/erp-vr/pull/19) | aberto |
| 3 | `fix/valeria-handoff-secret-binding` | `VALERIA_HANDOFF_SECRET` vinculado a `valeriaUpdateCatalogQualification`; fallback legado removido | `master` (independente) | [#20](https://github.com/vrmarcas/erp-vr/pull/20) | aberto |
| 0 | `docs/valeria-fase5b-meta-mapa` | Este documento | `master` | [#21](https://github.com/vrmarcas/erp-vr/pull/21) | aberto |
| 4+ | — | Camadas B–F abaixo | — | — | **documentado, não iniciado** (cada uma é grande: ver tamanhos) |

## 2. Camadas do canal Meta (na branch de origem)

Totais do que a `master` não tem: ~47 módulos de produção relacionados (`meta_*`, `environment_guard`, `erp_bridge_*`, `commercial_effects_gateway`, `llm_*`) ≈ 690 KB, 85 arquivos de teste ≈ 1 MB (a maior parte `*_firestore_emulator`), mais `functions-meta-homolog/`, `functions-cia-interna/` e scripts.

| Camada | Módulos | Tamanho | Depende de (além da própria camada) | Efeitos colaterais | Estado |
|---|---|---|---|---|---|
| **A. Núcleo puro** | `meta_types`, `meta_config`, `meta_signature`, `meta_event_parser`, `meta_idempotency`, `meta_conversation_adapter`, `meta_name_identification` | 82 KB / 7 arq | só `firebase-admin` (config/idempotência/adaptador, injetável nos testes) | nenhum de rede; `meta_config` lê só `erp_vr/valeria_meta_config` (fail-closed, tudo desligado por padrão) | **PR 1** |
| **Elo A→transferência** | `web_channel/transferencia_whatsapp_meta.ts` (novo) | ~6 KB | A + `transferencia_whatsapp` (master) | nenhum (envio injetado) | **PR 2** |
| **B. Envio/mídia** | `meta_message_sender`, `meta_media_client`, `meta_image_intake`, `environment_guard` | 37 KB / 4 arq | A; `environment_guard` (sem imports); `meta_message_sender` é a ÚNICA fronteira de rede de envio (`fetch` só em `attemptGraphSend`) | **rede** (Graph API) — exige `META_ACCESS_TOKEN` | não iniciado (candidato a PR 4) |
| **C. Identidade / controle humano / ponte ERP** | `meta_identity_bridge` (36 KB), `meta_human_control`, `meta_human_message_flow`, `meta_custom_quote_orchestrator`, `erp_bridge_client`, `erp_bridge_orchestrator`, `commercial_effects_gateway` (+`human_handoff_types`) | 105 KB / 8 arq | A, B (`environment_guard`), **base divergente**: `technical_briefing`, `technical_briefing_store`, `types`, `vitre_draft_writer`, `human_handoff` (a branch altera 589 linhas nesses 6 arquivos da base — exige reconciliar, não só copiar) | Firestore; ponte ERP | não iniciado |
| **D. Cérebro (LLM)** | 23 arquivos `meta_brain_*` (`meta_brain_tools` 110 KB, `meta_brain_llm` 44 KB, prompt 27 KB…), `llm_provider_openai/anthropic`, `llm_tool_calling_client` | 325 KB / 23 arq | A, C, **módulos ausentes na master**: `commercial_tools_classification`, `confirmed_field_guard`, `catalog_tools_helpers`, `local_shadow_harness`, `human_handoff_types` | **rede** (OpenAI) — exige `OPENAI_API_KEY`; custo (guarda de custo `meta_brain_cost_guard`) | não iniciado (maior) |
| **E. Webhook** | `meta_webhook` (35 KB), `meta_webhook_local_integration` (60 KB), `meta_pilot_budget_guard` | 110 KB / 3 arq | A, B, C e **D** (o webhook da branch importa `meta_brain_wiring`/`meta_brain_llm`/`local_shadow_harness`) | exporta a Function `valeriaMetaWebhook` com secrets `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, OpenAI, ERP bridge | não iniciado |
| **F. Vendedor/imagens** | `meta_vendedor_callables`, `meta_vendedor_access_control`, `meta_image_review_access` | 28 KB / 3 arq | A, B, C | callables (Firebase Auth) | não iniciado (leva `c7d39a2`/`5094178`) |
| **G. Infra/ambiente** | `functions-meta-homolog/` (ambiente do App Review — **intocável**), `functions-cia-interna/`, `firebase-valeria-homolog.json`, scripts de reconciliação | ~395 KB / 15 arq | — | deploy | **fora de escopo** (não editar enquanto o App Review estiver em andamento) |

Grafo de dependências (setas = "importa"):

```
meta_types  <-  meta_event_parser, meta_conversation_adapter, meta_image_intake, meta_message_sender, meta_brain_interface
meta_idempotency  <-  meta_conversation_adapter, meta_message_sender, meta_human_message_flow, meta_webhook*
meta_conversation_adapter  <-  meta_identity_bridge, meta_brain_llm, meta_brain_shadow_store, meta_vendedor_callables
meta_name_identification  <-  meta_identity_bridge, meta_brain_shadow_commercial_effects
environment_guard (folha)  <-  meta_media_client, meta_message_sender, meta_identity_bridge, erp_bridge_orchestrator, meta_webhook
meta_media_client  <-  meta_message_sender, meta_image_intake, meta_image_review_access
meta_identity_bridge  <-  meta_human_control, meta_human_message_flow, meta_custom_quote_orchestrator, meta_brain_tools, meta_webhook*
meta_human_control  <-  meta_human_message_flow, meta_webhook_local_integration
meta_brain_execution_context (folha)  <-  quase todo o cérebro, meta_identity_bridge
meta_brain_tools  <-  meta_brain_llm, meta_brain_shadow_tools, meta_webhook_local_integration
meta_brain_llm  <-  meta_brain_wiring, meta_brain_shadow_runner, meta_webhook*
meta_brain_wiring  <-  meta_webhook
```

Folhas sem nenhuma dependência de módulo da base: `meta_types`, `meta_signature`, `meta_config`, `meta_idempotency`, `meta_name_identification`, `meta_pilot_budget_guard`, `environment_guard`, `meta_brain_config/prompt/model_availability/execution_context`. A camada A foi escolhida por ser a menor fecho **testável sem nada ausente na base** e sem rede.

Achado relevante: o webhook da branch (`meta_webhook`) está acoplado ao cérebro LLM e à ponte ERP. Para o primeiro teste real só de **continuidade site→WhatsApp** não é preciso o cérebro. Proposta (PR 5): um **webhook fino** (`valeriaMetaWebhookTransferencia`: verifica assinatura HMAC → `parseMetaWebhookPayload` → `processarEventosMetaTransferencia`), em codebase separado (homologação), em vez de portar o webhook completo antes da hora.

## 3. Sequência proposta de PRs

| Ordem | PR | Conteúdo | Precisa para ser testável | Tamanho |
|---|---|---|---|---|
| 1 | Núcleo puro (feito) | camada A + trava estática | nada (jest) | pequeno |
| 2 | Ponte transferência (feito, empilhado no 1) | elo + testes por marca | camada A, `transferencia_whatsapp` | pequeno |
| 3 | Segredo do handoff (feito, independente) | `VALERIA_HANDOFF_SECRET` | — | pequeno; **deploy conjunto** |
| 4 | Camada B (envio/mídia) | `meta_message_sender`, `meta_media_client`, `meta_image_intake`, `environment_guard` + testes (mock de `fetch`) | PR 1 | médio |
| 5 | Webhook fino de transferência | verificação de assinatura/desafio + chamada à ponte; Function só em codebase de homologação; secrets `META_APP_SECRET`/`META_WEBHOOK_VERIFY_TOKEN`; envio via PR 4 | PR 1, 2, 4 | médio |
| 6 | Camada C (identidade/humano/ponte ERP) | reconciliar `technical_briefing*`, `types`, `vitre_draft_writer` com a branch | PR 1, 4 | grande — dividir |
| 7 | Camada D (cérebro) | trazer os 5 módulos ausentes (`commercial_tools_classification`, `confirmed_field_guard`, `catalog_tools_helpers`, `local_shadow_harness`, `human_handoff_types`) antes; depois `llm_*` e `meta_brain_*` | PR 6 | muito grande — dividir em 3+ |
| 8 | Camada E (webhook completo) | `meta_webhook`, integração local, guarda de orçamento | 4, 6, 7 | grande |
| 9 | Camada F (vendedor) | callables + autorização por atendimento (`c7d39a2`, `5094178`) | 6 | médio |

Regras de todos os PRs: nenhum export Meta em `functions-valeria/src/index.ts` de produção sem mudança deliberada (trava `meta_canal_nao_exportado_producao.test.ts`, PR 1); nenhum arquivo de `functions-meta-homolog/`, `firebase*.json`, secrets ou webhook da Meta é alterado; `*_firestore_emulator` só com emulador (`--project demo-erp-homolog`, Java no PATH).

## 4. Primeiro teste real possível por PR (quando a Meta liberar o canal)

Pré-requisitos comuns: permissões do App Review para o número, webhook de produção registrado, `ConfigNumeros` com `phone_number_id` reais lidos do ambiente (não do código), `features.transferCode` ligado só após aprovação do Gabriel, política de privacidade publicada. Sempre com **números internos da equipe**.

- **PR 1** — nada em tempo real (biblioteca). Teste real: copiar um payload real de teste do painel da Meta (sem dados pessoais) e rodá-lo em `parseMetaWebhookPayload`/`verifyMetaSignature` localmente para confirmar o formato.
- **PR 2** — igual ao PR 1, ponta a ponta local: payload real de teste → `processarEventosMetaTransferencia` com provedor simulado contra o emulador do Firestore.
- **PR 3** — após o deploy conjunto: acionar `valeriaUpdateCatalogQualification` com um atendimento de teste que complete o rascunho e conferir que o pedido de humano chega a `atdSolicitarHumanoValeria` (resposta `ok`/`jaSolicitado`, sem `SHARED_SECRET_NOT_CONFIGURED` nos logs). Pode ser feito **hoje**, sem a Meta.
- **PR 4** — enviar UMA mensagem de texto de um número interno liberado a outro número interno (Vitre final 0970 → celular da equipe) usando `meta_message_sender`; conferir `accepted_by_api` e depois o status `delivered` pelo webhook.
- **PR 5** — o primeiro teste da continuidade: pelo site (header de teste), pedir uma pessoa e tocar o botão; enviar do celular interno a mensagem com `VT-XXXXXX` para o número da **Vitre final 0970**; conferir vínculo, fila (`aguardando_humano`), confirmação recebida; atendente assume e responde pelo ERP; resposta chega pelo número 0970. Depois, o mesmo com `VM-` no número da **VR Marcas final 6787** (somente após o front da VR existir, passo 5.9), e os negativos: `VT-` no 6787 e `VM-` no 0970 (`MARCA_DIVERGENTE`), código expirado, reenvio.
- **PR 6–9** — mensagem sem código no número 0970 (fluxo normal com cérebro desligado), depois cérebro em modo sombra, imagens, callables do vendedor; cada um atrás do seu gate (`valeria_meta_config.provider/autoSendEnabled`).

## 5. Itens que o PR 3 deixa registrados

- Funções de `functions-valeria` que (transitivamente) chamam `human_handoff.requestQuoteReview`, por análise estática dos imports a partir do `index.ts`: **`valeriaUpdateCatalogQualification`** (direta, `catalog_tools.ts`) e **`valeriaWebhookChatvolt`** (indireta: `webhook.ts` → import dinâmico `active_pilot_runner` → `commercial_quote_orchestrator`). Só a primeira recebe o secret novo; o webhook do ChatVolt está aposentado (sem acesso público) e **continua** sendo a única Function que declara `CHATVOLT_API_KEY` (vínculo preservado para não quebrar `assert_chatvolt_fechado.js`/`verify_valeria_web_prod.js`). Se o Gabriel preferir também desvincular `CHATVOLT_API_KEY` do webhook, é decisão e PR separados.
- Menor privilégio: `valeriaGetCatalog` (mesmo arquivo) mantém o `runWith` anterior, sem o secret.
- Gen1 mantém vínculos antigos quando `secrets` é omitido; por isso o PR **não** remove nenhum vínculo existente e não toca nas 9 Functions de Atendimentos (`secrets: []` explícito, codebase `functions/`).
