/**
 * client_identification_mvp.ts — Etapa 9H (2026-10-27).
 *
 * Identificação de cliente pelo telefone do WhatsApp, unificada num
 * único contrato — reutiliza `telefone.ts::chaveCanonicaBR` (já
 * comprovadamente mais robusto que o `normTel()` do go-live, auditoria
 * anterior), nunca reimplementa normalização.
 *
 * ACHADO DA AUDITORIA + decisão desta etapa (seção 5 do pedido): o
 * cadastro oficial (`erp_vr/clientes`) é um ARRAY ÚNICO num documento,
 * hoje mutável sem transação pela maior parte do código legado, e vive
 * (quando existe de verdade) em outro projeto Firebase — a Central NUNCA
 * pode escrever nele diretamente. Por isso, a estratégia adotada é
 * EXATAMENTE a alternativa mais segura que o pedido antecipa: um
 * REGISTRO PROVISÓRIO separado (`valeria_pre_cadastros_provisorios`),
 * nunca uma mutação direta do array oficial. O vínculo ao cadastro
 * oficial (quando existir) é posterior e sempre revisado por humano.
 *
 * Concorrência: o id do documento provisório é DETERMINÍSTICO (derivado
 * da chave canônica do telefone) e toda leitura+escrita roda numa única
 * transação Firestore — duas conversas concorrentes do MESMO número
 * sempre convergem para o MESMO registro provisório, nunca criam dois.
 */
import * as admin from "firebase-admin";
import { chaveCanonicaBR, paraE164BR, somenteDigitos } from "./telefone";
import type { ErpIntegrationAdapter } from "./erp_integration_adapter";

const PROVISORIOS_COL = "valeria_pre_cadastros_provisorios";

export interface ClienteProvisorio {
  id: string;
  telefoneE164: string;
  chaveCanonica: string;
  nome: string | null;
  /** Nunca preenchido pela Valéria — só por ação humana/sincronização futura. */
  vinculadoClienteIdOficial: string | null;
  createdAt: number;
  updatedAt: number;
  /** Conversas que já usaram este registro — append-only, nunca sobrescrito. */
  conversationIds: string[];
}

export type IdentificacaoClienteResultado =
  | { status: "cliente_oficial_unico"; clienteId: string; nome: string | null; telefoneE164: string }
  | { status: "cliente_oficial_ambiguo"; candidateClienteIds: string[]; telefoneE164: string }
  | { status: "cliente_provisorio"; clienteProvisorioId: string; telefoneE164: string; novoRegistro: boolean }
  | { status: "telefone_invalido" };

/**
 * Normaliza o telefone de origem (metadados confiáveis do canal — nunca
 * um texto extraído de dentro da mensagem) para a forma canônica E.164
 * usada em todo o ERP — ponto ÚNICO de normalização para esta integração.
 */
export function normalizarTelefoneOrigemConfiavel(telefoneBruto: string): { e164: string | null; chave: string | null } {
  return { e164: paraE164BR(telefoneBruto), chave: chaveCanonicaBR(telefoneBruto) };
}

/**
 * Ponto único de identificação. Primeiro consulta o adaptador do ERP
 * (mockado nesta etapa — ver erp_integration_adapter.ts); só cria/reusa
 * um registro PROVISÓRIO quando o ERP não resolve (no_match ou
 * indisponível) — nunca sobrescreve um cadastro oficial já encontrado.
 */
export async function identificarOuPrepararCliente(
  telefoneBruto: string,
  conversationId: string,
  erpAdapter: ErpIntegrationAdapter
): Promise<IdentificacaoClienteResultado> {
  const { e164, chave } = normalizarTelefoneOrigemConfiavel(telefoneBruto);
  if (!e164 || !chave) return { status: "telefone_invalido" };

  const erpResult = await erpAdapter.consultarClientePorTelefone(e164);
  if (erpResult.status === "single_match" && erpResult.clienteId) {
    return { status: "cliente_oficial_unico", clienteId: erpResult.clienteId, nome: erpResult.nome, telefoneE164: e164 };
  }
  if (erpResult.status === "ambiguous" && erpResult.candidateClienteIds) {
    // Nunca escolhe "o primeiro" — sinalizado para revisão humana (mesmo princípio de findClientMatchesByPhone).
    return { status: "cliente_oficial_ambiguo", candidateClienteIds: erpResult.candidateClienteIds, telefoneE164: e164 };
  }

  // no_match ou api_unavailable — prossegue com registro provisório, transacional e idempotente por chave.
  const db = admin.firestore();
  const docId = `prov_${chave}`;
  const ref = db.collection(PROVISORIOS_COL).doc(docId);
  const novoRegistro = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    if (!snap.exists) {
      const registro: ClienteProvisorio = {
        id: docId,
        telefoneE164: e164,
        chaveCanonica: chave,
        nome: null,
        vinculadoClienteIdOficial: null,
        createdAt: now,
        updatedAt: now,
        conversationIds: [conversationId],
      };
      tx.set(ref, registro);
      return true;
    }
    const atual = snap.data() as ClienteProvisorio;
    if (!atual.conversationIds.includes(conversationId)) {
      tx.set(ref, { ...atual, conversationIds: [...atual.conversationIds, conversationId], updatedAt: now });
    }
    return false;
  });

  return { status: "cliente_provisorio", clienteProvisorioId: docId, telefoneE164: e164, novoRegistro };
}

/**
 * Atualiza SÓ campos ainda vazios do registro provisório (ex.: nome
 * informado espontaneamente) — nunca sobrescreve um valor já
 * preenchido, mesma disciplina de `atdVincularCliente` (go-live,
 * "nunca sobrescreve tel já preenchido"). Transacional.
 */
export async function completarClienteProvisorio(clienteProvisorioId: string, patch: { nome?: string }): Promise<void> {
  const db = admin.firestore();
  const ref = db.collection(PROVISORIOS_COL).doc(clienteProvisorioId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const atual = snap.data() as ClienteProvisorio;
    const next: Partial<ClienteProvisorio> = { updatedAt: Date.now() };
    if (patch.nome && !atual.nome) next.nome = patch.nome;
    tx.set(ref, { ...atual, ...next });
  });
}

/** Só para asserções/limpeza em testes — nunca usado em caminho de produção. */
export function somenteDigitosExport(tel: string): string {
  return somenteDigitos(tel);
}
