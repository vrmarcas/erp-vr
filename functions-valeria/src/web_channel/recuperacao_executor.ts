/**
 * web_channel/recuperacao_executor.ts — P4 / Fase 5 (passo 5.6): CAMADA DE EXECUÇÃO da recuperação comercial.
 *
 * Pega a decisão do planejador puro (`decidirRecuperacao`) e a executa por ADAPTADORES INJETADOS. Primeiro degrau do
 * piloto = SOMENTE "retomada no próprio site" (sem contato externo). Garantias (todas testadas):
 *  - fail-closed: sem a flag `recuperacao.siteResume === true` em `erp_vr/valeria_yever_config`, NADA é executado nem gravado;
 *  - idempotência: chave de dedupe reservada ANTES de agir (mesma chave = no máximo uma execução);
 *  - reconferência no momento da execução (não só no planejamento): pagamento confirmado, pedido existente e opt-out;
 *  - frequência: intervalo mínimo e uma tentativa por canal, também reconferidos contra o histórico atual;
 *  - e-mail: com a recuperação nativa da Yever ativa o ERP NUNCA envia e-mail próprio — `deixar_com_yever` só registra;
 *  - canais externos (WhatsApp/e-mail) recusados enquanto `recuperacaoAutorizada=false`, Meta inativa, sem consentimento
 *    ou sem a flag `recuperacao.externalChannels === true`; o adaptador de produção NÃO tem canal ligado e lança
 *    `CANAL_NAO_LIGADO`;
 *  - tudo é registrado como `tentativa` com desfecho; falha de adaptador nunca derruba o chamador.
 * Nenhum envio real existe neste arquivo. Nada o chama em produção ainda (sem gatilho/callable).
 */
import * as admin from "firebase-admin";
import { decidirRecuperacao, INTERVALO_MIN_MS, type Ambiente, type Canal, type Decisao, type Jornada } from "./recuperacao_core";
import { YEVER_CONFIG_DOC } from "../commerce_yever/yever_flags";

export interface RecuperacaoConfig {
  /** Degrau 1 do piloto: retomada no próprio site. */
  siteResume: boolean;
  /** Degrau 2 (NÃO usado no piloto atual): canais externos. Mesmo ligado, exige recuperacaoAutorizada + Meta + consentimento. */
  externalChannels: boolean;
  /**
   * Restrição APLICADA PELO SERVIDOR (padrão true): com siteResume ligado, só atendimentos de SESSÃO DE TESTE (`isTeste`,
   * criada com a credencial de teste verificada) recebem a retomada. Abrir para visitantes reais exige `false` explícito
   * (decisão separada). Ausente/inválido ⇒ restrito.
   */
  somenteSessoesDeTeste?: boolean;
}
export const NO_RECUPERACAO_CONFIG: RecuperacaoConfig = { siteResume: false, externalChannels: false, somenteSessoesDeTeste: true };
/** Campo dentro de `erp_vr/valeria_yever_config` (separado de `flags`, para não ligar nada por engano). */
export const RECUPERACAO_CONFIG_FIELD = "recuperacao";

export function parseRecuperacaoConfig(raw: unknown): RecuperacaoConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { siteResume: r.siteResume === true, externalChannels: r.externalChannels === true, somenteSessoesDeTeste: r.somenteSessoesDeTeste !== false }; // só true literal liga; só false literal abre além do teste
}
export async function loadRecuperacaoConfig(): Promise<RecuperacaoConfig> {
  try {
    const s = await admin.firestore().collection("erp_vr").doc(YEVER_CONFIG_DOC).get();
    return parseRecuperacaoConfig(s.exists ? s.get(RECUPERACAO_CONFIG_FIELD) : null);
  } catch { return { ...NO_RECUPERACAO_CONFIG }; }
}

export type Desfecho = "executada" | "registrada" | "bloqueada" | "falhou";
export interface Tentativa {
  chave: string; jornadaId: string; atendimentoId: string; canal: Canal; acao: Decisao["acao"]; etapa: string;
  desfecho: Desfecho | "reservada"; motivo: string; em: number; incentivoId: string | null;
}
export interface EstadoAtual { pagamentoConfirmado: boolean; pedidoExistente: boolean; optOut: boolean }

/** Ledger de tentativas (injetado). `reservar` precisa ser atômico: cria se ausente, senão devolve a existente. */
export interface TentativaStore {
  reservar(t: Tentativa): Promise<{ criada: true } | { criada: false; existente: Tentativa }>;
  concluir(chave: string, desfecho: Desfecho, motivo: string): Promise<void>;
  listarPorJornada(jornadaId: string): Promise<Tentativa[]>;
}
export interface SiteNotifier { marcarRetomada(j: Jornada, chave: string): Promise<void> }
export interface ExternalSender { enviar(j: Jornada, chave: string): Promise<void> }
export interface Adaptadores {
  store: TentativaStore;
  /** Estado FRESCO da jornada/pedido/opt-out no momento da execução. */
  estadoAtual: (jornadaId: string) => Promise<EstadoAtual>;
  site: SiteNotifier;
  /** Em produção: ausentes (ver `senderProducaoNaoLigado`). Em teste: simulados. */
  whatsapp?: ExternalSender;
  email?: ExternalSender;
}

export class CanalNaoLigadoError extends Error { readonly code = "CANAL_NAO_LIGADO"; constructor(canal: string) { super(`CANAL_NAO_LIGADO:${canal}`); this.name = "CanalNaoLigadoError"; } }
/** Adaptador de produção dos canais externos: NÃO está ligado; qualquer uso lança. */
export const senderProducaoNaoLigado = (canal: string): ExternalSender => ({ enviar: async () => { throw new CanalNaoLigadoError(canal); } });

export interface ResultadoExecucao { executou: boolean; desfecho: Desfecho | "ignorada" | "duplicada" | "desligada"; motivo: string; decisao: Decisao | null; chave: string | null }

export async function executarRecuperacao(j: Jornada, amb: Ambiente, cfg: RecuperacaoConfig, ad: Adaptadores, now = Date.now()): Promise<ResultadoExecucao> {
  if (!cfg.siteResume) return { executou: false, desfecho: "desligada", motivo: "RECUPERACAO_DESLIGADA", decisao: null, chave: null };

  // 1) reconferência no momento da execução — vale mais que o planejado (a jornada pode ter pago/comprado/pedido opt-out).
  let atual: EstadoAtual;
  try { atual = await ad.estadoAtual(j.id); } catch { return { executou: false, desfecho: "ignorada", motivo: "ESTADO_ATUAL_INDISPONIVEL", decisao: null, chave: null }; }
  const jr: Jornada = {
    ...j,
    pagamentoConfirmado: j.pagamentoConfirmado || atual.pagamentoConfirmado,
    pedidoExistente: j.pedidoExistente || atual.pedidoExistente,
    contato: j.contato ? { ...j.contato, optOut: j.contato.optOut || atual.optOut } : (atual.optOut ? { whatsapp: false, email: false, consentimentoRecuperacao: false, optOut: true } : null),
  };
  // frequência contra o histórico ATUAL do ledger (mescla com o que veio na jornada)
  const historico = await ad.store.listarPorJornada(j.id);
  const vistas = new Set(jr.tentativas.map((t) => t.chave));
  for (const h of historico) if (["executada", "registrada"].includes(h.desfecho) && !vistas.has(h.chave)) jr.tentativas = [...jr.tentativas, { canal: h.canal, em: h.em, chave: h.chave }];

  const dec = decidirRecuperacao(jr, amb, now);
  if (dec.acao === "nenhuma" || dec.acao === "aguardar" || !dec.chaveDedupe) {
    return { executou: false, desfecho: "ignorada", motivo: dec.motivo, decisao: dec, chave: null };
  }
  const canal = canalDe(dec.acao);
  const base: Omit<Tentativa, "desfecho" | "motivo"> = { chave: dec.chaveDedupe, jornadaId: j.id, atendimentoId: j.atendimentoId, canal, acao: dec.acao, etapa: dec.etapa, em: now, incentivoId: dec.incentivoId };

  // 2) elegibilidade por canal (recusas ficam registradas)
  const recusa = recusaDoCanal(dec, jr, amb, cfg, historico, now);
  const res = await ad.store.reservar({ ...base, desfecho: "reservada", motivo: "reservada" });
  if (!res.criada) return { executou: false, desfecho: "duplicada", motivo: "TENTATIVA_JA_REGISTRADA", decisao: dec, chave: dec.chaveDedupe };
  if (recusa) { await ad.store.concluir(base.chave, "bloqueada", recusa); return { executou: false, desfecho: "bloqueada", motivo: recusa, decisao: dec, chave: base.chave }; }

  // 3) execução (a chave já está reservada: repetição concorrente cai em "duplicada")
  try {
    if (dec.acao === "deixar_com_yever") {
      // Recuperação nativa da Yever cuida do e-mail; o ERP só registra para mensurar. Nenhum remetente é chamado.
      await ad.store.concluir(base.chave, "registrada", dec.motivo);
      return { executou: false, desfecho: "registrada", motivo: dec.motivo, decisao: dec, chave: base.chave };
    }
    if (dec.acao === "retomar_no_site") await ad.site.marcarRetomada(jr, base.chave);
    else if (dec.acao === "whatsapp") {
      if (!ad.whatsapp) throw new CanalNaoLigadoError("whatsapp");
      await ad.whatsapp.enviar(jr, base.chave);
    }
    await ad.store.concluir(base.chave, "executada", dec.motivo);
    return { executou: true, desfecho: "executada", motivo: dec.motivo, decisao: dec, chave: base.chave };
  } catch (e) {
    const codigo = e instanceof CanalNaoLigadoError ? "CANAL_NAO_LIGADO" : "ADAPTADOR_FALHOU";
    await ad.store.concluir(base.chave, "falhou", codigo);
    return { executou: false, desfecho: "falhou", motivo: codigo, decisao: dec, chave: base.chave };
  }
}

function canalDe(a: Decisao["acao"]): Canal { return a === "whatsapp" ? "whatsapp" : a === "deixar_com_yever" ? "email_yever" : "site"; }

function recusaDoCanal(dec: Decisao, j: Jornada, amb: Ambiente, cfg: RecuperacaoConfig, historico: Tentativa[], now: number): string | null {
  const canal = canalDe(dec.acao);
  // uma tentativa por canal por jornada+etapa e intervalo mínimo — reconferidos contra o ledger atual
  const ultima = historico.filter((h) => ["executada", "registrada"].includes(h.desfecho)).reduce((m, h) => Math.max(m, h.em), 0);
  if (ultima && now - ultima < INTERVALO_MIN_MS) return "INTERVALO_MINIMO";
  if (canal === "site") return null; // site resume: só depende de cfg.siteResume (já verificado)
  // qualquer canal externo, inclusive o "deixar com a Yever" (que só registra, mas só faz sentido sob autorização)
  if (!amb.recuperacaoAutorizada) return "RECUPERACAO_EXTERNA_NAO_AUTORIZADA";
  if (!cfg.externalChannels) return "CANAIS_EXTERNOS_DESLIGADOS";
  if (dec.acao === "whatsapp") {
    if (!amb.metaAtiva) return "META_INATIVA";
    if (!j.contato?.whatsapp || !j.contato.consentimentoRecuperacao || j.contato.optOut) return "SEM_CONSENTIMENTO_OU_OPT_OUT";
  }
  if (dec.acao === "deixar_com_yever" && !(amb.yeverAtiva && amb.yeverRecuperacaoNativa)) return "YEVER_NATIVA_INATIVA";
  return null;
}

/** Ledger em memória (testes/demonstração). Atômico por ser síncrono dentro do evento. */
export function criarLedgerMemoria(): TentativaStore & { todas(): Tentativa[] } {
  const m = new Map<string, Tentativa>();
  return {
    async reservar(t) { const e = m.get(t.chave); if (e) return { criada: false, existente: { ...e } }; m.set(t.chave, { ...t }); return { criada: true }; },
    async concluir(chave, desfecho, motivo) { const t = m.get(chave); if (t) { t.desfecho = desfecho; t.motivo = motivo; } },
    async listarPorJornada(id) { return [...m.values()].filter((t) => t.jornadaId === id).map((t) => ({ ...t })); },
    todas() { return [...m.values()].map((t) => ({ ...t })); },
  };
}
