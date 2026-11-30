/**
 * Pruebas automáticas de la API de NutriVision IA (evidencia de los Casos de Prueba).
 *
 * Corre contra la API publicada (o la local) con una cuenta de PRUEBA del plan
 * Gratuito y deja un registro (log) con fecha, pedido, respuesta y estado de
 * cada caso. Solo ejecuta casos que no cambian datos o que limpian lo que crean
 * (los ítems de prueba de la cocina se llaman "Prueba NV …" y se borran al final).
 *
 * Uso:
 *   1. Copiar scripts/pruebas.config.example.json a scripts/pruebas.config.json
 *      y completarlo (ese archivo NO se sube a GitHub).
 *   2. npm run pruebas
 *
 * Requiere Node 18 o superior (usa fetch).
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'pruebas.config.json');
if (!fs.existsSync(CONFIG_PATH)) {
  console.error('Falta scripts/pruebas.config.json (copiá pruebas.config.example.json y completalo).');
  process.exit(1);
}
const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const API = String(cfg.apiUrl || '').replace(/\/+$/, '');
const OUT_DIR = path.resolve(__dirname, '..', cfg.carpetaResultados || 'resultados-pruebas');
const PREFIX = 'Prueba NV';

const results = [];
const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
const mask = (email) => String(email).replace(/^(.{2}).*(@.*)$/, '$1***$2');

// ---------------------------------------------------------------------------
// HTTP
async function call(method, url, { token, body, timeoutMs = 90000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(API + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

async function firebaseLogin({ email, password }) {
  if (cfg.firebaseAuthUrl) {
    // Solo para probar el script contra un servidor simulado.
    const r = await fetch(cfg.firebaseAuthUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    return (await r.json()).idToken;
  }
  const r = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.firebaseApiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) },
  );
  const data = await r.json();
  if (!r.ok) throw new Error(`No se pudo iniciar sesión con ${mask(email)}: ${data?.error?.message || r.status}`);
  return data.idToken;
}

// ---------------------------------------------------------------------------
// Registro de cada caso
const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 300 ? `${s.slice(0, 300)}…` : s;
};

async function caso(id, titulo, esperado, fn) {
  const pasos = [];
  const paso = (desc, r) => pasos.push(`${desc} → HTTP ${r.status} ${short(r.data?.error || r.data?.message || '') || ''}`.trim());
  let estado = 'Aprobado';
  let obtenido = '';
  try {
    const r = await fn(paso);
    if (r === 'OMITIDO' || r?.omitido) { estado = 'Omitido'; obtenido = r.motivo || 'No se pudo ejecutar con esta cuenta.'; }
    else if (r?.ok) { obtenido = r.obtenido; }
    else { estado = 'Fallido'; obtenido = r?.obtenido || 'La respuesta no coincide con lo esperado.'; }
  } catch (e) {
    estado = 'Fallido';
    obtenido = `Error al ejecutar: ${e.message}`;
  }
  results.push({ id, titulo, estado, obtenido });
  log(`[${estado.toUpperCase()}] ${id} — ${titulo}`);
  pasos.forEach((p) => log(`    · ${p}`));
  log(`    Esperado: ${esperado}`);
  log(`    Obtenido: ${obtenido}`);
  log('');
}

// ---------------------------------------------------------------------------
async function main() {
  const inicio = new Date();
  log('NutriVision IA — Pruebas automáticas de la API');
  log(`Fecha y hora: ${inicio.toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })} (hora de Argentina)`);
  log(`API: ${API}`);
  log(`Cuenta de prueba (plan Gratuito): ${mask(cfg.usuarioGratis.email)}`);
  log('='.repeat(78));
  log('');

  // Render (plan gratuito) puede tardar en despertar.
  const health = await call('GET', '/health', { timeoutMs: 120000 }).catch((e) => ({ status: 0, data: e.message }));
  log(`Servidor: GET /health → HTTP ${health.status}`);
  if (health.status !== 200) { log('El servidor no responde. Se cancelan las pruebas.'); return finish(inicio); }

  const T = await firebaseLogin(cfg.usuarioGratis);
  const me0 = await call('GET', '/users/me', { token: T });
  const plan0 = await call('GET', '/plan', { token: T });
  const user0 = me0.data?.user || {};
  log(`Sesión iniciada. Rol: ${user0.role}, plan: ${plan0.data?.plan}${plan0.data?.isPremium ? ' (Premium activo)' : ''}`);
  log('');

  // ---------------- Autenticación y perfil
  await caso('CP-12', 'Petición sin sesión rechazada', 'HTTP 401 "No autenticado".', async (paso) => {
    const r = await call('GET', '/users/me'); paso('GET /users/me sin token', r);
    return { ok: r.status === 401, obtenido: `HTTP ${r.status}: ${r.data?.error}` };
  });

  await caso('CP-02', 'El ingreso devuelve el perfil como Usuario', 'HTTP 200 con rol USER.', async (paso) => {
    paso('GET /users/me con token', me0);
    return { ok: me0.status === 200 && user0.role === 'USER', obtenido: `HTTP ${me0.status}, rol ${user0.role}, plan ${user0.plan}` };
  });

  await caso('CP-07', 'No se puede pasar a administrador', 'Se rechaza (HTTP 4xx) y la cuenta sigue con rol USER.', async (paso) => {
    const r = await call('POST', '/users/me/role', { token: T, body: { role: 'ADMIN' } }); paso('POST /users/me/role {role: ADMIN}', r);
    const me = await call('GET', '/users/me', { token: T }); paso('GET /users/me', me);
    return { ok: r.status >= 400 && r.status < 500 && me.data?.user?.role === 'USER', obtenido: `Pedido rechazado con HTTP ${r.status}; el rol sigue siendo ${me.data?.user?.role}.` };
  });

  await caso('CP-17', 'El sexo no se puede editar desde el perfil', 'El dato se ignora: el sexo sigue siendo el original.', async (paso) => {
    if (!user0.sex) return { omitido: true, motivo: 'La cuenta de prueba no tiene el onboarding completo.' };
    const otro = user0.sex === 'MALE' ? 'FEMALE' : 'MALE';
    const r = await call('PATCH', '/users/me', { token: T, body: { sex: otro } }); paso(`PATCH /users/me {sex: ${otro}}`, r);
    const me = await call('GET', '/users/me', { token: T }); paso('GET /users/me', me);
    return { ok: me.data?.user?.sex === user0.sex, obtenido: `Antes: ${user0.sex}. Después: ${me.data?.user?.sex}.` };
  });

  await caso('CP-97', 'El paciente no puede poner una meta menor al piso calórico', 'HTTP 422 con el mensaje del piso calórico; la meta no cambia.', async (paso) => {
    if (!user0.sex) return { omitido: true, motivo: 'La cuenta de prueba no tiene el onboarding completo.' };
    const piso = user0.sex === 'MALE' ? 1500 : 1200;
    const meta = piso - 200;
    if (user0.dailyCalorieGoal === meta) return { omitido: true, motivo: `La meta actual ya es ${meta} kcal (asignada por un nutricionista).` };
    const r = await call('PATCH', '/users/me', { token: T, body: { dailyCalorieGoal: meta } }); paso(`PATCH /users/me {dailyCalorieGoal: ${meta}}`, r);
    const me = await call('GET', '/users/me', { token: T }); paso('GET /users/me', me);
    const igual = me.data?.user?.dailyCalorieGoal === user0.dailyCalorieGoal;
    return { ok: r.status === 422 && igual, obtenido: `HTTP ${r.status}: "${r.data?.error}". Meta antes ${user0.dailyCalorieGoal} kcal, después ${me.data?.user?.dailyCalorieGoal} kcal.` };
  });

  // ---------------- Escáner
  await caso('CP-24', 'Guardar un plato sin nombre', 'Se rechaza y no se guarda el plato.', async (paso) => {
    const ing = [{ name: 'Arroz', grams: 100, calories: 130, proteinG: 2.7, carbsG: 28, fatG: 0.3 }];
    const r = await call('POST', '/meals', { token: T, body: { name: '', ingredients: ing } }); paso('POST /meals sin nombre', r);
    return { ok: r.status === 422, obtenido: `HTTP ${r.status}: "${r.data?.error}"` };
  });

  // ---------------- Cocina (con limpieza al final)
  const kitchenCreated = { fridge: new Set(), shopping: new Set() };
  const addF = async (name, quantity) => {
    const r = await call('POST', '/kitchen/fridge', { token: T, body: { name, quantity } });
    if (r.data?.item?.id) kitchenCreated.fridge.add(r.data.item.id);
    return r;
  };
  try {
    await caso('CP-35', 'Agregar un alimento a la heladera', 'HTTP 201 y el alimento queda guardado.', async (paso) => {
      const r = await addF(`${PREFIX} queso`, '200 g'); paso(`POST /kitchen/fridge "${PREFIX} queso" 200 g`, r);
      const k = await call('GET', '/kitchen', { token: T }); paso('GET /kitchen', k);
      const found = (k.data?.fridge || []).some((f) => f.id === r.data?.item?.id);
      return { ok: r.status === 201 && found, obtenido: `HTTP ${r.status}; el alimento ${found ? 'aparece' : 'no aparece'} en la heladera.` };
    });

    await caso('CP-36', 'Agregar un alimento repetido suma la cantidad', 'No se duplica: queda un solo ítem con 18.', async (paso) => {
      const a = await addF(`${PREFIX} huevos`, '6'); paso(`POST /kitchen/fridge "${PREFIX} huevos" 6`, a);
      const b = await addF(`${PREFIX} huevo`, '1 docena'); paso(`POST /kitchen/fridge "${PREFIX} huevo" 1 docena`, b);
      return { ok: b.data?.merged === true && b.data?.item?.id === a.data?.item?.id && b.data?.item?.quantity === '18', obtenido: `merged=${b.data?.merged}, mismo ítem=${b.data?.item?.id === a.data?.item?.id}, cantidad "${b.data?.item?.quantity}".` };
    });

    await caso('CP-37', 'Suma de unidades compatibles (g y kg)', 'Queda "1,5 kg".', async (paso) => {
      const a = await addF(`${PREFIX} harina`, '500 g'); paso(`POST /kitchen/fridge "${PREFIX} harina" 500 g`, a);
      const b = await addF(`${PREFIX} harina`, '1 kg'); paso(`POST /kitchen/fridge "${PREFIX} harina" 1 kg`, b);
      return { ok: b.data?.item?.quantity === '1,5 kg', obtenido: `Cantidad final "${b.data?.item?.quantity}".` };
    });

    const kInit = await call('GET', '/kitchen', { token: T });
    const otherBought = (kInit.data?.shopping || []).filter((s) => s.done && !String(s.name).startsWith(PREFIX)).length;
    const ids = {};
    await caso('CP-38', 'Lista de compras: agregar y tachar como comprado', 'Los 3 productos se guardan y los marcados quedan tachados.', async (paso) => {
      for (const n of ['leche', 'detergente', 'tomates']) {
        const r = await call('POST', '/kitchen/shopping', { token: T, body: { name: `${PREFIX} ${n}`, quantity: '1' } });
        paso(`POST /kitchen/shopping "${PREFIX} ${n}"`, r);
        if (r.data?.item?.id) { ids[n] = r.data.item.id; kitchenCreated.shopping.add(r.data.item.id); }
      }
      for (const n of ['leche', 'detergente']) {
        const r = await call('PATCH', `/kitchen/shopping/${ids[n]}`, { token: T, body: { done: true } }); paso(`PATCH /kitchen/shopping/${n} {done: true}`, r);
      }
      const k = await call('GET', '/kitchen', { token: T });
      const by = Object.fromEntries((k.data?.shopping || []).map((s) => [s.id, s]));
      const ok = ids.leche && by[ids.leche]?.done && by[ids.detergente]?.done && by[ids.tomates] && !by[ids.tomates].done;
      return { ok, obtenido: `Leche tachada: ${by[ids.leche]?.done}; Detergente tachado: ${by[ids.detergente]?.done}; Tomates pendiente: ${by[ids.tomates] ? !by[ids.tomates].done : 'no está'}.` };
    });

    await caso('CP-40', 'Pasar a la heladera solo los comprados elegidos', 'Leche pasa a la heladera y sale de la lista; Detergente queda tachado.', async (paso) => {
      const r = await call('POST', '/kitchen/shopping-bought/to-fridge', { token: T, body: { ids: [ids.leche] } }); paso('POST /kitchen/shopping-bought/to-fridge [leche]', r);
      const fr = (r.data?.fridge || []).find((f) => String(f.name).toLowerCase().includes('leche') && String(f.name).startsWith(PREFIX));
      if (fr) kitchenCreated.fridge.add(fr.id);
      const shop = r.data?.shopping || [];
      const ok = r.status === 200 && fr && !shop.some((s) => s.id === ids.leche) && shop.some((s) => s.id === ids.detergente && s.done);
      return { ok, obtenido: `HTTP ${r.status}; leche en heladera: ${Boolean(fr)}; leche en la lista: ${shop.some((s) => s.id === ids.leche)}; detergente tachado en la lista: ${shop.some((s) => s.id === ids.detergente && s.done)}.` };
    });

    await caso('CP-39', 'Limpiar los productos comprados', 'Se borran los tachados y quedan los pendientes.', async (paso) => {
      if (otherBought > 0) return { omitido: true, motivo: `La cuenta tiene ${otherBought} producto(s) propio(s) tachado(s); no se ejecuta para no borrarlos.` };
      const r = await call('DELETE', '/kitchen/shopping-bought', { token: T }); paso('DELETE /kitchen/shopping-bought', r);
      const k = await call('GET', '/kitchen', { token: T });
      const shop = k.data?.shopping || [];
      const ok = r.status === 200 && !shop.some((s) => s.id === ids.detergente) && shop.some((s) => s.id === ids.tomates);
      return { ok, obtenido: `HTTP ${r.status}, borrados ${r.data?.deleted}; detergente sigue: ${shop.some((s) => s.id === ids.detergente)}; tomates sigue: ${shop.some((s) => s.id === ids.tomates)}.` };
    });

    await caso('CP-43', 'Faltantes de una receta a la lista sin duplicar', 'La primera vez se agregan; la segunda se omiten.', async (paso) => {
      const items = [{ name: `${PREFIX} cebolla` }, { name: `${PREFIX} ajo` }];
      const a = await call('POST', '/kitchen/shopping/bulk', { token: T, body: { items } }); paso('POST /kitchen/shopping/bulk (1.ª vez)', a);
      const b = await call('POST', '/kitchen/shopping/bulk', { token: T, body: { items } }); paso('POST /kitchen/shopping/bulk (2.ª vez)', b);
      (b.data?.shopping || []).filter((s) => String(s.name).startsWith(PREFIX)).forEach((s) => kitchenCreated.shopping.add(s.id));
      const nA = Array.isArray(a.data?.added) ? a.data.added.length : a.data?.added;
      const nB = Array.isArray(b.data?.added) ? b.data.added.length : b.data?.added;
      const sB = (b.data?.skipped || []).length;
      return { ok: nA === 2 && nB === 0 && sB === 2, obtenido: `1.ª vez: ${nA} agregados. 2.ª vez: ${nB} agregados y ${sB} omitidos.` };
    });
  } finally {
    // Limpieza: todo lo que empieza con "Prueba NV".
    const k = await call('GET', '/kitchen', { token: T });
    (k.data?.fridge || []).filter((f) => String(f.name).startsWith(PREFIX)).forEach((f) => kitchenCreated.fridge.add(f.id));
    (k.data?.shopping || []).filter((s) => String(s.name).startsWith(PREFIX)).forEach((s) => kitchenCreated.shopping.add(s.id));
    let borrados = 0;
    for (const id of kitchenCreated.fridge) { const r = await call('DELETE', `/kitchen/fridge/${id}`, { token: T }); if (r.status === 204) borrados += 1; }
    for (const id of kitchenCreated.shopping) { const r = await call('DELETE', `/kitchen/shopping/${id}`, { token: T }); if (r.status === 204) borrados += 1; }
    log(`Limpieza: se borraron ${borrados} ítem(s) de prueba de la cocina.`);
    log('');
  }

  // ---------------- Recetas, nutricionistas y administración
  await caso('CP-41', 'Un usuario Gratuito no puede usar las recetas', 'HTTP 403 indicando que es una función Premium.', async (paso) => {
    if (plan0.data?.isPremium) return { omitido: true, motivo: 'La cuenta de prueba tiene Premium activo.' };
    const r = await call('POST', '/recipes/suggest', { token: T, body: {} }); paso('POST /recipes/suggest', r);
    return { ok: r.status === 403, obtenido: `HTTP ${r.status}: "${r.data?.error}"` };
  });

  await caso('CP-52', 'Vincularse sin aceptar compartir datos o con un código inválido', 'Sin consentimiento: 422. Código inválido: "El código no es válido…".', async (paso) => {
    const a = await call('POST', '/links', { token: T, body: { code: 'ZZZZ9999', consent: false } }); paso('POST /links sin consentimiento', a);
    const link = await call('GET', '/links/me', { token: T });
    if (link.data?.link) return { ok: a.status === 422, obtenido: `Sin consentimiento: HTTP ${a.status}. (La cuenta ya tiene nutricionista: el código inválido no se prueba.)` };
    const b = await call('POST', '/links', { token: T, body: { code: 'ZZZZ9999', consent: true } }); paso('POST /links con código inexistente', b);
    return { ok: a.status === 422 && b.status === 404, obtenido: `Sin consentimiento: HTTP ${a.status}. Código inválido: HTTP ${b.status} "${b.data?.error}".` };
  });

  await caso('CP-72', 'Solo el administrador entra al panel de administración', 'Un usuario común recibe HTTP 403.', async (paso) => {
    const r = await call('GET', '/admin/stats', { token: T }); paso('GET /admin/stats como usuario', r);
    return { ok: r.status === 403, obtenido: `HTTP ${r.status}: "${r.data?.error}"` };
  });

  return finish(inicio);
}

function finish(inicio) {
  const c = (e) => results.filter((r) => r.estado === e).length;
  log('='.repeat(78));
  log(`Resumen: ${results.length} casos — ${c('Aprobado')} aprobados, ${c('Fallido')} fallidos, ${c('Omitido')} omitidos.`);
  log(`Duración: ${Math.round((Date.now() - inicio.getTime()) / 1000)} s`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const stamp = inicio.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const file = path.join(OUT_DIR, `log-pruebas-api-${stamp}.txt`);
  fs.writeFileSync(file, lines.join('\r\n'), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, `resultados-pruebas-api-${stamp}.json`), JSON.stringify({ fecha: inicio.toISOString(), api: API, results }, null, 2));
  console.log(`\nLog guardado en: ${file}`);
  process.exitCode = c('Fallido') ? 1 : 0;
}

main().catch((e) => { log(`Error general: ${e.message}`); finish(new Date()); process.exitCode = 1; });
