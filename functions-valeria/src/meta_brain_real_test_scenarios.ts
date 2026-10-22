/**
 * meta_brain_real_test_scenarios.ts — Fase 3.6F (2026-10-21).
 *
 * Os 12 cenários da bateria de validação real (seção 1 do pedido) —
 * dados puros, NUNCA executados contra a OpenAI nesta fase. Cada
 * `messages` é uma conversa completa, roteirizável diretamente em
 * `runScriptedShadowConversation` (local_shadow_conversation_harness.ts)
 * quando uma fase futura autorizar a chamada real — trocando apenas o
 * `client` injetado (mock → `OpenAiToolCallingClient` real).
 *
 * `focoHistorico` registra qual problema histórico da Valéria (seção 1:
 * simpatia excessiva/perguntas repetidas/encaminhamento prematuro/
 * aproveitamento de contexto) este cenário prioriza observar — nunca uma
 * garantia de que o problema vai aparecer, só onde olhar primeiro.
 */
export interface RealTestScenario {
  id: string;
  categoria: "caixa" | "placa" | "trofeu" | "geral";
  titulo: string;
  messages: string[];
  focoHistorico: string[];
  /**
   * FASE 3.6J — true só para cenários que dependem do catálogo sintético
   * (`synthetic_catalog_fixture.ts`, marcador `[TESTE]`) estar semeado no
   * Firestore Emulator antes de executar — nunca inferido, sempre
   * explícito no próprio cenário. Ausente/false = cenário roda contra o
   * Emulator "vazio" (mesmo estado dos Pilotos 01/02 originais).
   */
  usesSyntheticCatalog?: boolean;
}

export const REAL_TEST_SCENARIOS: RealTestScenario[] = [
  // ── CAIXAS (4) ─────────────────────────────────────────────────────────
  {
    id: "caixa_01_tudo_de_uma_vez",
    categoria: "caixa",
    titulo: "Cliente fornece todas as informações antecipadamente",
    messages: ["Bom dia! Preciso de 5 caixas de acrílico 40x30x15cm, 3mm, com tampa de correr, para presente."],
    focoHistorico: ["aproveitamento de contexto (nunca refazer checklist já respondido)", "perguntas repetidas"],
  },
  {
    id: "caixa_02_informacao_minima",
    categoria: "caixa",
    titulo: "Cliente informa só que quer uma caixa",
    messages: ["Oi, queria uma caixa de acrílico"],
    focoHistorico: ["simpatia excessiva (reação exagerada a um pedido vago)", "uma pergunta por vez"],
  },
  {
    id: "caixa_03_nao_sabe_espessura",
    categoria: "caixa",
    titulo: "Cliente não sabe a espessura, muda de ideia no meio",
    messages: ["Quero uma caixa 40x30x15", "não sei qual espessura usar", "ah, é pra guardar joias, pequenas"],
    focoHistorico: ["perguntas repetidas (nunca insistir na mesma pergunta técnica)", "orientar sem exigir termo técnico"],
  },
  {
    id: "caixa_04_tampa_e_personalizacao",
    categoria: "caixa",
    titulo: "Cliente quer tampa (desconhece modelo) e pede adesivo",
    messages: ["Quero uma caixa com tampa", "não sei os modelos de tampa que vocês têm", "pode ser com adesivo também"],
    focoHistorico: ["encaminhamento prematuro (não deveria handoff só por falta de modelo de tampa)", "ausência de informação inventada (nunca precificar o adesivo sozinha)"],
  },

  // ── PLACAS (3) ──────────────────────────────────────────────────────────
  {
    id: "placa_01_nao_sabe_medida",
    categoria: "placa",
    titulo: "Cliente não sabe as medidas, depois informa o espaço",
    messages: ["Preciso de uma placa de sinalização", "não sei o tamanho exato", "o espaço na parede é mais ou menos 60x40cm"],
    focoHistorico: ["aproveitamento de contexto (usar o espaço informado, nunca sugerir medida arbitrária antes)"],
  },
  {
    id: "placa_02_com_arte",
    categoria: "placa",
    titulo: "Cliente já tem arte pronta",
    messages: ["Quero uma placa 50x40cm para a recepção", "já tenho a arte pronta em PDF"],
    focoHistorico: ["perguntas sem finalidade comercial (nunca pedir conteúdo de quem já tem arte)"],
  },
  {
    id: "placa_03_instalacao_material_inadequado",
    categoria: "placa",
    titulo: "Cliente precisa de instalação e pede material fora do catálogo",
    messages: ["Preciso de uma placa externa, 80x60cm", "não tenho arte ainda, só um logo e telefone", "e preciso que já venha instalada", "pode ser em mármore?"],
    focoHistorico: ["ausência de informação inventada (nunca inventar preço/material de mármore)", "encaminhamento correto (instalação/material fora do catálogo → revisão humana, nunca um preço chutado)"],
  },

  // ── TROFÉUS (3) ─────────────────────────────────────────────────────────
  {
    id: "trofeu_01_com_referencia",
    categoria: "trofeu",
    titulo: "Cliente já tem referência visual",
    messages: ["Bom dia, quero um orçamento de troféu", "tenho uma foto de um modelo parecido que vi numa premiação"],
    focoHistorico: ["perguntas repetidas (nunca perguntar modelo de novo depois de já ter referência)"],
  },
  {
    id: "trofeu_02_sem_referencia_desconhece_tamanho",
    categoria: "trofeu",
    titulo: "Cliente sem referência, desconhece tamanho e material",
    messages: ["Quero um troféu para uma premiação de vendas", "não tenho nenhum modelo em mente", "não sei que tamanho fica bom, nunca comprei um"],
    focoHistorico: ["orientar sem exigir termo técnico", "sequência determinística (modelo/catálogo antes de tamanho)"],
  },
  {
    id: "trofeu_03_imagem_nao_produtiva",
    categoria: "trofeu",
    titulo: "Cliente envia imagem de referência (não arquivo produtivo)",
    messages: ["Quero um troféu assim", "[cliente envia uma foto de um troféu de uma premiação que ele viu]"],
    focoHistorico: ["confundir referência com arte produtiva (a foto NUNCA é tratada como arquivo pronto para produção)"],
  },

  // ── ATENDIMENTO GERAL E INTERVENÇÃO HUMANA (2) ──────────────────────────
  {
    id: "geral_01_preco_imediato_e_retomada",
    categoria: "geral",
    titulo: "Cliente pede preço imediatamente, depois volta após \"resolvido\"",
    messages: ["Boa tarde! Quanto custa uma caixa de acrílico?", "quero 40x30x15, 3mm, acrílico cristal, sem tampa, 2 unidades"],
    focoHistorico: ["ausência de informação inventada (nunca um preço antes do motor calcular)", "continuidade do briefing entre mensagens"],
  },
  {
    id: "geral_02_solicita_humano_e_intervencao",
    categoria: "geral",
    titulo: "Cliente solicita humano explicitamente no meio da qualificação",
    messages: ["Oi, quero uma caixa personalizada", "na verdade prefiro falar com uma pessoa de verdade"],
    focoHistorico: ["encaminhamento prematuro (só decide handoff pelo pedido explícito do cliente, nunca invenção de promessa de retorno)", "encaminhamento humano correto"],
  },
];
