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
import {
  avaliarAtendimento, avaliarContatoVoluntario, avaliarPedidoDireto, avaliarRetencaoAte, avaliarTransferencia,
  type Doc, type MotivoProtecaoDerivada, type PendenciaVerificacao, type ProtecaoDerivada, type VinculosRegistro,
} from "./retencao_protecao";

/** Interruptor de código. Deliberadamente NÃO lê flag do Firestore/ambiente: não pode ser ligado por configuração. */
export const EXCLUSAO_AUTOMATICA_ATIVA = false as const;
/** Idem para a análise de conversas reais pela Central. */
export const ANALISE_CONVERSAS_REAIS_ATIVA = false as const;

export function exigirDadosSinteticos(origem: unknown): void {
  if (origem !== "sintetico") throw new Error("ANALISE_REAL_DESLIGADA");
}

/** Interruptor de código do agendamento: nenhuma rotina agendada de retenção existe nem pode ser ligada por configuração. */
export const AGENDAMENTO_RETENCAO_ATIVO = false as const;

export type MotivoProtecao = MotivoProtecaoDerivada;
export const PROTECAO_ROTULO: Record<MotivoProtecao, string> = {
  guarda_legal: "sob guarda legal/ordem judicial", pedido_em_andamento: "vinculado a pedido em andamento",
  disputa_aberta: "disputa/contestação aberta", optin_ativo: "contato com opt-in ativo (consentimento vigente)", retencao_fiscal: "obrigação fiscal/contábil de guarda",
  orcamento_vinculado: "vinculado a orçamento", pedido_confirmado: "vinculado a pedido com pagamento confirmado", vinculo_crm: "vinculado a oportunidade/cliente/lead do ERP",
  lead_em_atendimento_comercial: "lead já trabalhado pelo ERP", transferencia_ativa: "código de transferência ainda válido",
  retencao_explicita_vigente: "dentro do prazo de retencaoAte gravado no registro", atendimento_aberto: "atendimento em curso", registro_de_exclusao: "comprova exclusão pedida pelo titular",
};
/**
 * `dados` = campos do documento já lidos (sintéticos); `vinculados` = documentos relacionados (undefined = NÃO consultado).
 * `protecoes` = proteção declarada pelo chamador a partir de fonte externa (ex.: guarda legal informada pelo dono): aceita, mas
 * rotulada como declarada. Sem `dados`, registros que exigem verificação saem como INCONCLUSIVOS.
 */
export interface RegistroRetencao extends ItemRetencao { protecoes?: MotivoProtecao[]; ref?: string; dados?: Doc; vinculados?: VinculosRegistro }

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
    // Vencimento pelo próprio `retencaoAte` gravado no documento (limiteDias 0 = prazo do registro, não da política).
    case "valeria_recuperacao_tentativas": return { id: "R8_TENTATIVA_RECUPERACAO", descricao: "tentativa de retomada no site (prazo = retencaoAte)", limiteDias: 0 };
    case "valeria_web_orders": return { id: "R9_PEDIDO_WEB", descricao: "pedido do e-commerce (prazo fiscal = retencaoAte; nunca corte automático)", limiteDias: 0 };
    default: return null;
  }
}

const DIA = 86400e3;
export interface LinhaRelatorio {
  regra: string; colecao: string; id: string; ref: string; idadeDias: number; limiteDias: number; motivo: string; protecoes?: string[];
  /** ids das regras de proteção (P*) que se aplicaram e das pendências (I*) que impediram a verificação. */
  regrasProtecao?: string[]; pendencias?: string[];
}
export interface RelatorioRetencao {
  dryRun: true; simulacao: true; exclusaoAutomaticaAtiva: false; agendamentoAtivo: false; geradoEm: number; origem: "sintetico";
  primeiroCorte: LinhaRelatorio[]; protegidos: LinhaRelatorio[]; mantidos: LinhaRelatorio[]; inconclusivos: LinhaRelatorio[];
  /** Fontes de proteção que ainda não existem no modelo: valem para TODOS os registros enquanto o dono não definir. */
  ressalvas: string[];
  totais: { primeiroCorte: number; protegidos: number; mantidos: number; inconclusivos: number; porRegra: Record<string, { primeiroCorte: number; protegidos: number; mantidos: number; inconclusivos: number }> };
}
export const RESSALVAS_FONTES_NAO_DEFINIDAS = [
  "guarda legal/ordem judicial: não existe campo no modelo (só aceita proteção declarada pelo dono)",
  "opt-out/revogação de campanhas: não existe campo; opt-in aceito é tratado como vigente",
  "encerramento de disputa/reembolso/chargeback: não existe campo; qualquer ocorrência protege",
  "política para pedidos após o prazo fiscal (retencaoAte): não definida; vira inconclusivo",
];

type Avaliacao = { protecoes: ProtecaoDerivada[]; pendencias: PendenciaVerificacao[] };
const vazia = (): Avaliacao => ({ protecoes: [], pendencias: [] });

function avaliarProtecoes(it: RegistroRetencao, now: number): Avaliacao {
  switch (it.colecao) {
    case "atendimentos": return avaliarAtendimento(it.dados, it.vinculados, now);
    case "valeria_contatos_voluntarios": return avaliarContatoVoluntario(it.dados, it.vinculados);
    case "valeria_transferencias": return avaliarTransferencia(it.dados, now);
    case "valeria_recuperacao_tentativas": return avaliarRetencaoAte(it.dados, now);
    case "valeria_web_orders": return avaliarPedidoDireto(it.dados, now);
    default: return vazia(); // rastros, eventos e tentativas de código: sem sinal de proteção no modelo
  }
}

/** Vencimento por idade (planejador) — ou pelo `retencaoAte` do próprio registro (R8/R9). `null` = não dá para saber. */
function venceu(it: RegistroRetencao, politica: PoliticaRetencao, now: number, vencidosPlanejador: Map<string, string>): { venceu: boolean | null; motivo: string } {
  if (it.colecao === "valeria_recuperacao_tentativas" || it.colecao === "valeria_web_orders") {
    const ate = it.dados && typeof it.dados.retencaoAte === "number" ? it.dados.retencaoAte : null;
    if (ate === null) return { venceu: null, motivo: "sem retencaoAte: prazo desconhecido" };
    return ate <= now ? { venceu: true, motivo: `retencaoAte vencido há ${Math.floor((now - ate) / DIA)} dias` } : { venceu: false, motivo: "" };
  }
  // Atendimento marcado "resolvido" mas sem data de encerramento: o planejador o trataria como aberto; aqui é pendência.
  if (it.colecao === "atendimentos" && it.dados?.status === "resolvido" && !it.encerradoEm) return { venceu: null, motivo: "resolvido sem data de encerramento" };
  const m = vencidosPlanejador.get(`${it.colecao}/${it.id}`);
  return m ? { venceu: true, motivo: m } : { venceu: false, motivo: "" };
}

export function gerarRelatorioRetencao(registros: RegistroRetencao[], politica: PoliticaRetencao, now: number, origem: "sintetico" = "sintetico"): RelatorioRetencao {
  exigirDadosSinteticos(origem);
  const vencidos = new Map(planejarRetencao(registros, politica, now).vencidos.map((v) => [`${v.colecao}/${v.id}`, v.motivo]));
  const rel: RelatorioRetencao = { dryRun: true, simulacao: true, exclusaoAutomaticaAtiva: false, agendamentoAtivo: false, geradoEm: now, origem: "sintetico", primeiroCorte: [], protegidos: [], mantidos: [], inconclusivos: [], ressalvas: [...RESSALVAS_FONTES_NAO_DEFINIDAS], totais: { primeiroCorte: 0, protegidos: 0, mantidos: 0, inconclusivos: 0, porRegra: {} } };
  const regras = [...registros].sort((a, b) => (a.colecao + a.id).localeCompare(b.colecao + b.id));
  for (const it of regras) {
    const regra = regraDoRegistro(it, politica);
    if (!regra) continue;
    const refTempo = !it.isTeste && it.colecao === "atendimentos" && it.encerradoEm ? it.encerradoEm : it.createdAt;
    const base = { regra: regra.id, colecao: it.colecao, id: it.id, ref: it.ref ?? `${it.colecao}/${it.id}`, idadeDias: Math.floor((now - refTempo) / DIA), limiteDias: regra.limiteDias };
    const t = (rel.totais.porRegra[regra.id] ??= { primeiroCorte: 0, protegidos: 0, mantidos: 0, inconclusivos: 0 });
    const v = it.isTeste ? { venceu: vencidos.has(`${it.colecao}/${it.id}`), motivo: vencidos.get(`${it.colecao}/${it.id}`) ?? "" } : venceu(it, politica, now, vencidos);
    const av = it.isTeste ? vazia() : avaliarProtecoes(it, now);
    const declaradas: ProtecaoDerivada[] = (it.protecoes ?? []).map((m) => ({ regra: "P0_PROTECAO_DECLARADA", motivo: m, detalhe: `declarada pelo chamador (${PROTECAO_ROTULO[m] ?? m})` }));
    const prot = [...av.protecoes, ...declaradas];
    const comRegras = (extra: Partial<LinhaRelatorio>): Partial<LinhaRelatorio> => ({
      ...extra, ...(prot.length ? { protecoes: [...new Set(prot.map((p) => p.motivo))], regrasProtecao: prot.map((p) => p.regra) } : {}), ...(av.pendencias.length ? { pendencias: av.pendencias.map((p) => p.regra) } : {}),
    });
    if (v.venceu === false) {
      const andamento = it.colecao === "atendimentos" && !it.isTeste && !it.encerradoEm;
      rel.mantidos.push({ ...base, motivo: andamento ? "conversa em andamento (nunca vence)" : it.colecao === "valeria_web_orders" ? "dentro do prazo fiscal (retencaoAte futuro)" : `dentro do prazo (${base.idadeDias} de ${regra.limiteDias} dias)`, ...comRegras({}) } as LinhaRelatorio);
      t.mantidos++; rel.totais.mantidos++;
    } else if (prot.length) {
      const extra = av.pendencias.length ? `; com pendências: ${av.pendencias.map((p) => p.detalhe).join("; ")}` : "";
      rel.protegidos.push({ ...base, motivo: `venceria (${v.motivo || "prazo desconhecido"}), mas está ${[...new Set(prot.map((p) => PROTECAO_ROTULO[p.motivo] ?? p.motivo))].join("; ")} [${prot.map((p) => p.regra).join(", ")}]${extra}`, ...comRegras({}) } as LinhaRelatorio);
      t.protegidos++; rel.totais.protegidos++;
    } else if (av.pendencias.length || v.venceu === null) {
      const pend = av.pendencias.length ? av.pendencias : [{ regra: it.colecao === "atendimentos" ? "I14_SEM_DATA_ENCERRAMENTO" : "I12_SEM_RETENCAO_ATE", detalhe: v.motivo }];
      rel.inconclusivos.push({ ...base, motivo: `INCONCLUSIVO (vence: ${v.venceu === null ? "prazo desconhecido" : v.motivo}) — não apagar nem liberar: ${pend.map((p) => `${p.regra}: ${p.detalhe}`).join("; ")}`, pendencias: pend.map((p) => p.regra) });
      t.inconclusivos++; rel.totais.inconclusivos++;
    } else {
      rel.primeiroCorte.push({ ...base, motivo: v.motivo, regrasProtecao: [] });
      t.primeiroCorte++; rel.totais.primeiroCorte++;
    }
  }
  return rel;
}

export function relatorioCsv(r: RelatorioRetencao): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const linhas = [["situacao", "regra", "registro", "idade_dias", "limite_dias", "motivo"].join(",")];
  for (const [sit, lista] of [["primeiro_corte", r.primeiroCorte], ["protegido", r.protegidos], ["inconclusivo", r.inconclusivos], ["mantido", r.mantidos]] as const)
    for (const l of lista) linhas.push([sit, l.regra, esc(l.ref), l.idadeDias, l.limiteDias, esc(l.motivo)].join(","));
  return linhas.join("\n") + "\n";
}

export function relatorioMarkdown(r: RelatorioRetencao): string {
  const L: string[] = ["# Simulação de retenção — primeiro corte (dados sintéticos)", "", "SIMULAÇÃO: nada foi apagado. Exclusão automática DESLIGADA.", "",
    `Primeiro corte: ${r.totais.primeiroCorte} · Protegidos: ${r.totais.protegidos} · Inconclusivos: ${r.totais.inconclusivos} · Mantidos: ${r.totais.mantidos}`, "", "| Regra | Primeiro corte | Protegidos | Inconclusivos | Mantidos |", "|---|---|---|---|---|"];
  for (const [id, t] of Object.entries(r.totais.porRegra).sort()) L.push(`| ${id} | ${t.primeiroCorte} | ${t.protegidos} | ${t.inconclusivos} | ${t.mantidos} |`);
  const tab = (titulo: string, lista: LinhaRelatorio[]) => { L.push("", `## ${titulo}`, ""); if (!lista.length) { L.push("(nenhum)"); return; } L.push("| Regra | Registro | Idade (dias) | Motivo |", "|---|---|---|---|"); for (const l of lista) L.push(`| ${l.regra} | ${l.ref} | ${l.idadeDias} | ${l.motivo} |`); };
  tab("Entrariam no primeiro corte", r.primeiroCorte); tab("Protegidos (não entram)", r.protegidos); tab("Inconclusivos (tratados como protegidos até resolver)", r.inconclusivos);
  L.push("", "## Ressalvas (fontes de proteção sem definição)", "", ...r.ressalvas.map((x) => `- ${x}`));
  return L.join("\n") + "\n";
}

export interface OperacoesExclusao { apagar: (colecao: string, id: string) => Promise<void> | void }
/** Única porta de execução: RECUSA sempre. Nunca chama `ops.apagar` enquanto a constante de código for false. */
export async function executarRetencao(_relatorio: RelatorioRetencao, _ops: OperacoesExclusao): Promise<never> {
  if (!EXCLUSAO_AUTOMATICA_ATIVA) throw new Error("EXCLUSAO_AUTOMATICA_DESLIGADA");
  throw new Error("EXCLUSAO_NAO_IMPLEMENTADA");
}
