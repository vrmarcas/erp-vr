/**
 * custom_briefing_patch.test.ts — ValerIA 2.0, Fase C.1 (2026-09-19).
 * D. personalizado com informação parcial → TechnicalBriefing recebe
 * exatamente os campos informados, nunca inventa o que falta.
 */
import { buildCustomTechnicalBriefingPatch } from "../custom_briefing_patch";

describe("buildCustomTechnicalBriefingPatch", () => {
  test("sempre preserva baseCatalogGroupId/baseProductId/baseProductSku, mesmo todos null", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      baseCatalogGroupId: "caixa_tampa_de_correr",
      baseProductId: "C4TC3M",
      baseProductSku: "C4TC3M",
      receitaProductId: null,
      quantity: null,
      customDimensions: null,
      espessuraPadraoMmDoGrupo: null,
      thicknessMmAtual: null,
    });
    expect(patch.baseCatalogGroupId).toBe("caixa_tampa_de_correr");
    expect(patch.baseProductId).toBe("C4TC3M");
    expect(patch.baseProductSku).toBe("C4TC3M");
  });

  test("D. informação parcial (só quantidade) → só quantity no patch, dimensions/thicknessMm ausentes", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      baseCatalogGroupId: null,
      baseProductId: null,
      baseProductSku: null,
      receitaProductId: "Caixa",
      quantity: 20,
      customDimensions: null,
      espessuraPadraoMmDoGrupo: null,
      thicknessMmAtual: null,
    });
    expect(patch.quantity).toBe(20);
    expect(patch.dimensions).toBeUndefined();
    expect(patch.thicknessMm).toBeUndefined();
    expect(patch.productId).toBe("Caixa");
  });

  test("converte customDimensions de CM para MM corretamente (35x25x10cm -> 350/250/100mm)", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      baseCatalogGroupId: null,
      baseProductId: null,
      baseProductSku: null,
      receitaProductId: null,
      quantity: null,
      customDimensions: { larguraCm: 35, alturaCm: 25, profundidadeCm: 10 },
      espessuraPadraoMmDoGrupo: null,
      thicknessMmAtual: null,
    });
    expect(patch.dimensions).toEqual({ larguraMm: 350, alturaMm: 250, profundidadeMm: 100 });
  });

  test("espessura padrão do grupo só entra quando o briefing ainda não tem nenhuma (nunca sobrescreve o cliente)", () => {
    const semThicknessAtual = buildCustomTechnicalBriefingPatch({
      baseCatalogGroupId: null,
      baseProductId: null,
      baseProductSku: null,
      receitaProductId: null,
      quantity: null,
      customDimensions: null,
      espessuraPadraoMmDoGrupo: 4,
      thicknessMmAtual: null,
    });
    expect(semThicknessAtual.thicknessMm).toBe(4);

    const comThicknessJaInformada = buildCustomTechnicalBriefingPatch({
      baseCatalogGroupId: null,
      baseProductId: null,
      baseProductSku: null,
      receitaProductId: null,
      quantity: null,
      customDimensions: null,
      espessuraPadraoMmDoGrupo: 4,
      thicknessMmAtual: 6, // cliente já informou 6mm — default do grupo (4mm) NUNCA sobrescreve
    });
    expect(comThicknessJaInformada.thicknessMm).toBeUndefined();
  });

  test("sem quantity/dimensions/receita → patch mínimo, sem inventar nenhum campo técnico", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      baseCatalogGroupId: "caixa_tampa_de_correr",
      baseProductId: null,
      baseProductSku: null,
      receitaProductId: null,
      quantity: null,
      customDimensions: null,
      espessuraPadraoMmDoGrupo: null,
      thicknessMmAtual: null,
    });
    expect(Object.keys(patch).sort()).toEqual(["baseCatalogGroupId", "baseProductId", "baseProductSku"]);
  });
});

// Fase 3.6D ("qualificação comercial e orçamentos integrados", 2026-10-21)
describe("buildCustomTechnicalBriefingPatch — campos novos da Fase 3.6D", () => {
  const BASE = { baseCatalogGroupId: null, baseProductId: null, baseProductSku: null, receitaProductId: null, quantity: null, customDimensions: null, espessuraPadraoMmDoGrupo: null, thicknessMmAtual: null };

  test("adesivo/adesivoBranco — fórmula real já existente (pricing.ts), só alcançável pelo Meta a partir desta fase", () => {
    const patch = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { adesivo: true, adesivoBranco: false } });
    expect(patch.adesivo).toBe(true);
    expect(patch.adesivoBranco).toBe(false);
  });

  test("itensAdicionaisSolicitados — UNE com o que já estava gravado, nunca substitui nem perde item de outro turno", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      solicitacoesNaoSuportadasAtuais: ["gravacao"],
      categorySignals: { itensAdicionaisSolicitados: ["divisorias"] },
    });
    expect(patch.solicitacoesNaoSuportadas?.sort()).toEqual(["divisorias", "gravacao"]);
  });

  test("itensAdicionaisSolicitados repetido (mesmo item em dois turnos) — nunca duplica a chave", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      solicitacoesNaoSuportadasAtuais: ["gravacao"],
      categorySignals: { itensAdicionaisSolicitados: ["gravacao"] },
    });
    expect(patch.solicitacoesNaoSuportadas).toEqual(["gravacao"]);
  });

  // Fase 3.7F — achado real do Piloto Integrado 01 (OpenAI real,
  // 2026-10-22): "adesivo personalizado" chegou via itensAdicionaisSolicitados
  // (texto livre, sempre tratado como revisão humana) em vez do booleano
  // adesivo/adesivoBranco (precificado de verdade, pricing.ts) — a Valéria
  // disse "anotei" para um serviço que o sistema internamente marcava como
  // "não suportado". Normalização determinística corrige isso no backend,
  // independente do LLM acertar o campo certo da próxima vez.
  test("Fase 3.7F — 'adesivo personalizado' em itensAdicionaisSolicitados é normalizado para o booleano adesivo:true, NUNCA cai em solicitacoesNaoSuportadas", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      categorySignals: { itensAdicionaisSolicitados: ["adesivo personalizado"] },
    });
    expect(patch.adesivo).toBe(true);
    expect(patch.solicitacoesNaoSuportadas ?? []).not.toContain("adesivo personalizado");
    expect(patch.solicitacoesNaoSuportadas ?? []).toEqual([]);
  });

  test("Fase 3.7F — 'adesivo branco' é normalizado para o booleano adesivoBranco:true (mais específico que o alias genérico de adesivo)", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      categorySignals: { itensAdicionaisSolicitados: ["adesivo branco"] },
    });
    expect(patch.adesivoBranco).toBe(true);
    expect(patch.adesivo).toBeUndefined(); // não marca o alias genérico também — só o mais específico.
    expect(patch.solicitacoesNaoSuportadas ?? []).toEqual([]);
  });

  test("Fase 3.7F — adesivo:true explícito (categorySignals.adesivo) nunca é sobrescrito por um alias de itensAdicionaisSolicitados na MESMA chamada", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      categorySignals: { adesivo: false, itensAdicionaisSolicitados: ["adesivo personalizado"] },
    });
    expect(patch.adesivo).toBe(false); // o sinal explícito desta própria chamada sempre vence o alias do texto livre.
  });

  test("Fase 3.7F — itens genuinamente não suportados (gravação/divisórias) continuam indo para solicitacoesNaoSuportadas normalmente, mesmo misturados com um alias de adesivo", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      categorySignals: { itensAdicionaisSolicitados: ["gravacao", "adesivo personalizado", "divisorias"] },
    });
    expect(patch.adesivo).toBe(true);
    expect(patch.solicitacoesNaoSuportadas?.sort()).toEqual(["divisorias", "gravacao"]);
  });

  test("prazoSolicitadoISO — reaproveita dataNecessidadeCliente/wantsDeadlineCheck já existentes, nunca um campo de prazo novo", () => {
    const patch = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { prazoSolicitadoISO: "2026-11-01" } });
    expect(patch.dataNecessidadeCliente).toBe("2026-11-01");
    expect(patch.wantsDeadlineCheck).toBe(true);
  });

  test("troféu — tamanho/personalização são só informativos (nunca aparecem em technicalBriefingFingerprint, testado em technical_briefing.test.ts)", () => {
    const patch = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { trofeuTamanhoDesejado: "grande, uns 40cm", trofeuPersonalizacaoTexto: "Nome: João — Campeão 2026" } });
    expect(patch.trofeuTamanhoDesejado).toBe("grande, uns 40cm");
    expect(patch.trofeuPersonalizacaoTexto).toBe("Nome: João — Campeão 2026");
  });

  test("placa — ambiente é só capturado, nunca inferido/assumido quando ausente", () => {
    const semSinal = buildCustomTechnicalBriefingPatch({ ...BASE });
    expect(semSinal.placaAmbiente).toBeUndefined();
    const comSinal = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { placaAmbiente: "externo" } });
    expect(comSinal.placaAmbiente).toBe("externo");
  });

  test("placaNecessitaInstalacao:true — reaproveita os reason codes reais já existentes (montagem/deslocamento), nunca uma regra de preço nova", () => {
    const patch = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { placaNecessitaInstalacao: true } });
    expect(patch.placaNecessitaInstalacao).toBe(true);
    expect(patch.solicitacoesNaoSuportadas?.sort()).toEqual(["deslocamento", "montagem"]);
  });

  test("placaNecessitaInstalacao:true JUNTO com itensAdicionaisSolicitados — une os dois, nunca um sobrescreve o outro", () => {
    const patch = buildCustomTechnicalBriefingPatch({
      ...BASE,
      solicitacoesNaoSuportadasAtuais: ["gravacao"],
      categorySignals: { placaNecessitaInstalacao: true, itensAdicionaisSolicitados: ["impressao"] },
    });
    expect(patch.solicitacoesNaoSuportadas?.sort()).toEqual(["deslocamento", "gravacao", "impressao", "montagem"]);
  });

  // FASE 3.6H.3 — item 6 da auditoria do Piloto 02: cliente informou
  // "3mm" no 1º turno, depois corrigiu para "5mm" no 2º ("Pensando
  // melhor, pode ser 5mm em vez de 3mm."). Prova que uma correção
  // EXPLÍCITA do cliente substitui o valor anterior — nunca duas
  // espessuras contraditórias coexistindo.
  describe("correção explícita de espessura (3mm → 5mm) — achado real do Piloto 02", () => {
    test("1º turno: espessura '3mm' é parseada e gravada (thicknessMm:3)", () => {
      const patch1 = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { espessura: "3mm" } });
      expect(patch1.thicknessMm).toBe(3);
    });

    test("2º turno: espessura '5mm' SUBSTITUI o valor anterior (thicknessMmAtual:3) — nunca acumula/ignora a correção", () => {
      const patch2 = buildCustomTechnicalBriefingPatch({ ...BASE, thicknessMmAtual: 3, categorySignals: { espessura: "5mm" } });
      expect(patch2.thicknessMm).toBe(5);
    });

    test("mergeTechnicalBriefing aplica a substituição de verdade no briefing persistido — nunca mantém os dois valores", () => {
      const { mergeTechnicalBriefing } = require("../technical_briefing_store");
      const { emptyTechnicalBriefing } = require("../technical_briefing");
      const turno1 = mergeTechnicalBriefing(emptyTechnicalBriefing(), buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { espessura: "3mm" } }));
      expect(turno1.thicknessMm).toBe(3);
      const turno2 = mergeTechnicalBriefing(turno1, buildCustomTechnicalBriefingPatch({ ...BASE, thicknessMmAtual: turno1.thicknessMm, categorySignals: { espessura: "5mm" } }));
      expect(turno2.thicknessMm).toBe(5);
      expect(turno2.thicknessMm).not.toBe(3);
    });

    test("espessura ausente nesta chamada (sig.espessura undefined) NUNCA apaga um valor já confirmado — merge progressivo preservado", () => {
      const patch = buildCustomTechnicalBriefingPatch({ ...BASE, thicknessMmAtual: 5, categorySignals: { finalidadeUso: "presente" } });
      expect(patch.thicknessMm).toBeUndefined(); // ausente no patch = "não mude", nunca "zere"
    });
  });

  // FASE 3.6H.4 — ACHADO REAL (descoberto escrevendo o teste "12.
  // Preservação de campos já confirmados" pedido pelo usuário):
  // `parseCategorySignals` (meta_brain_tools.ts) usa `optBoolean`/`optString`,
  // que SEMPRE devolvem `null` (nunca `undefined`) para um campo ausente
  // do JSON enviado pelo LLM. Antes da correção, QUALQUER chamada com
  // `categoryQualificationSignals` preenchido (mesmo só com um campo
  // novo) sobrescrevia TODOS os outros campos booleanos/texto com
  // `null`, apagando temTampa/arquivoRecebido/temArte/etc. já
  // confirmados. Estes testes simulam exatamente o que `parseCategorySignals`
  // devolve (campos ausentes como `null`, nunca `undefined`) — é assim
  // que `buildCustomTechnicalBriefingPatch` recebe de verdade.
  describe("categoryQualificationSignals parcial NUNCA apaga outros campos já confirmados (achado real — Fase 3.6H.4)", () => {
    test("só espessura enviada (demais campos chegam como null, como o validador real devolve) — temTampa/arquivoRecebido/temArte NUNCA viram null no patch", () => {
      const patch = buildCustomTechnicalBriefingPatch({
        ...BASE,
        categorySignals: {
          espessura: "5mm",
          temTampa: null,
          tampaModelo: null,
          modeloReferencia: null,
          arquivoRecebido: null,
          conteudoDesejado: null,
          temArte: null,
          catalogoReferenciaOferecido: null,
          adesivo: null,
          adesivoBranco: null,
          trofeuTamanhoDesejado: null,
          trofeuPersonalizacaoTexto: null,
          placaAmbiente: null,
          placaNecessitaInstalacao: null,
          finalidadeUso: null,
        },
      });
      expect(patch.thicknessMm).toBe(5);
      for (const campo of [
        "temTampa", "tampaModelo", "modeloReferencia", "arquivoRecebido", "conteudoDesejado", "temArte",
        "catalogoReferenciaOferecido", "adesivo", "adesivoBranco", "trofeuTamanhoDesejado",
        "trofeuPersonalizacaoTexto", "placaAmbiente", "placaNecessitaInstalacao", "finalidadeUso",
      ] as const) {
        expect(patch[campo]).toBeUndefined(); // nunca null — nunca entra no patch, nunca apaga o que já estava confirmado
      }
    });

    test("ponta a ponta via mergeTechnicalBriefing — um valor já confirmado (temTampa:false) sobrevive a um patch posterior só de espessura", () => {
      const { mergeTechnicalBriefing } = require("../technical_briefing_store");
      const { emptyTechnicalBriefing } = require("../technical_briefing");
      const turno1 = mergeTechnicalBriefing(emptyTechnicalBriefing(), buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { temTampa: false } }));
      expect(turno1.temTampa).toBe(false);
      const turno2 = mergeTechnicalBriefing(turno1, buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { espessura: "5mm", temTampa: null } }));
      expect(turno2.temTampa).toBe(false); // nunca virou null
      expect(turno2.thicknessMm).toBe(5);
    });

    test("um valor explicitamente false continua sendo aplicado normalmente (false é um valor real, nunca confundido com 'ausente')", () => {
      const patch = buildCustomTechnicalBriefingPatch({ ...BASE, categorySignals: { temTampa: false } });
      expect(patch.temTampa).toBe(false);
    });
  });
});
