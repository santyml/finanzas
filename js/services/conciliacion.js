/** Conciliación: vincula un movimiento ingerido con uno que el usuario ya registró a mano. */

import { diasEntre } from '../domain/fechas.js';
import { completarDesdeFuente } from './deduplicacion.js';
// Ciclo seguro: solo se usan declaraciones de función, en tiempo de ejecución.
import { registrarDiferida } from './ingesta.js';

/** Registros hechos en la app, sin fuente bancaria: a mano, desde un cobro fijo o una plantilla. */
const ORIGENES_PROPIOS = new Set(['manual', 'fijo', 'plantilla']);

/**
 * Busca un registro propio (manual, de un cobro fijo o de una plantilla) sin vincular, del mismo
 * tipo y monto, a ±1 día, que ningún otro pendiente esté reclamando ya.
 * @returns {object|null}
 */
export function buscarCandidatoManual(mov, transacciones) {
  const reclamados = new Set(
    transacciones.filter((o) => o !== mov && o.conciliarCon).map((o) => o.conciliarCon),
  );
  return (
    transacciones.find(
      (t) =>
        (ORIGENES_PROPIOS.has(t.origen) || !t.origen) &&
        !t.fuentes?.length &&
        !reclamados.has(t.id) &&
        t.estado !== 'descartado' &&
        t.type === mov.type &&
        t.amount === mov.amount &&
        Math.abs(diasEntre(t.date, mov.date)) <= 1,
    ) ?? null
  );
}

/** Lista los pendientes con su posible registro manual. */
export function paresPorConciliar(transacciones) {
  return transacciones
    .filter((t) => t.conciliarCon && t.estado === 'pendiente_revision')
    .map((ingerido) => ({
      ingerido,
      manual: transacciones.find((t) => t.id === ingerido.conciliarCon) ?? null,
    }))
    .filter((par) => par.manual);
}

/**
 * Vincula: el registro manual conserva sus datos y gana las fuentes y los datos que le faltaban
 * (hora, cuotas, referencia…); el ingerido desaparece. Con `nuevoId`, si el resultado es una
 * compra a cuotas confirmada en tarjeta, crea su plan (sin duplicarlo).
 */
export function vincular(datos, ingeridoId, { nuevoId } = {}) {
  const ingerido = datos.transactions.find((t) => t.id === ingeridoId);
  const manual = ingerido && datos.transactions.find((t) => t.id === ingerido.conciliarCon);
  if (!ingerido || !manual) throw new Error('No hay un movimiento manual para vincular');
  completarDesdeFuente(manual, ingerido);
  // El plan creado para el ingerido pasa al manual; si no había, se crea.
  for (const c of datos.comprasDiferidas ?? [])
    if (c.movimientoId === ingerido.id) c.movimientoId = manual.id;
  if (
    nuevoId &&
    manual.esCuota &&
    manual.tarjetaId &&
    manual.estado === 'confirmado' &&
    manual.type === 'expense'
  )
    registrarDiferida(datos, manual, nuevoId);
  for (const item of datos.ingesta) {
    if (item.movimientoId === ingerido.id) item.movimientoId = manual.id;
  }
  datos.transactions = datos.transactions.filter((t) => t.id !== ingerido.id);
  return manual;
}

/** Son movimientos distintos: quita la sugerencia y deja el ingerido en revisión normal. */
export function mantenerSeparados(datos, ingeridoId) {
  const ingerido = datos.transactions.find((t) => t.id === ingeridoId);
  if (!ingerido) throw new Error('El movimiento ya no existe');
  delete ingerido.conciliarCon;
  return ingerido;
}
