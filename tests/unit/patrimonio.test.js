import test from 'node:test';
import assert from 'node:assert/strict';
import {
  serieNetoMensual,
  resumenSerie,
  saldoMeta,
  ritmoMeta,
  planMeta,
  planesMetas,
  mesesEntre,
} from '../../js/domain/patrimonio.js';
import { patrimonio } from '../../js/domain/presupuesto.js';

function base(extra = {}) {
  return {
    accounts: [{ id: 'b', startBalance: 1000000 }],
    pockets: [],
    goals: [],
    investments: [],
    tarjetas: [],
    deudas: [],
    transactions: [],
    ...extra,
  };
}

const mov = (t) => ({ estado: 'confirmado', accountId: 'b', ...t });

test('mesesEntre cuenta meses calendario, también entre años', () => {
  assert.equal(mesesEntre('2026-11', '2027-02'), 3);
  assert.equal(mesesEntre('2026-05', '2026-05'), 0);
  assert.equal(mesesEntre('2026-05', '2026-03'), -2);
});

test('serieNetoMensual: sin movimientos no hay serie', () => {
  assert.deepEqual(serieNetoMensual(base(), '2026-10'), []);
  const futura = base({ transactions: [mov({ type: 'income', amount: 1, date: '2027-01-01' })] });
  assert.deepEqual(serieNetoMensual(futura, '2026-10'), []);
});

test('serieNetoMensual reconstruye el cierre de cada mes con tarjeta y deuda', () => {
  const datos = base({
    tarjetas: [{ id: 'tc', saldoInicial: 0, estado: 'activa' }],
    deudas: [{ id: 'd', saldo: 500000 }],
    transactions: [
      mov({ type: 'income', amount: 3000000, date: '2026-08-01' }),
      mov({ type: 'expense', amount: 1000000, date: '2026-08-10' }),
      // Mes sin movimientos en el medio: se repite el cierre anterior.
      mov({ type: 'expense', amount: 200000, date: '2026-10-03', tarjetaId: 'tc' }),
      mov({ type: 'pago_deuda', amount: 100000, date: '2026-10-15', deudaId: 'd' }),
      { type: 'expense', amount: 999999, date: '2026-10-20', accountId: 'b', estado: 'descartado' },
    ],
  });
  const serie = serieNetoMensual(datos, '2026-10');
  assert.deepEqual(
    serie.map((x) => [x.mes, x.neto, x.variacion]),
    [
      ['2026-08', 2500000, null],
      ['2026-09', 2500000, 0],
      // −200.000 de la tarjeta; el abono a la deuda solo mueve dinero (no cambia el neto).
      ['2026-10', 2300000, -200000],
    ],
  );
  assert.equal(serie[0].variacionPct, null);
  assert.equal(serie[1].variacionPct, 0);
  assert.equal(serie[2].variacionPct, -8);
  assert.equal(serie[2].pasivos, 600000);
  // El último punto coincide con el patrimonio de hoy.
  assert.equal(serie[2].neto, patrimonio(datos).neto);
});

test('serieNetoMensual: CDT cuenta desde su fecha de inicio y respeta maxMeses', () => {
  const datos = base({
    investments: [{ id: 'i', amount: 2000000, startDate: '2026-03-15' }],
    transactions: [mov({ type: 'income', amount: 100000, date: '2026-01-05' })],
  });
  const serie = serieNetoMensual(datos, '2026-04');
  assert.deepEqual(
    serie.map((x) => x.neto),
    [1100000, 1100000, 3100000, 3100000],
  );
  assert.equal(serieNetoMensual(datos, '2026-04', { maxMeses: 2 })[0].mes, '2026-03');
});

test('variacionPct es null si el mes anterior cerró en cero', () => {
  const datos = base({
    accounts: [{ id: 'b', startBalance: 0 }],
    transactions: [
      mov({ type: 'income', amount: 0, date: '2026-01-01' }),
      mov({ type: 'income', amount: 50000, date: '2026-02-01' }),
    ],
  });
  const serie = serieNetoMensual(datos, '2026-02');
  assert.equal(serie[1].variacion, 50000);
  assert.equal(serie[1].variacionPct, null);
});

test('resumenSerie: cambio total, promedio, mejor y peor mes', () => {
  assert.equal(resumenSerie([]), null);
  assert.equal(resumenSerie([{ mes: '2026-01', neto: 1, variacion: null }]), null);
  const r = resumenSerie([
    { mes: '2026-01', neto: 100, variacion: null },
    { mes: '2026-02', neto: 400, variacion: 300 },
    { mes: '2026-03', neto: 300, variacion: -100 },
  ]);
  assert.deepEqual(r, {
    cambioTotal: 200,
    promedioMensual: 100,
    mejor: { mes: '2026-02', variacion: 300 },
    peor: { mes: '2026-03', variacion: -100 },
  });
});

function datosMeta(meta, transactions = []) {
  return base({
    pockets: [{ id: 'p', startBalance: 100000 }],
    investments: [{ id: 'i', amount: 1000000 }],
    goals: [meta],
    transactions,
  });
}

test('saldoMeta suma abonos propios, legacy, bolsillos y CDT asociados', () => {
  const meta = {
    id: 'g',
    target: 5000000,
    contributions: [{ amount: 50000, date: '2026-01-10' }],
    pocketIds: ['p', 'no-existe'],
    investmentIds: ['i', 'tampoco'],
  };
  const tx = [
    mov({ type: 'transfer_in', amount: 300000, date: '2026-09-01', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'withdraw_out', amount: 100000, date: '2026-09-05', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'transfer_in', amount: 20000, date: '2026-09-05', targetType: 'pocket', targetId: 'p' }),
  ];
  assert.equal(saldoMeta(datosMeta(meta, tx), meta), 50000 + 200000 + 120000 + 1000000);
  // Sin abonos manuales, el dinero que ya tiene la meta sigue contando (ver docs/DECISIONES.md).
  const sinPropios = { ...meta, includeContributions: false };
  assert.equal(saldoMeta(datosMeta(sinPropios, tx), sinPropios), 1370000);
  const vacia = { ...sinPropios, contributions: [] };
  assert.equal(saldoMeta(datosMeta(vacia, tx.slice(2)), vacia), 1120000);
});

test('ritmoMeta promedia los últimos meses completos, sin el actual', () => {
  const meta = {
    id: 'g',
    target: 1,
    pocketIds: ['p'],
    contributions: [{ amount: 60000, date: '2026-10-02' }, { amount: 5 }],
  };
  const tx = [
    mov({ type: 'transfer_in', amount: 300000, date: '2026-08-01', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'transfer_in', amount: 300000, date: '2026-09-01', targetType: 'pocket', targetId: 'p' }),
    mov({ type: 'withdraw_out', amount: 60000, date: '2026-10-01', targetType: 'goal', targetId: 'g' }),
    // Fuera de la ventana, de otra meta o pendiente: no cuentan.
    mov({ type: 'transfer_in', amount: 900000, date: '2026-07-01', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'transfer_in', amount: 900000, date: '2026-11-01', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'transfer_in', amount: 900000, date: '2026-09-01', targetType: 'goal', targetId: 'otra' }),
    {
      type: 'transfer_in',
      amount: 900000,
      date: '2026-09-01',
      targetType: 'goal',
      targetId: 'g',
      estado: 'pendiente_revision',
    },
    mov({ type: 'expense', amount: 900000, date: '2026-09-01', targetType: 'goal', targetId: 'g' }),
  ];
  assert.equal(ritmoMeta(datosMeta(meta, tx), meta, '2026-11'), 200000);
  const sinPropios = { ...meta, includeContributions: false };
  assert.equal(ritmoMeta(datosMeta(sinPropios, tx), sinPropios, '2026-11'), 100000);
});

test('serieNetoMensual: abonos de meta futuros no cuentan en meses anteriores', () => {
  const d = base({
    goals: [{ id: 'g', target: 100, contributions: [{ amount: 500, date: '2026-10-15' }] }],
    transactions: [mov({ type: 'income', amount: 0, date: '2026-09-01' })],
  });
  const serie = serieNetoMensual(d, '2026-10');
  assert.equal(serie[1].neto - serie[0].neto, 500);
});

test('planMeta: mes 13 en targetDate no es fecha válida', () => {
  const plan = planMeta({ target: 100, targetDate: '2026-13' }, { actual: 0, ritmo: 10, hoy: '2026-10-01' });
  assert.equal(plan.mesesRestantes, null);
});

test('planMeta: a tiempo cuando el ritmo alcanza antes de la fecha', () => {
  const plan = planMeta(
    { target: 1200000, targetDate: '2027-03-31' },
    { actual: 400000, ritmo: 300000, hoy: '2026-12-09' },
  );
  // Diciembre, enero, febrero y marzo: 4 meses para 800.000.
  assert.equal(plan.mesesRestantes, 4);
  assert.equal(plan.aporteNecesario, 200000);
  assert.equal(plan.mesesAlRitmo, 3);
  assert.equal(plan.fechaEstimada, '2027-02');
  assert.equal(plan.estado, 'a_tiempo');
  assert.equal(plan.porcentaje, 33);
});

test('planMeta: atrasada si el ritmo no alcanza, es cero o la fecha ya pasó', () => {
  const lento = planMeta(
    { target: 1200000, targetDate: '2027-01-15' },
    { actual: 0, ritmo: 300000, hoy: '2026-12-09' },
  );
  assert.equal(lento.aporteNecesario, 600000);
  assert.equal(lento.fechaEstimada, '2027-03');
  assert.equal(lento.estado, 'atrasada');
  const quieto = planMeta(
    { target: 1000, targetDate: '2027-01-15' },
    { actual: 0, ritmo: 0, hoy: '2026-12-09' },
  );
  assert.equal(quieto.fechaEstimada, null);
  assert.equal(quieto.estado, 'atrasada');
  const vencida = planMeta(
    { target: 1000, targetDate: '2026-10-01' },
    { actual: 400, ritmo: 1000, hoy: '2026-12-09' },
  );
  assert.equal(vencida.mesesRestantes, 0);
  assert.equal(vencida.aporteNecesario, 600);
  assert.equal(vencida.estado, 'atrasada');
});

test('planMeta: alcanzada y sin fecha', () => {
  const lista = planMeta(
    { target: 1000, targetDate: '2027-01-01' },
    { actual: 1500, ritmo: 0, hoy: '2026-12-09' },
  );
  assert.equal(lista.estado, 'alcanzada');
  assert.equal(lista.porcentaje, 100);
  assert.equal(lista.aporteNecesario, 0);
  const sinFecha = planMeta({ target: 1000, targetDate: '' }, { actual: 0, ritmo: 250, hoy: '2026-12-09' });
  assert.equal(sinFecha.estado, 'sin_fecha');
  assert.equal(sinFecha.aporteNecesario, null);
  assert.equal(sinFecha.fechaEstimada, '2027-03');
  assert.equal(planMeta({ target: 0 }, { actual: 0, ritmo: 0, hoy: '2026-12-09' }).porcentaje, 0);
});

test('planesMetas arma el plan de cada meta desde el historial', () => {
  const meta = { id: 'g', name: 'Viaje', target: 1000000, targetDate: '2027-02-28' };
  const tx = [
    mov({ type: 'transfer_in', amount: 300000, date: '2026-09-02', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'transfer_in', amount: 300000, date: '2026-10-02', targetType: 'goal', targetId: 'g' }),
    mov({ type: 'transfer_in', amount: 300000, date: '2026-11-02', targetType: 'goal', targetId: 'g' }),
  ];
  const [plan] = planesMetas(datosMeta(meta, tx), '2026-12-09');
  assert.equal(plan.nombre, 'Viaje');
  assert.equal(plan.actual, 900000);
  assert.equal(plan.ritmo, 300000);
  assert.equal(plan.estado, 'a_tiempo');
  assert.equal(plan.fechaEstimada, '2026-12');
  assert.deepEqual(planesMetas(base({ goals: undefined }), '2026-12-09'), []);
});

test('planMeta: una fecha objetivo que pasó hace unos días ya no deja meses para aportar', () => {
  const p = planMeta(
    { target: 300000, targetDate: '2026-12-05' },
    { actual: 100000, ritmo: 0, hoy: '2026-12-10' },
  );
  assert.equal(p.mesesRestantes, 0);
});
