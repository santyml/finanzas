/**
 * Reglas contables de los movimientos.
 *
 * El campo `type` conserva los valores en inglés que ya hay en los datos del usuario
 * (income, expense, transfer_*, withdraw_*) y agrega los nuevos (ver docs/DECISIONES.md).
 * Compra con tarjeta = `expense` con `tarjetaId` (gasto del mes + aumento de deuda).
 * Pago de tarjeta = `pago_tarjeta`: mueve dinero de cuenta a tarjeta y NO es gasto.
 * Abono a otra deuda = `pago_deuda` (capital, NO es gasto) + `interes` (el costo, sí es gasto).
 */

import { aEntero } from './money.js';
import { sumarMeses } from './fechas.js';

export const TIPOS_GASTO = new Set(['expense', 'interes', 'cuota_manejo']);
export const ESTADOS_QUE_NO_CUENTAN = new Set(['pendiente_revision', 'descartado']);

/** Traducción al vocabulario del modelo de datos, usada en exportes. */
const TIPO_CANONICO = {
  income: 'ingreso',
  expense: 'gasto',
  transfer_in: 'abono',
  transfer_out: 'abono_salida',
  withdraw_in: 'retiro_entrada',
  withdraw_out: 'retiro',
  transferencia: 'transferencia',
  pago_tarjeta: 'pago_tarjeta',
  avance: 'avance',
  interes: 'interes',
  cuota_manejo: 'cuota_manejo',
  pago_deuda: 'pago_deuda',
};
export function tipoCanonico(type) {
  return TIPO_CANONICO[type] ?? type;
}

/** Un movimiento pendiente o descartado no afecta saldos ni reportes. */
/** Los movimientos hasta el día `dia` (incluido): lo programado a futuro aún no está en los saldos. */
export function movimientosHasta(transacciones, dia) {
  // Sin fecha no es futuro: cuenta.
  return transacciones.filter((t) => !t.date || String(t.date).slice(0, 10) <= dia);
}

/** Categoría para agrupar: sin espacios de más; sin categoría, "Otros" (igual en todas las pantallas). */
export function categoriaDe(t) {
  return String(t.category ?? '').trim() || 'Otros';
}

export function cuenta(t) {
  // Un interés estimado que ya cubrió el cobro real del banco (`cubiertoPor`) no se suma dos veces.
  return !ESTADOS_QUE_NO_CUENTAN.has(t.estado) && !t.cubiertoPor;
}

/** Efecto firmado del movimiento sobre una cuenta. */
export function efectoEnCuenta(t, cuentaId) {
  if (!cuenta(t)) return 0;
  const monto = aEntero(t.amount);
  if (t.cuentaDestinoId === cuentaId && t.type === 'transferencia') return monto;
  if (t.accountId !== cuentaId) return 0;
  // Un cobro cargado a una tarjeta sube la deuda; no toca la cuenta aunque traiga accountId.
  if (TIPOS_GASTO.has(t.type) && t.tarjetaId) return 0;
  if (t.type === 'income' || t.type === 'withdraw_in' || t.type === 'avance') return monto;
  if (
    TIPOS_GASTO.has(t.type) ||
    ['transfer_out', 'pago_tarjeta', 'pago_deuda', 'transferencia'].includes(t.type)
  )
    return -monto;
  return 0;
}

/** Saldo de cuenta: saldo inicial más movimientos. */
export function saldoCuenta(cuentaObj, transacciones) {
  return transacciones.reduce((s, t) => s + efectoEnCuenta(t, cuentaObj.id), aEntero(cuentaObj.startBalance));
}

/** Efecto firmado sobre la deuda de una tarjeta. */
export function efectoEnTarjeta(t, tarjetaId) {
  if (!cuenta(t) || t.tarjetaId !== tarjetaId) return 0;
  const monto = aEntero(t.amount);
  if (TIPOS_GASTO.has(t.type) || t.type === 'avance') return monto;
  if (t.type === 'pago_tarjeta') return -monto;
  return 0;
}

/**
 * Saldo de un préstamo: el registrado menos el capital abonado. Los intereses de cada abono se
 * guardan aparte como gasto y no bajan la deuda.
 */
export function saldoDeuda(deuda, transacciones) {
  const abonado = transacciones.reduce(
    (s, t) => (t.type === 'pago_deuda' && t.deudaId === deuda.id && cuenta(t) ? s + aEntero(t.amount) : s),
    0,
  );
  return Math.max(0, aEntero(deuda.saldo) - abonado);
}

/** Estadísticas del mes `AAAA-MM`: pagos de tarjeta, transferencias y avances no son ingreso ni gasto. */
export function estadisticasMes(transacciones, mes) {
  const delMes = transacciones.filter((t) => cuenta(t) && String(t.date).slice(0, 7) === mes);
  let income = 0;
  let expense = 0;
  const byCategory = Object.create(null);
  for (const t of delMes) {
    const monto = aEntero(t.amount);
    if (t.type === 'income') income += monto;
    else if (TIPOS_GASTO.has(t.type)) {
      expense += monto;
      const cat = categoriaDe(t);
      byCategory[cat] = (byCategory[cat] || 0) + monto;
    }
  }
  const balance = income - expense;
  const savingsRate = income > 0 ? Math.round((balance / income) * 100) : 0;
  return { income, expense, balance, savingsRate, byCategory, count: delMes.length };
}

/**
 * Tasa de ahorro para mostrar. Un déficit mayor al 100 % de los ingresos (o sin ingresos) no dice
 * nada útil como porcentaje: se muestra como déficit para que todas las pantallas coincidan.
 */
export function textoTasaAhorro({ income, expense, savingsRate }) {
  if (income <= 0) return expense > 0 ? 'Sin ingresos' : '0 %';
  return savingsRate < -100 ? 'Déficit' : `${savingsRate} %`;
}

/**
 * Promedio mensual del gasto en `categoria` antes de `mes`: los últimos `meses` meses cerrados que
 * tienen datos (algún ingreso o gasto), buscando hasta 12 meses atrás. Un mes con datos en que la
 * categoría no aparece cuenta como 0. Lo usan Análisis y la alerta de ritmo, para que digan lo mismo.
 * @param {object[]} transacciones
 * @param {string} categoria
 * @param {string} mes `AAAA-MM`
 * @param {{meses?:number}} [opciones]
 * @returns {{promedio:number|null, meses:number}} `promedio` es null si no hay meses con datos.
 */
export function promedioCategoria(transacciones, categoria, mes, { meses = 3 } = {}) {
  const valores = [];
  for (let k = 1; k <= 12 && valores.length < meses; k++) {
    const s = estadisticasMes(transacciones, sumarMeses(mes, -k));
    if (s.income > 0 || s.expense > 0) valores.push(s.byCategory[categoria] || 0);
  }
  if (!valores.length) return { promedio: null, meses: 0 };
  return { promedio: Math.round(valores.reduce((a, b) => a + b, 0) / valores.length), meses: valores.length };
}

/**
 * Copia de un movimiento como registro manual nuevo ("Duplicar"). No hereda la fuente del banco ni
 * sus datos (el correo real de la copia no se conciliaría y se contaría dos veces), ni el vínculo con
 * una compra a cuotas, su causación, el grupo de un abono (`pagoId`) o el cobro de un CDT.
 */
const NO_SE_COPIAN = [
  'fuentes',
  'origen',
  'hora',
  'referenciaBanco',
  'conciliarCon',
  'divididoDe',
  'montoIngerido',
  'tipoMensaje',
  'confianza',
  'ultimos4',
  'estado',
  'causacionId',
  'diferidaId',
  'esCuota',
  'cuotaInfo',
  'pagoId',
  'cobroCdtId',
];

export function copiaIndependiente(t, extra = {}) {
  const resto = { ...t };
  for (const campo of NO_SE_COPIAN) delete resto[campo];
  return {
    ...resto,
    ...extra,
    origen: 'manual',
    fuentes: [],
    estado: 'confirmado',
    esCuota: false,
    cuotaInfo: null,
  };
}
