import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  primerCorte,
  cortesDeCuotas,
  fechaDeCompra,
  avanceDiferida,
  claveCausacion,
  proponerCausacion,
  proponerCausacionTodas,
  aplicarCausacion,
} from '../../js/domain/causacion.js';
import { amortizacion } from '../../js/domain/tarjetas.js';

const tarjeta = { id: 'tj1', diaCorte: 15, tasaEA: 30 };
const compra = {
  id: 'd1',
  tarjetaId: 'tj1',
  movimientoId: 'm1',
  montoOriginal: 1200000,
  nCuotas: 6,
  cuotasPagadas: 0,
  tasaEA: 30,
  mesInicio: '2026-01',
  fechaCompra: '2026-01-10',
};

test('primer corte: antes, el mismo día y después del corte', () => {
  assert.equal(primerCorte('2026-01-10', 15), '2026-01-15');
  assert.equal(primerCorte('2026-01-15', 15), '2026-01-15');
  assert.equal(primerCorte('2026-01-16', 15), '2026-02-15');
  assert.equal(primerCorte('2026-12-20', 15), '2027-01-15');
});

test('cortes a fin de mes se ajustan en febrero y meses de 30 días', () => {
  assert.deepEqual(cortesDeCuotas('2026-01-31', 31, 4), [
    '2026-01-31',
    '2026-02-28',
    '2026-03-31',
    '2026-04-30',
  ]);
  assert.deepEqual(cortesDeCuotas('2028-02-01', 30, 2), ['2028-02-29', '2028-03-30']);
  // Compra el 29 de febrero (bisiesto) después del corte 28: pasa a marzo.
  assert.equal(primerCorte('2028-02-29', 28), '2028-03-28');
});

test('fecha de compra: del movimiento, guardada o primer día del mes', () => {
  assert.equal(fechaDeCompra(compra), '2026-01-10');
  // Si el movimiento se editó, manda su fecha sobre la guardada.
  assert.equal(fechaDeCompra(compra, [{ id: 'm1', date: '2026-01-12' }]), '2026-01-12');
  const sin = { ...compra, fechaCompra: undefined };
  assert.equal(fechaDeCompra(sin, [{ id: 'm1', date: '2026-01-20' }]), '2026-01-20');
  assert.equal(fechaDeCompra(sin, []), '2026-01-01');
});

test('avance: antes del primer corte no hay cuota facturada', () => {
  const a = avanceDiferida(compra, tarjeta, { hoy: '2026-01-14' });
  assert.equal(a.cuotaActual, 0);
  assert.equal(a.interesPeriodo, 0);
  assert.equal(a.saldoCapital, 1200000);
  assert.equal(a.proximoCorte, '2026-01-15');
  assert.equal(a.terminada, false);
});

test('avance: cuota X de N, interés del periodo y saldo de capital según la tabla', () => {
  const { tabla } = amortizacion(1200000, 6, 30);
  const a = avanceDiferida(compra, tarjeta, { hoy: '2026-03-20' });
  assert.equal(a.cuotaActual, 3);
  assert.equal(a.nCuotas, 6);
  assert.equal(a.interesPeriodo, tabla[2].interes);
  assert.equal(a.cuotaPeriodo, tabla[2].cuota);
  assert.equal(a.saldoCapital, tabla[2].saldo);
  assert.equal(a.proximoCorte, '2026-04-15');
  assert.ok(a.interesPeriodo > 0);
});

test('avance: al pasar el último corte la compra termina con saldo cero', () => {
  const a = avanceDiferida(compra, tarjeta, { hoy: '2027-01-01' });
  assert.equal(a.cuotaActual, 6);
  assert.equal(a.saldoCapital, 0);
  assert.equal(a.proximoCorte, null);
  assert.equal(a.terminada, true);
});

test('compra después del corte: la primera cuota se factura el mes siguiente', () => {
  const tarde = { ...compra, fechaCompra: '2026-01-16' };
  assert.equal(avanceDiferida(tarde, tarjeta, { hoy: '2026-02-14' }).cuotaActual, 0);
  assert.equal(avanceDiferida(tarde, tarjeta, { hoy: '2026-02-15' }).cuotaActual, 1);
});

test('cuota única: no causa interés y no genera movimientos', () => {
  const unica = { ...compra, id: 'u1', nCuotas: 1 };
  const a = avanceDiferida(unica, tarjeta, { hoy: '2026-02-01' });
  assert.equal(a.cuotaActual, 1);
  assert.equal(a.interesPeriodo, 0);
  assert.equal(a.cuotaPeriodo, 1200000);
  assert.equal(a.saldoCapital, 0);
  const p = proponerCausacion(unica, tarjeta, [], { hoy: '2026-02-01' });
  assert.equal(p.movimientos.length, 0);
  assert.equal(p.cuotasCausadas, 1);
});

test('propuesta: un interés por cuota facturada, fechado en su corte', () => {
  const { tabla } = amortizacion(1200000, 6, 30);
  const p = proponerCausacion(compra, tarjeta, [], { hoy: '2026-02-15' });
  assert.equal(p.cuotasCausadas, 2);
  assert.equal(p.movimientos.length, 2);
  assert.deepEqual(
    p.movimientos.map((m) => [m.date, m.amount, m.causacionId, m.type, m.tarjetaId]),
    [
      ['2026-01-15', tabla[0].interes, claveCausacion('d1', 1), 'interes', 'tj1'],
      ['2026-02-15', tabla[1].interes, claveCausacion('d1', 2), 'interes', 'tj1'],
    ],
  );
});

test('propuesta: respeta cuotas ya causadas y movimientos existentes (idempotente)', () => {
  const pagada = { ...compra, cuotasCausadas: 1, cuotasPagadas: 0 };
  const existentes = [{ id: 'x', causacionId: claveCausacion('d1', 2) }];
  const p = proponerCausacion(pagada, tarjeta, existentes, { hoy: '2026-03-15' });
  assert.deepEqual(
    p.movimientos.map((m) => m.causacionId),
    [claveCausacion('d1', 3)],
  );
  assert.equal(p.cuotasCausadas, 3);
  let n = 0;
  const conId = proponerCausacion(compra, tarjeta, [], { hoy: '2026-01-15', nuevoId: () => `t${++n}` });
  assert.equal(conId.movimientos[0].id, 't1');
});

test('aplicar dos veces no duplica intereses ni avanza de más', () => {
  const datos = {
    tarjetas: [tarjeta, { id: 'sinCorte' }],
    comprasDiferidas: [
      { ...compra },
      { ...compra, id: 'huerfana', tarjetaId: 'otra' },
      { ...compra, id: 'sc', tarjetaId: 'sinCorte' },
      { ...compra, id: 'futura', fechaCompra: '2026-05-01' },
    ],
    transactions: [],
  };
  const hoy = '2026-03-16';
  const p1 = proponerCausacionTodas(datos, { hoy });
  assert.deepEqual(
    p1.map((p) => p.compraId),
    ['d1'],
  );
  const r1 = aplicarCausacion(datos, p1);
  assert.equal(r1.cuotas, 3);
  assert.ok(r1.intereses > 0);
  assert.equal(datos.transactions.length, 3);
  assert.equal(datos.comprasDiferidas[0].cuotasCausadas, 3);
  // La causación no toca las cuotas que el usuario marca como pagadas.
  assert.equal(datos.comprasDiferidas[0].cuotasPagadas, 0);

  assert.deepEqual(proponerCausacionTodas(datos, { hoy }), []);
  // Aplicar la misma propuesta vieja otra vez tampoco duplica.
  const r2 = aplicarCausacion(datos, [...p1, { compraId: 'no-existe', movimientos: [], cuotasCausadas: 9 }]);
  assert.deepEqual(r2, { intereses: 0, cuotas: 0 });
  assert.equal(datos.transactions.length, 3);
});

test('proponerCausacionTodas tolera datos vacíos', () => {
  assert.deepEqual(proponerCausacionTodas({}), []);
});

test('proponerCausacionTodas salta compras con datos malos y normaliza números', () => {
  const datos = {
    tarjetas: [tarjeta],
    transactions: [],
    comprasDiferidas: [
      {
        id: 'mala',
        tarjetaId: 'tj1',
        montoOriginal: 'abc',
        nCuotas: 'x',
        tasaEA: undefined,
        mesInicio: '2026-01',
      },
      {
        id: 'texto',
        tarjetaId: 'tj1',
        montoOriginal: '1200000',
        nCuotas: '12',
        tasaEA: '30',
        fechaCompra: '2026-01-10',
        cuotasPagadas: 0,
      },
    ],
  };
  const p = proponerCausacionTodas(datos, { hoy: '2026-03-20' });
  assert.deepEqual(
    p.map((x) => x.compraId),
    ['texto'],
    'la compra con datos malos queda fuera y no bloquea a las demás',
  );
  const texto = p.find((x) => x.compraId === 'texto');
  assert.ok(texto);
  assert.equal(texto.cuotasCausadas, 3);
  assert.equal(texto.movimientos.length, 3);
});

test('fechaDeCompra recorta la fecha del movimiento a AAAA-MM-DD', () => {
  const tx = [{ id: 'm9', date: '2026-02-03T10:20:00-05:00' }];
  assert.equal(fechaDeCompra({ movimientoId: 'm9', mesInicio: '2026-02' }, tx), '2026-02-03');
});
