const prisma = require('../config/prisma');
const logger = require('../utils/logger');

// ------------------------------------------------------------------
// Medición del consumo REAL de la IA.
//
// Cada respuesta de Gemini trae usageMetadata con los tokens que se
// cobraron: entrada (prompt + foto), salida (respuesta) y razonamiento
// ("thinking", que Google cobra como salida). Se guarda una fila por
// llamada en la tabla AiUsage para calcular el costo real por operación
// (npm run uso-ia). Si guardar falla, la request del usuario sigue igual.
// ------------------------------------------------------------------

// US$ por millón de tokens (Google, Gemini API pricing). La salida incluye el razonamiento.
const PRICES = [
  { re: /flash-lite/, input: 0.25, output: 1.5 }, // 3.1 Flash-Lite y alias flash-lite-latest
  { re: /2\.5-flash/, input: 0.3, output: 2.5 },
  { re: /flash/, input: 1.5, output: 9.0 }, // 3.5 Flash y alias gemini-flash-latest
];

function priceFor(model) {
  return PRICES.find((p) => p.re.test(String(model || ''))) || null;
}

function costUsd(model, u) {
  const p = priceFor(model);
  if (!p) return null;
  return (u.promptTokens * p.input + (u.outputTokens + u.thoughtsTokens) * p.output) / 1e6;
}

/** Registra los tokens de una respuesta de Gemini. No lanza errores. */
function recordAiUsage(operation, model, data) {
  try {
    const m = data?.usageMetadata;
    if (!m) return;
    const row = {
      operation: operation || 'OTRA',
      model,
      modelVersion: data.modelVersion || null,
      promptTokens: m.promptTokenCount || 0,
      outputTokens: m.candidatesTokenCount || 0,
      thoughtsTokens: m.thoughtsTokenCount || 0,
      totalTokens: m.totalTokenCount || 0,
    };
    row.costUsd = costUsd(row.modelVersion || model, row);
    logger.info(`IA ${row.operation} [${row.modelVersion || model}]: ${row.promptTokens} entrada, `
      + `${row.outputTokens} salida, ${row.thoughtsTokens} razonamiento`);
    prisma.aiUsage.create({ data: row }).catch((err) => logger.warn(`No se pudo guardar el uso de IA: ${err.message}`));
  } catch (err) {
    logger.warn(`No se pudo registrar el uso de IA: ${err.message}`);
  }
}

module.exports = { recordAiUsage, costUsd, priceFor, PRICES };
