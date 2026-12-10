/**
 * Simulador de laddering ("escalera") de CDT: el monto se reparte en varios CDT con plazos
 * distintos para que el dinero vaya quedando disponible por partes. Se compara contra un único
 * CDT al plazo más largo. Todo en pesos enteros; el cálculo de cada CDT reutiliza `proyeccionCdt`.
 */

import { aEntero, prorratear, sumar } from './money.js';
import { esDiaValido, sumarDias, sumarMeses, diasEntre } from './fechas.js';
import { proyeccionCdt } from './deudas.js';

/** GMF (4 × 1000) sobre lo que se retira de la cuenta al vencer cada CDT, si aplica. */
export const TASA_GMF_POR_MIL = 4;
export const RETENCION_CDT = 4;

const fechaValida = (dia) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dia ?? ''));
  return !!m && esDiaValido(Number(m[1]), Number(m[2]), Number(m[3]));
};

/**
 * Valida y normaliza los escalones `{dias, tasaEA}`. Lanza RangeError con un mensaje para el usuario.
 * @returns {Array<{dias:number, tasaEA:number}>}
 */
function normalizarEscalones(escalones) {
  if (!Array.isArray(escalones) || !escalones.length) throw new RangeError('Agrega al menos un escalón');
  return escalones.map((e, i) => {
    const dias = Number(e?.dias);
    const tasaEA = Number(e?.tasaEA);
    if (!Number.isInteger(dias) || dias < 1 || dias > 3650)
      throw new RangeError(`Escalón ${i + 1}: el plazo debe ser un número entero de días entre 1 y 3650`);
    if (!Number.isFinite(tasaEA) || tasaEA < 0 || tasaEA > 100)
      throw new RangeError(`Escalón ${i + 1}: la tasa EA debe estar entre 0 % y 100 %`);
    return { dias, tasaEA };
  });
}

/** Valor que llega a la cuenta y GMF al retirarlo. */
function liquidar(proy, gmf) {
  const impuesto = gmf ? Math.round((proy.neto * TASA_GMF_POR_MIL) / 1000) : 0;
  return { gmf: impuesto, disponible: proy.neto - impuesto };
}

/**
 * Simula la escalera.
 * @param {{monto:number, fechaInicio:string, escalones:Array<{dias:number,tasaEA:number}>,
 *   retencion?:number, gmf?:boolean, pesos?:number[]}} opciones
 *   `pesos`: reparto relativo del monto entre escalones (por defecto, partes iguales).
 *   `gmf`: descuenta el 4 × 1000 al retirar cada vencimiento.
 * @returns {{
 *   calendario: Array<{n:number, dias:number, tasaEA:number, capital:number, fechaVencimiento:string,
 *     mes:string, interesBruto:number, retencion:number, gmf:number, neto:number, disponible:number}>,
 *   totales: {capital:number, interesBruto:number, retencion:number, gmf:number, disponible:number,
 *     rendimientoNeto:number, rendimientoNetoPct:number},
 *   liquidez: Array<{mes:string, disponible:number, acumulado:number}>,
 *   unico: {dias:number, tasaEA:number, fechaVencimiento:string, interesBruto:number, retencion:number,
 *     gmf:number, disponible:number, rendimientoNeto:number},
 *   comparacion: {diferenciaNeta:number, primeraLiquidez:string, diasPrimeraLiquidez:number,
 *     diasLiquidezUnico:number}
 * }}
 */
export function simularLaddering({
  monto,
  fechaInicio,
  escalones,
  retencion = RETENCION_CDT,
  gmf = false,
  pesos,
}) {
  const capital = aEntero(monto);
  if (!(capital > 0)) throw new RangeError('El monto debe ser mayor que cero');
  if (!fechaValida(fechaInicio)) throw new RangeError('La fecha de inicio no es válida');
  const ret = Number(retencion);
  if (!Number.isFinite(ret) || ret < 0 || ret > 100)
    throw new RangeError('La retención debe estar entre 0 % y 100 %');
  const lista = normalizarEscalones(escalones);
  const reparto = pesos ?? lista.map(() => 1);
  if (reparto.length !== lista.length || reparto.some((p) => !(Number(p) >= 0)))
    throw new RangeError('El reparto debe tener un peso no negativo por escalón');
  const partes = prorratear(capital, reparto.map(Number));
  if (partes.some((p) => p <= 0)) throw new RangeError('El monto es muy pequeño para tantos escalones');

  const calendario = lista
    .map((e, i) => {
      const proy = proyeccionCdt({ monto: partes[i], tasaEA: e.tasaEA, dias: e.dias, retencion: ret });
      const fechaVencimiento = sumarDias(fechaInicio, e.dias);
      return {
        n: i + 1,
        dias: e.dias,
        tasaEA: e.tasaEA,
        capital: partes[i],
        fechaVencimiento,
        mes: fechaVencimiento.slice(0, 7),
        interesBruto: proy.rendimiento,
        retencion: proy.retencion,
        neto: proy.neto,
        ...liquidar(proy, gmf),
      };
    })
    .sort((a, b) => a.dias - b.dias || a.n - b.n);

  const interesBruto = sumar(calendario.map((c) => c.interesBruto));
  const retenido = sumar(calendario.map((c) => c.retencion));
  const gmfTotal = sumar(calendario.map((c) => c.gmf));
  const disponible = sumar(calendario.map((c) => c.disponible));
  const rendimientoNeto = disponible - capital;

  // Liquidez mes a mes, desde el mes de apertura hasta el último vencimiento (incluye meses en cero).
  const mesInicio = fechaInicio.slice(0, 7);
  const ultimoMes = calendario[calendario.length - 1].mes;
  const liquidez = [];
  let acumulado = 0;
  for (let mes = mesInicio; mes <= ultimoMes; mes = sumarMeses(mes, 1)) {
    const delMes = sumar(calendario.filter((c) => c.mes === mes).map((c) => c.disponible));
    acumulado += delMes;
    liquidez.push({ mes, disponible: delMes, acumulado });
  }

  // Un único CDT por todo el monto al plazo más largo, con la tasa de ese plazo.
  const largo = calendario.reduce((m, c) =>
    c.dias > m.dias || (c.dias === m.dias && c.tasaEA > m.tasaEA) ? c : m,
  );
  const proyUnico = proyeccionCdt({ monto: capital, tasaEA: largo.tasaEA, dias: largo.dias, retencion: ret });
  const liqUnico = liquidar(proyUnico, gmf);
  const fechaUnico = sumarDias(fechaInicio, largo.dias);
  const unico = {
    dias: largo.dias,
    tasaEA: largo.tasaEA,
    fechaVencimiento: fechaUnico,
    interesBruto: proyUnico.rendimiento,
    retencion: proyUnico.retencion,
    gmf: liqUnico.gmf,
    disponible: liqUnico.disponible,
    rendimientoNeto: liqUnico.disponible - capital,
  };

  return {
    calendario,
    totales: {
      capital,
      interesBruto,
      retencion: retenido,
      gmf: gmfTotal,
      disponible,
      rendimientoNeto,
      rendimientoNetoPct: Math.round((rendimientoNeto / capital) * 10000) / 100,
    },
    liquidez,
    unico,
    comparacion: {
      diferenciaNeta: rendimientoNeto - unico.rendimientoNeto,
      primeraLiquidez: calendario[0].fechaVencimiento,
      diasPrimeraLiquidez: diasEntre(fechaInicio, calendario[0].fechaVencimiento),
      diasLiquidezUnico: largo.dias,
    },
  };
}

/**
 * Lee un texto de plazos y tasas como `90:9.5, 180:10, 360:10.8` (días:tasa EA). Acepta `;` o saltos
 * de línea como separadores y coma decimal si va con `:` (`90:9,5`). Lanza RangeError si algo no cuadra.
 * @returns {Array<{dias:number, tasaEA:number}>}
 */
export function interpretarEscalones(texto) {
  const trozos = String(texto ?? '')
    .split(/[;\n]|,\s+|,(?=\s*\d+\s*:)/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!trozos.length) throw new RangeError('Escribe al menos un plazo con su tasa, p. ej. 90:9.5');
  return trozos.map((t) => {
    const m = /^(\d+)\s*(?:d[ií]as?)?\s*:\s*(\d+(?:[.,]\d+)?)\s*%?$/i.exec(t);
    if (!m) throw new RangeError(`No entiendo "${t}": usa días:tasa, p. ej. 180:10.2`);
    return { dias: Number(m[1]), tasaEA: Number(m[2].replace(',', '.')) };
  });
}
