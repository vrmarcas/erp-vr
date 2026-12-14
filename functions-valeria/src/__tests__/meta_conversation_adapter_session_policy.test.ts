/**
 * meta_conversation_adapter_session_policy.test.ts — "Operação Valéria",
 * correção pontual pós-primeiro-teste-real (2026-12-03).
 *
 * Testa `isSameActiveSession`/`trimToActiveSession` (meta_conversation_adapter.ts)
 * puras, sem Firestore — achado real do primeiro teste do Piloto 4:
 * histórico de semanas atrás contaminou uma pergunta genérica nova.
 */
import { isSameActiveSession, trimToActiveSession, SESSION_INACTIVITY_MS } from "../meta_conversation_adapter";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function msg(createdAt: number, text: string) {
  return { createdAt, text };
}

describe("isSameActiveSession", () => {
  test("gap pequeno (minutos) — mesma sessão", () => {
    expect(isSameActiveSession(1000, 1000 + 5 * 60 * 1000)).toBe(true);
  });
  test("gap exatamente no limiar (24h) — ainda mesma sessão (<=, nunca <)", () => {
    expect(isSameActiveSession(0, SESSION_INACTIVITY_MS)).toBe(true);
  });
  test("gap 1ms acima do limiar — sessão nova", () => {
    expect(isSameActiveSession(0, SESSION_INACTIVITY_MS + 1)).toBe(false);
  });
  test("gap de vários dias — sessão nova", () => {
    expect(isSameActiveSession(0, 5 * DAY)).toBe(false);
  });
});

describe("trimToActiveSession", () => {
  test("lista vazia — devolve vazia, nunca lança", () => {
    expect(trimToActiveSession([])).toEqual([]);
  });

  test("1. conversa recente — todas as mensagens dentro de minutos umas das outras: NADA é cortado", () => {
    const now = Date.now();
    const messages = [msg(now - 10 * 60 * 1000, "m1"), msg(now - 5 * 60 * 1000, "m2"), msg(now, "m3 (atual)")];
    expect(trimToActiveSession(messages)).toEqual(messages);
  });

  test("2. conversa antiga sozinha (sem mensagem nova) — gap grande só entre as 2 primeiras: mantém a sessão mais recente, mesmo que seja 'antiga' por si só", () => {
    const messages = [msg(0, "muito antiga, isolada"), msg(10 * DAY, "sessão B, msg1"), msg(10 * DAY + HOUR, "sessão B, msg2")];
    const result = trimToActiveSession(messages);
    expect(result.map((m) => m.text)).toEqual(["sessão B, msg1", "sessão B, msg2"]);
  });

  test("3. retomada depois de vários dias — só a mensagem nova sobrevive, histórico de dias atrás é cortado do CONTEXTO (nunca apagado do Firestore, isso é responsabilidade de quem persiste, não desta função pura)", () => {
    const now = Date.now();
    const messages = [msg(now - 10 * DAY, "antiga 1"), msg(now - 10 * DAY + HOUR, "antiga 2"), msg(now, "mensagem nova, hoje")];
    const result = trimToActiveSession(messages);
    expect(result.map((m) => m.text)).toEqual(["mensagem nova, hoje"]);
  });

  test("4. histórico antigo de OUTRO produto — mesmo número de telefone, conteúdo de semanas atrás sobre outro produto é isolado da pergunta nova", () => {
    const now = Date.now();
    const messages = [
      msg(now - 20 * DAY, "quero instalar uma placa nessa parede, você consegue avaliar o espaço?"),
      msg(now - 20 * DAY + 2 * HOUR, "envie outra foto com um objeto de referência"),
      msg(now, "olá, vocês trabalham com placas personalizadas?"),
    ];
    const result = trimToActiveSession(messages);
    expect(result).toHaveLength(1);
    expect(result[0].text).toBe("olá, vocês trabalham com placas personalizadas?");
  });

  test("múltiplos gaps antigos — só a sessão mais recente contígua sobrevive, mesmo com 3 sessões diferentes no histórico", () => {
    const now = Date.now();
    const messages = [
      msg(now - 30 * DAY, "sessão 1"),
      msg(now - 15 * DAY, "sessão 2, msg1"),
      msg(now - 15 * DAY + HOUR, "sessão 2, msg2"),
      msg(now - 2 * HOUR, "sessão 3 (atual), msg1"),
      msg(now, "sessão 3 (atual), msg2"),
    ];
    const result = trimToActiveSession(messages);
    expect(result.map((m) => m.text)).toEqual(["sessão 3 (atual), msg1", "sessão 3 (atual), msg2"]);
  });

  test("ordem cronológica é sempre preservada (nunca reordenada)", () => {
    const now = Date.now();
    const messages = [msg(now - 3 * 60 * 1000, "a"), msg(now - 2 * 60 * 1000, "b"), msg(now, "c")];
    expect(trimToActiveSession(messages).map((m) => m.text)).toEqual(["a", "b", "c"]);
  });

  test("limiar customizado — respeita o parâmetro, nunca hardcoded internamente", () => {
    const ONE_HOUR_THRESHOLD = 60 * 60 * 1000;
    const messages = [msg(0, "velha"), msg(2 * ONE_HOUR_THRESHOLD, "nova")];
    expect(trimToActiveSession(messages, ONE_HOUR_THRESHOLD).map((m) => m.text)).toEqual(["nova"]);
  });
});
