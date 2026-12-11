/**
 * Validação final de DESEMPENHO (Etapa 4): amostra dos cenários historicamente mais lentos (p90 por cenário nas rodadas de
 * 2026-12-10/11), reaproveitando os cenários e as checagens originais (régua 1.2). Não repete as baterias inteiras.
 */
'use strict';
const pick = (file, ids) => require(file).CENARIOS.filter((c) => ids.includes(c.id));
const C = [
  ...pick('./cenarios', ['D01', 'D03', 'C01']),
  ...pick('./cenarios_ineditos', ['V01', 'V02']),
  ...pick('./cenarios_etapa2', ['N01', 'N04', 'N05', 'N08', 'N09', 'N11', 'N12']),
  ...pick('./cenarios_etapa3', ['E01', 'E04']),
  ...pick('./cenarios_o04', ['R01', 'R05']),
];
module.exports = { VERSAO_REGUA: 'perf-amostra-lentos-1.0', CENARIOS: C };
