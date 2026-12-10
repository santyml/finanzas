/**
 * Proyección de flujo de caja: saldo disponible día a día para los próximos días.
 *
 * Parte de la liquidez actual (cuentas, efectivo y bolsillos) y aplica, en su fecha:
 * - gastos e ingresos fijos programados que aún no se registran;
 * - cobros recurrentes detectados (que no sean ya un fijo);
 * - pagos de tarjetas en su fecha límite (mínimo del extracto o estimado, sobre la deuda actual);
 * - cuotas de otras deudas (día `diaPago` de la deuda; sin él, el último día del mes);
 * - ingresos recurrentes detectados (nómina mensual o quincenal);
 * - y cada día, el gasto variable promedio de los últimos 3 meses cerrados.
 *
 * Supuesto: las compras nuevas con tarjeta se tratan como gasto variable de contado (se pagan a su
 * corte), así que los pagos de tarjeta solo amortizan la deuda que ya existe. Es una estimación
 * para anticipar apuros, no un extracto.
 */

import { aEntero, sumar, formatear } from './money.js';
import { sumarDias, sumarMeses, ultimoDiaMes, diaDelMes, diasEntre } from './fechas.js';
import { cuenta, saldoDeuda, TIPOS_GASTO } from './movimientos.js';
import { detectarRecurrentes } from './presupuesto.js';
import { normalizarComercio } from './categorias.js';
import { diaEfectivoDelMes, estadoFijoEnMes } from './fijos.js';
import { liquidez } from './salud.js';
import { saldoTarjeta, proximasFechas, pagoMinimoEstimado, cicloVigente } from './tarjetas.js';

const MESES_LARGOS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const TOLERANCIA_DIAS = 3;

/** "23 de enero". */
export function fechaLarga(dia) {
  return `${Number(dia.slice(8, 10))} de ${MESES_LARGOS[Number(dia.slice(5, 7)) - 1]}`;
}

const claveIngreso = (t) => normalizarComercio(t.comercio || t.note || t.category || '');

/**
 * Ingresos recurrentes: misma fuente, alrededor del mismo día del mes (±3 días), en al menos 2 de
 * los últimos 3 meses cerrados y con montos a ±20 % de la mediana. Una nómina quincenal produce dos
 * entradas (por ejemplo, días 15 y 30).
 * @returns {Array<{fuente:string, dia:number, monto:number, meses:number}>}
 */
export function detectarIngresosRecurrentes(transacciones, mesActual) {
  const meses = [1, 2, 3].map((k) => sumarMeses(mesActual, -k));
  const grupos = new Map();
  for (const t of transacciones) {
    if (!cuenta(t) || t.type !== 'income' || t.fijoId) continue;
    const mes = String(t.date).slice(0, 7);
    if (!meses.includes(mes)) continue;
    const clave = claveIngreso(t);
    if (!clave) continue;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push({ mes, dia: Number(String(t.date).slice(8, 10)), monto: aEntero(t.amount) });
  }
  const salida = [];
  for (const [fuente, lista] of grupos) {
    lista.sort((a, b) => a.dia - b.dia);
    // Agrupa por cercanía del día del mes.
    const racimos = [];
    for (const item of lista) {
      const ultimo = racimos[racimos.length - 1];
      if (ultimo && item.dia - ultimo[ultimo.length - 1].dia <= TOLERANCIA_DIAS) ultimo.push(item);
      else racimos.push([item]);
    }
    for (const r of racimos) {
      const mesesDistintos = new Set(r.map((x) => x.mes)).size;
      if (mesesDistintos < 2) continue;
      const montos = r.map((x) => x.monto).sort((a, b) => a - b);
      const mediana = montos[Math.floor(montos.length / 2)];
      if (!montos.every((m) => Math.abs(m - mediana) <= mediana * 0.2)) continue;
      const dias = r.map((x) => x.dia);
      salida.push({ fuente, dia: dias[Math.floor(dias.length / 2)], monto: mediana, meses: mesesDistintos });
    }
  }
  return salida.sort((a, b) => a.dia - b.dia);
}

/**
 * Gasto variable promedio por día en los últimos 3 meses cerrados: todo gasto de caja menos los
 * fijos programados y los cobros recurrentes (esos se proyectan aparte, en su fecha), sin intereses
 * ni cargos a tarjeta. Con menos de 3 meses de historia se promedia desde el mes del primer
 * movimiento: dividir entre 3 meses subestimaría el gasto de quien recién empieza.
 */
export function gastoVariableDiario(transacciones, mesActual, excluir = new Set()) {
  let total = 0;
  let dias = 0;
  const mesesConDatos = transacciones
    .filter((t) => cuenta(t))
    .map((t) => String(t.date).slice(0, 7))
    .filter((m) => /^\d{4}-\d{2}$/.test(m) && m < mesActual);
  if (!mesesConDatos.length) return 0;
  const primero = mesesConDatos.reduce((a, b) => (a < b ? a : b));
  // Los 3 meses cerrados del calendario (o los que haya desde el primero): un mes sin gastos cuenta
  // 0 con todos sus días. Los intereses y los cargos a tarjeta ya están en la deuda de la tarjeta.
  for (let k = 1; k <= 3; k++) {
    const mes = sumarMeses(mesActual, -k);
    if (mes < primero) break;
    const delMes = transacciones.filter(
      (t) =>
        cuenta(t) &&
        TIPOS_GASTO.has(t.type) &&
        t.type !== 'interes' &&
        !t.tarjetaId &&
        String(t.date).slice(0, 7) === mes,
    );
    dias += ultimoDiaMes(mes);
    total += sumar(
      delMes
        .filter((t) => !t.fijoId && !excluir.has(normalizarComercio(t.comercio || t.note)))
        .map((t) => t.amount),
    );
  }
  return dias ? Math.round(total / dias) : 0;
}

/** Meses (`AAAA-MM`) que toca el horizonte desde `hoy`. */
function mesesDelHorizonte(hoy, fin) {
  const meses = [];
  for (let m = hoy.slice(0, 7); m <= fin.slice(0, 7); m = sumarMeses(m, 1)) meses.push(m);
  return meses;
}

/**
 * Eventos con fecha dentro de `[hoy, fin]`.
 * @returns {Array<{fecha:string, tipo:string, titulo:string, monto:number, entra:boolean}>}
 */
export function eventosProyeccion(datos, hoy, fin) {
  const tx = datos.transactions;
  const mesActual = hoy.slice(0, 7);
  const meses = mesesDelHorizonte(hoy, fin);
  const eventos = [];
  const agregar = (e) => {
    if (e.fecha >= hoy && e.fecha <= fin && e.monto > 0) eventos.push(e);
  };

  // Fijos programados (los cargados a tarjeta se pagan con la tarjeta, no tocan la caja hoy).
  const nombresFijos = new Set();
  for (const fijo of datos.gastosFijos ?? []) {
    if (fijo.activo === false) continue;
    nombresFijos.add(normalizarComercio(fijo.nombre));
    if (fijo.comercio) nombresFijos.add(normalizarComercio(fijo.comercio));
    if (fijo.tarjetaId) continue;
    for (const mes of meses) {
      // Lo confirmado ya está en la liquidez; lo pendiente de revisión todavía no, así que se
      // proyecta (hoy, si su día ya pasó) para que no desaparezca de la caja.
      const estado = estadoFijoEnMes(tx, fijo, mes);
      if (estado.registrado || estado.descartado) continue;
      const fecha = diaEfectivoDelMes(mes, fijo.diaMes);
      agregar({
        fecha: estado.pendiente && fecha < hoy ? hoy : fecha,
        tipo: 'fijo',
        titulo: fijo.nombre,
        monto: aEntero(estado.pendiente ? estado.pendiente.amount : fijo.monto),
        entra: fijo.tipo === 'income',
      });
    }
  }

  // Cobros recurrentes detectados que no son un fijo (los cobrados a tarjeta ya están en su deuda).
  const recurrentes = detectarRecurrentes(
    tx.filter((t) => !t.tarjetaId),
    mesActual,
  ).filter((r) => !nombresFijos.has(r.comercio));
  const cobradoEn = (comercio, mes) =>
    tx.some(
      (t) =>
        cuenta(t) &&
        TIPOS_GASTO.has(t.type) &&
        String(t.date).slice(0, 7) === mes &&
        normalizarComercio(t.comercio || t.note) === comercio,
    );
  for (const r of recurrentes) {
    for (const mes of meses) {
      if (mes === mesActual && cobradoEn(r.comercio, mes)) continue;
      agregar({
        fecha: diaDelMes(mes, r.dia),
        tipo: 'recurrente',
        titulo: r.comercio,
        monto: r.monto,
        entra: false,
      });
    }
  }

  // Ingresos recurrentes (nómina). Uno ya recibido cerca de su día no se vuelve a sumar ese mes.
  for (const ing of detectarIngresosRecurrentes(tx, mesActual)) {
    for (const mes of meses) {
      const fecha = diaDelMes(mes, ing.dia);
      const recibido = tx.some(
        (t) =>
          cuenta(t) &&
          t.type === 'income' &&
          claveIngreso(t) === ing.fuente &&
          Math.abs(diasEntre(fecha, String(t.date).slice(0, 10))) <= TOLERANCIA_DIAS,
      );
      if (!recibido) agregar({ fecha, tipo: 'ingreso', titulo: ing.fuente, monto: ing.monto, entra: true });
    }
  }

  // Tarjetas: pago mínimo en cada fecha límite, amortizando la deuda actual.
  for (const t of (datos.tarjetas || []).filter((x) => x.estado !== 'cerrada')) {
    let pendiente = saldoTarjeta(t, tx);
    let desde = hoy;
    let primero = true;
    while (pendiente > 0) {
      const { limitePago } = proximasFechas(t, desde);
      if (limitePago > fin) break;
      let pago = pagoMinimoEstimado(pendiente, t.tasaEA || 0);
      if (primero) {
        const ciclo = cicloVigente(datos.ciclos || [], t.id, hoy);
        const delCiclo = ciclo && ciclo.fechaLimitePago === limitePago;
        if (delCiclo && ciclo.pagado) pago = 0;
        else if (delCiclo && aEntero(ciclo.pagoMinimo) > 0) pago = aEntero(ciclo.pagoMinimo);
      }
      pago = Math.min(pago, pendiente);
      agregar({
        fecha: limitePago,
        tipo: 'tarjeta',
        titulo: `Tarjeta ${t.alias}`,
        monto: pago,
        entra: false,
      });
      pendiente -= pago;
      primero = false;
      desde = sumarDias(limitePago, 1);
    }
  }

  // Otras deudas: cuota mensual mientras quede saldo.
  for (const d of datos.deudas || []) {
    const cuota = aEntero(d.pagoMinimo);
    let pendiente = saldoDeuda(d, tx);
    if (!(cuota > 0)) continue;
    for (const mes of meses) {
      if (pendiente <= 0) break;
      const abonado =
        mes === mesActual &&
        tx.some(
          (t) =>
            t.type === 'pago_deuda' && t.deudaId === d.id && cuenta(t) && String(t.date).slice(0, 7) === mes,
        );
      if (abonado) continue;
      const pago = Math.min(cuota, pendiente);
      agregar({
        fecha: diaDelMes(mes, Number(d.diaPago) || 31),
        tipo: 'deuda',
        titulo: d.nombre,
        monto: pago,
        entra: false,
      });
      pendiente -= pago;
    }
  }

  return eventos.sort((a, b) => a.fecha.localeCompare(b.fecha) || Number(b.entra) - Number(a.entra));
}

/**
 * Proyecta el saldo disponible día a día. El día 0 es hoy (solo con los eventos de hoy: el gasto
 * variable de hoy ya está, en parte, en los movimientos).
 * @param {string} hoy `AAAA-MM-DD`
 * @returns {{saldoInicial:number, gastoDiario:number, dias:Array<{fecha:string, saldo:number,
 *   entradas:number, salidas:number}>, eventos:Array<object>, minimo:{fecha:string, saldo:number},
 *   primerNegativo:{fecha:string, saldo:number}|null, final:number}}
 */
export function proyectarFlujoCaja(datos, hoy, horizonte = 90) {
  const fin = sumarDias(hoy, horizonte);
  const mesActual = hoy.slice(0, 7);
  const eventos = eventosProyeccion(datos, hoy, fin);
  const excluir = new Set([
    ...detectarRecurrentes(datos.transactions, mesActual).map((r) => r.comercio),
    ...(datos.gastosFijos ?? []).flatMap((f) => [
      normalizarComercio(f.nombre),
      normalizarComercio(f.comercio),
    ]),
  ]);
  excluir.delete('');
  const gastoDiario = gastoVariableDiario(datos.transactions, mesActual, excluir);
  const saldoInicial = liquidez(datos);

  const porFecha = new Map();
  for (const e of eventos) {
    if (!porFecha.has(e.fecha)) porFecha.set(e.fecha, []);
    porFecha.get(e.fecha).push(e);
  }

  const dias = [];
  let saldo = saldoInicial;
  let minimo = null;
  let primerNegativo = null;
  for (let i = 0; i <= horizonte; i++) {
    const fecha = sumarDias(hoy, i);
    const del = porFecha.get(fecha) ?? [];
    const entradas = sumar(del.filter((e) => e.entra).map((e) => e.monto));
    const salidas = sumar(del.filter((e) => !e.entra).map((e) => e.monto)) + (i > 0 ? gastoDiario : 0);
    saldo += entradas - salidas;
    dias.push({ fecha, saldo, entradas, salidas });
    if (!minimo || saldo < minimo.saldo) minimo = { fecha, saldo };
    if (!primerNegativo && saldo < 0) primerNegativo = { fecha, saldo };
  }
  return { saldoInicial, gastoDiario, dias, eventos, minimo, primerNegativo, final: saldo };
}

/**
 * Aviso para mostrar: si algún día queda en negativo, cuándo y cuánto (el primero y el peor).
 * @returns {{nivel:'urgente'|'ok', texto:string}}
 */
export function avisoProyeccion(p) {
  if (p.primerNegativo) {
    const peor =
      p.minimo.fecha !== p.primerNegativo.fecha
        ? ` Lo más bajo sería ${formatear(p.minimo.saldo)} el ${fechaLarga(p.minimo.fecha)}.`
        : '';
    return {
      nivel: 'urgente',
      texto: `El ${fechaLarga(p.primerNegativo.fecha)} quedarías en ${formatear(p.primerNegativo.saldo)}.${peor}`,
    };
  }
  return {
    nivel: 'ok',
    texto: `Tu punto más bajo sería ${formatear(p.minimo.saldo)} el ${fechaLarga(p.minimo.fecha)}.`,
  };
}
