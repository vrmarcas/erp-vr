/**
 * web_channel/captura_contato.ts — P3: CAPTURA VOLUNTÁRIA DE CONTATOS (estrutura pronta, DESLIGADA — 2026-12-11).
 *
 * Só liga com `features.contactCapture` E política de privacidade aprovada. Regras:
 *  - nunca exigido para conversar ou comprar; oferecido no máximo UMA vez por conversa, nunca depois de recusa;
 *  - WhatsApp é o canal prioritário; e-mail complementar;
 *  - finalidade declarada ANTES; pedido de atendimento ≠ autorização de campanhas (opt-in separado, padrão false);
 *  - "condição comercial" só se houver uma condição PREVIAMENTE AUTORIZADA na configuração — a ValerIA nunca inventa.
 */
export type OpcaoContato = "selecao_whatsapp" | "retorno_equipe" | "link_continuar_compra" | "condicao_autorizada";
export const OPCOES: Record<OpcaoContato, { rotulo: string; finalidade: string; canal: "whatsapp" | "whatsapp_ou_email" }> = {
  selecao_whatsapp: { rotulo: "Receber esta seleção de produtos pelo WhatsApp", finalidade: "enviar a seleção de produtos desta conversa", canal: "whatsapp" },
  retorno_equipe: { rotulo: "Pedir retorno da equipe", finalidade: "a equipe da Vitre retornar este atendimento", canal: "whatsapp_ou_email" },
  link_continuar_compra: { rotulo: "Receber um link para continuar a compra", finalidade: "enviar o link do carrinho para continuar depois", canal: "whatsapp_ou_email" },
  condicao_autorizada: { rotulo: "Receber a condição especial", finalidade: "enviar a condição comercial autorizada pela Vitre", canal: "whatsapp_ou_email" },
};

export interface EstadoOferta { ofertasFeitas: number; recusou: boolean; contatoJaInformado: boolean }
/** Decide se a ValerIA PODE oferecer (nunca obriga). */
export function podeOferecer(e: EstadoOferta, recursoLigado: boolean): { ok: boolean; motivo?: string } {
  if (!recursoLigado) return { ok: false, motivo: "RECURSO_DESLIGADO" };
  if (e.contatoJaInformado) return { ok: false, motivo: "JA_INFORMADO" };
  if (e.recusou) return { ok: false, motivo: "RECUSADO" };
  if (e.ofertasFeitas >= 1) return { ok: false, motivo: "JA_OFERECIDO" };
  return { ok: true };
}
/** Opções disponíveis: "condição" só com condição autorizada vigente (id + texto oficial + validade). */
export function opcoesDisponiveis(condicao: null | { id: string; textoOficial: string; validaAte: number }, now = Date.now()): OpcaoContato[] {
  const base: OpcaoContato[] = ["selecao_whatsapp", "retorno_equipe", "link_continuar_compra"];
  return condicao && condicao.id && condicao.textoOficial && condicao.validaAte > now ? [...base, "condicao_autorizada"] : base;
}

export function normalizarWhatsapp(raw: string): string | null {
  const d = String(raw || "").replace(/\D/g, "").replace(/^0+/, "");
  const n = d.startsWith("55") ? d : `55${d}`;
  return /^55[1-9]{2}9\d{8}$/.test(n) ? n : null; // celular BR (DDD + 9 dígitos)
}
export function validarEmail(raw: string): string | null {
  const e = String(raw || "").trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) ? e : null;
}

export interface PedidoContato { opcao: OpcaoContato; whatsapp?: string; email?: string; aceitaCampanhas?: boolean; condicaoId?: string }
export interface RegistroContato {
  opcao: OpcaoContato; finalidade: string; whatsapp: string | null; email: string | null;
  consentimentoAtendimento: { finalidade: string; em: number; versaoPolitica: string };
  consentimentoCampanhas: { aceito: boolean; em: number | null; versaoPolitica: string | null };
  condicaoId: string | null; origem: "valeria_site";
}
/** Valida o pedido do visitante e monta o registro (sem gravar). Erros: código em Error.message. */
export function montarRegistroContato(p: PedidoContato, versaoPolitica: string, condicoesValidas: string[], now = Date.now()): RegistroContato {
  const o = OPCOES[p.opcao]; if (!o) throw new Error("OPCAO_INVALIDA");
  const whatsapp = p.whatsapp ? normalizarWhatsapp(p.whatsapp) : null; const email = p.email ? validarEmail(p.email) : null;
  if (p.whatsapp && !whatsapp) throw new Error("WHATSAPP_INVALIDO");
  if (p.email && !email) throw new Error("EMAIL_INVALIDO");
  if (o.canal === "whatsapp" && !whatsapp) throw new Error("WHATSAPP_OBRIGATORIO_PARA_ESTA_OPCAO");
  if (!whatsapp && !email) throw new Error("CONTATO_OBRIGATORIO_PARA_ESTA_OPCAO");
  if (p.opcao === "condicao_autorizada" && !(p.condicaoId && condicoesValidas.includes(p.condicaoId))) throw new Error("CONDICAO_NAO_AUTORIZADA");
  return {
    opcao: p.opcao, finalidade: o.finalidade, whatsapp, email,
    consentimentoAtendimento: { finalidade: o.finalidade, em: now, versaoPolitica },
    consentimentoCampanhas: p.aceitaCampanhas === true ? { aceito: true, em: now, versaoPolitica } : { aceito: false, em: null, versaoPolitica: null },
    condicaoId: p.opcao === "condicao_autorizada" ? p.condicaoId! : null, origem: "valeria_site",
  };
}
/** Integração com o CRM existente: payload de lead (o chamador grava na estrutura atual do CRM; nada novo é criado). */
export function leadCrmDoContato(r: RegistroContato, atendimentoId: string, marca: "vitre" | "vr_marcas" = "vitre") {
  return {
    origem: "ValerIA — site", marca, atendimentoId, canalPreferido: r.whatsapp ? "whatsapp" : "email",
    whatsapp: r.whatsapp, email: r.email, interesse: r.finalidade, etapa: r.opcao === "retorno_equipe" ? "aguardando_retorno" : "contato_voluntario",
    podeReceberCampanhas: r.consentimentoCampanhas.aceito, // separado do pedido de atendimento
  };
}
