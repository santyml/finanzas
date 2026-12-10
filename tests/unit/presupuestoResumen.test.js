import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mediana,
  sugerirPresupuestos,
  ritmoPresupuesto,
  avanceConRitmo,
  regla503020,
} from '../../js/domain/presupuesto.js';
import { resumenMes, cambio, promptReporte } from '../../js/services/reportes.js';

const gasto = (date, amount, category, extra = {}) => ({
  type: 'expense',
  amount,
  date,
  category,
  accountId: 'b',
  ...extra,
});
const ingreso = (date, amount) => ({ type: 'income', amount, date, accountId: 'b', category: 'Salario' });

test('mediana: impar, par y vacía', () => {
  assert.equal(mediana([3, 1, 2]), 2);
  assert.equal(mediana([4, 1, 3, 2]), 3); // (2+3)/2 = 2.5 → 3
  assert.equal(mediana([]), 0);
});

test('sugerirPresupuestos usa la mediana de meses con datos y redondea hacia arriba', () => {
  const tx = [
    gasto('2026-07-10', 400000, 'Alimentación'),
    gasto('2026-08-10', 500000, 'Alimentación'),
    gasto('2026-09-10', 900000, 'Alimentación'),
    gasto('2026-10-10', 520000, 'Alimentación'),
    gasto('2026-10-12', 61000, 'Transporte'),
    gasto('2026-09-12', 80000, 'Transporte'),
    gasto('2026-11-01', 999999, 'Alimentación'), // mes en curso: no cuenta
    gasto('2026-10-15', 1, 'Otros', { estado: 'descartado' }),
  ];
  const s = sugerirPresupuestos(tx, '2026-11');
  assert.deepEqual(s[0], { categoria: 'Alimentación', sugerido: 510000, mediana: 510000, meses: 4 });
  // Transporte: [0, 0, 80000, 61000] → (0+61000)/2 = 30500 → 40000
  assert.deepEqual(s[1], { categoria: 'Transporte', sugerido: 40000, mediana: 30500, meses: 4 });
  assert.equal(s.length, 2);
});

test('sugerirPresupuestos exige el mínimo de meses y respeta opciones', () => {
  const tx = [gasto('2026-09-10', 100000, 'Salud'), gasto('2026-10-10', 123456, 'Salud')];
  assert.deepEqual(sugerirPresupuestos(tx, '2026-11'), []);
  const s = sugerirPresupuestos(tx, '2026-11', { minMeses: 2, redondeo: 0 });
  assert.equal(s[0].sugerido, 111728);
  // Con ventana de 1 mes solo queda octubre.
  assert.equal(sugerirPresupuestos(tx, '2026-11', { maxMeses: 1, minMeses: 1 })[0].sugerido, 130000);
  // Categoría con mediana 0 no se sugiere.
  const pocos = [
    gasto('2026-08-01', 5, 'A'),
    gasto('2026-09-01', 5, 'A'),
    gasto('2026-10-01', 5, 'A'),
    gasto('2026-10-01', 5, 'B'),
  ];
  assert.deepEqual(
    sugerirPresupuestos(pocos, '2026-11').map((x) => x.categoria),
    ['A'],
  );
});

test('ritmoPresupuesto: encima, debajo, al ritmo, mes futuro y cerrado', () => {
  // 30 días en noviembre; día 15 → esperado 50 % de 600000 = 300000
  const encima = ritmoPresupuesto({ gastado: 360000, limite: 600000 }, '2026-11', '2026-11-15');
  assert.deepEqual(encima, {
    esperado: 300000,
    desvio: 20,
    estado: 'encima',
    texto: 'Vas 20 % por encima del ritmo del mes.',
  });
  const debajo = ritmoPresupuesto({ gastado: 150000, limite: 600000 }, '2026-11', '2026-11-15');
  assert.equal(debajo.estado, 'debajo');
  assert.equal(debajo.texto, 'Vas 50 % por debajo del ritmo del mes.');
  const justo = ritmoPresupuesto({ gastado: 310000, limite: 600000 }, '2026-11', '2026-11-15');
  assert.equal(justo.estado, 'al-ritmo');
  assert.equal(justo.texto, 'Vas al ritmo del mes.');
  assert.equal(
    ritmoPresupuesto({ gastado: 10, limite: 600000 }, '2026-12', '2026-11-15').estado,
    'sin-ritmo',
  );
  const cerrado = ritmoPresupuesto({ gastado: 600000, limite: 600000 }, '2026-10', '2026-11-15');
  assert.equal(cerrado.esperado, 600000);
  assert.equal(cerrado.estado, 'al-ritmo');
});

test('avanceConRitmo agrega el ritmo a cada presupuesto', () => {
  const tx = [gasto('2026-11-03', 360000, 'Alimentación')];
  const [a] = avanceConRitmo([{ categoria: 'Alimentación', limite: 600000 }], tx, '2026-11-15');
  assert.equal(a.gastado, 360000);
  assert.equal(a.porcentaje, 60);
  assert.equal(a.ritmo.desvio, 20);
});

test('regla503020 clasifica gastos y calcula el ahorro', () => {
  const tx = [
    ingreso('2026-11-01', 4000000),
    gasto('2026-11-02', 1600000, 'Vivienda'),
    gasto('2026-11-03', 400000, 'Alimentación'),
    gasto('2026-11-04', 1500000, 'Entretenimiento'),
    gasto('2026-11-05', 300000, 'Pensión y ahorro'),
  ];
  const r = regla503020(tx, '2026-11');
  assert.equal(r.ingresos, 4000000);
  const [n, d, a] = r.grupos;
  assert.deepEqual(n, {
    clave: 'necesidades',
    nombre: 'Necesidades',
    objetivo: 50,
    monto: 2000000,
    porcentaje: 50,
    ideal: 2000000,
    cumple: true,
  });
  assert.equal(d.porcentaje, 38);
  assert.equal(d.cumple, false);
  assert.equal(a.monto, 500000);
  assert.equal(a.porcentaje, 13);
  assert.equal(a.cumple, false);
  // Sin ingresos, porcentaje null; clasificación personalizada.
  const sin = regla503020([gasto('2026-11-02', 100, 'Vivienda')], '2026-11', { Vivienda: 'deseos' });
  assert.equal(sin.grupos[1].monto, 100);
  assert.equal(sin.grupos[1].porcentaje, null);
  assert.equal(sin.grupos[2].monto, -100);
});

test('cambio absoluto y porcentual', () => {
  assert.deepEqual(cambio(120, 100), { absoluto: 20, porcentaje: 20 });
  assert.deepEqual(cambio(50, 0), { absoluto: 50, porcentaje: null });
  assert.deepEqual(cambio(-50, -100), { absoluto: 50, porcentaje: 50 });
});

test('resumenMes: totales, top de categorías y cambios vs. mes anterior', () => {
  const datos = {
    transactions: [
      ingreso('2026-10-01', 3000000),
      gasto('2026-10-05', 1000000, 'Vivienda'),
      gasto('2026-10-06', 500000, 'Alimentación'),
      gasto('2026-10-07', 200000, 'Salud'),
      ingreso('2026-11-01', 3300000),
      gasto('2026-11-05', 1000000, 'Vivienda'),
      gasto('2026-11-06', 700000, 'Alimentación'),
      gasto('2026-11-07', 100000, 'Transporte'),
    ],
  };
  const r = resumenMes(datos, '2026-11', { top: 2 });
  assert.equal(r.mesAnterior, '2026-10');
  assert.equal(r.ingresos, 3300000);
  assert.equal(r.gastos, 1800000);
  assert.equal(r.ahorro, 1500000);
  assert.equal(r.tasaAhorro, 45);
  assert.deepEqual(r.anterior, { ingresos: 3000000, gastos: 1700000, ahorro: 1300000, tasaAhorro: 43 });
  assert.deepEqual(r.cambios.ingresos, { absoluto: 300000, porcentaje: 10 });
  assert.deepEqual(
    r.topCategorias.map((c) => c.categoria),
    ['Vivienda', 'Alimentación'],
  );
  assert.equal(r.topCategorias[0].participacion, 56);
  assert.deepEqual(
    r.mayoresCambios.map((c) => [c.categoria, c.cambio.absoluto]),
    [
      ['Alimentación', 200000],
      ['Salud', -200000],
      ['Transporte', 100000],
    ],
  );
  assert.equal(r.sinDatos, false);
  const vacio = resumenMes({ transactions: [] }, '2026-11');
  assert.equal(vacio.sinDatos, true);
  assert.deepEqual(vacio.topCategorias, []);
});

test('regla503020 sin ingresos: porcentaje null y cumple solo si el monto es 0', () => {
  const r = regla503020([gasto('2026-11-03', 5000, 'Vivienda')], '2026-11');
  const [nec, des] = r.grupos;
  assert.equal(nec.porcentaje, null);
  assert.equal(nec.cumple, false);
  assert.equal(des.porcentaje, null);
  assert.equal(des.cumple, true);
});

test('resumenMes: textoTasaAhorro para mes actual y anterior (sin ingresos / déficit)', () => {
  const datos = {
    transactions: [
      gasto('2026-11-03', 5000, 'Vivienda'),
      ingreso('2026-10-01', 1000),
      gasto('2026-10-03', 4000, 'Vivienda'),
    ],
  };
  const r = resumenMes(datos, '2026-11');
  assert.equal(r.textoTasaAhorro, 'Sin ingresos');
  assert.equal(r.textoTasaAhorroAnterior, 'Déficit');
  assert.match(
    promptReporte({
      mes: '2026-11',
      ingresos: 0,
      gastos: 5000,
      balance: -5000,
      tasaAhorro: 0,
      gastosPorCategoria: {},
      variacionPorCategoria: {},
    }),
    /Tasa de ahorro: Sin ingresos/,
  );
});

test('ritmoPresupuesto: límite 0 no dice que el mes no empieza', () => {
  assert.equal(
    ritmoPresupuesto({ gastado: 0, limite: 0 }, '2026-11', '2026-11-15').texto,
    'Sin límite definido.',
  );
  assert.equal(ritmoPresupuesto({ gastado: 500, limite: 0 }, '2026-11', '2026-11-15').estado, 'encima');
  assert.equal(
    ritmoPresupuesto({ gastado: 0, limite: 0 }, '2026-12', '2026-11-15').texto,
    'El mes aún no empieza.',
  );
  const r = ritmoPresupuesto({ gastado: 100, limite: 10 }, '2026-11', '2026-11-01');
  assert.equal(r.esperado, 1);
  assert.equal(r.estado, 'encima');
});

test('sugerirPresupuestos: un mes con solo traslados no cuenta como mes con datos', () => {
  const tr = (date) => ({ type: 'transferencia', amount: 100, date, accountId: 'b', toAccountId: 'c' });
  const tx = [gasto('2026-10-03', 100000, 'Ocio'), gasto('2026-09-03', 100000, 'Ocio'), tr('2026-08-03')];
  assert.deepEqual(sugerirPresupuestos(tx, '2026-11'), []);
});
