/**
 * web_channel/recuperacao_site.ts — Fase 5 (5.5), 1º degrau do piloto: RETOMADA NO PRÓPRIO SITE.
 *
 * Liga o executor (`recuperacao_executor.ts`) a adaptadores REAIS de Firestore, só para o canal "site":
 *  - ledger de tentativas em `valeria_recuperacao_tentativas` (criação atômica = a mesma chave nunca executa duas vezes);
 *  - jornada montada do que o atendimento já guarda (eventos de carrinho/checkout, recomendações) — nenhum dado novo é coletado;
 *  - estado fresco no momento de agir: pedido existente ou pago (atribuído a esta conversa) bloqueia a retomada;
 *  - o "aviso" é só devolvido ao widget quando o visitante VOLTA (sessão retomada) — nenhum contato externo, nenhum envio.
 * DESLIGADO por padrão: só roda com `erp_vr/valeria_yever_config.recuperacao.siteResume === true` (true literal). Canais
 * externos continuam recusados (ambiente fixo abaixo). Texto fixo: nunca desconto, cupom, prazo, preço nem urgência.
 */
import * as admin from "firebase-admin";
import { createHash } from "crypto";
import type { Jornada } from "./recuperacao_core";
import {
  executarRecuperacao, loadRecuperacaoConfig, type EstadoAtual, type RecuperacaoConfig, type SiteNotifier, type Tentativa, type TentativaStore,
} from "./recuperacao_executor";

export const TENTATIVAS_RECUPERACAO_COL = "valeria_recuperacao_tentativas";
const ATENDIMENTOS = "atendimentos";
const EVENTOS = "valeria_web_events";
const PEDIDOS = "valeria_web_orders";
export const RETENCAO_TENTATIVAS_MS = 180 * 86400_000;

/** Nunca há canal externo nesta etapa: o ambiente é fixo, independente de qualquer configuração. */
const AMBIENTE_SO_SITE = { metaAtiva: false, yeverAtiva: false, yeverRecuperacaoNativa: false, recuperacaoAutorizada: false, incentivoAutorizadoId: null } as const;

const dbx = () => admin.firestore();
export const idDaChave = (chave: string) => createHash("sha256").update(chave).digest("hex").slice(0, 40);

/** Ledger em Firestore. `reservar` usa create() (atômico): quem perde a corrida recebe a tentativa existente. */
export function criarLedgerFirestore(db: () => FirebaseFirestore.Firestore = dbx): TentativaStore {
  const ref = (chave: string) => db().collection(TENTATIVAS_RECUPERACAO_COL).doc(idDaChave(chave));
  return {
    async reservar(t: Tentativa) {
      try {
        await ref(t.chave).create({ ...t, retencaoAte: t.em + RETENCAO_TENTATIVAS_MS });
        return { criada: true as const };
      } catch (e) {
        const msg = String((e as { message?: string }).message ?? e); const code = (e as { code?: unknown }).code;
        if (code === 6 || /already exists|ALREADY_EXISTS/i.test(msg)) {
          const s = await ref(t.chave).get();
          return { criada: false as const, existente: (s.data() as Tentativa) ?? t };
        }
        throw e;
      }
    },
    async concluir(chave, desfecho, motivo) { await ref(chave).set({ desfecho, motivo, concluidoEm: Date.now() }, { merge: true }); },
    async listarPorJornada(jornadaId) {
      const s = await db().collection(TENTATIVAS_RECUPERACAO_COL).where("jornadaId", "==", jornadaId).limit(50).get();
      return s.docs.map((d) => d.data() as Tentativa);
    },
  };
}

/** Marca no atendimento que a retomada foi mostrada/registrada (visível para a equipe no ERP; nenhum envio). */
export function criarNotificadorSite(db: () => FirebaseFirestore.Firestore = dbx): SiteNotifier {
  return {
    async marcarRetomada(j, chave) {
      await db().collection(ATENDIMENTOS).doc(j.atendimentoId).set({ retomadaSite: { chave: idDaChave(chave), em: Date.now() } }, { merge: true });
    },
  };
}

/** Estado fresco: pedido atribuído a esta conversa (qualquer estado) ou pago bloqueiam; nenhum opt-out existe no site (sem contato). */
export async function estadoAtualDaJornada(atendimentoId: string, db: () => FirebaseFirestore.Firestore = dbx): Promise<EstadoAtual> {
  const [pedidos, comprados] = await Promise.all([
    db().collection(PEDIDOS).where("attribution.atendimentoId", "==", atendimentoId).limit(5).get(),
    db().collection(EVENTOS).where("atendimentoId", "==", atendimentoId).where("type", "==", "assisted_order").limit(1).get(),
  ]);
  const pago = !comprados.empty || pedidos.docs.some((d) => d.get("everPaid") === true);
  return { pagamentoConfirmado: pago, pedidoExistente: !pedidos.empty, optOut: false };
}

export interface RetomadaPublica { etapa: "recomendacao" | "carrinho" | "checkout"; itens: string[]; texto: string }

const TEXTOS: Record<RetomadaPublica["etapa"], string> = {
  recomendacao: "Que bom ter você de volta! Separei algumas opções para você — quer continuar de onde paramos?",
  carrinho: "Que bom ter você de volta! Você deixou itens no carrinho. Quer continuar de onde parou?",
  checkout: "Que bom ter você de volta! Você chegou ao final da compra. Se precisar de ajuda para concluir, é só falar comigo.",
};

export interface DepsRetomada { cfg?: RecuperacaoConfig; db?: () => FirebaseFirestore.Firestore; store?: TentativaStore; site?: SiteNotifier }

/**
 * Chamada quando o visitante VOLTA (sessão retomada). Devolve o aviso para o widget ou null. Nunca lança: qualquer falha = sem aviso.
 * Desligado ⇒ null sem ler nada além da configuração.
 */
export async function tentarRetomadaNoSite(atendimentoId: string, now = Date.now(), deps: DepsRetomada = {}): Promise<RetomadaPublica | null> {
  try {
    const cfg = deps.cfg ?? await loadRecuperacaoConfig();
    if (!cfg.siteResume) return null;
    const db = deps.db ?? dbx;
    const atdSnap = await db().collection(ATENDIMENTOS).doc(atendimentoId).get();
    if (!atdSnap.exists) return null;
    const atd = atdSnap.data() as Record<string, unknown>;
    if (cfg.somenteSessoesDeTeste !== false && atd.isTeste !== true) return null; // piloto restrito: só sessão de TESTE verificada (servidor)
    if (atd.modoAtendimento === "humano") return null; // equipe conversando: não interromper com aviso automático
    const rc = (atd.resumoComercial ?? {}) as Record<string, unknown>;
    const eventos = await db().collection(EVENTOS).where("atendimentoId", "==", atendimentoId).limit(100).get();
    const tipos = new Set(eventos.docs.map((d) => String(d.get("type"))));
    const produtos = (Array.isArray(rc.produtosRecomendados) ? rc.produtosRecomendados as Array<{ titulo?: string }> : []).map((p) => String(p.titulo ?? "")).filter(Boolean).slice(0, 3);
    const ultimo = Math.max(Number(atd.ultimaInteracaoEm) || 0, Number(atd.updatedAt) || 0);
    const jornada: Jornada = {
      id: atendimentoId, atendimentoId, marca: "vitre", ultimoEvento: ultimo,
      teveRecomendacao: produtos.length > 0, teveCarrinho: tipos.has("cart_add"), clicouCheckout: tipos.has("checkout_click"), iniciouPagamento: false,
      pagamentoConfirmado: rc.compraConfirmada === true, pedidoExistente: false, contato: null, tentativas: [],
    };
    if (!jornada.teveRecomendacao && !jornada.teveCarrinho && !jornada.clicouCheckout) return null; // nada a retomar: não gasta tentativa
    const r = await executarRecuperacao(jornada, { ...AMBIENTE_SO_SITE }, cfg, {
      store: deps.store ?? criarLedgerFirestore(db), estadoAtual: (id) => estadoAtualDaJornada(id, db), site: deps.site ?? criarNotificadorSite(db),
    }, now);
    if (!r.executou || r.decisao?.acao !== "retomar_no_site") return null;
    const etapa = r.decisao.etapa === "pagamento" ? "checkout" : r.decisao.etapa;
    if (etapa !== "recomendacao" && etapa !== "carrinho" && etapa !== "checkout") return null;
    return { etapa, itens: produtos, texto: TEXTOS[etapa] };
  } catch { return null; }
}
