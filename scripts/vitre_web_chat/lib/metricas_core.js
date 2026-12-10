/**
 * metricas_core.js — reexporta o núcleo COMPARTILHADO dos indicadores (fonte única):
 * functions-valeria/src/commerce_yever/metricas_core.ts (usado também pela visão do ERP).
 * Requer build: cd functions-valeria && npx tsc -p .
 */
'use strict';
try {
  module.exports = require('../../../functions-valeria/lib/commerce_yever/metricas_core.js');
} catch (e) {
  throw new Error('Núcleo de métricas não compilado — rode: cd functions-valeria && npx tsc -p .  (' + e.message + ')');
}
