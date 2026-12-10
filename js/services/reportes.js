/** Reportes: agregados que pueden salir del dispositivo, sin nombres ni movimientos. */

import { estadisticasMes, textoTasaAhorro, movimientosHasta } from '../domain/movimientos.js';
import { patrimonio } from '../domain/presupuesto.js';
import { sumarMeses } from '../domain/fechas.js';
import { formatear } from '../domain/money.js';

/**
 * Solo totales por categoría, variaciones y deuda agregada. Con `hoy`, el patrimonio es el de hoy
 * (sin movimientos con fecha futura), igual que en Inicio.
 */
export function agregados(datos, mes, { hoy } = {}) {
  // Con `hoy`, el mes en curso va hasta hoy (decisión 26), como Inicio y la tarjeta del reporte.
  const tx = hoy ? movimientosHasta(datos.transactions, hoy) : datos.transactions;
  const actual = estadisticasMes(tx, mes);
  const anterior = estadisticasMes(datos.transactions, sumarMeses(mes, -1));
  const p = patrimonio(datos, hoy ? { corte: hoy } : undefined);
  const variacion = {};
  for (const c of new Set([...Object.keys(actual.byCategory), ...Object.keys(anterior.byCategory)])) {
    variacion[c] = (actual.byCategory[c] || 0) - (anterior.byCategory[c] || 0);
  }
  return {
    mes,
    ingresos: actual.income,
    gastos: actual.expense,
    balance: actual.balance,
    tasaAhorro: actual.savingsRate,
    gastosPorCategoria: actual.byCategory,
    variacionPorCategoria: variacion,
    activos: p.activos,
    pasivos: p.pasivos,
    patrimonioNeto: p.neto,
    deudaTarjetas: p.desglose.tarjetas,
    otrasDeudas: p.desglose.otrasDeudas,
    metasActivas: datos.goals.length,
    cdtActivos: datos.investments.filter((i) => !i.cobrado).length,
  };
}

/** Prompt para copiar a Claude: lo único de datos que incluye son los agregados. */
export function promptReporte(a) {
  const cat = Object.entries(a.gastosPorCategoria).sort((x, y) => y[1] - x[1]);
  const lineas = cat.map(
    ([c, v]) =>
      `${c}: ${formatear(v)} (${a.variacionPorCategoria[c] >= 0 ? '+' : ''}${formatear(a.variacionPorCategoria[c])} vs. mes anterior)`,
  );
  return `Eres un asesor financiero para una persona en Colombia (COP). Responde en español, en menos de 400 palabras, con markdown simple (## títulos, - listas, ** negritas):
## Diagnóstico del mes
## Qué está funcionando
## Deuda
Prioridad entre pagar deuda y ahorrar, según las cifras.
## Recomendaciones priorizadas
3 a 5 acciones concretas, ordenadas por impacto.
Cierra aclarando que es una guía general y no reemplaza asesoría profesional.

---
Mes: ${a.mes}
Ingresos: ${formatear(a.ingresos)}
Gastos: ${formatear(a.gastos)}
Balance: ${formatear(a.balance)}
Tasa de ahorro: ${textoTasaAhorro({ income: a.ingresos, expense: a.gastos, savingsRate: a.tasaAhorro })}
Gastos por categoría: ${lineas.join('; ') || 'sin gastos'}
Activos: ${formatear(a.activos)}
Pasivos: ${formatear(a.pasivos)}
Patrimonio neto: ${formatear(a.patrimonioNeto)}
Deuda de tarjetas: ${formatear(a.deudaTarjetas)}
Otras deudas: ${formatear(a.otrasDeudas)}
Metas activas: ${a.metasActivas}
CDT activos: ${a.cdtActivos}`;
}

/** Cambio entre dos cifras: absoluto y porcentual (null si no había base para comparar). */
export function cambio(actual, anterior) {
  return {
    absoluto: actual - anterior,
    porcentaje: anterior !== 0 ? Math.round(((actual - anterior) / Math.abs(anterior)) * 100) : null,
  };
}

/**
 * Resumen imprimible del mes: ingresos, gastos, ahorro, top de categorías y cambios frente al mes
 * anterior. `mayoresCambios` son las categorías que más variaron en pesos (subidas o bajadas).
 */
export function resumenMes(datos, mes, { top = 5, hoy } = {}) {
  const mesAnterior = sumarMeses(mes, -1);
  // Con `hoy`, el mes en curso va hasta hoy (decisión 26).
  const a = estadisticasMes(hoy ? movimientosHasta(datos.transactions, hoy) : datos.transactions, mes);
  const b = estadisticasMes(datos.transactions, mesAnterior);
  const categorias = new Set([...Object.keys(a.byCategory), ...Object.keys(b.byCategory)]);
  const porCategoria = [...categorias].map((categoria) => {
    const monto = a.byCategory[categoria] || 0;
    const anterior = b.byCategory[categoria] || 0;
    return {
      categoria,
      monto,
      anterior,
      participacion: a.expense > 0 ? Math.round((monto / a.expense) * 100) : 0,
      cambio: cambio(monto, anterior),
    };
  });
  const topCategorias = porCategoria
    .filter((c) => c.monto > 0)
    .sort((x, y) => y.monto - x.monto || x.categoria.localeCompare(y.categoria))
    .slice(0, top);
  const mayoresCambios = porCategoria
    .filter((c) => c.cambio.absoluto !== 0)
    .sort((x, y) => Math.abs(y.cambio.absoluto) - Math.abs(x.cambio.absoluto))
    .slice(0, 3);
  return {
    mes,
    mesAnterior,
    ingresos: a.income,
    gastos: a.expense,
    ahorro: a.balance,
    tasaAhorro: a.savingsRate,
    textoTasaAhorro: textoTasaAhorro(a),
    textoTasaAhorroAnterior: textoTasaAhorro(b),
    anterior: { ingresos: b.income, gastos: b.expense, ahorro: b.balance, tasaAhorro: b.savingsRate },
    cambios: {
      ingresos: cambio(a.income, b.income),
      gastos: cambio(a.expense, b.expense),
      ahorro: cambio(a.balance, b.balance),
    },
    topCategorias,
    mayoresCambios,
    sinDatos: a.count === 0,
  };
}
