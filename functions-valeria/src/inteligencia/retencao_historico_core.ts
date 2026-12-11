/**
 * inteligencia/retencao_historico_core.ts — retenção automática e organização do histórico administrativo
 * (núcleo PURO, 2026-12-10). NÃO ATIVADO: nenhuma rotina agendada apaga dado algum; o planejador só LISTA o que
 * estaria vencido (dry-run). Prazos são parâmetros — os valores definitivos dependem da política consolidada.
 *
 * Histórico administrativo — quatro situações distintas (nunca confundidas):
 *  - "em_andamento": conversa aberta (ValerIA ou humano);
 *  - "encerrada": resolvida pela equipe (continua no histórico);
 *  - "arquivada": encerrada há mais de `arquivarAposDias` (fora da caixa de entrada, consultável);
 *  - "excluida_pelo_visitante": o visitante apagou a conversa (/forget) — conteúdo já removido; só o registro
 *    mínimo da exclusão permanece, sem mensagens.
 */
export interface AtendimentoResumo {
  id: string; createdAt: number; updatedAt?: number; status?: string; isTeste?: boolean;
  excluidoPeloVisitanteEm?: number | null; resolvidoEm?: number | null;
}
export type SituacaoHistorico = "em_andamento" | "encerrada" | "arquivada" | "excluida_pelo_visitante";

export function situacaoHistorico(a: AtendimentoResumo, now: number, arquivarAposDias = 30): SituacaoHistorico {
  if (a.excluidoPeloVisitanteEm) return "excluida_pelo_visitante";
  if (a.status === "resolvido") {
    const fim = a.resolvidoEm ?? a.updatedAt ?? a.createdAt;
    return now - fim > arquivarAposDias * 86400e3 ? "arquivada" : "encerrada";
  }
  return "em_andamento";
}

export interface PoliticaRetencao {
  /** Conversas reais encerradas: conteúdo (mensagens) mantido por N dias após o encerramento. */
  conversasDias: number;
  /** Rastros técnicos por turno (custo/latência). */
  rastrosDias: number;
  /** Eventos do widget (cliques, carrinho) — viram agregados antes de sair. */
  eventosDias: number;
  /** Conversas de teste. */
  testesDias: number;
  /** Códigos de transferência entre canais (P2): dias APÓS expirar/usar. Padrão 30. */
  transferenciasDias?: number;
  /** Registro de tentativas inválidas de código (anti-adivinhação): padrão 2 dias. */
  tentativasDias?: number;
  /** Contatos voluntários (P3) sem atendimento ativo: padrão 365 dias, ou antes, a pedido/opt-out. */
  contatosDias?: number;
}
/** Valores PROPOSTOS (rascunho para a política); não são promessa publicada. */
export const POLITICA_PROPOSTA: PoliticaRetencao = { conversasDias: 180, rastrosDias: 90, eventosDias: 365, testesDias: 7 };

export interface ItemRetencao { colecao: string; id: string; createdAt: number; atendimentoId?: string; encerradoEm?: number | null; isTeste?: boolean }
export interface PlanoRetencao { vencidos: Array<{ colecao: string; id: string; motivo: string }>; total: number; porColecao: Record<string, number>; dryRun: true }

/** Dry-run: lista o que venceria pela política. Conversas em andamento NUNCA vencem; nada é apagado aqui. */
export function planejarRetencao(itens: ItemRetencao[], politica: PoliticaRetencao, now: number): PlanoRetencao {
  const dia = 86400e3;
  const vencidos: PlanoRetencao["vencidos"] = [];
  for (const it of itens) {
    let limite: number | null = null; let motivo = "";
    if (it.isTeste) { limite = politica.testesDias; motivo = `teste com mais de ${limite} dias`; }
    else if (it.colecao === "atendimentos") {
      if (!it.encerradoEm) continue; // em andamento: nunca
      if (now - it.encerradoEm > politica.conversasDias * dia) vencidos.push({ colecao: it.colecao, id: it.id, motivo: `encerrada há mais de ${politica.conversasDias} dias` });
      continue;
    } else if (it.colecao === "valeria_web_turn_traces") { limite = politica.rastrosDias; motivo = `rastro técnico com mais de ${limite} dias`; }
    else if (it.colecao === "valeria_web_events") { limite = politica.eventosDias; motivo = `evento com mais de ${limite} dias (agregar antes)`; }
    else if (it.colecao === "valeria_transferencias") { limite = politica.transferenciasDias ?? 30; motivo = `código de transferência com mais de ${limite} dias`; }
    else if (it.colecao === "valeria_transferencias_tentativas") { limite = politica.tentativasDias ?? 2; motivo = `registro de tentativas com mais de ${limite} dias`; }
    else if (it.colecao === "valeria_contatos_voluntarios") { limite = politica.contatosDias ?? 365; motivo = `contato voluntário sem atendimento há mais de ${limite} dias`; }
    if (limite != null && now - it.createdAt > limite * dia) vencidos.push({ colecao: it.colecao, id: it.id, motivo });
  }
  const porColecao: Record<string, number> = {};
  for (const v of vencidos) porColecao[v.colecao] = (porColecao[v.colecao] ?? 0) + 1;
  return { vencidos, total: vencidos.length, porColecao, dryRun: true };
}
