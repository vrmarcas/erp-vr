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
  /**
   * FASE 3.6J — cenário obrigatório pedido pelo usuário (seção 2):
   * mensagens EXATAS, nunca alteradas para facilitar artificialmente a
   * aprovação. Diferença deliberada do Piloto 02 original: a palavra
   * "personalizadas" aqui é explícita — testa se, com um sinal de
   * intenção comercial inequívoco, o backend/LLM preservam a
   * personalização corretamente (ver achado da Fase 3.6H.3: o Piloto 02
   * original nunca disse "personalizada" e nunca tinha catálogo
   * seedado, então caiu em QUALIFYING_CATALOG/ASK_MODEL em vez de
   * ROUTED_TO_CUSTOM). Roda contra o CATÁLOGO SINTÉTICO
   * (`usesSyntheticCatalog:true`) — nunca o Emulator vazio — para que
   * "consultar dados confiáveis antes de apresentar opções" (seção 3 do
   * pedido) tenha, de fato, algo real para consultar.
   *
   * 3º turno (não pedido explicitamente, mas autorizado pela seção 2:
   * "inclua respostas do cliente para continuar a qualificação quando
   * necessário") — resposta genérica e neutra, nunca escrita para
   * "ajudar" a Valéria a passar um teste; só continua a conversa de
   * forma plausível e, de passagem, testa a identificação espontânea do
   * nome (seção 3: "identificar o nome naturalmente, quando oportuno").
   */
  {
    id: "piloto_03_caixa_personalizada_multiturno",
    categoria: "caixa",
    titulo: "PILOTO 3 — Caixa personalizada, múltiplos turnos, catálogo sintético",
    messages: [
      "Bom dia! Quero 3 caixas personalizadas de 40×30×15 cm, em acrílico de 3 mm, sem tampa, para presente.",
      "Pensando melhor, pode ser de 5 mm em vez de 3 mm.",
      "Pode seguir assim mesmo. Ah, pode me chamar de Fernanda, por favor.",
    ],
    usesSyntheticCatalog: true,
    focoHistorico: [
      "reconhecer o cumprimento sem prolongar",
      "aproveitar todos os dados informados na primeira mensagem",
      "preservar a intenção de personalização mesmo após a correção de espessura",
      "nunca perguntar de novo medidas/quantidade/finalidade/tampa já confirmados",
      "atualizar SÓ a espessura (3mm → 5mm), nunca duas especificações contraditórias",
      "nunca inventar modelo, preço ou disponibilidade — só o catálogo sintético real",
      "identificar o nome naturalmente quando o cliente o oferece espontaneamente",
      "uma pergunta objetiva por vez, nunca um formulário",
      "consultar dados confiáveis (catálogo sintético) antes de apresentar qualquer opção",
    ],
  },
];
