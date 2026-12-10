/**
 * Análisis para decidir: cómo va a cerrar el mes, en qué categorías se está gastando distinto,
 * qué pagos vienen y cómo se ha movido el patrimonio. Todo son funciones puras sobre los datos.
 */

import { ultimoDiaMes, diasEntre, sumarDias } from './fechas.js';
import { estadisticasMes, promedioCategoria, movimientosHasta } from './movimientos.js';
import { serieNetoMensual } from './patrimonio.js';
import { promediosMensuales, ingresoEsperadoDelMes } from './salud.js';
import { vencimientoCdt } from './deudas.js';
import { eventosProyeccion, cobrosFijosDelMes } from './proyeccion.js';

export { vencimientoCdt };

/**
 * Proyección del gasto al cierre del mes.
 *
 * Separa lo fijo de lo variable: los cobros recurrentes que aún no llegan se suman completos, y el
 * gasto variable se proyecta con el ritmo diario que llevas. En los primeros días del mes ese ritmo
 * es poco fiable, así que se mezcla con tu promedio histórico (peso total a partir del día 10).
 * @param {string} hoy `AAAA-MM-DD`
 * @returns {{gastado:number, proyectado:number, promedio:number, ingresoEsperado:number,
 *   ahorroProyectado:number, tasaProyectada:number|null, fijosPendientes:number, hayBase:boolean}}
 */
export function proyeccionCierre(datos, hoy) {
  const mes = hoy.slice(0, 7);
  const dia = Number(hoy.slice(8, 10));
  const diasMes = ultimoDiaMes(mes);
  const tx = datos.transactions;
  const s = estadisticasMes(tx, mes);
  // El ritmo sale de lo gastado hasta hoy: un gasto ya programado para más adelante se suma una vez, no se extrapola.
  const hastaHoy = estadisticasMes(movimientosHasta(tx, hoy), mes);
  const prom = promediosMensuales(tx, mes);
  // Lo fijo del mes sale de la misma cuenta que usa "Puedes gastar hoy".
  const fijos = cobrosFijosDelMes(datos, hoy);
  const fijosPendientes = fijos.porVenir;
  const fijosCobrados = fijos.cobrado;
  const totalFijos = fijos.total;

  // Lo variable de hasta hoy descuenta solo los fijos ya cobrados hasta hoy: uno registrado
  // para el día 20 no está en `hastaHoy` (y ya cuenta en `s.expense`).
  const fijosHastaHoy = cobrosFijosDelMes({ ...datos, transactions: movimientosHasta(tx, hoy) }, hoy).cobrado;
  const variableHastaHoy = Math.max(0, hastaHoy.expense - Math.min(fijosCobrados, fijosHastaHoy));
  const ritmoActual = variableHastaHoy / dia;
  const ritmoHistorico = prom.meses ? Math.max(0, prom.gasto - totalFijos) / diasMes : ritmoActual;
  const peso = prom.meses ? Math.min(1, dia / 10) : 1;
  const ritmo = peso * ritmoActual + (1 - peso) * ritmoHistorico;

  const proyectado = s.expense + Math.round(ritmo * (diasMes - dia)) + fijosPendientes;
  const ingresoEsperado = ingresoEsperadoDelMes(tx, mes);
  const ahorroProyectado = ingresoEsperado - proyectado;
  return {
    gastado: hastaHoy.expense,
    proyectado,
    promedio: prom.gasto,
    ingresoEsperado,
    ahorroProyectado,
    tasaProyectada: ingresoEsperado > 0 ? Math.round((ahorroProyectado / ingresoEsperado) * 100) : null,
    fijosPendientes,
    hayBase: s.expense > 0 || prom.meses > 0,
  };
}

/**
 * Gasto por categoría del mes frente al promedio de los últimos meses cerrados con datos.
 * @returns {Array<{categoria:string, actual:number, promedio:number|null, delta:number|null, parte:number}>}
 *   `parte` es el porcentaje del gasto del mes; `promedio` y `delta` son null si no hay historia.
 */
export function comparativoCategorias(transacciones, mes, meses = 3, hoy = null) {
  // Con `hoy`, el mes en curso va hasta hoy: un gasto programado para el día 25 aún no se gastó.
  if (hoy) transacciones = movimientosHasta(transacciones, hoy);
  const actual = estadisticasMes(transacciones, mes);
  return Object.keys(actual.byCategory)
    .map((categoria) => {
      const valor = actual.byCategory[categoria] || 0;
      const { promedio } = promedioCategoria(transacciones, categoria, mes, { meses });
      return {
        categoria,
        actual: valor,
        promedio,
        delta: promedio == null ? null : valor - promedio,
        parte: actual.expense > 0 ? Math.round((valor / actual.expense) * 100) : 0,
      };
    })
    .sort((a, b) => b.actual - a.actual);
}

/**
 * Pagos y vencimientos de los próximos días: los mismos eventos del flujo de caja (fijos,
 * recurrentes, tarjetas, deudas, movimientos ya registrados a futuro y CDT que vencen), sin la
 * nómina ni otros ingresos esperados (salvo los CDT que vencen). Lo que ya debió salir y no ha salido va primero, con días negativos.
 * @param {string} hoy `AAAA-MM-DD`
 * @returns {Array<{tipo:string, fecha:string|null, dias:number|null, titulo:string, monto:number,
 *   detalle:string, entra:boolean}>}
 */
export function proximosCompromisos(datos, hoy, horizonte = 30) {
  return (
    eventosProyeccion(datos, hoy, sumarDias(hoy, horizonte))
      // Son pagos: lo que entra solo se muestra si es un CDT que vence.
      .filter((e) => !e.entra || e.tipo === 'cdt')
      .map((e) => {
        const fecha = e.sinFecha ? null : (e.vencio ?? e.fecha);
        return {
          tipo: e.tipo,
          fecha,
          dias: fecha ? diasEntre(hoy, fecha) : null,
          titulo: e.titulo,
          monto: e.monto,
          detalle: e.detalle,
          entra: e.entra,
        };
      })
      .sort((a, b) => (a.dias ?? Infinity) - (b.dias ?? Infinity) || b.monto - a.monto)
  );
}

/**
 * Patrimonio neto al cierre de cada uno de los últimos meses (el actual, a la fecha `hoy` si se da).
 * Delega en `serieNetoMensual` para que no haya dos reconstrucciones distintas del mismo número.
 * @returns {Array<{mes:string, neto:number, activos:number, pasivos:number}>}
 */
export function patrimonioHistorico(datos, mesActual, meses = 6, hoy) {
  return serieNetoMensual(datos, mesActual, { maxMeses: meses, hoy }).map(
    ({ mes, neto, activos, pasivos }) => ({
      mes,
      neto,
      activos,
      pasivos,
    }),
  );
}

/**
 * Cómo va el ahorro del mes frente a la meta, para el titular de Inicio. Con base para estimar el
 * cierre, habla del cierre (la misma cifra que la proyección del mes); si no, de lo que va hasta hoy.
 * `hastaHoy` son las cifras del mes hasta hoy (lo programado a futuro no cuenta): las del anillo.
 * @returns {{estado:'sin_movimientos'|'rojo'|'cumple'|'bajo', base:'cierre'|'hoy', hastaHoy:object}}
 */
export function estadoAhorroMes(datos, hoy, meta) {
  const s = estadisticasMes(movimientosHasta(datos.transactions, hoy), hoy.slice(0, 7));
  if (s.income <= 0 && s.expense <= 0) return { estado: 'sin_movimientos', base: 'hoy', hastaHoy: s };
  const c = proyeccionCierre(datos, hoy);
  if (c.hayBase && c.ingresoEsperado > 0)
    return {
      estado: c.ahorroProyectado < 0 ? 'rojo' : c.tasaProyectada >= meta ? 'cumple' : 'bajo',
      base: 'cierre',
      hastaHoy: s,
    };
  return {
    estado: s.balance < 0 ? 'rojo' : s.savingsRate >= meta ? 'cumple' : 'bajo',
    base: 'hoy',
    hastaHoy: s,
  };
}
