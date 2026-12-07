/**
 * Informe del consumo REAL de la IA (tabla AiUsage).
 *
 * Uso (desde la carpeta backend, con DATABASE_URL en el .env):
 *   npm run uso-ia                       → lo de hoy (hora de Argentina)
 *   npm run uso-ia -- --desde 2026-12-07 → desde esa fecha
 *   npm run uso-ia -- --todo             → todo lo registrado
 *
 * Muestra el promedio de tokens y de costo por operación, el costo de un
 * escaneo completo (análisis + Coach) y el detalle de cada llamada. Guarda
 * además un CSV en resultados-pruebas/ para pasar los datos a la planilla.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const FX = 1540; // ARS por US$ (mismo supuesto que el modelo de negocio)
const IVA = 0.21; // IVA sobre servicios digitales del exterior
const ARS = (usd) => usd * FX * (1 + IVA);

const args = process.argv.slice(2);
const todo = args.includes('--todo');
const iDesde = args.indexOf('--desde');
const desdeTxt = iDesde >= 0 ? args[iDesde + 1] : null;

function startOfTodayAR() {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  return new Date(`${hoy}T00:00:00-03:00`);
}
const desde = todo ? new Date(0) : desdeTxt ? new Date(`${desdeTxt.length <= 10 ? `${desdeTxt}T00:00:00` : desdeTxt}-03:00`) : startOfTodayAR();

const n = (v, d = 0) => Number(v).toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (v) => (v == null ? '—' : `US$ ${Number(v).toFixed(6)}`);
const pad = (s, w) => String(s).padEnd(w);
const padL = (s, w) => String(s).padStart(w);
const fecha = (d) => d.toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false });

async function main() {
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.aiUsage.findMany({ where: { createdAt: { gte: desde } }, orderBy: { createdAt: 'asc' } });
    console.log(`\nConsumo real de la IA desde ${todo ? 'el inicio' : fecha(desde)} — ${rows.length} llamadas a Gemini\n`);
    if (!rows.length) { console.log('No hay llamadas registradas en ese período.'); return; }

    // ---- Promedio por operación
    const byOp = new Map();
    for (const r of rows) {
      if (!byOp.has(r.operation)) byOp.set(r.operation, []);
      byOp.get(r.operation).push(r);
    }
    const avg = (list, f) => list.reduce((s, r) => s + (f(r) || 0), 0) / list.length;
    console.log(`${pad('Operación', 20)}${padL('Llamadas', 9)}${padL('Entrada', 10)}${padL('Salida', 9)}${padL('Razonam.', 10)}${padL('US$ prom.', 13)}${padL('ARS prom.', 11)}  Modelo`);
    const resumen = {};
    for (const [op, list] of byOp) {
      const models = [...new Set(list.map((r) => r.modelVersion || r.model))].join(', ');
      const c = avg(list, (r) => r.costUsd);
      resumen[op] = c;
      console.log(`${pad(op, 20)}${padL(list.length, 9)}${padL(n(avg(list, (r) => r.promptTokens)), 10)}${padL(n(avg(list, (r) => r.outputTokens)), 9)}`
        + `${padL(n(avg(list, (r) => r.thoughtsTokens)), 10)}${padL(c.toFixed(6), 13)}${padL(n(ARS(c), 2), 11)}  ${models}`);
    }

    // ---- Costo de un escaneo completo
    console.log('');
    const foto = resumen.ANALISIS_FOTO;
    if (foto != null) {
      for (const [coach, plan] of [['COACH_BREVE', 'Gratis'], ['COACH_COMPLETO', 'Pro']]) {
        if (resumen[coach] == null) continue;
        const t = foto + resumen[coach];
        console.log(`Escaneo ${plan} (análisis + ${coach.toLowerCase().replace('_', ' ')}): US$ ${t.toFixed(6)} = ARS ${n(ARS(t), 2)} (con IVA, a $ ${FX})`);
      }
    }
    const total = rows.reduce((s, r) => s + (r.costUsd || 0), 0);
    console.log(`Total del período: US$ ${total.toFixed(4)} = ARS ${n(ARS(total), 2)}`);

    // ---- Detalle
    console.log('\nDetalle:');
    for (const r of rows) {
      console.log(`  ${fecha(r.createdAt)}  ${pad(r.operation, 19)} entrada ${padL(r.promptTokens, 6)} · salida ${padL(r.outputTokens, 5)} · razonam. ${padL(r.thoughtsTokens, 5)}  ${usd(r.costUsd)}  ${r.modelVersion || r.model}`);
    }

    // ---- CSV
    const dir = path.join(__dirname, '..', 'resultados-pruebas');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `uso-ia-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`);
    const csv = ['fecha;operacion;modelo;tokens_entrada;tokens_salida;tokens_razonamiento;tokens_total;costo_usd;costo_ars']
      .concat(rows.map((r) => [fecha(r.createdAt), r.operation, r.modelVersion || r.model, r.promptTokens, r.outputTokens,
        r.thoughtsTokens, r.totalTokens, r.costUsd == null ? '' : String(r.costUsd).replace('.', ','),
        r.costUsd == null ? '' : ARS(r.costUsd).toFixed(4).replace('.', ',')].join(';')));
    fs.writeFileSync(file, `﻿${csv.join('\r\n')}`, 'utf8');
    console.log(`\nCSV guardado en: ${file}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
