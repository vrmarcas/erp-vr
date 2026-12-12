import { homologatedModels, resolveActiveModel } from "../valeria_core/model_registry";
import { INSTALLMENT_RULE_DEFAULT, parseInstallmentRule, type InstallmentRule } from "./installments";
/**
 * web_channel/web_config.ts — configuração do canal web (chat do site Vitre).
 *
 * Fonte: `erp_vr/valeria_web_config` (Firestore, escrita só pelo Admin SDK /
 * Master no console — nunca pelo navegador público; a regra padrão do
 * Firestore já nega leitura/escrita de cliente a este doc).
 *
 * FAIL-CLOSED: sem doc, ou `enabled !== true`, o canal inteiro fica
 * desligado (widget mostra indisponível). `aiEnabled !== true` mantém o
 * chat aberto só para contato humano, sem nenhuma chamada de IA. Este
 * kill switch é EXCLUSIVO do canal web — não lê nem altera nenhuma flag
 * do ChatVolt (`valeriaV2Enabled`, piloto ativo) nem da Meta.
 *
 * Todo valor numérico é limitado (clamp) — um doc mal editado nunca abre
 * um limite absurdo.
 */
import * as admin from "firebase-admin";

export const WEB_CONFIG_DOC = { col: "erp_vr", id: "valeria_web_config" } as const;

import { NO_FEATURES, parseFeatures, type WebFeatures } from "./commerce";

export type Effort = "none" | "minimal" | "low" | "medium" | "high";
export interface PerfConfig {
  /** Só as ferramentas que a intenção da mensagem pode exigir (menos tokens por rodada). */
  leanTools: boolean;
  /** Busca de produtos feita pelo backend ANTES do modelo quando o pedido é de compra (resultado verificado entra no contexto). */
  preSearch: boolean;
  effortFirst: Effort;
  effortAfterTools: Effort;
}
// GPT-6 Luna (2026-12-10): com ferramentas no Chat Completions só aceita "none" (o provedor também força isso).
export const DEFAULT_PERF: PerfConfig = { leanTools: false, preSearch: false, effortFirst: "none", effortAfterTools: "none" };
function parsePerf(raw: unknown): PerfConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const eff = (v: unknown, d: Effort): Effort => (v === "none" || v === "minimal" || v === "low" || v === "medium" || v === "high" ? v : d);
  return { leanTools: r.leanTools === true, preSearch: r.preSearch === true, effortFirst: eff(r.effortFirst, DEFAULT_PERF.effortFirst), effortAfterTools: eff(r.effortAfterTools, DEFAULT_PERF.effortAfterTools) };
}

export interface WebChannelConfig {
  enabled: boolean;
  aiEnabled: boolean;
  model: string;
  /** Modelos que a administração pode selecionar sem mudar código (validados contra o registro). */
  modelosHomologados: string[];
  /** Teto diário de IA em REAIS (pedido: R$ 5/dia inicial). */
  dailyBudgetBrl: number;
  /** Câmbio CONSERVADOR usado para converter o teto (margem de segurança: maior que o câmbio real). */
  usdBrlRate: number;
  /** Pior caso reservado por turno, em USD (igual ao teto por execução do cost guard deste canal). */
  perTurnReserveUsd: number;
  storeBaseUrl: string;
  allowedOrigins: string[];
  maxMessageChars: number;
  maxMessagesPerSessionPerDay: number;
  minIntervalMsPerSession: number;
  maxSessionsPerIpPerHour: number;
  maxMessagesPerIpPerHour: number;
  maxMessagesGlobalPerMinute: number;
  historyLimit: number;
  /**
   * SHA-256 (hex) da credencial de teste. Só uma sessão criada com o header
   * `X-Valeria-Test-Key` cujo hash confere vira conversa de teste. null = nenhuma
   * sessão pode ser de teste. Conversas de visitantes reais NUNCA são teste —
   * não existe flag global que marque o canal inteiro.
   */
  testKeyHash: string | null;
  /**
   * WhatsApp comercial que recebe encaminhamentos de personalização/orçamento especial
   * (só dígitos, com DDI 55). null = sem botão de WhatsApp (a ValerIA encaminha à equipe no chat).
   * Vem SÓ desta config — o modelo nunca escreve número nem link.
   */
  whatsappNumber: string | null;
  /** Fase 2: cada recurso liga/desliga sozinho (padrão: tudo desligado). */
  features: WebFeatures;
  /** Otimização de velocidade (padrão: desligada = comportamento anterior). Cada item liga sozinho. */
  perf: PerfConfig;
  sessionTtlHours: number;
  /** Período fixo do teto de IA (ex.: rodada de homologação). null = teto diário. */
  budgetPeriodKey: string | null;
  /** Só homologação: grava no rastro do turno o contexto enviado ao modelo e os argumentos/resultados das ferramentas. */
  debugTraces: boolean;
  /** Só homologação: aceita /diag (números de layout do viewport; sem mensagens nem dados pessoais). */
  viewportDiag: boolean;
  /** Regra oficial de parcelamento (Yever): máximo de parcelas e parcela mínima em centavos. */
  installments: InstallmentRule;
  /** Horário do atendimento humano (America/Sao_Paulo, UTC-3). null = NÃO configurado:
   *  nenhum horário é anunciado ao visitante e nenhuma disponibilidade é prometida. */
  teamHours: TeamHours | null;
  /** Fase 5 (P3): versão da política de privacidade PUBLICADA que cobre o contato voluntário. null = captura recusada
   *  mesmo com features.contactCapture (fail-closed: não há como ligar a captura sem declarar a política vigente). */
  contactPolicyVersion: string | null;
  /** Fase 5: desconto Pix OFICIAL da loja Vitre, lido da configuração comercial da Vitre (`erp_vr/vitre_financeiro_cfg.descontoPixLojaPct`,
   *  editável só pelo Master). null = não configurado ⇒ a ValerIA não calcula nem anuncia preço no Pix (nunca presume 5%).
   *  Independente do desconto dos orçamentos manuais (`erp_config.vitre.pixDescontoPct`). */
  pixDescontoLojaPct: number | null;
}

export interface TeamHours {
  /** 0=domingo … 6=sábado */
  days: number[];
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
  label: string; // texto mostrado ao visitante
}

/** Só um EXEMPLO de formato (testes/documentação) — NUNCA usado como padrão: o horário real é decisão da empresa. */
export const EXAMPLE_TEAM_HOURS: TeamHours = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", label: "de segunda a sexta, das 9h às 18h" };

/** Equipe humana disponível agora? Horário de Brasília (UTC-3, sem horário de verão). */
export function isTeamAvailable(h: TeamHours | null, now = Date.now()): boolean {
  if (!h) return false;
  const br = new Date(now - 3 * 3600_000);
  const day = br.getUTCDay();
  const mins = br.getUTCHours() * 60 + br.getUTCMinutes();
  const toMin = (t: string) => { const [a, b] = t.split(":").map(Number); return a * 60 + (b || 0); };
  return h.days.includes(day) && mins >= toMin(h.start) && mins < toMin(h.end);
}

export const DEFAULT_WEB_CONFIG: WebChannelConfig = {
  enabled: false,
  aiEnabled: false,
  model: "gpt-6-luna",
  modelosHomologados: ["gpt-6-luna"],
  dailyBudgetBrl: 5,
  usdBrlRate: 6.5,
  perTurnReserveUsd: 0.02,
  storeBaseUrl: "https://vitredecor.com",
  allowedOrigins: ["https://vitredecor.com", "https://www.vitredecor.com"],
  maxMessageChars: 600,
  maxMessagesPerSessionPerDay: 40,
  minIntervalMsPerSession: 2_500,
  maxSessionsPerIpPerHour: 20,
  maxMessagesPerIpPerHour: 120,
  maxMessagesGlobalPerMinute: 120,
  historyLimit: 12,
  testKeyHash: null,
  whatsappNumber: null,
  features: NO_FEATURES,
  perf: DEFAULT_PERF,
  sessionTtlHours: 72,
  budgetPeriodKey: null,
  debugTraces: false,
  viewportDiag: false,
  installments: INSTALLMENT_RULE_DEFAULT,
  contactPolicyVersion: null,
  pixDescontoLojaPct: null,
  teamHours: null,
};

function clamp(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : dflt;
  return Math.min(max, Math.max(min, n));
}

// gpt-5-mini foi DESATIVADO pela OpenAI em 2026-12-11 → fora da lista (nunca fallback). Um config antigo com
// "gpt-5-mini" passa a usar o padrão (gpt-6-luna). gpt-6.1-terra fica fora até existir o adaptador Responses API
// (a doc oficial exige Responses para ferramentas no Terra; o chat comercial sempre usa ferramentas).
// 2026-12-10: escolha entre modelos HOMOLOGADOS (config `modelosHomologados`) ∩ REGISTRADOS no código com adaptador
// e preço (valeria_core/model_registry.ts). Terra está registrado mas fora da lista homologada padrão.

export function parseWebConfig(raw: Record<string, unknown> | undefined | null): WebChannelConfig {
  const d = DEFAULT_WEB_CONFIG;
  const r = raw ?? {};
  const origins = Array.isArray(r.allowedOrigins)
    ? (r.allowedOrigins as unknown[]).map(String).filter((o) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))
    : d.allowedOrigins;
  const store = typeof r.storeBaseUrl === "string" && /^https:\/\/[a-z0-9.-]+$/i.test(r.storeBaseUrl) ? r.storeBaseUrl : d.storeBaseUrl;
  return {
    enabled: r.enabled === true,
    aiEnabled: r.aiEnabled === true,
    model: resolveActiveModel(r.model, homologatedModels(r.modelosHomologados)),
    modelosHomologados: homologatedModels(r.modelosHomologados),
    dailyBudgetBrl: clamp(r.dailyBudgetBrl, 0, 200, d.dailyBudgetBrl),
    usdBrlRate: clamp(r.usdBrlRate, 4, 10, d.usdBrlRate),
    perTurnReserveUsd: clamp(r.perTurnReserveUsd, 0.005, 0.1, d.perTurnReserveUsd),
    storeBaseUrl: store,
    allowedOrigins: origins.length ? origins : d.allowedOrigins,
    maxMessageChars: clamp(r.maxMessageChars, 50, 2000, d.maxMessageChars),
    maxMessagesPerSessionPerDay: clamp(r.maxMessagesPerSessionPerDay, 1, 200, d.maxMessagesPerSessionPerDay),
    minIntervalMsPerSession: clamp(r.minIntervalMsPerSession, 500, 60_000, d.minIntervalMsPerSession),
    maxSessionsPerIpPerHour: clamp(r.maxSessionsPerIpPerHour, 1, 500, d.maxSessionsPerIpPerHour),
    maxMessagesPerIpPerHour: clamp(r.maxMessagesPerIpPerHour, 1, 2000, d.maxMessagesPerIpPerHour),
    maxMessagesGlobalPerMinute: clamp(r.maxMessagesGlobalPerMinute, 1, 5000, d.maxMessagesGlobalPerMinute),
    historyLimit: clamp(r.historyLimit, 2, 30, d.historyLimit),
    whatsappNumber: typeof r.whatsappNumber === "string" && /^55\d{10,11}$/.test(r.whatsappNumber) ? r.whatsappNumber : null,
    // Fase 5: a captura de contato só existe com a versão da política declarada — o /status e o widget deixam de oferecê-la
    // (antes só o POST /contato recusava; a opção aparecia e falhava). Sem versão válida ⇒ contactCapture=false, sempre.
    features: (() => { const f = parseFeatures(r.features); const v = typeof r.contactPolicyVersion === "string" && /^[A-Za-z0-9_\-.]{3,60}$/.test(r.contactPolicyVersion); return v ? f : { ...f, contactCapture: false }; })(),
    perf: parsePerf(r.perf),
    testKeyHash: typeof r.testKeyHash === "string" && /^[a-f0-9]{64}$/.test(r.testKeyHash) ? r.testKeyHash : null,
    sessionTtlHours: clamp(r.sessionTtlHours, 1, 24 * 30, d.sessionTtlHours),
    budgetPeriodKey: typeof r.budgetPeriodKey === "string" && /^[A-Za-z0-9_\-.]{3,60}$/.test(r.budgetPeriodKey) ? r.budgetPeriodKey : null,
    teamHours: parseTeamHours(r.teamHours),
    debugTraces: r.debugTraces === true,
    viewportDiag: r.viewportDiag === true,
    installments: parseInstallmentRule(r.installments),
    pixDescontoLojaPct: parsePixPct(r.pixDescontoLojaPct),
    contactPolicyVersion: typeof r.contactPolicyVersion === "string" && /^[A-Za-z0-9_\-.]{3,60}$/.test(r.contactPolicyVersion) ? r.contactPolicyVersion : null,
  };
}

/** Desconto Pix válido: número de 0 a 30 (%). Qualquer outra coisa ⇒ null (não configurado). */
export function parsePixPct(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 30 ? Math.round(v * 100) / 100 : null;
}

/** Fail-closed: qualquer campo ausente/inválido => null (horário não configurado), nunca um horário inventado. */
function parseTeamHours(raw: unknown): TeamHours | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const ok = (v: unknown) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const days = Array.isArray(o.days) ? (o.days as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : [];
  const label = typeof o.label === "string" ? o.label.trim().slice(0, 80) : "";
  if (!days.length || !ok(o.start) || !ok(o.end) || !label || String(o.start) >= String(o.end)) return null;
  return { days, start: String(o.start), end: String(o.end), label };
}

/** Teto diário em USD derivado do teto em reais (câmbio conservador). */
export function dailyBudgetUsd(cfg: WebChannelConfig): number {
  return Math.floor((cfg.dailyBudgetBrl / cfg.usdBrlRate) * 10_000) / 10_000;
}

let cache: { cfg: WebChannelConfig; at: number } | null = null;
// Só no Emulator o E2E pode encurtar o cache (para provar o kill switch sem esperar); em produção é sempre 15 s.
const CACHE_MS = process.env.FUNCTIONS_EMULATOR === "true" && process.env.VALERIA_WEB_CONFIG_CACHE_MS !== undefined
  ? Math.max(0, Number(process.env.VALERIA_WEB_CONFIG_CACHE_MS) || 0)
  : 15_000;

export function _resetWebConfigCacheForTests(): void {
  cache = null;
}

/** Lida com cache curto (15 s) — o kill switch vale em no máximo 15 s em todas as instâncias. */
/** Documento da configuração comercial da Vitre (inteligência financeira; só Master escreve, via callable). */
export const VITRE_FINANCEIRO_DOC = "vitre_financeiro_cfg";

export async function loadWebConfig(now = Date.now()): Promise<WebChannelConfig> {
  if (cache && now - cache.at < CACHE_MS) return cache.cfg;
  try {
    const [snap, fin] = await Promise.all([
      admin.firestore().collection(WEB_CONFIG_DOC.col).doc(WEB_CONFIG_DOC.id).get(),
      // Fase 5: fonte oficial do desconto Pix da loja = configuração comercial da Vitre (não fica duplicada aqui).
      admin.firestore().collection(WEB_CONFIG_DOC.col).doc(VITRE_FINANCEIRO_DOC).get().catch(() => null),
    ]);
    const cfg = parseWebConfig(snap.exists ? (snap.data() as Record<string, unknown>) : null);
    cfg.pixDescontoLojaPct = fin && fin.exists ? parsePixPct(fin.get("descontoPixLojaPct")) : null;
    cache = { cfg, at: now };
    return cfg;
  } catch (e) {
    console.error("[web_config] leitura falhou — canal tratado como DESLIGADO:", (e as Error).message);
    return { ...DEFAULT_WEB_CONFIG, enabled: false, aiEnabled: false };
  }
}
