// Precios de Gemini en US$ por millón de tokens (Paid tier, Standard).
// La salida incluye los tokens de razonamiento ("thinking").
// Fuentes: Gemini API pricing (3.1 Flash-Lite, 3.5 Flash, 2.5 Flash) y
// "What's new in Gemini 3.6 Flash and 3.5 Flash-Lite" (3.5 Flash-Lite).
// El orden importa: gana la primera expresión que coincide con el modelo.
const PRICES = [
  { re: /3\.5-flash-lite/, input: 0.3, output: 2.5 },
  { re: /flash-lite/, input: 0.25, output: 1.5 }, // 3.1 Flash-Lite
  { re: /2\.5-flash/, input: 0.3, output: 2.5 },
  { re: /flash/, input: 1.5, output: 9.0 }, // 3.5 Flash y alias gemini-flash-latest
];

function priceFor(model) {
  return PRICES.find((p) => p.re.test(String(model || ''))) || null;
}

/** Costo en US$ de una llamada, según el modelo y sus tokens. null si el modelo no tiene precio cargado. */
function costUsd(model, u) {
  const p = priceFor(model);
  if (!p) return null;
  return (u.promptTokens * p.input + (u.outputTokens + u.thoughtsTokens) * p.output) / 1e6;
}

module.exports = { PRICES, priceFor, costUsd };
