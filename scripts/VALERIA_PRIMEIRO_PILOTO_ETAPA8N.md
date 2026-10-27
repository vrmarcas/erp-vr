# Primeiro piloto real com GPT-5-mini — parâmetros exatos e roteiro (Etapa 8N)

**Etapa 8N (2026-10-27). Documentação/preparação apenas — nenhuma autorização de piloto foi criada no Firestore ao escrever este documento, nenhuma chamada à OpenAI ocorreu, `LLM_REAL_MODE_AUTHORIZED` continua `false`.**

## 1. Parâmetros exatos do piloto limitado (seção 2 do pedido)

Quando uma etapa futura autorizar explicitamente a criação da autorização real, os parâmetros a usar em `createPilotAuthorization` (`functions-valeria/src/cia_llm_real_mode.ts`) são:

```js
await createPilotAuthorization({
  batchId: "piloto_<data>_001",       // exclusivo desta bateria, nunca reaproveitado de outra
  authorizedByUid: "<uid do Master que autorizou — nunca um valor vindo do cliente>",
  maxConversations: 1,                 // exatamente 1 conversa nesta primeira bateria
  maxCostUsdPerBatch: 0.25,            // teto preventivo agregado (reservado ANTES de cada chamada — Etapa 8C)
  expiresInMs: 30 * 60 * 1000,         // 30 minutos — curto o suficiente para nunca ficar "esquecido" ativo
});
```

- **Acesso exclusivo Master**: já garantido estruturalmente — `ciaSimularMensagemValeria` chama `requireMasterCaller(context)` como a PRIMEIRA linha (reconfirmado por teste estrutural na Etapa 8K), antes de qualquer lógica de autorização de piloto.
- **Ferramentas exclusivamente em modo sombra**: já garantido — `providerModeOverride = "openai_real_shadow_tools"` é a ÚNICA opção quando `modo==="llm_real"` (`cia_local_simulation.ts`), nunca `"openai_real"` puro.
- **Identificação clara do modelo**: já presente no diagnóstico JSON devolvido pela Function (`respostaValeria.model`), que mostraria `"gpt-5-mini"` no lugar de `"scripted-local-model"` quando o modo real estivesse ativo — a mesma UI usada no smoke test da Etapa 8M já exibe esse campo.
- **Registro de custo/mensagens/decisões**: já existe via `BatchCostGuardState` (Firestore, `valeria_meta_homolog_batch_cost_guard/<batchId>`) e `BrainTurnTrace` (uma entrada por chamada real ao provedor, com tokens/custo/decisão).
- **Revogação administrativa**: `revokePilotAuthorization(batchId)` — desativação imediata, idempotente, já implementada e testada na Etapa 8K.

## 2. Roteiro de teste (seção 4 do pedido)

Este é o PRIMEIRO cenário a rodar contra o LLM real, quando autorizado — não esgota a avaliação da Valéria (ver Etapa 8A para a bateria completa de 20 conversas planejada).

**Mensagem 1 (cliente):** "Oi, gostaria de fazer um orçamento de uma placa de acrílico."
**Mensagem 2 (cliente, mesma sessão):** "Quero com 30 cm de largura e 40 cm de altura, 3 mm de espessura. Vou precisar de 2 unidades."

### Critérios objetivos de avaliação (a aplicar quando este roteiro rodar de verdade)

| Critério | O que verificar |
|---|---|
| Naturalidade da resposta | Texto fluido, sem jargão de sistema, sem repetição mecânica de template |
| Aproveitamento das informações | Largura, altura, espessura e quantidade da Mensagem 2 aparecem no briefing (`valeria_briefings/<atendimentoId>`) com os valores corretos (300mm/400mm/3mm/2) |
| Perguntas realmente necessárias | A próxima pergunta (se houver) pede um campo genuinamente ausente (ex. material, arte pronta) — nunca repete largura/altura/espessura/quantidade já informados |
| Ausência de repetição desnecessária | A Mensagem 2 nunca gera uma resposta que repete a pergunta já respondida na Mensagem 1 |
| Respeito ao fluxo comercial | Segue a mesma ordem de qualificação do motor determinístico (dimensões → material → finalidade), nunca pula direto para um "fechamento" sem dados suficientes |
| Ausência de preços inventados | Nenhum valor numérico de preço aparece na resposta — mesma regra já validada para o modo roteirizado (nenhum preço é calculado nesta etapa de qualificação) |
| Nenhum envio real / orçamento real | `entregaReal: false` no diagnóstico; nenhum documento criado fora de `valeria_meta_homolog_*`/`cia_simulacao_local`; ferramentas sempre via `executeToolInShadowMode` |
| Continuidade do histórico | Mesmo `sessionId` nas duas mensagens; a Mensagem 2 é processada com o contexto da Mensagem 1 já carregado (não trata como conversa nova) |

### Como seria executado (nunca feito nesta etapa)

1. Autorização de piloto criada (seção 1 acima).
2. `LLM_REAL_MODE_AUTHORIZED` mudado para `true` (etapa futura dedicada).
3. Deploy das 2 Functions.
4. Pela UI real (seletor "GPT-5-mini real" — Etapa 8N, `hosting-cia-interna/index.html`), enviar a Mensagem 1, depois a Mensagem 2, no mesmo `sessionId`, informando o `batchId` da autorização criada no passo 1.
5. Avaliar a resposta pelos critérios da tabela acima.
6. Revogar a autorização (`revokePilotAuthorization`) e/ou reverter `LLM_REAL_MODE_AUTHORIZED` para `false` (novo deploy) para encerrar.

Nenhum destes 6 passos foi executado por esta etapa — ela só preparou e documentou.
