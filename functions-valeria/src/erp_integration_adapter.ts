/**
 * erp_integration_adapter.ts — Etapa 9H (2026-10-27).
 *
 * ADAPTADOR LOCAL MOCKADO para a futura API autenticada do ERP (seção 9
 * do pedido: "Consultar catálogo autorizado / Identificar cliente /
 * Criar cadastro provisório / Criar e atualizar rascunho não revisado /
 * Consultar estado dos rascunhos") — NUNCA uma chamada remota real.
 *
 * ACHADO DA AUDITORIA: o cadastro oficial (`erp_vr/clientes`) e os
 * catálogos ricos (`vitre_produtos` completo, `valeria_vitre.ts`) vivem
 * no(s) projeto(s) Firebase do ERP real, que NUNCA é presumido como o
 * mesmo projeto da Central (`erp-vrmarcas-cia-interna`) — mesmo uma
 * coleção com nome idêntico, noutro projeto, é um dado DIFERENTE. Esta
 * etapa não tem autorização para uma API remota ativa (seção 9: "Não
 * implementar nesta etapa uma API remota ativa de produção") — este
 * módulo implementa a MESMA interface que essa API teria, mas lida
 * inteiramente contra o Firestore local (Emulator) do próprio teste,
 * nunca contra produção.
 *
 * Trocar esta implementação por uma chamada HTTP real (quando
 * autorizado, Fase E do plano) exige só substituir este módulo — nenhum
 * chamador precisa mudar.
 */

export interface ErpClienteLookupResult {
  status: "no_match" | "single_match" | "ambiguous" | "api_unavailable";
  clienteId: string | null;
  candidateClienteIds: string[] | null;
  nome: string | null;
}

export interface ErpIntegrationAdapter {
  /** Equivalente mockado de uma futura "consultar cliente por telefone" autenticada. */
  consultarClientePorTelefone(telefoneE164: string): Promise<ErpClienteLookupResult>;
}

/**
 * Implementação MOCKADA — nunca toca produção. Lê de uma coleção de
 * FIXTURE explicitamente sintética (`valeria_mvp9h_erp_mock_clientes`),
 * nunca `erp_vr/clientes` real (que, de qualquer forma, não existe no
 * projeto da Central). Usada só em testes (Firestore Emulator).
 */
export function buildMockErpIntegrationAdapter(admin: typeof import("firebase-admin")): ErpIntegrationAdapter {
  return {
    async consultarClientePorTelefone(telefoneE164: string): Promise<ErpClienteLookupResult> {
      const snap = await admin
        .firestore()
        .collection("valeria_mvp9h_erp_mock_clientes")
        .where("telefoneE164", "==", telefoneE164)
        .get();
      const ids = snap.docs.map((d) => d.id);
      if (ids.length === 0) return { status: "no_match", clienteId: null, candidateClienteIds: null, nome: null };
      if (ids.length === 1) {
        return { status: "single_match", clienteId: ids[0], candidateClienteIds: null, nome: (snap.docs[0].data().nome as string) ?? null };
      }
      return { status: "ambiguous", clienteId: null, candidateClienteIds: ids, nome: null };
    },
  };
}
