/**
 * web_channel/transferencia_whatsapp.ts — lado WHATSAPP da continuidade site → WhatsApp (Fase 5, passos 5.2/5.3/5.8).
 *
 * Camada fina e AGNÓSTICA de provedor sobre `transferencia_canais.ts` (que guarda código, TTL, uso único, marca e bloqueio de
 * adivinhação). O webhook oficial da Meta (ainda fora desta base) chamará `processarMensagemRecebida`; hoje o provedor é uma
 * interface (`ProvedorWhatsapp`) — nos testes, um fake em memória, sem rede.
 *
 * Regras:
 *  - cada marca tem o SEU número (config por marca, só rótulo + identificador do número; nada real fica no código);
 *  - o atendimento de destino é por (marca, contato): o mesmo contato falando com os dois números gera dois atendimentos;
 *  - código válido → associa ao atendimento do site e ENFILEIRA para a equipe no modelo `atendimentos` já existente
 *    (status `aguardando_humano` + requiresHuman + mensagem de sistema, espelhando `solicitarHumanoCore`);
 *  - sem código / inválido / de outra marca → nada é associado, nenhum dado do site é revelado;
 *  - a resposta humana só sai depois que alguém ASSUMIU (modoAtendimento "humano") e sempre pelo número da MARCA do atendimento.
 */
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { associarTransferenciaRecebida, extrairCodigoTransferencia, resumoTransferencia, type Marca, type MotivoRecusa } from "./transferencia_canais";

export interface NumeroWhatsapp { marca: Marca; /** ex.: "Vitre final 0970" — só rótulo, nunca o número completo */ rotulo: string; /** identificador do número no provedor */ phoneNumberId: string; nomeMarca: string }
export type ConfigNumeros = Record<Marca, NumeroWhatsapp>;

export interface ProvedorWhatsapp { enviarTexto(phoneNumberId: string, para: string, texto: string): Promise<{ ok: boolean; id?: string }> }
export interface MensagemRecebida { phoneNumberId: string; de: string; texto: string; providerMessageId: string }

const db = () => admin.firestore();

export function numeroPorId(cfg: ConfigNumeros, phoneNumberId: string): NumeroWhatsapp | null {
  return (Object.values(cfg) as NumeroWhatsapp[]).find((n) => n.phoneNumberId === phoneNumberId) ?? null;
}

/** Id estável por (marca, contato): marcas diferentes nunca compartilham atendimento. */
export function atendimentoIdWhatsapp(marca: Marca, contato: string): string {
  return `wa_${marca}_${crypto.createHash("sha256").update(`${marca}|${contato}`).digest("hex").slice(0, 20)}`;
}

/** Textos ao cliente: neutros, sem dado do atendimento do site e sem citar a outra marca. */
export function textoParaCliente(n: NumeroWhatsapp, caso: "ok" | MotivoRecusa): string | null {
  switch (caso) {
    case "ok": return `Recebi o código do seu atendimento no site. A equipe da ${n.nomeMarca} já tem o resumo e continua com você por aqui.`;
    case "EXPIRADO": return `Esse código do site expirou. Pode me contar o que você procura? A equipe da ${n.nomeMarca} te ajuda por aqui.`;
    case "JA_USADO": case "DESCONHECIDO": return `Não consegui validar esse código. Pode me contar o que você procura? A equipe da ${n.nomeMarca} te ajuda por aqui.`;
    case "MARCA_DIVERGENTE": return `Esse código não é deste atendimento. Use o botão do WhatsApp do site da ${n.nomeMarca} ou me conte o que você procura.`;
    default: return null; // SEM_CODIGO (fluxo normal) e BLOQUEADO_TENTATIVAS (não informa quem tenta adivinhar)
  }
}

export type ResultadoRecebida =
  | { acao: "ignorado"; motivo: "NUMERO_DESCONHECIDO" | "MENSAGEM_DUPLICADA" }
  | { acao: "associado"; atendimentoId: string; atendimentoOrigemId: string; duplicado: boolean }
  | { acao: "sem_associacao"; atendimentoId: string; motivo: MotivoRecusa };

/** Mensagem recebida pelo número oficial: registra, tenta associar pelo código, enfileira para a equipe e confirma ao cliente. */
export async function processarMensagemRecebida(cfg: ConfigNumeros, msg: MensagemRecebida, provedor: ProvedorWhatsapp, now = Date.now()): Promise<ResultadoRecebida> {
  const numero = numeroPorId(cfg, msg.phoneNumberId);
  if (!numero) return { acao: "ignorado", motivo: "NUMERO_DESCONHECIDO" };
  const atendimentoId = atendimentoIdWhatsapp(numero.marca, msg.de);
  const atdRef = db().collection("atendimentos").doc(atendimentoId);
  // Deduplicação da entrega do webhook: a mensagem do provedor é gravada com o id do provedor (create falha se repetida).
  const msgRef = atdRef.collection("mensagens").doc(msg.providerMessageId);
  try {
    await msgRef.create({ id: msg.providerMessageId, atendimentoId, providerMessageId: msg.providerMessageId, actorType: "customer", text: msg.texto, provider: "whatsapp", createdAt: now });
  } catch { return { acao: "ignorado", motivo: "MENSAGEM_DUPLICADA" }; }
  await atdRef.set({ id: atendimentoId, channel: "whatsapp", canalAtual: "whatsapp", marca: numero.marca, numeroRotulo: numero.rotulo, telefoneE164: msg.de, ultimaMensagem: msg.texto.slice(0, 200), ultimaInteracaoEm: now, updatedAt: now }, { merge: true });

  if (!extrairCodigoTransferencia(msg.texto)) return { acao: "sem_associacao", atendimentoId, motivo: "SEM_CODIGO" };
  const r = await associarTransferenciaRecebida(msg.texto, atendimentoId, now, numero.marca);
  if (!r.ok) {
    const t = textoParaCliente(numero, r.motivo);
    if (t) await provedor.enviarTexto(numero.phoneNumberId, msg.de, t);
    return { acao: "sem_associacao", atendimentoId, motivo: r.motivo };
  }
  if (r.duplicado) return { acao: "associado", atendimentoId, atendimentoOrigemId: r.atendimentoOrigemId, duplicado: true };
  await enfileirarParaEquipe(atendimentoId, r.atendimentoOrigemId, now);
  await provedor.enviarTexto(numero.phoneNumberId, msg.de, textoParaCliente(numero, "ok")!);
  return { acao: "associado", atendimentoId, atendimentoOrigemId: r.atendimentoOrigemId, duplicado: false };
}

/** Enfileira para a equipe humana (mesmos campos de `solicitarHumanoCore`) com o resumo que o atendimento do site JÁ guarda. */
export async function enfileirarParaEquipe(destinoId: string, origemId: string, now = Date.now()): Promise<void> {
  const origem = ((await db().collection("atendimentos").doc(origemId).get()).data() ?? {}) as Record<string, unknown>;
  const resumo = resumoTransferencia(origem);
  const ref = db().collection("atendimentos").doc(destinoId);
  await ref.set({ status: "aguardando_humano", requiresHuman: true, humanReason: "continuidade_site", priority: "HIGH", handoffRequestedAt: now, resumoContinuidade: resumo, updatedAt: now }, { merge: true });
  const sys = ref.collection("mensagens").doc(`sys_continuidade_${now}`);
  await sys.set({ id: sys.id, atendimentoId: destinoId, providerMessageId: null, actorType: "system", actorId: "valeria", actorName: "Sistema", text: "Atendimento humano solicitado — cliente veio do site (continuidade por código).", deliveryStatus: "sent", provider: "erp", createdAt: now });
}

/** Espelho de `atdAssumirAtendimento` (functions/src/atendimentos.ts) — mesmos campos. */
export async function assumirAtendimento(atendimentoId: string, responsavel: { uid: string; nome: string }, now = Date.now()): Promise<void> {
  await db().collection("atendimentos").doc(atendimentoId).set({ modoAtendimento: "humano", responsavelUid: responsavel.uid, responsavelNome: responsavel.nome, status: "aberto", requiresHuman: false, assumedBy: responsavel.uid, assumedAt: now, updatedAt: now }, { merge: true });
}

export type ResultadoRespostaHumana = { ok: true; providerMessageId?: string } | { ok: false; motivo: "ATENDIMENTO_INEXISTENTE" | "NAO_ASSUMIDO" | "RESPONSAVEL_DIFERENTE" | "SEM_NUMERO_DA_MARCA" | "FALHA_PROVEDOR" };

/** Resposta da equipe: só depois de assumido, só pelo responsável, e SEMPRE pelo número da marca do atendimento. */
export async function responderComoHumano(cfg: ConfigNumeros, atendimentoId: string, responsavelUid: string, texto: string, provedor: ProvedorWhatsapp, now = Date.now()): Promise<ResultadoRespostaHumana> {
  const ref = db().collection("atendimentos").doc(atendimentoId);
  const atd = (await ref.get()).data() as Record<string, unknown> | undefined;
  if (!atd) return { ok: false, motivo: "ATENDIMENTO_INEXISTENTE" };
  if (atd.modoAtendimento !== "humano") return { ok: false, motivo: "NAO_ASSUMIDO" };
  if (atd.responsavelUid !== responsavelUid) return { ok: false, motivo: "RESPONSAVEL_DIFERENTE" };
  const numero = atd.marca === "vr_marcas" ? cfg.vr_marcas : atd.marca === "vitre" ? cfg.vitre : null;
  if (!numero || typeof atd.telefoneE164 !== "string") return { ok: false, motivo: "SEM_NUMERO_DA_MARCA" };
  const env = await provedor.enviarTexto(numero.phoneNumberId, atd.telefoneE164, texto);
  const m = ref.collection("mensagens").doc(`human_${now}`);
  await m.set({ id: m.id, atendimentoId, providerMessageId: env.id ?? null, actorType: "human", actorId: responsavelUid, actorName: String(atd.responsavelNome ?? "Equipe"), text: texto, deliveryStatus: env.ok ? "sent" : "failed", provider: "whatsapp", createdAt: now });
  await ref.set({ ultimaMensagem: texto.slice(0, 200), ultimaInteracaoEm: now, updatedAt: now }, { merge: true });
  return env.ok ? { ok: true, providerMessageId: env.id } : { ok: false, motivo: "FALHA_PROVEDOR" };
}
