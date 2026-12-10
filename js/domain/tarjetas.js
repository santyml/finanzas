/**
 * Tarjetas de crédito: cupos, tasas, ciclos, amortización y alertas.
 * Supuestos documentados en docs/DECISIONES.md.
 */

import { aEntero } from './money.js';
import { diasEntre, diaBogota, diaDelMes, sumarMeses } from './fechas.js';
import { efectoEnTarjeta, movimientosHasta } from './movimientos.js';
// Ciclo de módulos intencional: causacion.js usa `amortizacion` y aquí solo se llaman funciones
// en tiempo de ejecución, nunca al cargar el módulo.
import { cortesDeCuotas, cuotasCausadasDe, fechaDeCompra } from './causacion.js';

/** Tasa mensual vencida equivalente a una efectiva anual en porcentaje: (1+EA)^(1/12) − 1. */
export function tasaMensual(tasaEAPorcentaje) {
  const ea = Number(tasaEAPorcentaje) / 100;
  if (!Number.isFinite(ea) || ea <= -1) throw new RangeError('Tasa EA inválida');
  return Math.pow(1 + ea, 1 / 12) - 1;
}

/** Deuda actual: saldo inicial + compras, cobros y avances − pagos. */
export function saldoTarjeta(tarjeta, transacciones) {
  return transacciones.reduce((s, t) => s + efectoEnTarjeta(t, tarjeta.id), aEntero(tarjeta.saldoInicial));
}

/** Cupo disponible; nunca negativo aunque la deuda supere el cupo. */
export function cupoDisponible(tarjeta, saldo) {
  return Math.max(0, aEntero(tarjeta.cupoTotal) - saldo);
}

/** Utilización en porcentaje entero y semáforo: ≤30 verde, ≤60 ámbar, >60 rojo. */
export function utilizacion(tarjeta, saldo) {
  const cupo = aEntero(tarjeta.cupoTotal);
  const porcentaje = cupo > 0 ? Math.round((Math.max(0, saldo) / cupo) * 100) : 0;
  const color = porcentaje <= 30 ? 'verde' : porcentaje <= 60 ? 'ambar' : 'rojo';
  return { porcentaje, color };
}

/**
 * Próximas fechas de corte y de pago desde `hoy` (inclusive). Días inexistentes se ajustan al
 * último del mes. El límite cae en el mes del corte si su día es posterior; si no, en el siguiente.
 */
export function proximasFechas(tarjeta, hoy = diaBogota()) {
  const mes = hoy.slice(0, 7);
  let corte = diaDelMes(mes, tarjeta.diaCorte);
  if (corte < hoy) corte = diaDelMes(sumarMeses(mes, 1), tarjeta.diaCorte);
  // El siguiente límite puede pertenecer al corte anterior, que aún no se ha pagado.
  const corteAnterior = diaDelMes(sumarMeses(corte.slice(0, 7), -1), tarjeta.diaCorte);
  const limiteAnterior = limiteDePago(tarjeta, corteAnterior);
  const limitePago = limiteAnterior >= hoy ? limiteAnterior : limiteDePago(tarjeta, corte);
  return { corte, limitePago };
}

/** Fecha límite de pago del extracto que cierra en `corteDia`. */
export function limiteDePago(tarjeta, corteDia) {
  const m = corteDia.slice(0, 7);
  return tarjeta.diaLimitePago > tarjeta.diaCorte
    ? diaDelMes(m, tarjeta.diaLimitePago)
    : diaDelMes(sumarMeses(m, 1), tarjeta.diaLimitePago);
}

/** Corte cuyo extracto se paga en el próximo límite (`proximasFechas().limitePago`). */
export function cortePorPagar(tarjeta, hoy = diaBogota()) {
  const { corte, limitePago } = proximasFechas(tarjeta, hoy);
  const anterior = diaDelMes(sumarMeses(corte.slice(0, 7), -1), tarjeta.diaCorte);
  return { corte: limiteDePago(tarjeta, anterior) === limitePago ? anterior : corte, limitePago };
}

/**
 * Tabla de amortización de cuota fija (sistema francés). La última cuota liquida el residuo
 * del redondeo; cada cuota = capital + interés, en enteros.
 * @returns {{valorCuota:number, tabla:Array<{n:number,cuota:number,interes:number,capital:number,saldo:number}>, totalIntereses:number}}
 */
export function amortizacion(monto, nCuotas, tasaEA) {
  const capitalInicial = aEntero(monto);
  if (capitalInicial <= 0 || !Number.isInteger(nCuotas) || nCuotas < 1) {
    throw new RangeError('La amortización requiere monto positivo y cuotas enteras ≥ 1');
  }
  const i = tasaMensual(tasaEA);
  const valorCuota =
    i === 0
      ? Math.ceil(capitalInicial / nCuotas)
      : Math.round((capitalInicial * i) / (1 - Math.pow(1 + i, -nCuotas)));
  const tabla = [];
  let saldo = capitalInicial;
  let totalIntereses = 0;
  for (let n = 1; n <= nCuotas; n++) {
    const interes = Math.round(saldo * i);
    const capital = n === nCuotas ? saldo : Math.min(saldo, valorCuota - interes);
    saldo -= capital;
    totalIntereses += interes;
    tabla.push({ n, cuota: capital + interes, interes, capital, saldo });
  }
  return { valorCuota, tabla, totalIntereses };
}

/**
 * Tabla francesa de una compra diferida. La compra a una sola cuota no causa interés y los
 * números guardados como texto (o una tasa vacía) se normalizan.
 */
export function amortizacionDiferida(compra) {
  const n = Number(compra.nCuotas);
  const tasa = n === 1 ? 0 : Number(compra.tasaEA) || 0;
  return amortizacion(Number(compra.montoOriginal), n, tasa);
}

/**
 * Estado de una compra diferida. Distingue dos conceptos:
 * - `cuotasPagadas`: las que el usuario marcó como pagadas ("+1 cuota"). Bajan el capital que debe.
 * - `cuotasCausadas`: las facturadas en un corte; su interés ya es un cargo de la tarjeta.
 *
 * `saldoPendiente` es lo que se debe de esta compra en la deuda de la tarjeta ("Debes hoy"):
 * capital tras las cuotas pagadas más el interés ya causado de las cuotas aún no pagadas.
 * Si no hay `cuotasCausadas` guardado, se deriva de los intereses causados en `transacciones`.
 */
export function estadoDiferida(compra, transacciones = []) {
  const { tabla } = amortizacionDiferida(compra);
  const n = Number(compra.nCuotas);
  const pagadas = Math.min(Math.max(0, Number(compra.cuotasPagadas) || 0), n);
  const causadas = cuotasCausadasDe(compra, transacciones);
  const saldoCapital = pagadas === 0 ? aEntero(compra.montoOriginal) : tabla[pagadas - 1].saldo;
  let interesPorPagar = 0;
  for (let k = pagadas + 1; k <= causadas; k++) interesPorPagar += tabla[k - 1].interes;
  return {
    saldoPendiente: saldoCapital + interesPorPagar,
    saldoCapital,
    interesPorPagar,
    cuotasPagadas: pagadas,
    cuotasCausadas: causadas,
    proximaCuota: tabla[pagadas] ?? null,
    restantes: n - pagadas,
  };
}

/**
 * Cuotas marcadas como pagadas que todavía no se han facturado. Una versión anterior de la app
 * avanzaba `cuotasPagadas` sola; si el usuario no las adelantó, la deuda se ve menor de lo que es.
 * La app no puede distinguir un caso del otro: lo muestra para que el usuario decida.
 */
export function cuotasAdelantadas(compra, transacciones = []) {
  const e = estadoDiferida(compra, transacciones);
  return Math.max(0, e.cuotasPagadas - e.cuotasCausadas);
}

/** Pago mínimo estimado: porcentaje del saldo más intereses, con piso. */
export function pagoMinimoEstimado(saldo, tasaEA, { porcentaje = 5, piso = 30000 } = {}) {
  const deuda = aEntero(saldo);
  if (deuda <= 0) return 0;
  const calculado = Math.round((deuda * porcentaje) / 100 + deuda * tasaMensual(tasaEA));
  return Math.min(Math.max(calculado, piso), Math.round(deuda * (1 + tasaMensual(tasaEA))));
}

/**
 * Costo de pagar solo el mínimo frente a pagar el total hoy.
 * El tope de 600 meses evita ciclos infinitos si el mínimo no cubre intereses.
 */
export function costoPagoMinimo(saldo, tasaEA, opciones = {}) {
  const i = tasaMensual(tasaEA);
  let deuda = aEntero(saldo);
  let meses = 0;
  let intereses = 0;
  while (deuda > 0 && meses < 600) {
    // El primer pago es el mínimo real del extracto, si se conoce (puede exigir toda la deuda).
    const estimado = pagoMinimoEstimado(deuda, tasaEA, opciones);
    const pago =
      meses === 0 && opciones.primerPago > 0 ? Math.max(estimado, aEntero(opciones.primerPago)) : estimado;
    const interes = Math.round(deuda * i);
    if (pago <= interes) return { meses: null, intereses: null, liquidable: false };
    intereses += interes;
    deuda = Math.max(0, deuda + interes - pago);
    meses++;
  }
  return { meses, intereses, liquidable: deuda === 0 };
}

/**
 * Alertas de una tarjeta para hoy.
 * @returns {Array<{tipo:string,nivel:'info'|'aviso'|'urgente',mensaje:string,dias?:number}>}
 */
export function alertasTarjeta(tarjeta, saldo, opciones = {}) {
  const { hoy = diaBogota(), cicloActual = null } = opciones;
  const alertas = [];
  const { corte, limitePago } = proximasFechas(tarjeta, hoy);
  const diasCorte = diasEntre(hoy, corte);
  const diasPago = diasEntre(hoy, limitePago);
  const nombre = tarjeta.alias || `*${tarjeta.ultimos4 ?? ''}`;
  if (diasCorte >= 0 && diasCorte <= 3) {
    alertas.push({
      tipo: 'corte',
      nivel: 'info',
      dias: diasCorte,
      mensaje: `${nombre}: corte en ${diasCorte} día(s).`,
    });
  }
  const yaPagado = cicloActual?.pagado && cicloActual.fechaLimitePago === limitePago;
  if (saldo > 0 && !yaPagado && [7, 3, 1, 0].includes(diasPago)) {
    alertas.push({
      tipo: 'limite_pago',
      nivel: diasPago <= 1 ? 'urgente' : 'aviso',
      dias: diasPago,
      mensaje:
        diasPago === 0
          ? `${nombre}: hoy es el límite de pago.`
          : `${nombre}: límite de pago en ${diasPago} día(s).`,
    });
  }
  if (cicloActual && !cicloActual.pagado && cicloActual.fechaLimitePago < hoy) {
    alertas.push({
      tipo: 'minimo_no_cubierto',
      nivel: 'urgente',
      mensaje: `${nombre}: venció el pago sin cubrir el mínimo.`,
    });
  }
  const uso = utilizacion(tarjeta, saldo);
  if (uso.color === 'rojo') {
    alertas.push({
      tipo: 'utilizacion',
      nivel: 'aviso',
      mensaje: `${nombre}: utilización del ${uso.porcentaje} % del cupo.`,
    });
  }
  const cuota = aEntero(tarjeta.cuotaManejo);
  if (cuota > 0 && diasCorte >= 0 && diasCorte <= 3) {
    alertas.push({
      tipo: 'cuota_manejo',
      nivel: 'info',
      mensaje: `${nombre}: cuota de manejo próxima por $${cuota.toLocaleString('es-CO')}.`,
    });
  }
  return alertas;
}

/** Ciclo vigente: el de corte más reciente que no sea futuro, sin importar el orden de registro. */
export function cicloVigente(ciclos, tarjetaId, hoy = diaBogota()) {
  return (
    ciclos
      .filter((c) => c.tarjetaId === tarjetaId && c.fechaCorte <= hoy)
      .sort((a, b) => b.fechaCorte.localeCompare(a.fechaCorte))[0] ?? null
  );
}

/**
 * Pagos confirmados a la tarjeta desde el corte y hasta hoy. Un pago programado a futuro todavía
 * no cubre nada: hasta su fecha, el vencimiento sigue pendiente.
 */
export function pagadoDesdeCorte(transacciones, tarjetaId, fechaCorte, hoy = diaBogota()) {
  return transacciones.reduce(
    (s, t) =>
      t.type === 'pago_tarjeta' &&
      t.tarjetaId === tarjetaId &&
      t.estado !== 'descartado' &&
      t.estado !== 'pendiente_revision' &&
      t.date >= fechaCorte &&
      t.date <= hoy
        ? s + aEntero(t.amount)
        : s,
    0,
  );
}

/**
 * Recalcula si cada ciclo quedó pagado: los pagos confirmados desde su corte cubren el mínimo.
 * Es reversible: si se borra o descarta el pago, el ciclo vuelve a "no pagado" y su alerta regresa.
 * Devuelve copias: no modifica los ciclos recibidos.
 */
export function actualizarCiclos(ciclos, transacciones, tarjetaId, hoy = diaBogota()) {
  return ciclos.map((c) => {
    if (c.tarjetaId !== tarjetaId) return c;
    const pagos = pagadoDesdeCorte(transacciones, tarjetaId, c.fechaCorte, hoy);
    if (pagos >= aEntero(c.pagoMinimo)) return c.pagado ? c : { ...c, pagado: true };
    return c.pagado ? { ...c, pagado: false } : c;
  });
}

/**
 * Recalcula los ciclos de todas las tarjetas. Se llama en cada guardado, así un pago que llega por
 * mensaje del banco, un extracto registrado después del pago o un pago borrado quedan reflejados.
 */
export function sincronizarCiclos(datos, hoy = diaBogota()) {
  let ciclos = datos.ciclos || [];
  for (const t of datos.tarjetas || []) ciclos = actualizarCiclos(ciclos, datos.transactions, t.id, hoy);
  datos.ciclos = ciclos;
  return datos;
}

/**
 * Pagos esperados de la tarjeta en cada fecha límite desde `hoy` hasta `fin`, sumando el interés
 * que causará cada corte:
 * - las cuotas (capital + interés) de las compras diferidas que se facturan en ese corte y que el
 *   usuario no ha marcado como pagadas;
 * - el pago mínimo estimado sobre el resto de la deuda, que también causa interés cada mes;
 * - en el primer límite, el mínimo del extracto registrado manda (0 si ya está pagado).
 * @returns {Array<{corte:string, limitePago:string, monto:number, cuotas:number, estimado:number,
 *   fuente:'extracto'|'pagado'|'estimado'}>}
 */
export function pagosEsperadosTarjeta(tarjeta, datos, hoy = diaBogota(), fin = null) {
  const tx = datos.transactions || [];
  const i = tasaMensual(Number(tarjeta.tasaEA) || 0);
  // La deuda de hoy (como "Debes hoy"): un pago con fecha futura entra en su fecha.
  const saldo = saldoTarjeta(tarjeta, movimientosHasta(tx, hoy));
  // Sin deuda (p. ej. pagó el total, cuotas incluidas) no hay nada por pagar.
  if (saldo <= 0) return [];
  let { corte, limitePago } = cortePorPagar(tarjeta, hoy);
  // Plan de cada diferida viva. Las cuotas de cortes anteriores al que se va a pagar ya salieron
  // en extractos pasados: si se pagaron, el pago ya bajó el saldo; si no, siguen en el resto.
  const planes = [];
  let deDiferidas = 0;
  for (const c of datos.comprasDiferidas || []) {
    if (c.tarjetaId !== tarjeta.id) continue;
    try {
      const estado = estadoDiferida(c, tx);
      if (estado.restantes <= 0) continue;
      const { tabla } = amortizacionDiferida(c);
      const cortes = tarjeta.diaCorte
        ? cortesDeCuotas(fechaDeCompra(c, tx), tarjeta.diaCorte, Number(c.nCuotas))
        : [];
      const pagadas = Math.max(estado.cuotasPagadas, cortes.filter((x) => x < corte).length);
      if (pagadas >= tabla.length) continue;
      let pendiente = pagadas === 0 ? aEntero(c.montoOriginal) : tabla[pagadas - 1].saldo;
      for (let k = pagadas + 1; k <= estado.cuotasCausadas; k++) pendiente += tabla[k - 1].interes;
      deDiferidas += pendiente;
      if (cortes.length) planes.push({ cortes, tabla, pagadas });
    } catch {
      // Una compra con datos malos no bloquea la proyección: su saldo queda en el resto.
    }
  }
  let resto = Math.max(0, saldo - deDiferidas);
  // Si se abonó más que el resto, las cuotas que faltan no pasan de lo que se debe hoy.
  let topeCuotas = saldo < deDiferidas ? saldo : Infinity;
  const pagos = [];
  for (let vuelta = 0; vuelta < 600; vuelta++) {
    if (fin && limitePago > fin) break;
    let cuotas = 0;
    let quedan = false;
    for (const p of planes) {
      const k = p.cortes.indexOf(corte);
      if (k >= 0 && k + 1 > p.pagadas) {
        cuotas += p.tabla[k].cuota;
        p.pagadas = k + 1;
      }
      if (p.pagadas < p.tabla.length && p.cortes[p.tabla.length - 1] > corte) quedan = true;
    }
    const estimado = resto > 0 ? pagoMinimoEstimado(resto, Number(tarjeta.tasaEA) || 0) : 0;
    let monto = cuotas + estimado;
    let fuente = 'estimado';
    if (vuelta === 0) {
      const ciclo = cicloVigente(datos.ciclos || [], tarjeta.id, hoy);
      // El extracto manda sobre el día configurado: su corte identifica el ciclo (el banco puede
      // correr el corte o el límite unos días) y su fecha límite es la del pago.
      const mismoCiclo =
        ciclo &&
        (ciclo.fechaLimitePago === limitePago ||
          (ciclo.fechaLimitePago >= hoy && Math.abs(diasEntre(ciclo.fechaCorte, corte)) <= 10));
      if (mismoCiclo && ciclo.fechaLimitePago !== limitePago) limitePago = ciclo.fechaLimitePago;
      if (mismoCiclo) {
        if (ciclo.pagado) {
          monto = 0;
          fuente = 'pagado';
        } else if (aEntero(ciclo.pagoMinimo) > 0) {
          // Lo que falta del mínimo: un abono parcial después del corte ya lo redujo.
          monto = Math.max(
            0,
            aEntero(ciclo.pagoMinimo) -
              pagadoDesdeCorte(datos.transactions, tarjeta.id, ciclo.fechaCorte, hoy),
          );
          fuente = 'extracto';
        }
      }
    }
    // Tope de lo que se debe hoy: un ciclo ya pagado no lo consume (su pago ya bajó el saldo); con
    // extracto, solo lo que falta del mínimo.
    if (fuente !== 'pagado' && topeCuotas !== Infinity) {
      const cobradas = Math.min(cuotas, topeCuotas, fuente === 'extracto' ? monto : Infinity);
      if (fuente === 'estimado') {
        cuotas = cobradas;
        monto = cuotas + estimado;
      }
      topeCuotas -= cobradas;
      if (topeCuotas <= 0) quedan = false;
    }
    if (fuente === 'estimado') resto = Math.max(0, resto + Math.round(resto * i) - estimado);
    else resto = Math.max(0, resto - Math.max(0, monto - cuotas));
    pagos.push({ corte, limitePago, monto, cuotas, estimado, fuente });
    if (resto <= 0 && !quedan) break;
    corte = diaDelMes(sumarMeses(corte.slice(0, 7), 1), tarjeta.diaCorte);
    limitePago = limiteDePago(tarjeta, corte);
  }
  return pagos;
}

/**
 * Pago esperado del próximo límite: el mínimo del extracto si existe; si no, las cuotas
 * (capital + interés) de las diferidas que se facturan en ese corte más el mínimo estimado sobre
 * el resto de la deuda.
 * @returns {{corte:string, limitePago:string, monto:number, cuotas:number, estimado:number,
 *   fuente:'extracto'|'pagado'|'estimado'}}
 */
export function pagoEsperadoCiclo(tarjeta, datos, hoy = diaBogota()) {
  const [primero] = pagosEsperadosTarjeta(tarjeta, datos, hoy, null);
  if (primero) return primero;
  const { corte, limitePago } = cortePorPagar(tarjeta, hoy);
  return { corte, limitePago, monto: 0, cuotas: 0, estimado: 0, fuente: 'estimado' };
}

/**
 * Pago mínimo de la tarjeta para este mes: el esperado del ciclo (mínimo del extracto, o cuotas que
 * se facturan más el mínimo estimado del resto); sin él, el mínimo estimado sobre la deuda de hoy.
 * Es el mismo que muestran Próximos pagos, el formulario de pago, el simulador y la carga de deuda.
 */
export function minimoTarjeta(tarjeta, datos, hoy = diaBogota()) {
  const esperado = pagoEsperadoCiclo(tarjeta, datos, hoy);
  if (esperado.monto > 0) return esperado.monto;
  // Este límite no cobra nada (la cuota de una compra nueva se factura en el próximo corte): el
  // mínimo del mes es el siguiente pago esperado, no un 5 % del saldo.
  // También si el extracto de este ciclo ya se pagó: la carga del mes es la próxima cuota.
  const siguiente = pagosEsperadosTarjeta(tarjeta, datos, hoy).find((p) => p.monto > 0);
  if (siguiente) return siguiente.monto;
  const saldo = Math.max(0, saldoTarjeta(tarjeta, movimientosHasta(datos.transactions || [], hoy)));
  return pagoMinimoEstimado(saldo, tarjeta.tasaEA || 0);
}

/**
 * Guarda el extracto de una tarjeta. Si ya hay uno con la misma fecha de corte, lo corrige en vez
 * de duplicarlo, y sus intereses también (un solo movimiento por extracto). Si el banco ya mandó el
 * interés de ese corte (correo o extracto importado, ±7 días), no se agrega otro. Muta `datos`.
 * @returns {{ciclo:object, nuevo:boolean}}
 */
export function guardarExtractoTarjeta(datos, tarjeta, campos, nuevoId) {
  const { fechaCorte, fechaLimitePago, pagoTotal, pagoMinimo, intereses = 0 } = campos;
  // Sin mínimo, cualquier saldo de pagos (incluso 0) "lo cubriría" y el extracto saldría pagado.
  if (aEntero(pagoTotal) > 0 && !(aEntero(pagoMinimo) > 0))
    throw new Error('Escribe el pago mínimo del extracto');
  datos.ciclos ??= [];
  let ciclo = datos.ciclos.find((c) => c.tarjetaId === tarjeta.id && c.fechaCorte === fechaCorte);
  const nuevo = !ciclo;
  if (nuevo) {
    ciclo = { id: nuevoId(), tarjetaId: tarjeta.id, fechaCorte, pagado: false };
    datos.ciclos.push(ciclo);
  }
  Object.assign(ciclo, {
    fechaLimitePago,
    saldoAlCorte: pagoTotal,
    pagoMinimo,
    pagoTotal,
    interesesCausados: intereses,
  });
  const previo = datos.transactions.find((t) => t.cicloId === ciclo.id && t.type === 'interes');
  const delBanco = datos.transactions.some(
    (t) =>
      t !== previo &&
      t.type === 'interes' &&
      t.tarjetaId === tarjeta.id &&
      !t.diferidaId &&
      (t.fuentes ?? []).length > 0 &&
      t.estado !== 'descartado' &&
      Math.abs((new Date(t.date) - new Date(fechaCorte)) / 864e5) <= 7,
  );
  if (previo && (intereses <= 0 || delBanco))
    datos.transactions.splice(datos.transactions.indexOf(previo), 1);
  else if (previo) Object.assign(previo, { amount: intereses, date: fechaCorte });
  else if (intereses > 0 && !delBanco)
    datos.transactions.push({
      id: nuevoId(),
      date: fechaCorte,
      type: 'interes',
      amount: intereses,
      tarjetaId: tarjeta.id,
      accountId: null,
      cicloId: ciclo.id,
      category: 'Deudas',
      note: 'Intereses del extracto',
      origen: 'manual',
      estado: 'confirmado',
      fuentes: [],
    });
  return { ciclo, nuevo };
}

/**
 * Cuotas de compras diferidas que vencen en cada mes, desde el de `hoy`: las mismas de Próximos
 * pagos (pagosEsperadosTarjeta), por la fecha límite del corte que las factura. Un ciclo ya pagado
 * no suma; con extracto, no pasa de su mínimo pendiente.
 * @returns {number[]} `meses` montos, el primero del mes en curso.
 */
export function cuotasTarjetasPorMes(datos, hoy = diaBogota(), meses = 6) {
  const mes0 = hoy.slice(0, 7);
  const fin = diaDelMes(sumarMeses(mes0, meses - 1), 31);
  const salida = Array(meses).fill(0);
  for (const tarjeta of datos.tarjetas || []) {
    if (!tarjeta.diaCorte) continue;
    for (const p of pagosEsperadosTarjeta(tarjeta, datos, hoy, fin)) {
      const [a1, m1] = mes0.split('-').map(Number);
      const [a2, m2] = p.limitePago.slice(0, 7).split('-').map(Number);
      const k = (a2 - a1) * 12 + (m2 - m1);
      if (k >= 0 && k < meses) salida[k] += Math.min(p.cuotas, p.monto);
    }
  }
  return salida;
}
