# ValerIA Core — núcleo conversacional compartilhado (multicanal)

Extraído em 2026-12-08 do branch `feat/meta-whatsapp-cloud-api-fase2-piloto4-dez2026` (@ `c7d39a2`). A extração foi **seletiva**: não houve merge do branch Meta e nada de transporte Meta foi trazido.

## O que está aqui (sem nenhum transporte)

| Arquivo | Origem no branch Meta | Mudança |
|---|---|---|
| `llm_tool_calling_client.ts` | `llm_tool_calling_client.ts` | idêntico |
| `llm_provider_openai.ts` | `llm_provider_openai.ts` | + `apiBase` opcional no construtor. O padrão (`api.openai.com`) não muda. Só o E2E do Emulator troca, e só quando `FUNCTIONS_EMULATOR=true`. |
| `llm_cost_guard.ts` | `meta_brain_cost_guard.ts` | idêntico (renomeado) |
| `conversation_engine.ts` | laço de `meta_brain_llm.ts::ValeriaLlmBrain.runTurn` | mesmas garantias. Identidade, histórico, prompt, ferramentas e destino da resposta são injetados pelo adaptador. |
| `turn_lock.ts` | `meta_idempotency.ts::acquire/releaseBrainTurnLock` | coleção parametrizável por canal |
| `channel_budget_guard.ts` | modelo de `meta_pilot_budget_guard.ts` | teto **diário por canal**, no lugar de "piloto de 1 número" |
| `commercial_output_guard.ts` | novo | bloqueia preço, desconto e link não verificados no texto final |
| `prompt_base.ts` | seções "Tom" e "Nunca" de `meta_brain_prompt.ts` | regras comuns a qualquer marca e canal |

## Adaptadores (dependem do Core; o Core nunca depende deles)

- **`web_channel/`**: chat do site Vitre Decor. Sessão anônima, Shopify, widget e atendimento `channel:"site"`.
- **Meta (WhatsApp Cloud API)**: continua no seu branch, **intocado** nesta rodada.

## Como a versão Meta passa a consumir o MESMO Core (não executado agora)

O branch está em App Review. Faça só depois da aprovação, num PR próprio:

1. Apagar `llm_tool_calling_client.ts`, `llm_provider_openai.ts` e `meta_brain_cost_guard.ts` do branch Meta. Importar de `valeria_core/` (os conteúdos são idênticos; o provider ganhou só um parâmetro opcional).
2. Em `ValeriaLlmBrain.runTurn`, manter o que é Meta:
   - `buildTrustedExecutionContext(phoneNumberId, from)`;
   - o histórico de `meta_conversation_adapter`;
   - o `suggestAskName`;
   - o `flagProviderFailureForHumanReview`;
   - a montagem do `OutboundReplyRequest`.

   Trocar só o laço `for (iteration…)` por `runConversationTurn({ … effectClassOf: (n) => findToolClassification(n)?.effectClass ?? null, finalAuthorizer })`. O contrato `ValeriaBrain` não muda.
3. Compor o prompt da VR com `CORE_CONDUCT_RULES` (hoje esse texto está duplicado dentro de `VALERIA_SYSTEM_PROMPT`).
4. Opcional: trocar `meta_pilot_budget_guard` por `channel_budget_guard` com `channelId: "whatsapp_meta"`.
5. Rodar a suíte do branch Meta (os testes de `meta_brain_llm*`) para provar paridade.

Até lá existem duas cópias de 3 arquivos idênticos. A divergência fica restrita a esses 3 arquivos e é removida no passo 1. **Não existe um segundo cérebro**: o laço, as regras de custo e as regras de conduta passam a ter uma única fonte, aqui.
