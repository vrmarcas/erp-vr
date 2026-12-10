/**
 * commerce_yever/conciliacao_diaria.ts — conciliação diária pela API (2026-12-10). NÃO AGENDADA.
 * Cobre eventos perdidos (a Yever reenvia só 5 vezes) e corrige divergências: cada pedido devolvido por
 * GET /order/list?updated_at_* é aplicado como CONFIRMAÇÃO da API (fonte de verdade), com upsert por reference —
 * nunca cria venda duplicada. Armazenamento injetado (Firestore em produção, memória nos testes).
 */
import { listOrdersUpdatedBetween, type FetchLike } from "./yever_api";
import { applyOrderSnapshot, applyVerification, type OrderDoc } from "./yever_state";

export interface ArmazemPedidos { carregar(reference: string): Promise<OrderDoc | null>; salvar(doc: OrderDoc): Promise<void> }
export interface RelatorioConciliacao { disponivel: boolean; motivo: string | null; recebidos: number; novos: number; atualizados: number; semMudanca: number; mudancasDeStatus: number; invalidos: number; paginas: number }

const brt = (ms: number) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);

/** Janela padrão: ontem e hoje (dias de Brasília), com sobreposição para não perder atualizações na virada do dia. */
export function janelaPadrao(agora: number): { de: string; ate: string } { return { de: brt(agora - 86400e3), ate: brt(agora) }; }

export async function conciliar(opts: { agora: number; de?: string; ate?: string; token: string | null | undefined; armazem: ArmazemPedidos; fetchImpl?: FetchLike; baseUrl?: string; isEmulator?: boolean }): Promise<RelatorioConciliacao> {
  const j = opts.de && opts.ate ? { de: opts.de, ate: opts.ate } : janelaPadrao(opts.agora);
  const rel: RelatorioConciliacao = { disponivel: false, motivo: null, recebidos: 0, novos: 0, atualizados: 0, semMudanca: 0, mudancasDeStatus: 0, invalidos: 0, paginas: 0 };
  const r = await listOrdersUpdatedBetween(j.de, j.ate, { token: opts.token, fetchImpl: opts.fetchImpl, baseUrl: opts.baseUrl, isEmulator: opts.isEmulator });
  if (!r.available) { rel.motivo = r.reason; return rel; }
  rel.disponivel = true; rel.recebidos = r.orders.length; rel.invalidos = r.invalidos; rel.paginas = r.paginas;
  for (const o of r.orders) {
    const prev = await opts.armazem.carregar(o.reference);
    const conf = applyVerification(applyOrderSnapshot(prev, o, "conciliacao_api", opts.agora), { available: true, order: o }, opts.agora);
    if (!prev) rel.novos++;
    else if (prev.status !== conf.status || prev.verification.state !== "confirmado") { rel.atualizados++; if (prev.status !== conf.status) rel.mudancasDeStatus++; }
    else { rel.semMudanca++; }
    await opts.armazem.salvar(conf);
  }
  return rel;
}
