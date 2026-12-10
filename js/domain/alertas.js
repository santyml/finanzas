/**
 * Alertas inteligentes locales: reglas estadísticas simples sobre los movimientos, sin red ni IA.
 *
 * 1. Gasto inusual: un pago muy por encima de lo normal en su categoría (mediana y MAD de los
 *    últimos meses, robustas frente a valores extremos).
 * 2. Cobro duplicado: mismo comercio y mismo monto en pocos días.
 * 3. Suscripción más cara: un cobro mensual estable cuyo último valor subió.
 * 4. Ritmo de categoría: al paso que vas, la categoría cerrará el mes por encima de su promedio.
 *
 * Todo es puro: recibe datos y `hoy` (`AAAA-MM-DD`) y devuelve alertas con un `id` estable, para
 * que el usuario pueda descartarlas y no vuelvan a aparecer.
 */

import { aEntero, formatear, mediana } from './money.js';
import { sumarMeses, ultimoDiaMes, diasEntre, sumarDias } from './fechas.js';
import { cuenta, estadisticasMes, promedioCategoria, TIPOS_GASTO, movimientosHasta } from './movimientos.js';
import { normalizarComercio } from './categorias.js';
import { detectarRecurrentes } from './presupuesto.js';

/** @typedef {{id:string, tipo:'inusual'|'duplicado'|'suscripcion'|'ritmo', severidad:'alta'|'media'|'baja',
 *   titulo:string, texto:string, accion:string, monto:number, fecha:string|null}} Alerta */

const PESO_SEVERIDAD = { alta: 0, media: 1, baja: 2 };
/** Factor que vuelve la MAD comparable con una desviación estándar en datos normales. */
const K_MAD = 1.4826;
/** Máximo de alertas descartadas que se recuerdan (las más antiguas se olvidan). */
export const MAX_DESCARTADAS = 500;

const esGasto = (t) => cuenta(t) && TIPOS_GASTO.has(t.type) && aEntero(t.amount) > 0;
const mesDe = (t) => String(t.date).slice(0, 7);
const nombreComercio = (t) => String(t.comercio || t.note || '').trim();
const pct = (n) => `${Math.round(n)} %`;

/** Mediana sin redondear: la MAD y el puntaje robusto necesitan el valor exacto. */
export { mediana };

/** Desviación absoluta mediana respecto a la mediana. */
export function mad(valores) {
  const med = mediana(valores);
  return mediana(valores.map((v) => Math.abs(v - med)));
}

/**
 * Pagos del mes actual muy por encima de lo habitual en su categoría.
 * Se compara cada pago con los pagos de la misma categoría de los `meses` anteriores: es inusual si
 * su puntaje robusto `(x − mediana) / (1,4826·MAD)` supera `umbral` y además es al menos `factor`
 * veces la mediana (para no alertar por diferencias pequeñas cuando los pagos son muy parejos).
 * @returns {Alerta[]}
 */
export function gastosInusuales(
  transacciones,
  hoy,
  { meses = 6, umbral = 3.5, factor = 2, minimo = 5 } = {},
) {
  const mes = hoy.slice(0, 7);
  const desde = sumarMeses(mes, -meses);
  const historia = new Map();
  for (const t of transacciones) {
    const m = mesDe(t);
    if (!esGasto(t) || m < desde || m >= mes) continue;
    const cat = t.category || 'Otros';
    if (!historia.has(cat)) historia.set(cat, []);
    historia.get(cat).push(aEntero(t.amount));
  }
  const salida = [];
  for (const t of transacciones) {
    if (!esGasto(t) || mesDe(t) !== mes || String(t.date) > hoy) continue;
    const cat = t.category || 'Otros';
    const previos = historia.get(cat) || [];
    if (previos.length < minimo) continue;
    const x = aEntero(t.amount);
    const med = mediana(previos);
    const escala = K_MAD * mad(previos);
    // Con pagos idénticos la MAD es 0: basta con superar el factor sobre la mediana.
    const puntaje = escala > 0 ? (x - med) / escala : Infinity;
    if (puntaje < umbral || x < med * factor) continue;
    const veces = med > 0 ? x / med : 0;
    const comercio = nombreComercio(t);
    salida.push({
      id: `inusual:${t.id ?? `${t.date}:${x}:${cat}`}`,
      tipo: 'inusual',
      severidad: veces >= 5 ? 'alta' : 'media',
      titulo: `Gasto inusual en ${cat}`,
      texto:
        `${comercio ? `El pago en ${comercio}` : 'Un pago'} del ${t.date} por ${formatear(x)} es ` +
        `${veces.toFixed(1).replace('.', ',')} veces lo que sueles gastar por pago en ${cat} ` +
        `(normalmente unos ${formatear(med)}).`,
      accion:
        'Revisa que lo reconozcas y que esté bien categorizado. Si no lo hiciste tú, comunícate con tu banco.',
      monto: x,
      fecha: String(t.date),
    });
  }
  return salida;
}

/**
 * Posibles cobros duplicados: mismo comercio y mismo monto con `dias` días o menos de diferencia,
 * mirando los últimos `ventana` días.
 * @returns {Alerta[]}
 */
export function cobrosDuplicados(transacciones, hoy, { dias = 3, ventana = 30 } = {}) {
  const desde = sumarDias(hoy, -ventana);
  const grupos = new Map();
  for (const t of transacciones) {
    const fecha = String(t.date).slice(0, 10);
    if (!esGasto(t) || fecha < desde || fecha > hoy) continue;
    // Los intereses causados por cuotas se repiten por diseño: no son cobros dobles.
    if (t.causacionId || t.origen === 'causacion') continue;
    const comercio = normalizarComercio(nombreComercio(t));
    if (!comercio) continue;
    const clave = `${comercio}|${aEntero(t.amount)}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(t);
  }
  const salida = [];
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    lista.sort(
      (a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)),
    );
    for (let i = 1; i < lista.length; i++) {
      const a = lista[i - 1];
      const b = lista[i];
      const separacion = diasEntre(String(a.date).slice(0, 10), String(b.date).slice(0, 10));
      if (separacion > dias) continue;
      // Las partes de una misma división son un solo cobro del banco.
      if ((a.divididoDe ?? a.id) === (b.divididoDe ?? b.id)) continue;
      const x = aEntero(b.amount);
      const cuando =
        separacion === 0
          ? 'el mismo día'
          : `con ${separacion} ${separacion === 1 ? 'día' : 'días'} de diferencia`;
      salida.push({
        id: `duplicado:${[a.id, b.id].map(String).sort().join(':')}`,
        tipo: 'duplicado',
        severidad: 'alta',
        titulo: `Posible cobro doble en ${nombreComercio(b)}`,
        texto: `Hay dos cobros de ${formatear(x)} en ${nombreComercio(b)} ${cuando} (${a.date} y ${b.date}).`,
        accion:
          'Confirma si fueron dos compras distintas. Si es un error, pide la reversión al comercio o al banco, y descarta el repetido aquí.',
        monto: x,
        fecha: String(b.date),
      });
    }
  }
  return salida;
}

/**
 * Suscripciones o cobros mensuales cuyo último valor subió. Un comercio cuenta como suscripción si
 * cobró al menos `minMeses` meses antes del último cobro con montos parejos (±`tolerancia`); se
 * alerta si el último cobro (de este mes o el anterior) supera ese valor habitual en `subida` o más.
 * @returns {Alerta[]}
 */
export function subidasSuscripcion(
  transacciones,
  hoy,
  { minMeses = 2, tolerancia = 0.05, subida = 0.03 } = {},
) {
  const mes = hoy.slice(0, 7);
  const porComercio = new Map();
  for (const t of transacciones) {
    if (!esGasto(t) || String(t.date) > hoy) continue;
    const clave = normalizarComercio(nombreComercio(t));
    if (!clave) continue;
    if (!porComercio.has(clave)) porComercio.set(clave, { nombre: nombreComercio(t), meses: new Map() });
    const g = porComercio.get(clave);
    const m = mesDe(t);
    g.meses.set(m, (g.meses.get(m) || 0) + aEntero(t.amount));
    if (m >= [...g.meses.keys()].sort().at(-1)) g.nombre = nombreComercio(t);
  }
  const salida = [];
  for (const [clave, g] of porComercio) {
    const meses = [...g.meses.keys()].sort();
    const ultimo = meses.at(-1);
    if (ultimo !== mes && ultimo !== sumarMeses(mes, -1)) continue;
    // Los meses anteriores deben ser consecutivos hasta el último cobro.
    const previos = [];
    for (let k = 1; k <= 12; k++) {
      const m = sumarMeses(ultimo, -k);
      if (!g.meses.has(m)) break;
      previos.push(g.meses.get(m));
    }
    if (previos.length < minMeses) continue;
    const habitual = mediana(previos.slice(0, 6));
    if (!(habitual > 0) || !previos.slice(0, 6).every((v) => Math.abs(v - habitual) <= habitual * tolerancia))
      continue;
    const actual = g.meses.get(ultimo);
    const aumento = (actual - habitual) / habitual;
    // Casi el doble suele ser un cobro repetido o una compra extra, no un cambio de precio.
    if (aumento < subida || aumento >= 0.9) continue;
    salida.push({
      id: `suscripcion:${clave}:${ultimo}`,
      tipo: 'suscripcion',
      severidad: aumento >= 0.2 ? 'alta' : 'media',
      titulo: `${g.nombre} subió de precio`,
      texto:
        `El cobro de ${g.nombre} pasó de ${formatear(habitual)} a ${formatear(actual)} ` +
        `(+${pct(aumento * 100)}, ${formatear((actual - habitual) * 12)} más al año).`,
      accion: '¿Todavía la usas? Revisa si hay un plan más barato o cancélala si ya no le sacas provecho.',
      monto: actual - habitual,
      fecha: null,
    });
  }
  return salida;
}

/**
 * Categorías que, al ritmo actual, van a cerrar el mes por encima de su promedio mensual.
 * El promedio es `promedioCategoria` (el mismo de Análisis: últimos `meses` meses cerrados con datos;
 * se exigen `minMeses`) y el gasto del mes, el de `estadisticasMes`, igual que en Análisis.
 * La proyección separa los cobros recurrentes (ya llegaron, no se repiten) del gasto variable,
 * que se extiende al resto del mes con el ritmo diario. Antes del día `diaMinimo` no se alerta,
 * salvo que la categoría ya haya superado su promedio.
 * @returns {Alerta[]}
 */
export function ritmoCategorias(
  transacciones,
  hoy,
  { meses = 3, minMeses = 3, margen = 0.15, diaMinimo = 7, montoMinimo = 50000 } = {},
) {
  const mes = hoy.slice(0, 7);
  const dia = Number(hoy.slice(8, 10));
  const diasMes = ultimoDiaMes(mes);
  // El ritmo es de lo gastado hasta hoy: un gasto programado para el día 25 todavía no ocurrió.
  transacciones = movimientosHasta(transacciones, hoy);
  const recurrentes = new Set(detectarRecurrentes(transacciones, mes).map((r) => r.comercio));
  const { byCategory } = estadisticasMes(transacciones, mes);
  const fijos = new Map();
  for (const t of transacciones) {
    if (!cuenta(t) || !TIPOS_GASTO.has(t.type) || mesDe(t) !== mes) continue;
    // Un cobro fijo de la app (fijoId) tampoco se extrapola día a día, como en proyeccionCierre.
    if (!t.fijoId && !recurrentes.has(normalizarComercio(nombreComercio(t)))) continue;
    const cat = t.category || 'Otros';
    fijos.set(cat, (fijos.get(cat) || 0) + aEntero(t.amount));
  }
  const actual = new Map(
    Object.entries(byCategory).map(([cat, total]) => [cat, { total, fijo: fijos.get(cat) || 0 }]),
  );
  const salida = [];
  for (const [cat, a] of actual) {
    const { promedio, meses: usados } = promedioCategoria(transacciones, cat, mes, { meses });
    if (usados < minMeses || promedio < montoMinimo) continue;
    const variable = a.total - a.fijo;
    const proyectado = a.total + Math.round((variable / dia) * (diasMes - dia));
    const yaSupero = a.total > promedio;
    if (!yaSupero && (dia < diaMinimo || proyectado <= promedio * (1 + margen))) continue;
    const exceso = (yaSupero ? a.total : proyectado) - promedio;
    salida.push({
      id: `ritmo:${cat}:${mes}`,
      tipo: 'ritmo',
      severidad: yaSupero ? 'alta' : exceso >= promedio * 0.5 ? 'media' : 'baja',
      titulo: yaSupero ? `${cat} ya superó su promedio` : `${cat} va por encima de lo normal`,
      texto: yaSupero
        ? `Llevas ${formatear(a.total)} en ${cat} este mes y tu promedio mensual es ${formatear(promedio)}: ` +
          `ya vas ${formatear(exceso)} por encima, y faltan ${diasMes - dia} días.`
        : `Llevas ${formatear(a.total)} en ${cat} al día ${dia}. A este ritmo cerrarías el mes en unos ` +
          `${formatear(proyectado)}, ${formatear(exceso)} más que tu promedio de ${formatear(promedio)}.`,
      accion: yaSupero
        ? `Frena el gasto en ${cat} lo que queda del mes o ajusta tu presupuesto si el cambio es permanente.`
        : `Para quedar en tu promedio te quedan ${formatear(Math.max(0, promedio - a.total))} en ${cat} hasta fin de mes.`,
      monto: exceso,
      fecha: null,
    });
  }
  return salida;
}

/**
 * Todas las alertas vigentes, sin las descartadas, de la más grave a la más leve (y dentro de la
 * misma gravedad, la de mayor monto primero).
 * @param {{transactions?:object[], settings?:{alertasDescartadas?:string[]}}} datos
 * @param {string} hoy `AAAA-MM-DD`
 * @returns {Alerta[]}
 */
export function generarAlertas(datos, hoy) {
  const tx = datos?.transactions ?? [];
  const descartadas = new Set(datos?.settings?.alertasDescartadas ?? []);
  return [
    ...cobrosDuplicados(tx, hoy),
    ...gastosInusuales(tx, hoy),
    ...subidasSuscripcion(tx, hoy),
    ...ritmoCategorias(tx, hoy),
  ]
    .filter((a) => !descartadas.has(a.id))
    .sort((a, b) => PESO_SEVERIDAD[a.severidad] - PESO_SEVERIDAD[b.severidad] || b.monto - a.monto);
}

/**
 * Lista de descartadas con `id` agregado al final (sin repetir), limitada a las `MAX_DESCARTADAS`
 * más recientes. No modifica la lista original.
 * @param {string[]|undefined} descartadas
 * @param {string} id
 * @returns {string[]}
 */
export function descartar(descartadas, id) {
  const lista = (Array.isArray(descartadas) ? descartadas : []).filter((x) => x !== id);
  lista.push(id);
  return lista.slice(-MAX_DESCARTADAS);
}
