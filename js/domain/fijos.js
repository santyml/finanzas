/**
 * Gastos fijos programados (arriendo, servicios, suscripciones) y plantillas de 1 toque.
 *
 * Un fijo genera, una vez por mes y solo cuando llega su día, un movimiento en
 * `pendiente_revision` para que el usuario lo confirme con el monto real. `ultimoMesGenerado`
 * evita regenerarlo si el usuario lo descarta.
 */

import { aEntero } from './money.js';
import { diaBogota, diaDelMes, diasEntre } from './fechas.js';
import { cuenta, TIPOS_GASTO } from './movimientos.js';
import { normalizarComercio } from './categorias.js';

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
/**
 * Cuenta o tarjeta, nunca ambas: con las dos la tarjeta gana y la cuenta no baja. Un ingreso no
 * entra a una tarjeta (no movería ningún saldo): se queda sin medio para que se elija una cuenta.
 */
function medioDePago(tipo, x) {
  const tarjetaId = tipo === 'expense' ? (x.tarjetaId ?? null) : null;
  return { accountId: tarjetaId ? null : (x.accountId ?? null), tarjetaId };
}

/** Quita de fijos y plantillas una cuenta borrada o una tarjeta cerrada. Muta `datos`. */
export function olvidarMedioDePago(datos, { accountId, tarjetaId }) {
  for (const x of [...(datos.gastosFijos ?? []), ...(datos.plantillas ?? [])]) {
    if (accountId && x.accountId === accountId) x.accountId = null;
    if (tarjetaId && x.tarjetaId === tarjetaId) x.tarjetaId = null;
  }
}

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
    ...medioDePago(tipo, fijo),
    diaMes,
    activo: fijo.activo !== false,
    ultimoMesGenerado: fijo.ultimoMesGenerado ?? null,
  };
}

/**
 * Movimientos vigentes del mes que son el cobro de este fijo: los que generó el fijo y los que
 * llegaron por otra vía (correo, extracto, registro a mano) con el mismo comercio, aunque el monto
 * cambie (un servicio que varía). Así el cobro real reemplaza al fijo y no se cuenta dos veces.
 */
export function cobrosDelFijo(transacciones, fijo, mes, fijos = null) {
  const porNombre = (f, t) => {
    const nombres = new Set([normalizarComercio(f.nombre), normalizarComercio(f.comercio)]);
    nombres.delete('');
    const esDelTipo = f.tipo === 'income' ? t.type === 'income' : TIPOS_GASTO.has(t.type);
    if (!esDelTipo) return false;
    if (nombres.has(normalizarComercio(t.comercio || t.note)) && mismoMedio(t, f)) return true;
    // Con otro texto (el arriendo pagado por transferencia "a JUAN PEREZ"): el mismo monto exacto,
    // con el mismo medio de pago (los dos lo dicen) y a 3 días o menos de su fecha.
    const medio = (x) => (x.tarjetaId ? `t:${x.tarjetaId}` : x.accountId ? `a:${x.accountId}` : null);
    return (
      !!medio(f) &&
      medio(f) === medio(t) &&
      aEntero(t.amount) === aEntero(f.monto) &&
      Math.abs(diasEntre(String(t.date).slice(0, 10), diaEfectivoDelMes(mes, f.diaMes))) <= 3
    );
  };
  // Con la lista de fijos, un cobro real que encaja con varios (internet y celular "Claro" en la
  // misma cuenta) es de uno solo: el de monto más parecido.
  const esElMejor = (t) => {
    if (!fijos) return true;
    const candidatos = fijos.filter((f) => f.activo !== false && porNombre(f, t));
    if (candidatos.length < 2) return true;
    const dif = (f) => Math.abs(aEntero(f.monto) - aEntero(t.amount));
    const mejor = candidatos.reduce((a, b) => (dif(b) < dif(a) ? b : a));
    return mejor.id === fijo.id;
  };
  return (transacciones ?? []).filter(
    (t) =>
      cuenta(t) &&
      String(t.date).slice(0, 7) === mes &&
      (t.fijoId === fijo.id || (!t.fijoId && porNombre(fijo, t) && esElMejor(t))),
  );
}

/**
 * Si el fijo y el movimiento dicen con qué se pagan, deben coincidir: dos servicios "Claro" en
 * cuentas distintas son dos cobros. Si alguno no lo dice, basta el comercio.
 */
function mismoMedio(t, fijo) {
  const medio = (x) => (x.tarjetaId ? `t:${x.tarjetaId}` : x.accountId ? `a:${x.accountId}` : null);
  const a = medio(t);
  const b = medio(fijo);
  return !a || !b || a === b;
}

/** ¿Ya hay un movimiento (no descartado) de este fijo en el mes, o su cobro real? */
function yaRegistrado(datos, fijo, mes) {
  return (
    (datos.transactions ?? []).some(
      (t) => t.fijoId === fijo.id && t.estado !== 'descartado' && String(t.date).slice(0, 7) === mes,
    ) || cobrosDelFijo(datos.transactions, fijo, mes, datos.gastosFijos).length > 0
  );
}

/**
 * Cómo está un fijo en `mes` para proyectar pagos: `registrado` si ya hay un movimiento confirmado
 * (ese ya está en los saldos); `pendiente` es el movimiento en revisión, que aún NO está en los
 * saldos y por eso sigue siendo un pago por hacer; `descartado` si ya se generó este mes
 * (`ultimoMesGenerado`) y el usuario lo descartó o lo borró, sin otro movimiento que lo reemplace.
 * @returns {{registrado:boolean, pendiente:object|null, descartado:boolean}}
 */
export function estadoFijoEnMes(transacciones, fijo, mes, fijos = null) {
  const delMes = (transacciones ?? []).filter(
    (t) => t.fijoId === fijo.id && String(t.date).slice(0, 7) === mes,
  );
  const registrado = cobrosDelFijo(transacciones, fijo, mes, fijos).length > 0;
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

/**
 * Al editar un fijo, su cobro de `mes` que aún espera confirmación toma los datos nuevos (monto,
 * tipo, categoría, nombre y medio; la fecha se queda). Lo ya confirmado no se toca. Muta `datos`.
 * @returns {number} cuántos pendientes se actualizaron
 */
export function actualizarPendienteDelFijo(datos, fijo, mes) {
  let n = 0;
  for (const t of datos.transactions ?? []) {
    if (t.fijoId !== fijo.id || t.origen !== 'fijo' || t.estado !== 'pendiente_revision') continue;
    // Un pendiente dividido en partes ya repartió su monto: el nuevo no se copia en cada parte.
    const dividido =
      t.divididoDe != null || (datos.transactions ?? []).some((o) => o !== t && o.divididoDe === t.id);
    if (dividido) continue;
    if (String(t.date).slice(0, 7) !== mes) continue;
    Object.assign(t, {
      type: fijo.tipo ?? 'expense',
      amount: aEntero(fijo.monto),
      category: fijo.categoria,
      comercio: fijo.comercio || fijo.nombre,
      accountId: fijo.accountId ?? null,
      tarjetaId: fijo.tarjetaId ?? null,
    });
    n++;
  }
  return n;
}

/** Valida y normaliza una plantilla de 1 toque (monto 0 = se pregunta al usarla). */
export function validarPlantilla(p) {
  const nombre = String(p?.nombre ?? '').trim();
  if (!nombre) throw new Error('Escribe el nombre de la plantilla');
  const tipo = validarTipo(p.tipo);
  const monto = aEntero(p.monto);
  if (monto < 0) throw new Error('El monto no puede ser negativo');
  const medio = medioDePago(tipo, p);
  // Cuotas solo tienen sentido en un gasto con tarjeta.
  const cuotas = medio.tarjetaId && tipo === 'expense' && aEntero(p.cuotas) > 1 ? aEntero(p.cuotas) : null;
  return {
    id: p.id ?? null,
    nombre,
    cuotas,
    tipo,
    monto,
    categoria: String(p.categoria ?? '').trim() || categoriaPorDefecto(tipo),
    comercio: String(p.comercio ?? '').trim(),
    ...medioDePago(tipo, p),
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
    esCuota: Boolean(p.cuotas),
    cuotaInfo: p.cuotas ? { nCuotas: p.cuotas } : null,
  };
}

/**
 * Pendiente generado por un fijo cuyo cobro real ya llegó por otra vía: confirmarlo lo contaría dos
 * veces, así que no se ofrece para revisar ni cuenta como "por revisar".
 */
export function fijoYaCobrado(datos, t) {
  if (t.estado !== 'pendiente_revision' || !t.fijoId) return false;
  const fijo = (datos.gastosFijos ?? []).find((f) => f.id === t.fijoId);
  if (!fijo) return false;
  // Las otras partes del mismo cobro dividido no lo reemplazan: son el mismo cobro.
  const raiz = t.divididoDe ?? t.id;
  return cobrosDelFijo(datos.transactions, fijo, String(t.date).slice(0, 7), datos.gastosFijos).some(
    (c) => (c.divididoDe ?? c.id) !== raiz,
  );
}
