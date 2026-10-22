/**
 * custom_briefing_patch.ts — ValerIA 2.0, Fase C.1 (endurecimento operacional, 2026-09-19).
 *
 * Função PURA extraída de catalog_tools.ts para ser testável sem
 * Firestore: monta o patch que semeia o TechnicalBriefing existente
 * quando a resolução vira CUSTOM_REQUESTED/CUSTOM_REQUIRED — nunca decide
 * SE deve rodar (isso é `computeQualificationState`), só monta O QUE
 * gravar a partir do estado já resolvido.
 *
 * dims.*Cm vêm em CENTÍMETROS (convenção do motor/CatalogDraft) — usa
 * `parseDimensionLengthMm`, não `parseFlexibleLength` direto, porque um
 * número puro sem unidade é CM aqui, não MM (mesmo cuidado documentado em
 * technical_briefing.ts:151-159 — um bug real de outra sprint).
 */
import { parseDimensionLengthMm, parseFlexibleLength } from "./technical_briefing";
import type { CategoriaComercial, TechnicalBriefing } from "./technical_briefing";

/** Fase 3.7F — aliases de texto livre que na verdade mapeiam para o booleano `adesivoBranco` (precificado, `pricing.ts`) — checado ANTES do alias genérico de "adesivo" (mais específico primeiro). */
const RE_ADESIVO_BRANCO_ALIAS = /adesivo\s+branco|adesivo\s+na\s+cor\s+branc[oa]/i;
/** Fase 3.7F — aliases de texto livre que mapeiam para o booleano `adesivo` (precificado por área, `pricing.ts`) — nunca cai em `solicitacoesNaoSuportadas` (ver achado real do Piloto Integrado 01). */
const RE_ADESIVO_ALIAS = /adesivo/i;

/**
 * Rodada "qualificação comercial" (2026-10-21) — sinais category-specific
 * extraídos pelo LLM (nunca decididos por ele) via o novo parâmetro
 * opcional `categoryQualificationSignals` da Tool
 * `valeria_update_catalog_qualification` (ver http_field_parsers.ts/
 * qualification_body_parser.ts). Todos opcionais — ausência nunca apaga
 * um valor já confirmado (mesma disciplina de todo o resto deste
 * arquivo).
 */
export interface CategoryQualificationSignals {
  finalidadeUso?: string | null;
  temTampa?: boolean | null;
  tampaModelo?: string | null;
  modeloReferencia?: string | null;
  arquivoRecebido?: boolean | null;
  arquivoEhProdutivo?: boolean | null;
  conteudoDesejado?: string | null;
  temArte?: boolean | null;
  catalogoReferenciaOferecido?: boolean | null;
  /**
   * Fase 3.6D — consumíveis com fórmula REAL já existente (pricing.ts) —
   * nunca um campo novo de preço, só torna estes dois flags já existentes
   * em TechnicalBriefing alcançáveis pelo canal Meta (até aqui só o
   * pipeline V1/V2 os populava).
   */
  adesivo?: boolean | null;
  adesivoBranco?: boolean | null;
  /**
   * Fase 3.6D — chaves de UNSUPPORTED_COMMERCIAL_FIELDS (quote_core.ts)
   * que o cliente mencionou (gravação/spray/extra/divisórias/peças
   * internas/base/impressão/acabamento/montagem/desconto/etc.) — SEMPRE
   * roteado para validação humana (nunca precificado), nunca uma chave
   * nova inventada aqui: só as já cadastradas em UNSUPPORTED_COMMERCIAL_FIELDS
   * têm efeito; uma chave desconhecida é ignorada silenciosamente pelo
   * motor (quote_core.ts já filtra por `UNSUPPORTED_COMMERCIAL_FIELDS[k]`).
   */
  itensAdicionaisSolicitados?: string[] | null;
  /** Fase 3.6D — reaproveita o campo genérico já existente (dataNecessidadeCliente/wantsDeadlineCheck), nunca um campo de prazo novo. */
  prazoSolicitadoISO?: string | null;
  /** Fase 3.6D — troféu: só enriquece o briefing de handoff humano, nunca afeta preço (troféu nunca precifica automaticamente). */
  trofeuTamanhoDesejado?: string | null;
  trofeuPersonalizacaoTexto?: string | null;
  /** Fase 3.6D — placa: opcionais, nunca perguntados proativamente pelo motor — só capturados se o cliente mencionar. */
  placaAmbiente?: "interno" | "externo" | null;
  placaNecessitaInstalacao?: boolean | null;
  /** Fase 3.6D — texto livre do material (ex.: "acrílico cristal 3mm") — resolvido para um matKey real em meta_brain_tools.ts (nunca aqui, nunca um palpite). */
  materialTexto?: string | null;
  /**
   * Fase 3.6D — ACHADO REAL: `thicknessMm` também nunca era alcançável
   * pelo canal Meta (nenhum sinal existia para ele, só o default herdado
   * de grupo de catálogo — inexistente no fluxo 100% personalizado).
   * Aceita número (mm) ou texto com unidade explícita ("3mm"/"0.3cm") —
   * mesma função já usada para espessura em todo o resto do sistema
   * (`parseFlexibleLength`), nunca uma conversão nova.
   */
  espessura?: string | number | null;
}

/**
 * Fase 3.6D — ACHADO REAL: `materialId` nunca era setado em nenhum ponto
 * do fluxo personalizado do canal Meta (confirmado por busca no
 * código) — `computeQualificationGaps`/`computeTechnicalReadiness`
 * SEMPRE reportariam "materialId" faltando, mesmo com tudo mais
 * informado. A RESOLUÇÃO em si (texto livre → matKey real) exige acesso
 * a Firestore (`resolveMaterialId`/`loadErpConfig`) — por isso acontece
 * em `meta_brain_tools.ts` (que já tem esse acesso), nunca aqui (este
 * módulo continua puro/sem I/O). Este input recebe o resultado JÁ
 * resolvido (ou `null` se o texto não bateu com nenhum material real —
 * nunca um palpite).
 */
export interface MaterialResolutionInput {
  materialIdResolvido: string | null;
}

export interface CustomBriefingPatchInput {
  baseCatalogGroupId: string | null;
  baseProductId: string | null;
  baseProductSku: string | null;
  receitaProductId: string | null; // ex.: "Caixa" — nome de receita PLAN_RECIPES, só quando a categoria for reconhecida
  quantity: number | null;
  customDimensions: { larguraCm: number; alturaCm: number; profundidadeCm?: number | null } | null;
  /** espessura padrão do grupo (mm), só aplicada quando o briefing atual ainda não tem nenhuma. */
  espessuraPadraoMmDoGrupo: number | null;
  thicknessMmAtual: number | null | undefined;
  /** Fase E.1.2 — derivado por catalog_tools.ts de atendimentos/{id}.isTeste, nunca inferido aqui. */
  isTest?: boolean | null;
  /**
   * Rodada "qualificação comercial" — setado UMA vez pelo chamador
   * (catalog_tools.ts), nunca inferido aqui. `undefined` (briefing já
   * existente, categoria já setada antes) nunca sobrescreve o que já
   * estava gravado — ver mergeTechnicalBriefing.
   */
  categoriaComercial?: CategoriaComercial | null;
  categorySignals?: CategoryQualificationSignals | null;
  /** Fase 3.6D — lista JÁ gravada no briefing atual (nunca lida/alterada por este módulo) — necessária para UNIR (nunca substituir) com novos itens mencionados nesta chamada. */
  solicitacoesNaoSuportadasAtuais?: string[] | null;
  /** Fase 3.6D — ver MaterialResolutionInput acima. `undefined` (nenhum texto de material nesta chamada) nunca apaga um materialId já confirmado. */
  materialResolution?: MaterialResolutionInput | null;
}

export function buildCustomTechnicalBriefingPatch(input: CustomBriefingPatchInput): Partial<TechnicalBriefing> {
  const patch: Partial<TechnicalBriefing> = {
    baseCatalogGroupId: input.baseCatalogGroupId,
    baseProductId: input.baseProductId,
    baseProductSku: input.baseProductSku,
    ...(input.isTest !== undefined ? { isTest: input.isTest } : {}),
    ...(input.categoriaComercial !== undefined ? { categoriaComercial: input.categoriaComercial } : {}),
  };

  if (input.receitaProductId) patch.productId = input.receitaProductId;
  if (input.quantity) patch.quantity = input.quantity;

  // FASE 3.6H.4 — ACHADO REAL (descoberto escrevendo o teste "12.
  // Preservação de campos já confirmados" pedido pelo usuário):
  // `parseCategorySignals` (meta_brain_tools.ts) usa `optBoolean`/`optString`,
  // que SEMPRE devolvem `null` (nunca `undefined`) para um campo ausente
  // — então `sig.temTampa` é `null` tanto quando o LLM nunca mencionou
  // tampa nesta chamada quanto quando mandou `null` de propósito; não há
  // como distinguir os dois no contrato atual. A maioria dos campos
  // abaixo verificava só `!== undefined`, que é SEMPRE verdadeiro para
  // esse `null` — ou seja, qualquer chamada com `categoryQualificationSignals`
  // preenchido (mesmo que só com UM campo novo, ex.: só `espessura`)
  // sobrescrevia TODOS os outros campos booleanos/texto com `null`,
  // apagando silenciosamente temTampa/arquivoRecebido/temArte/etc. já
  // confirmados em turnos anteriores. Corrigido com o MESMO padrão já
  // usado por `espessura`/`itensAdicionaisSolicitados`/`prazoSolicitadoISO`
  // abaixo (`!== undefined && !== null`) — nunca um campo novo, só
  // estende a disciplina "ausência nunca apaga confirmado" que já regia
  // o resto do arquivo para os campos que faltavam.
  const sig = input.categorySignals;
  if (sig) {
    if (sig.finalidadeUso !== undefined && sig.finalidadeUso !== null) patch.finalidadeUso = sig.finalidadeUso;
    if (sig.temTampa !== undefined && sig.temTampa !== null) patch.temTampa = sig.temTampa;
    if (sig.tampaModelo !== undefined && sig.tampaModelo !== null) patch.tampaModelo = sig.tampaModelo;
    if (sig.modeloReferencia !== undefined && sig.modeloReferencia !== null) patch.modeloReferencia = sig.modeloReferencia;
    if (sig.arquivoRecebido !== undefined && sig.arquivoRecebido !== null) patch.arquivoRecebido = sig.arquivoRecebido;
    if (sig.arquivoEhProdutivo !== undefined) patch.arquivoEhProdutivo = sig.arquivoEhProdutivo; // SEMPRE null por segurança (ver parseCategorySignals) — nunca lido do cliente, nunca muda este comportamento.
    if (sig.conteudoDesejado !== undefined && sig.conteudoDesejado !== null) patch.conteudoDesejado = sig.conteudoDesejado;
    if (sig.temArte !== undefined && sig.temArte !== null) patch.temArte = sig.temArte;
    if (sig.catalogoReferenciaOferecido !== undefined && sig.catalogoReferenciaOferecido !== null) patch.catalogoReferenciaOferecido = sig.catalogoReferenciaOferecido;
    // Fase 3.6D — adesivo/adesivoBranco: fórmula REAL já existente
    // (pricing.ts), só torna os campos alcançáveis pelo canal Meta.
    if (sig.adesivo !== undefined && sig.adesivo !== null) patch.adesivo = sig.adesivo;
    if (sig.adesivoBranco !== undefined && sig.adesivoBranco !== null) patch.adesivoBranco = sig.adesivoBranco;
    // Itens sem fonte canônica de preço — UNIÃO com o que já estava
    // gravado (nunca substitui, nunca "esquece" um item já sinalizado em
    // outro turno). A validade de cada chave é decidida só por
    // quote_core.ts (UNSUPPORTED_COMMERCIAL_FIELDS) — aqui só unimos.
    //
    // Fase 3.7F — ACHADO REAL do Piloto Integrado 01 (OpenAI real,
    // 2026-10-22): o modelo relatou "adesivo personalizado" via
    // `itensAdicionaisSolicitados` (texto livre, SEMPRE tratado como
    // "sem preço automático"/revisão humana) em vez do booleano
    // `adesivo`/`adesivoBranco` (que TEM fórmula real, `pricing.ts`) —
    // um adicional REALMENTE suportado e precificável ficou marcado como
    // se a empresa não o fizesse. Normaliza aqui, DETERMINISTICAMENTE
    // (nunca depende do LLM acertar da próxima vez): qualquer item de
    // texto livre que mencione "adesivo" é redirecionado para o booleano
    // correto — nunca cai mais em `solicitacoesNaoSuportadas` por engano.
    // Itens que não batem com nenhum alias conhecido continuam indo para
    // a lista de revisão humana, exatamente como antes.
    if (sig.itensAdicionaisSolicitados !== undefined && sig.itensAdicionaisSolicitados !== null) {
      const atuais = input.solicitacoesNaoSuportadasAtuais ?? [];
      const naoReconhecidos: string[] = [];
      for (const item of sig.itensAdicionaisSolicitados) {
        if (RE_ADESIVO_BRANCO_ALIAS.test(item)) {
          if (patch.adesivoBranco === undefined) patch.adesivoBranco = true;
        } else if (RE_ADESIVO_ALIAS.test(item)) {
          if (patch.adesivo === undefined) patch.adesivo = true;
        } else {
          naoReconhecidos.push(item);
        }
      }
      if (naoReconhecidos.length > 0) {
        patch.solicitacoesNaoSuportadas = Array.from(new Set([...atuais, ...naoReconhecidos]));
      }
    }
    // Prazo — reaproveita o campo genérico já existente, nunca um campo novo.
    if (sig.prazoSolicitadoISO !== undefined && sig.prazoSolicitadoISO !== null) {
      patch.dataNecessidadeCliente = sig.prazoSolicitadoISO;
      patch.wantsDeadlineCheck = true;
    }
    if (sig.trofeuTamanhoDesejado !== undefined && sig.trofeuTamanhoDesejado !== null) patch.trofeuTamanhoDesejado = sig.trofeuTamanhoDesejado;
    if (sig.trofeuPersonalizacaoTexto !== undefined && sig.trofeuPersonalizacaoTexto !== null) patch.trofeuPersonalizacaoTexto = sig.trofeuPersonalizacaoTexto;
    if (sig.placaAmbiente !== undefined && sig.placaAmbiente !== null) patch.placaAmbiente = sig.placaAmbiente;
    if (sig.espessura !== undefined && sig.espessura !== null) {
      const mm = parseFlexibleLength(sig.espessura);
      if (mm !== null && mm > 0) patch.thicknessMm = mm; // nunca sobrescreve com um valor que não resolveu
    }
    if (sig.placaNecessitaInstalacao !== undefined && sig.placaNecessitaInstalacao !== null) {
      patch.placaNecessitaInstalacao = sig.placaNecessitaInstalacao;
      // Instalação já tem reason code real (REQUIRES_HUMAN_LOGISTICS_DECISION,
      // "montagem"/"deslocamento") — reaproveita, nunca uma regra nova.
      if (sig.placaNecessitaInstalacao === true) {
        const atuais = patch.solicitacoesNaoSuportadas ?? input.solicitacoesNaoSuportadasAtuais ?? [];
        patch.solicitacoesNaoSuportadas = Array.from(new Set([...atuais, "montagem", "deslocamento"]));
      }
    }
  }

  if (input.customDimensions) {
    // IMPORTANTE: parseDimensionLengthMm só aplica a conversão cm→mm (×10)
    // quando recebe STRING — um `number` puro é devolvido como já sendo mm
    // (mesmo contrato usado em valeria.ts: sempre `String(valor)`). Nunca
    // passar o number direto aqui, senão a peça encolhe 10x silenciosamente.
    patch.dimensions = {
      larguraMm: parseDimensionLengthMm(String(input.customDimensions.larguraCm)) ?? 0,
      alturaMm: parseDimensionLengthMm(String(input.customDimensions.alturaCm)) ?? 0,
      profundidadeMm:
        input.customDimensions.profundidadeCm != null
          ? parseDimensionLengthMm(String(input.customDimensions.profundidadeCm))
          : null,
    };
  }

  // Fase 3.6D — só grava quando a resolução teve sucesso (matKey real
  // encontrado) — nunca sobrescreve um materialId já confirmado com
  // `null` quando o texto desta vez não bateu com nenhum material.
  if (input.materialResolution?.materialIdResolvido) {
    patch.materialId = input.materialResolution.materialIdResolvido;
  }

  // Default herdado do grupo — só quando o cliente ainda não informou
  // nenhuma espessura NEM NESTA CHAMADA NEM ANTES (nunca sobrescreve um
  // valor já confirmado pelo cliente: source=CUSTOMER sempre vence
  // source=CATALOG_GROUP — Fase 3.6D: `patch.thicknessMm` já setado acima
  // pelo sinal `espessura` desta própria chamada conta como CUSTOMER).
  if (input.espessuraPadraoMmDoGrupo && !input.thicknessMmAtual && patch.thicknessMm === undefined) {
    patch.thicknessMm = input.espessuraPadraoMmDoGrupo;
  }

  return patch;
}
