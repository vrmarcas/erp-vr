/**
 * inteligencia/retencao_executor.ts — executor da retenção automática (2026-12-10). NÃO AGENDADO: nenhuma rotina chama
 * isto em produção. Reaproveita a MESMA exclusão do "apagar conversa" (forgetWebConversation): mensagens
 * (subcoleção), registros técnicos, eventos e pedidos marcados da conversa; fica só o registro mínimo da exclusão.
 *
 * Ordem: 1) solicitações de exclusão pendentes (titular) → 2) conversas de teste vencidas → 3) conversas reais vencidas
 * → 4) registros técnicos antigos → 5) eventos antigos. Dados derivados AGREGADOS (Central de Inteligência: só
 * contagens por rótulo, sem identificador) não são apagados — não identificam ninguém.
 * Exceções justificadas (nunca apagadas): `retencaoExcecao` vigente com motivo (ex.: obrigação legal, disputa), conversa
 * aguardando/em atendimento humano. `dryRun` (padrão) só lista.
 */
import * as admin from "firebase-admin";
import { forgetWebConversation } from "../web_channel/web_atendimento_store";
import type { PoliticaRetencao } from "./retencao_historico_core";

export const SOLICITACOES_COL = "valeria_exclusao_solicitacoes";
export const EXECUCOES_COL = "valeria_retencao_execucoes";
const DIA = 86400e3;

export interface RelatorioRetencao {
  dryRun: boolean;
  solicitacoes: number; conversasTeste: number; conversasReais: number; rastros: number; eventos: number;
  excecoes: { motivo: string; quantidade: number }[];
}

export function excecaoVigente(a: FirebaseFirestore.DocumentData, agora: number): string | null {
  const e = a.retencaoExcecao as { motivo?: unknown; ate?: unknown } | undefined;
  if (e && typeof e.motivo === "string" && e.motivo.trim().length >= 5 && (typeof e.ate !== "number" || e.ate > agora)) return `excecao: ${e.motivo.trim().slice(0, 60)}`;
  if (a.status === "aguardando_humano" || (a.modoAtendimento === "humano" && a.status !== "resolvido")) return "atendimento humano em andamento";
  return null;
}

export async function executarRetencao(opts: { agora: number; politica: PoliticaRetencao; dryRun?: boolean; limite?: number; db?: FirebaseFirestore.Firestore }): Promise<RelatorioRetencao> {
  const db = opts.db ?? admin.firestore();
  const dryRun = opts.dryRun !== false;
  const limite = opts.limite ?? 200;
  const { agora, politica } = opts;
  const rel: RelatorioRetencao = { dryRun, solicitacoes: 0, conversasTeste: 0, conversasReais: 0, rastros: 0, eventos: 0, excecoes: [] };
  const exc = new Map<string, number>();
  const protegidas = new Set<string>(); // conversas em exceção: nada delas é apagado, nem rastros/eventos por idade
  const apagar = async (id: string) => { if (!dryRun) await forgetWebConversation(id, "retencao", agora); };

  // 1) Pedidos do titular (e-mail/equipe): prevalecem sobre qualquer prazo.
  const sol = await db.collection(SOLICITACOES_COL).where("status", "==", "pendente").limit(limite).get();
  for (const d of sol.docs) {
    const id = String(d.get("atendimentoId") ?? "");
    if (!id) continue;
    rel.solicitacoes++;
    if (!dryRun) { await forgetWebConversation(id, "equipe", agora); await d.ref.set({ status: "concluida", concluidaEm: agora }, { merge: true }); }
  }
  // 2) e 3) Conversas do site vencidas (última atividade).
  const atds = await db.collection("atendimentos").where("channel", "==", "site").where("updatedAt", "<", agora - politica.testesDias * DIA).limit(limite * 5).get();
  for (const d of atds.docs) {
    const a = d.data();
    if (a.exclusaoSolicitadaEm) continue; // já reduzida ao registro mínimo
    const ultima = Number(a.ultimaInteracaoEm ?? a.updatedAt ?? a.createdAt) || 0;
    const prazo = (a.isTeste === true ? politica.testesDias : politica.conversasDias) * DIA;
    if (agora - ultima <= prazo) continue;
    const motivo = excecaoVigente(a, agora);
    if (motivo) { exc.set(motivo, (exc.get(motivo) ?? 0) + 1); protegidas.add(d.id); continue; }
    if (a.isTeste === true) rel.conversasTeste++; else rel.conversasReais++;
    await apagar(d.id);
  }
  // 4) e 5) Registros técnicos e eventos antigos (inclui os de conversas ainda dentro do prazo).
  const velhos = async (col: string, dias: number) => {
    const s = await db.collection(col).where("createdAt", "<", agora - dias * DIA).limit(limite * 5).get();
    const alvo = s.docs.filter((x) => !protegidas.has(String(x.get("atendimentoId") ?? "")));
    if (!dryRun) for (let i = 0; i < alvo.length; i += 400) { const b = db.batch(); alvo.slice(i, i + 400).forEach((x) => b.delete(x.ref)); await b.commit(); }
    return alvo.length;
  };
  rel.rastros = await velhos("valeria_web_turn_traces", politica.rastrosDias);
  rel.eventos = await velhos("valeria_web_events", politica.eventosDias);
  rel.excecoes = [...exc.entries()].map(([motivo, quantidade]) => ({ motivo, quantidade }));
  // Registro da execução: só números (sem ids de conversa).
  await db.collection(EXECUCOES_COL).add({ em: agora, ...rel, politica });
  return rel;
}
