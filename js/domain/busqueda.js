/**
 * Búsqueda global (paleta de comandos): interpreta lo que la persona escribe y busca en movimientos
 * y en acciones de la app. Todo es puro: sin DOM ni fechas implícitas (el "hoy" llega como dato).
 *
 * Una consulta mezcla, en cualquier orden:
 * - texto libre ("éxito", "arriendo", "nequi"), sin importar tildes ni mayúsculas;
 * - un monto aproximado a la colombiana ("45000", "45.000", "$45.000", "45k", "45 mil", "1,5m",
 *   "2 millones", "3 palos");
 * - un mes ("dic", "diciembre", "dic 2025", "2025-12") o "hoy" / "ayer".
 */

import { interpretarMonto } from './money.js';
import { diaBogota, sumarDias, ultimoDiaMes } from './fechas.js';
import { etiquetasDe } from './etiquetas.js';
import { cuenta } from './movimientos.js';

/** Minúsculas, sin tildes y con espacios simples. La ñ se conserva como n (como el resto de la app). */
export function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const MESES = [
  ['enero', 'ene'],
  ['febrero', 'feb'],
  ['marzo', 'mar'],
  ['abril', 'abr'],
  ['mayo', 'may'],
  ['junio', 'jun'],
  ['julio', 'jul'],
  ['agosto', 'ago'],
  ['septiembre', 'sep', 'sept', 'setiembre'],
  ['octubre', 'oct'],
  ['noviembre', 'nov'],
  ['diciembre', 'dic'],
];
const MES_POR_PALABRA = new Map(MESES.flatMap((nombres, i) => nombres.map((n) => [n, i + 1])));

const MULTIPLICADORES = new Map([
  ['k', 1000],
  ['mil', 1000],
  ['m', 1000000],
  ['mm', 1000000],
  ['millon', 1000000],
  ['millones', 1000000],
  ['palo', 1000000],
  ['palos', 1000000],
]);

const ANIO_RE = /^(19|20)\d{2}$/;

/** "1,5" o "1.5" con sufijo es un decimal; "1.500" sin sufijo son miles (lo resuelve interpretarMonto). */
function numeroConSufijo(base, sufijo) {
  const mult = MULTIPLICADORES.get(sufijo);
  const valor = Number(base.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  if (!mult || !Number.isFinite(valor)) return null;
  return Math.round(valor * mult);
}

/**
 * Lee un monto colombiano escrito por una persona. Devuelve null si el texto no parece un monto
 * (un número suelto menor a 1.000 se trata como texto: puede ser "éxito 3" o un día).
 * @param {string} texto
 * @returns {number|null}
 */
export function interpretarMontoBusqueda(texto) {
  const crudo = normalizar(texto);
  // Un año suelto ("2025") no es monto salvo que lleve "$".
  if (ANIO_RE.test(crudo)) return null;
  const t = crudo.replace(/^\$\s*/, '').replace(/^cop\s*/, '');
  const conSufijo = t.match(/^(\d+(?:[.,]\d+)*)\s*(k|mil|mm|m|millon|millones|palos?)$/);
  if (conSufijo) return numeroConSufijo(conSufijo[1], conSufijo[2]);
  if (!/^\d{1,3}(?:[.,]\d{3})+$|^\d+$/.test(t)) return null;
  const valor = interpretarMonto(t);
  return valor != null && valor >= 1000 ? valor : null;
}

/** true si `tok` es un año plausible: 19xx/20xx y no más allá del año siguiente a `anioHoy`. */
export function esAnio(tok, anioHoy) {
  return ANIO_RE.test(tok) && Number(tok) <= anioHoy + 1;
}

/** Margen de "aproximado": 5 % del valor, mínimo $1.000. */
export const tolerancia = (valor) => Math.max(1000, Math.round(valor * 0.05));

/**
 * Convierte el texto en una consulta estructurada.
 * @param {string} texto
 * @param {{hoy?: string}} [opciones] hoy en formato YYYY-MM-DD (por defecto, el reloj del sistema)
 * @returns {{texto:string, terminos:string[], monto:null|{valor:number,min:number,max:number},
 *   rango:null|{desde:string,hasta:string,etiqueta:string}, vacia:boolean}}
 */
export function interpretarConsulta(texto, { hoy = diaBogota() } = {}) {
  const tokens = normalizar(texto).split(' ').filter(Boolean);
  const terminos = [];
  let monto = null;
  let rango = null;
  const [anioHoy, mesHoy] = hoy.split('-').map(Number);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const sig = tokens[i + 1];
    // "45 mil", "2 millones": número y sufijo separados.
    if (!monto && sig && MULTIPLICADORES.has(sig) && /^\$?\d+(?:[.,]\d+)?$/.test(tok)) {
      const valor = numeroConSufijo(tok.replace('$', ''), sig);
      if (valor) {
        monto = { valor, min: valor - tolerancia(valor), max: valor + tolerancia(valor) };
        i++;
        continue;
      }
    }
    if (!rango && (tok === 'hoy' || tok === 'ayer')) {
      const dia = tok === 'hoy' ? hoy : sumarDias(hoy, -1);
      rango = { desde: dia, hasta: dia, etiqueta: tok };
      continue;
    }
    const iso = !rango && tok.match(/^(\d{4})-(\d{2})$/);
    if (iso && Number(iso[2]) >= 1 && Number(iso[2]) <= 12) {
      const mes = `${iso[1]}-${iso[2]}`;
      rango = { desde: `${mes}-01`, hasta: `${mes}-${ultimoDiaMes(mes)}`, etiqueta: mes };
      continue;
    }
    const numMes = !rango && MES_POR_PALABRA.get(tok.replace(/\.$/, ''));
    if (numMes) {
      let anio = numMes > mesHoy ? anioHoy - 1 : anioHoy;
      if (sig && esAnio(sig, anioHoy)) {
        anio = Number(sig);
        i++;
      }
      const mes = `${anio}-${String(numMes).padStart(2, '0')}`;
      rango = { desde: `${mes}-01`, hasta: `${mes}-${ultimoDiaMes(mes)}`, etiqueta: mes };
      continue;
    }
    if (!rango && esAnio(tok, anioHoy)) {
      const numMesSig = sig && MES_POR_PALABRA.get(sig.replace(/\.$/, ''));
      if (numMesSig) {
        const mes = `${tok}-${String(numMesSig).padStart(2, '0')}`;
        rango = { desde: `${mes}-01`, hasta: `${mes}-${ultimoDiaMes(mes)}`, etiqueta: mes };
        i++;
      } else {
        rango = { desde: `${tok}-01-01`, hasta: `${tok}-12-31`, etiqueta: tok };
      }
      continue;
    }
    const valor = monto ? null : interpretarMontoBusqueda(tok);
    if (valor != null) {
      monto = { valor, min: valor - tolerancia(valor), max: valor + tolerancia(valor) };
      continue;
    }
    terminos.push(tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || tok);
  }
  return { texto: String(texto ?? ''), terminos, monto, rango, vacia: !terminos.length && !monto && !rango };
}

const TIPO_TEXTO = {
  income: 'ingreso',
  expense: 'gasto',
  interes: 'gasto intereses',
  cuota_manejo: 'gasto cuota de manejo',
  transferencia: 'traslado transferencia',
  pago_tarjeta: 'pago tarjeta',
  pago_deuda: 'abono deuda',
  avance: 'avance tarjeta',
  transfer_in: 'abono bolsillo meta',
  withdraw_out: 'retiro bolsillo meta',
};
const ES_GASTO = new Set(['expense', 'interes', 'cuota_manejo']);
// La otra mitad de un abono/retiro duplicaría el resultado; el historial tampoco la muestra.
const OCULTOS = new Set(['transfer_out', 'withdraw_in']);

/**
 * Texto en el que se busca un movimiento: comercio, concepto, categoría, etiquetas, cuenta, tarjeta
 * y tipo.
 */
export function textoMovimiento(t, datos = {}) {
  const cuenta = (id) => (datos.accounts ?? []).find((a) => a.id === id)?.name;
  const tarjeta = t.tarjetaId ? (datos.tarjetas ?? []).find((x) => x.id === t.tarjetaId)?.alias : null;
  const deuda = t.deudaId ? (datos.deudas ?? []).find((d) => d.id === t.deudaId)?.nombre : null;
  return normalizar(
    [
      t.comercio,
      t.note,
      t.descripcion,
      t.category,
      ...etiquetasDe(t),
      t.method,
      cuenta(t.accountId),
      cuenta(t.cuentaDestinoId),
      tarjeta,
      deuda,
      TIPO_TEXTO[t.type],
    ]
      .filter(Boolean)
      .join(' '),
  );
}

/**
 * ¿El movimiento cumple la consulta? Todos los términos deben aparecer (búsqueda "y"). Los
 * descartados no aparecen: para la app no existen.
 */
export function coincideMovimiento(t, consulta, datos = {}) {
  if (consulta.vacia || OCULTOS.has(t.type) || t.estado === 'descartado') return false;
  if (consulta.rango && !(t.date >= consulta.rango.desde && t.date <= consulta.rango.hasta)) return false;
  const monto = Number(t.amount) || 0;
  if (consulta.monto && (monto < consulta.monto.min || monto > consulta.monto.max)) return false;
  if (!consulta.terminos.length) return true;
  const texto = textoMovimiento(t, datos);
  return consulta.terminos.every((term) => texto.includes(term));
}

/**
 * Busca movimientos: los más recientes primero, con el total encontrado (no solo los mostrados).
 * Los totales de ingresos y gastos suman solo lo que cuenta (un pendiente aparece, pero no suma).
 * @returns {{items:object[], total:number, ingresos:number, gastos:number}}
 */
export function buscarMovimientos(datos, consulta, { limite = 30 } = {}) {
  const encontrados = (datos.transactions ?? [])
    .filter((t) => coincideMovimiento(t, consulta, datos))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  let ingresos = 0;
  let gastos = 0;
  for (const t of encontrados) {
    if (!cuenta(t)) continue;
    if (t.type === 'income') ingresos += Number(t.amount) || 0;
    else if (ES_GASTO.has(t.type)) gastos += Number(t.amount) || 0;
  }
  return { items: encontrados.slice(0, limite), total: encontrados.length, ingresos, gastos };
}

/**
 * Filtra acciones `{id, titulo, palabras?}`. Sin consulta devuelve todas; con consulta, las que
 * contienen todos los términos, primero las que empiezan por el primero.
 */
export function buscarAcciones(acciones, consulta) {
  if (consulta.vacia) return [...acciones];
  // Una acción no tiene monto ni fecha: solo se busca por texto.
  if (!consulta.terminos.length) return [];
  const puntuadas = [];
  for (const accion of acciones) {
    const titulo = normalizar(accion.titulo);
    const texto = `${titulo} ${normalizar((accion.palabras ?? []).join(' '))}`;
    if (!consulta.terminos.every((term) => texto.includes(term))) continue;
    const primero = consulta.terminos[0];
    const puntos = titulo.startsWith(primero)
      ? 2
      : titulo.split(' ').some((p) => p.startsWith(primero))
        ? 1
        : 0;
    puntuadas.push({ accion, puntos });
  }
  return puntuadas.sort((a, b) => b.puntos - a.puntos).map((x) => x.accion);
}

/**
 * Búsqueda completa: grupos de acciones y movimientos, más el total de resultados.
 * @param {object} datos los datos de la app (transactions, accounts, tarjetas, deudas)
 * @param {string} texto lo que escribió la persona
 * @param {{hoy?:string, acciones?:object[], limite?:number}} [opciones]
 */
export function buscar(datos, texto, { hoy, acciones = [], limite = 30 } = {}) {
  const consulta = interpretarConsulta(texto, hoy ? { hoy } : undefined);
  const accionesEncontradas = buscarAcciones(acciones, consulta);
  const movimientos = consulta.vacia
    ? { items: [], total: 0, ingresos: 0, gastos: 0 }
    : buscarMovimientos(datos, consulta, { limite });
  return {
    consulta,
    acciones: accionesEncontradas,
    movimientos,
    total: accionesEncontradas.length + movimientos.total,
  };
}
