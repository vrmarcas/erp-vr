/**
 * index.ts — Entry point das Cloud Functions
 * Exporta todas as functions para o Firebase deploy
 */

import * as admin from "firebase-admin";

// Inicializar Admin SDK (executado uma única vez por instância cold-start)
if (!admin.apps.length) {
  admin.initializeApp();
}

// ── Meta Ads ──────────────────────────────────────────────────────────────────
export { getMetaAuthUrl, handleMetaCallback } from "./metaAds";

// ── Google Ads ────────────────────────────────────────────────────────────────
export { getGoogleAuthUrl, handleGoogleCallback } from "./googleAds";

// ── Sync automático + Manual ──────────────────────────────────────────────────
export { syncMarketingMetricsData, forceMarketingSync } from "./syncMetrics";

// ── Backup automático diário (Rodada curta pós-9, Objetivo 2) ─────────────────
export { erpBackupDiario } from "./backup";

// ── Admin User Management (FASE 5) ───────────────────────────────────────────
export {
  adminCreateUser,
  adminUpdateUserRole,
  adminToggleStatus,
  adminResendInvite,
  adminRevokeSessions,
  adminListUsers,
  adminDeleteUser,
} from "./adminUsers";

// ── Compras (documento-por-registro, transições críticas mediadas) ───────────
export {
  comprasCriarSolicitacao,
  comprasAprovar,
  comprasRegistrarRecebimento,
  comprasAdicionarDocumento,
  comprasRegistrarPagamento,
  comprasCancelar,
} from "./compras";

// ── Produção (fronteira server-side de autorização de estoque) ──────────────
export { producaoIniciarOuEditar } from "./producao";

// ── fin_cr (HARDENING DE CONFIDENCIALIDADE FINANCEIRA, 2026-08-26) — as 5
//    ações de Comercial que exigiam ler+regravar Contas a Receber inteiro,
//    mais a única leitura legítima (histórico por orçamento), migraram
//    para cá; Comercial perdeu leitura/escrita direta de erp_vr/fin_cr
//    (ver firestore.rules) ───────────────────────────────────────────────
export {
  finCrConfirmarPagamento,
  finCrVincularOS,
  finCrReceberSaldo,
  finCrRegistrarRecebimento,
  finCrAutoAprovarOrcamento,
  finCrCancelarAutoAprovacao,
  finCrHistoricoRecebimento,
} from "./finCr";

// ── Estoque (fronteira server-side para o restante da superfície de
//    escrita de stock/retalhos/erp_stock_log — auditoria Fase F, FASE 2-8) ──
export {
  estoqueRegistrarEntrada,
  estoqueRegistrarSaidaManual,
  estoqueConsumoAutoOrcamento,
  estoqueCriarOuEditarItem,
  estoqueExcluirItem,
  estoqueRestaurarItem,
  estoqueExcluirItemDefinitivo,
  estoqueLimparHistorico,
  estoqueCriarRetalho,
  estoqueEditarRetalho,
  estoqueConsumirRetalho,
  estoqueExcluirRetalho,
} from "./estoque";

// ── Catálogo Vitre + Orçamento de Catálogo (Fase G, 2026-08-06) ─────────────
export {
  vitreImportarProdutos,
  vitreCriarOuEditarProduto,
  vitreAtivarDesativarProduto,
  vitreDuplicarProduto,
  // Rodada de estabilização (2026-08-23), Bloco F — renomear SKU
  // preservando histórico (tombstone), nunca migração destrutiva de ID.
  vitreRenomearSku,
  vitreCriarOrcamento,
  vitreAtualizarOrcamento,
  vitreConverterOrcamentoParaOS,
  vitreIniciarNovaVersao,
  vitreRegistrarAprovacaoCliente,
  vitreConfirmarVenda,
  vitreClassificarItensPedidoUnificado,
} from "./vitre";

// ── Envio real de orçamento Vitre pelo WhatsApp, direto do ERP (Fase E.2.43, 2026-09-22) ──
export { sendVitreQuoteToConversation } from "./vitre_quote_send";

// ── Envio do orçamento comercial oficial do ERP pelo Atendimentos (Fase E.2.48B, 2026-09-23) ──
// ── Upload manual de arquivo no composer de Atendimentos (Fase E.2.48C, 2026-09-23) ──
export { atdEnviarOrcamentoOficial, atdObterUrlAnexo, atdEnviarAnexoManual } from "./atd_orcamento_send";

// ── Valéria (Chatvolt chatbot) ────────────────────────────────────────────────
// Fase 0/1 Valéria×ChatVolt (2026-08-09): das 10 Functions v1 deste módulo,
// 8 foram SUPERSEDIDAS em produção pelas versões v2 do codebase "valeria"
// (functions-valeria/, nodejs22 — auth Secret Manager timing-safe, allowlist
// fail-closed, idempotência, rate limit). Exportá-las aqui de novo faria um
// `firebase deploy` do codebase default COLIDIR com as funções do outro
// codebase. Ficam só as 2 que o default ainda possui de fato em produção
// (nodejs20). Não reintroduzir as demais — evoluções vão em
// functions-valeria/.
export {
  valeriaGetCliente,
  valeriaConsultarOS,
} from "./valeria";

// ── Valéria × Catálogo Vitre (Fase G, Parte C, 2026-08-06; conectadas ao
//    agente Valéria como HTTP Tools em 2026-08-21/22, sprint Atendimentos).
//    Auth via erp_vr/valeria_config.secret (Firestore) — checkAuth() em
//    valeria.ts. Redeployadas em 2026-08-22 sem binding de Secret Manager
//    (uma revisão órfã anterior estava presa em VALERIA_BEARER_SECRET@2,
//    quebrada quando esse secret foi rotacionado por incidente de
//    exposição — ver commit da rotação). ──────
export {
  valeriaVitreBuscarCatalogo,
  valeriaVitreConsultarProduto,
  valeriaVitreSimularOrcamento,
  valeriaVitreCriarRascunho,
  valeriaVitreEncaminharVR,
  // RODADA 9, FECHAMENTO (2026-08-23) — achado real: já registradas como
  // Tools no agente e documentadas no prompt ativo (V0.3), mas as Cloud
  // Functions nunca existiam (404 em produção). Implementadas agora.
  valeriaVitreAtualizarRascunho,
  valeriaVitreConsultarRascunho,
} from "./valeria_vitre";

// ── Admin ops (Rodada 3.1, 2026-08-08) — caminho administrativo temporário
//    e auditável para aplicar o seed de contas bancárias e o histórico
//    2018-2026 em produção sem GOOGLE_APPLICATION_CREDENTIALS local. Ver
//    admin_ops.ts para o racional completo. Remover após o uso desta rodada. ──
export { adminOneTimeOps } from "./admin_ops";

// ── Atendimentos (sprint 2026-08-21) — Inbox ERP × Valéria/Chatvolt.
//    ChatVolt é só um provider substituível (ai_provider.ts/chatvolt_provider.ts);
//    dados canônicos ficam em atendimentos/{id} + atendimentos/{id}/mensagens.
export {
  atdCriarConversaTeste,
  atdSimularMensagemCliente,
  atdRetentarMensagem,
  atdEnviarMensagemHumano,
  orcConfirmarPagamentoValeria,
  atdAssumirAtendimento,
  atdDevolverParaValeria,
  atdResolverAtendimento,
  atdLimparConversaTeste,
  // RODADA 9, Fechamento (2026-08-23) — Bloqueador 2: liga atendimento →
  // cliente/oportunidade/orçamento persistindo os IDs de volta (writes
  // diretos do client já são bloqueados pela Rule de atendimentos, de
  // propósito) + fecha o handoff (status='aguardando_humano').
  atdVincularCliente,
  atdVincularOportunidade,
  atdVincularOrcamento,
  atdSolicitarHumano,
  // Rodada curta pós-9 (fechamento do handoff automático) — Tool HTTP que a
  // própria ValerIA chama (Bearer auth), reaproveitando o mesmo núcleo de
  // atdSolicitarHumano acima.
  atdSolicitarHumanoValeria,
} from "./atendimentos";

// ── Pré-orçamentos Valéria — revisão humana obrigatória (Etapas 9I-9N,
//    2026-10-27/28) — fila do vendedor em index.html (nav
//    'preorcamentos-valeria'/aba "Orçamentos Enviados"). Registradas
//    AGORA pela primeira vez (preparação de lançamento, ainda sem
//    deploy autorizado) — até aqui existiam só como módulos isolados,
//    testados via functions_local_test_9l/ (nunca parte do deploy real).
//
//    Deliberadamente NÃO registradas junto (mesmo padrão de cautela já
//    usado acima para valeria.ts/valeria_vitre.ts — evitar superfície
//    redundante):
//      - valeriaConsultarEstadoRevisao (valeria_pre_orcamento_estado.ts)
//        — onRequest pensado para a Central consultar estado
//        remotamente; a fila do vendedor hoje lê o lock
//        (valeria_pre_orcamentos_revisao) direto via Firestore client
//        SDK, nunca por este endpoint — sem consumidor real ainda.
export {
  vendedorAssumirRevisaoPreOrcamento,
  vendedorConcluirRevisaoPreOrcamento,
} from "./valeria_pre_orcamento_revisao";
export { vendedorDecidirPreOrcamentoValeria } from "./valeria_pre_orcamento_aprovacao";
export { vendedorExcluirOrcamento } from "./erp_orcamento_exclusao_segura";

// ── Ponte Central (Meta Cloud API)↔ERP (2026-10-28) — registradas agora
//    porque passam a ter um consumidor real (a Central, worktree
//    meta-cloud-api-fase2, via erp_bridge_client.ts). Identificação de
//    cliente: NUNCA toca erp_vr/clientes diretamente — só lê (chave
//    canônica, mais robusta que o normTel de valeriaGetCliente) e, se
//    não encontrar, cria um registro PROVISÓRIO isolado — decisão
//    deliberada de não reusar valeriaUpsertCliente (existe no código mas
//    nunca foi registrada aqui — ver nota acima — e cria/atualiza o
//    cadastro oficial sem tratar ambiguidade), evitando duplicar o
//    cadastro oficial sem revisão humana.
export {
  valeriaConsultarClientePorTelefone,
  valeriaPrepararCadastroProvisorio,
} from "./valeria_pre_orcamento_identidade";
export { valeriaCriarRascunhoPersonalizado } from "./valeria_pre_orcamento_personalizado";

// ── P0 2026-12-08 — sincronização de clientes Shopify server-side (token Admin no Secret Manager, nunca no navegador).
export { shopifySincronizarClientes } from "./shopify_admin_sync";

// IA do CRM Base no servidor (2026-12-10): chave só no Secret Manager, nunca no navegador.
export { crmGerarMensagemIA } from "./crm_ia";
