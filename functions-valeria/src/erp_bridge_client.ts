/**
 * erp_bridge_client.ts — Ponte Central↔ERP (2026-10-28).
 *
 * Cliente HTTP fino para os endpoints Bearer do ERP real (go-live,
 * `functions/src/valeria_vitre.ts` + `valeria_pre_orcamento_*.ts`,
 * mesmo padrão `checkAuth`/`erp_vr/valeria_config.secret` já usado em
 * produção por esse pacote). NUNCA calcula preço, elegibilidade ou
 * qualquer regra comercial — só transporta o que o chamador (Central)
 * já validou com seus próprios motores reais (quote_core.ts/pricing.ts,
 * reaproveitados sem alteração).
 *
 * Config lida de `erp_bridge_config/default` (Firestore do PRÓPRIO
 * projeto da Central — nunca lê nada do projeto do ERP diretamente,
 * nunca presume que são o mesmo projeto). Em produção real, `secret`
 * viria de Secret Manager (ex.: `ERP_BRIDGE_SECRET`) — aqui, testado só
 * via Firestore Emulator com um valor sintético, documentado como
 * limitação explícita no relatório desta etapa (nunca usado como
 * decisão silenciosa — ver nota final deste arquivo).
 */
import * as admin from "firebase-admin";

const CONFIG_COL = "erp_bridge_config";
const CONFIG_DOC = "default";

/**
 * Nome do secret no Secret Manager — MESMO nome usado pelo lado ERP
 * (go-live/functions/src/erp_bridge_auth.ts::ERP_BRIDGE_SECRET_NAME),
 * o mesmo valor em ambos os projetos. Vinculado via
 * `functions.runWith({secrets:[ERP_BRIDGE_SECRET_NAME]})` em
 * `meta_webhook.ts` (rodada "ajustes finais", 2026-10-28) — CORRIGIDO
 * nesta rodada: antes, o secret vinha de `erp_bridge_config/default.secret`
 * no Firestore da própria Central, inconsistente com o pedido de usar
 * Secret Manager. `baseUrl` (nunca sensível) continua no Firestore.
 */
export const ERP_BRIDGE_SECRET_NAME = "ERP_BRIDGE_SECRET";

export interface ErpBridgeConfig {
  baseUrl: string; // ex.: "https://us-central1-erp-vrmarcas.cloudfunctions.net" em produção real; local-test aponta para o Functions Emulator do ERP.
  secret: string;  // lido de process.env[ERP_BRIDGE_SECRET_NAME] (Secret Manager) — NUNCA do Firestore, NUNCA logado, NUNCA exposto em erro.
}

let cachedBaseUrl: string | null = null;

export async function loadErpBridgeConfig(): Promise<ErpBridgeConfig> {
  const secret = process.env[ERP_BRIDGE_SECRET_NAME] || "";
  if (!secret) throw new Error(`ERP_BRIDGE_SECRET_AUSENTE: ${ERP_BRIDGE_SECRET_NAME} não vinculado a esta Function (Secret Manager) — a ponte Central→ERP não está configurada neste ambiente.`);
  if (!cachedBaseUrl) {
    const snap = await admin.firestore().collection(CONFIG_COL).doc(CONFIG_DOC).get();
    const data = snap.exists ? (snap.data() as Partial<ErpBridgeConfig>) : null;
    if (!data?.baseUrl) throw new Error("ERP_BRIDGE_CONFIG_INCOMPLETA: baseUrl é obrigatório em erp_bridge_config/default (Firestore da Central — nunca sensível, só a URL do ERP).");
    cachedBaseUrl = data.baseUrl;
  }
  return { baseUrl: cachedBaseUrl, secret };
}

/** Só para testes — nunca chamado em código de produção real. */
export function _resetErpBridgeConfigCacheParaTeste(): void {
  cachedBaseUrl = null;
}

async function chamarErp(path: string, opts: { method: "GET" | "POST"; query?: Record<string, string>; body?: unknown }): Promise<any> {
  const cfg = await loadErpBridgeConfig();
  // Achado real (2026-10-28): `new URL(path, base)` com `path` começando
  // em "/" trata o path como ABSOLUTO relativo à ORIGEM de `base` — some
  // com qualquer prefixo de path que `baseUrl` já tivesse (ex.:
  // ".../us-central1" do Functions Emulator). Concatenação direta, nunca
  // a resolução de URL relativa, para preservar o baseUrl inteiro.
  const url = new URL(cfg.baseUrl.replace(/\/+$/, "") + "/" + path.replace(/^\/+/, ""));
  if (opts.query) for (const [k, v] of Object.entries(opts.query)) url.searchParams.set(k, v);
  const resp = await fetch(url.toString(), {
    method: opts.method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.secret}`,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await resp.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = { ok: false, error: text }; }
  if (!resp.ok) {
    const err = new Error(`ERP_BRIDGE_HTTP_${resp.status}: ${json?.error || json?.motivo || text}`);
    (err as any).status = resp.status;
    (err as any).body = json;
    throw err;
  }
  return json;
}

// ── Identidade do cliente (valeria_pre_orcamento_identidade.ts no ERP) ──

export interface ConsultarClienteResultado {
  status: "no_match" | "single_match" | "ambiguous";
  clienteId?: string;
  nome?: string | null;
  candidateClienteIds?: string[];
}
export async function consultarClientePorTelefoneNoErp(telefoneE164: string): Promise<ConsultarClienteResultado> {
  return chamarErp("/valeriaConsultarClientePorTelefone", { method: "GET", query: { telefone: telefoneE164 } });
}

export interface PrepararCadastroProvisorioResultado {
  status: "cliente_oficial_unico" | "cliente_oficial_ambiguo" | "cliente_provisorio" | "telefone_invalido";
  clienteId?: string;
  clienteProvisorioId?: string;
  candidateClienteIds?: string[];
  telefoneE164?: string;
  novoRegistro?: boolean;
}
export async function prepararCadastroProvisorioNoErp(telefoneBruto: string, atendimentoId: string): Promise<PrepararCadastroProvisorioResultado> {
  return chamarErp("/valeriaPrepararCadastroProvisorio", { method: "POST", body: { telefone: telefoneBruto, atendimentoId } });
}

// ── Catálogo + rascunho Vitre pronto (valeria_vitre.ts no ERP) ──────────

export interface VitreBuscarCatalogoItem {
  sku: string; nome: string; categoria: string | null; precoVenda: number | null;
  prazoDias: number | null; disponibilidade: string | null; descricaoCurta: string | null;
}
export async function buscarCatalogoVitreNoErp(params: { q?: string; categoria?: string }): Promise<{ ok: boolean; produtos: VitreBuscarCatalogoItem[] }> {
  return chamarErp("/valeriaVitreBuscarCatalogo", { method: "GET", query: params as Record<string, string> });
}

export interface VitreCriarRascunhoInput {
  conversationId: string; organizationId: string; clienteNome: string; requestId: string;
  itens: Array<{ sku: string; qtd: number }>;
  clienteTel?: string; clienteEmail?: string; clienteCidade?: string;
}
export async function criarRascunhoVitreNoErp(input: VitreCriarRascunhoInput): Promise<{ ok: boolean; jaProcessado: boolean; id?: string; total?: number; error?: string }> {
  return chamarErp("/valeriaVitreCriarRascunho", { method: "POST", body: input });
}

// ── Rascunho personalizado (valeria_pre_orcamento_personalizado.ts no ERP) ──

export interface CriarRascunhoPersonalizadoInput {
  conversationId: string; organizationId: string; clienteNome: string; clienteTel: string;
  clienteEmail?: string | null; clienteProvisorioId?: string | null; clienteOficialId?: string | null;
  itens: Array<{
    categoriaComercial: "caixa" | "placa" | "trofeu"; descricaoProduto?: string;
    materialValidado?: string | null; espessuraMm?: number | null; larguraMm?: number | null;
    alturaMm?: number | null; profundidadeMm?: number | null; quantidade: number;
    precoUnitario: number; totalItem: number; solicitacoesEspeciais?: string[];
  }>;
  total: number; pendencias?: string[]; naoValidados?: string[]; requestId: string;
}
export async function criarRascunhoPersonalizadoNoErp(input: CriarRascunhoPersonalizadoInput): Promise<{ ok: boolean; jaProcessado: boolean; id: string }> {
  return chamarErp("/valeriaCriarRascunhoPersonalizado", { method: "POST", body: input });
}

/**
 * LIMITAÇÃO HONESTA (seção "comunicação autenticada", pedido desta etapa):
 * o segredo compartilhado (`erp_vr/valeria_config.secret`) é o MESMO
 * padrão já usado por todo `valeria_vitre.ts` em produção — não é uma
 * credencial de "escopo mínimo" por operação (um único Bearer abre todos
 * os endpoints Valéria do ERP, não um subconjunto). É o padrão real já
 * existente, não uma regressão desta ponte — mas não satisfaz
 * integralmente "credenciais de serviço de escopo mínimo" no sentido
 * estrito. Documentado aqui e no relatório final; corrigir isso de
 * verdade exigiria Secret Manager com múltiplos secrets por operação —
 * fora do escopo local desta etapa.
 */
