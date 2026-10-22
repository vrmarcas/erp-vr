/**
 * run_regression_cases_cli.ts — Fase 3.7I (2026-10-22), seção 5.
 *
 * "Executor local" explicitamente pedido pelo usuário (seção 5: "Crie um
 * executor local que utilize o orquestrador existente com LLM mockado").
 * Lê documentos `valeria_regression_case` (gerados pela Cloud Function
 * `ciaGerarCasoRegressao` em `functions/src/central_inteligencia.ts`),
 * executa a(s) camada(s) automatizáveis via `regression_case_runner.ts`
 * (que por sua vez reusa `confirmed_field_guard.ts`/`technical_briefing.ts`
 * — nunca um pipeline novo) e grava o resultado de volta no MESMO
 * documento — nunca uma segunda coleção de resultados.
 *
 * NUNCA faz chamada paga à OpenAI, nunca envia WhatsApp, nunca altera
 * `atendimentos`/`valeria_briefings` de produção. Grava via Admin SDK
 * (mesma fronteira de `valeria_briefing_patch_log` — client nunca escreve
 * direto nesta coleção, ver firestore.rules).
 *
 * Uso:
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 GCLOUD_PROJECT=demo-erp-homolog \
 *     node -e "require('./lib/run_regression_cases_cli').runPendingRegressionCasesCli()"
 *
 * Aceita opcionalmente CASE_ID=<id> para rodar um único caso.
 */
import * as admin from "firebase-admin";
import {
  executarCasoDeRegressao,
  derivarVerificacaoDeterministicaPadrao,
  type RegressionCase,
  type ClassificacaoCategoria,
} from "./regression_case_runner";

function ensureAdminApp(): void {
  if (admin.apps.length === 0) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-erp-homolog" });
}

function toRegressionCase(id: string, doc: Record<string, unknown>): RegressionCase {
  let verificacaoDeterministica = (doc.verificacaoDeterministica as RegressionCase["verificacaoDeterministica"]) ?? null;
  const camposQuePrecisamPermanecerIntactos = (doc.camposQuePrecisamPermanecerIntactos as RegressionCase["camposQuePrecisamPermanecerIntactos"]) ?? [];
  const categoria = (doc.classificacao as { categoria?: string } | null)?.categoria as ClassificacaoCategoria | undefined;
  // A Cloud Function de geração não importa functions-valeria/ (codebases
  // separadas) — quando ela deixou `verificacaoDeterministica:null` mas a
  // classificação já permite derivar uma verificação padrão, este
  // executor local deriva aqui, no único lugar que tem os dois módulos
  // disponíveis (seção 4: "a resposta sugerida serve de referência de
  // qualidade" — a verificação determinística é sobre REGRAS, não texto).
  if (!verificacaoDeterministica && categoria) {
    verificacaoDeterministica = derivarVerificacaoDeterministicaPadrao(categoria, camposQuePrecisamPermanecerIntactos, (doc.mensagemQueMotivouResposta as string | null) ?? null);
  }
  return {
    id,
    feedbackId: String(doc.feedbackId || ""),
    origemAvaliacao: doc.origemAvaliacao as RegressionCase["origemAvaliacao"],
    classificacao: (doc.classificacao as RegressionCase["classificacao"]) ?? { categoria: "outro", prioridade: "media", observacoes: null },
    contextoAnterior: (doc.contextoAnterior as string | null) ?? null,
    mensagemQueMotivouResposta: (doc.mensagemQueMotivouResposta as string | null) ?? null,
    estadoComercialAtendimento: (doc.estadoComercialAtendimento as RegressionCase["estadoComercialAtendimento"]) ?? null,
    respostaOriginal: (doc.respostaOriginal as string | null) ?? null,
    respostaEsperadaOuCriteriosAceitacao: (doc.respostaEsperadaOuCriteriosAceitacao as string | null) ?? null,
    camposQuePrecisamPermanecerIntactos,
    acoesQueNaoDevemAcontecer: (doc.acoesQueNaoDevemAcontecer as string[]) ?? [],
    verificacaoDeterministica,
  };
}

export async function runPendingRegressionCasesCli(): Promise<{ executados: number; detalhes: Array<{ caseId: string; statusGeral: string }> }> {
  ensureAdminApp();
  const db = admin.firestore();
  const onlyCaseId = process.env.CASE_ID || null;

  const docs = onlyCaseId
    ? [await db.collection("valeria_regression_case").doc(onlyCaseId).get()].filter((d) => d.exists)
    : (await db.collection("valeria_regression_case").where("status", "==", "nao_testado").get()).docs;

  const detalhes: Array<{ caseId: string; statusGeral: string }> = [];
  for (const doc of docs) {
    const caso = toRegressionCase(doc.id, doc.data() as Record<string, unknown>);
    const resultado = executarCasoDeRegressao(caso);
    const historicoAnterior = ((doc.data() as Record<string, unknown>).historicoExecucoes as unknown[]) ?? [];
    await doc.ref.set(
      {
        verificacaoDeterministica: caso.verificacaoDeterministica ?? null,
        status: resultado.statusGeral,
        ultimoResultado: resultado,
        motivoFalha: resultado.camadas.find((c) => c.status === "falhou")?.detalhe ?? null,
        historicoExecucoes: [...historicoAnterior, resultado].slice(-20),
        executadoEm: resultado.executadoEm,
      },
      { merge: true }
    );
    detalhes.push({ caseId: doc.id, statusGeral: resultado.statusGeral });
    // eslint-disable-next-line no-console
    console.log(`[run_regression_cases_cli] caso=${doc.id} status=${resultado.statusGeral}`);
  }
  return { executados: detalhes.length, detalhes };
}

if (require.main === module) {
  runPendingRegressionCasesCli()
    .then((r) => {
      // eslint-disable-next-line no-console
      console.log(`[run_regression_cases_cli] concluído — ${r.executados} caso(s) executado(s).`);
      process.exit(0);
    })
    .catch((e) => {
      // eslint-disable-next-line no-console
      console.error("[run_regression_cases_cli] falhou:", e);
      process.exit(1);
    });
}
