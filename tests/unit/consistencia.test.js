/**
 * Consistencia entre pantallas: el mismo concepto debe dar el mismo número en toda la app.
 * Un único dataset sintético y, para cada par de pantallas, la aserción de que coinciden.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatear } from '../../js/domain/money.js';
import { estadisticasMes, promedioCategoria, textoTasaAhorro } from '../../js/domain/movimientos.js';
import { patrimonio, saldoRecurso, regla503020 } from '../../js/domain/presupuesto.js';
import {
  serieNetoMensual,
  resumenPatrimonio,
  planesMetas,
  saldoMeta,
  textoPlan,
} from '../../js/domain/patrimonio.js';
import { patrimonioHistorico, comparativoCategorias, proximosCompromisos } from '../../js/domain/analisis.js';
import { liquidez } from '../../js/domain/salud.js';
import { proyectarFlujoCaja, eventosProyeccion, gastoVariableDiario } from '../../js/domain/proyeccion.js';
import { ritmoCategorias } from '../../js/domain/alertas.js';

const HOY = '2026-12-10';
const MES = HOY.slice(0, 7);

/**
 * Septiembre a noviembre: salario de $4.000.000, arriendo de $1.200.000 y restaurantes de $200.000.
 * Diciembre (a la fecha): salario, $450.000 en restaurantes, un abono a la meta y un bolsillo, más
 * cosas que NO deben contar: un ingreso programado a futuro, un abono legacy a futuro, un abono
 * pendiente al bolsillo, uno descartado a la meta y el arriendo generado por el fijo, en revisión.
 */
function dataset() {
  const transactions = [];
  let n = 0;
  const mov = (t) => transactions.push({ id: `t${++n}`, accountId: 'b', estado: 'confirmado', ...t });
  for (const mes of ['2026-09', '2026-10', '2026-11']) {
    mov({ type: 'income', amount: 4000000, date: `${mes}-01`, category: 'Salario', comercio: 'EMPRESA' });
    mov({ type: 'expense', amount: 1200000, date: `${mes}-05`, category: 'Vivienda', fijoId: 'f1' });
    mov({ type: 'expense', amount: 200000, date: `${mes}-12`, category: 'Restaurantes' });
    mov({ type: 'transfer_in', amount: 300000, date: `${mes}-15`, targetType: 'goal', targetId: 'g1' });
  }
  mov({ type: 'income', amount: 4000000, date: '2026-12-01', category: 'Salario', comercio: 'EMPRESA' });
  mov({ type: 'expense', amount: 450000, date: '2026-12-03', category: 'Restaurantes' });
  mov({ type: 'transfer_in', amount: 300000, date: '2026-12-04', targetType: 'goal', targetId: 'g1' });
  mov({ type: 'transfer_in', amount: 100000, date: '2026-12-04', targetType: 'pocket', targetId: 'p1' });
  // Lo que no debe sumar en ninguna pantalla:
  mov({ type: 'income', amount: 900000, date: '2026-12-28', category: 'Otros ingresos' });
  mov({
    type: 'transfer_in',
    amount: 5000000,
    date: '2026-12-04',
    targetType: 'pocket',
    targetId: 'p1',
    estado: 'pendiente_revision',
  });
  mov({
    type: 'transfer_in',
    amount: 7000000,
    date: '2026-12-04',
    targetType: 'goal',
    targetId: 'g1',
    estado: 'descartado',
  });
  mov({
    type: 'expense',
    amount: 1250000,
    date: '2026-12-05',
    category: 'Vivienda',
    fijoId: 'f1',
    estado: 'pendiente_revision',
  });
  return {
    accounts: [{ id: 'b', tipo: 'ahorros', startBalance: 2000000 }],
    pockets: [{ id: 'p1', name: 'Viajes', startBalance: 400000 }],
    goals: [
      {
        id: 'g1',
        name: 'Carro',
        target: 6000000,
        targetDate: '2027-06',
        pocketIds: ['p1'],
        contributions: [
          { amount: 250000, date: '2026-09-02' },
          { amount: 800000, date: '2027-01-15' },
        ],
      },
    ],
    investments: [],
    tarjetas: [],
    ciclos: [],
    deudas: [],
    presupuestos: [],
    gastosFijos: [
      { id: 'f1', nombre: 'Arriendo', tipo: 'expense', monto: 1200000, diaMes: 5, ultimoMesGenerado: MES },
    ],
    settings: {},
    transactions,
  };
}

test('patrimonio: la tarjeta es el último punto de la serie y su variación sale de la misma serie', () => {
  const d = dataset();
  const r = resumenPatrimonio(d, HOY);
  const serie = serieNetoMensual(d, MES, { maxMeses: 12, hoy: HOY });
  assert.deepEqual(r.serie, serie);
  assert.equal(r.actual.neto, serie.at(-1).neto);
  assert.equal(r.variacion, serie.at(-1).neto - serie.at(-2).neto);
  assert.equal(r.variacion, serie.at(-1).variacion);
  assert.equal(r.mesPrevio, '2026-11');
  // El histórico de Análisis es la misma serie.
  assert.deepEqual(
    patrimonioHistorico(d, MES, 6, HOY).map((x) => x.neto),
    serie.slice(-6).map((x) => x.neto),
  );
  // Corte en hoy: ni el ingreso del 28 ni el abono legacy de enero cuentan.
  assert.equal(r.actual.neto, patrimonio(d).neto - 900000 - 800000);
  // Cada cierre pasado coincide con el patrimonio cortado en ese día.
  assert.equal(serie.find((x) => x.mes === '2026-10').neto, patrimonio(d, { corte: '2026-10-31' }).neto);
});

test('metas: el plan de Inicio y el de Ahorro salen del mismo cálculo', () => {
  const d = dataset();
  const [plan] = planesMetas(d, HOY);
  // Ahorro muestra saldoMeta (goalCurrent) y el mismo plan/texto que Inicio.
  assert.equal(plan.actual, saldoMeta(d, d.goals[0]));
  // Abonos confirmados a la meta + legacy (los dos) + bolsillo (sin el abono pendiente de 5 M).
  assert.equal(plan.actual, 4 * 300000 + 250000 + 800000 + 400000 + 100000);
  assert.equal(plan.ritmo, Math.round((3 * 300000 + 250000) / 3));
  assert.equal(plan.estado, 'atrasada');
  assert.equal(plan.mesesRestantes, 7);
  assert.match(textoPlan(plan), /Necesitas \$\s?464\.286\/mes durante 7 meses/);
});

test('saldos de recursos: un abono pendiente o descartado no infla bolsillo ni meta', () => {
  const d = dataset();
  assert.equal(saldoRecurso(d.transactions, 'pocket', 'p1'), 100000);
  assert.equal(saldoRecurso(d.transactions, 'goal', 'g1'), 1200000);
});

test('saldo hoy: el "Disponible hoy" del hero es el saldo inicial del flujo de caja', () => {
  const d = dataset();
  const hero = liquidez(d);
  const p = proyectarFlujoCaja(d, HOY, 90);
  assert.equal(hero, p.saldoInicial);
  // Cuentas + bolsillos (el bolsillo con su abono confirmado, no el pendiente).
  const cuentas = patrimonio(d).desglose.cuentas;
  assert.equal(hero, cuentas + 400000 + 100000);
});

test('fijos en revisión: siguen en la proyección y en los compromisos hasta confirmarse', () => {
  const d = dataset();
  const fijos = eventosProyeccion(d, HOY, '2026-12-31').filter((e) => e.tipo === 'fijo');
  assert.deepEqual(fijos, [{ fecha: HOY, tipo: 'fijo', titulo: 'Arriendo', monto: 1250000, entra: false }]);
  const compromiso = proximosCompromisos(d, HOY, 10).find((c) => c.tipo === 'fijo');
  assert.equal(compromiso.monto, 1250000);
  // Confirmado: ya está en la liquidez y desaparece de ambos.
  d.transactions.find((t) => t.estado === 'pendiente_revision' && t.fijoId).estado = 'confirmado';
  assert.deepEqual(
    eventosProyeccion(d, HOY, '2026-12-31').filter((e) => e.tipo === 'fijo'),
    [],
  );
  assert.equal(
    proximosCompromisos(d, HOY, 10).find((c) => c.tipo === 'fijo'),
    undefined,
  );
});

test('promedio de categoría: Análisis y la alerta de ritmo dicen lo mismo', () => {
  const d = dataset();
  const fila = comparativoCategorias(d.transactions, MES).find((x) => x.categoria === 'Restaurantes');
  const { promedio } = promedioCategoria(d.transactions, 'Restaurantes', MES);
  assert.equal(fila.promedio, promedio);
  assert.equal(fila.promedio, 200000);
  assert.equal(fila.actual, estadisticasMes(d.transactions, MES).byCategory.Restaurantes);
  const alerta = ritmoCategorias(d.transactions, HOY).find((a) => a.id === `ritmo:Restaurantes:${MES}`);
  assert.ok(alerta, 'la alerta de Restaurantes debe aparecer');
  assert.ok(alerta.texto.includes(`tu promedio mensual es ${formatear(fila.promedio)}`), alerta.texto);
  assert.ok(alerta.texto.includes(`Llevas ${formatear(fila.actual)}`), alerta.texto);
});

test('promedio de categoría: meses sin la categoría cuentan 0; sin datos, null', () => {
  const tx = [
    { type: 'expense', amount: 300000, date: '2026-09-10', category: 'Ropa' },
    { type: 'income', amount: 100, date: '2026-10-10' },
    { type: 'income', amount: 100, date: '2026-11-10' },
  ];
  assert.deepEqual(promedioCategoria(tx, 'Ropa', '2026-12'), { promedio: 100000, meses: 3 });
  assert.deepEqual(promedioCategoria(tx, 'Ropa', '2026-12', { meses: 1 }), { promedio: 0, meses: 1 });
  assert.deepEqual(promedioCategoria([], 'Ropa', '2026-12'), { promedio: null, meses: 0 });
});

test('tasa de ahorro y regla 50/30/20: rótulos que no se confunden', () => {
  const d = dataset();
  const st = estadisticasMes(d.transactions, '2026-11');
  assert.equal(textoTasaAhorro(st), `${st.savingsRate} %`);
  const regla = regla503020(d.transactions, '2026-11');
  const ahorro = regla.grupos.find((g) => g.clave === 'ahorro');
  assert.equal(ahorro.nombre, 'Ahorro e inversión (50/30/20)');
  assert.equal(ahorro.monto, st.balance);
});

test('gasto variable diario: con menos de 3 meses de historia divide entre los meses que hay', () => {
  const tx = [
    { type: 'expense', amount: 300000, date: '2026-11-10', category: 'Mercado' },
    { type: 'expense', amount: 900000, date: '2026-12-02', category: 'Mercado' },
  ];
  assert.equal(gastoVariableDiario(tx, '2026-12'), 10000);
  assert.equal(gastoVariableDiario(tx.slice(1), '2026-12'), 0, 'sin meses cerrados no hay promedio');
  // Con 3 meses o más, los 3 meses del calendario (un mes vacío cuenta 0).
  const largo = [{ type: 'income', amount: 1, date: '2026-08-01' }, ...tx];
  assert.equal(gastoVariableDiario(largo, '2026-12'), Math.round(300000 / 91));
});
