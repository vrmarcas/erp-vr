/**
 * confirmed_field_guard.test.ts — Fase 3.7G (2026-10-22).
 *
 * Testes PUROS (sem Firestore/Emulator) de `confirmed_field_guard.ts` —
 * a associação determinística entre evidência textual e o campo que ela
 * autoriza a alterar. Achado real da rodada: "qualquer dígito no texto"
 * era evidência DEMAIS — "Quero 20 unidades, mantendo as mesmas
 * medidas." tem um dígito ("20"), e isso bastava para também aceitar uma
 * tentativa (maliciosa ou não) de mudar `alturaMm`.
 */
import { mensagemTemEvidenciaPara, avaliarAtualizacaoDeCampoConfirmado, aplicarProtecaoDeCamposConfirmados } from "../confirmed_field_guard";
import { emptyTechnicalBriefing } from "../technical_briefing";
import type { TechnicalBriefing } from "../technical_briefing";

function briefingConfirmado(overrides: Partial<TechnicalBriefing> = {}): TechnicalBriefing {
  return {
    ...emptyTechnicalBriefing(),
    productId: "Caixa",
    dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 },
    quantity: 3,
    thicknessMm: 5,
    materialId: "cfg_0",
    categoriaComercial: "caixa",
    confirmedFields: ["productId", "larguraMm", "alturaMm", "profundidadeMm", "quantity", "materialId", "thicknessMm"],
    ...overrides,
  };
}

describe("mensagemTemEvidenciaPara — associação determinística por campo", () => {
  test("quantidade: '20 unidades' tem evidência de quantidade, nunca de altura/largura/profundidade/espessura", () => {
    const texto = "Quero 20 unidades, mantendo as mesmas medidas.";
    expect(mensagemTemEvidenciaPara(texto, "quantidade")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "altura")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "largura")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "profundidade")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "espessura")).toBe(false);
  });

  test("altura: 'a altura é 20 cm, não 30' tem evidência de altura, nunca de largura/profundidade", () => {
    const texto = "A altura é 20 cm, não 30.";
    expect(mensagemTemEvidenciaPara(texto, "altura")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "largura")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "profundidade")).toBe(false);
  });

  test("espessura: 'pode mudar a espessura para 5 mm' tem evidência de espessura, nunca de dimensões/quantidade", () => {
    const texto = "Pode mudar a espessura para 5 mm.";
    expect(mensagemTemEvidenciaPara(texto, "espessura")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "largura")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "quantidade")).toBe(false);
  });

  test("medida completa '40×30×15 cm' dá evidência às TRÊS dimensões juntas", () => {
    const texto = "Quero 5 caixas de 40×30×15 cm.";
    expect(mensagemTemEvidenciaPara(texto, "largura")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "altura")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "profundidade")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "quantidade")).toBe(true); // "5 caixas"
  });

  test("'a largura continua igual' tem evidência de largura (palavra presente) — a guarda de 'valor igual' protege o caso trivial", () => {
    expect(mensagemTemEvidenciaPara("A largura continua igual.", "largura")).toBe(true);
  });

  test("material: 'troque o material para acrílico' tem evidência de material, nunca de tampa/modelo", () => {
    const texto = "Troque o material para acrílico.";
    expect(mensagemTemEvidenciaPara(texto, "material")).toBe(true);
    expect(mensagemTemEvidenciaPara(texto, "tampa")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "modelo_sku")).toBe(false);
  });

  test("tampa: 'pode ser sem tampa' tem evidência de tampa", () => {
    expect(mensagemTemEvidenciaPara("Pode ser sem tampa.", "tampa")).toBe(true);
  });

  test("número não relacionado a nenhuma dimensão ('Te ligo às 18h') nunca dá evidência a nenhum campo numérico", () => {
    const texto = "Te ligo às 18h para fechar os detalhes.";
    expect(mensagemTemEvidenciaPara(texto, "quantidade")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "largura")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "altura")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "profundidade")).toBe(false);
    expect(mensagemTemEvidenciaPara(texto, "espessura")).toBe(false);
  });

  test("pergunta de preço ('Qual é o preço de 20 unidades?') TEM evidência de quantidade — deliberadamente baseado em evidência textual, nunca em intenção (seção 2 do pedido: nunca bloqueio absoluto)", () => {
    expect(mensagemTemEvidenciaPara("Qual é o preço de 20 unidades?", "quantidade")).toBe(true);
  });
});

describe("avaliarAtualizacaoDeCampoConfirmado — regra central", () => {
  test("campo ainda não confirmado sempre aceita, mesmo sem nenhuma evidência textual", () => {
    const r = avaliarAtualizacaoDeCampoConfirmado({ campo: "quantity", valorAtual: null, valorProposto: 3, jaConfirmado: false, classeEvidencia: "quantidade", currentMessageText: null, alteracaoExplicitaPorFuncionario: false });
    expect(r.aceitar).toBe(true);
  });

  test("valor proposto igual ao atual sempre aceita, mesmo sem evidência (nada muda de fato)", () => {
    const r = avaliarAtualizacaoDeCampoConfirmado({ campo: "quantity", valorAtual: 3, valorProposto: 3, jaConfirmado: true, classeEvidencia: "quantidade", currentMessageText: null, alteracaoExplicitaPorFuncionario: false });
    expect(r.aceitar).toBe(true);
  });

  test("alteração explícita de funcionário autorizado sempre aceita, mesmo sem evidência textual", () => {
    const r = avaliarAtualizacaoDeCampoConfirmado({ campo: "quantity", valorAtual: 3, valorProposto: 10, jaConfirmado: true, classeEvidencia: "quantidade", currentMessageText: null, alteracaoExplicitaPorFuncionario: true });
    expect(r.aceitar).toBe(true);
  });

  test("campo confirmado, valor diferente, SEM evidência e SEM autorização de funcionário — rejeita e registra a divergência com motivo", () => {
    const r = avaliarAtualizacaoDeCampoConfirmado({ campo: "alturaMm", valorAtual: 300, valorProposto: 200, jaConfirmado: true, classeEvidencia: "altura", currentMessageText: "Quero 20 unidades, mantendo as mesmas medidas.", alteracaoExplicitaPorFuncionario: false });
    expect(r.aceitar).toBe(false);
    if (!r.aceitar) {
      expect(r.divergencia.campo).toBe("alturaMm");
      expect(r.divergencia.valorAtual).toBe(300);
      expect(r.divergencia.valorProposto).toBe(200);
      expect(r.divergencia.motivo).toContain("alturaMm");
    }
  });
});

describe("aplicarProtecaoDeCamposConfirmados — cenário obrigatório da Fase 3.7G", () => {
  test("'Quero 20 unidades, mantendo as mesmas medidas.' — SÓ quantidade é atualizada; tentativa de alterar alturaMm para 200 é rejeitada", () => {
    const atual = briefingConfirmado();
    const patch = { quantity: 20, dimensions: { larguraMm: 400, alturaMm: 200, profundidadeMm: 150 } };
    const resultado = aplicarProtecaoDeCamposConfirmados(atual, patch, { currentMessageText: "Quero 20 unidades, mantendo as mesmas medidas." });

    expect(resultado.patchProtegido.quantity).toBe(20); // aceito — evidência de quantidade.
    expect(resultado.patchProtegido.dimensions?.alturaMm).toBe(300); // REJEITADO — preservado, nunca 200.
    expect(resultado.patchProtegido.dimensions?.larguraMm).toBe(400); // inalterado (mesmo valor).
    expect(resultado.patchProtegido.dimensions?.profundidadeMm).toBe(150); // inalterado (mesmo valor).
    expect(resultado.divergencias.map((d) => d.campo)).toEqual(["dimensions.alturaMm"]);
  });

  test("mensagem com múltiplos campos reais ('5 caixas de 40x30x15cm') — todos os campos mencionados são aceitos juntos", () => {
    const atual = briefingConfirmado({ quantity: 3, dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 } });
    const patch = { quantity: 5, dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 } };
    const resultado = aplicarProtecaoDeCamposConfirmados(atual, patch, { currentMessageText: "Quero 5 caixas de 40x30x15cm." });
    expect(resultado.patchProtegido.quantity).toBe(5);
    expect(resultado.divergencias).toEqual([]);
  });

  test("correção de unidade diferente ('a espessura agora é 0,5cm') — aceita porque a palavra 'espessura' está presente, mesmo em outra unidade", () => {
    const atual = briefingConfirmado({ thicknessMm: 5 });
    const patch = { thicknessMm: 5.5 }; // já convertido para mm pelo chamador — este módulo nunca faz conversão de unidade.
    const resultado = aplicarProtecaoDeCamposConfirmados(atual, patch, { currentMessageText: "A espessura agora é 0,5cm." });
    expect(resultado.patchProtegido.thicknessMm).toBe(5.5);
    expect(resultado.divergencias).toEqual([]);
  });
});
