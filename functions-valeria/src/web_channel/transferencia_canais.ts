/**
 * web_channel/transferencia_canais.ts — continuidade site → WhatsApp por IDENTIFICADOR OPACO E TEMPORÁRIO (P2, 2026-12-11).
 *
 * DESLIGADO por padrão (`features.transferCode`); só liga com aprovação, depois da política de privacidade e da integração
 * oficial da Meta. Regras:
 *  - o código (ex.: "VT-7KQ2MX") é aleatório: não contém dado pessoal, credencial, id interno nem conteúdo da conversa;
 *  - vale por TTL curto (padrão 7 dias) e é de uso único para associação;
 *  - CLIQUE ≠ MENSAGEM RECEBIDA: o clique só marca `clicadoEm`; `recebidoEm` só é gravado quando o webhook oficial do WhatsApp
 *    (Meta) receber uma mensagem que contenha o código;
 *  - sem código válido não há associação especulativa (nem por telefone, nome ou horário);
 *  - o vínculo reaproveita o atendimento do ERP (`atendimentos`): canal de origem, canal atual, histórico vinculado e o
 *    `resumoComercial` que já existe — nenhum CRM novo.
 */
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore"; // em functions-valeria, admin.firestore.FieldValue é undefined
import * as crypto from "crypto";

export const TRANSFERENCIAS_COL = "valeria_transferencias";
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sem 0/O, 1/I/L — fácil de ler e digitar
export const CODIGO_RE = /\b(VT|VM)-([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6})\b/;
/** Marca dona do atendimento: o prefixo do código identifica a marca (VT = Vitre, VM = VR Marcas). */
export type Marca = "vitre" | "vr_marcas";
export const PREFIXO_MARCA: Record<Marca, string> = { vitre: "VT", vr_marcas: "VM" };
export const TENTATIVAS_COL = "valeria_transferencias_tentativas";
export const MAX_FALHAS_DIA = 5;
export const TTL_PADRAO_MS = 7 * 24 * 3600_000;

export type StatusTransferencia = "emitido" | "clicado" | "recebido" | "expirado";
export interface Transferencia {
  codigo: string; atendimentoOrigemId: string; canalOrigem: "site"; marca?: Marca; criadoEm: number; expiraEm: number;
  status: StatusTransferencia; clicadoEm: number | null; recebidoEm: number | null; atendimentoDestinoId: string | null; canalDestino: "whatsapp" | null;
}

/** Código opaco: 6 símbolos aleatórios (~29 bits) + prefixo; nada derivado de dados da conversa. */
export function gerarCodigoTransferencia(rand: (n: number) => Buffer = crypto.randomBytes, marca: Marca = "vitre"): string {
  const b = rand(6);
  let s = ""; for (let i = 0; i < 6; i++) s += ALFABETO[b[i] % ALFABETO.length];
  return `${PREFIXO_MARCA[marca]}-${s}`;
}

/** Extrai o código de uma mensagem recebida (WhatsApp). Sem código → null (nunca adivinha). */
export function extrairCodigoTransferencia(texto: string): string | null {
  const m = String(texto || "").toUpperCase().match(CODIGO_RE);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Linha acrescentada à mensagem pré-preenchida do WhatsApp (o cliente vê e pode apagar). */
export function linhaCodigoWhatsapp(codigo: string): string {
  return `Código do meu atendimento no site: ${codigo} (para a equipe continuar de onde parei).`;
}

const db = () => admin.firestore();

/** Emite (ou reaproveita, se ainda válido) o código do atendimento do site. */
export async function emitirTransferencia(atendimentoOrigemId: string, now = Date.now(), ttlMs = TTL_PADRAO_MS, marca: Marca = "vitre"): Promise<string> {
  const atdRef = db().collection("atendimentos").doc(atendimentoOrigemId);
  const atual = (await atdRef.get()).data()?.transferenciaCanal as { codigo?: string; expiraEm?: number } | undefined;
  if (atual?.codigo && typeof atual.expiraEm === "number" && atual.expiraEm > now) return atual.codigo;
  for (let tent = 0; tent < 5; tent++) {
    const codigo = gerarCodigoTransferencia(crypto.randomBytes, marca);
    const ref = db().collection(TRANSFERENCIAS_COL).doc(codigo);
    try {
      await ref.create({ codigo, atendimentoOrigemId, canalOrigem: "site", marca, criadoEm: now, expiraEm: now + ttlMs, status: "emitido", clicadoEm: null, recebidoEm: null, atendimentoDestinoId: null, canalDestino: null } satisfies Transferencia);
      await atdRef.set({ transferenciaCanal: { codigo, expiraEm: now + ttlMs, emitidoEm: now }, canalOrigem: "site" }, { merge: true });
      return codigo;
    } catch { /* colisão (raríssima): tenta outro código */ }
  }
  throw new Error("TRANSFERENCIA_SEM_CODIGO");
}

/** Clique no botão do WhatsApp: intenção, NÃO mensagem recebida. */
export async function registrarCliqueTransferencia(codigo: string, now = Date.now()): Promise<boolean> {
  const ref = db().collection(TRANSFERENCIAS_COL).doc(codigo);
  const snap = await ref.get(); const t = snap.data() as Transferencia | undefined;
  if (!t || t.expiraEm <= now || t.status === "recebido") return false;
  await ref.set({ clicadoEm: t.clicadoEm ?? now, status: "clicado" }, { merge: true });
  return true;
}

export type MotivoRecusa = "SEM_CODIGO" | "DESCONHECIDO" | "EXPIRADO" | "JA_USADO" | "MARCA_DIVERGENTE" | "BLOQUEADO_TENTATIVAS";
/**
 * Mensagem RECEBIDA pelo canal oficial do WhatsApp (chamado pelo webhook da Meta, quando ativo): só associa com código
 * VÁLIDO, da MESMA MARCA do número que recebeu, não expirado e ainda não usado por OUTRO atendimento. Proteções:
 *  - deduplicação: a mesma mensagem reentregue pelo webhook (mesmo destino) devolve ok idempotente, sem novo vínculo;
 *  - associação indevida: código já usado por outro contato → JA_USADO; marca diferente → MARCA_DIVERGENTE;
 *  - adivinhação: ≥ MAX_FALHAS_DIA códigos inválidos do mesmo contato em 24 h → BLOQUEADO_TENTATIVAS (nada é associado).
 */
export async function associarTransferenciaRecebida(textoRecebido: string, atendimentoDestinoId: string, now = Date.now(), marcaDestino: Marca = "vitre"): Promise<{ ok: true; atendimentoOrigemId: string; duplicado?: boolean } | { ok: false; motivo: MotivoRecusa }> {
  const codigo = extrairCodigoTransferencia(textoRecebido);
  if (!codigo) return { ok: false, motivo: "SEM_CODIGO" };
  const ref = db().collection(TRANSFERENCIAS_COL).doc(codigo);
  const tentRef = db().collection(TENTATIVAS_COL).doc(atendimentoDestinoId);
  return db().runTransaction(async (tx) => {
    const [snap, tent] = await Promise.all([tx.get(ref), tx.get(tentRef)]);
    const t = snap.data() as Transferencia | undefined;
    const falhas = ((tent.data()?.falhas as number[]) ?? []).filter((x) => x > now - 86400e3);
    if (falhas.length >= MAX_FALHAS_DIA) return { ok: false as const, motivo: "BLOQUEADO_TENTATIVAS" as const };
    const falhar = (motivo: MotivoRecusa) => { tx.set(tentRef, { falhas: [...falhas, now].slice(-20), atualizadoEm: now }, { merge: true }); return { ok: false as const, motivo }; };
    if (!t) return falhar("DESCONHECIDO");
    if ((t.marca ?? "vitre") !== marcaDestino) return falhar("MARCA_DIVERGENTE");
    if (t.status === "recebido") return t.atendimentoDestinoId === atendimentoDestinoId ? { ok: true as const, atendimentoOrigemId: t.atendimentoOrigemId, duplicado: true } : falhar("JA_USADO");
    if (t.expiraEm <= now) { tx.set(ref, { status: "expirado" }, { merge: true }); return { ok: false as const, motivo: "EXPIRADO" as const }; }
    tx.set(ref, { status: "recebido", recebidoEm: now, atendimentoDestinoId, canalDestino: "whatsapp" }, { merge: true });
    const vinculo = { em: now, codigo, marca: marcaDestino };
    tx.set(db().collection("atendimentos").doc(t.atendimentoOrigemId), { canalAtual: "whatsapp", vinculos: FieldValue.arrayUnion({ ...vinculo, atendimentoId: atendimentoDestinoId, canal: "whatsapp" }) }, { merge: true });
    tx.set(db().collection("atendimentos").doc(atendimentoDestinoId), { canalOrigem: "site", canalAtual: "whatsapp", marca: marcaDestino, vinculos: FieldValue.arrayUnion({ ...vinculo, atendimentoId: t.atendimentoOrigemId, canal: "site" }) }, { merge: true });
    return { ok: true as const, atendimentoOrigemId: t.atendimentoOrigemId };
  });
}

/**
 * Resumo para a equipe (ERP) a partir do que o atendimento JÁ guarda — nenhum dado novo é coletado aqui.
 * Campos ausentes ficam null (nunca inventados).
 */
export function resumoTransferencia(atd: Record<string, unknown>): {
  marca: Marca; canalOrigem: string | null; canalAtual: string | null; historicoVinculado: Array<{ atendimentoId: string; canal: string }>;
  produtosDeInteresse: string[]; necessidade: string | null; orcamentoCents: number | null; objecoes: string[]; etapaDaCompra: string; responsavel: string | null;
} {
  const rc = (atd.resumoComercial ?? {}) as Record<string, unknown>;
  const prods = Array.isArray(rc.produtosRecomendados) ? (rc.produtosRecomendados as Array<{ titulo?: string }>).map((p) => String(p.titulo ?? "")).filter(Boolean).slice(0, 5) : [];
  const etapa = rc.compraConfirmada ? "compra confirmada" : rc.checkoutClicado ? "checkout iniciado" : (atd.webCartAdds as number) > 0 ? "adicionou ao carrinho" : prods.length ? "recebeu recomendações" : "início";
  return {
    marca: atd.marca === "vr_marcas" ? "vr_marcas" : "vitre",
    canalOrigem: (atd.canalOrigem as string) ?? (atd.channel === "site" ? "site" : null),
    canalAtual: (atd.canalAtual as string) ?? (atd.channel as string) ?? null,
    historicoVinculado: Array.isArray(atd.vinculos) ? (atd.vinculos as Array<{ atendimentoId: string; canal: string }>).map((v) => ({ atendimentoId: v.atendimentoId, canal: v.canal })) : [],
    produtosDeInteresse: prods,
    necessidade: typeof rc.necessidade === "string" ? rc.necessidade : null,
    orcamentoCents: typeof rc.orcamentoMaxCents === "number" ? rc.orcamentoMaxCents : null,
    objecoes: Array.isArray(rc.objecoes) ? (rc.objecoes as string[]).slice(0, 5) : [],
    etapaDaCompra: etapa,
    responsavel: (atd.responsavelNome as string) ?? null,
  };
}
