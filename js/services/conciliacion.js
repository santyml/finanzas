/** Conciliación: vincula un movimiento ingerido con uno que el usuario ya registró a mano. */

import { diasEntre } from '../domain/fechas.js';
import { aEntero } from '../domain/money.js';
import { completarDesdeFuente, tiposCompatibles } from './deduplicacion.js';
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
  // Un registro propio que ya completó otra fuente (p. ej. el extracto) sigue siendo candidato para
  // el correo: solo se excluye si ya tiene un mensaje de la misma fuente que llega.
  const entrantes = new Set((mov.fuentes ?? []).map((f) => f.fuente));
  const reclamados = new Set(
    transacciones.filter((o) => o !== mov && o.conciliarCon).map((o) => o.conciliarCon),
  );
  // Un abono a deuda (capital + interés, mismo pagoId) es un solo débito: lo representa su capital.
  // Igual el cobro de un CDT: capital (withdraw_in) + rendimiento (income) llegan en un abono.
  const grupo = (t) => (t.pagoId ? `p:${t.pagoId}` : t.cobroCdtId ? `c:${t.cobroCdtId}` : null);
  const esCabeza = (t) => t.type === 'pago_deuda' || t.type === 'withdraw_in';
  const grupos = new Map();
  for (const t of transacciones)
    if (grupo(t) && t.estado !== 'descartado')
      grupos.set(grupo(t), (grupos.get(grupo(t)) ?? 0) + aEntero(t.amount));
  const montoDe = (t) => (grupo(t) ? (esCabeza(t) ? grupos.get(grupo(t)) : null) : aEntero(t.amount));
  // Un traslado a mano tiene dos lados: el correo de la salida y el de la entrada pueden reclamarlo
  // cada uno una vez (en `tipos` de cada lado).
  const ladoDe = (t) => (t.type === 'transferencia' && mov.type === 'income' ? 'entrada' : 'salida');
  const reclamadoPor = new Map();
  for (const o of transacciones)
    if (o !== mov && o.conciliarCon) {
      const lado = o.type === 'income' ? 'entrada' : 'salida';
      reclamadoPor.set(`${o.conciliarCon}:${lado}`, true);
    }
  return (
    transacciones.find((t) => {
      const lado = ladoDe(t);
      const yaTieneFuente = (t.fuentes ?? []).some(
        (f) =>
          (!entrantes.size || entrantes.has(f.fuente)) &&
          (t.type !== 'transferencia' || (f.lado ?? 'salida') === lado),
      );
      return (
        (ORIGENES_PROPIOS.has(t.origen) || !t.origen) &&
        !yaTieneFuente &&
        !(t.type === 'transferencia' ? reclamadoPor.has(`${t.id}:${lado}`) : reclamados.has(t.id)) &&
        t.estado !== 'descartado' &&
        // Un traslado a mano y el correo de "transferencia enviada" (gasto) son el mismo evento.
        !!tiposCompatibles(t, mov) &&
        montoDe(t) === aEntero(mov.amount) &&
        Math.abs(diasEntre(t.date, mov.date)) <= 1
      );
    }) ?? null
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
    .filter((par) => par.manual && par.manual.estado !== 'descartado');
}

/**
 * Quita la sugerencia "¿es el mismo?" cuando el registro sugerido ya no existe o fue descartado:
 * el pendiente vuelve a revisión normal (y a "Aceptar todos"). Se llama al guardar. Muta.
 * @returns {number} sugerencias quitadas
 */
export function limpiarConciliaciones(transacciones) {
  const vivos = new Set(transacciones.filter((t) => t.estado !== 'descartado').map((t) => t.id));
  let n = 0;
  for (const t of transacciones)
    if (t.conciliarCon && !vivos.has(t.conciliarCon)) {
      delete t.conciliarCon;
      n++;
    }
  return n;
}

/**
 * Vincula: el registro manual conserva sus datos y gana las fuentes y los datos que le faltaban
 * (hora, cuotas, referencia…); el ingerido desaparece. Con `nuevoId`, si el resultado es una
 * compra a cuotas confirmada en tarjeta, crea su plan (sin duplicarlo).
 */
export function vincular(datos, ingeridoId, { nuevoId } = {}) {
  const ingerido = datos.transactions.find((t) => t.id === ingeridoId);
  const manual = ingerido && datos.transactions.find((t) => t.id === ingerido.conciliarCon);
  if (!ingerido || !manual || manual.estado === 'descartado')
    throw new Error('No hay un movimiento manual para vincular');
  // En un traslado, cada correo es un lado (salida o entrada): se marca cuál para que el otro también
  // pueda unirse.
  const fuentesIngerido =
    manual.type === 'transferencia'
      ? (ingerido.fuentes ?? []).map((f) => ({
          ...f,
          lado: ingerido.type === 'income' ? 'entrada' : 'salida',
        }))
      : ingerido.fuentes;
  completarDesdeFuente(manual, { ...ingerido, fuentes: fuentesIngerido }, { precisarTipo: true });
  // Un cobro fijo que esperaba confirmación: el correo del banco confirma que ocurrió.
  if (manual.estado === 'pendiente_revision' && manual.origen === 'fijo') manual.estado = 'confirmado';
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
  // Si el ingerido se había dividido, el registro manual ya es el total: sus otras partes sobran.
  // También las ya confirmadas: si no, el total se contaría dos veces.
  for (const t of datos.transactions)
    if (t.divididoDe === ingerido.id && t.estado !== 'descartado') t.estado = 'descartado';
  return manual;
}

/** Son movimientos distintos: quita la sugerencia y deja el ingerido en revisión normal. */
export function mantenerSeparados(datos, ingeridoId) {
  const ingerido = datos.transactions.find((t) => t.id === ingeridoId);
  if (!ingerido) throw new Error('El movimiento ya no existe');
  delete ingerido.conciliarCon;
  return ingerido;
}
