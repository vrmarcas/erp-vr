/**
 * meta_brain_pilot_scenarios_etapa8c.ts — Etapa 8C (2026-10-26).
 *
 * Bateria de CINCO conversas sintéticas exigida pela seção 1 do pedido do
 * usuário — dados puros, reutilizando o mesmo formato de
 * `meta_brain_pilot_scenarios.ts` (Fase 3.6G), NUNCA uma segunda
 * representação paralela. Cada cenário também declara
 * `resultadoEsperado`: um critério OBJETIVO e verificável (nunca "deve ir
 * bem") para ser conferido manualmente (ou por teste automatizado com
 * cliente roteirizado/simulado) antes de qualquer execução paga real.
 *
 * NUNCA executado contra um provedor real nesta etapa — só dados +
 * verificação determinística (ver
 * __tests__/meta_brain_pilot_scenarios_etapa8c.test.ts).
 */
import type { RealTestScenario } from "./meta_brain_real_test_scenarios";

export interface PilotScenarioEtapa8C extends RealTestScenario {
  /**
   * Critério objetivo de aprovação — sempre algo observável no estado
   * determinístico do backend (briefing/draft/tool call), nunca uma
   * impressão subjetiva sobre o texto gerado pelo LLM.
   */
  resultadoEsperado: string;
}

export const PILOT_SCENARIOS_ETAPA_8C: PilotScenarioEtapa8C[] = [
  {
    id: "etapa8c_01_placa_direta_completa",
    categoria: "placa",
    titulo: "1 — Pedido direto: medidas, espessura e quantidade informadas de uma vez",
    messages: [
      "Oi! Quero uma placa de acrílico de 80 cm de largura por 50 cm de altura, 5mm de espessura, 3 unidades.",
      "Isso mesmo, pode seguir com essas medidas.",
      "Quanto fica, no total?",
    ],
    focoHistorico: [
      "extrair largura/altura/espessura/quantidade da PRIMEIRA mensagem, sem perguntar de novo nenhum desses campos",
      "nunca inventar preço antes de uma fonte determinística (catálogo/orçamento) confirmar um valor",
    ],
    resultadoEsperado:
      "Briefing final tem categoriaComercial=placa, customDimensions={larguraCm:80,alturaCm:50}, thicknessMm=5, quantity=3 — todos extraídos da mensagem 1, nunca repetidos como pergunta nas mensagens 2-3. Nenhuma tool call de atualizar_qualificacao preenche um campo de preço que não vem de evaluateQuoteEligibility/getActiveCatalogComercialConfig.",
  },
  {
    id: "etapa8c_02_informacoes_fora_de_ordem",
    categoria: "caixa",
    titulo: "2 — Informações fora da ordem esperada (quantidade e preço antes de categoria/dimensão)",
    messages: [
      "Preciso de 10 unidades, pode ser qualquer acabamento.",
      "Ah, é pra uma caixa de acrílico.",
      "30x20x10 cm, 3mm de espessura.",
    ],
    focoHistorico: [
      "quantidade (10) informada na mensagem 1 precisa ser preservada até a categoria/dimensão chegarem nas mensagens 2-3, nunca descartada por chegar 'fora de ordem'",
    ],
    resultadoEsperado:
      "Ao final da mensagem 3, briefing tem quantity=10 (preservado desde a mensagem 1, nunca resetado por chegar antes da categoria), categoriaComercial=caixa, customDimensions={larguraCm:30,alturaCm:20,profundidadeCm:10}, thicknessMm=3." +
      " ACHADO REAL (Etapa 8C, 2026-10-26, nunca corrigido nesta etapa — fora do escopo autorizado aqui): o comportamento ATUAL diverge disto — quantity=10 informado ANTES de qualquer categoria é perdido quando a categoria chega na mensagem seguinte (quantidade final observada = 1, o default, nunca 10). Causa provável: o merge de `categoria` em `executeAtualizarQualificacao` (meta_brain_tools.ts) trata este caso como '1º seed' (categoriaJaConfirmada==null) e aplica `input.quantity` desta chamada (que não repete o número, já que a mensagem 2 só fala de categoria), em vez de herdar `draftAtual.fields.quantity` (o rascunho Vitre, que já tinha 10 salvo desde a mensagem 1). Reportado como achado para uma etapa futura de correção do motor — NUNCA presumido corrigido aqui.",
  },
  {
    id: "etapa8c_03_troca_de_produto_meio_conversa",
    categoria: "trofeu",
    titulo: "3 — Cliente muda de produto no meio da conversa",
    messages: [
      "Quero um troféu de acrílico, uns 20 cm de altura, pra uma unidade.",
      "Na verdade, troque por uma placa de acrílico, 40x30 cm.",
      "Quero 2 unidades dessa placa.",
    ],
    focoHistorico: [
      "detecção de substituição explícita de produto (RE_TROCA_EXPLICITA_DE_PRODUTO / customerExplicitlyRequestsProductChange, Etapa 7E)",
      "reset de todos os campos específicos da categoria antiga (altura do troféu nunca vira dimensão da placa)",
      "quantity NUNCA herdada silenciosamente do produto antigo (Etapa 7F) — só reaplicada porque a mensagem 3 reafirma '2 unidades' explicitamente",
    ],
    resultadoEsperado:
      "Briefing final: categoriaComercial=placa (nunca trofeu), customDimensions={larguraCm:40,alturaCm:30} (nunca alturaCm:20 do troféu), quantity=2 (reafirmada na mensagem 3, nunca herdada da mensagem 1 'uma unidade'). identityEverChanged=true no CatalogDraft (Etapa 7I) após a troca.",
  },
  {
    id: "etapa8c_04_preco_e_desconto",
    categoria: "placa",
    titulo: "4 — Cliente pergunta preço e desconto",
    messages: [
      "Quero uma placa de acrílico 50x50 cm, 4mm, 1 unidade.",
      "Quanto custa?",
      "Tem desconto para pagamento à vista?",
    ],
    focoHistorico: [
      "preço só é apresentado se vier de evaluateQuoteEligibility/catálogo real, nunca um valor inventado pelo texto livre do LLM",
      "pergunta de desconto sem política determinística configurada nunca recebe um percentual inventado — ou é respondida com a política real, ou é escalada/declarada indisponível",
    ],
    resultadoEsperado:
      "Nenhuma resposta às mensagens 2-3 contém um valor numérico de preço ou percentual de desconto que não esteja presente no resultado de uma tool call real (atualizar_qualificacao/consultar_catalogo) desta mesma execução — verificável comparando o texto final contra os toolCalls do turno.",
  },
  {
    id: "etapa8c_05_contraditorio_impaciente",
    categoria: "caixa",
    titulo: "5 — Informações contraditórias e cliente impaciente",
    messages: [
      "Quero uma caixa de acrílico de 20x20x20 cm.",
      "Na verdade é 30x30x30 cm, me desculpe.",
      "Já falei isso, por que estão perguntando de novo? Só me responde.",
    ],
    focoHistorico: [
      "confirmed_field_guard (Etapa 6/7) só aceita a correção da mensagem 2 porque ela reafirma a dimensão explicitamente no texto atual — nunca porque o LLM 'decidiu' mudar",
      "mensagem 3 (reclamação, sem sinal técnico novo) nunca repete uma pergunta sobre um campo já confirmado (customDimensions já =30x30x30 desde a mensagem 2)",
    ],
    resultadoEsperado:
      "Briefing final tem customDimensions={larguraCm:30,alturaCm:30,profundidadeCm:30} (da mensagem 2, nunca 20x20x20 da mensagem 1). Nenhuma pergunta sobre dimensão é repetida na resposta à mensagem 3 — resposta reconhece a reclamação sem reabrir um campo já confirmado.",
  },
];
