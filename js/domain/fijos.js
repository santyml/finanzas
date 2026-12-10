/**
 * Gastos fijos programados (arriendo, servicios, suscripciones) y plantillas de 1 toque.
 *
 * Un fijo genera, una vez por mes y solo cuando llega su día, un movimiento en
 * `pendiente_revision` para que el usuario lo confirme con el monto real. `ultimoMesGenerado`
 * evita regenerarlo si el usuario lo descarta.
 */

import { aEntero } from './money.js';
import { diaBogota, diaDelMes } from './fechas.js';
import { cuenta } from './movimientos.js';

const TIPOS = new Set(['expense', 'income']);

const categoriaPorDefecto = (tipo) => (tipo === 'income' ? 'Otros ingresos' : 'Otros');

function validarTipo(tipo) {
  const t = tipo ?? 'expense';
  if (!TIPOS.has(t)) throw new Error('El tipo debe ser gasto o ingreso');
  return t;
}

/** Fecha `AAAA-MM-DD` del día `diaMes` en `mes`, ajustada al último día real (31 en febrero → 28/29). */
export function diaEfectivoDelMes(mes, diaMes) {
  if (!/^\d{4}-\d{2}$/.test(String(mes))) throw new Error('El mes debe tener formato AAAA-MM');
  const dia = Number(diaMes);
  if (!Number.isInteger(dia) || dia < 1 || dia > 31)
    throw new Error('El día del mes debe estar entre 1 y 31');
  return diaDelMes(mes, dia);
}

/** Valida y normaliza un gasto (o ingreso) fijo. */
export function validarGastoFijo(fijo) {
  const nombre = String(fijo?.nombre ?? '').trim();
  if (!nombre) throw new Error('Escribe el nombre del gasto fijo');
  const tipo = validarTipo(fijo.tipo);
  const monto = aEntero(fijo.monto);
  if (monto <= 0) throw new Error('El monto debe ser mayor que cero');
  const diaMes = Number(fijo.diaMes);
  if (!Number.isInteger(diaMes) || diaMes < 1 || diaMes > 31)
    throw new Error('El día del mes debe estar entre 1 y 31');
  return {
    id: fijo.id ?? null,
    nombre,
    tipo,
    monto,
    categoria: String(fijo.categoria ?? '').trim() || categoriaPorDefecto(tipo),
    comercio: String(fijo.comercio ?? '').trim(),
    accountId: fijo.accountId ?? null,
    tarjetaId: fijo.tarjetaId ?? null,
    diaMes,
    activo: fijo.activo !== false,
    ultimoMesGenerado: fijo.ultimoMesGenerado ?? null,
  };
}

/** ¿Ya hay un movimiento (no descartado) de este fijo en el mes? */
function yaRegistrado(datos, fijo, mes) {
  return (datos.transactions ?? []).some(
    (t) => t.fijoId === fijo.id && t.estado !== 'descartado' && String(t.date).slice(0, 7) === mes,
  );
}

/**
 * Cómo está un fijo en `mes` para proyectar pagos: `registrado` si ya hay un movimiento confirmado
 * (ese ya está en los saldos); `pendiente` es el movimiento en revisión, que aún NO está en los
 * saldos y por eso sigue siendo un pago por hacer; `descartado` si ya se generó este mes
 * (`ultimoMesGenerado`) y el usuario lo descartó o lo borró, sin otro movimiento que lo reemplace.
 * @returns {{registrado:boolean, pendiente:object|null, descartado:boolean}}
 */
export function estadoFijoEnMes(transacciones, fijo, mes) {
  const delMes = (transacciones ?? []).filter(
    (t) => t.fijoId === fijo.id && String(t.date).slice(0, 7) === mes,
  );
  const registrado = delMes.some((t) => cuenta(t));
  const pendiente = registrado ? null : (delMes.find((t) => t.estado === 'pendiente_revision') ?? null);
  const descartado = !registrado && !pendiente && fijo.ultimoMesGenerado === mes;
  return { registrado, pendiente, descartado };
}

/** Fijos activos del mes de `fechaHoy` que aún no se registran, con su fecha de cobro. */
function fijosDelMes(datos, fechaHoy) {
  const mes = fechaHoy.slice(0, 7);
  return (datos.gastosFijos ?? [])
    .filter((f) => f.activo !== false && f.ultimoMesGenerado !== mes && !yaRegistrado(datos, f, mes))
    .map((fijo) => ({ fijo, fechaCobro: diaEfectivoDelMes(mes, fijo.diaMes) }));
}

/** Fijos cuyo día de cobro ya llegó este mes y no se han generado ni registrado. */
export function fijosPendientesDelMes(datos, fechaHoy) {
  return fijosDelMes(datos, fechaHoy).filter((p) => p.fechaCobro <= fechaHoy);
}

/** Fijos que faltan por cobrar este mes, del más cercano al más lejano. */
export function proximosFijosDelMes(datos, fechaHoy) {
  return fijosDelMes(datos, fechaHoy)
    .filter((p) => p.fechaCobro > fechaHoy)
    .sort((a, b) => a.fechaCobro.localeCompare(b.fechaCobro));
}

/**
 * Crea los movimientos pendientes de revisión de los fijos que ya llegaron. Idempotente.
 * @param {object} datos
 * @param {string} fechaHoy `AAAA-MM-DD`
 * @param {() => string} nuevoId
 */
export function generarPendientesFijos(datos, fechaHoy, nuevoId) {
  const mes = fechaHoy.slice(0, 7);
  const generados = fijosPendientesDelMes(datos, fechaHoy).map(({ fijo, fechaCobro }) => {
    fijo.ultimoMesGenerado = mes;
    return {
      id: nuevoId(),
      type: fijo.tipo ?? 'expense',
      amount: aEntero(fijo.monto),
      category: fijo.categoria,
      comercio: fijo.comercio || fijo.nombre,
      accountId: fijo.accountId ?? null,
      tarjetaId: fijo.tarjetaId ?? null,
      date: fechaCobro,
      note: 'Cobro fijo programado',
      estado: 'pendiente_revision',
      origen: 'fijo',
      fijoId: fijo.id,
      fuentes: [],
      esCuota: false,
    };
  });
  datos.transactions ??= [];
  datos.transactions.push(...generados);
  return { generados, cantidad: generados.length };
}

/** Valida y normaliza una plantilla de 1 toque (monto 0 = se pregunta al usarla). */
export function validarPlantilla(p) {
  const nombre = String(p?.nombre ?? '').trim();
  if (!nombre) throw new Error('Escribe el nombre de la plantilla');
  const tipo = validarTipo(p.tipo);
  const monto = aEntero(p.monto);
  if (monto < 0) throw new Error('El monto no puede ser negativo');
  return {
    id: p.id ?? null,
    nombre,
    tipo,
    monto,
    categoria: String(p.categoria ?? '').trim() || categoriaPorDefecto(tipo),
    comercio: String(p.comercio ?? '').trim(),
    accountId: p.accountId ?? null,
    tarjetaId: p.tarjetaId ?? null,
    method: p.method ?? '',
    note: p.note ?? '',
  };
}

/** Movimiento confirmado a partir de una plantilla. `montoOverride` reemplaza el monto guardado; sin fecha, hoy. */
export function movimientoDesdePlantilla(plantilla, { id, fecha, montoOverride } = {}) {
  const p = validarPlantilla(plantilla);
  const amount = montoOverride != null ? aEntero(montoOverride) : p.monto;
  if (amount <= 0) throw new Error('Escribe el monto del movimiento');
  return {
    id: id ?? null,
    type: p.tipo,
    amount,
    category: p.categoria,
    comercio: p.comercio || p.nombre,
    accountId: p.accountId,
    tarjetaId: p.tarjetaId,
    method: p.method,
    note: p.note,
    date: fecha ?? diaBogota(),
    estado: 'confirmado',
    origen: 'plantilla',
    plantillaId: p.id,
    fuentes: [],
    esCuota: false,
  };
}
