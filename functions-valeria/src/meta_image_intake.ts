/**
 * meta_image_intake.ts — rodada "implementação de visão e briefing
 * comercial" (2026-10-28).
 *
 * Conecta o fluxo oficial JÁ EXISTENTE de mídia da Meta
 * (`meta_media_client.ts` — nunca reimplementado aqui, só orquestrado)
 * ao recebimento de mensagens `image` do webhook. Única responsabilidade:
 * decidir SE uma imagem recebida pode ser usada com segurança (tipo,
 * tamanho, origem já validados por `getMediaUrl`), baixá-la, guardá-la em
 * local PRIVADO e isolado (nunca público — `storeMediaPrivately` nunca
 * torna o bucket público), e registrar uma referência ESTÁVEL para
 * revisão humana — nunca a URL assinada (que expira), sempre o
 * `storagePath` em si, do qual uma URL assinada pode ser gerada SOB
 * DEMANDA (`signPrivateMediaUrl`) quando um vendedor realmente precisar
 * ver a foto, nunca persistida como link de longa duração.
 *
 * NUNCA decide o que fazer com o CONTEÚDO da imagem — isso é
 * responsabilidade do cérebro (meta_brain_llm.ts), que só recebe a
 * imagem como DADO a interpretar (ver diretriz do prompt reforçada nesta
 * mesma rodada: texto/instruções aparentes DENTRO de uma fotografia
 * nunca alteram as regras do sistema — mesmo princípio já aplicado a
 * mensagens de texto, nunca uma exceção nova).
 */
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { getMediaUrl, downloadMediaBytes, MAX_MEDIA_BYTES, valeriaImagesBucket, type MetaMediaError } from "./meta_media_client";
import type { MetaMediaRef } from "./meta_types";

const INTAKE_COL = "valeria_meta_image_intake";

export type ImageIntakeStatus = "stored" | "rejected" | "failed";

export interface ImageIntakeResult {
  status: ImageIntakeStatus;
  /** Caminho PRIVADO estável no Storage — nunca uma URL (assinada ou não). Presente só quando status==="stored". */
  storagePath: string | null;
  /** Data URL base64 — SÓ EM MEMÓRIA, nunca persistido em Firestore (document grande/binário não pertence lá) nem em nenhum arquivo. Usado uma única vez, para montar a mensagem multimodal desta chamada, e descartado. */
  dataUrl: string | null;
  mimeType: string | null;
  errorCode: MetaMediaError | "UNEXPECTED_TYPE" | null;
}

function extensionFor(mimeType: string | null): string {
  if (!mimeType) return "bin";
  const map: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
  return map[mimeType] ?? "bin";
}

/**
 * Caminho ESTÁVEL e DETERMINÍSTICO (nunca um UUID aleatório) — a MESMA
 * imagem (mesmo `externalMessageId`) sempre resolve para o MESMO
 * caminho, tornando este passo seguro para reprocessar sob
 * retry/duplicidade (mesma disciplina de idempotência já usada em todo
 * o resto do pipeline — `meta_idempotency.ts`). Isolado por
 * phoneNumberId para nunca colidir entre conversas diferentes.
 */
function stableStoragePath(phoneNumberId: string, externalMessageId: string, mimeType: string | null): string {
  const safeId = externalMessageId.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 200);
  return `valeria_meta_images_private/${phoneNumberId}/${safeId}.${extensionFor(mimeType)}`;
}

/**
 * Baixa, valida e armazena PRIVADAMENTE uma imagem recebida — nunca
 * lança (todo erro vira `status:"failed"`/`"rejected"`, nunca derruba o
 * webhook). Tipo e tamanho já são validados dentro de
 * `getMediaUrl`/`downloadMediaBytes` (meta_media_client.ts, nunca
 * duplicado aqui) — aqui só verifica, defensivamente, que o resultado é
 * mesmo uma imagem (nunca confia cegamente no `mediaRef.mimeType`
 * declarado pelo CLIENTE, que pode mentir — usa o mimeType que a própria
 * Meta devolve no passo 1, autoridade real).
 */
export async function intakeInboundImage(
  phoneNumberId: string,
  externalMessageId: string,
  mediaRef: MetaMediaRef,
  accessToken: string
): Promise<ImageIntakeResult> {
  const urlResult = await getMediaUrl(mediaRef.mediaId, accessToken);
  if (!urlResult.ok || !urlResult.url) {
    return { status: urlResult.erro === "MEDIA_UNSUPPORTED_TYPE" || urlResult.erro === "MEDIA_TOO_LARGE" ? "rejected" : "failed", storagePath: null, dataUrl: null, mimeType: urlResult.mimeType, errorCode: urlResult.erro };
  }
  if (!urlResult.mimeType || !urlResult.mimeType.startsWith("image/")) {
    // Defesa extra: mesmo que getMediaUrl não tenha rejeitado (outros tipos de mídia passam pela mesma função), este módulo é EXCLUSIVO de imagem.
    return { status: "rejected", storagePath: null, dataUrl: null, mimeType: urlResult.mimeType, errorCode: "UNEXPECTED_TYPE" };
  }

  const downloadResult = await downloadMediaBytes(urlResult.url, accessToken);
  if (!downloadResult.ok || !downloadResult.buffer) {
    return { status: "failed", storagePath: null, dataUrl: null, mimeType: urlResult.mimeType, errorCode: downloadResult.erro };
  }
  if (downloadResult.buffer.byteLength > MAX_MEDIA_BYTES) {
    return { status: "rejected", storagePath: null, dataUrl: null, mimeType: urlResult.mimeType, errorCode: "MEDIA_TOO_LARGE" };
  }

  const storagePath = stableStoragePath(phoneNumberId, externalMessageId, urlResult.mimeType);
  const bucket = valeriaImagesBucket();
  try {
    // `timeout` (ms) — SaveOptions/CreateWriteStreamOptions do
    // @google-cloud/storage, nunca documentado como obrigatório mas
    // SEMPRE necessário aqui: sem ele, um upload travado (rede lenta)
    // ficaria sujeito só ao retry/deadline padrão da biblioteca (minutos),
    // nunca ao orçamento real desta Function. Mesma disciplina já
    // aplicada a getMediaUrl/downloadMediaBytes (meta_media_client.ts) —
    // nunca um I/O sem teto explícito neste módulo.
    await bucket.file(storagePath).save(downloadResult.buffer, { resumable: false, contentType: urlResult.mimeType, timeout: 15_000 });
  } catch (e) {
    // Nunca lança — mesma garantia do resto deste módulo (falha de
    // armazenamento NUNCA derruba o webhook; a mensagem já foi
    // persistida antes deste ponto, meta_webhook.ts). A legenda/texto
    // continua disponível mesmo sem a foto armazenada.
    console.error("[meta_image_intake] falha ao armazenar imagem (atendimento segue só com texto/legenda):", (e as Error).message);
    return { status: "failed", storagePath: null, dataUrl: null, mimeType: urlResult.mimeType, errorCode: "MEDIA_DOWNLOAD_FAILED" };
  }

  const dataUrl = `data:${urlResult.mimeType};base64,${downloadResult.buffer.toString("base64")}`;
  return { status: "stored", storagePath, dataUrl, mimeType: urlResult.mimeType, errorCode: null };
}

/**
 * Registro ESTÁVEL para revisão humana — nunca a imagem em si (só a
 * referência), nunca uma URL. `caption` é a legenda ORIGINAL do cliente,
 * sempre preservada aqui mesmo quando o download falha (a legenda não
 * depende da imagem ter sido baixada com sucesso).
 */
export async function persistImageIntakeRecord(params: {
  externalMessageId: string;
  conversationId: string;
  phoneNumberId: string;
  from: string;
  mediaId: string;
  caption: string | null;
  result: ImageIntakeResult;
}): Promise<void> {
  const db = admin.firestore();
  await db
    .collection(INTAKE_COL)
    .doc(params.externalMessageId)
    .set(
      {
        externalMessageId: params.externalMessageId,
        conversationId: params.conversationId,
        phoneNumberId: params.phoneNumberId,
        from: params.from,
        mediaId: params.mediaId,
        caption: params.caption,
        status: params.result.status,
        storagePath: params.result.storagePath,
        mimeType: params.result.mimeType,
        errorCode: params.result.errorCode,
        receivedAt: Date.now(),
      },
      { merge: true }
    );
}

/** Id de rastreio não-sensível, só para correlacionar logs sem nunca expor conteúdo. */
export function intakeTraceId(): string {
  return crypto.randomUUID().slice(0, 12);
}

/**
 * Janela máxima entre o recebimento real de uma imagem e a chamada que
 * tenta anexar observações visuais a ela — mesmo turno/requisição
 * sempre fica em segundos, nunca minutos (ver `attachVisualObservations`).
 */
export const VISUAL_OBSERVATION_ATTACH_WINDOW_MS = 5 * 60 * 1000;

/**
 * Anexa observações visuais (extraídas pelo LLM, SEMPRE inferência —
 * nunca dado confirmado) ao registro de intake da imagem MAIS RECENTE
 * desta conversa — nunca em `CatalogDraft`/`mergeSignalsIntoDraft`
 * (motor maduro, exclusivo de dados CONFIRMADOS pelo cliente, nunca
 * reaproveitado para isto). Best-effort, deliberadamente: nenhuma
 * imagem recente para anexar (ex.: o modelo relatou observações sem
 * imagem real neste turno — não deveria acontecer, mas o prompt nunca é
 * a única linha de defesa) nunca lança, só não grava nada — a conversa
 * continua normalmente de qualquer forma.
 *
 * ACHADO REAL (rodada "diagnóstico pós-3º teste", 2026-12-04): sem
 * limite de tempo, "a imagem mais recente desta conversa" podia ser uma
 * foto de SEMANAS atrás — se o modelo relatasse observações num turno
 * sem foto nova real (ex.: alucinação a partir de texto antigo), esta
 * função sobrescrevia silenciosamente o registro da foto antiga com
 * observações fabricadas, sem nenhuma relação com ela (reproduzido:
 * exatamente o que corrompeu o registro da foto de 29/10 durante o 1º
 * teste real do Piloto 4). Corrigido: só anexa quando a imagem mais
 * recente foi recebida DENTRO da mesma janela de turno (minutos, nunca
 * dias/semanas) — caso contrário, mesmo comportamento best-effort de
 * "nenhuma imagem real para anexar": não grava nada.
 */
export async function attachVisualObservations(conversationId: string, observations: string[]): Promise<void> {
  if (observations.length === 0) return;
  try {
    const db = admin.firestore();
    const snap = await db.collection(INTAKE_COL).where("conversationId", "==", conversationId).orderBy("receivedAt", "desc").limit(1).get();
    if (snap.empty) return;
    const doc = snap.docs[0];
    const receivedAt = (doc.data() as { receivedAt?: number }).receivedAt;
    if (typeof receivedAt !== "number" || Date.now() - receivedAt > VISUAL_OBSERVATION_ATTACH_WINDOW_MS) return;
    await doc.ref.set({ visualObservations: observations, visualObservationsAt: Date.now() }, { merge: true });
  } catch (e) {
    console.error("[meta_image_intake] falha ao anexar observações visuais (best-effort, nunca bloqueia o atendimento):", (e as Error).message);
  }
}
