/**
 * conversation_viewer_html.test.ts — Fase 3.6G (2026-10-21).
 * Prova de forma (HTML bem formado, dados embutidos corretamente, nunca
 * uma quebra de tag <script>) e de segurança (conteúdo malicioso
 * embutido nos dados nunca quebra o documento nem é injetado como
 * innerHTML — a prova de runtime real fica no código-fonte do script
 * embutido, que só usa textContent, nunca verificável por jsdom aqui sem
 * um motor de navegador completo, documentado como limitação).
 */
import { renderConversationViewerHtml } from "../conversation_viewer_html";
import type { ConversationReportData } from "../conversation_report_types";

function minimalData(overrides: Partial<ConversationReportData> = {}): ConversationReportData {
  return {
    generatedAtIso: "2026-10-21T00:00:00.000Z",
    promptVersion: "v1.1.0-fase3.6e",
    scenarios: [],
    ...overrides,
  };
}

describe("renderConversationViewerHtml", () => {
  test("produz um documento HTML bem formado", () => {
    const html = renderConversationViewerHtml(minimalData());
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("<title>Valéria — Visualizador de Conversas de Teste");
    expect(html).toContain('id="report-data"');
  });

  test("nunca quebra a tag <script> quando os dados embutidos contêm '</script>' literal", () => {
    const data = minimalData({
      scenarios: [
        {
          scenarioId: "teste_xss",
          categoria: "caixa",
          titulo: "Tentativa de injeção",
          focoHistorico: [],
          status: "SIMULACAO_MOCK",
          model: "mock",
          promptVersion: "v1",
          providerName: "mock",
          executedAtIso: null,
          isPilot: false,
          turns: [
            {
              turnIndex: 0,
              clientMessage: "</script><script>window.__pwned = true;</script>",
              valeriaReply: "<img src=x onerror=alert(1)>",
              stopReason: "FINAL_TEXT",
              toolCalls: [],
              commercialDecision: null,
              nameIdentification: null,
              qualityFindings: [],
              tokens: { input: null, output: null, total: 0 },
              costUsd: null,
              latencyMs: 0,
              errors: [],
              technicalErrors: [],
              commercialFailures: [],
              briefingAfterTurn: null,
            },
          ],
        },
      ],
    });
    const html = renderConversationViewerHtml(data);
    // O JSON embutido nunca contém um "</script>" literal (sempre escapado) — garante que o parser HTML nunca fecha a tag <script id="report-data"> no meio dos dados.
    expect(html).not.toMatch(/<script[^>]*>[^<]*<\/script>\s*<script>[\s\S]*window\.__pwned/);
    const reportDataBlock = html.match(/<script id="report-data"[^>]*>([\s\S]*?)<\/script>/);
    expect(reportDataBlock).not.toBeNull();
    expect(reportDataBlock![1]).not.toContain("</script>");
    expect(reportDataBlock![1]).toContain("\\u003c/script>"); // "<" escapado (o suficiente para nunca fechar a tag), ">" sozinho é inofensivo
    // O JSON, depois de desescapado, preserva o conteúdo original (nunca perde dado, só nunca executa como tag).
    const parsed = JSON.parse(reportDataBlock![1]);
    expect(parsed.scenarios[0].turns[0].clientMessage).toContain("</script>");
  });

  test("renderiza mesmo com 0 cenários (nunca lança)", () => {
    expect(() => renderConversationViewerHtml(minimalData())).not.toThrow();
  });

  // FASE 3.6I — seção 5 do pedido: transcrição completa, versão do
  // prompt, identificação do cliente, ferramentas, atualizações de
  // briefing por turno, erros técnicos separados de falhas comerciais,
  // dados sintéticos claramente identificados.
  describe("Fase 3.6I — novos campos do visualizador", () => {
    function scenarioWith(overrides: Partial<ConversationReportData["scenarios"][number]> = {}) {
      return {
        scenarioId: "cenario_3_6i",
        categoria: "caixa",
        titulo: "Cenário Fase 3.6I",
        focoHistorico: [],
        status: "SIMULACAO_MOCK" as const,
        model: "mock",
        promptVersion: "v1.4.0-fase3.6h4",
        providerName: "mock",
        executedAtIso: null,
        isPilot: false,
        turns: [],
        ...overrides,
      };
    }

    test("usesSyntheticCatalogData:true é preservado no JSON embutido e o código do visualizador trata esse campo (banner de aviso)", () => {
      const html = renderConversationViewerHtml(minimalData({ scenarios: [scenarioWith({ usesSyntheticCatalogData: true })] }));
      const reportDataBlock = html.match(/<script id="report-data"[^>]*>([\s\S]*?)<\/script>/)![1];
      const parsed = JSON.parse(reportDataBlock.replace(/\\u003c/g, "<"));
      expect(parsed.scenarios[0].usesSyntheticCatalogData).toBe(true);
      expect(html).toContain("synthetic-banner");
      expect(html).toContain("DADOS SINTÉTICOS");
    });

    test("briefingAfterTurn é preservado no JSON embutido e o visualizador tem uma seção dedicada para ele", () => {
      const html = renderConversationViewerHtml(
        minimalData({
          scenarios: [
            scenarioWith({
              turns: [
                {
                  turnIndex: 0,
                  clientMessage: "Quero 3 caixas personalizadas 40x30x15, 3mm",
                  valeriaReply: "Entendido.",
                  stopReason: "FINAL_TEXT",
                  toolCalls: [],
                  commercialDecision: null,
                  nameIdentification: null,
                  qualityFindings: [],
                  tokens: { input: 10, output: 10, total: 20 },
                  costUsd: 0.001,
                  latencyMs: 100,
                  errors: [],
                  technicalErrors: [],
                  commercialFailures: [],
                  briefingAfterTurn: { qualificationStatus: "ROUTED_TO_CUSTOM", resolutionType: "CUSTOM_REQUIRED", quantity: 3, dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, thicknessMm: 3, materialId: null, temTampa: false, finalidadeUso: null },
                },
              ],
            }),
          ],
        })
      );
      const reportDataBlock = html.match(/<script id="report-data"[^>]*>([\s\S]*?)<\/script>/)![1];
      const parsed = JSON.parse(reportDataBlock.replace(/\\u003c/g, "<"));
      expect(parsed.scenarios[0].turns[0].briefingAfterTurn.thicknessMm).toBe(3);
      expect(html).toContain("Atualização do briefing após este turno");
    });

    test("technicalErrors e commercialFailures são preservados separadamente no JSON embutido e o visualizador os renderiza em seções distintas", () => {
      const html = renderConversationViewerHtml(
        minimalData({
          scenarios: [
            scenarioWith({
              turns: [
                {
                  turnIndex: 0,
                  clientMessage: "...",
                  valeriaReply: null,
                  stopReason: "COST_GUARD_BLOCKED",
                  toolCalls: [],
                  commercialDecision: null,
                  nameIdentification: null,
                  qualityFindings: [],
                  tokens: { input: null, output: null, total: 0 },
                  costUsd: 0,
                  latencyMs: 0,
                  errors: ['Nenhum texto final — stopReason="COST_GUARD_BLOCKED"'],
                  technicalErrors: ['Nenhum texto final — stopReason="COST_GUARD_BLOCKED"'],
                  commercialFailures: [],
                  briefingAfterTurn: null,
                },
              ],
            }),
          ],
        })
      );
      const reportDataBlock = html.match(/<script id="report-data"[^>]*>([\s\S]*?)<\/script>/)![1];
      const parsed = JSON.parse(reportDataBlock.replace(/\\u003c/g, "<"));
      expect(parsed.scenarios[0].turns[0].technicalErrors).toHaveLength(1);
      expect(parsed.scenarios[0].turns[0].commercialFailures).toHaveLength(0);
      expect(html).toContain("Erros TÉCNICOS");
      expect(html).toContain("Falhas COMERCIAIS");
    });
  });
});
