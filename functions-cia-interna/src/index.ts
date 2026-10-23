/**
 * index.ts — entrypoint ÚNICO do codebase `cia_interna`, Implantação
 * Controlada, Etapa 5F (2026-10-23).
 *
 * Exporta SOMENTE as 3 Cloud Functions administrativas da Central de
 * Inteligência autorizadas para publicação nesta fase. Nunca importa
 * functions/src/index.ts nem qualquer arquivo de produção fora deste
 * diretório — é exatamente essa ausência de barrel que evita o achado
 * real da Etapa 5E (Firebase CLI analisando metaAds.ts::defineSecret
 * mesmo com --only restrito a 3 funções).
 *
 * As 2 funções de simulação/regressão da Valéria (ciaSimularMensagemValeria/
 * ciaExecutarCasoRegressaoLocal, codebase `valeria`) NÃO fazem parte
 * deste pacote — sua árvore de dependências transitivas (o motor
 * completo de conversação da Valéria, ~50 arquivos) não pôde ser isolada
 * sem duplicação extensa ou um refactor de workspace mais arriscado; ver
 * relatório da Etapa 5F para o bloqueador detalhado.
 */
export { ciaRegistrarFeedback, ciaClassificarFeedback, ciaGerarCasoRegressao } from "./central_inteligencia";
