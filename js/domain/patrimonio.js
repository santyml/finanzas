/**
 * Patrimonio neto en el tiempo y plan de las metas de ahorro.
 *
 * Todo se reconstruye desde el historial: el patrimonio al cierre de cada mes es el que daría
 * `patrimonio()` con solo los movimientos hasta ese día. Es una aproximación en un punto: los
 * saldos iniciales de cuentas, bolsillos, tarjetas y deudas se toman como existentes desde el
 * primer mes con datos (no guardamos cuándo se crearon). Los CDT cuentan desde su `startDate`.
 */

import { aEntero, sumar, formatear } from './money.js';
import { sumarMeses, diaDelMes, diasEntre, plural } from './fechas.js';
import { cuenta } from './movimientos.js';
import { patrimonio, saldoRecurso, datosAlCorte } from './presupuesto.js';
import { vencimientoCdt } from './deudas.js';

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** `2026-03` → `mar 26`. */
export function etiquetaMes(mes) {
  return `${MESES_CORTOS[Number(mes.slice(5, 7)) - 1]} ${mes.slice(2, 4)}`;
}

const MES_VALIDO = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Índice absoluto de un `AAAA-MM` (para restar meses). */
function indiceMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return a * 12 + (m - 1);
}

/** Meses completos entre dos `AAAA-MM` (`b` − `a`). */
export function mesesEntre(a, b) {
  return indiceMes(b) - indiceMes(a);
}

/**
 * Patrimonio neto al cierre de cada mes, desde el primer mes con movimientos hasta `mesActual`
 * (el actual, a la fecha), con la variación frente al mes anterior. Es la única serie histórica de
 * la app: la tarjeta de Patrimonio toma de aquí su variación y su último punto.
 * @param {object} datos
 * @param {string} mesActual `AAAA-MM`
 * @param {{maxMeses?:number, hoy?:string}} [opciones] `maxMeses` limita la serie a los últimos
 *   meses; con `hoy` (`AAAA-MM-DD`) el mes actual se corta en ese día, como `patrimonio(datos, {corte: hoy})`.
 * @returns {Array<{mes:string, neto:number, activos:number, pasivos:number, variacion:number|null, variacionPct:number|null}>}
 */
export function serieNetoMensual(datos, mesActual, { maxMeses = 24, hoy } = {}) {
  // Un movimiento descartado o en revisión no abre la serie (no cuenta).
  const meses = datos.transactions
    .filter(cuenta)
    .map((t) => String(t.date).slice(0, 7))
    .filter((m) => MES_VALIDO.test(m));
  if (!meses.length) return [];
  let primero = meses.reduce((a, b) => (a < b ? a : b));
  if (primero > mesActual) return [];
  const tope = sumarMeses(mesActual, -(Math.max(1, maxMeses) - 1));
  if (primero < tope) primero = tope;
  const salida = [];
  let previo = null;
  for (let mes = primero; mes <= mesActual; mes = sumarMeses(mes, 1)) {
    const finMes = diaDelMes(mes, 31);
    const corte = hoy && hoy < finMes ? hoy : finMes;
    const p = patrimonio(datos, { corte });
    const variacion = previo ? p.neto - previo.neto : null;
    const variacionPct =
      previo && previo.neto !== 0 ? Math.round((variacion / Math.abs(previo.neto)) * 1000) / 10 : null;
    previo = { mes, neto: p.neto, activos: p.activos, pasivos: p.pasivos, variacion, variacionPct };
    salida.push(previo);
  }
  return salida;
}

/**
 * Lo que muestra la tarjeta de Patrimonio: el patrimonio a hoy (con su desglose) y la variación
 * tomada de la serie (último punto − penúltimo), de modo que coincide con el gráfico de evolución.
 * @param {string} hoy `AAAA-MM-DD`
 * @returns {{actual:object, serie:Array<object>, variacion:number|null, mesPrevio:string|null}}
 */
export function resumenPatrimonio(datos, hoy, { maxMeses = 12 } = {}) {
  const actual = patrimonio(datos, { corte: hoy });
  const serie = serieNetoMensual(datos, hoy.slice(0, 7), { maxMeses, hoy });
  const n = serie.length;
  return {
    actual,
    serie,
    variacion: n >= 2 ? serie[n - 1].neto - serie[n - 2].neto : null,
    mesPrevio: n >= 2 ? serie[n - 2].mes : null,
  };
}

/** Resumen de la serie: cambio total, mejor y peor mes. */
export function resumenSerie(serie) {
  if (serie.length < 2) return null;
  const conVariacion = serie.filter((x) => x.variacion != null);
  const mejor = conVariacion.reduce((a, b) => (b.variacion > a.variacion ? b : a));
  const peor = conVariacion.reduce((a, b) => (b.variacion < a.variacion ? b : a));
  const cambioTotal = serie[serie.length - 1].neto - serie[0].neto;
  return {
    cambioTotal,
    promedioMensual: Math.round(cambioTotal / (serie.length - 1)),
    mejor: { mes: mejor.mes, variacion: mejor.variacion },
    peor: { mes: peor.mes, variacion: peor.variacion },
  };
}

/** Lo que cuenta para una meta: abonos propios (si aplica), bolsillos y CDT asociados. */
function fuentesMeta(meta) {
  return [
    ...(meta.includeContributions === false ? [] : [['goal', meta.id]]),
    ...(meta.pocketIds || []).map((id) => ['pocket', id]),
    ...(meta.investmentIds || []).map((id) => ['investment', id]),
  ];
}

/** Saldo de una meta; con `corte` (hoy), como lo muestran Ahorro e Inicio: sin abonos futuros. */
export function saldoMeta(datos, meta, corte) {
  if (corte) {
    datos = datosAlCorte(datos, corte);
    meta = {
      ...meta,
      contributions: (meta.contributions || []).filter((c) => !c.date || String(c.date) <= corte),
    };
  }
  const tx = datos.transactions;
  let total = 0;
  // El dinero abonado a la propia meta siempre es de la meta (también suma al patrimonio), aunque
  // luego se desmarquen los abonos manuales para seguirla con bolsillos o CDT.
  const propio = sumar((meta.contributions || []).map((c) => c.amount)) + saldoRecurso(tx, 'goal', meta.id);
  if (meta.includeContributions !== false || propio !== 0) total += propio;
  for (const id of meta.pocketIds || []) {
    const p = (datos.pockets || []).find((x) => x.id === id);
    if (p) total += aEntero(p.startBalance) + saldoRecurso(tx, 'pocket', id);
  }
  for (const id of meta.investmentIds || []) {
    const i = (datos.investments || []).find((x) => x.id === id);
    if (i) total += aEntero(i.amount) + saldoRecurso(tx, 'investment', id);
  }
  return total;
}

/**
 * Ritmo de ahorro de la meta: aporte neto promedio (abonos − retiros a sus fuentes) en los
 * últimos `meses` meses completos antes de `mesActual`.
 */
export function ritmoMeta(datos, meta, mesActual, meses = 3) {
  const desde = sumarMeses(mesActual, -meses);
  const fuentes = new Set(fuentesMeta(meta).map(([t, id]) => `${t}:${id}`));
  let neto = 0;
  for (const t of datos.transactions) {
    const mes = String(t.date).slice(0, 7);
    if (!cuenta(t) || mes < desde || mes >= mesActual || !fuentes.has(`${t.targetType}:${t.targetId}`))
      continue;
    if (t.type === 'transfer_in') neto += aEntero(t.amount);
    else if (t.type === 'withdraw_out') neto -= aEntero(t.amount);
  }
  // Los abonos "legacy" guardados dentro de la meta también cuentan si tienen fecha.
  if (meta.includeContributions !== false)
    for (const c of meta.contributions || []) {
      const mes = String(c.date || '').slice(0, 7);
      if (mes >= desde && mes < mesActual) neto += aEntero(c.amount);
    }
  return Math.round(neto / meses);
}

/**
 * Plan de una meta de ahorro.
 * @param {{target:number, targetDate?:string}} meta
 * @param {{actual:number, ritmo:number, hoy:string}} contexto `hoy` en `AAAA-MM-DD`
 * @returns {{restante:number, porcentaje:number, mesesRestantes:number|null, aporteNecesario:number|null,
 *   fechaEstimada:string|null, mesesAlRitmo:number|null, estado:'alcanzada'|'a_tiempo'|'atrasada'|'sin_fecha'}}
 *   `aporteNecesario`: lo que hay que ahorrar cada mes, contando el actual, para llegar en la fecha.
 *   `fechaEstimada`: mes `AAAA-MM` en que se llega al ritmo actual (null si el ritmo no es positivo).
 */
export function planMeta(meta, { actual, ritmo, hoy }) {
  const objetivo = aEntero(meta.target);
  const restante = Math.max(0, objetivo - aEntero(actual));
  const porcentaje = objetivo > 0 ? Math.min(100, Math.round((aEntero(actual) / objetivo) * 100)) : 0;
  const mesHoy = hoy.slice(0, 7);
  const fechaValida = typeof meta.targetDate === 'string' && MES_VALIDO.test(meta.targetDate.slice(0, 7));
  const mesObjetivo = fechaValida ? meta.targetDate.slice(0, 7) : null;
  // Con día: si la fecha ya pasó (aunque sea este mes), no queda tiempo para aportar.
  const fechaPasada = fechaValida && /^\d{4}-\d{2}-\d{2}$/.test(meta.targetDate) && meta.targetDate < hoy;
  const mesesRestantes = mesObjetivo
    ? fechaPasada
      ? 0
      : Math.max(0, mesesEntre(mesHoy, mesObjetivo) + 1)
    : null;
  const mesesAlRitmo = restante === 0 ? 0 : ritmo > 0 ? Math.ceil(restante / ritmo) : null;
  // El mes en curso cuenta como el primero de aporte: al ritmo actual se llega en el mes N−1 desde hoy.
  const fechaEstimada = mesesAlRitmo == null ? null : sumarMeses(mesHoy, Math.max(0, mesesAlRitmo - 1));
  if (restante === 0)
    return {
      restante,
      porcentaje,
      mesesRestantes,
      aporteNecesario: 0,
      fechaEstimada: mesHoy,
      mesesAlRitmo,
      estado: 'alcanzada',
    };
  if (!mesObjetivo)
    return {
      restante,
      porcentaje,
      mesesRestantes,
      aporteNecesario: null,
      fechaEstimada,
      mesesAlRitmo,
      estado: 'sin_fecha',
    };
  const vencida = mesesRestantes === 0;
  const aporteNecesario = vencida ? restante : Math.ceil(restante / mesesRestantes);
  const aTiempo = !vencida && fechaEstimada != null && fechaEstimada <= mesObjetivo;
  return {
    restante,
    porcentaje,
    mesesRestantes,
    aporteNecesario,
    fechaEstimada,
    mesesAlRitmo,
    estado: aTiempo ? 'a_tiempo' : 'atrasada',
  };
}

/** Plan de todas las metas, con su saldo y ritmo calculados desde el historial. */
export function planesMetas(datos, hoy, meses = 3) {
  const mes = hoy.slice(0, 7);
  return (datos.goals || []).map((meta) => {
    // El saldo se corta en hoy, igual que el patrimonio: un abono futuro cuenta cuando llegue.
    const actual = saldoMeta(datos, meta, hoy);
    const ritmo = ritmoMeta(datos, meta, mes, meses);
    return {
      id: meta.id,
      nombre: meta.name,
      objetivo: aEntero(meta.target),
      actual,
      ritmo,
      ...planMeta(meta, { actual, ritmo, hoy }),
    };
  });
}

/**
 * Texto del plan de una meta (resultado de `planesMetas`). Es el mismo en Inicio y en Ahorro.
 * @param {{estado:string, ritmo:number, fechaEstimada:string|null, mesesRestantes:number|null,
 *   restante:number, aporteNecesario:number|null}} p
 */
export function textoPlan(p) {
  if (p.estado === 'alcanzada') return 'Ya tienes lo que necesitas para esta meta.';
  const ritmo =
    p.ritmo > 0
      ? `Al ritmo de los últimos 3 meses (${formatear(p.ritmo)}/mes) llegas en ${etiquetaMes(p.fechaEstimada)}.`
      : 'En los últimos 3 meses no le has abonado: a este ritmo no llegas.';
  if (p.estado === 'sin_fecha') return `${ritmo} Ponle fecha objetivo para saber cuánto aportar al mes.`;
  const necesario =
    p.mesesRestantes === 0
      ? `La fecha ya pasó; faltan ${formatear(p.restante)}.`
      : `Necesitas ${formatear(p.aporteNecesario)}/mes durante ${plural(p.mesesRestantes, 'mes', 'meses')} (contando este).`;
  return `${necesario} ${ritmo}`;
}

/**
 * Lo que devuelve un CDT al vencer: el neto de su capital (rendimiento menos retención) más los
 * aportes adicionales, a valor nominal. Es la cifra única de Ahorro, Próximos pagos y el flujo.
 * @returns {{fecha:string, neto:number, capital:number, aportes:number, rendimiento:number, retencion:number}}
 */
export function valorAlVencimientoCdt(datos, inv) {
  const v = vencimientoCdt(inv);
  // Cobrado, el retiro de su cobro no es un aporte negativo: los aportes son los de antes.
  const tx = (datos.transactions || []).filter((t) => !(inv.cobroId && t.transferencia_id === inv.cobroId));
  const aportes = saldoRecurso(tx, 'investment', inv.id);
  return {
    fecha: v.fecha,
    neto: v.neto + aportes,
    capital: aEntero(inv.amount),
    aportes,
    rendimiento: v.rendimiento,
    retencion: v.retencion,
  };
}

/**
 * Cobra un CDT vencido en una cuenta: sale del CDT su capital más los aportes (traslado al
 * patrimonio líquido, no es ingreso) y entra el rendimiento neto como ingreso del mes. El CDT queda
 * en cero y marcado `cobrado`. Muta `datos`. @returns {object[]} movimientos creados
 */
export function cobrarCdt(datos, inv, { accountId, fecha, nuevoId }) {
  if (inv.cobrado) throw new Error('Este CDT ya se cobró');
  if (!(datos.accounts || []).some((a) => a.id === accountId))
    throw new Error('Elige la cuenta donde entra el dinero');
  // Un aporte con fecha posterior al cobro todavía no entró al CDT: cobrar ahora lo dejaría
  // atrapado o lo contaría antes de que salga de la cuenta.
  const futuro = (datos.transactions || []).find(
    (t) =>
      t.targetType === 'investment' &&
      t.targetId === inv.id &&
      cuenta(t) &&
      String(t.date).slice(0, 10) > String(fecha).slice(0, 10),
  );
  if (futuro)
    throw new Error(
      `Este CDT tiene un movimiento con fecha ${String(futuro.date).slice(0, 10)}, posterior al cobro. Corrígelo antes de cobrar.`,
    );
  const v = valorAlVencimientoCdt(datos, inv);
  const sale = v.capital + v.aportes;
  const rendimientoNeto = v.neto - sale;
  const tr = nuevoId();
  const base = {
    date: fecha,
    estado: 'confirmado',
    origen: 'manual',
    fuentes: [],
    note: `Cobro CDT ${inv.entity ?? ''}`.trim(),
  };
  const movs = [
    {
      ...base,
      id: nuevoId(),
      type: 'withdraw_out',
      amount: sale,
      targetType: 'investment',
      targetId: inv.id,
      transferencia_id: tr,
    },
    // `cobroCdtId` también en la entrada: con el rendimiento, es el único abono que hace el banco.
    {
      ...base,
      id: nuevoId(),
      type: 'withdraw_in',
      amount: sale,
      accountId,
      transferencia_id: tr,
      cobroCdtId: tr,
    },
  ];
  if (rendimientoNeto > 0)
    movs.push({
      ...base,
      id: nuevoId(),
      type: 'income',
      amount: rendimientoNeto,
      accountId,
      category: 'Rendimientos',
      comercio: `Rendimientos CDT ${inv.entity ?? ''}`.trim(),
      // Va y viene con el cobro: si se borra el retiro, el rendimiento tampoco se recibió.
      cobroCdtId: tr,
    });
  datos.transactions.push(...movs);
  inv.cobrado = fecha;
  inv.cobroId = tr;
  return movs;
}

/**
 * Un CDT "cobrado" cuyo retiro ya no existe (se borró en el historial o se vaciaron los
 * movimientos) vuelve a estar por cobrar: si no, su dinero quedaría sin forma de salir. Muta.
 * @returns {number} CDT reabiertos
 */
export function revisarCobrosCdt(datos) {
  let n = 0;
  const tx = datos.transactions || [];
  const retiro = (inv, tr) =>
    tx.find(
      (t) =>
        t.type === 'withdraw_out' &&
        t.targetType === 'investment' &&
        t.targetId === inv.id &&
        cuenta(t) &&
        (tr ? t.transferencia_id === tr : String(t.date) === String(inv.cobrado)),
    );
  const rendimientoDe = (tr, estado) => {
    for (const t of tx) if (tr && t.type === 'income' && t.cobroCdtId === tr) t.estado = estado;
  };
  for (const inv of datos.investments || []) {
    if (inv.cobrado) {
      if (retiro(inv, inv.cobroId)) continue;
      // Se borró el retiro: el CDT vuelve a estar por cobrar y su rendimiento no se recibió.
      rendimientoDe(inv.cobroId, 'descartado');
      if (inv.cobroId) inv.cobroAnulado = inv.cobroId;
      delete inv.cobrado;
      delete inv.cobroId;
      n++;
    } else if (inv.cobroAnulado) {
      // Deshacer el borrado trae el retiro de vuelta: el cobro (y su rendimiento) también vuelven.
      const t = retiro(inv, inv.cobroAnulado);
      if (!t) continue;
      inv.cobrado = String(t.date).slice(0, 10);
      inv.cobroId = inv.cobroAnulado;
      delete inv.cobroAnulado;
      rendimientoDe(inv.cobroId, 'confirmado');
      n++;
    }
  }
  return n;
}

/**
 * CDT que vencen en los próximos `dias` (aviso de Inicio): solo los que no se han cobrado.
 * @returns {Array<{inv:object, fecha:string, diasRestantes:number}>} del más cercano al más lejano.
 */
export function cdtsPorVencer(investments, hoy, dias = 30) {
  return (investments || [])
    .filter((inv) => !inv.cobrado)
    .map((inv) => {
      const fecha = vencimientoCdt(inv).fecha;
      return { inv, fecha, diasRestantes: diasEntre(hoy, fecha) };
    })
    .filter((x) => x.diasRestantes >= 0 && x.diasRestantes <= dias)
    .sort((a, b) => a.diasRestantes - b.diasRestantes);
}

/**
 * ¿El movimiento es parte del cobro de un CDT (salida del CDT, entrada a la cuenta o rendimiento)?
 * Su monto no se edita suelto: cambiaría el abono sin reabrir el CDT, que sigue "Cobrado".
 */
export function esDelCobroDeCdt(datos, t) {
  const clave = t.cobroCdtId ?? t.transferencia_id;
  return !!clave && (datos.transactions || []).some((x) => x.cobroCdtId === clave);
}
