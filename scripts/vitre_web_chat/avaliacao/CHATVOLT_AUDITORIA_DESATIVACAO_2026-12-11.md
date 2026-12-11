# ChatVolt — auditoria de dependências antes da desativação (2026-12-11)

**Resultado: frente INTERROMPIDA, como você pediu.** Encontrei dependência ativa e o segredo não é exclusivo do ChatVolt.
Nada foi desligado, apagado ou rotacionado. Auditoria só de leitura (código + configuração de produção).

## Por que parei
1. **O segredo que apareceu na ferramenta (`erp_vr/valeria_config`) NÃO é exclusivo do ChatVolt.**
   - É o Bearer das ferramentas do codebase principal (`functions/src/valeria.ts:46-71`, `checkAuth`).
   - Ele protege `atdSolicitarHumanoValeria` (`functions/src/atendimentos.ts:1449`), que a **integração oficial da Meta** usa para pedir atendimento humano: `human_handoff.ts`, `commercial_effects_gateway.ts`, `erp_bridge_orchestrator.ts`, `meta_brain_tools.ts`, nas branches da Meta.
   - Também é aceito como alternativa legada em `valeriaVitreBuscarCatalogo` e `valeriaVitreCriarRascunho` (`functions/src/erp_bridge_auth.ts:55`).
   - Revogá-lo agora quebraria o pedido de humano da Meta em homologação e as duas pontes.
2. **A verificação pós-publicação da web exige o webhook.** `scripts/vitre_web_chat/verify_valeria_web_prod.js:28-32`, que é o postdeploy da web em produção, falha se `valeriaWebhookChatvolt` não existir com seus 3 secrets. Desligar o webhook sem ajustar isso travaria a próxima publicação do chat do site.
3. **O secret `CHATVOLT_API_KEY` está amarrado a Functions compartilhadas do Atendimentos.** São elas `atendimentos.ts:416,601,703,810,907,953`, `atd_orcamento_send.ts:110` e `vitre_quote_send.ts:128`. Apagar esse secret quebra a republicação dessas Functions.

## O que é só do ChatVolt (seguro desligar depois dos passos abaixo)
- **Função e módulos:**
  - `valeriaWebhookChatvolt` (`functions-valeria/src/webhook.ts:810`);
  - shadow (`shadow_config` → `shadow_runner`, só disparado pelo webhook);
  - piloto ativo, efeitos comerciais, `commercial_quote_orchestrator` e `chatvolt_send_adapter`;
  - as ferramentas `valeria*` do codebase `valeria` que autenticam por `VALERIA_BEARER_SECRET`; nada do site, do ERP ou da Meta as chama.
- **Configurações:** `valeria_shadow_config` (hoje `shadowEnabled: true`, só para uma conversa de teste), `valeria_active_pilot_config` (desligado) e `valeria_commercial_side_effects_config` (desligado).
- **Scripts:** `scripts/rebind_chatvolt_api_key.sh` (postdeploy de `firebase-valeria.json`) e `scripts/sync_chatvolt_valeria_tools.js`.
- **Na interface do ERP:** o painel de leads ChatVolt legado e as chamadas ChatVolt de canais que não são do site. Essas chamadas degradam para "erp" em vez de quebrar.

## Históricos a preservar (não apagar)
- **Conversas:** `atendimentos` e `mensagens` (a caixa de Atendimentos é compartilhada com o chat do site), Storage `atendimentos_inbound/`, `valeria_msgs`, `valeria_webhook_events`, `valeria_technical_briefings`, `valeria_briefings`, `valeria_conversations`, `interacoes_valeria`, `valeria_handoffs` e `valeria_simulations`.
- **Piloto e observação:** `valeria_active_pilot_sends` e `valeria_shadow_results`.
- **Auditoria:** `valeria_api_log` e `atendimentos_audit_log`.
- **Comercial:** os orçamentos e leads gravados pelas ferramentas (`vitre_orcamentos`, CRM, clientes).

## Plano proposto em etapas (cada uma reversível; precisa da sua autorização)
1. **Shadow desligado.** Gravar `shadowEnabled: false`, que é só uma configuração.
   - Reversão: gravar `true`.
   - Efeito real: nenhum, porque o webhook não recebe mais nada do ChatVolt.
2. **Migrar o pedido de humano da Meta para o `ERP_BRIDGE_SECRET`.** Isso vale para `atdSolicitarHumanoValeria` e para o gateway da Meta: aceitar o segredo da ponte, testar em homologação e só depois deixar de aceitar o legado.
   - Coordenar com a frente da Meta, **sem mexer no App Review**.
3. **Ajustar `verify_valeria_web_prod.js`** para não exigir o webhook, e remover o postdeploy `rebind_chatvolt_api_key.sh`.
4. **Excluir a função `valeriaWebhookChatvolt`** e as ferramentas exclusivas do codebase `valeria`.
   - Reversão: republicar o commit anterior.
   - Antes disso, confirmar no painel do ChatVolt que o agente e o webhook estão desativados, para o webhook não receber chamadas.
5. **Rotacionar o segredo de `valeria_config`.** Só depois da etapa 2, quando ele deixar de ser necessário: gerar um novo, guardá-lo no Secret Manager em vez do Firestore e então revogar o antigo.
   - Até lá, tratá-lo como **potencialmente exposto**. Ele apareceu só na saída de uma ferramenta local, sem envio externo.
   - Risco: quem o tiver pode chamar as ferramentas listadas no item 1 de "Por que parei".
6. **`CHATVOLT_API_KEY`.** Remover as ligações dos `runWith` das Functions do Atendimentos e republicá-las; só então apagar o secret.

---
## Atualização 2026-12-11 (tarde) — migração autorizada, executada até o ponto seguro

### Evidências novas
- **Tráfego:** nos logs de produção (30 dias de retenção, consulta validada contra `valeriaWebChat`), **zero chamadas** em:
  - `valeriaWebhookChatvolt` e `atdSolicitarHumanoValeria`;
  - as 2 pontes (`valeriaVitreBuscarCatalogo`, `valeriaVitreCriarRascunho`) e as outras 6 `valeriaVitre*`;
  - `valeriaGetCliente`, `valeriaConsultarOS`, `valeriaCatalogo`, `valeriaGetContexto`, `valeriaTransferirHumano` e `valeriaRegistrarMensagem`.
- **App Review preservado:** na homologação, a integração da Meta **nunca** chama a produção. O pedido de humano é simulado (`commercial_effects_gateway.ts`, `SimulatedQuoteReviewGateway`). Ou seja, o ambiente do App Review **não usa** o segredo legado de produção. Nada da Meta foi alterado.
- **Ponte:** `ERP_BRIDGE_SECRET` **não existe** no Secret Manager de produção. Em produção, as pontes hoje só abririam com o segredo legado, mas não há tráfego.

### Feito (reversível)
| Etapa | O quê | Reverter |
|---|---|---|
| Credencial própria do pedido de humano | Secret Manager `VALERIA_HANDOFF_SECRET` criado (valor aleatório, nunca exibido). `atdSolicitarHumanoValeria` aceita a credencial nova **ou** a legada e registra em log só o caminho usado (`via=handoff`/`via=legado`) | Republicar o commit anterior (`ba3e684`) da função |
| Teste funcional em produção | Conversa inexistente: credencial nova → 404 "não encontrado" (autenticou); legada → 404 (autenticou); inválida → 401. Os logs mostram `via=handoff` e `via=legado`. Rastro deixado: 3 chaves de idempotência com prefixo `atd_solicitar_humano_ai:teste_migracao_inexistente_fase5:` | — |
| Shadow do ChatVolt | `erp_vr/valeria_shadow_config.shadowEnabled = false`, com nota | Gravar `true` |
| Verificação pós-publicação do chat | Não exige mais que o webhook exista (só verifica se ele existir) | Commit anterior |
| Telemetria | `checkAuth` (ferramentas legadas) e a ponte registram `[auth-legado] <função>` quando a credencial legada é usada. Entra em vigor quando essas funções forem republicadas | — |

### Separação das credenciais (situação)
| Consumidor | Credencial | Situação |
|---|---|---|
| Pedido de humano (futuro consumidor Meta em produção) | `VALERIA_HANDOFF_SECRET` | **pronto em produção** (legada ainda aceita) |
| Pontes ERP ↔ vendedor | `ERP_BRIDGE_SECRET` | código pronto; secret **não criado** em produção (será criado quando a ponte for para produção) |
| ChatVolt (webhook + ferramentas) | `VALERIA_BEARER_SECRET*` + legado `valeria_config` | sem tráfego; a descontinuar |

### O que falta antes da revogação definitiva (cada item precisa da sua autorização específica)
1. **Frente Meta**, quando for para produção: o gateway de produção (`ProductionQuoteReviewGateway`) deve ler `VALERIA_HANDOFF_SECRET` em vez de `erp_vr/valeria_config`. É uma mudança de 1 arquivo + vínculo do secret; não afeta a homologação.
2. **Remover a aceitação da legada** em `atdSolicitarHumanoValeria` e nas 2 pontes.
3. **Excluir** `valeriaWebhookChatvolt`, as ferramentas exclusivas do ChatVolt e o postdeploy `rebind_chatvolt_api_key.sh`. Antes, confirmar no painel do ChatVolt que o agente e o webhook estão desativados.
4. **Desvincular** `CHATVOLT_API_KEY` das Functions do Atendimentos, republicá-las e só então apagar o secret.
5. **Revogar o segredo legado:** apagar o campo em `erp_vr/valeria_config` (com backup cifrado) **depois** dos itens 2 e 3.

Hoje, revogar o legado quebraria só código sem tráfego. Pela regra combinada, isso só acontece com a sua autorização específica.

---
## Atualização 2026-12-11 (noite) — dependências operacionais do ChatVolt desativadas (tudo reversível)

| Ação | Estado | Como reverter |
|---|---|---|
| Interruptor `erp_vr/valeria_seguranca_config.aceitarSegredoLegado = false` | **Credencial legada recusada** em pedido de humano, pontes e ferramentas legadas (testado: legada → 401) | Gravar `true` (vale em até 30 s) |
| Pontes com credencial própria | `ERP_BRIDGE_SECRET` criado em produção; `valeriaVitreBuscarCatalogo`/`CriarRascunho` publicadas: só a ponte abre (testado) | Republicar o commit anterior |
| Pedido de humano | Só `VALERIA_HANDOFF_SECRET` (testado: 404 com a nova; 401 com legada/ponte/inválida) | Interruptor acima |
| Meta (futura produção) | Branch `fix/meta-handoff-credencial-propria`: o gateway de PRODUÇÃO usa `VALERIA_HANDOFF_SECRET`; homologação/App Review inalterados (continua simulada). **Não mesclado/publicado** — mesclar na frente Meta e vincular o secret à Function ao ir para produção | — |
| 30 Functions exclusivas do ChatVolt (webhook, ferramentas, pré-orçamento legado, valeriaVitre* legadas) | **Sem acesso público** (403). Cópia das políticas em `chatvolt_iam_backup_2026-12-11/` | `gcloud functions add-iam-policy-binding <fn> --member=allUsers --role=roles/cloudfunctions.invoker` |
| Shadow / piloto / efeitos comerciais | Todos desligados | Configs em `erp_vr/` |
| Publicação | `firebase-valeria.json` não religa mais o ChatVolt; `assert_chatvolt_fechado.js` roda depois das publicações e **falha** se algo for reaberto | Commit anterior |

**Verificações feitas:**
- O chat do site responde normalmente (smoke em produção).
- `/status` OK; o ERP carrega.
- Nenhum erro em produção nem na homologação nas últimas 2 h.
- Nenhuma tela do ERP ou do widget chama as Functions fechadas (verificado no código).
- Históricos preservados: nenhuma coleção foi tocada.

**Ainda existe (não é dependência ativa):**
- **Vínculo `CHATVOLT_API_KEY` em 8 Functions do Atendimentos.** O código já funciona sem a chave, só deixa de chamar o ChatVolt. Remover o vínculo exige republicar Functions centrais do Atendimentos: fazer numa rodada própria, com testes no emulador.
- **Leitura do legado em `functions-valeria/src/human_handoff.ts`.** É só o caminho V2 do ChatVolt, hoje sem acesso público e com a credencial recusada.

**Período de monitoramento recomendado: 14 dias.** Acompanhar:
- os logs `[auth]`, `[auth-legado]` e as respostas 401/403 dessas Functions;
- o guarda `assert_chatvolt_fechado.js` em cada publicação.

**Depois, com a sua autorização específica (irreversível):**
1. Excluir as 30 Functions.
2. Desvincular e apagar `CHATVOLT_API_KEY`, `VALERIA_BEARER_SECRET` e `_PREV`.
3. Apagar o campo `secret` de `erp_vr/valeria_config`.
4. Revogar a chave no painel do ChatVolt.

---
## Atualização 2026-12-11 (rodada seguinte) — vínculos do ChatVolt removidos do Atendimentos

**O que foi feito**
- **9 Functions do Atendimentos agora sem secrets do ChatVolt:** `atdSimularMensagemCliente` (que também tinha `VALERIA_BEARER_SECRET`), `atdRetentarMensagem`, `atdEnviarMensagemHumano`, `orcConfirmarPagamentoValeria`, `atdAssumirAtendimento`, `atdDevolverParaValeria`, `atdEnviarOrcamentoOficial`, `atdEnviarAnexoManual` e `sendVitreQuoteToConversation`.
- **Achado técnico:** omitir `secrets` no código **mantinha** os vínculos antigos na publicação. Foi preciso declarar `secrets: []` explicitamente.
- **Por que é seguro:** o código já pulava o ChatVolt quando a chave não existe. Conversas do site nunca chamavam o ChatVolt. Os canais antigos (WhatsApp/ERP via ChatVolt) tiveram **zero atividade em 30 dias**.

**Testes no emulador**
- `test_atendimentos_server`: **19/19** (Assumir, Devolver, Resolver, envio humano, reabertura, idempotência).
- `test_atd_abas_canal`: **12/12**.
- `test_e238`: 22/22 após o commit. A guarda acusava a edição não commitada de `atdAssumirAtendimento`, que só troca o vínculo e não mexe na lógica.

**Verificação em produção**
- As 9 Functions estão ACTIVE e sem secrets.
- Sem acesso não autenticado: resposta 401.
- Nenhum erro nas Functions nos 30 min seguintes.

**Vínculos que sobram:** só nas 30 Functions exclusivas do ChatVolt, já fechadas (403). Elas serão excluídas na revisão final.

**Reverter:** republicar a versão anterior das 9 Functions (commit `25d4b94`).

**Monitoramento: 14 dias, de 11/12 a 25/12/2026.** Revisão final prevista para **28/12/2026 (segunda-feira)**, com as evidências:
- logs `[auth]`/`[auth-legado]`;
- guarda `assert_chatvolt_fechado.js`;
- ausência de erros.

A exclusão definitiva de Functions, secrets e do segredo legado só acontece com a sua autorização específica.
