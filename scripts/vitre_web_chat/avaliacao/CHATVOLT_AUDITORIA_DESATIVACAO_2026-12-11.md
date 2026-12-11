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
