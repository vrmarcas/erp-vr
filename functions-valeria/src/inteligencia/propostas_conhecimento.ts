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

/* ─────────────── Etapa 7 final: fila supervisionada com versões, teste, reversão e autorização ───────────────
 * Estados: pendente_master → rascunho (salvo/editado; cada edição é uma VERSÃO) → testada (resultado do teste) →
 * autorizada (o Master autorizou publicar no futuro). Em nenhum estado algo é escrito na base oficial: a publicação real
 * é uma ação separada, fora deste módulo, que ainda exige rodar a régua 1.2 com o modelo. Rejeitar exige motivo e pode
 * ser revertido (volta a rascunho a partir de uma versão). */
export type EstadoFila = "pendente_master" | "rascunho" | "testada" | "autorizada" | "rejeitada";
export interface VersaoRascunho { v: number; texto: string; fonte: string; por: string; em: number; origem: "edicao" | "reversao" }
export interface ResultadoTeste { aprovado: boolean; em: number; checagens: Array<{ nome: string; ok: boolean; detalhe: string }>; observacao: string }
export interface EstadoProposta {
  status: EstadoFila; versoes: VersaoRascunho[]; versaoAtual: number | null; teste: ResultadoTeste | null;
  motivoRejeicao: string | null; autorizadoPor: string | null; autorizadoEm: number | null;
  publicadoNaBaseOficial: false; historico: Array<{ acao: string; por: string; em: number; detalhe?: string }>;
}
export const estadoInicial = (): EstadoProposta => ({ status: "pendente_master", versoes: [], versaoAtual: null, teste: null, motivoRejeicao: null, autorizadoPor: null, autorizadoEm: null, publicadoNaBaseOficial: false, historico: [] });

const ATRIBUTO_EXIGE: Array<[RegExp, RegExp, string]> = [
  [/^capacidade\b/, /\d/, "informa um número (capacidade)"],
  [/^outros tamanhos\b/, /\d|\bn[aã]o (h[aá]|temos|existe)\b/i, "informa medidas ou que não há outro tamanho"],
  [/^resist[eê]ncia\b/, /\b(resist|quebr|impact|espessura|mm)\b/i, "trata de resistência/espessura"],
  [/^uso indicado\b/, /\b(serv|uso|indicad|aliment|decor|organiz)\w*/i, "diz o uso indicado"],
];
/** Teste determinístico do rascunho (sem modelo, custo zero): confere se o texto responde à pergunta que revelou a lacuna. */
export function testarRascunho(p: PropostaConhecimento, versao: VersaoRascunho, now = Date.now()): ResultadoTeste {
  const ch: ResultadoTeste["checagens"] = [];
  ch.push({ nome: "fonte oficial", ok: versao.fonte.trim().length >= 3, detalhe: versao.fonte || "ausente" });
  ch.push({ nome: "sem condição comercial", ok: !PROIBIDO.test(versao.texto), detalhe: "desconto, cupom, prazo, frete e preço não entram pela base" });
  ch.push({ nome: "tamanho", ok: versao.texto.length >= 10 && versao.texto.length <= 600, detalhe: `${versao.texto.length} caracteres (10–600)` });
  const regra = ATRIBUTO_EXIGE.find(([alvo]) => alvo.test(p.alvo));
  if (regra) ch.push({ nome: "responde à pergunta", ok: regra[1].test(versao.texto), detalhe: regra[2] });
  const prod = (p.alvo.split("—")[1] ?? "").trim();
  const chave = prod.split(/\s+/).filter((w) => w.length > 4 && !/acr[ií]lico|geral|\(|para$/i.test(w)).pop();
  if (chave && !/geral/.test(prod)) ch.push({ nome: "cita o produto", ok: new RegExp(chave.replace(/[^\p{L}\d]/gu, ""), "iu").test(versao.texto), detalhe: chave });
  ch.push({ nome: "não promete o que a loja não confirma", ok: !/\b(garantid[oa] para sempre|inquebr[aá]vel|nunca quebra|100% resistente)\b/i.test(versao.texto), detalhe: "sem promessas absolutas" });
  return { aprovado: ch.every((c) => c.ok), em: now, checagens: ch, observacao: "Teste determinístico (custo zero). A validação com o modelo real (régua 1.2) é obrigatória no momento da publicação." };
}

export type AcaoFila = { acao: "salvar"; texto: string; fonte: string } | { acao: "testar" } | { acao: "autorizar" } | { acao: "rejeitar"; motivo: string } | { acao: "reverter"; versao: number };
/** Transição pura da fila. Lança Error(código) quando a ação não é permitida no estado atual. */
export function aplicarAcaoFila(p: PropostaConhecimento, e: EstadoProposta, a: AcaoFila, por: string, now = Date.now()): EstadoProposta {
  const s: EstadoProposta = { ...e, versoes: [...e.versoes], historico: [...e.historico], publicadoNaBaseOficial: false };
  const log = (acao: string, detalhe?: string) => s.historico.push({ acao, por, em: now, ...(detalhe ? { detalhe } : {}) });
  const atual = () => s.versoes.find((v) => v.v === s.versaoAtual) ?? null;
  switch (a.acao) {
    case "salvar": {
      if (s.status === "rejeitada" || s.status === "autorizada") throw new Error("ESTADO_NAO_PERMITE_EDICAO");
      const texto = String(a.texto ?? "").trim(); const fonte = String(a.fonte ?? "").trim();
      if (texto.length < 10) throw new Error("TEXTO_OBRIGATORIO");
      if (fonte.length < 3) throw new Error("FONTE_OFICIAL_OBRIGATORIA");
      if (PROIBIDO.test(texto)) throw new Error("CONDICAO_COMERCIAL_NAO_PERMITIDA");
      const v = (s.versoes.length ? s.versoes[s.versoes.length - 1].v : 0) + 1;
      s.versoes.push({ v, texto: texto.slice(0, 1500), fonte: fonte.slice(0, 200), por, em: now, origem: "edicao" });
      s.versaoAtual = v; s.status = "rascunho"; s.teste = null; log("salvar", `versão ${v}`); return s;
    }
    case "testar": {
      const v = atual(); if (!v || (s.status !== "rascunho" && s.status !== "testada")) throw new Error("SEM_RASCUNHO_PARA_TESTAR");
      s.teste = testarRascunho(p, v, now); s.status = "testada"; log("testar", s.teste.aprovado ? "aprovado" : "reprovado"); return s;
    }
    case "autorizar": {
      if (s.status !== "testada" || !s.teste?.aprovado) throw new Error("TESTE_APROVADO_OBRIGATORIO");
      s.status = "autorizada"; s.autorizadoPor = por; s.autorizadoEm = now; log("autorizar", `versão ${s.versaoAtual} — publicação futura, fora da base oficial`); return s;
    }
    case "rejeitar": {
      const motivo = String(a.motivo ?? "").trim(); if (motivo.length < 3) throw new Error("MOTIVO_OBRIGATORIO");
      if (s.status === "autorizada") throw new Error("JA_AUTORIZADA");
      s.status = "rejeitada"; s.motivoRejeicao = motivo.slice(0, 300); log("rejeitar", s.motivoRejeicao); return s;
    }
    case "reverter": {
      const alvo = s.versoes.find((v) => v.v === Number(a.versao)); if (!alvo) throw new Error("VERSAO_INEXISTENTE");
      const v = (s.versoes.length ? s.versoes[s.versoes.length - 1].v : 0) + 1;
      s.versoes.push({ ...alvo, v, por, em: now, origem: "reversao" });
      s.versaoAtual = v; s.status = "rascunho"; s.teste = null; s.motivoRejeicao = null; s.autorizadoPor = null; s.autorizadoEm = null;
      log("reverter", `versão ${alvo.v} → nova versão ${v} (precisa testar de novo)`); return s;
    }
    default: throw new Error("ACAO_INVALIDA");
  }
}
