/**
 * inteligencia/retencao_protecao.ts — Fase 5B (5.11): derivação de PROTEÇÕES a partir de sinais que EXISTEM no modelo de dados
 * (PURO, determinístico, sem I/O; nada é lido nem escrito aqui — quem chama entrega os documentos já lidos, sintéticos).
 *
 * Três resultados por registro:
 *  - `protecoes`: proteção COMPROVADA por campo existente no modelo (cada uma com o id da regra P*);
 *  - `pendencias`: o sistema NÃO consegue verificar (consulta não feita, campo ausente/valor desconhecido, estado de pedido
 *    não confirmado). Registro com pendência e vencido vira `inconclusivo`: nem apagado nem liberado, tratado como protegido;
 *  - nada: nenhuma proteção conhecida e nada pendente.
 *
 * Convenção dos vínculos (`VinculosRegistro`): `undefined` = consulta NÃO realizada (pendência); `null`/`[]` = consultado e
 * não existe nada vinculado.
 *
 * Fontes SEM campo no modelo (guarda legal/ordem judicial, opt-out de campanhas, política para pedidos após o prazo fiscal)
 * NÃO são inventadas aqui: ver FASE5B_RETENCAO_FONTES_DE_PROTECAO_2026-12-14.md.
 */
export type MotivoProtecaoDerivada =
  | "guarda_legal" | "pedido_em_andamento" | "disputa_aberta" | "optin_ativo" | "retencao_fiscal"
  | "orcamento_vinculado" | "pedido_confirmado" | "vinculo_crm" | "lead_em_atendimento_comercial" | "transferencia_ativa"
  | "retencao_explicita_vigente" | "atendimento_aberto" | "registro_de_exclusao";

export interface ProtecaoDerivada { regra: string; motivo: MotivoProtecaoDerivada; detalhe: string }
export interface PendenciaVerificacao { regra: string; detalhe: string }

export type Doc = Record<string, unknown>;
export interface VinculosRegistro {
  /** valeria_web_orders com attribution.atendimentoId == id do atendimento. */
  pedidos?: Doc[] | null;
  /** Lead do CRM (erp_vr/crm_leads) ligado ao contato voluntário. */
  lead?: Doc | null;
}

export const STATUS_ATENDIMENTO_CONHECIDOS = ["aberto", "aguardando_humano", "resolvido"] as const;
const STATUS_TRANSFERENCIA = ["emitido", "clicado", "recebido", "expirado"] as const;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const preenchido = (v: unknown) => v !== undefined && v !== null && v !== "" && v !== false;

export interface ResultadoProtecao { protecoes: ProtecaoDerivada[]; pendencias: PendenciaVerificacao[] }

/** Pedidos vinculados a um atendimento (valeria_web_orders). */
function avaliarPedidos(pedidos: Doc[] | null | undefined, now: number, out: ResultadoProtecao): void {
  if (pedidos === undefined) { out.pendencias.push({ regra: "I1_PEDIDOS_NAO_CONSULTADOS", detalhe: "vínculo com pedidos (valeria_web_orders) não foi consultado" }); return; }
  for (const p of pedidos ?? []) {
    const ref = String(p.reference ?? "?");
    const status = String(p.status ?? "");
    const verif = String((p.verification as Doc | undefined)?.state ?? "");
    const ate = num(p.retencaoAte);
    if (!["pending_payment", "paid", "refunded", "charged_back", "canceled"].includes(status)) {
      out.pendencias.push({ regra: "I2_PEDIDO_STATUS_DESCONHECIDO", detalhe: `pedido ${ref} com status desconhecido` }); continue;
    }
    if (status === "pending_payment") { out.protecoes.push({ regra: "P2_PEDIDO_EM_ABERTO", motivo: "pedido_em_andamento", detalhe: `pedido ${ref} aguardando pagamento` }); continue; }
    if (status === "charged_back" || num(p.chargebackCents)) { out.protecoes.push({ regra: "P3_PEDIDO_CHARGEBACK", motivo: "disputa_aberta", detalhe: `pedido ${ref} com chargeback (sem campo de encerramento da disputa no modelo)` }); }
    else if (status === "refunded" || num(p.refundedCents)) { out.protecoes.push({ regra: "P3_PEDIDO_REEMBOLSO", motivo: "disputa_aberta", detalhe: `pedido ${ref} com reembolso (integral/parcial); sem campo de encerramento` }); }
    const pagoVerificado = p.everPaid === true;
    if (status === "paid" && !pagoVerificado) {
      out.pendencias.push({ regra: "I3_PEDIDO_PAGO_NAO_VERIFICADO", detalhe: `pedido ${ref} informado como pago pelo webhook, sem confirmação pela API (verification=${verif || "?"})` });
    }
    if (pagoVerificado || status === "canceled" || status === "refunded" || status === "charged_back") {
      if (ate === null) out.pendencias.push({ regra: "I4_PEDIDO_SEM_RETENCAO_ATE", detalhe: `pedido ${ref} sem retencaoAte para o prazo fiscal` });
      else if (ate > now) {
        if (pagoVerificado) out.protecoes.push({ regra: "P4_PEDIDO_PAGO", motivo: "pedido_confirmado", detalhe: `pedido ${ref} com pagamento confirmado pela API` });
        out.protecoes.push({ regra: "P5_PEDIDO_PRAZO_FISCAL", motivo: "retencao_fiscal", detalhe: `pedido ${ref} dentro do prazo de guarda (retencaoAte futuro)` });
      } else out.pendencias.push({ regra: "I5_PEDIDO_APOS_PRAZO", detalhe: `pedido ${ref} passou do retencaoAte; política para pedidos após o prazo ainda não definida pelo dono` });
    }
  }
}

/** atendimentos/{id}: protege o que está em curso ou vinculado a orçamento/oportunidade/cliente/pedido; marca como pendência o que não dá para verificar. */
export function avaliarAtendimento(d: Doc | undefined, v: VinculosRegistro | undefined, now: number): ResultadoProtecao {
  const out: ResultadoProtecao = { protecoes: [], pendencias: [] };
  if (!d) { out.pendencias.push({ regra: "I0_SEM_DADOS", detalhe: "documento do atendimento não fornecido" }); return out; }
  const status = typeof d.status === "string" ? d.status : "";
  if (!(STATUS_ATENDIMENTO_CONHECIDOS as readonly string[]).includes(status)) {
    out.pendencias.push({ regra: "I6_STATUS_DESCONHECIDO", detalhe: `status do atendimento ausente/desconhecido (${status || "vazio"})` });
  } else if (status !== "resolvido") {
    out.protecoes.push({ regra: "P1_ATENDIMENTO_ABERTO", motivo: "atendimento_aberto", detalhe: `atendimento em curso (status ${status})` });
  } else if (d.requiresHuman === true) {
    out.pendencias.push({ regra: "I7_RESOLVIDO_COM_PEDIDO_HUMANO", detalhe: "status resolvido mas requiresHuman=true (estado inconsistente)" });
  }
  if (preenchido(d.orcamentoId)) out.protecoes.push({ regra: "P6_ORCAMENTO_VINCULADO", motivo: "orcamento_vinculado", detalhe: "atendimento vinculado a orçamento (orcamentoId)" });
  if (preenchido(d.oportunidadeId) || preenchido(d.clienteId) || preenchido(d.leadId)) out.protecoes.push({ regra: "P7_VINCULO_CRM", motivo: "vinculo_crm", detalhe: "vinculado a oportunidade/cliente/lead do ERP" });
  if (num(d.exclusaoSolicitadaEm)) out.protecoes.push({ regra: "P8_REGISTRO_DE_EXCLUSAO", motivo: "registro_de_exclusao", detalhe: "registro mínimo que comprova a exclusão pedida pelo titular; conteúdo já removido" });
  const ate = num(d.retencaoAte);
  if (ate !== null && ate > now) out.protecoes.push({ regra: "P9_RETENCAO_ATE_VIGENTE", motivo: "retencao_explicita_vigente", detalhe: "campo retencaoAte ainda no futuro" });
  avaliarPedidos(v?.pedidos, now, out);
  return out;
}

/** valeria_contatos_voluntarios/{atendimentoId}. */
export function avaliarContatoVoluntario(d: Doc | undefined, v: VinculosRegistro | undefined): ResultadoProtecao {
  const out: ResultadoProtecao = { protecoes: [], pendencias: [] };
  if (!d) { out.pendencias.push({ regra: "I0_SEM_DADOS", detalhe: "documento do contato não fornecido" }); return out; }
  const regs = Array.isArray(d.registros) ? (d.registros as Doc[]) : null;
  if (regs === null) out.pendencias.push({ regra: "I8_CONTATO_SEM_REGISTROS", detalhe: "contato sem lista de registros de consentimento" });
  else if (regs.some((r) => ((r.consentimentoCampanhas as Doc | undefined)?.aceito) === true)) {
    // Não há campo de revogação/opt-out no modelo: opt-in aceito é tratado como vigente.
    out.protecoes.push({ regra: "P10_OPTIN_CAMPANHAS", motivo: "optin_ativo", detalhe: "consentimentoCampanhas.aceito=true (não existe campo de revogação no modelo)" });
  }
  if (v?.lead === undefined) out.pendencias.push({ regra: "I9_LEAD_NAO_CONSULTADO", detalhe: "lead do CRM (erp_vr/crm_leads) não foi consultado" });
  else if (v.lead !== null) {
    const etapa = String(v.lead.etapa ?? "");
    if (!etapa) out.pendencias.push({ regra: "I10_LEAD_SEM_ETAPA", detalhe: "lead sem etapa; não dá para saber se o ERP já trabalhou nele" });
    else if (etapa !== "ia_novo" || preenchido(v.lead.valeria)) out.protecoes.push({ regra: "P11_LEAD_TRABALHADO", motivo: "lead_em_atendimento_comercial", detalhe: `lead já trabalhado pelo ERP (etapa ${etapa})` });
  }
  return out;
}

/** valeria_transferencias/{codigo}. */
export function avaliarTransferencia(d: Doc | undefined, now: number): ResultadoProtecao {
  const out: ResultadoProtecao = { protecoes: [], pendencias: [] };
  if (!d) { out.pendencias.push({ regra: "I0_SEM_DADOS", detalhe: "documento da transferência não fornecido" }); return out; }
  const status = String(d.status ?? ""); const exp = num(d.expiraEm);
  if (!(STATUS_TRANSFERENCIA as readonly string[]).includes(status) || exp === null) { out.pendencias.push({ regra: "I11_TRANSFERENCIA_INCOMPLETA", detalhe: "status/expiraEm ausente ou desconhecido" }); return out; }
  if ((status === "emitido" || status === "clicado") && exp > now) out.protecoes.push({ regra: "P12_TRANSFERENCIA_ATIVA", motivo: "transferencia_ativa", detalhe: `código ${status} ainda válido` });
  return out;
}

/** Itens com `retencaoAte` gravado pelo próprio sistema (ex.: tentativas de recuperação, 180 dias). */
export function avaliarRetencaoAte(d: Doc | undefined, now: number): ResultadoProtecao & { vencida: boolean } {
  const out: ResultadoProtecao & { vencida: boolean } = { protecoes: [], pendencias: [], vencida: false };
  const ate = d ? num(d.retencaoAte) : null;
  if (ate === null) { out.pendencias.push({ regra: "I12_SEM_RETENCAO_ATE", detalhe: "registro sem retencaoAte" }); return out; }
  if (ate > now) out.protecoes.push({ regra: "P9_RETENCAO_ATE_VIGENTE", motivo: "retencao_explicita_vigente", detalhe: "retencaoAte ainda no futuro" });
  else out.vencida = true;
  return out;
}

/** Pedidos (valeria_web_orders) nunca entram no corte automático: dentro do prazo fiscal = protegido; depois = inconclusivo. */
export function avaliarPedidoDireto(d: Doc | undefined, now: number): ResultadoProtecao {
  const out: ResultadoProtecao = { protecoes: [], pendencias: [] };
  if (!d) { out.pendencias.push({ regra: "I0_SEM_DADOS", detalhe: "documento do pedido não fornecido" }); return out; }
  avaliarPedidos([d], now, out);
  if (!out.protecoes.length && !out.pendencias.length) out.pendencias.push({ regra: "I13_PEDIDO_SEM_POLITICA", detalhe: "pedido sem política de descarte definida pelo dono" });
  return out;
}
