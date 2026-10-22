/**
 * conversation_viewer_html.ts — Fase 3.6G (2026-10-21).
 *
 * Gera um ÚNICO arquivo HTML autocontido (dados embutidos, nunca um
 * `fetch` de JSON externo — evita o problema de CORS de `file://` e a
 * dependência de um servidor local) — abre direto no navegador, sem
 * deploy, sem depender do Firestore Emulator estar rodando.
 *
 * SEGURANÇA (seção 4 do pedido): todo texto vindo de dados (mensagem do
 * cliente, resposta da Valéria, argumentos/; resultados de ferramenta)
 * é renderizado SEMPRE via `textContent`, nunca `innerHTML` — nenhuma
 * string de dado é interpretada como HTML/JS, mesmo que contenha tags ou
 * scripts. O próprio JSON embutido é escapado contra o caractere `<`
 * para nunca fechar a tag `<script>` prematuramente.
 */
import type { ConversationReportData } from "./conversation_report_types";

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  NAO_EXECUTADO: { label: "NÃO EXECUTADO", color: "#9ca3af" },
  SIMULACAO_MOCK: { label: "SIMULAÇÃO COM MOCK", color: "#f59e0b" },
  EXECUTADO_OPENAI_REAL: { label: "EXECUTADO COM OPENAI REAL", color: "#2563eb" },
  ERRO_TECNICO: { label: "ERRO TÉCNICO", color: "#dc2626" },
};

const REVIEW_LABELS: Record<string, string> = {
  RESPOSTA_ADEQUADA: "Resposta adequada",
  RESPOSTA_INADEQUADA: "Resposta inadequada",
  ERRO_DE_INTERPRETACAO: "Erro de interpretação",
  PERGUNTA_DESNECESSARIA: "Pergunta desnecessária",
  INFORMACAO_INVENTADA: "Informação inventada",
  ENCAMINHAMENTO_PREMATURO: "Encaminhamento prematuro",
  OUTRO_PROBLEMA: "Outro problema",
};

/** Explicação curta do "porquê" de cada nextAction — só texto estático, nunca inventado a partir do trace (seção 2 do pedido: "nunca invente justificativas"). Ausente da lista = sem explicação disponível (mostrado como tal, nunca omitido silenciosamente). */
const NEXT_ACTION_RATIONALE: Record<string, string> = {
  ASK_MODEL: "Backend ainda não identificou o modelo/grupo de catálogo.",
  ASK_SIZE: "Medida/tamanho ainda não confirmado.",
  ASK_QUANTITY: "Quantidade ainda não confirmada.",
  ASK_PURPOSE: "Finalidade de uso ainda não informada — orienta espessura/material/tampa.",
  ASK_THICKNESS: "Espessura ainda não confirmada.",
  ASK_MATERIAL: "Material ainda não confirmado.",
  ASK_LID: "Backend ainda não sabe se a peça tem tampa.",
  ASK_LID_MODEL: "Cliente confirmou tampa, mas o modelo ainda não foi informado.",
  ASK_REFERENCE_MODEL: "Troféu sem modelo/referência informado ainda.",
  ASK_FOR_ART_FILE: "Cliente tem arte, mas o arquivo ainda não foi recebido.",
  CONFIRM_FILE_IS_PRODUCTION_READY: "Arquivo recebido, mas ainda não confirmado como pronto para produção (nunca assumido automaticamente).",
  OFFER_REFERENCE_CATALOG: "Cliente não tem modelo — backend decidiu oferecer o catálogo de referência.",
  ASK_WALL_SPACE: "Medida da placa ainda não informada — pergunta pelo espaço disponível antes de sugerir número.",
  ASK_HAS_ART: "Backend ainda não sabe se o cliente já tem arte pronta.",
  ASK_ART_OR_CONTENT: "Cliente não tem arte — backend pede o conteúdo desejado.",
  ASK_TROFEU_SIZE: "Tamanho do troféu ainda não informado (não afeta preço, só o briefing de handoff).",
  REQUEST_QUOTE_REVIEW: "Backend já criou o rascunho e acionou a revisão humana nesta mesma chamada.",
  READY_FOR_QUOTE_REVIEW: "Dados completos, mas nenhuma ação real foi executada nesta chamada (ex.: modo sombra).",
  REQUEST_PRODUCT_MAPPING_REVIEW: "Modelo comercial reconhecido, mas sem productId mapeado — backend já acionou revisão humana.",
  ESCALATE_UNSUPPORTED: "Categoria fora de qualquer catálogo ativo — backend decidiu escalar.",
  CONTINUE_CUSTOM_TECHNICAL_BRIEFING: "Backend seedou o briefing personalizado, mas sem um próximo campo específico calculado ainda.",
  CUSTOM_QUOTE_DRAFT_PENDING_REVIEW: "Backend calculou um preço real e já criou o rascunho de orçamento (erp_vr/orcamentos, pendente de revisão) — nunca informar o valor ao cliente, nunca repetir o briefing.",
  CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED: "Backend não conseguiu calcular automaticamente (sem receita canônica/troféu/item não suportado) e acionou revisão humana sem nenhum preço — nunca insinuar que existe um valor.",
  CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW: "Cliente alterou uma especificação depois que um rascunho/revisão já existia — backend acionou uma NOVA revisão (nunca recriou o orçamento) — avisar que a equipe vai conferir de novo, nunca reafirmar os dados antigos.",
  CONFIRM_CATALOG_OPTION: "Backend sugeriu uma opção de catálogo e aguarda confirmação do cliente.",
};

function escapeForScriptTag(json: string): string {
  return json.replace(/</g, "\\u003c");
}

export function renderConversationViewerHtml(data: ConversationReportData): string {
  const embeddedJson = escapeForScriptTag(JSON.stringify(data));

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Valéria — Visualizador de Conversas de Teste (Fase 3.6G)</title>
<style>
  :root {
    --bg: #0b141a; --panel: #111b21; --panel2: #1f2c33; --border: #2a3942;
    --text: #e9edef; --muted: #8696a0; --accent: #00a884; --client-bubble: #202c33; --valeria-bubble: #005c4b;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; background: var(--bg); color: var(--text); }
  #app { display: grid; grid-template-columns: 300px 1fr 360px; height: 100vh; }
  #sidebar { background: var(--panel); border-right: 1px solid var(--border); overflow-y: auto; }
  #sidebar h1 { font-size: 14px; padding: 14px; margin: 0; border-bottom: 1px solid var(--border); }
  .banner { background: #3b2f0b; color: #f5c84c; font-size: 12px; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .scenario-item { padding: 10px 14px; border-bottom: 1px solid var(--border); cursor: pointer; }
  .scenario-item:hover { background: var(--panel2); }
  .scenario-item.active { background: var(--panel2); border-left: 3px solid var(--accent); }
  .scenario-title { font-size: 13px; font-weight: 600; }
  .scenario-meta { font-size: 11px; color: var(--muted); margin-top: 2px; }
  .badge { display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; color: #0b141a; margin-top: 4px; }
  #chat { overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
  #chat-header { padding: 10px 16px; border-bottom: 1px solid var(--border); background: var(--panel); font-size: 13px; color: var(--muted); }
  .bubble-row { display: flex; }
  .bubble-row.client { justify-content: flex-start; }
  .bubble-row.valeria { justify-content: flex-end; }
  .bubble { max-width: 70%; padding: 8px 12px; border-radius: 8px; font-size: 14px; line-height: 1.4; white-space: pre-wrap; cursor: default; }
  .bubble.client { background: var(--client-bubble); }
  .bubble.valeria { background: var(--valeria-bubble); cursor: pointer; }
  .bubble.valeria:hover { outline: 2px solid var(--accent); }
  .bubble.valeria.reviewed { outline: 2px solid #f5c84c; }
  .bubble-empty { color: #dc2626; font-style: italic; font-size: 13px; }
  #inspector { background: var(--panel); border-left: 1px solid var(--border); overflow-y: auto; padding: 14px; font-size: 13px; }
  #inspector h2 { font-size: 13px; margin: 0 0 8px; }
  #inspector h3 { font-size: 12px; color: var(--muted); margin: 14px 0 4px; text-transform: uppercase; }
  #inspector .kv { margin-bottom: 3px; }
  #inspector .kv b { color: var(--muted); font-weight: 500; }
  #inspector pre { background: var(--panel2); padding: 6px; border-radius: 4px; font-size: 11px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
  #inspector .finding { background: #3b1414; border-left: 3px solid #dc2626; padding: 4px 8px; margin-bottom: 4px; font-size: 12px; }
  #inspector .finding-technical { background: #3b2a14; border-left: 3px solid #f59e0b; }
  #inspector .finding-commercial { background: #3b1414; border-left: 3px solid #dc2626; }
  .synthetic-banner { background: #3b2a14; border: 1px solid #f59e0b; color: #fbbf24; padding: 8px 14px; margin: 8px 14px; border-radius: 4px; font-size: 12px; font-weight: 700; }
  .review-btn { display: block; width: 100%; text-align: left; background: var(--panel2); border: 1px solid var(--border); color: var(--text); padding: 6px 8px; margin-bottom: 4px; border-radius: 4px; cursor: pointer; font-size: 12px; }
  .review-btn.selected { background: var(--accent); color: #06231c; font-weight: 700; }
  textarea { width: 100%; background: var(--panel2); color: var(--text); border: 1px solid var(--border); border-radius: 4px; padding: 6px; font-size: 12px; margin-top: 4px; }
  button.main { background: var(--accent); color: #06231c; border: none; padding: 6px 12px; border-radius: 4px; font-weight: 700; cursor: pointer; font-size: 12px; }
  #export-bar { padding: 8px 14px; border-top: 1px solid var(--border); display: flex; gap: 8px; }
  .empty-state { padding: 40px; color: var(--muted); text-align: center; }
  .legend { font-size: 10px; padding: 8px 14px; color: var(--muted); border-top: 1px solid var(--border); }
  .legend div { margin-bottom: 2px; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; }
</style>
</head>
<body>
<div id="app">
  <div id="sidebar">
    <h1>Valéria — 12+2 cenários (Fase 3.6F/G)</h1>
    <div class="banner">⚠️ Dados marcados "SIMULAÇÃO COM MOCK" NUNCA são respostas reais da OpenAI — são texto roteirizado à mão para demonstrar o visualizador.</div>
    <div id="scenario-list"></div>
    <div class="legend" id="legend"></div>
  </div>
  <div style="display:flex; flex-direction:column;">
    <div id="chat-header">Selecione um cenário à esquerda.</div>
    <div id="chat"><div class="empty-state">Nenhum cenário selecionado.</div></div>
  </div>
  <div id="inspector">
    <div class="empty-state">Clique numa resposta da Valéria para inspecionar.</div>
  </div>
</div>
<script id="report-data" type="application/json">${embeddedJson}</script>
<script>
(function () {
  "use strict";
  var DATA = JSON.parse(document.getElementById("report-data").textContent);
  var STATUS_LABELS = ${JSON.stringify(STATUS_LABELS)};
  var REVIEW_LABELS = ${JSON.stringify(REVIEW_LABELS)};
  var NEXT_ACTION_RATIONALE = ${JSON.stringify(NEXT_ACTION_RATIONALE)};
  var STORAGE_KEY = "valeria_conversation_reviews_v1";

  function loadReviews() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch (e) { return {}; }
  }
  function saveReviews(reviews) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(reviews)); } catch (e) { /* localStorage indisponível (ex.: file:// em alguns navegadores) — exportação JSON continua funcionando. */ }
  }
  var reviews = loadReviews();
  function reviewKey(scenarioId, turnIndex) { return scenarioId + "::" + turnIndex; }

  var selectedScenario = null;
  var selectedTurn = null;

  function el(tag, props) {
    var e = document.createElement(tag);
    if (props) for (var k in props) { if (k === "class") e.className = props[k]; else if (k === "text") e.textContent = props[k]; else e.setAttribute(k, props[k]); }
    return e;
  }

  function renderSidebar() {
    var list = document.getElementById("scenario-list");
    list.innerHTML = "";
    DATA.scenarios.forEach(function (s) {
      var item = el("div", { class: "scenario-item" + (selectedScenario === s.scenarioId ? " active" : "") });
      var title = el("div", { class: "scenario-title", text: (s.isPilot ? "★ " : "") + s.titulo });
      var meta = el("div", { class: "scenario-meta", text: s.categoria.toUpperCase() + " · " + (s.model || "sem modelo") });
      var statusInfo = STATUS_LABELS[s.status] || { label: s.status, color: "#666" };
      var badge = el("span", { class: "badge", text: statusInfo.label });
      badge.style.background = statusInfo.color;
      item.appendChild(title); item.appendChild(meta); item.appendChild(badge);
      item.addEventListener("click", function () { selectedScenario = s.scenarioId; selectedTurn = null; renderAll(); });
      list.appendChild(item);
    });

    var legend = document.getElementById("legend");
    legend.innerHTML = "";
    Object.keys(STATUS_LABELS).forEach(function (k) {
      var row = el("div");
      var dot = el("span", { class: "dot" }); dot.style.background = STATUS_LABELS[k].color;
      row.appendChild(dot); row.appendChild(document.createTextNode(STATUS_LABELS[k].label));
      legend.appendChild(row);
    });
    var row2 = el("div", { text: "APROVADO / REPROVADO — definidos pela sua revisão manual, nunca pelo gerador." });
    legend.appendChild(row2);
  }

  function findScenario(id) { return DATA.scenarios.filter(function (s) { return s.scenarioId === id; })[0] || null; }

  function renderChat() {
    var header = document.getElementById("chat-header");
    var chat = document.getElementById("chat");
    chat.innerHTML = "";
    var s = findScenario(selectedScenario);
    if (!s) { header.textContent = "Selecione um cenário à esquerda."; chat.appendChild(el("div", { class: "empty-state", text: "Nenhum cenário selecionado." })); return; }

    header.textContent = s.titulo + " — modelo: " + (s.model || "—") + " — versão do prompt: " + (s.promptVersion || "—") + " — executado em: " + (s.executedAtIso || "nunca executado");

    if (s.usesSyntheticCatalogData) {
      var syntheticBanner = el("div", { class: "synthetic-banner", text: "⚠ DADOS SINTÉTICOS — este cenário usa o catálogo de teste (marcador [TESTE]), nunca produtos/preços reais da VR Marcas." });
      chat.appendChild(syntheticBanner);
    }

    if (s.turns.length === 0) {
      chat.appendChild(el("div", { class: "empty-state", text: "NÃO EXECUTADO — nenhuma conversa foi rodada para este cenário ainda." }));
      return;
    }

    s.turns.forEach(function (t) {
      var rowClient = el("div", { class: "bubble-row client" });
      var bubbleClient = el("div", { class: "bubble client", text: t.clientMessage });
      rowClient.appendChild(bubbleClient);
      chat.appendChild(rowClient);

      var rowValeria = el("div", { class: "bubble-row valeria" });
      var reviewed = !!reviews[reviewKey(s.scenarioId, t.turnIndex)];
      if (t.valeriaReply) {
        var bubbleValeria = el("div", { class: "bubble valeria" + (reviewed ? " reviewed" : ""), text: t.valeriaReply });
        bubbleValeria.addEventListener("click", function () { selectedTurn = t.turnIndex; renderAll(); });
        rowValeria.appendChild(bubbleValeria);
      } else {
        var bubbleEmpty = el("div", { class: "bubble valeria bubble-empty", text: "(sem resposta — stopReason: " + t.stopReason + ")" });
        bubbleEmpty.addEventListener("click", function () { selectedTurn = t.turnIndex; renderAll(); });
        rowValeria.appendChild(bubbleEmpty);
      }
      chat.appendChild(rowValeria);
    });
  }

  function kv(parent, label, value) {
    var row = el("div", { class: "kv" });
    var b = el("b", { text: label + ": " });
    row.appendChild(b);
    row.appendChild(document.createTextNode(value === null || value === undefined || value === "" ? "—" : String(value)));
    parent.appendChild(row);
  }

  function renderInspector() {
    var box = document.getElementById("inspector");
    box.innerHTML = "";
    var s = findScenario(selectedScenario);
    if (!s || selectedTurn === null) { box.appendChild(el("div", { class: "empty-state", text: "Clique numa resposta da Valéria para inspecionar." })); return; }
    var t = s.turns.filter(function (x) { return x.turnIndex === selectedTurn; })[0];
    if (!t) { box.appendChild(el("div", { class: "empty-state", text: "Turno não encontrado." })); return; }

    box.appendChild(el("h2", { text: "Turno " + (t.turnIndex + 1) }));

    box.appendChild(el("h3", { text: "Identificação por nome (Fase 3.6G.1)" }));
    if (t.nameIdentification) {
      kv(box, "Nome identificado", t.nameIdentification.firstName);
      kv(box, "Origem", t.nameIdentification.origem);
      kv(box, "Nível de confiança", t.nameIdentification.nivelConfianca);
      kv(box, "Valéria já perguntou nesta atendimento", t.nameIdentification.jaPerguntado ? "sim" : "não");
      kv(box, "Informado espontaneamente", t.nameIdentification.informadoEspontaneamente ? "sim" : "não");
      kv(box, "Backend sugeriu perguntar NESTE turno", t.nameIdentification.suggestAskNameThisTurn ? "sim" : "não");
    } else {
      box.appendChild(el("div", { text: "Sem dado de identificação por nome neste turno (nenhuma chamada de atualizar_qualificacao trouxe isso, ou a identidade não pôde ser resolvida) — nunca inventado." }));
    }

    box.appendChild(el("h3", { text: "O que o backend decidiu" }));
    if (t.commercialDecision) {
      kv(box, "qualificationStatus", t.commercialDecision.qualificationStatus);
      kv(box, "nextAction", t.commercialDecision.nextAction);
      kv(box, "Campos faltantes", (t.commercialDecision.missingFields || []).join(", ") || "nenhum");
      var rationale = t.commercialDecision.nextAction ? NEXT_ACTION_RATIONALE[t.commercialDecision.nextAction] : null;
      kv(box, "Por que essa ação (nunca inventado — só explicação estática documentada)", rationale || "sem explicação documentada para esta ação");
    } else {
      box.appendChild(el("div", { text: "Nenhuma decisão comercial estruturada registrada neste turno (nenhuma ferramenta de qualificação foi chamada, ou o resultado não ficou disponível no trace)." }));
    }

    box.appendChild(el("h3", { text: "Ferramentas chamadas" }));
    if (t.toolCalls.length === 0) {
      box.appendChild(el("div", { text: "Nenhuma ferramenta chamada neste turno." }));
    } else {
      t.toolCalls.forEach(function (tc) {
        kv(box, "Ferramenta", tc.toolName + (tc.simulated ? " (SIMULADO)" : "") + (tc.ok ? " — ok" : " — erro: " + tc.errorCode));
        var pre = el("pre", { text: JSON.stringify({ arguments: tc.arguments, resultData: tc.resultData }, null, 2) });
        box.appendChild(pre);
      });
    }

    box.appendChild(el("h3", { text: "Possíveis violações da Instrução-Mãe (heurística automática — nunca um julgamento certo, ver meta_brain_quality_evaluator.ts)" }));
    if (t.qualityFindings.length === 0) {
      box.appendChild(el("div", { text: "Nenhum achado automático neste turno." }));
    } else {
      t.qualityFindings.forEach(function (f) {
        box.appendChild(el("div", { class: "finding", text: f.code + " — " + f.detail }));
      });
    }

    box.appendChild(el("h3", { text: "Atualização do briefing após este turno" }));
    if (t.briefingAfterTurn) {
      var bf = t.briefingAfterTurn;
      kv(box, "qualificationStatus (draft)", bf.qualificationStatus);
      kv(box, "resolutionType (draft)", bf.resolutionType);
      kv(box, "Quantidade", bf.quantity);
      kv(box, "Dimensões (mm)", bf.dimensions ? (bf.dimensions.larguraMm + "x" + bf.dimensions.alturaMm + "x" + (bf.dimensions.profundidadeMm ?? "—")) : null);
      kv(box, "Espessura (mm)", bf.thicknessMm);
      kv(box, "Material", bf.materialId);
      kv(box, "Tem tampa", bf.temTampa === null ? null : (bf.temTampa ? "sim" : "não"));
      kv(box, "Finalidade de uso", bf.finalidadeUso);
    } else {
      box.appendChild(el("div", { text: "Nenhum estado comercial (draft/briefing) registrado ainda para esta conversa neste turno." }));
    }

    box.appendChild(el("h3", { text: "Tokens / custo / latência" }));
    kv(box, "Tokens (entrada/saída/total)", (t.tokens.input ?? "—") + " / " + (t.tokens.output ?? "—") + " / " + t.tokens.total);
    kv(box, "Custo estimado (USD)", t.costUsd === null ? "— (mock, sem custo real)" : "$" + t.costUsd.toFixed(6));
    kv(box, "Latência (ms)", t.latencyMs);
    kv(box, "stopReason", t.stopReason);
    if (t.technicalErrors && t.technicalErrors.length > 0) {
      box.appendChild(el("h3", { text: "Erros TÉCNICOS (infraestrutura/limite — nunca uma decisão comercial)" }));
      t.technicalErrors.forEach(function (e) { box.appendChild(el("div", { class: "finding finding-technical", text: e })); });
    }
    if (t.commercialFailures && t.commercialFailures.length > 0) {
      box.appendChild(el("h3", { text: "Falhas COMERCIAIS (decisão/validação de negócio)" }));
      t.commercialFailures.forEach(function (e) { box.appendChild(el("div", { class: "finding finding-commercial", text: e })); });
    }
    if (t.errors.length > 0 && (!t.technicalErrors || t.technicalErrors.length === 0) && (!t.commercialFailures || t.commercialFailures.length === 0)) {
      box.appendChild(el("h3", { text: "Erros identificados (não classificados)" }));
      t.errors.forEach(function (e) { box.appendChild(el("div", { class: "finding", text: e })); });
    }

    renderReviewForm(box, s.scenarioId, t.turnIndex);
  }

  function renderReviewForm(box, scenarioId, turnIndex) {
    box.appendChild(el("h3", { text: "Sua avaliação manual (armazenada só no seu navegador — nunca sobrescreve a transcrição original)" }));
    var key = reviewKey(scenarioId, turnIndex);
    var current = reviews[key] || { verdict: null, observacao: "", respostaEsperada: "" };

    var btnWrap = el("div");
    Object.keys(REVIEW_LABELS).forEach(function (code) {
      var btn = el("button", { class: "review-btn" + (current.verdict === code ? " selected" : ""), text: REVIEW_LABELS[code] });
      btn.addEventListener("click", function () {
        current.verdict = code;
        reviews[key] = current;
        saveReviews(reviews);
        renderAll();
      });
      btnWrap.appendChild(btn);
    });
    box.appendChild(btnWrap);

    var obsLabel = el("div", { text: "Observação:" });
    var obsArea = el("textarea", { rows: "3" });
    obsArea.value = current.observacao || "";
    obsArea.addEventListener("input", function () { current.observacao = obsArea.value; reviews[key] = current; saveReviews(reviews); });
    box.appendChild(obsLabel); box.appendChild(obsArea);

    var expLabel = el("div", { text: "Resposta esperada (opcional):" });
    var expArea = el("textarea", { rows: "3" });
    expArea.value = current.respostaEsperada || "";
    expArea.addEventListener("input", function () { current.respostaEsperada = expArea.value; reviews[key] = current; saveReviews(reviews); });
    box.appendChild(expLabel); box.appendChild(expArea);
  }

  function renderAll() {
    renderSidebar();
    renderChat();
    renderInspector();
  }

  document.addEventListener("DOMContentLoaded", function () {
    var bar = el("div", { id: "export-bar" });
    var exportBtn = el("button", { class: "main", text: "Exportar avaliações (JSON)" });
    exportBtn.addEventListener("click", function () {
      var blob = new Blob([JSON.stringify(reviews, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = "valeria_avaliacoes_" + Date.now() + ".json";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
    var importInput = el("input", { type: "file", accept: "application/json" });
    importInput.addEventListener("change", function (ev) {
      var file = ev.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var imported = JSON.parse(String(reader.result));
          reviews = imported;
          saveReviews(reviews);
          renderAll();
        } catch (e) { alert("Arquivo inválido — não foi possível importar."); }
      };
      reader.readAsText(file);
    });
    bar.appendChild(exportBtn); bar.appendChild(importInput);
    document.getElementById("sidebar").appendChild(bar);

    renderAll();
  });
})();
</script>
</body>
</html>`;
}
