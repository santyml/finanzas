/**
 * Proyección de flujo de caja: saldo disponible día a día para los próximos días.
 *
 * Parte de la liquidez actual (cuentas, efectivo y bolsillos) y aplica, en su fecha:
 * - gastos e ingresos fijos programados que aún no se registran;
 * - cobros recurrentes detectados (que no sean ya un fijo);
 * - pagos de tarjetas en su fecha límite (mínimo del extracto, o cuotas de las compras diferidas
 *   que se facturan en ese corte más el mínimo estimado del resto, con el interés de cada corte);
 * - cuotas de otras deudas (día `diaPago` de la deuda; sin él, el último día del mes);
 * - ingresos recurrentes detectados (nómina mensual o quincenal);
 * - y cada día, el gasto variable promedio de los últimos 3 meses cerrados.
 *
 * Supuesto: las compras nuevas con tarjeta se tratan como gasto variable de contado (se pagan a su
 * corte), así que los pagos de tarjeta solo amortizan la deuda que ya existe (más sus intereses). Es una estimación
 * para anticipar apuros, no un extracto.
 */

import { aEntero, sumar, formatear } from './money.js';
import { sumarDias, sumarMeses, ultimoDiaMes, diaDelMes, diasEntre } from './fechas.js';
import { cuenta, TIPOS_GASTO, efectoEnCuenta } from './movimientos.js';
import { detectarRecurrentes } from './presupuesto.js';
import { normalizarComercio } from './categorias.js';
import { diaEfectivoDelMes, estadoFijoEnMes, cobrosDelFijo } from './fijos.js';
import { liquidez } from './salud.js';
import { pagosEsperadosTarjeta } from './tarjetas.js';
import { deudasDelUsuario } from './deudas.js';
import { valorAlVencimientoCdt } from './patrimonio.js';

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

/** Nombres normalizados de los cobros fijos de la app (nombre y comercio), activos o pausados. */
export function nombresDeFijos(datos) {
  const nombres = new Set(
    (datos.gastosFijos ?? []).flatMap((f) => [normalizarComercio(f.nombre), normalizarComercio(f.comercio)]),
  );
  nombres.delete('');
  return nombres;
}

/**
 * Recurrentes detectados que no son ya un cobro fijo de la app: el único criterio para no mostrar ni
 * contar dos veces el mismo cobro (lista de cobros fijos, flujo de caja, compromisos por mes).
 */
export function recurrentesSinFijo(datos, mes, transacciones = datos.transactions) {
  const nombres = nombresDeFijos(datos);
  return detectarRecurrentes(transacciones, mes).filter((r) => !nombres.has(r.comercio));
}

/**
 * Cobros fijos del mes de `hoy` como gasto (sin importar si se pagan con cuenta o tarjeta): los
 * fijos de la app y los recurrentes detectados que no son ya un fijo. Es la única cuenta de "lo
 * fijo que falta este mes" que usan "Puedes gastar hoy" y el cierre estimado de "Este mes".
 * @returns {{pendientes:Array<{tipo:'fijo'|'recurrente', titulo:string, monto:number}>,
 *   porVenir:number, cobrado:number, total:number}}
 */
export function cobrosFijosDelMes(datos, hoy) {
  const tx = datos.transactions;
  const mes = hoy.slice(0, 7);
  const pendientes = [];
  let cobrado = 0;
  let total = 0;
  for (const fijo of datos.gastosFijos ?? []) {
    if (fijo.activo === false || fijo.tipo === 'income') continue;
    const estado = estadoFijoEnMes(tx, fijo, mes, datos.gastosFijos);
    if (estado.descartado) continue;
    if (estado.registrado) {
      const pagado = sumar(cobrosDelFijo(tx, fijo, mes, datos.gastosFijos).map((t) => aEntero(t.amount)));
      cobrado += pagado;
      total += pagado;
      continue;
    }
    const monto = aEntero(estado.pendiente ? estado.pendiente.amount : fijo.monto);
    pendientes.push({ tipo: 'fijo', titulo: fijo.nombre, monto });
    total += monto;
  }
  for (const r of recurrentesSinFijo(datos, mes)) {
    const delMes = sumar(
      tx
        .filter(
          (t) =>
            cuenta(t) &&
            TIPOS_GASTO.has(t.type) &&
            String(t.date).slice(0, 7) === mes &&
            normalizarComercio(t.comercio || t.note) === r.comercio,
        )
        .map((t) => aEntero(t.amount)),
    );
    if (delMes > 0) {
      cobrado += delMes;
      total += delMes;
    } else {
      pendientes.push({ tipo: 'recurrente', titulo: r.comercio, monto: r.monto });
      total += r.monto;
    }
  }
  return { pendientes, porVenir: sumar(pendientes.map((p) => p.monto)), cobrado, total };
}

/** Meses (`AAAA-MM`) que toca el horizonte desde `hoy`. */
function mesesDelHorizonte(hoy, fin) {
  const meses = [];
  for (let m = hoy.slice(0, 7); m <= fin.slice(0, 7); m = sumarMeses(m, 1)) meses.push(m);
  return meses;
}

/**
 * Eventos con fecha dentro de `[hoy, fin]`. Es la única lista de lo que va a entrar y salir: la usan
 * el flujo de caja, "Puedes gastar hoy" y "Próximos pagos". Lo que ya debió llegar y no ha llegado
 * (un fijo por confirmar, un cobro recurrente de este mes) se pone hoy y guarda su día en `vencio`.
 * @returns {Array<{fecha:string, tipo:string, titulo:string, monto:number, entra:boolean,
 *   detalle:string, vencio?:string, sinFecha?:boolean}>}
 */
export function eventosProyeccion(datos, hoy, fin) {
  const tx = datos.transactions;
  const mesActual = hoy.slice(0, 7);
  const meses = mesesDelHorizonte(hoy, fin);
  const eventos = [];
  const agregar = (e) => {
    if (e.fecha >= hoy && e.fecha <= fin && e.monto > 0) eventos.push(e);
  };

  // Movimientos ya registrados con fecha futura (un ingreso programado, un traslado): la liquidez
  // de hoy no los cuenta, así que entran en su fecha. Un traslado entre cuentas y bolsillos no
  // cambia la caja; solo cuenta su efecto neto.
  const enCaja = (t) =>
    sumar(datos.accounts.map((a) => efectoEnCuenta(t, a.id))) +
    ((datos.pockets || []).some((p) => p.id === t.targetId) && t.targetType === 'pocket'
      ? t.type === 'transfer_in'
        ? aEntero(t.amount)
        : t.type === 'withdraw_out'
          ? -aEntero(t.amount)
          : 0
      : 0);
  // Las dos patas de un traslado (cuenta → bolsillo) se suman antes: juntas no mueven la caja.
  const programados = new Map();
  for (const t of tx) {
    const fecha = String(t.date).slice(0, 10);
    if (!cuenta(t) || fecha <= hoy) continue;
    const clave = t.transferencia_id ? `tr:${t.transferencia_id}` : `id:${t.id}`;
    const g = programados.get(clave) ?? { fecha, t, efecto: 0 };
    g.efecto += enCaja(t);
    programados.set(clave, g);
  }
  for (const { fecha, t, efecto } of programados.values())
    if (efecto)
      agregar({
        fecha,
        tipo: 'programado',
        titulo: t.comercio || t.note || t.category || 'Movimiento programado',
        monto: Math.abs(efecto),
        entra: efecto > 0,
        detalle: 'ya registrado con fecha futura',
      });

  // Un ingreso fijo (p. ej. "Salario") y la nómina que la app detecta en los movimientos son el
  // mismo dinero: se proyecta una sola vez, como fijo. Se emparejan por nombre o por día (±3) y
  // monto (±20 %); y el fijo de un mes en que esa nómina ya llegó no se vuelve a esperar.
  const fijosIngreso = (datos.gastosFijos ?? []).filter((f) => f.activo !== false && f.tipo === 'income');
  // Cada fijo se empareja con una sola recurrencia (la de día más cercano): dos quincenas de la
  // misma "Nómina" no se reemplazan con un único fijo.
  const coincide = (f, ing) =>
    [f.nombre, f.comercio].some((n) => n && normalizarComercio(n) === ing.fuente) ||
    (Math.abs(Number(f.diaMes) - ing.dia) <= TOLERANCIA_DIAS &&
      Math.abs(aEntero(f.monto) - ing.monto) <= aEntero(f.monto) * 0.2);
  const ingresosDetectados = detectarIngresosRecurrentes(tx, mesActual).map((ing) => ({
    ...ing,
    fijo: null,
  }));
  const pares = [];
  for (const ing of ingresosDetectados)
    for (const f of fijosIngreso)
      if (coincide(f, ing)) pares.push({ ing, f, d: Math.abs(Number(f.diaMes) - ing.dia) });
  const fijosUsados = new Set();
  for (const { ing, f } of pares.sort((a, b) => a.d - b.d)) {
    if (ing.fijo || fijosUsados.has(f)) continue;
    ing.fijo = f;
    fijosUsados.add(f);
  }
  const recibidoEn = (ing, fecha) =>
    tx.some(
      (t) =>
        cuenta(t) &&
        t.type === 'income' &&
        claveIngreso(t) === ing.fuente &&
        Math.abs(diasEntre(fecha, String(t.date).slice(0, 10))) <= TOLERANCIA_DIAS,
    );

  // Fijos programados (los cargados a tarjeta se pagan con la tarjeta, no tocan la caja hoy).
  for (const fijo of datos.gastosFijos ?? []) {
    if (fijo.activo === false) continue;
    if (fijo.tarjetaId) continue;
    for (const mes of meses) {
      // Lo confirmado ya está en la liquidez; lo pendiente de revisión todavía no, así que se
      // proyecta (hoy, si su día ya pasó) para que no desaparezca de la caja.
      const estado = estadoFijoEnMes(tx, fijo, mes, datos.gastosFijos);
      if (estado.registrado || estado.descartado) continue;
      const fecha = diaEfectivoDelMes(mes, fijo.diaMes);
      if (
        fijo.tipo === 'income' &&
        ingresosDetectados.some((ing) => ing.fijo === fijo && recibidoEn(ing, fecha))
      )
        continue;
      const vencido = estado.pendiente && fecha < hoy;
      agregar({
        fecha: vencido ? hoy : fecha,
        tipo: 'fijo',
        titulo: fijo.nombre,
        monto: aEntero(estado.pendiente ? estado.pendiente.amount : fijo.monto),
        entra: fijo.tipo === 'income',
        detalle:
          fijo.tipo === 'income'
            ? 'ingreso fijo programado'
            : estado.pendiente
              ? 'gasto fijo por confirmar'
              : 'gasto fijo programado',
        ...(vencido && { vencio: fecha }),
      });
    }
  }

  // Cobros recurrentes detectados que no son un fijo (los cobrados a tarjeta ya están en su deuda).
  const recurrentes = recurrentesSinFijo(
    datos,
    mesActual,
    tx.filter((t) => !t.tarjetaId),
  );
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
      // Ya cobrado ese mes, o registrado con fecha futura (entonces ya es un evento programado).
      if (cobradoEn(r.comercio, mes)) continue;
      const fecha = diaDelMes(mes, r.dia);
      // El de este mes cuyo día ya pasó todavía no llega: sigue por salir.
      const vencido = mes === mesActual && fecha < hoy;
      agregar({
        fecha: vencido ? hoy : fecha,
        tipo: 'recurrente',
        titulo: r.comercio,
        monto: r.monto,
        entra: false,
        detalle: 'cobro recurrente',
        ...(vencido && { vencio: fecha }),
      });
    }
  }

  // Ingresos recurrentes (nómina). Uno ya recibido cerca de su día no se vuelve a sumar ese mes.
  for (const ing of ingresosDetectados) {
    if (ing.fijo) continue;
    for (const mes of meses) {
      const fecha = diaDelMes(mes, ing.dia);
      if (!recibidoEn(ing, fecha))
        agregar({
          fecha,
          tipo: 'ingreso',
          titulo: ing.fuente,
          monto: ing.monto,
          entra: true,
          detalle: 'ingreso esperado',
        });
    }
  }

  // Tarjetas: en cada fecha límite, el pago esperado (mínimo del extracto, o cuotas de diferidas
  // que se facturan en ese corte + mínimo estimado del resto), con el interés que causa cada corte.
  for (const t of (datos.tarjetas || []).filter((x) => x.estado !== 'cerrada')) {
    // Un pago a la tarjeta ya registrado con fecha futura sale en su fecha (arriba): cubre el
    // pago esperado de ese vencimiento, que no se resta otra vez.
    let programado = tx
      .filter((m) => m.type === 'pago_tarjeta' && m.tarjetaId === t.id && cuenta(m) && String(m.date) > hoy)
      .map((m) => ({ fecha: String(m.date).slice(0, 10), monto: aEntero(m.amount) }));
    for (const p of pagosEsperadosTarjeta(t, datos, hoy, fin)) {
      let monto = p.monto;
      for (const g of programado)
        if (g.fecha <= p.limitePago && monto > 0) {
          const usa = Math.min(g.monto, monto);
          g.monto -= usa;
          monto -= usa;
        }
      programado = programado.filter((g) => g.monto > 0);
      if (monto <= 0) continue;
      agregar({
        fecha: p.limitePago,
        tipo: 'tarjeta',
        titulo: `Tarjeta ${t.alias}`,
        monto,
        entra: false,
        detalle: p.fuente === 'extracto' ? 'pago mínimo del extracto' : 'pago esperado',
      });
    }
  }

  // Otras deudas y préstamos: cuota mensual mientras quede saldo (o cuotas, en un préstamo).
  for (const d of deudasDelUsuario(datos)) {
    const cuota = d.cuota;
    let pendiente = d.saldo;
    let restantes = d.cuotasRestantes ?? Infinity;
    if (!(cuota > 0)) continue;
    for (const mes of meses) {
      if (pendiente <= 0 || restantes <= 0) break;
      // Este mes solo falta lo que no se ha abonado de la cuota.
      const falta = mes === mesActual ? Math.max(0, cuota - d.pagadoEn(mes)) : cuota;
      if (falta <= 0) continue;
      restantes--;
      const pago = d.origen === 'prestamo' ? falta : Math.min(falta, pendiente);
      // La cuota de este mes que ya venció sin pagarse sigue por pagar: va hoy (como un fijo).
      const fecha = diaDelMes(mes, Number(d.diaPago) || 31);
      const vencida = fecha < hoy;
      agregar({
        fecha: vencida ? hoy : fecha,
        tipo: 'deuda',
        titulo: d.nombre,
        monto: pago,
        entra: false,
        detalle: mes === mesActual ? 'cuota de este mes' : 'cuota mensual',
        ...(vencida && { vencio: fecha }),
        ...(!Number(d.diaPago) && { sinFecha: true }),
      });
      pendiente -= pago;
    }
  }

  // CDT que vencen: el capital y los rendimientos netos vuelven a la caja.
  for (const inv of datos.investments || []) {
    if (!inv.startDate || inv.cobrado) continue;
    const v = valorAlVencimientoCdt(datos, inv);
    agregar({
      fecha: v.fecha,
      tipo: 'cdt',
      titulo: `CDT ${inv.entity}`,
      monto: v.neto,
      entra: true,
      detalle: 'vence y vuelve a tu cuenta',
    });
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
    ...nombresDeFijos(datos),
  ]);
  const gastoDiario = gastoVariableDiario(datos.transactions, mesActual, excluir);
  const saldoInicial = liquidez(datos, hoy);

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
