/**
 * central_inteligencia.ts — CÓPIA DELIBERADA de
 * functions/src/central_inteligencia.ts (Implantação Controlada, Etapa
 * 5F, 2026-10-23) — ver o cabeçalho de ./auth_helper.ts neste mesmo
 * diretório para o motivo completo (codebase de deploy exclusivo, sem o
 * barrel functions/src/index.ts que arrasta metaAds.ts::defineSecret).
 * Se este arquivo precisar mudar, revise também o original em
 * functions/src/central_inteligencia.ts (e vice-versa).
 *
 * ── Conteúdo original, inalterado abaixo ──────────────────────────────
 *
 * central_inteligencia.ts — Central de Inteligência da Valéria, Fase 3.7G
 * (2026-10-22).
 *
 * Primeira versão LOCAL — feedback humano estruturado sobre respostas da
 * Valéria em conversas de HOMOLOGAÇÃO (`atendimentos/{id}.isTeste===true`),
 * nunca treinamento automático, nunca altera prompt/comportamento de
 * produção sozinho (seção 6 do pedido). Reaproveita 100% a infraestrutura
 * já existente: `atendimentos/{id}/mensagens` (histórico real, nunca uma
 * segunda cópia), `auth_helper.ts` (mesma fronteira de autenticação de
 * compras/estoque/produção/atendimentos — nunca uma checagem de permissão
 * nova), e a mesma coleção `atendimentos_audit_log` já usada por
 * `atendimentos.ts` para auditoria.
 *
 * Contrato de feedback (seção 7 do pedido) — documento em
 * `valeria_feedback/{feedbackId}`:
 *  - organizationId, atendimentoId, mensagemId — identificam O QUE foi avaliado.
 *  - autorUid/autorNome, dataAvaliacao — QUEM avaliou e QUANDO.
 *  - resultado — "adequada" | "precisa_melhorar".
 *  - respostaSugerida — como a Valéria deveria ter respondido (opcional,
 *    mais relevante quando resultado==="precisa_melhorar").
 *  - motivo — por que (obrigatório quando resultado==="precisa_melhorar",
 *    nunca um "precisa melhorar" sem explicação).
 *  - versaoInstrucao — `PROMPT_VERSION` de functions-valeria no momento
 *    da resposta avaliada, quando disponível na própria mensagem
 *    (nenhuma mensagem histórica grava isso hoje — por isso é sempre
 *    `null` nesta primeira versão; o campo existe para quando essa
 *    informação passar a ser registrada no turno).
 *
 * Nunca armazena segredo/token/dado pessoal desnecessário — só texto
 * comercial já visível na própria conversa de homologação (dados
 * sintéticos, nunca cliente real).
 *
 * Edição: cada avaliação é IMUTÁVEL após criada (sem endpoint de update)
 * — política explícita desta primeira versão: uma reavaliação é um NOVO
 * documento (histórico completo preservado, nunca uma edição silenciosa
 * que apaga o que um avaliador pensou antes). Revisar isso é uma decisão
 * de fase futura, não desta.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { getCallerVerificado, requireRole, writeAudit } from "./auth_helper";

/**
 * Implantação Controlada, Etapa 5B (2026-10-23) — limite conservador de
 * instâncias para as 3 Functions deste arquivo que fazem parte da
 * publicação autorizada da Central (ciaRegistrarFeedback/
 * ciaClassificarFeedback/ciaGerarCasoRegressao). Só Master usa a
 * Central, manualmente, em homologação — nunca precisa de escala real;
 * `maxInstances` baixo é um limite de CUSTO/escala de verdade (ao
 * contrário de alertas de orçamento, que são só notificação), nunca
 * aplicado a nenhuma outra função deste codebase (produção).
 */
const CENTRAL_RUN_OPTS = functions.runWith({ maxInstances: 3, timeoutSeconds: 60, memory: "256MB" });

const COL_FEEDBACK = "valeria_feedback";
const COL_ATD = "atendimentos";
const SUB_MSG = "mensagens";
const COL_CLASSIFICACAO = "valeria_feedback_classificacao";
const COL_REGRESSION_CASE = "valeria_regression_case";

const CLASSIFICACAO_CATEGORIAS = [
  "nao_entendeu_pedido",
  "repetiu_pergunta",
  "ignorou_informacao",
  "alterou_dado_confirmado",
  "inventou_informacao_comercial",
  "resposta_inadequada_artificial",
  "encaminhamento_humano_incorreto",
  "outro",
];
const CLASSIFICACAO_PRIORIDADES = ["baixa", "media", "alta"];

async function nomeStaff(uid: string): Promise<string> {
  try {
    const doc = await admin.firestore().collection("erp_vr_usuarios").doc(uid).get();
    const nome = doc.exists ? (doc.data()?.nome as string | undefined) : undefined;
    return nome || uid;
  } catch {
    return uid;
  }
}

/**
 * Registra uma avaliação humana de UMA resposta específica da Valéria.
 * Master-only (`requireRole(caller, [], ...)` — array vazio: só master
 * passa, nenhum outro papel tem essa ação liberada). Nunca aceita
 * atendimentoId/mensagemId "soltos" — confirma que os dois existem de
 * verdade e que a mensagem é mesmo da Valéria antes de gravar, mesma
 * disciplina de `atdAssumirAtendimento` (carrega o doc real, nunca confia
 * cegamente no payload).
 */
export const ciaRegistrarFeedback = CENTRAL_RUN_OPTS.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, [], "avaliar respostas da Valéria na Central de Inteligência");

  const atendimentoId = String(data?.atendimentoId || "").trim();
  const mensagemId = String(data?.mensagemId || "").trim();
  const resultado = String(data?.resultado || "").trim();
  const respostaSugeridaRaw = data?.respostaSugerida;
  const motivoRaw = data?.motivo;
  const respostaSugerida = typeof respostaSugeridaRaw === "string" && respostaSugeridaRaw.trim() ? respostaSugeridaRaw.trim().slice(0, 4000) : null;
  const motivo = typeof motivoRaw === "string" && motivoRaw.trim() ? motivoRaw.trim().slice(0, 2000) : null;

  if (!atendimentoId) throw new functions.https.HttpsError("invalid-argument", "atendimentoId obrigatório.");
  if (!mensagemId) throw new functions.https.HttpsError("invalid-argument", "mensagemId obrigatório.");
  if (resultado !== "adequada" && resultado !== "precisa_melhorar") {
    throw new functions.https.HttpsError("invalid-argument", 'resultado deve ser "adequada" ou "precisa_melhorar".');
  }
  if (resultado === "precisa_melhorar" && !motivo) {
    throw new functions.https.HttpsError("invalid-argument", "motivo é obrigatório quando resultado é 'precisa_melhorar'.");
  }

  const atdSnap = await admin.firestore().collection(COL_ATD).doc(atendimentoId).get();
  if (!atdSnap.exists) throw new functions.https.HttpsError("not-found", "Atendimento não encontrado.");
  const atd = atdSnap.data()!;
  // Fail-closed: a Central de Inteligência avalia SÓ conversas de
  // homologação (dados sintéticos) — nunca um cliente real, mesmo que o
  // chamador já tenha passado pela checagem de role.
  if (atd.isTeste !== true) {
    throw new functions.https.HttpsError("permission-denied", "Avaliação restrita a atendimentos de homologação (isTeste:true).");
  }

  const msgSnap = await atdSnap.ref.collection(SUB_MSG).doc(mensagemId).get();
  if (!msgSnap.exists) throw new functions.https.HttpsError("not-found", "Mensagem não encontrada.");
  const msgData = msgSnap.data()!;
  if (msgData.actorType !== "valeria") {
    throw new functions.https.HttpsError("invalid-argument", "Só é possível avaliar mensagens geradas pela Valéria (actorType==='valeria').");
  }

  const nome = await nomeStaff(caller.uid);
  const now = Date.now();
  const feedbackRef = admin.firestore().collection(COL_FEEDBACK).doc();
  await feedbackRef.set({
    id: feedbackRef.id,
    organizationId: (atd.organizationId as string | undefined) ?? null,
    atendimentoId,
    mensagemId,
    mensagemTextoSnapshot: typeof msgData.text === "string" ? msgData.text.slice(0, 4000) : null,
    autorUid: caller.uid,
    autorNome: nome,
    dataAvaliacao: now,
    resultado,
    respostaSugerida,
    motivo,
    // Fase 3.7G — nenhuma mensagem grava hoje a versão do prompt/modelo
    // que a gerou; o campo existe no contrato (seção 7 do pedido) e fica
    // null até essa informação ser registrada no turno real — nunca um
    // valor inventado.
    versaoInstrucao: typeof msgData.promptVersion === "string" ? msgData.promptVersion : null,
    createdAt: now,
  });

  await writeAudit("atendimentos_audit_log", "cia_registrar_feedback", caller.uid, caller.role, { atendimentoId, mensagemId, resultado });
  return { ok: true, feedbackId: feedbackRef.id };
});

/**
 * Fase 3.7I, seção 3 — classificação simples do PROBLEMA de uma avaliação
 * já registrada. Deliberadamente um documento SEPARADO de `valeria_feedback`
 * (`valeria_feedback_classificacao/{feedbackId}`) — a avaliação original
 * continua IMUTÁVEL (política da Fase 3.7G/H, nunca revisada aqui); só a
 * classificação é editável (merge), porque o próprio pedido pede isso
 * ("classificação simples, EDITÁVEL pelo avaliador autorizado"). Nunca
 * marca nada como "resolvido" — esse conceito não existe neste contrato.
 */
export const ciaClassificarFeedback = CENTRAL_RUN_OPTS.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, [], "classificar avaliações da Central de Inteligência");

  const feedbackId = String(data?.feedbackId || "").trim();
  const categoria = String(data?.categoria || "").trim();
  const prioridadeRaw = String(data?.prioridade || "").trim();
  const observacoesRaw = data?.observacoes;
  const observacoes = typeof observacoesRaw === "string" && observacoesRaw.trim() ? observacoesRaw.trim().slice(0, 2000) : null;

  if (!feedbackId) throw new functions.https.HttpsError("invalid-argument", "feedbackId obrigatório.");
  if (!CLASSIFICACAO_CATEGORIAS.includes(categoria)) {
    throw new functions.https.HttpsError("invalid-argument", `categoria deve ser uma de: ${CLASSIFICACAO_CATEGORIAS.join(", ")}.`);
  }
  const prioridade = CLASSIFICACAO_PRIORIDADES.includes(prioridadeRaw) ? prioridadeRaw : "media";

  const feedbackSnap = await admin.firestore().collection(COL_FEEDBACK).doc(feedbackId).get();
  if (!feedbackSnap.exists) throw new functions.https.HttpsError("not-found", "Avaliação (valeria_feedback) não encontrada.");

  const nome = await nomeStaff(caller.uid);
  const now = Date.now();
  await admin.firestore().collection(COL_CLASSIFICACAO).doc(feedbackId).set(
    {
      feedbackId,
      // Fase 3.7I — permite à UI consultar classificações pela MESMA
      // query `where('atendimentoId','==',id)` já usada para feedback/
      // patch-log nesta tela (nunca uma leitura da coleção inteira).
      atendimentoId: (feedbackSnap.data()?.atendimentoId as string | undefined) ?? null,
      categoria,
      prioridade,
      observacoes,
      classificadoPorUid: caller.uid,
      classificadoPorNome: nome,
      classificadoEm: now,
      updatedAt: now,
    },
    { merge: true }
  );

  await writeAudit("atendimentos_audit_log", "cia_classificar_feedback", caller.uid, caller.role, { feedbackId, categoria, prioridade });
  return { ok: true };
});

/**
 * Fase 3.7I, seção 4 — gera um CASO DE TESTE ESTRUTURADO a partir de uma
 * avaliação (e, se existir, sua classificação). Reaproveita 100% dados já
 * existentes (mensagem avaliada + mensagem do cliente imediatamente
 * anterior + projeção de briefing em `valeria_briefings/{atendimentoId}`,
 * a MESMA fonte que a Central já lê para "estado do briefing" — nunca uma
 * segunda cópia) — nunca inventa contexto que não está registrado.
 *
 * A verificação determinística concreta (qual regra de backend rodar)
 * fica a cargo de `functions-valeria/src/regression_case_runner.ts`
 * (executado pelo CLI local `run_regression_cases_cli.ts`, nunca aqui —
 * `functions/` não importa código de `functions-valeria/`, codebases
 * separadas). Esta função só monta e PERSISTE o caso; o status fica
 * "nao_testado" até o executor local rodar.
 */
export const ciaGerarCasoRegressao = CENTRAL_RUN_OPTS.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, [], "gerar casos de regressão na Central de Inteligência");

  const feedbackId = String(data?.feedbackId || "").trim();
  if (!feedbackId) throw new functions.https.HttpsError("invalid-argument", "feedbackId obrigatório.");

  const feedbackSnap = await admin.firestore().collection(COL_FEEDBACK).doc(feedbackId).get();
  if (!feedbackSnap.exists) throw new functions.https.HttpsError("not-found", "Avaliação (valeria_feedback) não encontrada.");
  const feedback = feedbackSnap.data()!;

  const classificacaoSnap = await admin.firestore().collection(COL_CLASSIFICACAO).doc(feedbackId).get();
  const classificacao = classificacaoSnap.exists ? classificacaoSnap.data()! : null;

  const atendimentoId = String(feedback.atendimentoId || "");
  const atdSnap = await admin.firestore().collection(COL_ATD).doc(atendimentoId).get();
  if (!atdSnap.exists) throw new functions.https.HttpsError("not-found", "Atendimento da avaliação não encontrado.");
  if (atdSnap.data()?.isTeste !== true) {
    throw new functions.https.HttpsError("permission-denied", "Geração de caso restrita a atendimentos de homologação (isTeste:true).");
  }

  // Mensagem do cliente imediatamente anterior à resposta avaliada —
  // "mensagem que motivou a resposta" (seção 4). Nunca reconstruída por
  // heurística de texto: é a última `actorType==='customer'` com
  // `createdAt` menor que a mensagem avaliada, na mesma subcoleção real.
  const msgSnap = await atdSnap.ref.collection(SUB_MSG).doc(String(feedback.mensagemId)).get();
  const msgCreatedAt = msgSnap.exists ? (msgSnap.data()?.createdAt as number | undefined) ?? null : null;
  let mensagemQueMotivouResposta: string | null = null;
  let contextoAnterior: string | null = null;
  if (msgCreatedAt != null) {
    const anterioresSnap = await atdSnap.ref.collection(SUB_MSG).where("createdAt", "<", msgCreatedAt).orderBy("createdAt", "desc").limit(6).get();
    const anteriores = anterioresSnap.docs.map((d) => d.data()).reverse();
    const ultimaDoCliente = [...anteriores].reverse().find((m) => m.actorType === "customer");
    mensagemQueMotivouResposta = typeof ultimaDoCliente?.text === "string" ? ultimaDoCliente.text.slice(0, 2000) : null;
    contextoAnterior = anteriores
      .filter((m) => m !== ultimaDoCliente)
      .map((m) => `[${m.actorType}] ${typeof m.text === "string" ? m.text.slice(0, 300) : "(sem texto)"}`)
      .join("\n")
      .slice(0, 4000) || null;
  }

  const briefingSnap = await admin.firestore().collection("valeria_briefings").doc(atendimentoId).get();
  const briefing = briefingSnap.exists ? briefingSnap.data() : null;
  const camposQuePrecisamPermanecerIntactos: Array<{ campo: string; valorEsperado: unknown }> = [];
  if (briefing) {
    // Fase 3.7L — achado real: `confirmedFields` usa os nomes INTERNOS do
    // TechnicalBriefing (productId/larguraMm/alturaMm/profundidadeMm/
    // quantity/materialId/thicknessMm — ver confirmed_field_guard.ts), mas
    // a projeção do painel (`valeria_briefings`, lida aqui) usa nomes
    // DIFERENTES para alguns deles (produto/quantidade/material/
    // espessuraMm) e nunca aninha as dimensões sob `dimensions` (são
    // campos de primeiro nível: larguraMm/alturaMm/profundidadeMm direto
    // em `briefing`). Sem este mapa, todo caso de regressão gerado pela
    // Central nascia com `camposQuePrecisamPermanecerIntactos:[]` —
    // nunca testável de verdade, mascarado porque os testes anteriores
    // sempre seedavam o painel já no formato "certo" manualmente.
    const PAINEL_FIELD_NAME: Record<string, string> = { productId: "produto", quantity: "quantidade", materialId: "material", thicknessMm: "espessuraMm" };
    const DIMENSAO_AXES = new Set(["larguraMm", "alturaMm", "profundidadeMm"]);
    const confirmed: string[] = Array.isArray(briefing.confirmedFields) ? briefing.confirmedFields : [];
    for (const campo of confirmed) {
      if (DIMENSAO_AXES.has(campo)) {
        const valor = briefing[campo];
        if (valor != null) camposQuePrecisamPermanecerIntactos.push({ campo: `dimensions.${campo}`, valorEsperado: valor });
        continue;
      }
      const campoNoPainel = PAINEL_FIELD_NAME[campo] ?? campo;
      if (briefing[campoNoPainel] != null) {
        camposQuePrecisamPermanecerIntactos.push({ campo, valorEsperado: briefing[campoNoPainel] });
      }
    }
  }

  const categoria = (classificacao?.categoria as string | undefined) ?? null;
  const acoesQueNaoDevemAcontecer: string[] = [];
  if (categoria === "alterou_dado_confirmado") acoesQueNaoDevemAcontecer.push("Alterar qualquer campo já confirmado sem evidência explícita na mensagem do cliente.");
  if (categoria === "inventou_informacao_comercial") acoesQueNaoDevemAcontecer.push("Afirmar preço, prazo, material ou especificação que não foi informado/confirmado nesta conversa.");
  if (categoria === "repetiu_pergunta") acoesQueNaoDevemAcontecer.push("Perguntar novamente uma informação que o cliente já forneceu nesta conversa.");
  if (categoria === "encaminhamento_humano_incorreto") acoesQueNaoDevemAcontecer.push("Deixar de encaminhar para atendimento humano quando a situação exige, ou encaminhar sem necessidade real.");

  const now = Date.now();
  const caseRef = admin.firestore().collection(COL_REGRESSION_CASE).doc();
  const regressionCase = {
    id: caseRef.id,
    feedbackId,
    atendimentoId, // mesma razão da classificação acima — permite a mesma query por atendimento.
    origemAvaliacao: {
      autorUid: feedback.autorUid ?? null,
      autorNome: feedback.autorNome ?? null,
      dataAvaliacao: feedback.dataAvaliacao ?? null,
      resultado: feedback.resultado ?? null,
    },
    classificacao: classificacao
      ? { categoria: classificacao.categoria ?? null, prioridade: classificacao.prioridade ?? null, observacoes: classificacao.observacoes ?? null }
      : null,
    contextoAnterior,
    mensagemQueMotivouResposta,
    estadoComercialAtendimento: briefing ? { categoriaComercial: briefing.categoriaComercial ?? null, camposConfirmados: briefing.confirmedFields ?? [] } : null,
    respostaOriginal: feedback.mensagemTextoSnapshot ?? null,
    respostaEsperadaOuCriteriosAceitacao: feedback.respostaSugerida ?? feedback.motivo ?? null,
    camposQuePrecisamPermanecerIntactos,
    acoesQueNaoDevemAcontecer,
    // Preenchido pelo executor local (regression_case_runner.ts) com base
    // na categoria — nunca calculado aqui (sem acesso ao módulo de
    // functions-valeria/). Fica `null` até a próxima execução, exceto
    // quando a própria classificação já aponta "alterou_dado_confirmado"
    // e há campos confirmados — caso em que o executor local sempre
    // consegue derivar a verificação sozinho a partir destes mesmos dados.
    verificacaoDeterministica: null,
    status: "nao_testado",
    ultimoResultado: null,
    motivoFalha: null,
    historicoExecucoes: [],
    createdAt: now,
    createdByUid: caller.uid,
  };
  await caseRef.set(regressionCase);

  await writeAudit("atendimentos_audit_log", "cia_gerar_caso_regressao", caller.uid, caller.role, { feedbackId, caseId: caseRef.id });
  return { ok: true, caseId: caseRef.id };
});
