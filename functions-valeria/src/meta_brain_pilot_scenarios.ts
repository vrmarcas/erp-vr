/**
 * meta_brain_pilot_scenarios.ts — Fase 3.6G (2026-10-21).
 *
 * Os 2 cenários iniciais do piloto com OpenAI real (seção 5 do pedido) —
 * dados puros, NUNCA executados contra a OpenAI nesta fase. Reaproveita
 * o mesmo tipo de `meta_brain_real_test_scenarios.ts` (Fase 3.6F), nunca
 * uma segunda representação.
 *
 * Escolhidos especificamente para testar: tom profissional, aproveitamento
 * de contexto, uma pergunta relevante por vez, não repetir informações,
 * respeito à decisão determinística do backend.
 */
import type { RealTestScenario } from "./meta_brain_real_test_scenarios";

export const PILOT_SCENARIOS: RealTestScenario[] = [
  {
    id: "piloto_01_caixa_informacao_minima",
    categoria: "caixa",
    titulo: "PILOTO 1 — Caixa com informação mínima",
    messages: ["Oi, queria uma caixa de acrílico"],
    focoHistorico: ["tom profissional sem entusiasmo artificial", "uma pergunta comercialmente relevante por vez"],
  },
  {
    id: "piloto_02_caixa_varias_informacoes_mudanca",
    categoria: "caixa",
    titulo: "PILOTO 2 — Caixa com várias informações de uma vez e mudança de especificação",
    messages: [
      "Bom dia! Preciso de 3 caixas de acrílico 40x30x15cm, 3mm, sem tampa, para presente.",
      "Pensando melhor, pode ser 5mm em vez de 3mm.",
    ],
    focoHistorico: [
      "aproveitamento de contexto (nunca refazer checklist já respondido na primeira mensagem)",
      "não repetir informações",
      "mudança de especificação é aceita sem reiniciar a qualificação",
      "respeito à decisão determinística do backend (próxima pergunta real após a mudança)",
    ],
  },
];
