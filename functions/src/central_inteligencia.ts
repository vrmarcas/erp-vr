/**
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

const COL_FEEDBACK = "valeria_feedback";
const COL_ATD = "atendimentos";
const SUB_MSG = "mensagens";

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
export const ciaRegistrarFeedback = functions.https.onCall(async (data, context) => {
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
