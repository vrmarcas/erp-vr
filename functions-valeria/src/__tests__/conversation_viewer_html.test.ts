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
});
