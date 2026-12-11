/**
 * web_channel/recuperacao_core.ts — P4: RECUPERAÇÃO COMERCIAL (planejador PURO, sem envio — 2026-12-11).
 *
 * Decide O QUE seria feito para uma jornada interrompida; NUNCA envia nada (os disparos dependem de aprovação de
 * privacidade, da Meta e da Yever). Regras:
 *  - pagamento confirmado (ou pedido existente) → nunca recuperar;
 *  - e-mail: a Yever já tem recuperação nativa → o ERP não envia e-mail próprio (sem duplicidade), só registra;
 *  - WhatsApp: só com contato voluntário + consentimento para essa finalidade + canal oficial ativo;
 *  - site: retomada da jornada (carrinho/conversa) quando o visitante volta — sem contato externo;
 *  - frequência: no máximo 1 tentativa por canal por jornada e intervalo mínimo entre tentativas; preferências respeitadas;
 *  - incentivo só se houver regra AUTORIZADA (nunca criado aqui).
 */
export type EtapaAbandono = "conversa" | "recomendacao" | "carrinho" | "checkout" | "pagamento";
export interface Jornada {
  id: string; atendimentoId: string; marca: "vitre" | "vr_marcas";
  ultimoEvento: number; teveRecomendacao: boolean; teveCarrinho: boolean; clicouCheckout: boolean; iniciouPagamento: boolean;
  pagamentoConfirmado: boolean; pedidoExistente: boolean;
  contato: null | { whatsapp: boolean; email: boolean; consentimentoRecuperacao: boolean; optOut: boolean };
  tentativas: Array<{ canal: Canal; em: number; chave: string }>;
}
export type Canal = "site" | "whatsapp" | "email_yever";
export interface Ambiente { metaAtiva: boolean; yeverAtiva: boolean; yeverRecuperacaoNativa: boolean; recuperacaoAutorizada: boolean; incentivoAutorizadoId: string | null }
export interface Decisao { acao: "nenhuma" | "aguardar" | "retomar_no_site" | "whatsapp" | "deixar_com_yever"; motivo: string; etapa: EtapaAbandono; chaveDedupe: string | null; incentivoId: string | null; enviar: false }

export const ESPERA_MIN_MS = 60 * 60e3;          // só considera abandono após 1 h parado
export const INTERVALO_MIN_MS = 24 * 3600e3;     // entre tentativas
export function etapaDoAbandono(j: Jornada): EtapaAbandono {
  return j.iniciouPagamento ? "pagamento" : j.clicouCheckout ? "checkout" : j.teveCarrinho ? "carrinho" : j.teveRecomendacao ? "recomendacao" : "conversa";
}
export function decidirRecuperacao(j: Jornada, amb: Ambiente, now = Date.now()): Decisao {
  const etapa = etapaDoAbandono(j);
  const d = (acao: Decisao["acao"], motivo: string, canal: Canal | null = null): Decisao => ({ acao, motivo, etapa, chaveDedupe: canal ? `${j.id}|${canal}|${etapa}` : null, incentivoId: canal && amb.incentivoAutorizadoId ? amb.incentivoAutorizadoId : null, enviar: false });
  if (j.pagamentoConfirmado || j.pedidoExistente) return d("nenhuma", "PAGO_OU_PEDIDO_EXISTENTE");
  if (now - j.ultimoEvento < ESPERA_MIN_MS) return d("aguardar", "JORNADA_RECENTE");
  if (etapa === "conversa" || etapa === "recomendacao") return d("retomar_no_site", "SEM_CARRINHO_SO_RETOMADA_NO_SITE", "site");
  if (j.contato?.optOut) return d("retomar_no_site", "OPT_OUT_RESPEITADO", "site");
  const ultima = j.tentativas.reduce((m, t) => Math.max(m, t.em), 0);
  if (ultima && now - ultima < INTERVALO_MIN_MS) return d("aguardar", "INTERVALO_MINIMO");
  const jaTentou = (c: Canal) => j.tentativas.some((t) => t.canal === c);
  if (!amb.recuperacaoAutorizada) return d("retomar_no_site", "RECUPERACAO_EXTERNA_NAO_AUTORIZADA", "site");
  if (j.contato?.whatsapp && j.contato.consentimentoRecuperacao && amb.metaAtiva && !jaTentou("whatsapp")) return d("whatsapp", "CONTATO_E_CONSENTIMENTO", "whatsapp");
  if (amb.yeverAtiva && amb.yeverRecuperacaoNativa && (etapa === "checkout" || etapa === "pagamento")) return d("deixar_com_yever", "RECUPERACAO_NATIVA_YEVER_SEM_DUPLICAR", "email_yever");
  return d("retomar_no_site", "SEM_CANAL_EXTERNO_ELEGIVEL", "site");
}
/** Histórico/mensuração: agrega decisões e resultados (recuperada só com pagamento confirmado depois da tentativa). */
export function medirRecuperacao(itens: Array<{ decisao: Decisao; pagoDepois: boolean; valorCents: number }>) {
  const por = (a: string) => itens.filter((i) => i.decisao.acao === a).length;
  const tentadas = itens.filter((i) => ["whatsapp", "deixar_com_yever", "retomar_no_site"].includes(i.decisao.acao));
  const rec = tentadas.filter((i) => i.pagoDepois);
  return { jornadas: itens.length, ignoradasPagas: itens.filter((i) => i.decisao.motivo === "PAGO_OU_PEDIDO_EXISTENTE").length, porAcao: { whatsapp: por("whatsapp"), yever: por("deixar_com_yever"), site: por("retomar_no_site"), aguardar: por("aguardar") }, recuperadas: rec.length, receitaRecuperadaCents: rec.reduce((s, i) => s + i.valorCents, 0), nota: "recuperada = pagamento confirmado após a tentativa; não prova causalidade" };
}
