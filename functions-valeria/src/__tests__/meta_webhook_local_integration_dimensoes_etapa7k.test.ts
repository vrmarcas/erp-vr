/**
 * meta_webhook_local_integration_dimensoes_etapa7k.test.ts — Implantação
 * Controlada, Etapa 7K (2026-10-26).
 *
 * Testes puros (sem Emulator) de `extractScriptedSignals` cobrindo os 10
 * formatos de medida pedidos na auditoria dos 3 achados reais observados
 * na Central publicada (v8). Nunca o NLU real — este arquivo testa
 * exclusivamente o extrator roteirizado (mock), que só afeta cenários
 * sintéticos de homologação.
 */
import { extractScriptedSignals } from "../meta_webhook_local_integration";

describe("extractScriptedSignals — formatos de dimensão (Etapa 7K)", () => {
  test("1. '80 cm de largura por 50 cm de altura' — linguagem natural, reconfirmação (já funcionava)", () => {
    const s = extractScriptedSignals("80 cm de largura por 50 cm de altura");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("2. '80 cm por 50 cm' — Achado 1 real da Central, NOVO: 'por' sem os rótulos 'de largura'/'de altura'", () => {
    const s = extractScriptedSignals("80 cm por 50 cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("3. '80 por 50 cm' — unidade ausente no primeiro número: DELIBERADAMENTE não reconhecido (ambíguo)", () => {
    const s = extractScriptedSignals("80 por 50 cm");
    expect(s.dimensoesCm).toBeNull();
  });

  test("4. '80x50cm' — literal NxN cm, reconfirmação (já funcionava)", () => {
    const s = extractScriptedSignals("80x50cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("5. '80 × 50 cm' — separador Unicode '×' (multiplication sign), NOVO", () => {
    const s = extractScriptedSignals("80 × 50 cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("6. 'largura 80, altura 50, em centímetros' — DELIBERADAMENTE documentado como limitação (unidade destacada do número, ver relatório)", () => {
    const s = extractScriptedSignals("largura 80, altura 50, em centímetros");
    expect(s.dimensoesCm).toBeNull();
  });

  test("7. '0,8 m por 0,5 m' — metros, vírgula decimal brasileira, conversão m→cm, NOVO", () => {
    const s = extractScriptedSignals("0,8 m por 0,5 m");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
  });

  test("8. '800 mm por 500 mm' — já em mm, conversão mm→cm, NUNCA multiplicar de novo (NOVO)", () => {
    const s = extractScriptedSignals("800 mm por 500 mm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
    expect(s.thicknessMm).toBeNull(); // nenhuma espessura mencionada — "800"/"500" nunca vazam para thicknessMm
  });

  test("9. '80 cm por 50 cm, espessura 3 mm' — dimensão + espessura na mesma frase, os dois extraídos sem conflito (NOVO)", () => {
    const s = extractScriptedSignals("80 cm por 50 cm, espessura 3 mm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
    expect(s.thicknessMm).toBe(3);
  });

  test("10. 'caixa de 80 × 50 × 30 cm' — 3D com separador '×', profundidade extraída (NOVO)", () => {
    const s = extractScriptedSignals("caixa de 80 × 50 × 30 cm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: 30 });
    expect(s.categoriaComercial).toBe("caixa");
  });

  test("RE_DIMENSOES (3 números) também aceita '×' sem quebrar o literal 'x' ASCII já testado antes", () => {
    expect(extractScriptedSignals("40 x 30 x 15 cm").dimensoesCm).toEqual({ larguraCm: 40, alturaCm: 30, profundidadeCm: 15 });
    expect(extractScriptedSignals("40 × 30 × 15 cm").dimensoesCm).toEqual({ larguraCm: 40, alturaCm: 30, profundidadeCm: 15 });
  });

  test("espessura em mm isolada (resposta a pergunta direta, sem a palavra 'espessura') continua funcionando — nunca exigir a palavra 'espessura' no texto", () => {
    const s = extractScriptedSignals("Pode ser 5mm mesmo, confirmado.");
    expect(s.thicknessMm).toBe(5);
    expect(s.dimensoesCm).toBeNull();
  });

  test("não confunde espessura com profundidade no formato 3D 'por' (nenhum formato novo introduz essa ambiguidade)", () => {
    const s = extractScriptedSignals("caixa de 40 cm por 30 cm, profundidade 15 cm, espessura 3 mm");
    expect(s.dimensoesCm).toEqual({ larguraCm: 40, alturaCm: 30, profundidadeCm: null }); // 2D-por nunca captura profundidade — natural-language já cobre esse caso separadamente quando usa "cm de profundidade"
    expect(s.thicknessMm).toBe(3);
  });
});

describe("extractScriptedSignals — Achados reais da auditoria da Central (reprodução exata das frases)", () => {
  test("Achado 1 — 'Quero fazer uma placa de acrílico de 80 cm por 50 cm, com 3 mm de espessura.' agora extrai largura/altura/espessura juntos", () => {
    const s = extractScriptedSignals("Quero fazer uma placa de acrílico de 80 cm por 50 cm, com 3 mm de espessura.");
    expect(s.dimensoesCm).toEqual({ larguraCm: 80, alturaCm: 50, profundidadeCm: null });
    expect(s.thicknessMm).toBe(3);
    expect(s.categoriaComercial).toBe("placa");
  });

  test("Achado 2 — 'Quero uma caixa de acrílico.' (após troca) extrai quantity=1 — ver documentação da regra no relatório (não é bug introduzido por esta rodada)", () => {
    const s = extractScriptedSignals("Na verdade, mudei de ideia. Quero uma caixa de acrílico.");
    expect(s.categoriaComercial).toBe("caixa");
    expect(s.explicitProductChangeRequested).toBe(true);
    expect(s.dimensoesCm).toBeNull();
    // "uma" é reconhecido como numeral (1) pelo mesmo mecanismo que reconhece "três caixas" — colide
    // com o uso de "uma" como artigo indefinido. Ver relatório Etapa 7K, Achado 2, para a análise completa.
    expect(s.quantity).toBe(1);
  });

  test("Achado 3 — 'Troque por outra placa, de um modelo diferente. Ainda não sei as medidas nem a quantidade.' não extrai nenhum dado técnico novo", () => {
    const s = extractScriptedSignals("Troque por outra placa, de um modelo diferente. Ainda não sei as medidas nem a quantidade.");
    expect(s.categoriaComercial).toBe("placa");
    expect(s.explicitProductChangeRequested).toBe(true);
    expect(s.dimensoesCm).toBeNull();
    expect(s.quantity).toBeNull();
    expect(s.thicknessMm).toBeNull();
  });
});
