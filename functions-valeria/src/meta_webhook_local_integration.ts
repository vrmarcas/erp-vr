/**
 * meta_webhook_local_integration.ts — Fase 3.7C (2026-10-22), reescrita
 * na Fase 3.7D (2026-10-22) para usar o ORQUESTRADOR REAL da Valéria
 * (`ValeriaLlmBrain` + `executeTool`, meta_brain_llm.ts/meta_brain_tools.ts)
 * em vez de um extrator de texto isolado por fora dele.
 *
 * NUNCA o webhook publicado (`meta_webhook.ts`, que continua intocado:
 * `NoOpBrain`, grava só em `valeria_meta_homolog_*`, nunca chama nenhum
 * módulo deste arquivo). Este é um SEGUNDO ponto de entrada, exclusivo
 * de testes locais, nunca registrado em `index.ts`/`firebase.json`.
 *
 * DIFERENÇA REAL ENTRE OS DOIS PIPELINES (auditoria da Fase 3.7D, seção
 * 2 do pedido):
 *  - `meta_webhook.ts`: assinatura → kill switch → parse → dedupe →
 *    allowlist → `persistInboundHomolog` (coleção ISOLADA de
 *    homologação) → `NoOpBrain` (lê `getRecentHomologMessages`, a MESMA
 *    coleção isolada) → nunca alcança envio.
 *  - Este módulo: assinatura → parse → dedupe (MESMOS módulos
 *    `meta_signature.ts`/`meta_event_parser.ts`/`meta_idempotency.ts`) →
 *    `resolveOrCreateIdentity` (atendimento REAL) →
 *    `recordInboundMessageOnRealAtendimento` → `ValeriaLlmBrain` real,
 *    mas com HISTÓRICO lido do atendimento REAL (nunca da coleção
 *    isolada) e ferramentas executadas por `executeTool`
 *    (`meta_brain_tools.ts`, os MESMOS deps reais que qualquer chamador
 *    de produção usaria) → `recordOutboundMessageOnRealAtendimento`.
 *
 * Os dois pipelines NUNCA compartilhavam `meta_identity_bridge.ts`/
 * `meta_human_control.ts`/`technical_briefing_store.ts` antes desta
 * fase — o "terceiro pipeline" que a Fase 3.7D pediu para EVITAR seria
 * reimplementar de novo a leitura de histórico/gate humano/persistência
 * de mensagens; em vez disso, `meta_brain_llm.ts::ValeriaLlmBrain`
 * ganhou 3 dependências OPCIONAIS (`historyLoader`/`finalSendAuthorizer`/
 * `briefingEventSeqAllocator`, todas `undefined` por padrão — o webhook
 * publicado nunca as define, comportamento idêntico ao de antes desta
 * fase) que este módulo preenche com as implementações REAIS.
 *
 * FAIL-CLOSED: `assertLocalIntegrationAuthorizedEnvironment()` no topo
 * do único ponto de entrada HTTP (Implantação Controlada, Etapa 5B,
 * 2026-10-23) — ACHADO REAL da Etapa 5A: `assertLocalIntegrationEmulatorOnly()`
 * (mantida abaixo, intacta, com seu teste próprio) exigia SEMPRE
 * `FIRESTORE_EMULATOR_HOST`, mesmo quando o CHAMADOR (`ciaSimularMensagemValeria`,
 * em `cia_local_simulation.ts`) já tinha passado por
 * `assertSimulacaoCentralAutorizada` (que autoriza tanto o emulador local
 * QUANTO o projeto de homologação interna real, `erp-vrmarcas-cia-interna`)
 * — ou seja, esta função interna era MAIS restritiva que a guarda externa
 * que já a protege, e bloquearia a simulação publicada no projeto real
 * mesmo com Master autenticado e ambiente corretamente autorizado.
 * `assertLocalIntegrationAuthorizedEnvironment()` delega para a MESMA
 * `assertSimulacaoCentralAutorizada` (`environment_guard.ts`) — nunca uma
 * terceira guarda nova, nunca mais permissiva que a já auditada/testada
 * (71+ cenários no Emulator) — só alinha as duas camadas. Continua
 * bloqueando: qualquer projeto GCP que não seja o emulador `demo-*` nem
 * exatamente `erp-vrmarcas-cia-interna`; nunca autoriza OpenAI real
 * (checagem separada em `cia_local_simulation.ts`), nunca a Graph API
 * (este arquivo nunca a chama, ver "ENVIO EXTERNO" abaixo), nunca
 * `meta_webhook.ts` (arquivo totalmente separado, intocado).
 *
 * CLIENTE LLM ROTEIRIZADO (seção 3 do pedido): `ScriptedLlmToolCallingClient`
 * implementa `LlmToolCallingClient` (a MESMA interface que um provedor
 * OpenAI/Anthropic real implementaria) com respostas determinísticas —
 * NUNCA a OpenAI real. As FERRAMENTAS que ele "decide" chamar
 * (`atualizar_qualificacao`) são executadas por `executeTool` REAL — o
 * mesmo caminho que um LLM de verdade percorreria.
 *
 * ENVIO EXTERNO: este arquivo nunca importa `meta_message_sender.ts`.
 * `markOutboundMessageDeliveryStatus` só marca "sent" no Firestore —
 * nenhuma chamada HTTP real em nenhum caminho.
 */
import type { Response as FnResponse } from "express";
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
type FnRequest = functions.https.Request;

import { assertSimulacaoCentralAutorizada } from "./environment_guard";
import { verifyMetaSignature } from "./meta_signature";
import { parseMetaWebhookPayload } from "./meta_event_parser";
import { reserveInboundEvent, releaseInboundEventReservation } from "./meta_idempotency";
import type { MetaCanonicalEvent, MetaInboundMessage } from "./meta_types";
import {
  atendimentoIdForMeta,
  resolveOrCreateIdentity,
  recordInboundMessageOnRealAtendimento,
  recordOutboundMessageOnRealAtendimento,
  ATENDIMENTOS_COL,
  MENSAGENS_SUBCOL,
} from "./meta_identity_bridge";
import { computeEffectiveControlMode, authorizeAutomaticSend, authorizeAndFinalizeAutomaticSend } from "./meta_human_control";
import { buildTrustedExecutionContext, resolveOrganizationIdForPhoneNumber } from "./meta_brain_execution_context";
import { ValeriaLlmBrain, DEFAULT_BRAIN_LIMITS } from "./meta_brain_llm";
import { executeTool } from "./meta_brain_tools";
import type { LlmChatRequest, LlmChatResult, LlmMessage, LlmToolCallingClient } from "./llm_tool_calling_client";
import type { TechnicalBriefing } from "./technical_briefing";
import { allocateBriefingEventSeq } from "./technical_briefing_store";
import { assertRealCallPreconditions, RECOMMENDED_MODEL } from "./local_shadow_harness";
import { OpenAiToolCallingClient } from "./llm_provider_openai";
import { CostGuardedLlmClient, MULTI_TURN_TEST_COST_GUARD_LIMITS, newCostGuardSessionState, type CostGuardSessionState } from "./meta_brain_cost_guard";
import { detectHumanHandoff } from "./handoff_detector";
import { executeToolInShadowMode } from "./meta_brain_shadow_tools";

/**
 * Guard HISTÓRICO (Fase 3.7C) — mantido INTACTO, nunca removido, porque
 * `meta_webhook_local_integration_firestore_emulator.test.ts` prova
 * explicitamente este comportamento EXATO (lança sem
 * FIRESTORE_EMULATOR_HOST, independente de qualquer projectId). Não é
 * mais o guard usado no ponto de entrada HTTP (ver
 * `assertLocalIntegrationAuthorizedEnvironment` abaixo) — continua
 * exportado só para esse teste e para qualquer script local que queira
 * uma checagem estritamente emulador-only.
 */
export function assertLocalIntegrationEmulatorOnly(): void {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error(
      "[meta_webhook_local_integration] RECUSADO — este adaptador só roda contra o Firestore Emulator (FIRESTORE_EMULATOR_HOST ausente). Nunca em produção real."
    );
  }
}

/**
 * Guard REAL do ponto de entrada HTTP (Etapa 5B, 2026-10-23) — substitui
 * `assertLocalIntegrationEmulatorOnly()` nesse único call site. Delega
 * para `assertSimulacaoCentralAutorizada` (`environment_guard.ts`), a
 * MESMA guarda que `ciaSimularMensagemValeria`/`ciaExecutarCasoRegressaoLocal`
 * já exigem antes de chegar aqui — autoriza só o Firestore Emulator
 * (`demo-*` + `FIRESTORE_EMULATOR_HOST`) OU o projeto de homologação
 * interna exato (`erp-vrmarcas-cia-interna`/seu gêmeo `demo-`). Nunca uma
 * terceira guarda nova, nunca produção, nunca "qualquer projeto não-prod".
 */
export function assertLocalIntegrationAuthorizedEnvironment(operation: string): void {
  assertSimulacaoCentralAutorizada(operation);
}

// ── Cliente LLM roteirizado (seção 3 do pedido) ─────────────────────────────
// NUNCA o NLU real — um extrator de texto por regex, deliberadamente
// simples, que decide os ARGUMENTOS de uma chamada real da ferramenta
// `atualizar_qualificacao`. Quem VALIDA/EXECUTA esses argumentos é
// sempre `executeTool` (meta_brain_tools.ts), nunca este módulo.

/**
 * Etapa 7K (2026-10-26) — "caixa de 80 × 50 × 30 cm" (achado real, formato
 * #10 da auditoria) usa o sinal Unicode de multiplicação "×", nunca
 * reconhecido pelo "x" ASCII literal original. `[x×]` cobre as duas
 * grafias, sem mudar nenhum outro comportamento (continua exigindo
 * literalmente três números + "cm" ao final, prioridade inalterada).
 */
const RE_DIMENSOES = /(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*cm/i;
/**
 * Achado real da Etapa 5AC (2026-10-23) — "80 cm de largura por 50 cm de
 * altura" (linguagem natural, sem o literal "NxNxN cm") nunca batia com
 * `RE_DIMENSOES`, deixando largura/altura sempre não reconhecidas mesmo
 * quando o cliente as informava claramente. Três padrões independentes
 * (cada eixo detectado separadamente, em QUALQUER ordem na frase) — só
 * um complemento a `RE_DIMENSOES` (que continua tentada primeiro e tem
 * prioridade, nunca removida/alterada), nunca o motor de produção
 * (`technical_briefing.ts`/NLU real) — exclusivo deste mock roteirizado,
 * só para permitir homologar o cenário com texto livre.
 */
const RE_LARGURA_NATURAL = /(\d+(?:[.,]\d+)?)\s*cm\s*de\s*largura/i;
const RE_ALTURA_NATURAL = /(\d+(?:[.,]\d+)?)\s*cm\s*de\s*altura/i;
const RE_PROFUNDIDADE_NATURAL = /(\d+(?:[.,]\d+)?)\s*cm\s*de\s*(?:profundidade|comprimento)/i;
/**
 * Achado real da Etapa 6G (2026-10-26) — auditoria do caso de regressão
 * real "repetiu_pergunta": "Uma placa de acrílico com 35 x 40 cm" (só
 * DOIS números, sem profundidade) nunca batia com `RE_DIMENSOES`
 * (exige literalmente três) nem com os padrões de linguagem natural
 * acima (exige "cm de largura"/"cm de altura" por extenso) — o mock
 * nunca registrava a medida e repetia a pergunta genérica, exatamente o
 * sintoma relatado. Terceiro fallback, tentado só quando os dois
 * anteriores não baterem — nunca reduz a prioridade do literal de três
 * números nem da linguagem natural, só cobre o formato "NxN cm"
 * (largura x altura, sem profundidade).
 */
const RE_DIMENSOES_2D = /(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*cm/i;
/**
 * Etapa 7K (2026-10-26) — achado real (auditoria da Central, Achado 1):
 * "80 cm por 50 cm" (achado 1, formato #2) e variações com unidade
 * independente por eixo — "0,8 m por 0,5 m" (#7, metros, conversão
 * m→cm), "800 mm por 500 mm" (#8, milímetros, conversão mm→cm, nunca
 * convertendo de novo para mm depois — ver `converterParaCm`) e
 * "80 cm por 50 cm, espessura 3 mm" (#9, dimensão e espessura na mesma
 * frase) — NUNCA batiam com `RE_DIMENSOES_2D` (que exige literalmente
 * "x"/"×" como separador, nunca a palavra "por"). Só tentado depois de
 * `RE_DIMENSOES`, da linguagem natural ("cm de largura"/"cm de altura")
 * E de `RE_DIMENSOES_2D` — nunca reduz a prioridade deles.
 *
 * Cada eixo exige sua PRÓPRIA unidade explícita (cm/mm/m) — "80 por 50
 * cm" (formato #3, unidade só no segundo número) é DELIBERADAMENTE não
 * reconhecido por este padrão: sem a unidade do primeiro número, não há
 * como confirmar com segurança que os dois eixos usam a mesma escala
 * (poderia ser erro de digitação, poderia ser outra unidade) — pedir
 * esclarecimento é o comportamento correto aqui, nunca adivinhar (ver
 * relatório da Etapa 7K, item 5, para a justificativa completa).
 */
const RE_DIMENSOES_2D_POR = /(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\s*(?:por|[x×])\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i;
/** Etapa 7K — converte um valor+unidade (cm/mm/m) para CM, a unidade interna de `ExtractedSignals.dimensoesCm` (ver `RE_LARGURA_NATURAL` etc., todas já em cm). Nunca aplica fator de conversão duas vezes — sempre a partir do valor cru lido do texto, nunca de um valor já convertido. */
function converterParaCm(valor: number, unidade: string): number {
  const u = unidade.toLowerCase();
  if (u === "mm") return valor / 10;
  if (u === "m") return valor * 100;
  return valor; // "cm" — já na unidade interna.
}
// Mock determinístico — NUNCA o NLU real: reconhece dígitos E os
// numerais por extenso mais comuns em pedidos (1-10), já que mensagens
// reais de cliente dizem "três caixas", nunca só "3 caixas".
const NUMERO_POR_EXTENSO: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, "três": 3, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
};
const RE_QUANTIDADE = /(\d+|um|uma|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez)\s*(caixas?|unidades?|pe[çc]as?|trof[eé]us?)/i;
const RE_ESPESSURA = /(\d+(?:[.,]\d+)?)\s*mm/i;
const RE_SEM_TAMPA = /sem\s+tampa/i;
const RE_COM_TAMPA = /\bcom\s+tampa\b/i;
const RE_MATERIAL_TEXTO = /(acr[íi]lico(?:\s+\w+)?|mdf|acm)/i;
const RE_CHAME_DE = /\b(?:me\s+chame\s+de|pode\s+me\s+chamar\s+de|meu\s+nome\s+[ée]|sou\s+a|sou\s+o)\s+([A-ZÀ-Ü][a-zà-ü]+)/i;
/** Fase 3.7K, seção 7 — "queria adesivo personalizado também" (cenário Fernanda) precisa virar `itensAdicionaisSolicitados`, que `custom_briefing_patch.ts` já sabe redirecionar para o booleano `adesivo` (alias, Fase 3.7F). Nunca o NLU real — só reconhece a palavra, igual às demais classes deste mock. */
const RE_ADESIVO = /adesivo/i;

interface ExtractedSignals {
  categoriaComercial: "caixa" | "trofeu" | "placa" | null;
  dimensoesCm: { larguraCm: number; alturaCm: number; profundidadeCm: number | null } | null;
  quantity: number | null;
  thicknessMm: number | null;
  temTampa: boolean | null;
  materialTexto: string | null;
  clientStatedFirstName: string | null;
  itensAdicionaisSolicitados: string[] | null;
  /**
   * Etapa 7E (2026-10-26) — true SÓ quando o texto contém uma frase de
   * substituição EXPLÍCITA de produto ("na verdade, prefiro/quero",
   * "muda(r)/troca(r) para", "mudei de ideia", "esquece, quero") — nunca
   * para uma simples menção comparativa, desejo de um segundo produto,
   * ou correção de MEDIDA (ex.: "na verdade são 90cm de largura" nunca
   * bate, porque não tem "prefiro"/"quero" logo depois de "na verdade").
   * Sinal roteirizado equivalente ao que um LLM real reportaria via
   * `customerExplicitlyRequestsProductChange` — nunca decide sozinho se
   * a troca é válida, só reporta a frase observável.
   */
  explicitProductChangeRequested: boolean;
}

/**
 * Etapa 7E — ver `ExtractedSignals.explicitProductChangeRequested`.
 * "na verdade" sozinho (sem "prefiro"/"quero" logo depois) nunca casa —
 * é o padrão já usado para CORRIGIR uma medida (ex.: "na verdade são
 * 90cm"), nunca para trocar de produto; os dois nunca podem ser
 * confundidos pelo mesmo regex.
 *
 * Etapa 7F, achado real: "troque por"/"troca por" (bem mais natural em
 * português que "troca para") nunca batia — qualquer frase de troca
 * explícita com "por" em vez de "para" caía silenciosamente no caminho
 * ambíguo/de esclarecimento. Segundo achado, descoberto testando o
 * primeiro: `troc\w*` nunca casava com "troque"/"trocou" — o verbo
 * "trocar" alterna a grafia do radical em português ("troc-" antes de
 * a/o/u, "troqu-" antes de e/i, para preservar o som) — `tro(?:c|qu)\w*`
 * cobre as duas grafias reais do radical, nunca uma lista fixa de
 * conjugações (mais frágil a variações não previstas).
 */
const RE_TROCA_EXPLICITA_DE_PRODUTO = /\bna verdade,?\s*(prefiro|quero)\b|\bmuda[r]?\s+para\b|\btro(?:c|qu)\w*\s+(para|por)\b|\bmudei de ideia\b|\besquece,?\s*quero\b/i;

/** NUNCA o NLU real — ver header do arquivo. Só reconhece um subconjunto mínimo de sinais de texto livre. */
export function extractScriptedSignals(text: string | null): ExtractedSignals {
  const out: ExtractedSignals = {
    categoriaComercial: null, dimensoesCm: null, quantity: null, thicknessMm: null,
    temTampa: null, materialTexto: null, clientStatedFirstName: null, itensAdicionaisSolicitados: null,
    explicitProductChangeRequested: false,
  };
  if (!text) return out;

  // Etapa 7K — trecho da dimensão já reconhecida é removido do texto
  // ANTES de rodar `RE_ESPESSURA`, só quando o padrão usado permite
  // unidade "mm" por eixo (`RE_DIMENSOES_2D_POR`) — único caso em que um
  // número de dimensão poderia colidir com a extração de espessura (ex.:
  // "800 mm por 500 mm" sem nenhuma espessura mencionada não pode deixar
  // "800" vazar como `thicknessMm`). Nos demais padrões a unidade é
  // sempre "cm" literal, sem ambiguidade com espessura (que é sempre mm).
  let textoParaEspessura = text;

  const dims = text.match(RE_DIMENSOES);
  if (dims) {
    out.dimensoesCm = {
      larguraCm: parseFloat(dims[1].replace(",", ".")),
      alturaCm: parseFloat(dims[2].replace(",", ".")),
      profundidadeCm: parseFloat(dims[3].replace(",", ".")),
    };
  } else {
    // Linguagem natural ("80 cm de largura por 50 cm de altura") — só
    // tentada quando o literal "NxNxN cm" não bateu (prioridade
    // inalterada). Largura+altura são exigidas JUNTAS (mesmo critério de
    // `customDimensions` em meta_brain_tools.ts: as duas são obrigatórias
    // quando o objeto é informado) — profundidade é sempre opcional.
    const largura = text.match(RE_LARGURA_NATURAL);
    const altura = text.match(RE_ALTURA_NATURAL);
    if (largura && altura) {
      const profundidade = text.match(RE_PROFUNDIDADE_NATURAL);
      out.dimensoesCm = {
        larguraCm: parseFloat(largura[1].replace(",", ".")),
        alturaCm: parseFloat(altura[1].replace(",", ".")),
        profundidadeCm: profundidade ? parseFloat(profundidade[1].replace(",", ".")) : null,
      };
    } else {
      // "35 x 40 cm" (dois números, sem profundidade) — só tentado
      // depois do literal de três números E da linguagem natural, nunca
      // antes. `RE_DIMENSOES_2D` é propositalmente mais permissivo
      // ("NxN cm"), então só é aplicado aqui, por último.
      const dims2d = text.match(RE_DIMENSOES_2D);
      if (dims2d) {
        out.dimensoesCm = {
          larguraCm: parseFloat(dims2d[1].replace(",", ".")),
          alturaCm: parseFloat(dims2d[2].replace(",", ".")),
          profundidadeCm: null,
        };
      } else {
        // Etapa 7K — "80 cm por 50 cm"/"0,8 m por 0,5 m"/"800 mm por 500
        // mm" (achado 1 + formatos #2/#7/#8/#9) — só tentado depois de
        // todos os anteriores falharem, nunca reduz a prioridade deles.
        const dims2dPor = text.match(RE_DIMENSOES_2D_POR);
        if (dims2dPor) {
          out.dimensoesCm = {
            larguraCm: converterParaCm(parseFloat(dims2dPor[1].replace(",", ".")), dims2dPor[2]),
            alturaCm: converterParaCm(parseFloat(dims2dPor[3].replace(",", ".")), dims2dPor[4]),
            profundidadeCm: null,
          };
          textoParaEspessura = text.replace(dims2dPor[0], "");
        }
      }
    }
  }
  const qtd = text.match(RE_QUANTIDADE);
  if (qtd) {
    const bruto = qtd[1].toLowerCase();
    out.quantity = /^\d+$/.test(bruto) ? parseInt(bruto, 10) : NUMERO_POR_EXTENSO[bruto] ?? null;
  }
  const esp = textoParaEspessura.match(RE_ESPESSURA);
  if (esp) out.thicknessMm = parseFloat(esp[1].replace(",", "."));
  if (RE_SEM_TAMPA.test(text)) out.temTampa = false;
  else if (RE_COM_TAMPA.test(text)) out.temTampa = true;
  if (/trof[eé]u/i.test(text)) out.categoriaComercial = "trofeu";
  else if (/caixa/i.test(text)) out.categoriaComercial = "caixa";
  else if (/placa/i.test(text)) out.categoriaComercial = "placa";
  const materialMatch = text.match(RE_MATERIAL_TEXTO);
  if (materialMatch) out.materialTexto = materialMatch[1];
  const nomeMatch = text.match(RE_CHAME_DE);
  if (nomeMatch) out.clientStatedFirstName = nomeMatch[1];
  if (RE_ADESIVO.test(text)) out.itensAdicionaisSolicitados = ["adesivo personalizado"];
  // Etapa 7E — só tem efeito quando a mensagem TAMBÉM reconhece uma
  // categoria nova (`out.categoriaComercial`); sem categoria reconhecida,
  // não há "para qual produto" trocar — fica false, nunca inventado.
  if (out.categoriaComercial && RE_TROCA_EXPLICITA_DE_PRODUTO.test(text)) out.explicitProductChangeRequested = true;

  return out;
}

function hasAnySignal(s: ExtractedSignals): boolean {
  return (
    s.categoriaComercial !== null || s.dimensoesCm !== null || s.quantity !== null || s.thicknessMm !== null ||
    s.temTampa !== null || s.materialTexto !== null || s.clientStatedFirstName !== null || s.itensAdicionaisSolicitados !== null
  );
}

/**
 * Etapa 7K (2026-10-26) — achado real (Achado 3 da auditoria da
 * Central): `respostaFinalComProximaPergunta` usava `hasAnySignal` para
 * decidir se concatenava o eco de `resumoDeTexto` antes da pergunta
 * específica do próximo campo — mas `categoriaComercial` (e
 * `explicitProductChangeRequested`) contam para `hasAnySignal`, embora
 * `resumoDeTexto` nunca produza nenhum texto a partir deles (só
 * quantity/dimensoesCm/thicknessMm/temTampa/itensAdicionaisSolicitados
 * geram `partes`). Resultado: numa troca explícita de produto SEM
 * nenhum dado técnico novo (ex.: "Troque por outra placa, de um modelo
 * diferente. Ainda não sei as medidas nem a quantidade."), o eco caía
 * no fallback genérico ("Certo, pode me dar mais detalhes?") e esse
 * fallback era concatenado ANTES da pergunta específica do próximo
 * campo — duas frases, a primeira redundante. Esta função espelha
 * exatamente os mesmos campos que `resumoDeTexto` de fato usa para
 * montar `partes` (nunca categoriaComercial/clientStatedFirstName
 * sozinhos, que têm seus próprios tratamentos) — decide só se o eco
 * tem conteúdo técnico real a mostrar, nunca reescreve `resumoDeTexto`.
 */
function temConteudoTecnicoNoEco(s: ExtractedSignals): boolean {
  return s.quantity !== null || s.dimensoesCm !== null || s.thicknessMm !== null || s.temTampa !== null || !!s.itensAdicionaisSolicitados?.length;
}

function buildAtualizarQualificacaoArgs(s: ExtractedSignals): Record<string, unknown> {
  const categoria = s.categoriaComercial === "trofeu" ? "trofeus" : s.categoriaComercial === "placa" ? "placas" : s.categoriaComercial === "caixa" ? "caixas" : null;
  const categoryQualificationSignals: Record<string, unknown> = {};
  if (s.temTampa !== null) categoryQualificationSignals.temTampa = s.temTampa;
  if (s.materialTexto) categoryQualificationSignals.materialTexto = s.materialTexto;
  if (s.thicknessMm !== null) categoryQualificationSignals.espessura = s.thicknessMm;
  if (s.itensAdicionaisSolicitados) categoryQualificationSignals.itensAdicionaisSolicitados = s.itensAdicionaisSolicitados;

  return {
    categoria,
    explicitSkuOrProductId: null,
    groupNameOrAlias: null,
    quantity: s.quantity,
    customDimensions: s.dimensoesCm,
    // Mock SIMPLIFICADO, deliberadamente conservador: só força
    // personalizado quando reconhece uma categoria nesta mensagem —
    // nunca decide sozinho fora disso (nunca o LLM real decidiria por
    // regex; esta é só a aproximação determinística desta fase).
    customerExplicitlyRequestsCustom: categoria !== null,
    customerExplicitlyRequestsCatalogInstead: false,
    customerExplicitlyRequestsProductChange: s.explicitProductChangeRequested,
    categoryQualificationSignals: Object.keys(categoryQualificationSignals).length ? categoryQualificationSignals : null,
    clientStatedFirstName: s.clientStatedFirstName,
  };
}

function resumoDeTexto(s: ExtractedSignals): string {
  if (s.clientStatedFirstName && !hasAnySignal({ ...s, clientStatedFirstName: null })) {
    return `Prazer, ${s.clientStatedFirstName}! Como posso te ajudar?`;
  }
  const partes: string[] = [];
  if (s.quantity) partes.push(`${s.quantity}x`);
  if (s.dimensoesCm) {
    partes.push(
      s.dimensoesCm.profundidadeCm !== null
        ? `${s.dimensoesCm.larguraCm}x${s.dimensoesCm.alturaCm}x${s.dimensoesCm.profundidadeCm}cm`
        : `${s.dimensoesCm.larguraCm}x${s.dimensoesCm.alturaCm}cm`
    );
  }
  if (s.thicknessMm) partes.push(`${s.thicknessMm}mm`);
  if (s.temTampa === false) partes.push("sem tampa");
  else if (s.temTampa === true) partes.push("com tampa");
  if (s.itensAdicionaisSolicitados?.length) partes.push(s.itensAdicionaisSolicitados.join(", "));
  const base = partes.length ? `Anotado: ${partes.join(", ")}.` : "Certo, pode me dar mais detalhes?";
  return s.clientStatedFirstName ? `${base} Prazer, ${s.clientStatedFirstName}!` : base;
}

/**
 * Achado real da Etapa 7D (2026-10-26): `resumoDeTexto` só ecoa os
 * sinais extraídos da ÚLTIMA mensagem do cliente — nunca o que o motor
 * REAL já sabe que está pendente (`nextAction`/`questionContext`,
 * computados por `qualification_engine.ts::computeNextAction` a partir
 * de `technicalNextField = computeQualificationGaps(...).nextField`,
 * ver `meta_brain_tools.ts:942`). Esse `nextAction` JÁ chega ao LLM real
 * — vai dentro do resultado JSON da chamada de `atualizar_qualificacao`,
 * na mensagem `{role:"tool", text: JSON.stringify(toolResult)}` que
 * `meta_brain_llm.ts` empilha (function-result, nunca o prompt de
 * sistema) — um LLM real instruído a usar esse campo nunca repergunta um
 * campo já confirmado, porque `nextField`/`nextAction` são computados
 * sobre o ESTADO ACUMULADO real (`confirmedFields`), nunca sobre a
 * mensagem isolada. O MOCK, porém, nunca lia esse campo — por isso
 * caía sempre numa de duas frases fixas quando a mensagem atual não
 * tinha sinal nenhum, mesmo com campos já confirmados.
 *
 * Correção MÍNIMA, exclusiva deste cliente de teste roteirizado (NUNCA
 * o prompt real do LLM de produção, que não foi tocado): lê o
 * `nextAction` da ÚLTIMA mensagem `role:"tool"` (resultado de
 * `atualizar_qualificacao`) e formula a pergunta correspondente a partir
 * de uma tabela fixa e pequena — nunca um texto livre inventado, nunca
 * mais do que traduzir o enum já computado pelo motor real. Nunca lê
 * nem decide por conta própria quais campos já foram confirmados — isso
 * continua 100% de `computeQualificationGaps`/`confirmed_field_guard.ts`.
 */
const MOCK_NEXT_ACTION_QUESTIONS: Partial<Record<string, string>> = {
  ASK_WALL_SPACE: "Pode me passar a largura e a altura (em cm)?",
  ASK_SIZE: "Pode me passar as medidas (em cm)?",
  ASK_PURPOSE: "Qual vai ser a finalidade de uso?",
  ASK_THICKNESS: "Qual espessura você precisa (em mm)? Se não souber, posso te orientar.",
  ASK_MATERIAL: "Qual material você prefere?",
  ASK_LID: "Vai precisar de tampa?",
  ASK_LID_MODEL: "Qual modelo de tampa você prefere?",
  ASK_REFERENCE_MODEL: "Você já tem um modelo ou referência?",
  ASK_FOR_ART_FILE: "Pode me enviar o arquivo da arte?",
  CONFIRM_FILE_IS_PRODUCTION_READY: "O arquivo que você tem já está pronto para produção ou é só uma referência?",
  OFFER_REFERENCE_CATALOG: "Posso te mostrar nosso catálogo de referências?",
  ASK_HAS_ART: "Você já tem uma arte pronta?",
  ASK_ART_OR_CONTENT: "O que você gostaria de colocar na peça?",
  ASK_TROFEU_SIZE: "Qual o tamanho/porte desejado?",
  ASK_QUANTITY: "Quantas unidades você precisa?",
  ASK_MODEL: "Qual modelo você tem em mente?",
  CONFIRM_CATALOG_OPTION: "Posso confirmar essa opção para você?",
};
/**
 * Estados em que o motor real já não tem mais pergunta técnica pendente
 * — nunca um preço/desconto é mencionado aqui (o LLM real também nunca
 * verbaliza valor, ver qualification_engine.ts); só um reconhecimento
 * seguro e genérico, igual para todos esses estados.
 */
const MOCK_NEXT_ACTION_SEM_PERGUNTA = new Set([
  "READY_FOR_QUOTE_REVIEW",
  "REQUEST_QUOTE_REVIEW",
  "CUSTOM_QUOTE_DRAFT_PENDING_REVIEW",
  "CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED",
  "CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW",
  "REQUEST_PRODUCT_MAPPING_REVIEW",
  "ESCALATE_UNSUPPORTED",
]);

/**
 * Lê `nextAction`/`productCategoryConflict` do resultado (JSON) da
 * ÚLTIMA mensagem `role:"tool"` cujo conteúdo é de fato o output de
 * `atualizar_qualificacao` (nunca de `transferir_para_humano`, que não
 * tem esses campos). `null` em qualquer caso que não seja exatamente
 * esse formato — nunca lança, nunca inventa um valor a partir de outra
 * coisa. (Etapa 7D: só `nextAction`; Etapa 7E: generalizada para também
 * expor `productCategoryConflict`.)
 */
function readLastAtualizarQualificacaoOutput(messages: LlmMessage[]): { nextAction?: string; productCategoryConflict?: { categoriaAtual: string; categoriaSolicitada: string } | null } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== "tool") continue;
    try {
      const parsed = JSON.parse(messages[i].text ?? "null") as {
        ok?: boolean;
        data?: { nextAction?: unknown; productCategoryConflict?: { categoriaAtual: string; categoriaSolicitada: string } | null };
      };
      if (parsed?.ok && parsed.data) {
        return {
          nextAction: typeof parsed.data.nextAction === "string" ? parsed.data.nextAction : undefined,
          productCategoryConflict: parsed.data.productCategoryConflict ?? null,
        };
      }
    } catch {
      /* mensagem de ferramenta sem JSON válido (ex.: transferir_para_humano, ou erro) — nunca tratado como resultado de atualizar_qualificacao. */
    }
    return null; // só olha a ÚLTIMA mensagem "tool" — nunca varre o histórico inteiro atrás de um resultado antigo.
  }
  return null;
}

const CATEGORIA_COMERCIAL_PT: Record<string, string> = { placa: "placa", caixa: "caixa", trofeu: "troféu" };

/**
 * Etapa 7E — mensagem de esclarecimento quando `atualizar_qualificacao`
 * sinalizou `productCategoryConflict` (categoria desta mensagem diverge
 * da já confirmada, sem pedido explícito de troca) — NUNCA decide
 * sozinho qual produto o cliente quer, só pergunta. Cobre também o caso
 * de "dois produtos" (seção 3 do pedido): o sistema atual não suporta
 * orçamento multi-item (um único `TechnicalBriefing`/`categoriaComercial`
 * por atendimento, confirmado em `technical_briefing.ts`) — nunca
 * inventa suporte; só pede ao cliente para confirmar qual produto seguir
 * primeiro.
 */
function mensagemDeEsclarecimentoDeProduto(conflito: { categoriaAtual: string; categoriaSolicitada: string }): string {
  const atual = CATEGORIA_COMERCIAL_PT[conflito.categoriaAtual] ?? conflito.categoriaAtual;
  const nova = CATEGORIA_COMERCIAL_PT[conflito.categoriaSolicitada] ?? conflito.categoriaSolicitada;
  return `Só para confirmar: você quer trocar o pedido de ${atual} para ${nova}, ou são dois produtos diferentes? Hoje consigo seguir só um pedido por vez — me diga qual prefere continuar primeiro.`;
}

/**
 * Monta a resposta final do turno combinando o reconhecimento do que foi
 * entendido NESTA mensagem (`resumoDeTexto`, inalterado) com a pergunta
 * do PRÓXIMO campo realmente pendente segundo o motor real — nunca mais
 * a frase genérica fixa quando há `nextAction` disponível. Mantém o
 * fallback antigo (`resumoDeTexto` sozinho) quando `nextAction` não
 * puder ser lido — nunca quebra o comportamento já testado.
 */
function respostaFinalComProximaPergunta(signals: ExtractedSignals, messages: LlmMessage[]): string {
  const ultimoResultado = readLastAtualizarQualificacaoOutput(messages);
  if (ultimoResultado?.productCategoryConflict) {
    // Etapa 7E — conflito de categoria sinalizado pelo motor real: nunca
    // decide sozinho, nunca mistura o eco de dados técnicos (que, neste
    // caso, NUNCA foram aplicados pelo backend) — só pede esclarecimento.
    return mensagemDeEsclarecimentoDeProduto(ultimoResultado.productCategoryConflict);
  }
  const eco = resumoDeTexto(signals);
  const nextAction = ultimoResultado?.nextAction ?? null;
  if (!nextAction) return eco; // sem dado do motor real — mesmo comportamento de antes (fail-safe).
  // Etapa 7K — `temConteudoTecnicoNoEco`, não `hasAnySignal`: um sinal de
  // categoria/troca de produto sem nenhum dado técnico novo nunca produz
  // texto em `resumoDeTexto` (cai no fallback genérico "Certo, pode me
  // dar mais detalhes?") — concatenar esse fallback antes da pergunta
  // específica só duplicaria a mesma intenção em duas frases (Achado 3).
  if (MOCK_NEXT_ACTION_SEM_PERGUNTA.has(nextAction)) {
    return temConteudoTecnicoNoEco(signals) ? `${eco} Já tenho tudo que preciso — nossa equipe vai confirmar os detalhes.` : "Já tenho tudo que preciso — nossa equipe vai confirmar os detalhes.";
  }
  const pergunta = MOCK_NEXT_ACTION_QUESTIONS[nextAction];
  if (!pergunta) return eco; // nextAction sem pergunta mapeada (ex.: CONTINUE_CUSTOM_TECHNICAL_BRIEFING genérico) — nunca inventa texto, cai no eco de antes.
  // Nunca repete a mesma pergunta duas vezes seguidas por acaso: se o eco
  // já é só o fallback genérico (nada foi entendido nesta mensagem, ou só
  // categoria/troca de produto sem dado técnico novo — Etapa 7K), a
  // pergunta específica substitui, nunca se soma a ela.
  return temConteudoTecnicoNoEco(signals) ? `${eco} ${pergunta}` : pergunta;
}

function lastRole(messages: LlmMessage[]): LlmMessage["role"] | null {
  return messages.length ? messages[messages.length - 1].role : null;
}

function lastUserText(messages: LlmMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return messages[i].text;
  }
  return null;
}

function baseChatResult(request: LlmChatRequest, partial: Partial<LlmChatResult>): LlmChatResult {
  return {
    ok: true, text: null, toolCalls: [], usage: { inputTokens: 8, outputTokens: 8 },
    model: request.model, latencyMs: 1, errorCode: null, errorMessage: null, finishReason: "stop",
    ...partial,
  };
}

/**
 * NUNCA a OpenAI real — ver header do arquivo.
 *
 * Achado real da Etapa 5AB (2026-10-23): esta versão original só decidia
 * chamar `atualizar_qualificacao` — nunca `transferir_para_humano`, mesmo
 * quando o texto do cliente pedia explicitamente um atendente humano
 * ("quero falar com um atendente humano"). `handoff_detector.ts::detectHumanHandoff`
 * já existia e seu próprio padrão (`CUSTOMER_REQUEST_PATTERNS`) já
 * reconhecia essa frase corretamente — só nunca era alcançado, porque
 * `executeTransferirParaHumano` (meta_brain_tools.ts) só roda quando ALGUÉM
 * (LLM real ou, aqui, este mock) decide chamar essa ferramenta. A
 * checagem abaixo tem PRIORIDADE sobre a extração de sinais de produto —
 * mesma prioridade que `handoff_detector.ts` já documenta ("pedido
 * explícito de humano — sempre o motivo mais forte"). Nunca decide por
 * conta própria se o handoff é legítimo (isso continua 100% de
 * `detectHumanHandoff`, chamado de novo dentro de `executeTransferirParaHumano`
 * com o MESMO texto) — este mock só reporta o sinal observável, exatamente
 * como um LLM real reportaria.
 */
export function buildScriptedLlmToolCallingClient(): LlmToolCallingClient {
  return {
    providerName: "scripted_local_integration_3_7d",
    async chat(request: LlmChatRequest): Promise<LlmChatResult> {
      const text = lastUserText(request.messages);
      const handoff = text ? detectHumanHandoff({ texto: text }) : { requiresHuman: false, humanReason: null, priority: "NORMAL" as const };
      const signals = extractScriptedSignals(text);

      if (lastRole(request.messages) === "tool") {
        // Já emitimos a chamada de ferramenta nesta iteração — hora do texto final.
        if (handoff.requiresHuman) {
          return baseChatResult(request, { text: "Entendido — vou te transferir para um atendente humano agora. Só um momento." });
        }
        return baseChatResult(request, { text: respostaFinalComProximaPergunta(signals, request.messages) });
      }

      // Achado real da Etapa 7A/7B (2026-10-26) — cenário "B8": quando a
      // MESMA mensagem trazia um sinal de produto válido (ex.: dimensões)
      // E um motivo de handoff (ex.: pergunta sobre desconto), a versão
      // anterior retornava SÓ a chamada de `transferir_para_humano` —
      // `atualizar_qualificacao` nunca era chamada nesta mensagem, e o
      // dado técnico informado era silenciosamente perdido (nunca
      // persistido, nunca recuperável em turnos seguintes). Auditoria da
      // Etapa 7B confirmou que `ValeriaLlmBrain` (`meta_brain_llm.ts`,
      // `maxToolCallsPerResponse: 3`) já suporta múltiplas chamadas de
      // ferramenta numa ÚNICA resposta — a limitação era exclusiva deste
      // mock, nunca do orquestrador real. Agora, quando os dois sinais
      // coexistem na mesma mensagem, o mock emite as DUAS chamadas (dado
      // técnico primeiro, handoff depois) — nunca decide por conta
      // própria se o handoff é legítimo (isso continua 100% de
      // `detectHumanHandoff`, nunca alterado aqui), só preserva o dado
      // que a mensagem também trazia. Prioridade do handoff sobre o texto
      // final de resposta é preservada (ver abaixo, `lastRole==="tool"`).
      if (handoff.requiresHuman && hasAnySignal(signals)) {
        return baseChatResult(request, {
          text: null,
          finishReason: "tool_calls",
          toolCalls: [
            { id: `scripted_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_q`, toolName: "atualizar_qualificacao", arguments: buildAtualizarQualificacaoArgs(signals) },
            { id: `scripted_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_h`, toolName: "transferir_para_humano", arguments: { textoCliente: text ?? "" } },
          ],
        });
      }

      if (handoff.requiresHuman) {
        return baseChatResult(request, {
          text: null,
          finishReason: "tool_calls",
          toolCalls: [{ id: `scripted_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, toolName: "transferir_para_humano", arguments: { textoCliente: text ?? "" } }],
        });
      }

      if (!hasAnySignal(signals)) {
        return baseChatResult(request, { text: "Oi! Pode me contar o que você precisa (produto, medidas, material)?" });
      }

      return baseChatResult(request, {
        text: null,
        finishReason: "tool_calls",
        toolCalls: [{ id: `scripted_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, toolName: "atualizar_qualificacao", arguments: buildAtualizarQualificacaoArgs(signals) }],
      });
    },
  };
}

// ── Histórico REAL (seção 2/3 do pedido) — lê `atendimentos/{id}/mensagens` ──

/**
 * Exclui SEMPRE a última mensagem (a mais recente) — por construção, o
 * chamador (`processEventLocally`) grava a mensagem ATUAL do cliente
 * ANTES de invocar o cérebro, e `ValeriaLlmBrain.runTurn` já adiciona
 * essa mesma mensagem de novo como `{role:"user", ...}` ao montar o
 * prompt — incluí-la aqui duplicaria a mensagem atual no histórico.
 */
async function loadRealAtendimentoHistoryForBrain(phoneNumberId: string, from: string, limit: number): Promise<LlmMessage[]> {
  const organizationId = await resolveOrganizationIdForPhoneNumber(phoneNumberId);
  const atendimentoId = atendimentoIdForMeta(organizationId, phoneNumberId, from);
  const snap = await admin
    .firestore()
    .collection(ATENDIMENTOS_COL)
    .doc(atendimentoId)
    .collection(MENSAGENS_SUBCOL)
    .orderBy("createdAt", "desc")
    .limit(limit + 1)
    .get();
  const docsAsc = snap.docs.map((d) => d.data() as { actorType?: string; text?: string | null }).reverse();
  const semMensagemAtual = docsAsc.slice(0, -1);
  return semMensagemAtual
    .filter((m) => m.actorType === "customer" || m.actorType === "valeria" || m.actorType === "human")
    .map((m) => ({ role: (m.actorType === "customer" ? "user" : "assistant") as LlmMessage["role"], text: m.text ?? null }));
}

/**
 * Indireção EXCLUSIVA de teste (seção 8 do pedido: "inclua a corrida em
 * que uma resposta da IA está sendo gerada quando o funcionário
 * assume") — permite um teste trocar TEMPORARIAMENTE o cliente
 * roteirizado por um que simula "o modelo demorou" (ex.: assume o
 * atendimento no meio do `chat()`), sem precisar reimplementar o
 * webhook inteiro. Nunca usada fora de testes — o caminho real sempre
 * usa `buildScriptedLlmToolCallingClient` diretamente.
 */
let scriptedClientFactoryOverride: (() => LlmToolCallingClient) | null = null;
export function __TEST_ONLY_setScriptedClientFactory(factory: (() => LlmToolCallingClient) | null): void {
  scriptedClientFactoryOverride = factory;
}

/**
 * Fase 3.7E, seção 5 — adaptador OpenAI local, EXPLICITAMENTE opt-in.
 * Padrão (variável ausente/qualquer valor que não "openai_real"): SEMPRE
 * o cliente roteirizado, nenhuma mudança de comportamento das Fases
 * 3.7C/3.7D. Só quando o operador define
 * `VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real` É QUE este módulo
 * sequer CONSIDERA trocar de cliente — e mesmo assim, reexecuta a MESMA
 * `assertRealCallPreconditions` (seção 1, `local_shadow_harness.ts`) que
 * os Pilotos 01/02 já usam (nunca uma segunda implementação de
 * verificação de credencial/allowlist/destino). Se qualquer precondição
 * falhar, NUNCA cai de volta pro mock silenciosamente (isso esconderia
 * do operador que a chamada real não vai acontecer) — lança, falhando de
 * modo seguro e visível, exatamente como a rodada pede ("sem credencial
 * ou autorização explícita, o sistema deve falhar de modo seguro e nunca
 * chamar a OpenAI").
 *
 * Reutiliza (nunca duplica): o mesmo `ValeriaLlmBrain`, o mesmo
 * `executeTool` (ferramentas comerciais reais), o mesmo histórico real
 * (`loadRealAtendimentoHistoryForBrain`), o mesmo gate final de controle
 * humano (`authorizeAutomaticSend`) e a mesma ordenação de briefing
 * (`allocateBriefingEventSeq`) que o caminho roteirizado já usa — a ÚNICA
 * diferença entre os dois modos é o `LlmToolCallingClient` injetado,
 * exatamente como a seção 2 do pedido concluiu ser possível.
 */
export const LOCAL_INTEGRATION_LLM_PROVIDER_ENV_VAR = "VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER";

let openAiCostGuardSessionState: CostGuardSessionState | null = null;
/** Exposto só para o relatório/observabilidade (seção 7) e para testes — nunca usado para decidir comportamento. */
export function getOpenAiCostGuardSessionStateForReport(): Readonly<CostGuardSessionState> | null {
  return openAiCostGuardSessionState;
}

/**
 * Etapa 8F (2026-10-27) — terceiro valor, `"openai_real_shadow_tools"`:
 * MESMO provedor OpenAI real que `"openai_real"` já usa (mesmas
 * precondições, mesmo modelo, mesmo cost guard), mas com
 * `executeToolInShadowMode` (meta_brain_shadow_tools.ts) no lugar de
 * `executeTool` — nenhum efeito comercial real, nunca um orçamento real,
 * nunca um handoff real, mesmo com uma chamada OpenAI de verdade.
 * EXCLUSIVO da Central (`cia_local_simulation.ts`, único chamador que o
 * define) — `run_integrated_pilot_cli.ts` continua usando só "scripted"/
 * "openai_real" (tools reais), porque os pilotos pagos históricos operam
 * sobre um atendimento isolado próprio, nunca o namespace da Central.
 */
export type LocalIntegrationLlmProviderMode = "scripted" | "openai_real" | "openai_real_shadow_tools";

/**
 * Etapa 8G (2026-10-27) — ACHADO REAL (auditoria de concorrência): até
 * aqui, `cia_local_simulation.ts` selecionava o modo "llm_real" MUTANDO
 * `process.env[LOCAL_INTEGRATION_LLM_PROVIDER_ENV_VAR]` antes de chamar
 * `handleMetaWebhookLocalIntegrationPost` e restaurando em `finally`.
 * `process.env` é estado GLOBAL do processo Node — compartilhado por
 * QUALQUER invocação concorrente que rode no mesmo processo (confirmado
 * por teste de corrida real: duas chamadas de `ciaSimularMensagemValeria`
 * disparadas com `Promise.all`, uma com `modo:"llm_real"` e outra sem,
 * resultam na SEGUNDA observar o valor que a PRIMEIRA setou, mesmo com
 * `finally` restaurando corretamente ao final de cada uma — a janela
 * entre o `set` e o `await` de dentro já é suficiente para a interleaving
 * ocorrer). `finally` só garante que o valor volta ao normal DEPOIS; não
 * impede uma leitura concorrente DURANTE a janela em que está mutado.
 *
 * Correção: `resolveLlmProviderMode` aceita agora um `override` explícito,
 * passado por PARÂMETRO (nunca por variável global) desde
 * `handleMetaWebhookLocalIntegrationPost` → `processEventLocally` →
 * `buildLocalIntegrationBrain`. Quando presente, o override decide
 * sozinho o modo desta chamada — a leitura de `process.env` nunca ocorre
 * nesse caso, eliminando qualquer possibilidade de uma invocação ler o
 * valor setado por outra. Quando ausente (padrão — webhook real,
 * `run_integrated_pilot_cli.ts`, testes existentes), o comportamento é
 * IDÊNTICO ao de antes: lê `process.env` uma vez, como sempre fez —
 * nenhuma regressão para os chamadores que nunca mutam essa env var em
 * paralelo.
 */
function resolveLlmProviderMode(override?: LocalIntegrationLlmProviderMode): LocalIntegrationLlmProviderMode {
  if (override) return override;
  const raw = process.env[LOCAL_INTEGRATION_LLM_PROVIDER_ENV_VAR];
  if (!raw || raw === "scripted") return "scripted";
  if (raw === "openai_real") return "openai_real";
  if (raw === "openai_real_shadow_tools") return "openai_real_shadow_tools";
  throw new Error(
    `[meta_webhook_local_integration] ${LOCAL_INTEGRATION_LLM_PROVIDER_ENV_VAR}="${raw}" desconhecido — use "scripted" (padrão, nunca chama a OpenAI), "openai_real" (opt-in explícito, tools reais) ou "openai_real_shadow_tools" (opt-in explícito, tools SIMULADAS — exclusivo da Central).`
  );
}

/**
 * Etapa 8G (2026-10-27) — segundo ACHADO REAL de concorrência, encontrado
 * ao escrever os testes de isolamento desta mesma etapa (nunca hipotético
 * — reproduzido com teste real): `openAiCostGuardSessionState` é um
 * singleton de MÓDULO, compartilhado por QUALQUER chamada concorrente
 * que passe por `buildLocalIntegrationBrain()` no modo real. Duas
 * execuções "llm_real" concorrentes (cada uma de uma bateria/batchId
 * diferente) viam o custo UMA DA OUTRA somado ao seu próprio delta
 * (`costUsdAfterCall - costUsdBeforeCall` lido do mesmo objeto
 * compartilhado) — nunca permite gastar MAIS do que o teto real (o
 * bloqueio preventivo em `cia_llm_real_mode.ts::reserveBatchBudget` usa
 * o valor FIXO reservado por chamada, nunca este delta), mas contaminava
 * a CONTABILIDADE (`costUsdAccumulated`) de uma bateria com o gasto de
 * OUTRA bateria concorrente — sempre para MAIS nunca para menos (bloqueio
 * prematuro/conservador, nunca um furo de segurança, mas uma distorção
 * real de contabilidade). Corrigido com `costGuardSessionStateOverride`
 * — quando presente (sempre o caso para o caminho "llm_real" da Central,
 * ver `cia_local_simulation.ts`), um `CostGuardSessionState` NOVO e
 * exclusivo desta invocação é usado, nunca o singleton compartilhado.
 * `run_integrated_pilot_cli.ts` (nunca concorrente, roda sequencialmente
 * num único processo de CLI) continua usando o singleton por padrão —
 * nenhuma mudança de comportamento para ele.
 */
/**
 * Etapa 8I (2026-10-27) — `apiKeyOverride`: credencial dedicada da Central
 * (Secret `VALERIA_CIA_INTERNA_OPENAI_API_KEY`, lido por
 * `cia_local_simulation.ts` via `defineSecret().value()` e propagado só
 * por PARÂMETRO explícito — nunca por env var global, mesmo princípio da
 * correção de concorrência da Etapa 8G). Só é aplicado quando
 * `mode==="openai_real_shadow_tools"` (exclusivo da Central); o modo
 * "openai_real" (CLI de pilotos pagos) nunca recebe isso e continua lendo
 * a credencial de produção `VALERIA_META_BRAIN_OPENAI_API_KEY` como
 * sempre — nenhuma regressão.
 */
function buildLocalIntegrationBrain(providerModeOverride?: LocalIntegrationLlmProviderMode, costGuardSessionStateOverride?: CostGuardSessionState, apiKeyOverride?: string, centralPilotAuthorizedCall?: boolean): ValeriaLlmBrain {
  const mode = resolveLlmProviderMode(providerModeOverride);
  let client: LlmToolCallingClient;
  let model: string;
  if (mode === "scripted") {
    client = (scriptedClientFactoryOverride ?? buildScriptedLlmToolCallingClient)();
    model = "scripted-local-model";
  } else {
    model = process.env.VALERIA_MODEL_OVERRIDE || RECOMMENDED_MODEL;
    // Etapa 8F — `requireEmulatorOnly:false` para "openai_real_shadow_tools":
    // a Central roda legitimamente contra o Firestore REAL do projeto
    // `erp-vrmarcas-cia-interna` (nunca o emulador) quando publicada — a
    // mesma guarda de projeto (`assertSimulacaoCentralAutorizada`, já
    // reconfirmada em `handleMetaWebhookLocalIntegrationPost` antes de
    // chegar aqui) já impede qualquer outro projeto. "openai_real" (uso
    // exclusivo do CLI de pilotos pagos) continua exigindo o emulador —
    // comportamento intocado.
    const precondition = assertRealCallPreconditions({
      model,
      requireEmulatorOnly: mode === "openai_real",
      apiKeyOverride: mode === "openai_real_shadow_tools" ? apiKeyOverride : undefined,
      requireApiKeyOverride: mode === "openai_real_shadow_tools",
      // Etapa 8R — só dispensa VALERIA_ALLOW_REAL_LLM_CALLS quando AMBOS:
      // (a) este é o caminho exclusivo da Central ("openai_real_shadow_tools")
      // e (b) o chamador (cia_local_simulation.ts) já confirmou, por
      // PARÂMETRO explícito, que todas as suas próprias camadas (ambiente,
      // Master, LLM_REAL_MODE_AUTHORIZED, PilotAuthorization, orçamento)
      // já passaram antes desta chamada acontecer. "openai_real" (CLI de
      // pilotos pagos) nunca recebe isso — continua exigindo a env var
      // exatamente como sempre.
      bypassAllowCallsFlagForCentralPilot: mode === "openai_real_shadow_tools" && centralPilotAuthorizedCall === true,
    });
    if (!precondition.ok) {
      throw new Error(
        `[meta_webhook_local_integration] opt-in "${mode}" pedido, mas BLOQUEADO antes de qualquer chamada real (${precondition.reason}): ${precondition.message}`
      );
    }
    if (!openAiCostGuardSessionState) openAiCostGuardSessionState = newCostGuardSessionState();
    const costGuardSessionState = costGuardSessionStateOverride ?? openAiCostGuardSessionState;
    console.warn(
      `[meta_webhook_local_integration] opt-in ATIVO — usando OpenAI REAL (modelo=${model}) no fluxo integrado local. CADA turno de uma conversa real é uma CHAMADA PAGA. Nunca o padrão.`
    );
    // Fase 3.7E.1, seção 1 — ACHADO REAL da auditoria de semântica: aqui
    // (diferente do harness dos Pilotos 01/02, que reusa UM
    // `CostGuardedLlmClient` por TODA a conversa) `buildLocalIntegrationBrain()`
    // é chamada DE NOVO a cada evento do webhook (`processEventLocally`),
    // então um `CostGuardedLlmClient` NOVO nasce a cada TURNO — "por
    // execução" aqui significa, na prática, "por turno", nunca "pela
    // conversa inteira". Um turno real já observado consumiu ~9.000
    // tokens (acima do teto padrão de 8.000 de `DEFAULT_COST_GUARD_LIMITS`),
    // por isso usamos aqui `MULTI_TURN_TEST_COST_GUARD_LIMITS` — não
    // porque a conversa tenha múltiplos turnos ACUMULADOS neste cliente
    // (não tem), mas porque seu teto maior (40.000 tokens/10 chamadas por
    // instância) é o que cobre com folga um ÚNICO turno pesado (com
    // possível retry de validação). Nunca altera `DEFAULT_COST_GUARD_LIMITS`
    // (constante de produção, intocada) — só escolhe, para ESTE ponto de
    // chamada, um preset já existente e já testado. O teto que realmente
    // acumula ao longo de TODOS os turnos de um piloto é
    // `maxCostUsdPerSession` (via `openAiCostGuardSessionState`,
    // compartilhado entre chamadas desta função) — nunca resetado, nunca
    // alterado por esta fase (permanece US$1,00).
    client = new CostGuardedLlmClient(new OpenAiToolCallingClient(precondition.apiKey), MULTI_TURN_TEST_COST_GUARD_LIMITS, costGuardSessionState);
  }
  // Etapa 8F — ÚNICA diferença de ferramentas entre os dois modos reais:
  // "openai_real" (CLI de pilotos pagos, atendimento isolado próprio) usa
  // `executeTool` real; "openai_real_shadow_tools" (exclusivo da Central)
  // usa `executeToolInShadowMode` — nunca um orçamento real, nunca um
  // handoff real, mesmo com uma chamada OpenAI de verdade. "scripted"
  // sempre usou `executeTool` real também (nenhuma mudança ali — o cliente
  // é que é roteirizado, as ferramentas sempre foram reais nesse modo,
  // comportamento intocado desde a Fase 3.7D).
  const toolExecutor = mode === "openai_real_shadow_tools" ? executeToolInShadowMode : executeTool;
  return new ValeriaLlmBrain(
    client,
    model,
    DEFAULT_BRAIN_LIMITS,
    toolExecutor,
    loadRealAtendimentoHistoryForBrain,
    authorizeAutomaticSend, // GATE FINAL real (seção 6 do pedido)
    allocateBriefingEventSeq // ordenação real (seção 4/5 do pedido)
  );
}

// ── Orquestração do evento (nunca reimplementa `processInboundMetaMessageSimulated`
// por fora — reaproveita as MESMAS primitivas de persistência/controle
// humano/concorrência que ela usa, mas precisa de controle fino sobre a
// ORDEM leitura-de-histórico vs gravação-da-mensagem-atual para o cérebro
// real funcionar corretamente — ver `loadRealAtendimentoHistoryForBrain`) ──

export interface LocalWebhookProcessResult {
  eventKind: MetaCanonicalEvent["kind"];
  atendimentoId: string | null;
  outcome: string;
}

async function processEventLocally(evt: MetaCanonicalEvent, providerModeOverride?: LocalIntegrationLlmProviderMode, costGuardSessionStateOverride?: CostGuardSessionState, apiKeyOverride?: string, centralPilotAuthorizedCall?: boolean): Promise<LocalWebhookProcessResult> {
  if (evt.kind !== "inbound_message") {
    return { eventKind: evt.kind, atendimentoId: null, outcome: "ignored_non_inbound" };
  }
  const inbound = evt as MetaInboundMessage;

  // Seção 5 do pedido ("associação com organizações"): SEMPRE resolvido
  // server-side (`buildTrustedExecutionContext` → `resolveOrganizationIdForPhoneNumber`),
  // nunca aceito de um campo do payload/LLM. A arquitetura real é
  // single-tenant hoje (mesma constante sempre) — ver relatório da Fase
  // 3.7D, seção 5, para a auditoria completa e a restrição documentada.
  const context = await buildTrustedExecutionContext(inbound.phoneNumberId, inbound.from, inbound.profileName ?? null);

  const identity = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
  if (!identity.ok) return { eventKind: evt.kind, atendimentoId: null, outcome: "identity_unresolved" };
  const atendimentoId = identity.record.atendimentoId;

  await recordInboundMessageOnRealAtendimento(atendimentoId, {
    externalMessageId: inbound.externalMessageId,
    text: inbound.text,
    attachments: [],
    timestampMs: inbound.timestampMs,
  });

  const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  const mode = computeEffectiveControlMode(atdSnap.data() ?? {});
  if (mode === "HUMANO_ASSUMIU") {
    // Seção 6 do pedido: a mensagem JÁ foi gravada acima (histórico
    // permanece completo) — só não aciona o cérebro.
    return { eventKind: evt.kind, atendimentoId, outcome: "skipped_human_in_control" };
  }

  // Concorrência: NUNCA adquirido aqui por fora — `ValeriaLlmBrain.handleInboundEventWithTrace`
  // já adquire o MESMO `acquireBrainTurnLock` internamente (mesma chave
  // `phoneNumberId__from`); adquiri-lo aqui TAMBÉM faria a 2ª aquisição
  // (a de dentro do brain) falhar sempre com `LOCK_NOT_ACQUIRED` —
  // achado real desta fase, corrigido removendo a aquisição duplicada.
  const brain = buildLocalIntegrationBrain(providerModeOverride, costGuardSessionStateOverride, apiKeyOverride, centralPilotAuthorizedCall);
  const { reply, trace } = await brain.handleInboundEventWithTrace({
    message: {
      kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: inbound.phoneNumberId, wabaId: inbound.wabaId,
      externalMessageId: inbound.externalMessageId, from: inbound.from, timestampMs: inbound.timestampMs, direction: "inbound",
      type: inbound.type, text: inbound.text, mediaRef: inbound.mediaRef, contextMessageId: inbound.contextMessageId,
      profileName: inbound.profileName, dedupeKey: inbound.dedupeKey, raw: inbound.raw,
    },
    // Já checamos `mode` acima (fora do brain) — sempre "ia" aqui;
    // o brain tem seu PRÓPRIO gate inicial idêntico (redundante, nunca incorreto),
    // e agora também o GATE FINAL (finalSendAuthorizer) para a corrida
    // "humano assume DURANTE o processamento" (seção 6/8 do pedido).
    conversationState: { modoAtendimento: "ia", resolvido: atdSnap.data()?.status === "resolvido" },
  });

  if (!reply) {
    return { eventKind: evt.kind, atendimentoId, outcome: trace.stopReason === "HUMAN_MODE" ? "discarded_human_took_over" : `no_reply_${trace.stopReason}` };
  }

  const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, context.organizationId, {
    idempotencyKey: reply.idempotencyKey,
    text: reply.text,
    origem: "valeria",
    deliveryStatus: "pending",
    // Fase 3.7H, seção 2 — rastreabilidade: os mesmos metadados que o
    // cérebro já anexou ao `reply` (nunca reconstruídos aqui).
    promptVersion: reply.promptVersion ?? null,
    model: reply.model ?? null,
    executionId: reply.executionId ?? null,
    entregaReal: false, // este webhook local nunca chama a Graph API real.
  });
  // Fase 3.7E, seção 4: a janela entre o `authorizeAutomaticSend` que o
  // cérebro já rodou (internamente, antes de montar `reply`) e este
  // ponto é fechada aqui com uma ÚNICA transação que RECHECA o controle
  // humano e só então marca "sent" — nunca a Graph API real (mesma
  // convenção de `meta_human_message_flow.ts`'s `simulatedSender`).
  const finalGate = await authorizeAndFinalizeAutomaticSend(atendimentoId, messageDocId, {
    providerMessageId: null, organizationId: context.organizationId, text: reply.text,
  });
  if (!finalGate.authorized) {
    return { eventKind: evt.kind, atendimentoId, outcome: "discarded_human_took_over_before_send" };
  }

  return { eventKind: evt.kind, atendimentoId, outcome: "sent" };
}

export async function handleMetaWebhookLocalIntegrationPost(req: FnRequest, res: FnResponse, providerModeOverride?: LocalIntegrationLlmProviderMode, costGuardSessionStateOverride?: CostGuardSessionState, apiKeyOverride?: string, centralPilotAuthorizedCall?: boolean): Promise<void> {
  assertLocalIntegrationAuthorizedEnvironment("handleMetaWebhookLocalIntegrationPost");

  const appSecret = process.env.META_APP_SECRET || process.env.META_LOCAL_INTEGRATION_TEST_SECRET || "";
  const signatureOk = verifyMetaSignature(req.rawBody, req.headers["x-hub-signature-256"], appSecret);
  if (!signatureOk) {
    console.warn("[meta_webhook_local_integration] assinatura inválida ou ausente — rejeitado");
    res.status(403).send("Forbidden");
    return;
  }

  let events: MetaCanonicalEvent[];
  try {
    events = parseMetaWebhookPayload(req.body);
  } catch (e) {
    console.error("[meta_webhook_local_integration] falha ao normalizar payload:", (e as Error).message);
    res.status(200).send("EVENT_RECEIVED");
    return;
  }

  const results: LocalWebhookProcessResult[] = [];
  let hadFailure = false;

  for (const evt of events) {
    if (evt.kind === "unsupported") continue;

    const dedupeKey = evt.dedupeKey;
    const reserve = await reserveInboundEvent(dedupeKey, { kind: evt.kind, phoneNumberId: evt.phoneNumberId });
    if (!reserve.reserved) {
      results.push({ eventKind: evt.kind, atendimentoId: null, outcome: "duplicate_event" });
      continue;
    }

    try {
      const r = await processEventLocally(evt, providerModeOverride, costGuardSessionStateOverride, apiKeyOverride, centralPilotAuthorizedCall);
      results.push(r);
    } catch (e) {
      await releaseInboundEventReservation(dedupeKey);
      console.error("[meta_webhook_local_integration] falha ao processar evento (reserva liberada para retry):", (e as Error).message);
      hadFailure = true;
    }
  }

  res.status(hadFailure ? 500 : 200).json({ results });
}

/** Exportado só para teste — nunca registrada como Cloud Function publicada. */
export const __TEST_ONLY_processEventLocally = processEventLocally;
export type { ExtractedSignals as __TestOnlyExtractedSignals };
export type { TechnicalBriefing as __TestOnlyTechnicalBriefing };
