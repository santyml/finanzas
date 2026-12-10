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
 */

import { aEntero } from './money.js';
import { diaBogota, diaDelMes, sumarMeses } from './fechas.js';
import { amortizacion } from './tarjetas.js';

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

/** Fecha de compra de la diferida: la guardada, la del movimiento o el día 1 de `mesInicio`. */
export function fechaDeCompra(compra, transacciones = []) {
  if (compra.fechaCompra) return compra.fechaCompra;
  const mov = transacciones.find((t) => t.id === compra.movimientoId);
  return mov?.date ? String(mov.date).slice(0, 10) : `${compra.mesInicio}-01`;
}

/** Tabla de la compra; la cuota única se trata sin interés. Normaliza números guardados como texto. */
function tablaCompra(compra) {
  const n = Number(compra.nCuotas);
  const tasa = n === 1 ? 0 : Number(compra.tasaEA) || 0;
  return amortizacion(Number(compra.montoOriginal), n, tasa).tabla;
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
 * Propone los movimientos de interés que faltan y el nuevo `cuotasPagadas`. Es idempotente:
 * no propone cuotas ya marcadas como pagadas ni intereses que ya existen con la misma clave.
 * No modifica nada: `aplicarCausacion` hace los cambios.
 * @returns {{compraId:string, cuotasPagadas:number, movimientos:Array<object>}}
 */
export function proponerCausacion(compra, tarjeta, transacciones, { hoy = diaBogota(), nuevoId } = {}) {
  const fechaCompra = fechaDeCompra(compra, transacciones);
  const avance = avanceDiferida(compra, tarjeta, { hoy, fechaCompra });
  const tabla = tablaCompra(compra);
  const yaPagadas = Math.min(Number(compra.cuotasPagadas) || 0, Number(compra.nCuotas));
  const existentes = new Set(transacciones.map((t) => t.causacionId).filter(Boolean));
  const movimientos = [];
  for (let k = yaPagadas + 1; k <= avance.facturadas; k++) {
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
  return { compraId: compra.id, cuotasPagadas: Math.max(yaPagadas, avance.facturadas), movimientos };
}

/** Propuestas de todas las diferidas vivas; omite las que no traen cambios. */
export function proponerCausacionTodas(datos, opciones = {}) {
  const propuestas = [];
  for (const compra of datos.comprasDiferidas || []) {
    const tarjeta = (datos.tarjetas || []).find((t) => t.id === compra.tarjetaId);
    if (!tarjeta || !tarjeta.diaCorte) continue;
    // Una compra con datos malos no debe bloquear la causación de las demás: se salta.
    let p;
    try {
      p = proponerCausacion(compra, tarjeta, datos.transactions || [], opciones);
    } catch {
      continue;
    }
    if (p.movimientos.length || p.cuotasPagadas !== (Number(compra.cuotasPagadas) || 0)) propuestas.push(p);
  }
  return propuestas;
}

/** Aplica las propuestas sobre `datos` (muta). Devuelve cuántos intereses y cuotas se registraron. */
export function aplicarCausacion(datos, propuestas) {
  let intereses = 0;
  let cuotas = 0;
  const existentes = new Set((datos.transactions || []).map((t) => t.causacionId).filter(Boolean));
  for (const p of propuestas) {
    const compra = datos.comprasDiferidas.find((c) => c.id === p.compraId);
    if (!compra) continue;
    for (const m of p.movimientos) {
      if (existentes.has(m.causacionId)) continue;
      existentes.add(m.causacionId);
      datos.transactions.push(m);
      intereses += m.amount;
    }
    const antes = compra.cuotasPagadas || 0;
    if (p.cuotasPagadas > antes) {
      cuotas += p.cuotasPagadas - antes;
      compra.cuotasPagadas = p.cuotasPagadas;
    }
  }
  return { intereses, cuotas };
}
