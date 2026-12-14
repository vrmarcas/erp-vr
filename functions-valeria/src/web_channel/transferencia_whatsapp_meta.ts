/**
 * web_channel/transferencia_whatsapp_meta.ts — elo entre o canal Meta (eventos canônicos de `meta_event_parser`) e a camada
 * agnóstica `transferencia_whatsapp.ts` (Fase 5B, passos 5.2/5.3/5.8).
 *
 * O QUE FAZ: recebe eventos já parseados (`MetaCanonicalEvent[]`), filtra só mensagens de cliente com texto/legenda e as entrega a
 * `processarMensagemRecebida` — que identifica a MARCA pelo número que recebeu (phone_number_id), valida o código VT-/VM-, enfileira
 * para a equipe e confirma ao cliente. A resposta humana sai por `responderComoHumano`, sempre pelo número da marca do atendimento.
 *
 * O QUE NÃO FAZ (de propósito): nenhum fetch, nenhum segredo, nenhuma leitura de Firestore de configuração, nenhum export de Function.
 * O envio é uma função INJETADA (`EnviarMeta`); hoje, nos testes, um simulador. Quando o webhook oficial for integrado, quem chama
 * injeta `sendMetaMessage` (meta_message_sender) — fora deste PR. Este módulo NÃO é importado por index.ts (ver
 * meta_canal_nao_exportado_producao.test.ts).
 *
 * Configuração por marca: `ConfigMarcaMeta` (rótulo + phoneNumberId + nome). Os identificadores reais vêm do AMBIENTE de quem
 * chama (nunca do código); `construirConfigNumeros` recusa configuração incompleta ou com o mesmo número para duas marcas
 * (fail-closed: um número compartilhado misturaria marca/dados).
 */
import * as crypto from "crypto";
import type { MetaCanonicalEvent, MetaOutboundRequest, MetaSendResult } from "../meta_types";
import type { MetaConfigDoc } from "../meta_config";
import type { Marca } from "./transferencia_canais";
import {
  processarMensagemRecebida, responderComoHumano,
  type ConfigNumeros, type ProvedorWhatsapp, type ResultadoRecebida, type ResultadoRespostaHumana,
} from "./transferencia_whatsapp";

export interface ConfigMarcaMeta { /** ex.: "Vitre final 0970" — só rótulo */ rotulo: string; phoneNumberId: string; nomeMarca: string }
export type ConfigMetaPorMarca = Record<Marca, ConfigMarcaMeta>;

/** Envio injetado (produção futura: `sendMetaMessage`; testes: simulador). */
export type EnviarMeta = (req: MetaOutboundRequest) => Promise<MetaSendResult>;

export class ConfigMarcaInvalidaError extends Error {
  constructor(public readonly codigo: "MARCA_AUSENTE" | "PHONE_NUMBER_ID_VAZIO" | "PHONE_NUMBER_ID_COMPARTILHADO") { super(codigo); this.name = "ConfigMarcaInvalidaError"; }
}

/** Valida e converte a configuração por marca no formato de `transferencia_whatsapp`. */
export function construirConfigNumeros(c: Partial<ConfigMetaPorMarca>): ConfigNumeros {
  const marcas: Marca[] = ["vitre", "vr_marcas"];
  const out = {} as ConfigNumeros;
  for (const m of marcas) {
    const x = c[m];
    if (!x) throw new ConfigMarcaInvalidaError("MARCA_AUSENTE");
    if (!x.phoneNumberId || !x.phoneNumberId.trim()) throw new ConfigMarcaInvalidaError("PHONE_NUMBER_ID_VAZIO");
    out[m] = { marca: m, rotulo: x.rotulo, phoneNumberId: x.phoneNumberId.trim(), nomeMarca: x.nomeMarca };
  }
  if (out.vitre.phoneNumberId === out.vr_marcas.phoneNumberId) throw new ConfigMarcaInvalidaError("PHONE_NUMBER_ID_COMPARTILHADO");
  return out;
}

/**
 * Adapta o envio da Meta à interface agnóstica. A chave de idempotência é derivada do (número, destino, texto): um retry do
 * MESMO texto ao mesmo cliente não duplica. (Limite conhecido: duas respostas humanas idênticas e consecutivas ao mesmo cliente
 * contam como uma — aceitável para o piloto; o webhook definitivo pode injetar chave própria.)
 */
export function provedorViaMeta(enviar: EnviarMeta): ProvedorWhatsapp {
  return {
    async enviarTexto(phoneNumberId, para, texto) {
      const idempotencyKey = `transf_${crypto.createHash("sha256").update(`${phoneNumberId}|${para}|${texto}`).digest("hex").slice(0, 32)}`;
      try {
        const r = await enviar({ kind: "text", phoneNumberId, to: para, idempotencyKey, text: texto });
        return { ok: r.ok === true, id: r.externalMessageId ?? undefined };
      } catch { return { ok: false }; }
    },
  };
}

export type ResultadoEventoMeta =
  | { dedupeKey: string; tipo: "ignorado"; motivo: "CANAL_DESLIGADO" | "NUMERO_NAO_AUTORIZADO" | "EVENTO_NAO_MENSAGEM_DE_CLIENTE" | "SEM_TEXTO" }
  | { dedupeKey: string; tipo: "processado"; resultado: ResultadoRecebida }
  | { dedupeKey: string; tipo: "erro"; codigo: "FALHA_PROCESSAMENTO" };

/**
 * Processa o lote de eventos de um webhook. Só `inbound_message` com texto (ou legenda de mídia) entra; status, eco do vendedor,
 * sincronizações e eventos não suportados são ignorados aqui (continuam com seus próprios tratamentos no webhook).
 * `metaCfg` (opcional): quando informado, aplica o kill switch do canal e a lista de `phone_number_id` autorizados — fail-closed.
 * Um erro num evento nunca derruba os demais e nunca devolve conteúdo da mensagem.
 */
export async function processarEventosMetaTransferencia(
  eventos: MetaCanonicalEvent[], cfg: ConfigNumeros, provedor: ProvedorWhatsapp, now = Date.now(), metaCfg?: MetaConfigDoc,
): Promise<ResultadoEventoMeta[]> {
  const out: ResultadoEventoMeta[] = [];
  for (const ev of eventos) {
    const dedupeKey = "dedupeKey" in ev ? ev.dedupeKey : "n/a";
    if (ev.kind !== "inbound_message") { out.push({ dedupeKey, tipo: "ignorado", motivo: "EVENTO_NAO_MENSAGEM_DE_CLIENTE" }); continue; }
    if (metaCfg) {
      if (metaCfg.provider === "disabled") { out.push({ dedupeKey, tipo: "ignorado", motivo: "CANAL_DESLIGADO" }); continue; }
      if (!metaCfg.authorizedPhoneNumberIds.includes(ev.phoneNumberId)) { out.push({ dedupeKey, tipo: "ignorado", motivo: "NUMERO_NAO_AUTORIZADO" }); continue; }
    }
    const texto = ev.text ?? ev.mediaRef?.caption ?? null;
    if (!texto) { out.push({ dedupeKey, tipo: "ignorado", motivo: "SEM_TEXTO" }); continue; }
    try {
      const resultado = await processarMensagemRecebida(cfg, { phoneNumberId: ev.phoneNumberId, de: ev.from, texto, providerMessageId: ev.externalMessageId }, provedor, now);
      out.push({ dedupeKey, tipo: "processado", resultado });
    } catch { out.push({ dedupeKey, tipo: "erro", codigo: "FALHA_PROCESSAMENTO" }); }
  }
  return out;
}

/** Resposta da equipe ao cliente pelo número da marca (via envio injetado). */
export function responderPelaMeta(cfg: ConfigNumeros, atendimentoId: string, responsavelUid: string, texto: string, enviar: EnviarMeta, now = Date.now()): Promise<ResultadoRespostaHumana> {
  return responderComoHumano(cfg, atendimentoId, responsavelUid, texto, provedorViaMeta(enviar), now);
}
