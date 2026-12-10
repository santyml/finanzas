import test from 'node:test';
import assert from 'node:assert/strict';
import {
  proyectarFlujoCaja,
  avisoProyeccion,
  detectarIngresosRecurrentes,
  gastoVariableDiario,
  eventosProyeccion,
  fechaLarga,
} from '../../js/domain/proyeccion.js';

/**
 * Nómina quincenal de $1.500.000 (días 15 y 30), arriendo recurrente de $1.000.000 el día 5 y
 * mercado variable (700.000 a 1.100.000) el día 20, de septiembre a noviembre de 2026. Hoy: 9 de diciembre.
 */
function persona(extra = {}) {
  const transactions = [];
  let n = 0;
  const mov = (t) => transactions.push({ id: `t${++n}`, accountId: 'b', estado: 'confirmado', ...t });
  const mercado = { '2026-09': 700000, '2026-10': 900000, '2026-11': 1100000 };
  for (const mes of ['2026-09', '2026-10', '2026-11']) {
    mov({ type: 'income', amount: 1500000, date: `${mes}-15`, comercio: 'EMPRESA SAS', category: 'Salario' });
    mov({ type: 'income', amount: 1500000, date: `${mes}-30`, comercio: 'EMPRESA SAS', category: 'Salario' });
    mov({ type: 'expense', amount: 1000000, date: `${mes}-05`, comercio: 'ARRIENDO', category: 'Vivienda' });
    mov({
      type: 'expense',
      amount: mercado[mes],
      date: `${mes}-20`,
      comercio: 'MERCADO',
      category: 'Alimentación',
    });
  }
  return {
    accounts: [{ id: 'b', tipo: 'ahorros', startBalance: 500000 }],
    pockets: [],
    goals: [],
    investments: [],
    tarjetas: [],
    ciclos: [],
    deudas: [],
    gastosFijos: [],
    settings: {},
    transactions,
    mov,
    ...extra,
  };
}

const HOY = '2026-12-09';

test('detecta nómina quincenal como dos ingresos recurrentes', () => {
  const d = persona();
  const ing = detectarIngresosRecurrentes(d.transactions, '2026-12');
  assert.deepEqual(
    ing.map((i) => [i.dia, i.monto]),
    [
      [15, 1500000],
      [30, 1500000],
    ],
  );
});

test('un ingreso de un solo mes o con montos muy distintos no es recurrente', () => {
  const d = persona();
  d.mov({ type: 'income', amount: 800000, date: '2026-11-02', comercio: 'BONO' });
  d.mov({ type: 'income', amount: 100000, date: '2026-09-08', comercio: 'VENTAS' });
  d.mov({ type: 'income', amount: 900000, date: '2026-10-08', comercio: 'VENTAS' });
  const fuentes = detectarIngresosRecurrentes(d.transactions, '2026-12').map((i) => i.fuente);
  assert.ok(!fuentes.includes('BONO'));
  assert.ok(!fuentes.includes('VENTAS'));
});

test('gasto variable diario excluye recurrentes y fijos', () => {
  const d = persona();
  const diario = gastoVariableDiario(d.transactions, '2026-12', new Set(['ARRIENDO']));
  // 900.000 × 3 meses / 91 días (sep 30 + oct 31 + nov 30)
  assert.equal(diario, Math.round(2700000 / 91));
  assert.equal(gastoVariableDiario([], '2026-12'), 0);
});

test('proyecta 90 días con nómina, arriendo y gasto diario; sin negativos', () => {
  const d = persona({ accounts: [{ id: 'b', tipo: 'ahorros', startBalance: 2000000 }] });
  const p = proyectarFlujoCaja(d, HOY);
  assert.equal(p.dias.length, 91);
  assert.equal(p.dias[0].fecha, HOY);
  assert.equal(p.dias[90].fecha, '2027-03-09');
  assert.equal(p.gastoDiario, Math.round(2700000 / 91));
  assert.ok(p.eventos.some((e) => e.tipo === 'ingreso' && e.fecha === '2026-12-15'));
  assert.ok(p.eventos.some((e) => e.tipo === 'recurrente' && e.fecha === '2027-01-05'));
  // Febrero no tiene 30: la quincena cae el 28.
  assert.ok(p.eventos.some((e) => e.tipo === 'ingreso' && e.fecha === '2027-02-28'));
  // El arriendo de diciembre ya se pasó: no se cuenta.
  assert.ok(!p.eventos.some((e) => e.fecha === '2026-12-05'));
  assert.equal(p.primerNegativo, null);
  assert.equal(p.final, p.dias[90].saldo);
  assert.equal(avisoProyeccion(p).nivel, 'ok');
  assert.match(avisoProyeccion(p).texto, /Tu punto más bajo sería/);
});

test('avisa el primer día en negativo y el mínimo', () => {
  // Historia neta: +9.000.000 − 5.700.000; con este saldo inicial hoy quedan $0.
  const d = persona({ accounts: [{ id: 'b', tipo: 'ahorros', startBalance: -3300000 }] });
  d.gastosFijos = [
    { id: 'f1', nombre: 'Colegio', tipo: 'expense', monto: 2000000, diaMes: 12, activo: true },
  ];
  const p = proyectarFlujoCaja(d, HOY);
  assert.ok(p.primerNegativo);
  // El arriendo recurrente del día 5 aún no se cobra este mes: sale hoy, como en "Próximos pagos".
  assert.equal(p.primerNegativo.fecha, '2026-12-09');
  assert.ok(p.minimo.saldo <= p.primerNegativo.saldo);
  const aviso = avisoProyeccion(p);
  assert.equal(aviso.nivel, 'urgente');
  assert.match(aviso.texto, /^El 9 de diciembre quedarías en -\$/);
  assert.match(aviso.texto, /Lo más bajo sería/);
});

test('aviso sin peor día distinto cuando el primer negativo es el mínimo', () => {
  const p = {
    primerNegativo: { fecha: '2027-01-23', saldo: -120000 },
    minimo: { fecha: '2027-01-23', saldo: -120000 },
  };
  assert.equal(avisoProyeccion(p).texto, 'El 23 de enero quedarías en -$120.000.');
  assert.equal(fechaLarga('2027-12-01'), '1 de diciembre');
});

test('fijos: respeta registrados, inactivos, cargados a tarjeta e ingresos fijos', () => {
  const d = persona();
  d.gastosFijos = [
    { id: 'f1', nombre: 'Internet', tipo: 'expense', monto: 90000, diaMes: 20, activo: true },
    { id: 'f2', nombre: 'Gym', tipo: 'expense', monto: 100000, diaMes: 25, activo: false },
    { id: 'f3', nombre: 'Netflix', tipo: 'expense', monto: 40000, diaMes: 22, tarjetaId: 'tc', activo: true },
    { id: 'f4', nombre: 'Arriendo local', tipo: 'income', monto: 700000, diaMes: 31, activo: true },
  ];
  d.mov({ type: 'expense', amount: 90000, date: '2026-12-01', fijoId: 'f1' });
  const ev = eventosProyeccion(d, HOY, '2027-03-09');
  const internet = ev.filter((e) => e.titulo === 'Internet').map((e) => e.fecha);
  assert.deepEqual(internet, ['2027-01-20', '2027-02-20']);
  assert.ok(!ev.some((e) => e.titulo === 'Gym' || e.titulo === 'Netflix'));
  const local = ev.filter((e) => e.titulo === 'Arriendo local');
  assert.deepEqual(
    local.map((e) => [e.fecha, e.entra]),
    [
      ['2026-12-31', true],
      ['2027-01-31', true],
      ['2027-02-28', true],
    ],
  );
});

test('ingreso ya recibido este mes no se vuelve a sumar', () => {
  const d = persona();
  d.mov({ type: 'income', amount: 1500000, date: '2026-12-14', comercio: 'EMPRESA SAS' });
  const ev = eventosProyeccion(d, '2026-12-14', '2026-12-31');
  assert.ok(!ev.some((e) => e.tipo === 'ingreso' && e.fecha === '2026-12-15'));
  assert.ok(ev.some((e) => e.tipo === 'ingreso' && e.fecha === '2026-12-30'));
});

test('tarjetas: pago mínimo del extracto y luego estimado; deudas por día de pago', () => {
  const d = persona({
    tarjetas: [
      {
        id: 'tc',
        alias: 'Visa',
        saldoInicial: 1000000,
        cupoTotal: 5000000,
        diaCorte: 1,
        diaLimitePago: 15,
        tasaEA: 28,
      },
      {
        id: 'tc2',
        alias: 'Cerrada',
        saldoInicial: 500000,
        diaCorte: 1,
        diaLimitePago: 15,
        estado: 'cerrada',
      },
      { id: 'tc3', alias: 'Pagada', saldoInicial: 300000, diaCorte: 1, diaLimitePago: 15, tasaEA: 28 },
    ],
    ciclos: [
      {
        tarjetaId: 'tc',
        fechaCorte: '2026-12-01',
        fechaLimitePago: '2026-12-15',
        pagoMinimo: 200000,
        pagado: false,
      },
      {
        tarjetaId: 'tc3',
        fechaCorte: '2026-12-01',
        fechaLimitePago: '2026-12-15',
        pagoMinimo: 30000,
        pagado: true,
      },
    ],
    deudas: [
      { id: 'd1', nombre: 'Libranza', saldo: 250000, pagoMinimo: 100000, diaPago: 10 },
      { id: 'd2', nombre: 'Sin cuota', saldo: 100000, pagoMinimo: 0 },
      { id: 'd3', nombre: 'Moto', saldo: 1000000, pagoMinimo: 200000 },
    ],
  });
  d.mov({ type: 'pago_deuda', amount: 200000, date: '2026-12-02', deudaId: 'd3' });
  const ev = eventosProyeccion(d, HOY, '2027-03-09');
  const visa = ev.filter((e) => e.titulo === 'Tarjeta Visa');
  assert.equal(visa[0].fecha, '2026-12-15');
  assert.equal(visa[0].monto, 200000);
  assert.equal(visa[1].fecha, '2027-01-15');
  assert.ok(visa.length >= 3);
  assert.ok(!ev.some((e) => e.titulo === 'Tarjeta Cerrada'));
  const pagada = ev.filter((e) => e.titulo === 'Tarjeta Pagada');
  assert.equal(pagada[0].fecha, '2027-01-15');
  const libranza = ev.filter((e) => e.titulo === 'Libranza');
  assert.deepEqual(
    libranza.map((e) => [e.fecha, e.monto]),
    [
      ['2026-12-10', 100000],
      ['2027-01-10', 100000],
      ['2027-02-10', 50000],
    ],
  );
  assert.ok(!ev.some((e) => e.titulo === 'Sin cuota'));
  const moto = ev.filter((e) => e.titulo === 'Moto').map((e) => e.fecha);
  assert.deepEqual(moto, ['2027-01-31', '2027-02-28']);
});

test('sin historia: saldo plano y mínimo en hoy', () => {
  const d = persona();
  d.transactions = [];
  const p = proyectarFlujoCaja(d, HOY, 30);
  assert.equal(p.dias.length, 31);
  assert.equal(p.gastoDiario, 0);
  assert.equal(p.minimo.fecha, HOY);
  assert.equal(p.final, p.saldoInicial);
});

test('gastoVariableDiario excluye intereses y cargos a tarjeta', () => {
  const tx = [];
  for (const mes of ['2026-09', '2026-10', '2026-11']) {
    tx.push({ type: 'expense', amount: 910000, date: `${mes}-10`, estado: 'confirmado', comercio: 'X' });
    tx.push({ type: 'interes', amount: 50000, date: `${mes}-15`, estado: 'confirmado' });
    tx.push({ type: 'expense', amount: 300000, date: `${mes}-16`, tarjetaId: 'tj', estado: 'confirmado' });
  }
  assert.equal(gastoVariableDiario(tx, '2026-12'), Math.round((910000 * 3) / 91));
});

test('gastoVariableDiario usa los 3 meses cerrados del calendario; vacíos cuentan 0', () => {
  const tx = [
    { type: 'expense', amount: 910000, date: '2026-11-10', estado: 'confirmado', comercio: 'X' },
    { type: 'expense', amount: 5000000, date: '2026-01-10', estado: 'confirmado', comercio: 'Y' },
  ];
  assert.equal(gastoVariableDiario(tx, '2026-12'), Math.round(910000 / 91));
});

test('eventosProyeccion no cuenta recurrentes cobrados a tarjeta como evento de caja', () => {
  const transactions = [];
  for (const mes of ['2026-09', '2026-10', '2026-11']) {
    transactions.push({
      type: 'expense',
      amount: 40000,
      date: `${mes}-12`,
      estado: 'confirmado',
      comercio: 'NETFLIX',
      tarjetaId: 'tj',
    });
  }
  const datos = { transactions, gastosFijos: [], tarjetas: [], deudas: [] };
  const ev = eventosProyeccion(datos, '2026-12-09', '2027-01-31');
  assert.equal(ev.filter((e) => e.tipo === 'recurrente').length, 0);
});
