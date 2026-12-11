/**
 * inteligencia/propostas_conhecimento.ts — Fase 4 · Etapa 7: MELHORIA SUPERVISIONADA DO CONHECIMENTO (2026-12-11).
 *
 * Oportunidades da Etapa 6 que indicam falta de informação (ficha sem o dado perguntado, dúvida sem resposta oficial) viram
 * PROPOSTAS para o Master. Regras:
 *  - a proposta NUNCA traz texto inventado: o texto é escrito/aprovado pelo Master e exige FONTE OFICIAL (ficha, produção,
 *    política publicada);
 *  - aprovar gera só um RASCUNHO de entrada (`ativo: false`) no formato da base curada (`erp_vr/valeria_web_knowledge`);
 *    nada é publicado automaticamente — a publicação exige rodar a régua 1.2/baterias e uma ação separada;
 *  - nenhuma condição comercial nova (desconto, cupom, prazo, frete, preço) pode entrar por aqui;
 *  - em modo demonstração, decisões ficam numa coleção ISOLADA (nunca na base oficial).
 */
import type { OportunidadePerdida } from "./oportunidades_perdidas";

export type StatusProposta = "pendente_master" | "aprovada_rascunho" | "rejeitada";
export interface PropostaConhecimento {
  id: string;
  tipo: "completar_ficha" | "nova_entrada_base";
  alvo: string;                 // produto/tema (ex.: "capacidade — Porta Cápsulas Cubo para Café")
  pergunta: string;             // pergunta do cliente (exemplo sintético) que revelou a lacuna
  situacaoAtual: string;        // o que a ValerIA conseguiu responder
  textoSugerido: null;          // nunca preenchido automaticamente
  fonteOficialNecessaria: string;
  origemOportunidadeId: string;
  conversas: number;
  status: StatusProposta;
}

export function gerarPropostas(oportunidades: OportunidadePerdida[]): PropostaConhecimento[] {
  return oportunidades.filter((o) => o.geraPropostaConhecimento).map((o) => {
    const alvo = o.titulo.replace(/^Ficha sem o dado: |^Dúvida sem resposta oficial: /, "");
    const ficha = o.categoria === "informacao_ausente_ficha";
    return {
      id: `prop__${o.id}`,
      tipo: ficha ? "completar_ficha" : "nova_entrada_base",
      alvo,
      pergunta: o.exemplos[0]?.cliente ?? "",
      situacaoAtual: o.exemplos[0]?.valeria ?? "",
      textoSugerido: null,
      fonteOficialNecessaria: ficha ? "Medição/dados de produção ou descrição oficial da ficha do produto." : "Política, página ou documento oficial da Vitre.",
      origemOportunidadeId: o.id,
      conversas: o.conversas,
      status: "pendente_master",
    };
  });
}

const PROIBIDO = /\b(desconto|cupom|promo[cç][aã]o|frete gr[aá]tis|prazo de entrega|entrega em|chega em|r\$\s?\d|\d+\s?% ?off)\b/i;

/** Decisão do Master. Aprovar exige texto e fonte; gera rascunho INATIVO. Rejeitar exige motivo. */
export function decidirProposta(p: PropostaConhecimento, d: { acao: "aprovar" | "rejeitar"; texto?: string; fonte?: string; motivo?: string; uid: string; nome?: string }, now = Date.now()):
  { status: StatusProposta; rascunho: null | { id: string; assunto: string; titulo: string; texto: string; fonte: string; ativo: false; confirmadoPor: string; confirmadoEm: number; origemProposta: string; requerValidacaoRegua: true }; motivo?: string } {
  if (p.status !== "pendente_master") throw new Error("PROPOSTA_JA_DECIDIDA");
  if (d.acao === "rejeitar") {
    const motivo = String(d.motivo ?? "").trim();
    if (motivo.length < 3) throw new Error("MOTIVO_OBRIGATORIO");
    return { status: "rejeitada", rascunho: null, motivo: motivo.slice(0, 300) };
  }
  const texto = String(d.texto ?? "").trim(); const fonte = String(d.fonte ?? "").trim();
  if (texto.length < 10) throw new Error("TEXTO_OBRIGATORIO");
  if (fonte.length < 3) throw new Error("FONTE_OFICIAL_OBRIGATORIA");
  if (PROIBIDO.test(texto)) throw new Error("CONDICAO_COMERCIAL_NAO_PERMITIDA");
  return {
    status: "aprovada_rascunho",
    rascunho: {
      id: p.id.replace(/^prop__/, "kb__").slice(0, 60), assunto: p.tipo === "completar_ficha" ? "Ficha técnica" : "Conhecimento da loja",
      titulo: p.alvo.slice(0, 100), texto: texto.slice(0, 1500), fonte: fonte.slice(0, 200), ativo: false,
      confirmadoPor: d.nome ? `${d.nome} (${d.uid})` : d.uid, confirmadoEm: now, origemProposta: p.id, requerValidacaoRegua: true,
    },
  };
}
