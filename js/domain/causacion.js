/**
 * Causación automática de intereses y avance de cuotas de compras diferidas (sistema francés).
 *
 * Supuestos:
 * - La cuota k se factura en el k-ésimo corte contado desde el primer corte en o después de la
 *   fecha de compra (una compra el mismo día del corte entra en ese corte; una posterior, en el
 *   siguiente). Días de corte inexistentes (31 en febrero) se ajustan al último día del mes.
 * - El interés de cada periodo es el de la tabla francesa (saldo × tasa mensual), sin prorrateo
 *   por días.
 * - La compra a una sola cuota no causa interés.
 * - El capital de la cuota no genera movimiento: la compra completa ya sumó a la deuda de la
 *   tarjeta. Solo el interés es un cargo nuevo (`interes`, con `tarjetaId`).
 * - La causación lleva su propio contador, `cuotasCausadas` (cuotas facturadas). `cuotasPagadas`
 *   es del usuario ("+1 cuota") y la causación no lo toca: marcar una cuota como pagada antes del
 *   corte no impide que su interés se cause.
 */

import { aEntero } from './money.js';
import { diaBogota, diaDelMes, sumarMeses, diasEntre } from './fechas.js';
import { amortizacionDiferida } from './tarjetas.js';

/** Fecha del primer corte en o después de `fechaCompra` (`AAAA-MM-DD`). */
export function primerCorte(fechaCompra, diaCorte) {
  const mes = fechaCompra.slice(0, 7);
  const corte = diaDelMes(mes, diaCorte);
  return fechaCompra <= corte ? corte : diaDelMes(sumarMeses(mes, 1), diaCorte);
}

/** Fechas de corte en que se factura cada una de las `nCuotas`. */
export function cortesDeCuotas(fechaCompra, diaCorte, nCuotas) {
  const mes = primerCorte(fechaCompra, diaCorte).slice(0, 7);
  return Array.from({ length: nCuotas }, (_, k) => diaDelMes(sumarMeses(mes, k), diaCorte));
}

/**
 * Fecha de compra de la diferida. Manda la del movimiento (si se editó, la diferida la sigue);
 * sin él, la guardada o el día 1 de `mesInicio`.
 */
export function fechaDeCompra(compra, transacciones = []) {
  const mov = transacciones.find((t) => t.id === compra.movimientoId);
  if (mov?.date) return String(mov.date).slice(0, 10);
  return compra.fechaCompra || `${compra.mesInicio}-01`;
}

/** Tabla de la compra; la cuota única se trata sin interés. Normaliza números guardados como texto. */
function tablaCompra(compra) {
  return amortizacionDiferida(compra).tabla;
}

/**
 * Cuotas ya causadas (facturadas) de la compra. Usa `cuotasCausadas` si está guardado; en datos
 * anteriores a ese campo, lo deriva de los intereses causados de la compra (la mayor cuota con
 * `causacionId`).
 */
export function cuotasCausadasDe(compra, transacciones = []) {
  const n = Number(compra.nCuotas) || 0;
  const guardado = Number(compra.cuotasCausadas);
  if (compra.cuotasCausadas != null && Number.isFinite(guardado)) return Math.min(Math.max(0, guardado), n);
  const prefijo = `diferida:${compra.id}:`;
  let max = 0;
  for (const t of transacciones) {
    if (t.estado === 'descartado' || typeof t.causacionId !== 'string') continue;
    if (!t.causacionId.startsWith(prefijo)) continue;
    const k = Number(t.causacionId.slice(prefijo.length));
    if (Number.isInteger(k) && k > max) max = k;
  }
  return Math.min(max, n);
}

/**
 * Estado de la compra a la fecha `hoy`, según los cortes de la tarjeta.
 * @returns {{cuotaActual:number, nCuotas:number, facturadas:number, interesPeriodo:number,
 *   cuotaPeriodo:number, saldoCapital:number, proximoCorte:string|null, cortes:string[], terminada:boolean}}
 *   `cuotaActual`: la última cuota facturada (0 si aún no llega el primer corte).
 */
export function avanceDiferida(compra, tarjeta, { hoy = diaBogota(), fechaCompra } = {}) {
  const n = Number(compra.nCuotas);
  const tabla = tablaCompra(compra);
  const cortes = cortesDeCuotas(fechaCompra ?? fechaDeCompra(compra), tarjeta.diaCorte, n);
  const facturadas = cortes.filter((c) => c <= hoy).length;
  const fila = facturadas > 0 ? tabla[facturadas - 1] : null;
  return {
    cuotaActual: facturadas,
    nCuotas: n,
    facturadas,
    interesPeriodo: fila?.interes ?? 0,
    cuotaPeriodo: fila?.cuota ?? 0,
    saldoCapital: fila ? fila.saldo : aEntero(compra.montoOriginal),
    proximoCorte: cortes[facturadas] ?? null,
    cortes,
    terminada: facturadas >= n,
  };
}

/** Clave estable del interés causado de una cuota: evita duplicarlo. */
export function claveCausacion(compraId, cuota) {
  return `diferida:${compraId}:${cuota}`;
}

/**
 * Propone los movimientos de interés que faltan y el nuevo `cuotasCausadas`. Es idempotente:
 * no propone cuotas ya causadas ni intereses que ya existen con la misma clave. No depende de
 * `cuotasPagadas`. No modifica nada: `aplicarCausacion` hace los cambios.
 * @returns {{compraId:string, cuotasCausadas:number, movimientos:Array<object>}}
 */
export function proponerCausacion(compra, tarjeta, transacciones, { hoy = diaBogota(), nuevoId } = {}) {
  const fechaCompra = fechaDeCompra(compra, transacciones);
  const avance = avanceDiferida(compra, tarjeta, { hoy, fechaCompra });
  const tabla = tablaCompra(compra);
  const yaCausadas = cuotasCausadasDe(compra, transacciones);
  const existentes = new Set(transacciones.map((t) => t.causacionId).filter(Boolean));
  const movimientos = [];
  for (let k = yaCausadas + 1; k <= avance.facturadas; k++) {
    const { interes } = tabla[k - 1];
    const clave = claveCausacion(compra.id, k);
    if (interes <= 0 || existentes.has(clave)) continue;
    movimientos.push({
      id: nuevoId ? nuevoId() : clave,
      date: avance.cortes[k - 1],
      type: 'interes',
      amount: interes,
      tarjetaId: tarjeta.id,
      accountId: null,
      category: 'Deudas',
      note: `Interés cuota ${k} de ${compra.nCuotas}`,
      origen: 'causacion',
      estado: 'confirmado',
      fuentes: [],
      causacionId: clave,
      diferidaId: compra.id,
    });
  }
  return { compraId: compra.id, cuotasCausadas: Math.max(yaCausadas, avance.facturadas), movimientos };
}

/** Propuestas de todas las diferidas vivas; omite las que no traen cambios. */
export function proponerCausacionTodas(datos, opciones = {}) {
  const propuestas = [];
  const tx = datos.transactions || [];
  for (const compra of datos.comprasDiferidas || []) {
    const tarjeta = (datos.tarjetas || []).find((t) => t.id === compra.tarjetaId);
    if (!tarjeta || !tarjeta.diaCorte || tarjeta.estado === 'cerrada') continue;
    // Una compra con datos malos no debe bloquear la causación de las demás: se salta.
    let p;
    try {
      p = proponerCausacion(compra, tarjeta, tx, opciones);
    } catch {
      continue;
    }
    if (p.movimientos.length || p.cuotasCausadas !== cuotasCausadasDe(compra, tx)) propuestas.push(p);
  }
  return propuestas;
}

/** Aplica las propuestas sobre `datos` (muta). Devuelve cuántos intereses y cuotas se causaron. */
export function aplicarCausacion(datos, propuestas) {
  let intereses = 0;
  let cuotas = 0;
  const existentes = new Set((datos.transactions || []).map((t) => t.causacionId).filter(Boolean));
  for (const p of propuestas) {
    const compra = datos.comprasDiferidas.find((c) => c.id === p.compraId);
    if (!compra) continue;
    // Se lee antes de agregar los intereses nuevos: en datos viejos se deriva de ellos.
    const antes = cuotasCausadasDe(compra, datos.transactions || []);
    for (const m of p.movimientos) {
      if (existentes.has(m.causacionId)) continue;
      existentes.add(m.causacionId);
      datos.transactions.push(m);
      intereses += m.amount;
    }
    const nuevas = Math.min(Number(p.cuotasCausadas) || 0, Number(compra.nCuotas));
    if (nuevas > antes) cuotas += nuevas - antes;
    compra.cuotasCausadas = Math.max(antes, nuevas);
  }
  cubrirInteresesEstimados(datos);
  return { intereses, cuotas };
}

/**
 * Quita del estado las compras diferidas de un movimiento y los intereses que causaron (los que
 * tienen su `diferidaId`). Muta `datos` y devuelve lo quitado para poder deshacer.
 * @returns {{diferidas:Array<object>, intereses:Array<object>}}
 */
export function quitarDiferidasDe(datos, movimientoId) {
  const diferidas = (datos.comprasDiferidas || []).filter((c) => c.movimientoId === movimientoId);
  if (!diferidas.length) return { diferidas: [], intereses: [] };
  const ids = new Set(diferidas.map((c) => c.id));
  const intereses = (datos.transactions || []).filter((t) => t.diferidaId && ids.has(t.diferidaId));
  datos.comprasDiferidas = datos.comprasDiferidas.filter((c) => !ids.has(c.id));
  // En el mismo arreglo: quien guarde una referencia a `datos.transactions` ve el cambio.
  for (const t of intereses) datos.transactions.splice(datos.transactions.indexOf(t), 1);
  return { diferidas, intereses };
}

/**
 * Los intereses ya causados por la app siguen el plan vigente de la compra: si cambió el monto o
 * la fecha, cada uno toma el interés y el corte de su cuota en la tabla nueva. Así la deuda de la
 * tarjeta, el pago esperado y el flujo de caja no mezclan el plan viejo con el nuevo.
 */
function recalcularIntereses(datos, compra) {
  const tarjeta = (datos.tarjetas || []).find((t) => t.id === compra.tarjetaId);
  const tabla = tablaCompra(compra);
  const cortes = tarjeta?.diaCorte ? cortesDeCuotas(compra.fechaCompra, tarjeta.diaCorte, tabla.length) : [];
  for (const t of datos.transactions || []) {
    if (t.diferidaId !== compra.id || t.origen !== 'causacion') continue;
    const k = Number(
      String(t.causacionId ?? '')
        .split(':')
        .pop(),
    );
    const fila = tabla[k - 1];
    if (!fila) continue;
    t.amount = fila.interes;
    if (cortes[k - 1]) t.date = cortes[k - 1];
  }
}

/**
 * Monto de la compra a cuotas de un movimiento: su monto más el de las partes en que se dividió
 * (dividir por categorías no cambia lo que se compró). Un monto corregido a mano se respeta.
 */
export function montoDeCompra(mov, transacciones = [], vistos = new Set()) {
  // Las partes pueden volver a dividirse: se suman todas las descendientes.
  vistos.add(mov.id);
  const partes = transacciones
    .filter((t) => t.divididoDe === mov.id && t.estado !== 'descartado' && !vistos.has(t.id))
    .reduce((s, t) => s + montoDeCompra(t, transacciones, vistos), 0);
  return aEntero(mov.amount) + partes;
}

/**
 * Alinea todas las compras a cuotas con sus movimientos (monto con todas sus partes, fecha). Se
 * corre al guardar: editar o borrar una parte de una compra dividida cambia lo que se debe.
 */
export function sincronizarTodasLasDiferidas(datos) {
  let cambiadas = 0;
  const porId = new Map((datos.transactions || []).map((t) => [t.id, t]));
  for (const c of [...(datos.comprasDiferidas || [])]) {
    const mov = porId.get(c.movimientoId);
    if (mov) cambiadas += sincronizarDiferidas(datos, mov);
  }
  return cambiadas;
}

/**
 * Mantiene la diferida alineada con su movimiento después de editarlo: fecha de compra, mes de
 * inicio y monto original. Devuelve cuántas diferidas cambió.
 */
export function sincronizarDiferidas(datos, mov) {
  let cambiadas = 0;
  for (const c of datos.comprasDiferidas || []) {
    if (c.movimientoId !== mov.id) continue;
    const fecha = String(mov.date).slice(0, 10);
    const monto = montoDeCompra(mov, datos.transactions || []);
    if (c.fechaCompra === fecha && c.mesInicio === fecha.slice(0, 7) && aEntero(c.montoOriginal) === monto)
      continue;
    c.fechaCompra = fecha;
    c.mesInicio = fecha.slice(0, 7);
    c.montoOriginal = monto;
    recalcularIntereses(datos, c);
    cambiadas++;
  }
  return cambiadas;
}

/** Días alrededor del corte en que un interés real (correo, extracto) cubre a los estimados. */
const VENTANA_INTERES_REAL = 7;

/**
 * Cuando llega el interés que cobró el banco, los intereses estimados por la causación de esa
 * tarjeta y ese corte quedan cubiertos (`cubiertoPor`) y dejan de sumar: el cobro real ya incluye
 * todas las compras diferidas. Si el interés real se descarta o se borra, vuelven a contar.
 * Idempotente; muta `datos`. @returns {number} cuántos estimados cambiaron
 */
export function cubrirInteresesEstimados(datos) {
  const tx = datos.transactions || [];
  const reales = tx.filter(
    (t) =>
      t.type === 'interes' &&
      t.origen !== 'causacion' &&
      t.tarjetaId &&
      !['descartado', 'pendiente_revision'].includes(t.estado),
  );
  let cambios = 0;
  for (const t of tx) {
    if (t.origen !== 'causacion' || t.type !== 'interes') continue;
    const real = reales.find(
      (r) =>
        r.tarjetaId === t.tarjetaId &&
        Math.abs(diasEntre(String(r.date).slice(0, 10), String(t.date).slice(0, 10))) <= VENTANA_INTERES_REAL,
    );
    const nuevo = real?.id ?? null;
    if ((t.cubiertoPor ?? null) === nuevo) continue;
    if (nuevo) t.cubiertoPor = nuevo;
    else delete t.cubiertoPor;
    cambios++;
  }
  return cambios;
}

/**
 * Cambia con qué se pagó un movimiento: una cuenta o una tarjeta, nunca ambas (con las dos, la
 * tarjeta ganaría y la cuenta nunca bajaría). Si deja la tarjeta, su plan de cuotas y los
 * intereses que causó se quitan; si cambia de tarjeta, el plan la sigue. Muta `datos`.
 * @param {{accountId?:string|null, tarjetaId?:string|null}} medio
 */
export function cambiarMedioDePago(datos, mov, { accountId = null, tarjetaId = null }) {
  if (tarjetaId) {
    if (mov.type !== 'expense') throw new Error('Solo un gasto se puede cargar a una tarjeta');
    mov.tarjetaId = tarjetaId;
    mov.accountId = null;
    mov.method = 'Crédito';
    // El plan, su tasa y los intereses que ya causó pasan a la tarjeta nueva.
    const nueva = (datos.tarjetas || []).find((t) => t.id === tarjetaId);
    for (const c of datos.comprasDiferidas || []) {
      if (c.movimientoId !== mov.id) continue;
      c.tarjetaId = tarjetaId;
      if (nueva && Number.isFinite(Number(nueva.tasaEA))) c.tasaEA = Number(nueva.tasaEA);
      for (const t of datos.transactions || []) if (t.diferidaId === c.id) t.tarjetaId = tarjetaId;
      recalcularIntereses(datos, c);
    }
    return mov;
  }
  if (mov.tarjetaId) {
    quitarDiferidasDe(datos, mov.id);
    delete mov.tarjetaId;
    if (mov.method === 'Crédito') mov.method = '';
  }
  mov.accountId = accountId || null;
  return mov;
}
