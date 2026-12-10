/** Transição da Central para dados reais — processamento incremental (SINTÉTICO; nada ativado). */
import { ANALISE_REAL_HABILITADA, agregarPorDia, consolidarPeriodo, selecionarLote, type ConversaReal } from "../inteligencia/processamento_incremental";
import { conversasSinteticas, CATEGORIAS_CATALOGO_SINTETICAS } from "../inteligencia/dados_sinteticos";
import { gerarOportunidades } from "../inteligencia/oportunidades";

const T0 = Date.parse("2026-12-01T15:00:00Z");
const reais: ConversaReal[] = conversasSinteticas().map((c, i) => ({ ...c, updatedAt: T0 + (i % 5) * 86400e3 + i * 1000 }));

describe("processamento incremental", () => {
  test("trava de código: análise real desligada", () => expect(ANALISE_REAL_HABILITADA).toBe(false));
  test("lotes por cursor cobrem tudo uma única vez, sem testes/apagadas", () => {
    let cursor = 0, total = 0, ign = 0, passos = 0;
    for (;;) { const r = selecionarLote(reais, cursor, 10); if (r.cursor === cursor) break; total += r.lote.length; ign += r.ignoradas; cursor = r.cursor; passos++; }
    expect(total).toBe(56); expect(ign).toBe(2); expect(passos).toBe(6);
    expect(selecionarLote(reais, cursor, 10).lote).toHaveLength(0); // reexecução não reprocessa
  });
  test("agregado por dia sem identificadores nem trechos; soma dos dias = análise direta", () => {
    const dias = agregarPorDia(selecionarLote(reais, 0, 1000).lote, CATEGORIAS_CATALOGO_SINTETICAS);
    expect(dias.length).toBe(5);
    expect(JSON.stringify(dias)).not.toMatch(/12 garrafas|cadeira|syn_|atendimento/i);
    const inc = consolidarPeriodo(dias, 3).oportunidades.map((o) => `${o.id}:${o.evidencias.conversas}`).sort();
    const direto = gerarOportunidades(conversasSinteticas(), { categoriasCatalogo: CATEGORIAS_CATALOGO_SINTETICAS }).oportunidades.map((o) => `${o.id}:${o.evidencias.conversas}`).sort();
    expect(inc).toEqual(direto);
  });
  test("mínimo de ocorrências aplicado na soma do período", () => {
    const dias = agregarPorDia(selecionarLote(reais, 0, 1000).lote, CATEGORIAS_CATALOGO_SINTETICAS);
    expect(consolidarPeriodo(dias, 50).oportunidades).toHaveLength(0);
  });
});
