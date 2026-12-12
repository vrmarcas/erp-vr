import { aplicarContatoNoDict, esquecerContatoNoDict } from "../web_channel/contato_crm";
import { montarRegistroContato } from "../web_channel/captura_contato";
import { parseWebConfig } from "../web_channel/web_config";
import type { CrmLeadDict } from "../types";

const reg = (o: Parameters<typeof montarRegistroContato>[0]) => montarRegistroContato(o, "pol-1", [], 1_000);
const E = (atendimentoId: string, r: ReturnType<typeof reg>, nome: string | null = null) => ({ atendimentoId, registro: r, nome, isTest: false, nowIso: "2026-12-11T12:00:00.000Z" });

describe("P3 — contato voluntário → CRM existente", () => {
  test("cria lead novo no formato do Kanban (ia_novo, vitre), campanha desmarcada por padrão", () => {
    const { dict, acao, leadId } = aplicarContatoNoDict({}, E("atd1", reg({ opcao: "retorno_equipe", whatsapp: "(62) 99999-0001" }), "Ana"));
    expect(acao).toBe("criado");
    const l = dict[leadId] as Record<string, any>;
    expect(l).toMatchObject({ etapa: "ia_novo", marca: "vitre", tel: "+5562999990001", nome: "Ana", origem: "ValerIA — site" });
    expect(l.valeriaSite.podeReceberCampanhas).toBe(false);
  });

  test("deduplica pelo telefone em formato legado do ERP e NÃO altera etapa/temperatura/marca", () => {
    const base: CrmLeadDict = { L1: { id: "L1", nome: "Cliente antigo", tel: "(62) 9999-0001", etapa: "negociacao", marca: "vr", temp: "quente" } };
    const { dict, acao, leadId } = aplicarContatoNoDict(base, E("atd2", reg({ opcao: "link_continuar_compra", whatsapp: "62999990001" })));
    expect(acao).toBe("atualizado"); expect(leadId).toBe("L1");
    expect(dict.L1).toMatchObject({ etapa: "negociacao", marca: "vr", temp: "quente", tel: "(62) 9999-0001" });
    expect(Object.keys(dict)).toHaveLength(1);
  });

  test("deduplica por e-mail e pelo mesmo atendimento", () => {
    const base: CrmLeadDict = { L2: { id: "L2", nome: "X", tel: "", email: "Ana@Ex.com", etapa: "ia_novo", marca: "vitre" } };
    const a = aplicarContatoNoDict(base, E("atd3", reg({ opcao: "retorno_equipe", email: "ana@ex.com" })));
    expect(a.leadId).toBe("L2");
    const b = aplicarContatoNoDict(a.dict, E("atd3", reg({ opcao: "retorno_equipe", whatsapp: "11988887777" })));
    expect(b.leadId).toBe("L2"); expect(Object.keys(b.dict)).toHaveLength(1);
    expect((b.dict.L2 as any).tel).toBe("+5511988887777"); // completa só o que estava vazio
  });

  test("desmarcar a caixa depois NÃO revoga uma autorização de campanha dada antes (revogação é pedido próprio)", () => {
    const a = aplicarContatoNoDict({}, E("atd4", reg({ opcao: "retorno_equipe", whatsapp: "62999990002", aceitaCampanhas: true })));
    const b = aplicarContatoNoDict(a.dict, E("atd4", reg({ opcao: "retorno_equipe", whatsapp: "62999990002" })));
    expect((b.dict[b.leadId] as any).valeriaSite.podeReceberCampanhas).toBe(true);
    expect((b.dict[b.leadId] as any).valeriaSite.escolhasCampanha.map((x: any) => x.aceito)).toEqual([true, false]);
  });

  test("apagar a conversa: lead criado só por ela e intocado sai; lead do ERP só perde o vínculo", () => {
    const a = aplicarContatoNoDict({}, E("atd5", reg({ opcao: "retorno_equipe", whatsapp: "62999990003" })));
    const base: CrmLeadDict = { ...a.dict, L9: { id: "L9", nome: "Y", tel: "62999990004", etapa: "negociacao", marca: "vitre" } };
    const b = aplicarContatoNoDict(base, E("atd6", reg({ opcao: "retorno_equipe", whatsapp: "62999990004" })));
    const f5 = esquecerContatoNoDict(b.dict, "atd5");
    expect(f5.removidos).toBe(1); expect(f5.dict[a.leadId]).toBeUndefined();
    const f6 = esquecerContatoNoDict(f5.dict, "atd6");
    expect(f6.removidos).toBe(0); expect(f6.desvinculados).toBe(1);
    expect(f6.dict.L9).toMatchObject({ etapa: "negociacao" });
    expect((f6.dict.L9 as any).valeriaSite.atendimentoIds).toEqual([]);
  });

  test("lead criado pelo site mas já movido no Kanban não é apagado", () => {
    const a = aplicarContatoNoDict({}, E("atd7", reg({ opcao: "retorno_equipe", whatsapp: "62999990005" })));
    (a.dict[a.leadId] as any).etapa = "qualificando";
    expect(esquecerContatoNoDict(a.dict, "atd7")).toMatchObject({ removidos: 0, desvinculados: 1 });
  });

  test("configuração: captura fica fail-closed sem versão de política válida", () => {
    expect(parseWebConfig({ features: { contactCapture: true } }).contactPolicyVersion).toBeNull();
    expect(parseWebConfig({ features: { contactCapture: true } }).features.contactCapture).toBe(false); // sem versão: nem o /status oferece
    expect(parseWebConfig({ features: { contactCapture: true }, contactPolicyVersion: "pol-2026-12" }).features.contactCapture).toBe(true);
    expect(parseWebConfig({ features: { contactCapture: false }, contactPolicyVersion: "pol-2026-12" }).features.contactCapture).toBe(false); // versão sozinha não liga
    expect(parseWebConfig({ features: { contactCapture: true, cartAdd: true } }).features.cartAdd).toBe(true); // as demais flags não mudam
    expect(parseWebConfig({ contactPolicyVersion: "x" }).contactPolicyVersion).toBeNull();
    expect(parseWebConfig({ contactPolicyVersion: "pol-2026-12" }).contactPolicyVersion).toBe("pol-2026-12");
    expect(parseWebConfig({}).features.contactCapture).toBe(false);
  });
});
