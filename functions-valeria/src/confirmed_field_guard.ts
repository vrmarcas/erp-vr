/**
 * confirmed_field_guard.ts — Fase 3.7F (2026-10-22).
 *
 * ACHADO REAL do Piloto Integrado 01 (execução paga com OpenAI real,
 * 2026-10-22, relatório preservado em
 * `src/__fixtures__/piloto_integrado_01_fernanda_evidence_2026-10-22.json`):
 * a cliente disse SÓ "Ah, uma última coisa: queria com adesivo
 * personalizado também." (zero números, zero palavra de dimensão) e o
 * briefing saiu do turno com `alturaMm`/`profundidadeMm` TROCADOS
 * (300↔150) em relação ao turno anterior. Causa raiz: o LLM incluiu de
 * novo `customDimensions` na chamada de `atualizar_qualificacao` (o
 * contrato da ferramenta não proíbe isso, e nada no backend validava se
 * a mensagem ATUAL continha evidência de mudança dimensional antes de
 * `custom_briefing_patch.ts::buildCustomTechnicalBriefingPatch` aplicar
 * `patch.dimensions` por inteiro) — a ordenação (`briefingEventSeq`,
 * Fase 3.7C/D) protege contra eventos ATRASADOS, nunca contra um evento
 * NOVO (seq mais alto, portanto "mais recente") que simplesmente erra o
 * valor. As duas proteções são COMPLEMENTARES, nunca a mesma coisa.
 *
 * Este módulo é a correção: antes de qualquer patch comercial tocar um
 * campo já CONFIRMADO (`atual.confirmedFields`/heurística equivalente
 * para campos fora dessa lista), exige EVIDÊNCIA da mudança na mensagem
 * ATUAL do cliente (texto cru, nunca reinterpretado pelo LLM) — ou uma
 * alteração explícita de um funcionário autorizado (fora do escopo desta
 * função de tool-calling hoje; parâmetro mantido para o dia em que um
 * caminho de edição humana passar por aqui). Sem evidência, o valor
 * ANTERIOR é mantido e a divergência é registrada — nunca descartada
 * silenciosamente (seção 3 do pedido).
 *
 * DELIBERADAMENTE NÃO um bloqueio absoluto: um campo AINDA NÃO
 * confirmado sempre aceita o primeiro valor informado (progresso normal
 * de qualificação); uma correção legítima do cliente ("na verdade são 35
 * cm de altura") tem evidência (o número "35" e/ou a palavra "altura")
 * e passa normalmente.
 *
 * Função pura, sem I/O — testável sem Firestore/Emulator.
 */
import type { TechnicalBriefing } from "./technical_briefing";

export type FieldEvidenceClass = "quantidade" | "largura" | "altura" | "profundidade" | "espessura" | "material" | "tampa" | "modelo_sku" | "generico";

/**
 * Fase 3.7G — ACHADO da rodada anterior corrigido aqui: "numerico"
 * (qualquer dígito no texto) era evidência DEMAIS — "Quero 20 unidades,
 * mantendo as mesmas medidas." tem um dígito ("20"), e isso bastava para
 * aceitar uma tentativa de mudar `alturaMm` também, mesmo a mensagem
 * sendo claramente só sobre quantidade. Cada campo agora tem sua PRÓPRIA
 * classe de evidência, ancorada numa palavra/padrão específico daquele
 * campo — nunca mais "um dígito em qualquer lugar do texto".
 */
const RE_QUANTIDADE = /\b(\d+|um|uma|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez)\s*(unidades?|pe[çc]as?|caixas?|tr[oó]f[eé]us?|placas?)\b|\bquantidade\b/i;
const RE_LARGURA = /\blargura\b/i;
const RE_ALTURA = /\baltura\b/i;
const RE_PROFUNDIDADE = /\bprofundidade\b/i;
/** Uma medida completa ("40x30x15cm"/"40×30×15") restabelece as TRÊS dimensões juntas — nunca uma palavra isolada, sempre o padrão NxNxN (2 ou 3 eixos). */
const RE_MEDIDA_MULTI_EIXO = /\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?/i;
/** "mm" é a convenção do sistema para ESPESSURA (medidas de peça são sempre em cm, ver custom_briefing_patch.ts) — nunca confundido com largura/altura/profundidade. */
const RE_ESPESSURA = /\bespessura\b|\d+(?:[.,]\d+)?\s*mm\b/i;
const RE_PALAVRA_MATERIAL = /\b(material|acr[íi]lico|mdf|acm|vidro|pvc|alum[íi]nio|madeira|metal|inox)\b/i;
const RE_PALAVRA_TAMPA = /\btampa/i;
const RE_PALAVRA_MODELO_SKU = /\b(modelo|sku|c[oó]digo)\b/i;

/**
 * "Evidência" aqui é deliberadamente permissiva DENTRO da classe certa
 * (não é NLU) — o objetivo não é entender a mensagem palavra por
 * palavra, é distinguir "esta mensagem claramente não fala DESTE campo"
 * (ex.: só fala de quantidade, nunca de altura) de "esta mensagem pode
 * estar corrigindo ESTE campo específico" (contém a palavra/padrão
 * daquele campo). Mensagens ambíguas MAS ancoradas na classe certa (ex.:
 * um número solto perto da palavra "altura") AINDA passam — a seção 2
 * do pedido pede para nunca bloquear correções legítimas, só a
 * sobrescrita de um campo que a mensagem nem menciona.
 */
export function mensagemTemEvidenciaPara(texto: string | null | undefined, classe: FieldEvidenceClass): boolean {
  if (!texto) return false;
  switch (classe) {
    case "quantidade":
      return RE_QUANTIDADE.test(texto);
    case "largura":
      return RE_LARGURA.test(texto) || RE_MEDIDA_MULTI_EIXO.test(texto);
    case "altura":
      return RE_ALTURA.test(texto) || RE_MEDIDA_MULTI_EIXO.test(texto);
    case "profundidade":
      return RE_PROFUNDIDADE.test(texto) || RE_MEDIDA_MULTI_EIXO.test(texto);
    case "espessura":
      return RE_ESPESSURA.test(texto);
    case "material":
      return RE_PALAVRA_MATERIAL.test(texto);
    case "tampa":
      return RE_PALAVRA_TAMPA.test(texto);
    case "modelo_sku":
      return RE_PALAVRA_MODELO_SKU.test(texto);
    case "generico":
      return true; // sem classe específica — nunca usado para bloquear, só para campos aditivos/sempre aceitos.
  }
}

export interface DivergenciaRegistrada {
  campo: string;
  valorAtual: unknown;
  valorProposto: unknown;
  motivo: string;
}

interface AvaliarCampoInput {
  campo: string;
  valorAtual: unknown;
  valorProposto: unknown;
  jaConfirmado: boolean;
  classeEvidencia: FieldEvidenceClass;
  currentMessageText: string | null | undefined;
  alteracaoExplicitaPorFuncionario: boolean;
}

export type AvaliarCampoResultado = { aceitar: true } | { aceitar: false; divergencia: DivergenciaRegistrada };

/**
 * Regra central (seção 3 do pedido, uma a uma):
 *  - Campo AINDA NÃO confirmado → sempre aceita (progresso normal).
 *  - Valor proposto IGUAL ao atual → sempre aceita (nada muda de fato).
 *  - Alteração explícita de funcionário autorizado → sempre aceita.
 *  - Evidência na mensagem atual → aceita (correção legítima).
 *  - Nenhuma das anteriores → REJEITA, mantém o valor anterior, registra divergência.
 */
export function avaliarAtualizacaoDeCampoConfirmado(input: AvaliarCampoInput): AvaliarCampoResultado {
  if (!input.jaConfirmado) return { aceitar: true };
  if (input.valorProposto === input.valorAtual) return { aceitar: true };
  if (input.alteracaoExplicitaPorFuncionario) return { aceitar: true };
  if (mensagemTemEvidenciaPara(input.currentMessageText, input.classeEvidencia)) return { aceitar: true };
  return {
    aceitar: false,
    divergencia: {
      campo: input.campo,
      valorAtual: input.valorAtual,
      valorProposto: input.valorProposto,
      motivo: `campo "${input.campo}" já confirmado (valor atual=${JSON.stringify(input.valorAtual)}) e o novo valor (${JSON.stringify(
        input.valorProposto
      )}) não tem evidência na mensagem atual do cliente — mantido o valor anterior.`,
    },
  };
}

export interface ProtecaoDeCamposConfirmadosOpts {
  currentMessageText: string | null | undefined;
  /** SEMPRE `false` quando chamado a partir de uma ferramenta acionada pelo LLM (nenhum caminho de edição humana passa por `executeAtualizarQualificacao` hoje) — parâmetro mantido para uma futura integração de edição humana direta. */
  alteracaoExplicitaPorFuncionario?: boolean;
}

export interface ResultadoProtecaoDeCamposConfirmados {
  patchProtegido: Partial<TechnicalBriefing>;
  divergencias: DivergenciaRegistrada[];
  /** Fase 3.7F, seção 6 — TODOS os campos sob proteção que este patch tentou tocar (aceitos + rejeitados), nomeados como `avaliarAtualizacaoDeCampoConfirmado` nomeia (ex.: "dimensions.alturaMm") — insumo direto do relatório por turno, nunca recalculado em outro lugar. */
  camposPropostos: string[];
}

/** `atual.confirmedFields` já cobre productId/larguraMm/alturaMm/profundidadeMm/quantity/materialId/thicknessMm (ver mergeTechnicalBriefing). Campos fora dessa lista (temTampa/tampaModelo/modeloReferencia/baseProductSku/adesivo/adesivoBranco) usam uma heurística equivalente: "confirmado" = já tem um valor não-nulo gravado. */
function campoDimensaoJaConfirmado(atual: TechnicalBriefing, campo: "larguraMm" | "alturaMm" | "profundidadeMm"): boolean {
  return atual.confirmedFields.includes(campo) && atual.dimensions[campo] != null;
}

/**
 * Fase 3.7F — aplica a proteção de campos confirmados a um patch comercial
 * ANTES dele ser mesclado/aplicado (ordenado ou não — roda nos DOIS
 * caminhos de `meta_brain_tools.ts::executeAtualizarQualificacao`, nunca
 * só num deles, já que a corrida/ordem e a evidência textual são
 * proteções independentes e complementares). Nunca modifica `atual` —
 * devolve um NOVO patch com os campos sem evidência revertidos ao valor
 * atual (equivalente a "não mencionar o campo", que `mergeTechnicalBriefing`
 * já trata como "nunca apaga/sobrescreve").
 */
export function aplicarProtecaoDeCamposConfirmados(
  atual: TechnicalBriefing,
  patch: Partial<TechnicalBriefing>,
  opts: ProtecaoDeCamposConfirmadosOpts
): ResultadoProtecaoDeCamposConfirmados {
  const divergencias: DivergenciaRegistrada[] = [];
  const camposPropostos: string[] = [];
  const protegido: Partial<TechnicalBriefing> = { ...patch };
  const alteracaoExplicitaPorFuncionario = opts.alteracaoExplicitaPorFuncionario ?? false;
  const currentMessageText = opts.currentMessageText;

  function avaliar(campo: string, valorAtual: unknown, valorProposto: unknown, jaConfirmado: boolean, classe: FieldEvidenceClass): AvaliarCampoResultado {
    camposPropostos.push(campo);
    return avaliarAtualizacaoDeCampoConfirmado({ campo, valorAtual, valorProposto, jaConfirmado, classeEvidencia: classe, currentMessageText, alteracaoExplicitaPorFuncionario });
  }

  // ── Dimensões (largura/altura/profundidade) ──────────────────────────
  // `patch.dimensions`, quando presente, é SEMPRE um objeto completo (ver
  // custom_briefing_patch.ts) — avalia cada eixo independentemente e
  // reconstrói só com os eixos aceitos; eixos rejeitados voltam ao valor
  // atual (nunca ficam `undefined`/apagados).
  if (protegido.dimensions) {
    const propostas = protegido.dimensions;
    const eixos: Array<{ campo: "larguraMm" | "alturaMm" | "profundidadeMm"; classe: FieldEvidenceClass }> = [
      { campo: "larguraMm", classe: "largura" },
      { campo: "alturaMm", classe: "altura" },
      { campo: "profundidadeMm", classe: "profundidade" },
    ];
    const dimensoesFinal = { ...atual.dimensions };
    for (const { campo: eixo, classe } of eixos) {
      const valorProposto = propostas[eixo];
      if (valorProposto === undefined) continue; // eixo não mencionado neste patch — nunca mexe.
      const jaConfirmado = campoDimensaoJaConfirmado(atual, eixo);
      const resultado = avaliar(`dimensions.${eixo}`, atual.dimensions[eixo], valorProposto, jaConfirmado, classe);
      if (resultado.aceitar) {
        dimensoesFinal[eixo] = valorProposto;
      } else {
        divergencias.push(resultado.divergencia);
        dimensoesFinal[eixo] = atual.dimensions[eixo];
      }
    }
    protegido.dimensions = dimensoesFinal;
  }

  // ── Espessura ─────────────────────────────────────────────────────────
  if (protegido.thicknessMm !== undefined) {
    const jaConfirmado = atual.confirmedFields.includes("thicknessMm") && atual.thicknessMm != null;
    const resultado = avaliar("thicknessMm", atual.thicknessMm, protegido.thicknessMm, jaConfirmado, "espessura");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.thicknessMm = atual.thicknessMm;
    }
  }

  // ── Quantidade ────────────────────────────────────────────────────────
  if (protegido.quantity !== undefined) {
    const jaConfirmado = atual.confirmedFields.includes("quantity") && atual.quantity != null;
    const resultado = avaliar("quantity", atual.quantity, protegido.quantity, jaConfirmado, "quantidade");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.quantity = atual.quantity;
    }
  }

  // ── Material ──────────────────────────────────────────────────────────
  if (protegido.materialId !== undefined) {
    const jaConfirmado = atual.confirmedFields.includes("materialId") && atual.materialId != null;
    const resultado = avaliar("materialId", atual.materialId, protegido.materialId, jaConfirmado, "material");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.materialId = atual.materialId;
    }
  }

  // ── Tampa (boolean + modelo) ──────────────────────────────────────────
  if (protegido.temTampa !== undefined) {
    const jaConfirmado = atual.temTampa != null;
    const resultado = avaliar("temTampa", atual.temTampa, protegido.temTampa, jaConfirmado, "tampa");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.temTampa = atual.temTampa;
    }
  }
  if (protegido.tampaModelo !== undefined) {
    const jaConfirmado = atual.tampaModelo != null;
    const resultado = avaliar("tampaModelo", atual.tampaModelo, protegido.tampaModelo, jaConfirmado, "tampa");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.tampaModelo = atual.tampaModelo;
    }
  }

  // ── Modelo/SKU ────────────────────────────────────────────────────────
  if (protegido.modeloReferencia !== undefined) {
    const jaConfirmado = atual.modeloReferencia != null;
    const resultado = avaliar("modeloReferencia", atual.modeloReferencia, protegido.modeloReferencia, jaConfirmado, "modelo_sku");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.modeloReferencia = atual.modeloReferencia;
    }
  }
  if (protegido.baseProductSku !== undefined) {
    const jaConfirmado = atual.baseProductSku != null;
    const resultado = avaliar("baseProductSku", atual.baseProductSku, protegido.baseProductSku, jaConfirmado, "modelo_sku");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.baseProductSku = atual.baseProductSku;
    }
  }

  // ── Adicionais (adesivo/adesivoBranco) ──────────────────────────────
  // Conceder (false/null→true) é sempre seguro e aditivo — nunca
  // bloqueado. Só a RETIRADA (true→false) de um adicional já confirmado
  // passa pela mesma proteção (evita que uma mensagem sem relação faça
  // o adicional "desaparecer" silenciosamente).
  if (protegido.adesivo !== undefined && atual.adesivo === true && protegido.adesivo === false) {
    const resultado = avaliar("adesivo", atual.adesivo, protegido.adesivo, true, "generico");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.adesivo = atual.adesivo;
    }
  }
  if (protegido.adesivoBranco !== undefined && atual.adesivoBranco === true && protegido.adesivoBranco === false) {
    const resultado = avaliar("adesivoBranco", atual.adesivoBranco, protegido.adesivoBranco, true, "generico");
    if (!resultado.aceitar) {
      divergencias.push(resultado.divergencia);
      protegido.adesivoBranco = atual.adesivoBranco;
    }
  }

  return { patchProtegido: protegido, divergencias, camposPropostos };
}
