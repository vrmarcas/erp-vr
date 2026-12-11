/**
 * web_channel/contato_crm.ts — Fase 5 (P3): contato VOLUNTÁRIO do site → CRM existente (`erp_vr/crm_leads`, o mesmo
 * dicionário que o Kanban do ERP lê). DESLIGADO em produção: só roda com `features.contactCapture` (nunca presente na
 * configuração de produção até a aprovação da política, passo 5.4).
 *
 * Regras:
 *  - deduplicação: mesmo atendimento → mesmo lead; senão telefone canônico (com/sem +55/9º dígito) ou e-mail exato;
 *  - lead existente: NUNCA muda etapa, temperatura, marca nem campos do ERP; só completa telefone/e-mail vazios e
 *    acrescenta o histórico do site;
 *  - autorização de campanhas: só liga com escolha explícita; desmarcar a caixa num novo pedido NÃO revoga (revogação
 *    é um pedido próprio); cada escolha fica registrada com data e versão da política;
 *  - gravação do dicionário em TRANSAÇÃO (evita perder leads gravados ao mesmo tempo pelo ERP).
 */
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import type { CrmLead, CrmLeadDict } from "../types";
import { encontrarPorTelefone } from "../telefone";
import type { RegistroContato } from "./captura_contato";
import { OPCOES } from "./captura_contato";

export const CONTATOS_COL = "valeria_contatos_voluntarios";
const KV = "erp_vr";
const LEADS_DOC = "crm_leads";

export interface ContatoSiteEntrada { atendimentoId: string; registro: RegistroContato; nome: string | null; isTest: boolean; nowIso: string }

function novoId(nowIso: string): string {
  return `lead_site_${Date.parse(nowIso).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Pura: aplica o contato ao dicionário (sem I/O). Devolve o dicionário alterado, a ação e o id do lead. */
export function aplicarContatoNoDict(dict: CrmLeadDict, e: ContatoSiteEntrada): { dict: CrmLeadDict; acao: "criado" | "atualizado"; leadId: string } {
  const r = e.registro;
  const leads = Object.entries(dict).map(([id, l]) => ({ id, l }));
  const porAtd = leads.find((x) => (x.l.valeriaSite as { atendimentoIds?: string[] } | undefined)?.atendimentoIds?.includes(e.atendimentoId));
  const porTel = r.whatsapp ? encontrarPorTelefone(r.whatsapp, leads, (x) => x.l.tel) : null;
  const porEmail = r.email ? leads.find((x) => typeof x.l.email === "string" && x.l.email.trim().toLowerCase() === r.email) ?? null : null;
  const achado = porAtd ?? porTel ?? porEmail;
  const hist = { ts: e.nowIso, acao: achado ? "contato_site_atualizado" : "contato_site_criado", opcao: r.opcao, finalidade: r.finalidade, atendimentoId: e.atendimentoId };
  const campanhaEscolha = { ts: e.nowIso, aceito: r.consentimentoCampanhas.aceito, versaoPolitica: r.consentimentoAtendimento.versaoPolitica };

  if (achado) {
    const l = { ...achado.l } as CrmLead;
    if (!l.tel && r.whatsapp) l.tel = `+${r.whatsapp}`;
    if (!l.email && r.email) l.email = r.email;
    const vs = (l.valeriaSite ?? {}) as { atendimentoIds?: string[]; historico?: unknown[]; podeReceberCampanhas?: boolean; escolhasCampanha?: unknown[]; opcaoMaisRecente?: string };
    l.valeriaSite = {
      ...vs,
      atendimentoIds: Array.from(new Set([...(vs.atendimentoIds ?? []), e.atendimentoId])),
      historico: [...(vs.historico ?? []), hist].slice(-50),
      podeReceberCampanhas: vs.podeReceberCampanhas === true || r.consentimentoCampanhas.aceito,
      escolhasCampanha: [...(vs.escolhasCampanha ?? []), campanhaEscolha].slice(-20),
      opcaoMaisRecente: r.opcao,
    };
    if (e.isTest) l.isTest = true;
    return { dict: { ...dict, [achado.id]: l }, acao: "atualizado", leadId: achado.id };
  }
  const id = novoId(e.nowIso);
  const nome = (e.nome ?? "").trim() || "Visitante do site";
  const lead: CrmLead = {
    id, nome, tel: r.whatsapp ? `+${r.whatsapp}` : "", email: r.email ?? "",
    etapa: "ia_novo", marca: "vitre", sub: r.whatsapp ? `+${r.whatsapp}` : (r.email ?? ""), temp: "frio",
    origem: "ValerIA — site", contato: nome, resumo_ia: `Contato voluntário pelo chat do site: ${OPCOES[r.opcao].finalidade}.`,
    valor: "A definir", isTest: e.isTest,
    valeriaSite: {
      criadoPorAtendimentoId: e.atendimentoId, atendimentoIds: [e.atendimentoId], historico: [hist],
      podeReceberCampanhas: r.consentimentoCampanhas.aceito, escolhasCampanha: [campanhaEscolha], opcaoMaisRecente: r.opcao,
      canalPreferido: r.whatsapp ? "whatsapp" : "email",
    },
  };
  return { dict: { ...dict, [id]: lead }, acao: "criado", leadId: id };
}

/**
 * Pura: o visitante apagou a conversa. Lead criado SÓ por ela e ainda intocado pelo ERP (etapa "ia_novo", sem outro
 * atendimento) é removido; nos demais, só sai o vínculo com a conversa apagada (o lead é do ERP).
 */
export function esquecerContatoNoDict(dict: CrmLeadDict, atendimentoId: string): { dict: CrmLeadDict; removidos: number; desvinculados: number } {
  const out: CrmLeadDict = { ...dict }; let removidos = 0; let desvinculados = 0;
  for (const [id, l] of Object.entries(dict)) {
    const vs = l.valeriaSite as { criadoPorAtendimentoId?: string; atendimentoIds?: string[]; historico?: Array<{ atendimentoId?: string }> } | undefined;
    if (!vs?.atendimentoIds?.includes(atendimentoId)) continue;
    const outros = vs.atendimentoIds.filter((a) => a !== atendimentoId);
    if (vs.criadoPorAtendimentoId === atendimentoId && !outros.length && l.etapa === "ia_novo" && !l.valeria) { delete out[id]; removidos++; continue; }
    out[id] = { ...l, valeriaSite: { ...vs, atendimentoIds: outros, historico: (vs.historico ?? []).filter((h) => h.atendimentoId !== atendimentoId) } };
    desvinculados++;
  }
  return { dict: out, removidos, desvinculados };
}

function lerDict(snap: FirebaseFirestore.DocumentSnapshot): CrmLeadDict {
  const raw = snap.exists ? snap.get("data") : null;
  if (!raw) return {};
  try { return JSON.parse(raw) as CrmLeadDict; } catch { throw new Error("CRM_LEADS_ILEGIVEL"); } // nunca sobrescreve um dicionário que não conseguiu ler
}

/** Grava o contato: registro do site + lead no CRM (transação) + vínculo no atendimento. */
export async function registrarContatoVoluntario(e: ContatoSiteEntrada): Promise<{ acao: "criado" | "atualizado"; leadId: string }> {
  const db = admin.firestore();
  const leadsRef = db.collection(KV).doc(LEADS_DOC);
  const res = await db.runTransaction(async (tx) => {
    const dict = lerDict(await tx.get(leadsRef));
    const r = aplicarContatoNoDict(dict, e);
    tx.set(leadsRef, { data: JSON.stringify(r.dict), ts: Date.now() });
    return r;
  });
  const now = Date.parse(e.nowIso);
  await db.collection(CONTATOS_COL).doc(e.atendimentoId).set({
    atendimentoId: e.atendimentoId, leadId: res.leadId, ultimoAtendimentoEm: now, isTeste: e.isTest,
    registros: FieldValue.arrayUnion({ ...e.registro, em: now }),
  }, { merge: true });
  return { acao: res.acao, leadId: res.leadId };
}

/** Exclusão pelo titular: apaga o registro do site e aplica esquecerContatoNoDict no CRM. */
export async function esquecerContatoVoluntario(atendimentoId: string): Promise<{ removidos: number; desvinculados: number }> {
  const db = admin.firestore();
  const ref = db.collection(CONTATOS_COL).doc(atendimentoId);
  const existe = (await ref.get()).exists;
  if (!existe) return { removidos: 0, desvinculados: 0 };
  const leadsRef = db.collection(KV).doc(LEADS_DOC);
  const r = await db.runTransaction(async (tx) => {
    const x = esquecerContatoNoDict(lerDict(await tx.get(leadsRef)), atendimentoId);
    if (x.removidos || x.desvinculados) tx.set(leadsRef, { data: JSON.stringify(x.dict), ts: Date.now() });
    return x;
  });
  await ref.delete();
  return { removidos: r.removidos, desvinculados: r.desvinculados };
}
