/**
 * Entrada rápida en una línea ("tinto 3500 efectivo", "+1.2M nomina ayer", "mercado 250k tc 3 cuotas")
 * para lo que no llega al correo, y cuadre del efectivo contra lo que hay en la billetera.
 */

import { aEntero, interpretarMonto } from '../domain/money.js';
import { diaBogota, sumarDias, esDiaValido, interpretarFecha, instanteBogota } from '../domain/fechas.js';
import { saldoCuenta, movimientosHasta } from '../domain/movimientos.js';
import { categorizar } from './categorizacion.js';

/** Minúsculas y sin tildes, para comparar lo que se escribe o dicta. */
const normalizar = (texto) =>
  String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const PALABRAS_INGRESO = new Set(['ingreso', 'nomina', 'salario', 'recibi', 'venta', 'reembolso']);
const FRASES_INGRESO = [
  ['pago', 'recibido'],
  ['me', 'pagaron'],
];
const RELLENO = new Set(['en', 'por', 'con', 'de', 'a', 'del', 'al', 'el', 'la', 'un', 'una', 'para', 'y']);
const PALABRAS_TARJETA = new Set(['tarjeta', 'credito', 'tc']);
const PALABRAS_EFECTIVO = new Set(['efectivo', 'cash']);

/**
 * Palabras cotidianas → categoría base de la app. "Ocio" y "Mercado" no existen como categorías
 * base: van a Entretenimiento y Alimentación para no crear categorías huérfanas en presupuestos.
 */
const MAPA_RAPIDO = {
  Alimentación: [
    'almuerzo',
    'desayuno',
    'cena',
    'comida',
    'cafe',
    'tinto',
    'corrientazo',
    'pan',
    'onces',
    'mercado',
    'tienda',
    'fruver',
    'd1',
    'ara',
    'supermercado',
  ],
  Transporte: [
    'bus',
    'metro',
    'transmilenio',
    'sitp',
    'taxi',
    'uber',
    'didi',
    'gasolina',
    'parqueadero',
    'peaje',
  ],
  Salud: ['farmacia', 'drogueria', 'medico', 'cita', 'medicamento'],
  Vivienda: ['arriendo', 'administracion'],
  Servicios: ['luz', 'agua', 'gas', 'internet', 'celular', 'plan'],
  Entretenimiento: ['cine', 'salida', 'cerveza', 'pola', 'rumba', 'concierto'],
};
const MAPA_INGRESO = { nomina: 'Salario', salario: 'Salario' };
const CATEGORIA_POR_PALABRA = Object.fromEntries(
  Object.entries(MAPA_RAPIDO).flatMap(([cat, palabras]) => palabras.map((p) => [p, cat])),
);

const SUFIJOS_MILES = { k: 1e3, mil: 1e3, m: 1e6, millon: 1e6, millones: 1e6, palo: 1e6, palos: 1e6 };
const RE_MONTO = /^(\+)?\$?(\d[\d.,]*)(k|mil|m|millon|millones)?$/;

const CARDINALES = new Map(
  'cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiun veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve'
    .split(' ')
    .map((palabra, valor) => [palabra, valor]),
);
for (const [i, decena] of 'treinta cuarenta cincuenta sesenta setenta ochenta noventa'.split(' ').entries()) {
  const base = (i + 3) * 10;
  CARDINALES.set(decena, base);
  for (const [unidad, n] of CARDINALES) {
    if (n >= 1 && n <= 9) CARDINALES.set(`${decena} y ${unidad}`, base + n);
  }
}
const CENTENAS = new Map(
  'ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos'
    .split(' ')
    .map((palabra, i) => [palabra, (i + 1) * 100]),
);

/** Solo convierte palabras junto a una escala monetaria; conserva la grafía original del comercio. */
function normalizarMontosDictados(tokens) {
  for (let i = 1; i < tokens.length; i++) {
    const escala = tokens[i].n;
    if (!['mil', 'millon', 'millones'].includes(escala)) continue;
    for (let inicio = Math.max(0, i - 4); inicio < i; inicio++) {
      const palabras = tokens.slice(inicio, i).map((t) => t.n);
      const centena = CENTENAS.get(palabras[0]);
      if (centena) palabras.shift();
      const frase = palabras.join(' ');
      let valor = CARDINALES.get(frase);
      if (!frase) valor = 0;
      if (frase === 'cien' && !centena) valor = 100;
      if (frase === 'medio' && escala === 'millon' && !centena) valor = 0.5;
      if (valor === undefined) continue;
      const n = String(((centena ?? 0) + valor) * SUFIJOS_MILES[escala]);
      tokens.splice(inicio, i - inicio + 1, { orig: n, n, usado: false, dictado: true });
      i = inicio;
      break;
    }
  }
  // "un millón doscientos mil" son dos partes de un mismo monto: 1.000.000 + 200.000.
  for (let i = 1; i < tokens.length; i++) {
    const a = tokens[i - 1];
    const b = tokens[i];
    if (a.dictado && b.dictado && Number(a.n) % 1000000 === 0 && Number(b.n) < 1000000) {
      const n = String(Number(a.n) + Number(b.n));
      tokens.splice(i - 1, 2, { orig: n, n, usado: false, dictado: true });
      i--;
    }
  }
}

/** Interpreta un monto con sufijo opcional. Devuelve entero de pesos o null. */
function montoDe(numero, sufijo) {
  if (!sufijo) return interpretarMonto(numero);
  // Con sufijo, "35.5k" o "2,5m" llevan decimal; "1.500 mil" sigue siendo separador de miles.
  const base = /^\d+([.,]\d{1,2})?$/.test(numero)
    ? Number(numero.replace(',', '.'))
    : interpretarMonto(numero);
  return aEntero(base * SUFIJOS_MILES[sufijo]);
}

/** Busca la frase (lista de palabras normalizadas) en tokens libres consecutivos. */
function buscarFrase(tokens, palabras) {
  if (!palabras.length) return null;
  for (let i = 0; i + palabras.length <= tokens.length; i++) {
    const indices = palabras.map((_, k) => i + k);
    if (indices.every((j, k) => !tokens[j].usado && tokens[j].n === palabras[k])) return indices;
  }
  return null;
}

const usar = (tokens, indices) => indices.forEach((i) => (tokens[i].usado = true));
const palabrasDe = (texto) => normalizar(texto).split(/\s+/).filter(Boolean);

function extraerFecha(tokens, hoy) {
  const relativos = { hoy: 0, ayer: -1, antier: -2, anteayer: -2 };
  for (const t of tokens) {
    if (t.usado) continue;
    if (t.n in relativos) {
      t.usado = true;
      return sumarDias(hoy, relativos[t.n]);
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.n);
    if (iso && esDiaValido(Number(iso[1]), Number(iso[2]), Number(iso[3]))) {
      t.usado = true;
      return t.n;
    }
    if (/^\d{1,2}\/\d{1,2}$/.test(t.n)) {
      const fecha = interpretarFecha(t.n, instanteBogota(hoy));
      if (fecha) {
        t.usado = true;
        return fecha;
      }
    }
  }
  return hoy;
}

function extraerCuotas(tokens) {
  const valida = (n) => Number.isInteger(n) && n >= 1 && n <= 60;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.usado) continue;
    let n = null;
    const pegado = /^(\d{1,2})(?:c|cuotas?)$/.exec(t.n);
    const indices = [i];
    if (pegado) n = Number(pegado[1]);
    else if (/^\d{1,2}$/.test(t.n) && /^cuotas?$/.test(tokens[i + 1]?.n ?? '') && !tokens[i + 1].usado) {
      n = Number(t.n);
      indices.push(i + 1);
    }
    if (n == null || !valida(n)) continue;
    if (tokens[i - 1]?.n === 'a' && !tokens[i - 1].usado) indices.push(i - 1);
    usar(tokens, indices);
    return n;
  }
  return null;
}

function extraerMonto(tokens, identificadores = new Set()) {
  const candidatos = [];
  tokens.forEach((t, i) => {
    if (t.usado) return;
    // "1234" igual a los últimos 4 de una tarjeta o cuenta la identifica; no es el monto
    // (salvo que no haya otro número).
    if (identificadores.has(t.n)) {
      const m4 = RE_MONTO.exec(t.n);
      if (m4)
        candidatos.push({
          monto: montoDe(m4[2], m4[3]),
          ingreso: false,
          indices: [i],
          claro: false,
          id4: true,
        });
      return;
    }
    const m = RE_MONTO.exec(t.n);
    if (!m) return;
    let sufijo = m[3];
    const indices = [i];
    const siguiente = tokens[i + 1];
    if (!sufijo && siguiente && !siguiente.usado && siguiente.n in SUFIJOS_MILES) {
      sufijo = siguiente.n;
      indices.push(i + 1);
    }
    const monto = montoDe(m[2], sufijo);
    if (!(monto > 0)) return;
    // Un número con signo, sufijo, "$" o de 3+ cifras es claramente un monto; "2 almuerzos" no.
    const claro = Boolean(m[1] || sufijo || t.n.includes('$') || monto >= 100);
    candidatos.push({ monto, ingreso: Boolean(m[1]), indices, claro });
  });
  const elegido = candidatos.find((c) => c.claro) ?? candidatos.find((c) => !c.id4) ?? candidatos[0];
  if (elegido) usar(tokens, elegido.indices);
  return elegido ?? null;
}

function extraerIngreso(tokens) {
  const palabras = [];
  for (const frase of FRASES_INGRESO) {
    const indices = buscarFrase(tokens, frase);
    if (indices) {
      usar(tokens, indices);
      palabras.push(frase.join(' '));
    }
  }
  for (const t of tokens) {
    if (!t.usado && PALABRAS_INGRESO.has(t.n)) {
      t.usado = true;
      palabras.push(t.n);
    }
  }
  return palabras;
}

/** Primera coincidencia, probando las frases más largas primero. */
function mejorCoincidencia(tokens, opciones) {
  const ordenadas = opciones
    .filter((o) => o.palabras.length)
    .sort((a, b) => b.prioridad - a.prioridad || b.palabras.length - a.palabras.length);
  for (const o of ordenadas) {
    const indices = buscarFrase(tokens, o.palabras);
    if (indices) {
      usar(tokens, indices);
      return o.id;
    }
  }
  return null;
}

function extraerCuenta(tokens, cuentas) {
  const opciones = cuentas.flatMap((c) => [
    { id: c.id, palabras: palabrasDe(c.alias), prioridad: 2 },
    { id: c.id, palabras: palabrasDe(c.name), prioridad: 2 },
    { id: c.id, palabras: palabrasDe(c.tipo), prioridad: 1 },
    { id: c.id, palabras: palabrasDe(c.type), prioridad: 1 },
    // "mercado 30000 9876": los últimos 4 de la cuenta o de su tarjeta débito la identifican.
    { id: c.id, palabras: palabrasDe(c.ultimos4), prioridad: 1 },
    { id: c.id, palabras: palabrasDe(c.ultimos4Debito), prioridad: 1 },
  ]);
  const efectivo = cuentas.find((c) => c.tipo === 'efectivo' || c.type === 'Efectivo');
  if (efectivo) opciones.push({ id: efectivo.id, palabras: ['cash'], prioridad: 1 });
  return mejorCoincidencia(tokens, opciones);
}

function extraerTarjeta(tokens, activas) {
  const opciones = activas.flatMap((t) => [
    { id: t.id, palabras: palabrasDe(t.alias), prioridad: 2 },
    { id: t.id, palabras: palabrasDe(t.red), prioridad: 1 },
    { id: t.id, palabras: palabrasDe(t.franquicia), prioridad: 1 },
    { id: t.id, palabras: palabrasDe(t.ultimos4), prioridad: 1 },
  ]);
  let id = mejorCoincidencia(tokens, opciones);
  const genericas = tokens.filter((t) => !t.usado && PALABRAS_TARJETA.has(t.n));
  if (!id && genericas.length && activas.length === 1) id = activas[0].id;
  // "con tarjeta visa": la palabra genérica sobra si ya hay tarjeta elegida.
  if (id) genericas.forEach((t) => (t.usado = true));
  return id;
}

function limpiarComercio(tokens) {
  const libres = tokens.filter((t) => !t.usado);
  while (libres.length && RELLENO.has(libres[0].n)) libres.shift();
  while (libres.length && RELLENO.has(libres[libres.length - 1].n)) libres.pop();
  return libres.map((t) => t.orig).join(' ');
}

function categoriaRapida(texto) {
  for (const palabra of palabrasDe(texto)) {
    const singular = palabra.replace(/(es|s)$/, '');
    const cat = CATEGORIA_POR_PALABRA[palabra] ?? CATEGORIA_POR_PALABRA[singular];
    if (cat) return cat;
  }
  return '';
}

/**
 * Interpreta una entrada rápida escrita o dictada.
 * @param {string} texto
 * @param {{accounts?:object[], tarjetas?:object[], reglas?:object[]}} datos
 * @param {{diccionario?:Record<string,string>, hoy?:string}} opciones
 */
export function parsearEntradaRapida(texto, datos = {}, { diccionario = {}, hoy } = {}) {
  const dia = hoy ?? diaBogota();
  const tokens = String(texto ?? '')
    .split(/\s+/)
    .map((orig) => orig.replace(/^[¿¡,;:]+|[.,;:!?]+$/g, ''))
    .filter(Boolean)
    .map((orig) => ({ orig, n: normalizar(orig), usado: false }));

  normalizarMontosDictados(tokens);
  const date = extraerFecha(tokens, dia);
  const cuotas = extraerCuotas(tokens);
  const identificadores = new Set(
    [...(datos.tarjetas ?? []), ...(datos.accounts ?? [])]
      .flatMap((x) => [x.ultimos4, x.ultimos4Debito])
      .filter((u) => /^\d{4}$/.test(String(u ?? '')))
      .map(String),
  );
  const monto = extraerMonto(tokens, identificadores);
  if (!monto) return { ok: false, error: 'No encontré un monto válido. Ejemplo: "almuerzo 18500 efectivo"' };

  const palabrasIngreso = extraerIngreso(tokens);
  const type = monto.ingreso || palabrasIngreso.length ? 'income' : 'expense';

  const cuentas = datos.accounts ?? [];
  const activas = (datos.tarjetas ?? []).filter((t) => t.estado !== 'cerrada' && t.activa !== false);
  let accountId = extraerCuenta(tokens, cuentas);
  let tarjetaId = type === 'expense' ? extraerTarjeta(tokens, activas) : null;
  if (!tarjetaId && cuotas != null && type === 'expense' && activas.length === 1) tarjetaId = activas[0].id;
  // A cuotas sin ninguna tarjeta activa: no hay dónde ponerlas; cargarlo a la cuenta sería falso.
  if (!tarjetaId && cuotas != null && cuotas > 1 && type === 'expense' && activas.length === 0)
    return {
      ok: false,
      error: 'Para registrar una compra a cuotas, agrega primero la tarjeta en Deudas › Tarjetas.',
    };
  // Cuotas sin saber en qué tarjeta: cargarlas a una cuenta perdería el plan. Mejor preguntar.
  if (!tarjetaId && cuotas != null && cuotas > 1 && type === 'expense' && activas.length > 1)
    return {
      ok: false,
      error: `¿En qué tarjeta? Escribe su nombre (${activas.map((t) => t.alias).join(', ')}).`,
    };
  // "tc" o "crédito" sin decir cuál (y sin cuenta nombrada): cargarlo al banco sería un error.
  const pideCredito = tokens.some((t) => !t.usado && (t.n === 'tc' || t.n === 'credito'));
  if (!tarjetaId && pideCredito && type === 'expense' && !accountId)
    return {
      ok: false,
      error: activas.length
        ? `¿En qué tarjeta? Escribe su nombre (${activas.map((t) => t.alias).join(', ')}).`
        : 'No tienes tarjetas de crédito activas. Agrégala en Deudas › Tarjetas.',
    };
  // Con tarjeta, la cuenta no se toca: el gasto sube la deuda, no baja el banco.
  if (tarjetaId) accountId = null;
  const cuentaDetectada = Boolean(accountId || tarjetaId);

  // "efectivo" sin cuenta de efectivo creada: la palabra no es parte del comercio.
  // Pagado en efectivo sin cuenta de efectivo: queda "sin cuenta" (cuenta como gasto, no baja
  // ningún saldo), en vez de descontarlo del banco.
  const dijoEfectivo = tokens.some((t) => !t.usado && PALABRAS_EFECTIVO.has(t.n));
  tokens.filter((t) => !t.usado && PALABRAS_EFECTIVO.has(t.n)).forEach((t) => (t.usado = true));
  if (!accountId && !tarjetaId && !dijoEfectivo) accountId = cuentas[0]?.id ?? null;

  const comercio = limpiarComercio(tokens);
  let category = '';
  if (comercio) {
    const sugerida = categorizar(comercio, '', datos.reglas ?? [], diccionario);
    if (sugerida.fuente === 'usuario' || sugerida.fuente === 'diccionario') category = sugerida.categoria;
  }
  if (!category && type === 'expense') category = categoriaRapida(comercio);
  if (!category && type === 'income')
    category = palabrasIngreso.map((p) => MAPA_INGRESO[p]).find(Boolean) ?? '';
  const categoriaSugerida = category || (type === 'income' ? 'Otros ingresos' : 'Otros');

  const confianza =
    Math.round(
      Math.min(1, 0.5 + (category ? 0.2 : 0) + (cuentaDetectada ? 0.15 : 0) + (comercio ? 0.15 : 0)) * 100,
    ) / 100;

  return {
    ok: true,
    type,
    amount: monto.monto,
    date,
    accountId,
    tarjetaId,
    cuotas: tarjetaId ? (cuotas ?? 1) : null,
    comercio,
    category,
    categoriaSugerida,
    cuentaDetectada,
    note: '',
    confianza,
  };
}

/**
 * Cuadre de efectivo: compara lo que dice la app con lo que hay en la billetera y propone el
 * movimiento que los iguala. No lo guarda.
 * @returns {{necesario:boolean, saldoActual:number, saldoReal:number, diferencia:number, movimiento:object|null}}
 */
export function calcularAjusteEfectivo(datos, saldoReal, { accountId, fecha } = {}) {
  const cuentas = datos.accounts ?? [];
  const cuenta = accountId
    ? cuentas.find((c) => c.id === accountId)
    : cuentas.find((c) => c.tipo === 'efectivo' || c.type === 'Efectivo');
  if (!cuenta) throw new Error('No tienes una cuenta de efectivo creada');
  const saldoActual = saldoCuenta(cuenta, movimientosHasta(datos.transactions ?? [], fecha ?? diaBogota()));
  const real = aEntero(saldoReal);
  if (real < 0) throw new Error('El saldo real no puede ser negativo');
  const diferencia = real - saldoActual;
  if (diferencia === 0)
    return { necesario: false, saldoActual, saldoReal: real, diferencia: 0, movimiento: null };
  const falta = diferencia < 0;
  return {
    necesario: true,
    saldoActual,
    saldoReal: real,
    diferencia,
    movimiento: {
      type: falta ? 'expense' : 'income',
      amount: Math.abs(diferencia),
      category: falta ? 'Otros' : 'Otros ingresos',
      comercio: 'Ajuste de efectivo',
      note: falta ? 'Cuadre de efectivo (gastos sin anotar)' : 'Cuadre de efectivo',
      accountId: cuenta.id,
      tarjetaId: null,
      method: 'Efectivo',
      date: fecha ?? diaBogota(),
      origen: 'manual',
      estado: 'confirmado',
      fuentes: [],
      esCuota: false,
    },
  };
}
