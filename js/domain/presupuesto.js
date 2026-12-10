/** Presupuesto por categoría, recurrentes y panel de patrimonio. */

import { aEntero, sumar, mediana as medianaBase } from './money.js';
import { sumarMeses, ultimoDiaMes } from './fechas.js';
import { cuenta, estadisticasMes, saldoCuenta, TIPOS_GASTO, movimientosHasta } from './movimientos.js';
import { deudasDelUsuario } from './deudas.js';
import { saldoTarjeta } from './tarjetas.js';
import { normalizarComercio } from './categorias.js';

/** Avance por categoría; alerta al 80 % y al 100 %. */
export function avancePresupuestos(presupuestos, transacciones, mes) {
  const { byCategory } = estadisticasMes(transacciones, mes);
  return presupuestos.map((p) => {
    const limite = aEntero(p.limite);
    const gastado = byCategory[p.categoria] || 0;
    const porcentaje = limite > 0 ? Math.round((gastado / limite) * 100) : 0;
    // En pesos, no con el porcentaje redondeado: $99.600 de $100.000 todavía no supera el límite.
    const nivel =
      limite > 0 && gastado >= limite
        ? 'excedido'
        : limite > 0 && gastado * 5 >= limite * 4
          ? 'alerta'
          : 'ok';
    return { categoria: p.categoria, limite, gastado, porcentaje, nivel };
  });
}

/**
 * Detecta recurrentes: mismo comercio en al menos 3 meses consecutivos terminados y montos a ±15 %
 * de la mediana. Se excluye el mes en curso porque puede no haber llegado el cobro.
 * `dia` es el día del mes en que suele llegar el cobro.
 */
export function detectarRecurrentes(transacciones, mesActual) {
  const grupos = new Map();
  const dias = new Map();
  const ultimo = new Map();
  for (const t of transacciones) {
    if (!cuenta(t) || !TIPOS_GASTO.has(t.type)) continue;
    const clave = normalizarComercio(t.comercio || t.note);
    if (!clave) continue;
    const mes = String(t.date).slice(0, 7);
    if (mes === mesActual && !(ultimo.get(clave) >= mes)) ultimo.set(clave, mes);
    if (mes >= mesActual) continue;
    if (!(ultimo.get(clave) >= mes)) ultimo.set(clave, mes);
    if (!grupos.has(clave)) grupos.set(clave, new Map());
    const porMes = grupos.get(clave);
    porMes.set(mes, (porMes.get(mes) || 0) + aEntero(t.amount));
    if (!dias.has(clave)) dias.set(clave, []);
    dias.get(clave).push(Number(String(t.date).slice(8, 10)));
  }
  const salida = [];
  for (const [comercio, porMes] of grupos) {
    const meses = [...porMes.keys()].sort();
    let racha = 1;
    let mejor = 1;
    for (let i = 1; i < meses.length; i++) {
      racha = sumarMeses(meses[i - 1], 1) === meses[i] ? racha + 1 : 1;
      mejor = Math.max(mejor, racha);
    }
    if (mejor < 3) continue;
    // Una suscripción que dejó de cobrarse (nada este mes ni en los dos anteriores) se canceló.
    if (ultimo.get(comercio) < sumarMeses(mesActual, -2)) continue;
    const montos = [...porMes.values()].sort((a, b) => a - b);
    const mediana = montos[Math.floor(montos.length / 2)];
    if (!montos.every((m) => Math.abs(m - mediana) <= mediana * 0.15)) continue;
    // Día habitual del cobro: la mediana de los días en que ha llegado.
    const delComercio = dias.get(comercio).sort((a, b) => a - b);
    const dia = delComercio[Math.floor(delComercio.length / 2)];
    salida.push({ comercio, monto: mediana, meses: montos.length, costoAnual: mediana * 12, dia });
  }
  return salida.sort((a, b) => b.monto - a.monto);
}

/**
 * Saldo de un recurso (bolsillo, meta, CDT) a partir de sus abonos y retiros. Un abono pendiente de
 * revisión o descartado no cuenta, igual que en los saldos de cuentas.
 */
export function saldoRecurso(transacciones, tipo, id) {
  return transacciones.reduce((s, t) => {
    if (t.targetType !== tipo || t.targetId !== id || !cuenta(t)) return s;
    if (t.type === 'transfer_in') return s + aEntero(t.amount);
    if (t.type === 'withdraw_out') return s - aEntero(t.amount);
    return s;
  }, 0);
}

/**
 * Dinero que todavía está en un bolsillo, una meta o un CDT (abonos extra), contando lo programado
 * a futuro. Si no es cero, borrar el recurso haría desaparecer ese dinero del patrimonio: primero
 * hay que retirarlo a una cuenta. @returns {number}
 */
export function saldoAntesDeEliminar(datos, tipo, id) {
  const tx = saldoRecurso(datos.transactions || [], tipo, id);
  if (tipo === 'pocket') {
    const p = (datos.pockets || []).find((x) => x.id === id);
    return tx + aEntero(p?.startBalance);
  }
  if (tipo === 'goal') {
    const g = (datos.goals || []).find((x) => x.id === id);
    return tx + sumar((g?.contributions || []).map((c) => aEntero(c.amount)));
  }
  // Un CDT cobrado ya devolvió su capital (que es declarado, no un movimiento): queda en cero.
  const inv = (datos.investments || []).find((x) => x.id === id);
  return inv?.cobrado ? tx + aEntero(inv.amount) : tx;
}

/**
 * Los datos tal como estaban al cierre del día `corte` (`AAAA-MM-DD`): solo los movimientos hasta
 * ese día, los CDT abiertos hasta entonces y los abonos "legacy" de metas con fecha hasta ese día.
 * Es el único recorte que usan el patrimonio actual y su serie mensual, para que coincidan.
 */
export function datosAlCorte(datos, corte) {
  const hasta = String(corte);
  return {
    ...datos,
    transactions: movimientosHasta(datos.transactions, hasta),
    investments: (datos.investments || []).filter((i) => !i.startDate || String(i.startDate) <= hasta),
    // Deudas y préstamos existen desde su alta (`desde`); las cuotas marcadas después del corte
    // todavía no se habían pagado. Sin fecha (datos viejos) se toman como de siempre.
    // Una deuda archivada (`eliminada`) existía hasta ese día.
    deudas: (datos.deudas || [])
      .filter((d) => (!d.desde || String(d.desde) <= hasta) && (!d.eliminada || String(d.eliminada) > hasta))
      .map((d) => {
        const vigente = { ...d };
        delete vigente.eliminada;
        return vigente;
      }),
    prestamos: (datos.prestamos || [])
      .filter((p) => (!p.desde || String(p.desde) <= hasta) && (!p.eliminada || String(p.eliminada) > hasta))
      .map((p) => ({
        ...p,
        eliminada: undefined,
        cuotasPagadas: Math.max(
          0,
          (Number(p.cuotasPagadas) || 0) - (p.fechasCuotas || []).filter((f) => String(f) > hasta).length,
        ),
      })),
    goals: (datos.goals || []).map((g) => ({
      ...g,
      contributions: (g.contributions || []).filter((c) => !c.date || String(c.date) <= hasta),
    })),
  };
}

/**
 * Activos, pasivos y patrimonio neto. Con `corte` (`AAAA-MM-DD`, normalmente hoy) se ignora lo que
 * tenga fecha posterior: un movimiento programado a futuro todavía no es patrimonio.
 * @param {object} datos
 * @param {{corte?:string}} [opciones]
 */
export function patrimonio(datos, { corte } = {}) {
  if (corte) datos = datosAlCorte(datos, corte);
  const tx = datos.transactions;
  const cuentas = sumar(datos.accounts.map((a) => saldoCuenta(a, tx)));
  const bolsillos = sumar(
    (datos.pockets || []).map((p) => aEntero(p.startBalance) + saldoRecurso(tx, 'pocket', p.id)),
  );
  const metas = sumar(
    (datos.goals || []).map(
      (g) => sumar((g.contributions || []).map((c) => c.amount)) + saldoRecurso(tx, 'goal', g.id),
    ),
  );
  const inversiones = sumar(
    (datos.investments || []).map((i) => aEntero(i.amount) + saldoRecurso(tx, 'investment', i.id)),
  );
  const saldosTarjetas = (datos.tarjetas || []).map((t) => saldoTarjeta(t, tx));
  // Una tarjeta cerrada que aún debe sigue siendo pasivo (con saldo 0 no suma nada).
  const tarjetas = sumar(saldosTarjetas.map((s) => Math.max(0, s)));
  // Pagar de más deja saldo a favor: es dinero del usuario en el banco, un activo.
  const aFavorTarjetas = sumar(saldosTarjetas.map((s) => Math.max(0, -s)));
  // Otras deudas y préstamos de Amortización: la misma lista del simulador y la carga de deuda.
  const otrasDeudas = sumar(deudasDelUsuario(datos).map((d) => d.saldo));
  const activos = cuentas + bolsillos + metas + inversiones + aFavorTarjetas;
  const pasivos = tarjetas + otrasDeudas;
  return {
    activos,
    pasivos,
    neto: activos - pasivos,
    desglose: { cuentas, bolsillos, metas, inversiones, aFavorTarjetas, tarjetas, otrasDeudas },
  };
}

/**
 * Efectivo del mes: lo retirado hacia cuentas de efectivo frente a lo gastado desde ellas.
 * Un retiro no es gasto; si el gasto en efectivo no se registra, la tasa de ahorro queda inflada.
 * @returns {{retirado:number, gastado:number, sinRastrear:number}}
 */
export function efectivoDelMes(datos, mes) {
  const efectivo = new Set(datos.accounts.filter((a) => a.tipo === 'efectivo').map((a) => a.id));
  let retirado = 0;
  let gastado = 0;
  for (const t of datos.transactions) {
    if (!cuenta(t) || String(t.date).slice(0, 7) !== mes) continue;
    if (t.type === 'transferencia' && efectivo.has(t.cuentaDestinoId) && !efectivo.has(t.accountId))
      retirado += aEntero(t.amount);
    else if (TIPOS_GASTO.has(t.type) && efectivo.has(t.accountId) && !t.tarjetaId)
      gastado += aEntero(t.amount);
  }
  return { retirado, gastado, sinRastrear: Math.max(0, retirado - gastado) };
}

/** Mediana redondeada al peso (los presupuestos se expresan en pesos enteros). */
export const mediana = (valores) => medianaBase(valores, { redondear: true });

/**
 * Presupuesto sugerido por categoría: la mediana del gasto en los últimos meses terminados
 * (hasta `maxMeses`), redondeada hacia arriba a `redondeo`. Solo cuentan los meses con movimientos,
 * para que un mes sin registrar no hunda la mediana; con menos de `minMeses` no se sugiere nada.
 * Un mes con datos en que la categoría no aparece cuenta como 0.
 * @returns {{categoria:string, sugerido:number, mediana:number, meses:number}[]}
 */
export function sugerirPresupuestos(
  transacciones,
  mes,
  { maxMeses = 6, minMeses = 3, redondeo = 10000 } = {},
) {
  const meses = [];
  for (let i = 1; i <= maxMeses; i++) {
    const est = estadisticasMes(transacciones, sumarMeses(mes, -i));
    if (est.expense > 0 || est.income > 0) meses.push(est.byCategory);
  }
  if (meses.length < minMeses) return [];
  const categorias = new Set(meses.flatMap((m) => Object.keys(m)));
  const salida = [];
  for (const categoria of categorias) {
    const med = mediana(meses.map((m) => m[categoria] || 0));
    if (med <= 0) continue;
    const sugerido = redondeo > 0 ? Math.ceil(med / redondeo) * redondeo : med;
    salida.push({ categoria, sugerido, mediana: med, meses: meses.length });
  }
  return salida.sort((a, b) => b.sugerido - a.sugerido || a.categoria.localeCompare(b.categoria));
}

/**
 * Ritmo del gasto frente al avance del mes: a mitad de mes lo esperado es la mitad del límite.
 * `desvio` es el porcentaje por encima (+) o por debajo (−) de lo esperado a la fecha `dia`.
 * Con ±5 % se considera "al ritmo". Un mes ya cerrado compara contra el límite completo.
 */
export function ritmoPresupuesto({ gastado, limite }, mes, dia) {
  const total = ultimoDiaMes(mes);
  const hoyMes = String(dia).slice(0, 7);
  const dias = hoyMes > mes ? total : hoyMes < mes ? 0 : Number(String(dia).slice(8, 10));
  if (dias === 0) return { esperado: 0, desvio: 0, estado: 'sin-ritmo', texto: 'El mes aún no empieza.' };
  const tope = aEntero(limite);
  if (tope <= 0) {
    return aEntero(gastado) > 0
      ? { esperado: 0, desvio: 0, estado: 'encima', texto: 'Excediste el límite (sin límite definido).' }
      : { esperado: 0, desvio: 0, estado: 'sin-ritmo', texto: 'Sin límite definido.' };
  }
  const esperado = Math.max(1, Math.round(tope * (dias / total)));
  const desvio = Math.round(((aEntero(gastado) - esperado) / esperado) * 100);
  const estado = desvio > 5 ? 'encima' : desvio < -5 ? 'debajo' : 'al-ritmo';
  const texto =
    estado === 'encima'
      ? `Vas ${desvio} % por encima del ritmo del mes.`
      : estado === 'debajo'
        ? `Vas ${-desvio} % por debajo del ritmo del mes.`
        : 'Vas al ritmo del mes.';
  return { esperado, desvio, estado, texto };
}

/** Avance de presupuestos con su ritmo a la fecha `dia` (AAAA-MM-DD). */
export function avanceConRitmo(presupuestos, transacciones, dia) {
  const mes = String(dia).slice(0, 7);
  // Lo gastado a la fecha: un gasto programado para más adelante todavía no ocurrió.
  return avancePresupuestos(presupuestos, movimientosHasta(transacciones, dia), mes).map((a) => ({
    ...a,
    ritmo: ritmoPresupuesto(a, mes, dia),
  }));
}

/** Clasificación por defecto de categorías para la regla 50/30/20 (lo que no esté aquí es "deseos"). */
export const CLASIFICACION_503020 = {
  Vivienda: 'necesidades',
  Servicios: 'necesidades',
  Alimentación: 'necesidades',
  Transporte: 'necesidades',
  Salud: 'necesidades',
  Educación: 'necesidades',
  Deudas: 'necesidades',
  'Cobros bancarios': 'necesidades',
  'Pensión y ahorro': 'ahorro',
};

/**
 * Regla 50/30/20 sobre el ingreso del mes: necesidades (50 %), deseos (30 %) y ahorro (20 %).
 * El ahorro es lo que queda del ingreso tras necesidades y deseos (incluye lo enviado a
 * "Pensión y ahorro", que no se cuenta como gasto aquí); puede ser negativo.
 */
export function regla503020(transacciones, mes, clasificacion = CLASIFICACION_503020, hoy = null) {
  // Con `hoy`, lo programado para después de hoy no cuenta (como en Presupuestos).
  const { income, byCategory } = estadisticasMes(
    hoy ? movimientosHasta(transacciones, hoy) : transacciones,
    mes,
  );
  const montos = { necesidades: 0, deseos: 0 };
  for (const [cat, valor] of Object.entries(byCategory)) {
    const grupo = clasificacion[cat] || 'deseos';
    if (grupo in montos) montos[grupo] += valor;
  }
  const ahorro = income - montos.necesidades - montos.deseos;
  const grupo = (clave, nombre, objetivo, monto) => {
    if (income <= 0) {
      return { clave, nombre, objetivo, monto, porcentaje: null, ideal: 0, cumple: monto <= 0 };
    }
    const porcentaje = Math.round((monto / income) * 100);
    const cumple = clave === 'ahorro' ? porcentaje >= objetivo : porcentaje <= objetivo;
    return {
      clave,
      nombre,
      objetivo,
      monto,
      porcentaje,
      ideal: Math.round((income * objetivo) / 100),
      cumple,
    };
  };
  return {
    ingresos: income,
    grupos: [
      grupo('necesidades', 'Necesidades', 50, montos.necesidades),
      grupo('deseos', 'Deseos', 30, montos.deseos),
      // No es la tasa de ahorro del mes: aquí lo enviado a "Pensión y ahorro" cuenta como ahorro.
      grupo('ahorro', 'Ahorro e inversión (50/30/20)', 20, ahorro),
    ],
  };
}
