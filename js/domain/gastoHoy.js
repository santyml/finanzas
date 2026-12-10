/**
 * ¿Cuánto puedo gastar hoy? La única fuente de esa cifra en toda la app.
 *
 * Es el menor de dos límites, para que el número no prometa lo que no hay:
 * - **Plan:** lo que queda del mes según tus presupuestos o, sin ellos, según el ingreso promedio
 *   menos la meta de ahorro, lo ya gastado y los cobros fijos y recurrentes que faltan este mes;
 *   repartido entre los días que quedan (hoy incluido).
 * - **Caja:** lo que puedes gastar cada día de los próximos 30 sin que tu dinero disponible
 *   (cuentas, efectivo y bolsillos: el mismo de la portada) quede en negativo antes de que entren
 *   los ingresos esperados, después de pagar fijos, recurrentes, tarjetas y deudas en su fecha.
 *
 * Además dice qué tan confiable es: movimientos por revisar, efectivo sin rastrear o días sin
 * registrar nada hacen que el número sea más alto de lo real, y se avisa.
 */

import { sumar, formatear } from './money.js';
import { sumarDias, diasEntre, plural, fechaCorta } from './fechas.js';
import { cuenta, estadisticasMes } from './movimientos.js';
import { efectivoDelMes } from './presupuesto.js';
import { ritmoDelMes, liquidez, metaAhorro, promediosMensuales } from './salud.js';
import { eventosProyeccion, cobrosFijosDelMes } from './proyeccion.js';
import { fijoYaCobrado } from './fijos.js';

export const HORIZONTE_CAJA = 30;
const DIAS_SIN_REGISTRAR = 7;

/**
 * Límite de caja: el mayor gasto diario parejo que mantiene el saldo proyectado (sin gasto
 * variable) en cero o más cada día del horizonte. Con `s_i` el saldo al cierre del día `i` y
 * `i + 1` días de gasto hasta entonces, es `min(s_i / (i + 1))`.
 * @returns {{saldo:number, porDia:number, critico:{fecha:string, saldo:number}, comprometido:number}}
 */
export function limiteCaja(datos, hoy, horizonte = HORIZONTE_CAJA) {
  const saldo = liquidez(datos, hoy);
  // `horizonte` días de gasto: hoy y los siguientes `horizonte - 1`.
  const eventos = eventosProyeccion(datos, hoy, sumarDias(hoy, horizonte - 1));
  let corrido = saldo;
  let porDia = Infinity;
  let critico = { fecha: hoy, saldo };
  for (let i = 0; i < horizonte; i++) {
    const fecha = sumarDias(hoy, i);
    for (const e of eventos) if (e.fecha === fecha) corrido += e.entra ? e.monto : -e.monto;
    const tope = corrido / (i + 1);
    if (tope < porDia) {
      porDia = tope;
      critico = { fecha, saldo: corrido };
    }
  }
  const comprometido = sumar(eventos.filter((e) => !e.entra && e.fecha <= critico.fecha).map((e) => e.monto));
  return { saldo, porDia: Math.max(0, Math.floor(porDia)), critico, comprometido };
}

/**
 * Límite del plan: el ritmo del mes, y si se basa en el ingreso, descontando también los cobros
 * fijos y recurrentes que faltan este mes (con presupuestos ya están dentro de cada presupuesto).
 * @returns {{base:'presupuesto'|'ingreso'|null, disponible:number, dias:number, porDia:number, porVenir:number}}
 */
export function limitePlan(datos, hoy) {
  const ritmo = ritmoDelMes(datos, hoy);
  if (ritmo.base !== 'ingreso') return { ...ritmo, porVenir: 0 };
  const { porVenir } = cobrosFijosDelMes(datos, hoy);
  const disponible = ritmo.disponible - porVenir;
  return { ...ritmo, disponible, porVenir, porDia: disponible > 0 ? Math.floor(disponible / ritmo.dias) : 0 };
}

/**
 * Por revisar: movimientos pendientes de confirmar más mensajes que no se pudieron leer. Es la
 * misma cuenta del botón "Revisar N movimientos" de Inicio.
 */
export function contarPorRevisar(datos) {
  return (
    datos.transactions.filter((t) => t.estado === 'pendiente_revision' && !fijoYaCobrado(datos, t)).length +
    (datos.ingesta || []).filter((i) => i.estado === 'no_reconocido').length
  );
}

/**
 * Avisos que bajan la confianza del número (cada uno lo haría más alto de lo real).
 * @returns {Array<{id:'revisar'|'efectivo'|'desactualizado'|'sin_historia'|'sin_cuentas', texto:string}>}
 */
export function avisosConfianza(datos, hoy) {
  const avisos = [];
  const tx = datos.transactions;
  const porRevisar = contarPorRevisar(datos);
  if (porRevisar)
    avisos.push({
      id: 'revisar',
      texto: `Tienes ${plural(porRevisar, 'movimiento', 'movimientos')} por revisar: al confirmarlos el número puede bajar.`,
    });
  const efectivo = efectivoDelMes(datos, hoy.slice(0, 7));
  if (efectivo.sinRastrear > 0)
    avisos.push({
      id: 'efectivo',
      texto:
        `Retiraste ${formatear(efectivo.retirado)} en efectivo este mes y registraste ${formatear(efectivo.gastado)} en gastos con él. ` +
        `${formatear(efectivo.sinRastrear)} sin rastrear: mientras no los anotes, este número y tu tasa de ahorro se ven mejor de lo que son.`,
    });
  const ultimo = tx
    .filter((t) => cuenta(t) && String(t.date).slice(0, 10) <= hoy)
    .reduce((max, t) => (String(t.date).slice(0, 10) > max ? String(t.date).slice(0, 10) : max), '');
  if (ultimo && diasEntre(ultimo, hoy) > DIAS_SIN_REGISTRAR)
    avisos.push({
      id: 'desactualizado',
      texto: `Tu último movimiento es del ${fechaCorta(ultimo)}: si gastaste después, anótalo o importa el extracto.`,
    });
  const mes = hoy.slice(0, 7);
  if (
    !(datos.presupuestos || []).length &&
    !promediosMensuales(tx, mes).meses &&
    estadisticasMes(tx, mes).income > 0
  )
    avisos.push({
      id: 'sin_historia',
      texto:
        'Aún no hay un mes completo registrado: el plan usa solo lo que ha entrado este mes. Si esperas más ingresos, el número subirá cuando lleguen.',
    });
  if (!datos.accounts.length)
    avisos.push({
      id: 'sin_cuentas',
      texto: 'Agrega tus cuentas para que el número tenga en cuenta tu saldo real.',
    });
  return avisos;
}

/**
 * La respuesta de Inicio.
 * @param {string} hoy `AAAA-MM-DD`
 * @returns {{porDia:number|null, limitante:'plan'|'caja'|null, plan:object, caja:object|null,
 *   meta:number, avisos:Array<{id:string, texto:string}>, confiable:boolean, explicacion:string}}
 */
export function cuantoPuedoGastar(datos, hoy) {
  const plan = limitePlan(datos, hoy);
  // La caja es la misma de "Disponible hoy": cuentas y bolsillos (aunque no haya cuentas).
  const caja = datos.accounts.length || (datos.pockets ?? []).length ? limiteCaja(datos, hoy) : null;
  const meta = metaAhorro(datos);
  let limitante = null;
  let porDia = null;
  if (plan.base && caja) {
    limitante = caja.porDia < plan.porDia ? 'caja' : 'plan';
    porDia = Math.min(plan.porDia, caja.porDia);
  } else if (plan.base) {
    limitante = 'plan';
    porDia = plan.porDia;
  } else if (caja) {
    limitante = 'caja';
    porDia = caja.porDia;
  }
  const avisos = avisosConfianza(datos, hoy);
  return {
    porDia,
    limitante,
    plan,
    caja,
    meta,
    avisos,
    confiable: !avisos.length,
    explicacion: explicar(limitante, plan, caja, meta),
  };
}

/** Una frase que dice de dónde sale el número. */
function explicar(limitante, plan, caja, meta) {
  if (limitante === 'caja') {
    const cuando = `el ${fechaCorta(caja.critico.fecha)}`;
    return caja.porDia > 0
      ? `Tienes ${formatear(caja.saldo)} y hasta ${cuando} salen ${formatear(caja.comprometido)} en pagos. Repartido por día, es lo que te alcanza sin quedar en negativo.`
      : `No te alcanza: con ${formatear(caja.saldo)} hoy y ${formatear(caja.comprometido)} en pagos hasta ${cuando}, quedarías en ${formatear(caja.critico.saldo)}.`;
  }
  if (limitante === 'plan') {
    const fuente =
      plan.base === 'presupuesto'
        ? 'de tus presupuestos'
        : `para cerrar el mes ahorrando el ${meta} %${plan.porVenir > 0 ? `, ya reservados ${formatear(plan.porVenir)} de cobros fijos que faltan` : ''}`;
    return plan.disponible > 0
      ? `Te quedan ${formatear(plan.disponible)} ${fuente}, en ${plural(plan.dias, 'día', 'días')}.`
      : plan.base === 'presupuesto'
        ? `Ya usaste todos tus presupuestos (${formatear(-plan.disponible)} de más). Lo que gastes ahora sale del ahorro.`
        : `Ya gastaste ${formatear(-plan.disponible)} más de lo que permite ahorrar el ${meta} % este mes.`;
  }
  return 'Registra tus cuentas o un mes de ingresos para calcularlo.';
}
