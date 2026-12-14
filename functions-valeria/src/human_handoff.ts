/**
 * human_handoff.ts — ValerIA 2.0, Fase C.1 (endurecimento operacional, 2026-09-19).
 *
 * QUOTE_REVIEW precisa acionar `requiresHuman`/`valeria_handoffs` no
 * atendimento — mecanismo que vive em `functions/src/atendimentos.ts`
 * (`solicitarHumanoCore`), codebase separado de `functions-valeria`.
 * Ao contrário de `vitre_draft_writer.ts` (onde replicar a escrita foi a
 * opção mais segura), aqui a decisão foi a OPOSTA: `solicitarHumanoCore`
 * tem efeitos colaterais que não é seguro adivinhar/reimplementar (ex.:
 * notificações, auditoria, possíveis side-effects futuros) — replicar a
 * escrita arriscaria divergir silenciosamente do comportamento real do
 * handoff humano em produção. Por isso esta é a opção 3 do plano
 * aprovado: chamar o endpoint HTTP JÁ EXISTENTE e JÁ AUTENTICADO
 * `atdSolicitarHumanoValeria` (`functions/src/atendimentos.ts:1317`) —
 * criado especificamente para a ValerIA pedir handoff, já idempotente
 * (`requestId`), já com o mesmo padrão de auth Bearer compartilhado
 * (credencial PRÓPRIA `VALERIA_HANDOFF_SECRET`, Secret Manager, nunca
 * hardcoded). Server-to-server: o LLM não decide nem participa desta
 * chamada — ela acontece dentro da MESMA invocação de
 * valeriaUpdateCatalogQualification.
 *
 * NÃO testável end-to-end nesta sessão (exigiria ambiente real com as 2
 * Functions deployadas) — a lógica de composição (quando chamar, com qual
 * payload) é testada isoladamente; a chamada HTTP em si segue o mesmo
 * contrato já auditado de `atdSolicitarHumanoValeria`, mas precisa de
 * verificação em homologação real (Fase D) antes de qualquer ativação.
 */
const PROJECT_ID = "erp-vrmarcas";
const REGION = "us-central1";
const ENDPOINT_URL = `https://${REGION}-${PROJECT_ID}.cloudfunctions.net/atdSolicitarHumanoValeria`;

/**
 * Credencial do pedido de humano: SOMENTE `VALERIA_HANDOFF_SECRET` (Secret Manager), injetada como variável de ambiente quando a
 * Function a declara em `runWith({ secrets })` — ver `HANDOFF_FUNCTIONS` em __tests__/human_handoff_secret_binding.test.ts.
 * `atdSolicitarHumanoValeria` (functions/) aceita a nova e a legada; ESTE lado nunca mais lê a credencial legada do ChatVolt
 * (`erp_vr/valeria_config`): sem o secret vinculado, falha FECHADO (`SHARED_SECRET_NOT_CONFIGURED`) e não chama a rede.
 * Deploy: este código só pode ir ao ar junto com o vínculo `secrets` das Functions consumidoras.
 */
export const HANDOFF_SECRET_NAME = "VALERIA_HANDOFF_SECRET";

function loadSharedSecret(): string | null {
  return process.env[HANDOFF_SECRET_NAME] || null;
}

export interface RequestQuoteReviewInput {
  conversationId: string;
  organizationId: string;
  motivo: string;
  requestId: string; // determinístico — idempotência do lado de atdSolicitarHumanoValeria
}

export interface RequestQuoteReviewResult {
  ok: boolean;
  jaSolicitado: boolean;
  error?: string;
}

export async function requestQuoteReview(input: RequestQuoteReviewInput): Promise<RequestQuoteReviewResult> {
  const secret = loadSharedSecret();
  if (!secret) {
    console.error("[human_handoff] VALERIA_HANDOFF_SECRET não configurada (Function sem o secret vinculado) — não foi possível solicitar QUOTE_REVIEW.");
    return { ok: false, jaSolicitado: false, error: "SHARED_SECRET_NOT_CONFIGURED" };
  }

  try {
    const res = await fetch(ENDPOINT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({
        conversationId: input.conversationId,
        organizationId: input.organizationId,
        motivo: input.motivo,
        requestId: input.requestId,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; jaSolicitado?: boolean; error?: string };
    return { ok: !!data.ok, jaSolicitado: !!data.jaSolicitado, error: data.error };
  } catch (e) {
    console.error("[human_handoff] falha ao chamar atdSolicitarHumanoValeria:", (e as Error).message);
    return { ok: false, jaSolicitado: false, error: "REQUEST_FAILED" };
  }
}
