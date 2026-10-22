/**
 * meta_brain_interface.test.ts — Fase 2. Cobre cenário 30 (compatibilidade
 * com a interface de provider do projeto).
 *
 * `ai_provider.ts` (functions/src, outro codebase) já define o contrato
 * `{ readonly nome: string; sendMessage(ctx): Promise<Result> }` para o
 * loop Chatvolt. `ValeriaBrain` (meta_brain_interface.ts) segue
 * deliberadamente a MESMA forma estrutural — nome + um único método
 * assíncrono que recebe contexto e devolve um resultado opcional — para
 * que o padrão de "trocar o provedor sem tocar no chamador" já comprovado
 * para o Chatvolt se repita aqui. Os dois codebases são projetos npm
 * independentes (não importam um do outro), então a prova de
 * compatibilidade é estrutural/por forma, não por import direto.
 */
import { NoOpBrain, type ValeriaBrain, type InboundConversationEvent, type OutboundReplyRequest } from "../meta_brain_interface";
import type { MetaInboundMessage } from "../meta_types";

function makeEvent(): InboundConversationEvent {
  const message: MetaInboundMessage = {
    kind: "inbound_message",
    provider: "meta_whatsapp",
    phoneNumberId: "123",
    wabaId: "waba1",
    externalMessageId: "wamid.BRAIN1",
    from: "556299990000",
    timestampMs: Date.now(),
    direction: "inbound",
    type: "text",
    text: "oi",
    mediaRef: null,
    contextMessageId: null,
    profileName: null,
    dedupeKey: "wamid.BRAIN1",
    raw: {},
  };
  return { message, conversationState: { modoAtendimento: "ia", resolvido: false } };
}

describe("ValeriaBrain — forma estrutural compatível com AIProvider (functions/src/ai_provider.ts)", () => {
  test("NoOpBrain satisfaz a interface: tem 'nome' (string) e um único método assíncrono de tratamento de evento", () => {
    const brain: ValeriaBrain = new NoOpBrain();
    expect(typeof brain.nome).toBe("string");
    expect(typeof brain.handleInboundEvent).toBe("function");
  });

  test("handleInboundEvent nunca lança e sempre devolve Promise — mesmo contrato de nunca propagar exceção crua ao chamador que ai_provider.ts documenta para AIProviderResult", async () => {
    const brain = new NoOpBrain();
    await expect(brain.handleInboundEvent(makeEvent())).resolves.toBeNull();
  });

  test("NoOpBrain nunca produz uma OutboundReplyRequest nesta fase — garantia extra contra envio automático acidental", async () => {
    const brain = new NoOpBrain();
    const reply: OutboundReplyRequest | null = await brain.handleInboundEvent(makeEvent());
    expect(reply).toBeNull();
  });

  test("uma implementação alternativa de ValeriaBrain (simulando um futuro OpenAiBrain/AnthropicBrain) é aceita pelo tipo sem alterar o contrato", async () => {
    class FakeFutureBrain implements ValeriaBrain {
      readonly nome = "fake_future_llm";
      async handleInboundEvent(evt: InboundConversationEvent): Promise<OutboundReplyRequest | null> {
        return {
          kind: "text",
          to: evt.message.from,
          phoneNumberId: evt.message.phoneNumberId,
          text: "resposta gerada por um futuro LLM",
          replyToMessageId: evt.message.externalMessageId,
          idempotencyKey: `fake_${evt.message.externalMessageId}`,
        };
      }
    }
    const brain: ValeriaBrain = new FakeFutureBrain();
    const reply = await brain.handleInboundEvent(makeEvent());
    expect(reply?.to).toBe("556299990000");
  });
});
