/** Simulador de pago de deudas, flujo de caja y comparador con CDT. */

import { aEntero, sumar } from './money.js';
import { sumarMeses, diaDelMes, diasEntre } from './fechas.js';
import { tasaMensual, amortizacionDiferida } from './tarjetas.js';
import { cuenta, saldoDeuda } from './movimientos.js';

const MAX_MESES = 600;

/** Orden de prioridad: avalancha = mayor tasa primero; bola de nieve = menor saldo primero. */
function ordenar(deudas, estrategia) {
  const copia = [...deudas];
  if (estrategia === 'avalancha') return copia.sort((a, b) => b.tasaEA - a.tasaEA || a.saldo - b.saldo);
  if (estrategia === 'bola_de_nieve') return copia.sort((a, b) => a.saldo - b.saldo || b.tasaEA - a.tasaEA);
  throw new RangeError(`Estrategia desconocida: ${estrategia}`);
}

/**
 * Simula mes a mes: causa intereses, paga mínimos y destina el resto a la deuda prioritaria.
 * Lo que libera una deuda saldada pasa a la siguiente en el mismo mes.
 * @param {Array<{id:string,saldo:number,tasaEA:number,pagoMinimo:number}>} deudas
 * @param {{estrategia:'avalancha'|'bola_de_nieve', presupuesto:number, mesInicio:string, soloMinimos?:boolean}} opciones
 *   `soloMinimos`: lo que libera una deuda saldada no se reinvierte en las demás.
 * @returns {{factible:boolean, motivo?:string, meses:number, intereses:number, fechaLibertad:string|null, serie:number[]}}
 */
export function simular(deudas, { estrategia, presupuesto, mesInicio, soloMinimos = false }) {
  const vivas = deudas
    .filter((d) => aEntero(d.saldo) > 0)
    .map((d) => ({
      ...d,
      saldo: aEntero(d.saldo),
      i: tasaMensual(d.tasaEA),
      pagoMinimo: aEntero(d.pagoMinimo),
    }));
  const serie = [sumar(vivas.map((d) => d.saldo))];
  const tope = aEntero(presupuesto);
  if (!vivas.length) return { factible: true, meses: 0, intereses: 0, fechaLibertad: mesInicio, serie };
  if (tope < sumar(vivas.map((d) => d.pagoMinimo))) {
    return {
      factible: false,
      motivo: 'El presupuesto no cubre los pagos mínimos',
      meses: 0,
      intereses: 0,
      fechaLibertad: null,
      serie,
    };
  }
  let meses = 0;
  let intereses = 0;
  while (vivas.some((d) => d.saldo > 0)) {
    if (meses >= MAX_MESES) {
      return {
        factible: false,
        motivo: 'La deuda no se liquida: el presupuesto no alcanza a cubrir los intereses',
        meses,
        intereses,
        fechaLibertad: null,
        serie,
      };
    }
    let disponible = tope;
    for (const d of vivas) {
      if (d.saldo <= 0) continue;
      const interes = Math.round(d.saldo * d.i);
      intereses += interes;
      d.saldo += interes;
    }
    for (const d of vivas) {
      const pago = Math.min(d.saldo, d.pagoMinimo);
      d.saldo -= pago;
      disponible -= pago;
    }
    for (const d of soloMinimos ? [] : ordenar(vivas, estrategia)) {
      if (disponible <= 0) break;
      const extra = Math.min(d.saldo, disponible);
      d.saldo -= extra;
      disponible -= extra;
    }
    meses++;
    serie.push(sumar(vivas.map((d) => d.saldo)));
  }
  return { factible: true, meses, intereses, fechaLibertad: sumarMeses(mesInicio, meses), serie };
}

/** Compara ambas estrategias contra pagar solo los mínimos. */
export function compararEstrategias(deudas, presupuesto, mesInicio) {
  const minimos = sumar(deudas.filter((d) => aEntero(d.saldo) > 0).map((d) => d.pagoMinimo));
  const base = simular(deudas, {
    estrategia: 'avalancha',
    presupuesto: minimos,
    mesInicio,
    soloMinimos: true,
  });
  const resultado = {};
  for (const estrategia of ['avalancha', 'bola_de_nieve']) {
    const r = simular(deudas, { estrategia, presupuesto, mesInicio });
    resultado[estrategia] = {
      ...r,
      interesesAhorrados: r.factible && base.factible ? base.intereses - r.intereses : null,
    };
  }
  return { ...resultado, soloMinimos: base };
}

/**
 * Compromisos por mes: cuotas diferidas y fijos por mes frente a un ingreso esperado. Las cuotas
 * que faltan parten de las ya facturadas (`cuotasCausadas`); sin ese dato, de `cuotasPagadas`.
 * Una diferida con `desfase` (meses hasta que vence su próxima cuota) no paga antes; un recurrente
 * con `meses` solo cuenta esos meses (una deuda, hasta saldarse).
 * @returns {Array<{mes:string, ingresos:number, cuotas:number, recurrentes:number, neto:number}>}
 */
export function flujoCaja({
  mesInicio,
  meses = 12,
  ingresoMensual = 0,
  recurrentes = [],
  diferidas = [],
  cuotasPorMes = [],
  primerMes = null,
}) {
  const salida = [];
  for (let k = 0; k < meses; k++) {
    let cuotas = aEntero(cuotasPorMes[k] ?? 0);
    for (const c of diferidas) {
      let tabla;
      try {
        // Tasa vacía = 0 y una sola cuota sin interés, como en el resto de la app.
        ({ tabla } = amortizacionDiferida(c));
      } catch {
        continue;
      }
      const desfase = Math.max(0, Number(c.desfase) || 0);
      if (k < desfase) continue;
      const fila = tabla[(c.cuotasCausadas ?? c.cuotasPagadas ?? 0) + k - desfase];
      if (fila) cuotas += fila.cuota;
    }
    // El mes en curso usa lo que ya se sabe de él (ingreso esperado, fijos cobrados y por venir).
    const ingresos = aEntero(k === 0 && primerMes ? primerMes.ingresos : ingresoMensual);
    const totalRecurrentes = sumar(
      recurrentes.filter((r) => (r.meses == null || k < r.meses) && k >= (r.desde ?? 0)).map((r) => r.monto),
    );
    const fijos = k === 0 && primerMes ? aEntero(primerMes.recurrentes) : totalRecurrentes;
    salida.push({
      mes: sumarMeses(mesInicio, k),
      ingresos,
      cuotas,
      recurrentes: fijos,
      neto: ingresos - cuotas - fijos,
    });
  }
  return salida;
}

/**
 * Comparador pagar tarjeta vs. CDT: qué genera cada opción sobre el mismo monto y plazo.
 * Solo muestra diferencias: la decisión es del usuario. Por defecto aplica retención del 4 % a rendimientos CDT.
 */
export function pagarVsCdt({ monto, tasaTarjetaEA, tasaCdtEA, meses, retencion = 4 }) {
  const capital = aEntero(monto);
  const factor = (ea) => Math.pow(1 + ea / 100, meses / 12) - 1;
  const interesEvitado = Math.round(capital * factor(tasaTarjetaEA));
  const rendimientoBruto = Math.round(capital * factor(tasaCdtEA));
  const rendimientoCdt = rendimientoBruto - Math.round((rendimientoBruto * retencion) / 100);
  return { interesEvitado, rendimientoCdt, diferencia: interesEvitado - rendimientoCdt };
}

/**
 * Valor de un CDT al vencimiento con interés compuesto EA y retención en la fuente sobre el
 * rendimiento (4 % por defecto en Colombia). Lo que llega a la cuenta es el neto.
 * @returns {{bruto:number, rendimiento:number, retencion:number, neto:number}}
 */
export function proyeccionCdt({ monto, tasaEA, dias, retencion = 4 }) {
  const capital = aEntero(monto);
  const rendimiento = Math.round(capital * (Math.pow(1 + Number(tasaEA) / 100, Math.max(0, dias) / 365) - 1));
  const retenido = Math.round((rendimiento * retencion) / 100);
  return {
    bruto: capital + rendimiento,
    rendimiento,
    retencion: retenido,
    neto: capital + rendimiento - retenido,
  };
}

/** Convierte tasa mensual vencida (%) a efectiva anual (%) y viceversa. */
export function tasaMvAEa(mv) {
  return (Math.pow(1 + Math.max(0, Number(mv)) / 100, 12) - 1) * 100;
}

export function tasaEaAMv(ea) {
  return (Math.pow(1 + Math.max(0, Number(ea)) / 100, 1 / 12) - 1) * 100;
}

function cuotaFijaMensual(capital, i, n) {
  if (n <= 0 || capital <= 0) return 0;
  if (i <= 0) return Math.round(capital / n);
  return Math.round((capital * i) / (1 - Math.pow(1 + i, -n)));
}

/**
 * Tabla completa de amortización francesa de un préstamo con tasa mensual vencida (%)
 * y estado tras `cuotasPagadas`.
 */
export function tablaAmortizacionPrestamo({ montoInicial, plazoMeses, tasaMV, cuotasPagadas = 0 }) {
  const principal = aEntero(montoInicial);
  const n = Math.max(1, Math.round(Number(plazoMeses) || 1));
  const pagadas = Math.min(n, Math.max(0, Math.round(Number(cuotasPagadas) || 0)));
  const i = Math.max(0, Number(tasaMV) || 0) / 100;
  const cuotaMensual = cuotaFijaMensual(principal, i, n);

  const tabla = [];
  let saldo = principal;
  let capitalPagado = 0;
  let interesesPagados = 0;
  let interesesRestantes = 0;

  for (let k = 1; k <= n; k++) {
    const interes = Math.round(saldo * i);
    const capital = k === n ? saldo : Math.min(saldo, Math.max(0, cuotaMensual - interes));
    const cuota = capital + interes;
    saldo = Math.max(0, saldo - capital);
    const pagada = k <= pagadas;
    if (pagada) {
      capitalPagado += capital;
      interesesPagados += interes;
    } else {
      interesesRestantes += interes;
    }
    tabla.push({ cuotaNum: k, cuota, interes, capital, saldo, pagada });
  }

  const saldoActual = pagadas > 0 ? tabla[pagadas - 1].saldo : principal;
  return {
    cuotaMensual,
    totalAPagar: tabla.reduce((s, r) => s + r.cuota, 0),
    totalIntereses: interesesPagados + interesesRestantes,
    cuotasPagadas: pagadas,
    cuotasRestantes: n - pagadas,
    capitalPagado,
    interesesPagados,
    saldoActual,
    interesesRestantes,
    tabla,
  };
}

/**
 * Compara las dos modalidades de abono extraordinario a capital en Colombia:
 * 1) Reducir plazo (misma cuota, termina antes y ahorra más intereses).
 * 2) Reducir valor de cuota (mismo plazo restante, baja el pago mensual).
 */
export function simularAbonoCapital({
  montoInicial,
  plazoMeses,
  tasaMV,
  cuotasPagadas = 0,
  abonoUnico = 0,
  abonoMensual = 0,
}) {
  const base = tablaAmortizacionPrestamo({ montoInicial, plazoMeses, tasaMV, cuotasPagadas });
  const i = Math.max(0, Number(tasaMV) || 0) / 100;
  const extraHoy = Math.min(base.saldoActual, Math.max(0, aEntero(abonoUnico)));
  const extraMes = Math.max(0, aEntero(abonoMensual));
  const saldoTrasAbono = Math.max(0, base.saldoActual - extraHoy);

  // Opción 1: Reducir plazo (manteniendo cuota original + extra mensual opcional)
  let s1 = saldoTrasAbono;
  let meses1 = 0;
  let int1 = 0;
  while (s1 > 0 && meses1 < 600) {
    meses1++;
    const interes = Math.round(s1 * i);
    const pago = Math.min(s1 + interes, base.cuotaMensual + extraMes);
    const cap = Math.max(0, pago - interes);
    s1 = Math.max(0, s1 - cap);
    // Cuota e intereses se redondean al peso: el residuo (a lo sumo 1 peso por mes, capitalizado)
    // lo absorbe la última cuota, como en la tabla base, en vez de generar una cuota extra de pocos pesos.
    const k = base.cuotasPagadas + meses1;
    const tolerancia = i > 0 ? Math.ceil((Math.pow(1 + i, k) - 1) / i) : k;
    if (s1 <= tolerancia) s1 = 0;
    int1 += interes;
  }

  // Opción 2: Reducir cuota (manteniendo los mismos meses restantes; sin extra mensual)
  const nRest = base.cuotasRestantes;
  const cuotaNueva2 = cuotaFijaMensual(saldoTrasAbono, i, nRest);
  let s2 = saldoTrasAbono;
  let int2 = 0;
  for (let k = 1; k <= nRest && s2 > 0; k++) {
    const interes = Math.round(s2 * i);
    const cap = k === nRest ? s2 : Math.min(s2, Math.max(0, cuotaNueva2 - interes));
    s2 = Math.max(0, s2 - cap);
    int2 += interes;
  }

  return {
    base,
    saldoTrasAbono,
    reducirPlazo: {
      // Saldado con el abono, ya no hay cuota.
      cuotaNueva: saldoTrasAbono > 0 ? base.cuotaMensual + extraMes : 0,
      cuotasNuevas: meses1,
      cuotasAhorradas: Math.max(0, nRest - meses1),
      interesesNuevos: int1,
      interesesAhorrados: Math.max(0, base.interesesRestantes - int1),
    },
    reducirCuota: {
      cuotaNueva: saldoTrasAbono > 0 ? cuotaNueva2 : 0,
      ahorroMensualCuota: Math.max(0, base.cuotaMensual - (saldoTrasAbono > 0 ? cuotaNueva2 : 0)),
      cuotasNuevas: saldoTrasAbono > 0 ? nRest : 0,
      interesesNuevos: int2,
      interesesAhorrados: Math.max(0, base.interesesRestantes - int2),
    },
  };
}

/** Fecha de vencimiento y valor neto de un CDT (día de apertura ajustado al último del mes). */
export function vencimientoCdt(inv) {
  const inicio = String(inv.startDate);
  const plazo = Math.max(1, Number(inv.termMonths) || 1);
  const fecha = diaDelMes(sumarMeses(inicio.slice(0, 7), plazo), Number(inicio.slice(8, 10)));
  const cdt = proyeccionCdt({ monto: inv.amount, tasaEA: inv.rate, dias: diasEntre(inicio, fecha) });
  return { fecha, ...cdt };
}

/**
 * Todas las deudas que no son tarjeta, en un solo formato: las de "Otras deudas" (bajan con abonos
 * registrados) y los préstamos de Amortización (bajan con "+1 cuota"). Es la única lista que usan
 * patrimonio, carga de deuda, simulador, flujo de caja, Próximos pagos y compromisos por mes.
 * @returns {Array<{id:string, nombre:string, origen:'deuda'|'prestamo', saldo:number, cuota:number,
 *   tasaEA:number, diaPago:number|null, cuotasRestantes:number|null, pagadoEn:(mes:string)=>number}>}
 */
export function deudasDelUsuario(datos) {
  const tx = datos.transactions || [];
  // Una deuda saldada y eliminada se archiva (`eliminada`): sigue en los cortes pasados, no hoy.
  const otras = (datos.deudas || [])
    .filter((d) => !d.eliminada)
    .map((d) => {
      const saldo = saldoDeuda(d, tx);
      // La última cuota no pasa de lo que falta (con el interés de un mes).
      const tope = Math.max(0, saldo + Math.round(Math.max(0, saldo) * tasaMensual(Number(d.tasaEA) || 0)));
      return { d, saldo, cuota: Math.min(aEntero(d.pagoMinimo), tope) };
    })
    .map(({ d, saldo, cuota }) => ({
      id: d.id,
      nombre: d.nombre,
      origen: 'deuda',
      saldo,
      cuota,
      tasaEA: Number(d.tasaEA) || 0,
      diaPago: Number(d.diaPago) || null,
      cuotasRestantes: null,
      // Lo abonado en el mes (capital e intereses): un abono parcial no cubre toda la cuota.
      pagadoEn: (mes) =>
        sumar(
          tx
            .filter(
              (t) =>
                ['pago_deuda', 'interes'].includes(t.type) &&
                t.deudaId === d.id &&
                cuenta(t) &&
                String(t.date).slice(0, 7) === mes,
            )
            .map((t) => t.amount),
        ),
    }));
  const prestamos = (datos.prestamos || [])
    .filter((p) => !p.eliminada)
    .map((p) => {
      const e = tablaAmortizacionPrestamo(p);
      return {
        id: p.id,
        nombre: p.nombre,
        origen: 'prestamo',
        saldo: e.saldoActual,
        cuota: e.cuotasRestantes > 0 ? e.cuotaMensual : 0,
        tasaEA: Number(tasaMvAEa(Number(p.tasaMV) || 0).toFixed(2)),
        diaPago: Number(p.diaPago) || null,
        cuotasRestantes: e.cuotasRestantes,
        pagadoEn: (mes) => (p.ultimaCuotaMes === mes ? e.cuotaMensual : 0),
      };
    });
  return [...otras, ...prestamos];
}

/**
 * Paga la siguiente cuota de un préstamo de Amortización. Con `accountId` registra el pago como un
 * abono de "Otras deudas": el interés es gasto del mes y el capital un `pago_deuda` (sale de la
 * cuenta, no es gasto). Sin cuenta solo marca la cuota (p. ej. si el débito ya llegó del banco).
 * Guarda la fecha de cada cuota para que el patrimonio de meses pasados no cambie. Muta `datos`.
 * @returns {{cuota:number, interes:number, capital:number}}
 */
export function pagarCuotaPrestamo(datos, prestamo, { accountId = null, fecha, nuevoId }) {
  const e = tablaAmortizacionPrestamo(prestamo);
  if (e.cuotasRestantes <= 0) throw new Error('Este préstamo ya está pagado');
  const fila = e.tabla[e.cuotasPagadas];
  if (accountId) {
    if (!(datos.accounts || []).some((a) => a.id === accountId)) throw new Error('La cuenta no existe');
    const base = {
      date: fecha,
      accountId,
      deudaId: prestamo.id,
      comercio: prestamo.nombre,
      note: `Cuota ${fila.cuotaNum} de ${prestamo.plazoMeses}`,
      origen: 'manual',
      estado: 'confirmado',
      // Capital e interés son un solo débito en el banco (como en "Otras deudas").
      pagoId: nuevoId(),
      fuentes: [],
    };
    if (fila.interes > 0)
      datos.transactions.push({
        ...base,
        id: nuevoId(),
        type: 'interes',
        amount: fila.interes,
        category: 'Deudas',
      });
    if (fila.capital > 0)
      datos.transactions.push({
        ...base,
        id: nuevoId(),
        type: 'pago_deuda',
        amount: fila.capital,
        category: '',
      });
  }
  prestamo.cuotasPagadas = e.cuotasPagadas + 1;
  prestamo.ultimaCuotaMes = String(fecha).slice(0, 7);
  (prestamo.fechasCuotas ??= []).push(fecha);
  return { cuota: fila.cuota, interes: fila.interes, capital: fila.capital };
}

/**
 * Lo que una deuda (otra deuda o préstamo, de `deudasDelUsuario`) pide mes a mes, sin pasar de lo
 * que se debe: `esteMes` es lo pagado en `mes` más lo que falta de la cuota (nunca más que el
 * saldo); `recurrentes` son los meses siguientes, para `flujoCaja` (k = 1 es el mes siguiente). Con
 * tasa, el saldo causa interés cada mes; la última cuota es solo lo que queda.
 * @returns {{esteMes:number, recurrentes:Array<{monto:number, desde?:number, meses:number}>}}
 */
export function compromisosDeDeuda(d, mes) {
  const pagado = aEntero(d.pagadoEn?.(mes) ?? 0);
  const cuota = aEntero(d.cuota);
  const saldo = Math.max(0, aEntero(d.saldo));
  // Lo que falta de la cuota del mes. En un préstamo la cuota ya es capital + interés de su tabla
  // (la última incluye el interés): no se topa al saldo de capital.
  const sinPagar = Math.max(0, cuota - pagado);
  const falta = saldo > 0 && cuota > 0 ? (d.origen === 'prestamo' ? sinPagar : Math.min(sinPagar, saldo)) : 0;
  // Una deuda saldada este mes (su cuota ya es 0) sigue contando lo que se pagó en el mes.
  const esteMes = saldo > 0 && cuota > 0 ? pagado + falta : pagado;
  const recurrentes = [];
  if (cuota <= 0) return { esteMes, recurrentes };
  if (d.cuotasRestantes != null) {
    // Préstamo con tabla: sus cuotas restantes ya incluyen el interés; la de este mes, si falta, va arriba.
    const futuras = Math.max(0, d.cuotasRestantes - (falta > 0 ? 1 : 0));
    if (futuras) recurrentes.push({ monto: cuota, meses: 1 + futuras });
    return { esteMes, recurrentes };
  }
  const i = tasaMensual(Number(d.tasaEA) || 0);
  let resto = saldo - falta;
  let k = 1;
  let completos = 0;
  for (; resto > 0 && k <= 600; k++) {
    resto = Math.round(resto * (1 + i));
    if (resto <= cuota) break;
    resto -= cuota;
    completos++;
  }
  if (completos) recurrentes.push({ monto: cuota, meses: 1 + completos });
  if (resto > 0)
    recurrentes.push({ monto: Math.min(resto, cuota), desde: 1 + completos, meses: 2 + completos });
  return { esteMes, recurrentes };
}

/** Nombre de la deuda de un movimiento: de "Otras deudas" o un préstamo de Amortización. */
export function nombreDeDeuda(datos, deudaId) {
  if (!deudaId) return null;
  const d = [...(datos.deudas || []), ...(datos.prestamos || [])].find((x) => x.id === deudaId);
  return d?.nombre ?? null;
}
