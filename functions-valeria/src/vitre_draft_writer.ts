/**
 * vitre_draft_writer.ts — ValerIA 2.0, Fase C.1 (endurecimento operacional, 2026-09-19).
 *
 * Elimina a cadeia "LLM chama valeria_update_catalog_qualification → LLM
 * decide chamar criar_rascunho_vitre depois" (seção 2 do plano aprovado).
 * `functions-valeria` e `functions/src` são codebases de deploy separados
 * (auditoria de arquitetura) — não existe módulo compartilhável para
 * importar `valeriaVitreCriarRascunho` diretamente. Das 4 opções ordenadas
 * pelo plano (reusar módulo / persistir direto na estrutura canônica com a
 * mesma validação / chamar endpoint interno / cadeia LLM), esta é a opção
 * 2: escreve direto em `vitre_orcamentos` com O MESMO shape e a MESMA
 * disciplina de `functions/src/valeria_vitre.ts:245-300`
 * (`valeriaVitreCriarRascunho`) — nunca aceita preço externo, sempre
 * `precoSnapshot` vindo do documento Vitre real lido agora. Mesma
 * disciplina de mirror já usada 4x neste codebase (detectores +
 * vitre_eligibility.ts).
 *
 * Por que NÃO a opção 3 (chamar o endpoint HTTP `criar_rascunho_vitre`
 * cross-codebase): dentro de uma ÚNICA chamada síncrona que o Chatvolt
 * está esperando, isso dobraria a superfície de falha (2 handshakes de
 * auth com segredos diferentes, 2 sistemas de idempotência a reconciliar,
 * 1 hop de rede extra) sem necessidade — a escrita de `vitre_orcamentos`
 * é simples/estável o bastante para replicar com segurança. (Já para o
 * handoff humano — ver human_handoff.ts — a decisão foi a oposta, porque
 * `solicitarHumanoCore` tem efeitos colaterais que não é seguro adivinhar.)
 *
 * IDEMPOTÊNCIA: doc ID DETERMINÍSTICO (`valeria2_catalog_{conversationId}`)
 * — uma única conversa nunca produz 2 rascunhos de catálogo desta Tool,
 * mesmo sob retry/webhook duplicado, sem precisar de uma collection de
 * idempotency-keys separada. `Firestore .create()` falha (ALREADY_EXISTS)
 * se o doc já existir — tratado como "já processado", nunca sobrescreve.
 */
import * as admin from "firebase-admin";

const COL_ORC = "vitre_orcamentos";

export interface VitreDraftProductInput {
  id: string; // ID real do doc vitre_produtos
  sku: string;
  nome: string;
  precoVenda: number;
}

export interface CreateVitreDraftInput {
  conversationId: string;
  organizationId: string;
  clienteNome: string;
  produto: VitreDraftProductInput;
  quantity: number;
  /**
   * Fase E.2.42 — texto de personalização cosmética (ex.: "Personalização
   * (ValerIA): Aplicar logo do cliente"), já formatado por
   * formatPersonalizationForObservacoes (catalog_draft.ts). Reaproveita o
   * MESMO campo `observacoes` que o wizard manual Vitre já lê/grava
   * (functions/src/vitre.ts:595,624; index.html:vitreOrcObservacoes) — nunca
   * um campo novo, nunca afeta preço/SKU. Omitido do payload quando
   * ausente/vazio (nunca sobrescreve uma observação manual com string vazia).
   */
  observacoes?: string;
}

export interface CreateVitreDraftResult {
  id: string;
  jaProcessado: boolean;
  total: number;
}

export type VitreDraftRejectionReason = "PRODUCT_NOT_FOUND" | "PRODUCT_INACTIVE" | "PRICE_MISMATCH" | "CLIENT_NAME_MISSING";

export class VitreDraftRejectedError extends Error {
  constructor(public readonly reason: VitreDraftRejectionReason, message: string) {
    super(message);
    this.name = "VitreDraftRejectedError";
  }
}

export function draftDocId(conversationId: string): string {
  return `valeria2_catalog_${conversationId}`;
}

/**
 * Fase E.1.2 (2026-09-20) — mesma disciplina já usada em
 * action_executor.ts para orçamentos V1: isTest NUNCA é inferido de
 * nome/padrão de texto, nunca vem do LLM — só da flag explícita
 * `atendimentos/{conversationId}.isTeste`. Leitura best-effort (uma
 * conversa sem atendimento correspondente nunca trava a criação do
 * rascunho, só assume isTest=false).
 */
export async function deriveIsTest(conversationId: string): Promise<boolean> {
  try {
    const snap = await admin.firestore().collection("atendimentos").doc(conversationId).get();
    return snap.exists && snap.data()?.isTeste === true;
  } catch (e) {
    console.error("[vitre_draft_writer] falha ao derivar isTest do atendimento:", (e as Error).message);
    return false;
  }
}

/**
 * PARIDADE DE CONTRATO (Fase D, seção 0, 2026-09-19) — todo campo aqui tem
 * um par direto no doc que `valeriaVitreCriarRascunho`
 * (`functions/src/valeria_vitre.ts:277-289`) grava, MESMO conjunto de
 * chaves. Testado por comparação estática contra o texto-fonte real desse
 * arquivo em `__tests__/vitre_draft_writer_parity.test.ts` — se o writer
 * oficial ganhar/renomear um campo lá, o teste quebra aqui, nunca diverge
 * em silêncio. Diferenças DELIBERADAS (documentadas, não drift):
 *   - `origem: "valeria_v2"` (oficial usa "valeria") — rastreabilidade
 *     explícita de qual pipeline criou o rascunho; nenhum consumidor hoje
 *     filtra por origem==="valeria" na collection vitre_orcamentos (só em
 *     erp_vr.orcamentos, domínio diferente — auditado em index.html:36004).
 *   - `requestId`/`id` usam o MESMO valor determinístico (doc id), em vez
 *     de um requestId externo — decisão de idempotência (ver cabeçalho).
 *   - `adicionais` sempre `[]` — V2 ainda não coleta personalização
 *     PRECIFICADA nesta fase (Fase D trata só o catálogo-base). Fase E.2.42
 *     fecha só a parte de ANOTAÇÃO (nunca preço) — ver `observacoes` abaixo.
 *   - `isTest` (Fase E.1.2, 2026-09-20) — campo NOVO que o writer oficial
 *     não tem; derivado de atendimentos/{id}.isTeste (mesma disciplina de
 *     action_executor.ts), nunca inferido/vindo do LLM. Achado real da
 *     bateria HTTP E.1: o rascunho V2 não carregava marca de teste alguma
 *     — corrigido aqui, não no writer oficial (fora de escopo desta Tool).
 *   - `observacoes` (Fase E.2.42, 2026-09-22) — campo OPCIONAL, omitido do
 *     payload quando ausente. `valeriaVitreCriarRascunho` (writer oficial,
 *     valeria_vitre.ts) não tem esse campo; o wizard MANUAL Vitre
 *     (functions/src/vitre.ts:595,624) tem. Reaproveita o mesmo nome/campo
 *     — carrega o texto de personalização cosmética (logo/nome/gravação)
 *     que product_resolution.ts (regra 4b) decidiu preservar o SKU, para o
 *     humano ver na revisão (vitreOrcAbrirRascunho já lê `observacoes` de
 *     volta, zero mudança de UI). Nunca escreve preço/adicional.
 *   - `revisaoPendente: true` (Fase 3.6O, 2026-10-22) — MESMA política
 *     de revisão aplicada ao fluxo PERSONALIZADO — VR MARCAS
 *     (action_executor.ts). `status:"rascunho"` já impede qualquer
 *     comunicação ao cliente por construção — este campo é a MESMA
 *     sinalização explícita, nunca uma proteção nova/diferente, só
 *     consistente entre os dois fluxos pro humano nunca precisar saber
 *     qual campo olhar dependendo da origem do pré-orçamento.
 */
export function buildVitreDraftPayload(input: CreateVitreDraftInput, isTest: boolean = false) {
  const docId = draftDocId(input.conversationId);
  const total = +(input.produto.precoVenda * input.quantity).toFixed(2);
  return {
    id: docId,
    requestId: docId,
    tipo: "catalogo_vitre",
    marca: "vitre",
    status: "rascunho",
    revisaoPendente: true,
    isTest,
    clienteNome: input.clienteNome,
    itens: [
      {
        sku: input.produto.sku,
        nomeSnapshot: input.produto.nome,
        precoSnapshot: input.produto.precoVenda,
        qtd: input.quantity,
        adicionais: [] as Array<{ nome: string; preco: number }>,
      },
    ],
    descontoPct: 0,
    valorDesconto: 0,
    frete: 0,
    subtotal: total,
    total,
    prazoValidadeDias: 7,
    validoAte: Date.now() + 7 * 86400000,
    origem: "valeria_v2",
    conversationId: input.conversationId,
    organizationId: input.organizationId,
    criadoEm: Date.now(),
    ...(input.observacoes ? { observacoes: input.observacoes } : {}),
  };
}

/**
 * FASE 3.6N — achado real (auditoria da fronteira de confiança Vitre):
 * este writer, por construção, nunca lia `vitre_produtos` por conta
 * própria — confiava inteiramente em `input.produto` já vir correto do
 * chamador (hoje sempre `commercial_quote_orchestrator.ts`, que relê e
 * revalida ao vivo ANTES de chamar este writer). Essa garantia sempre
 * viveu fora deste arquivo; um chamador futuro que reusasse um
 * `input.draft` antigo sem reler o produto poderia gravar um preço
 * desatualizado sem este writer nunca notar.
 *
 * Esta função fecha essa lacuna sem criar um pacote compartilhado (fora
 * de escopo desta fase, ver auditoria 3.6M) e sem chamar o endpoint de
 * produção (`vitreCriarOrcamento`, rejeitado por desenho — ver cabeçalho
 * do arquivo): releitura própria, direta, do MESMO documento
 * `vitre_produtos/{id}` que o chamador já leu — defesa em profundidade,
 * nunca confia ciegamente no preço que o chamador passou. Rejeita
 * (nunca grava) se o produto não existir, não estiver `status:"ativo"`,
 * ou se `precoVenda` não bater exatamente com o valor lido agora —
 * nunca aceita um preço fornecido externamente (LLM ou qualquer
 * chamador) sem essa confirmação.
 */
async function revalidarProdutoAoVivo(produto: VitreDraftProductInput): Promise<void> {
  const snap = await admin.firestore().collection("vitre_produtos").doc(produto.id).get();
  if (!snap.exists) {
    throw new VitreDraftRejectedError("PRODUCT_NOT_FOUND", `vitre_produtos/${produto.id} não existe mais — rascunho rejeitado.`);
  }
  const atual = snap.data() as { status?: string; precoVenda?: number } | undefined;
  if (atual?.status !== "ativo") {
    throw new VitreDraftRejectedError("PRODUCT_INACTIVE", `vitre_produtos/${produto.id} não está ativo (status="${atual?.status}") — rascunho rejeitado.`);
  }
  if (typeof atual.precoVenda !== "number" || atual.precoVenda !== produto.precoVenda) {
    throw new VitreDraftRejectedError(
      "PRICE_MISMATCH",
      `preço informado (${produto.precoVenda}) não bate com vitre_produtos/${produto.id}.precoVenda (${atual.precoVenda}) lido agora — rascunho rejeitado, nunca grava preço desatualizado.`
    );
  }
}

/**
 * Cria (ou reconhece já criado) o rascunho Vitre para esta conversa —
 * status SEMPRE "rascunho" (nunca "enviado"), nunca comunicado ao cliente
 * por esta função. Idempotente por conversationId.
 */
export async function createVitreDraftIfNotExists(input: CreateVitreDraftInput): Promise<CreateVitreDraftResult> {
  // FASE 3.6O — defesa em profundidade adicional: `resolveClienteNome`
  // (catalog_tools_helpers.ts, único chamador real hoje) nunca devolve
  // string vazia (fallback "Cliente WhatsApp") — mas este writer nunca
  // deveria confiar nisso silenciosamente; um chamador futuro que
  // passasse `clienteNome` vazio é rejeitado aqui, nunca grava um
  // rascunho sem identificação alguma do cliente.
  if (!input.clienteNome || !input.clienteNome.trim()) {
    throw new VitreDraftRejectedError("CLIENT_NAME_MISSING", "clienteNome vazio — rascunho rejeitado, nunca grava sem identificação do cliente.");
  }
  await revalidarProdutoAoVivo(input.produto);

  const db = admin.firestore();
  const docId = draftDocId(input.conversationId);
  const docRef = db.collection(COL_ORC).doc(docId);
  const isTest = await deriveIsTest(input.conversationId);
  const payload = buildVitreDraftPayload(input, isTest);

  try {
    await docRef.create(payload);
    return { id: docId, jaProcessado: false, total: payload.total };
  } catch (e) {
    const code = (e as { code?: number | string }).code;
    // gRPC ALREADY_EXISTS = 6 (admin SDK) — único caso esperado de conflito.
    if (code === 6 || code === "already-exists") {
      const existing = await docRef.get();
      const existingTotal = (existing.data()?.total as number) ?? payload.total;
      return { id: docId, jaProcessado: true, total: existingTotal };
    }
    throw e;
  }
}
