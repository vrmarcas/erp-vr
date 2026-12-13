/**
 * inteligencia/retencao_relatorio.ts — Fase 5 (5.11): RELATÓRIO da simulação de retenção (PURO, determinístico, sem I/O).
 *
 * Mostra EXATAMENTE o que entraria no primeiro corte e por qual regra, e o que ficaria de fora por PROTEÇÃO. Nada é apagado:
 *  - este módulo não importa Firestore nem rede; só recebe registros SINTÉTICOS e devolve dados;
 *  - `executarRetencao` é a única porta de execução e RECUSA sempre enquanto `EXCLUSAO_AUTOMATICA_ATIVA` for false
 *    (constante de código, não configuração: ligar exige mudança revisada + política de privacidade aprovada, 5.1);
 *  - `exigirDadosSinteticos` recusa qualquer origem que não seja sintética (análise de conversas reais fica desligada).
 */
import { planejarRetencao, type ItemRetencao, type PoliticaRetencao } from "./retencao_historico_core";

/** Interruptor de código. Deliberadamente NÃO lê flag do Firestore/ambiente: não pode ser ligado por configuração. */
export const EXCLUSAO_AUTOMATICA_ATIVA = false as const;
/** Idem para a análise de conversas reais pela Central. */
export const ANALISE_CONVERSAS_REAIS_ATIVA = false as const;

export function exigirDadosSinteticos(origem: unknown): void {
  if (origem !== "sintetico") throw new Error("ANALISE_REAL_DESLIGADA");
}

export type MotivoProtecao = "guarda_legal" | "pedido_em_andamento" | "disputa_aberta" | "optin_ativo" | "retencao_fiscal";
export const PROTECAO_ROTULO: Record<MotivoProtecao, string> = {
  guarda_legal: "sob guarda legal/ordem judicial", pedido_em_andamento: "vinculado a pedido em andamento",
  disputa_aberta: "disputa/contestação aberta", optin_ativo: "contato com opt-in ativo (consentimento vigente)", retencao_fiscal: "obrigação fiscal/contábil de guarda",
};
export interface RegistroRetencao extends ItemRetencao { protecoes?: MotivoProtecao[]; ref?: string }

export interface RegraRetencao { id: string; descricao: string; limiteDias: number }
export function regraDoRegistro(it: ItemRetencao, p: PoliticaRetencao): RegraRetencao | null {
  if (it.isTeste) return { id: "R1_TESTE", descricao: "dados de teste", limiteDias: p.testesDias };
  switch (it.colecao) {
    case "atendimentos": return { id: "R2_ATENDIMENTO_ENCERRADO", descricao: "conversa encerrada (conteúdo)", limiteDias: p.conversasDias };
    case "valeria_web_turn_traces": return { id: "R3_RASTRO_TECNICO", descricao: "rastro técnico por turno", limiteDias: p.rastrosDias };
    case "valeria_web_events": return { id: "R4_EVENTO_WIDGET", descricao: "evento do widget (agregar antes)", limiteDias: p.eventosDias };
    case "valeria_transferencias": return { id: "R5_TRANSFERENCIA", descricao: "código de transferência entre canais", limiteDias: p.transferenciasDias ?? 30 };
    case "valeria_transferencias_tentativas": return { id: "R6_TENTATIVAS", descricao: "registro de tentativas de código", limiteDias: p.tentativasDias ?? 2 };
    case "valeria_contatos_voluntarios": return { id: "R7_CONTATO_VOLUNTARIO", descricao: "contato voluntário sem atendimento", limiteDias: p.contatosDias ?? 365 };
    default: return null;
  }
}

const DIA = 86400e3;
export interface LinhaRelatorio { regra: string; colecao: string; id: string; ref: string; idadeDias: number; limiteDias: number; motivo: string; protecoes?: string[] }
export interface RelatorioRetencao {
  dryRun: true; simulacao: true; exclusaoAutomaticaAtiva: false; geradoEm: number; origem: "sintetico";
  primeiroCorte: LinhaRelatorio[]; protegidos: LinhaRelatorio[]; mantidos: LinhaRelatorio[];
  totais: { primeiroCorte: number; protegidos: number; mantidos: number; porRegra: Record<string, { primeiroCorte: number; protegidos: number; mantidos: number }> };
}

export function gerarRelatorioRetencao(registros: RegistroRetencao[], politica: PoliticaRetencao, now: number, origem: "sintetico" = "sintetico"): RelatorioRetencao {
  exigirDadosSinteticos(origem);
  const vencidos = new Map(planejarRetencao(registros, politica, now).vencidos.map((v) => [`${v.colecao}/${v.id}`, v.motivo]));
  const rel: RelatorioRetencao = { dryRun: true, simulacao: true, exclusaoAutomaticaAtiva: false, geradoEm: now, origem: "sintetico", primeiroCorte: [], protegidos: [], mantidos: [], totais: { primeiroCorte: 0, protegidos: 0, mantidos: 0, porRegra: {} } };
  const regras = [...registros].sort((a, b) => (a.colecao + a.id).localeCompare(b.colecao + b.id));
  for (const it of regras) {
    const regra = regraDoRegistro(it, politica);
    if (!regra) continue;
    const refTempo = !it.isTeste && it.colecao === "atendimentos" && it.encerradoEm ? it.encerradoEm : it.createdAt;
    const base = { regra: regra.id, colecao: it.colecao, id: it.id, ref: it.ref ?? `${it.colecao}/${it.id}`, idadeDias: Math.floor((now - refTempo) / DIA), limiteDias: regra.limiteDias };
    const t = (rel.totais.porRegra[regra.id] ??= { primeiroCorte: 0, protegidos: 0, mantidos: 0 });
    const motivoVenc = vencidos.get(`${it.colecao}/${it.id}`);
    if (motivoVenc) {
      const prot = it.protecoes ?? [];
      if (prot.length) { rel.protegidos.push({ ...base, motivo: `venceria (${motivoVenc}), mas está ${prot.map((m) => PROTECAO_ROTULO[m] ?? m).join("; ")}`, protecoes: [...prot] }); t.protegidos++; rel.totais.protegidos++; }
      else { rel.primeiroCorte.push({ ...base, motivo: motivoVenc }); t.primeiroCorte++; rel.totais.primeiroCorte++; }
    } else {
      const andamento = it.colecao === "atendimentos" && !it.isTeste && !it.encerradoEm;
      rel.mantidos.push({ ...base, motivo: andamento ? "conversa em andamento (nunca vence)" : `dentro do prazo (${base.idadeDias} de ${regra.limiteDias} dias)`, ...(it.protecoes?.length ? { protecoes: [...it.protecoes] } : {}) });
      t.mantidos++; rel.totais.mantidos++;
    }
  }
  return rel;
}

export function relatorioCsv(r: RelatorioRetencao): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const linhas = [["situacao", "regra", "registro", "idade_dias", "limite_dias", "motivo"].join(",")];
  for (const [sit, lista] of [["primeiro_corte", r.primeiroCorte], ["protegido", r.protegidos], ["mantido", r.mantidos]] as const)
    for (const l of lista) linhas.push([sit, l.regra, esc(l.ref), l.idadeDias, l.limiteDias, esc(l.motivo)].join(","));
  return linhas.join("\n") + "\n";
}

export function relatorioMarkdown(r: RelatorioRetencao): string {
  const L: string[] = ["# Simulação de retenção — primeiro corte (dados sintéticos)", "", "SIMULAÇÃO: nada foi apagado. Exclusão automática DESLIGADA.", "",
    `Primeiro corte: ${r.totais.primeiroCorte} · Protegidos: ${r.totais.protegidos} · Mantidos: ${r.totais.mantidos}`, "", "| Regra | Primeiro corte | Protegidos | Mantidos |", "|---|---|---|---|"];
  for (const [id, t] of Object.entries(r.totais.porRegra).sort()) L.push(`| ${id} | ${t.primeiroCorte} | ${t.protegidos} | ${t.mantidos} |`);
  const tab = (titulo: string, lista: LinhaRelatorio[]) => { L.push("", `## ${titulo}`, ""); if (!lista.length) { L.push("(nenhum)"); return; } L.push("| Regra | Registro | Idade (dias) | Motivo |", "|---|---|---|---|"); for (const l of lista) L.push(`| ${l.regra} | ${l.ref} | ${l.idadeDias} | ${l.motivo} |`); };
  tab("Entrariam no primeiro corte", r.primeiroCorte); tab("Protegidos (não entram)", r.protegidos);
  return L.join("\n") + "\n";
}

export interface OperacoesExclusao { apagar: (colecao: string, id: string) => Promise<void> | void }
/** Única porta de execução: RECUSA sempre. Nunca chama `ops.apagar` enquanto a constante de código for false. */
export async function executarRetencao(_relatorio: RelatorioRetencao, _ops: OperacoesExclusao): Promise<never> {
  if (!EXCLUSAO_AUTOMATICA_ATIVA) throw new Error("EXCLUSAO_AUTOMATICA_DESLIGADA");
  throw new Error("EXCLUSAO_NAO_IMPLEMENTADA");
}
