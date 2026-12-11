import { humanRequestReply } from "../web_channel/web_turn";
import { DEFAULT_WEB_CONFIG, type WebChannelConfig } from "../web_channel/web_config";
import { buildWhatsappMessage } from "../web_channel/vitre_web_tools";

const horas = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", label: "de segunda a sexta, das 9h às 18h" };
const cfg = (teamHours: WebChannelConfig["teamHours"]): WebChannelConfig => ({ ...DEFAULT_WEB_CONFIG, teamHours, whatsappNumber: "5562999990970" });
// 2026-12-11 (quinta) 14h e 22h em Brasília (UTC−3)
const DENTRO = Date.UTC(2026, 11, 11, 17, 0), FORA = Date.UTC(2026, 11, 12, 1, 0), SABADO = Date.UTC(2026, 11, 12, 15, 0);

describe("Hotfix 2026-12-11 — atendimento humano pelo WhatsApp, sem espera no chat", () => {
  test("no horário: duas opções (WhatsApp oficial ou seguir com a ValerIA), nunca 'aguarde aqui'", () => {
    const r = humanRequestReply(cfg(horas), DENTRO);
    expect(r).toMatch(/WhatsApp oficial/); expect(r).toMatch(/sigo ajudando você por aqui/);
    expect(r).not.toMatch(/aguard|continuar o atendimento por aqui|encaminhei/i);
  });
  test("fora do horário (noite e fim de semana): aviso natural, sem prometer resposta imediata nem atendimento automático", () => {
    for (const t of [FORA, SABADO]) {
      const r = humanRequestReply(cfg(horas), t);
      expect(r).toMatch(/fora do horário de atendimento neste momento/); expect(r).toMatch(/posso continuar ajudando você por aqui/);
      expect(r).toMatch(/WhatsApp/); expect(r).toMatch(/no horário de atendimento/);
      expect(r).not.toMatch(/imediat|automátic|robô/i);
    }
  });
  test("pós-venda: pede número do pedido e fotos pelo WhatsApp; sem e-mail como canal prioritário", () => {
    const r = humanRequestReply(cfg(horas), DENTRO, "pos_venda");
    expect(r).toMatch(/número do pedido/); expect(r).not.toMatch(/e-?mail/i);
  });
  test("mensagem pré-preenchida em 1ª pessoa, com assunto e sem dados de contato", () => {
    const m = buildWhatsappMessage({ motivo: "pedido_do_cliente", produto: null, medidas: null, quantidade: null, personalizacao: null, observacao: null, assunto: "preciso de ajuda com um pedido" });
    expect(m).toMatch(/^Olá! Vim pelo atendimento da ValerIA/); expect(m).toMatch(/\*Assunto:\* preciso de ajuda com um pedido\./);
    expect(m).not.toMatch(/@|\d{8,}/);
  });
  test("fronteiras do horário oficial (seg–sex 9h–18h, Brasília = UTC−3), com a config de produção", () => {
    const br = (dia: number, h: number, m: number) => Date.UTC(2026, 11, dia, h + 3, m); // dezembro/2026: dia 14 = segunda
    const fora = (t: number) => /fora do horário/.test(humanRequestReply(cfg(horas), t));
    expect(fora(br(14, 8, 59))).toBe(true);  expect(fora(br(14, 9, 0))).toBe(false);
    expect(fora(br(18, 17, 59))).toBe(false); expect(fora(br(18, 18, 0))).toBe(true);   // sexta
    expect(fora(br(19, 12, 0))).toBe(true);  expect(fora(br(20, 12, 0))).toBe(true);    // sábado e domingo
  });
  test("sem horário cadastrado: nunca afirma que está fora do horário", () => { expect(humanRequestReply(cfg(null), Date.UTC(2026, 11, 12, 4, 0))).not.toMatch(/fora do horário/); });
});
