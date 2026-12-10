// Detección heurística del banco/producto de un extracto CSV/XLSX a partir de
// encabezados y metadatos (líneas previas). No depende de formatos exactos:
// suma puntos por palabras clave y devuelve el perfil con mayor puntaje.

function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

const GENERICOS = new Set(['\\bmonto\\b', '\\bfecha\\b', '\\bsaldo\\b', '\\bvalor\\b']);

export const PERFILES_BANCO = [
  {
    id: 'nu',
    nombre: 'Nu',
    tarjeta: true,
    meta: /\b(nu colombia|nubank|nu financiera|tarjeta nu)\b/,
    excluir: /\bcuenta nu\b/,
    encabezados: [/\bmonto\b/, /\bcuotas?\b/, /\bfecha de (compra|transaccion)\b/],
  },
  {
    id: 'nu_cuenta',
    nombre: 'Cuenta Nu',
    tarjeta: false,
    meta: /\bcuenta nu\b/,
    // Fecha, monto y saldo los tiene cualquier extracto (y el CSV de la propia app): solo cuentan
    // si los metadatos dicen "Cuenta Nu".
    requiereMeta: true,
    encabezados: [/\bmonto\b/, /\bfecha\b/, /\bsaldo\b/],
  },
  {
    id: 'davivienda',
    nombre: 'Davivienda',
    tarjeta: false,
    meta: /\bdavivienda\b|\bdaviplata\b/,
    encabezados: [/\btransaccion\b/, /\boficina\b/, /\bvalor (debito|credito)\b/],
  },
  {
    id: 'falabella',
    nombre: 'Banco Falabella',
    tarjeta: true,
    meta: /\bcmr\b|\bfalabella\b.*\btarjeta\b|\btarjeta\b.*\bfalabella\b/,
    encabezados: [/\bcuotas?\b/, /\bvalor cuota\b/, /\bsaldo (pendiente|por pagar)\b/],
  },
  {
    id: 'falabella_cuenta',
    nombre: 'Banco Falabella',
    tarjeta: false,
    meta: /\bfalabella\b/,
    encabezados: [],
  },
  {
    id: 'bancolombia_tc',
    nombre: 'Bancolombia tarjeta de crédito',
    tarjeta: true,
    meta: /\bbancolombia\b.*\btarjeta\b|\btarjeta\b.*\bbancolombia\b|\b(mastercard|visa|amex|american express)\b/,
    encabezados: [/\bvalor original\b/, /\bsaldo a diferir\b/, /\bautorizacion\b/, /\bcuotas?\b/],
  },
  {
    id: 'nequi',
    nombre: 'Nequi',
    tarjeta: false,
    meta: /\bnequi\b/,
    encabezados: [/\bfecha de movimiento\b/, /\bvalor\b/, /\bsaldo\b/],
  },
  {
    id: 'bancolombia',
    nombre: 'Bancolombia',
    tarjeta: false,
    // El extracto de ahorros que descarga la sucursal virtual no dice "Bancolombia": lo delatan su
    // resumen ("cupo sugerido") y la sucursal Coltabaco.
    meta: /\bbancolombia\b|\bcupo sugerido\b|\bcoltabaco\b/,
    encabezados: [/\bsucursal\b/, /\bdcto\b/, /\breferencia\b/],
  },
];

/**
 * @param {string[]} encabezados fila de encabezados detectada
 * @param {string} [metadatos] texto previo al encabezado (o inicio del archivo)
 * @returns {{id:string,nombre:string,tarjeta:boolean}|null}
 */
export function detectarBanco(encabezados = [], metadatos = '') {
  const meta = normalizar(metadatos);
  const cabecera = encabezados.map(normalizar);
  let mejor = null;
  for (const perfil of PERFILES_BANCO) {
    let puntos = perfil.meta.test(meta) && !perfil.excluir?.test(meta) ? 3 : 0;
    if (perfil.requiereMeta && !puntos) continue;
    // Fecha, monto, valor y saldo los tiene casi cualquier extracto: pesan la mitad.
    for (const patron of perfil.encabezados)
      if (cabecera.some((e) => patron.test(e))) puntos += GENERICOS.has(patron.source) ? 0.5 : 1;
    if (puntos >= 2 && (!mejor || puntos > mejor.puntos)) mejor = { puntos, perfil };
  }
  if (!mejor) return null;
  const { id, nombre, tarjeta } = mejor.perfil;
  return { id, nombre, tarjeta };
}
