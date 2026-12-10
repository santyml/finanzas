import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularCuadreCuenta, mapaCoberturaAnual } from '../../js/domain/cobertura.js';
import { saldoCuenta } from '../../js/domain/movimientos.js';

test('el saldo inicial o el ajuste cuadran por separado, incluso con sobregiro', () => {
  const cuenta = { id: 'a', name: 'Principal', startBalance: 100 };
  const transactions = [{ accountId: 'a', type: 'expense', amount: 40 }];
  const datos = { accounts: [cuenta], transactions };
  for (const real of [-50, 0, 80]) {
    const r = calcularCuadreCuenta(datos, 'a', real, { fecha: '2026-02-01' });
    assert.equal(r.saldoActual, 60);
    assert.equal(r.necesario, true);
    assert.equal(saldoCuenta({ ...cuenta, startBalance: r.nuevoStartBalance }, transactions), real);
    assert.equal(saldoCuenta(cuenta, [...transactions, r.movimientoAjuste]), real);
    assert.equal(r.movimientoAjuste.date, '2026-02-01');
    assert.equal(r.movimientoAjuste.category, real < 60 ? 'Otros' : 'Otros ingresos');
  }
  assert.equal(transactions.length, 1);
  assert.equal(cuenta.startBalance, 100);
  const exacto = calcularCuadreCuenta(datos, 'a', 60);
  assert.equal(exacto.necesario, false);
  assert.equal(exacto.movimientoAjuste, null);
  assert.throws(() => calcularCuadreCuenta(datos, 'otra', 0), /cuenta/);
  assert.throws(() => calcularCuadreCuenta(datos, 'a', Infinity), /finito/);
});

test('mapa anual: estados, fuentes combinadas y huecos estrictamente mayores de 14 días', () => {
  const datos = {
    transactions: [
      {
        date: '2026-01-01',
        type: 'income',
        amount: 100,
        origen: 'gmail',
        fuentes: [{ fuente: 'gmail' }, { fuente: 'csv' }],
      },
      { date: '2026-01-16', type: 'expense', amount: 50, origen: 'fijo' },
      { date: '2026-02-01', estado: 'descartado' },
      { date: '2026-02-03', estado: 'pendiente_revision' },
      { date: '2026-03-01', type: 'transferencia' },
      { date: '2025-12-31', type: 'income' },
    ],
  };
  const r = mapaCoberturaAnual(datos, undefined, '2026-03-16');
  assert.equal(r.meses.length, 12);
  assert.deepEqual(r.meses[0], {
    mes: '2026-01',
    nombre: 'ene',
    cantidad: 2,
    ingresos: 100,
    gastos: 50,
    fuentes: ['correo', 'csv', 'fijo'],
    estado: 'con_datos',
  });
  assert.deepEqual(r.meses[2].fuentes, ['manual']);
  assert.equal(r.meses[1].estado, 'vacio');
  assert.equal(r.meses[3].estado, 'futuro');
  assert.deepEqual([r.mesesCubiertos, r.mesesTranscurridos, r.mesesVacios], [2, 3, ['feb']]);
  assert.deepEqual([r.primeraFecha, r.ultimaFecha], ['2026-01-01', '2026-03-01']);
  assert.deepEqual(r.huecos, [
    { desde: '2026-01-17', hasta: '2026-02-28', dias: 43 },
    { desde: '2026-03-02', hasta: '2026-03-16', dias: 15 },
  ]);
  assert.deepEqual(mapaCoberturaAnual({}, 2027, '2026-03-16').huecos, []);
  assert.equal(mapaCoberturaAnual(datos, '2025', '2026-03-16').mesesTranscurridos, 12);
});

test('cuadrar saldo con un gasto programado a futuro: compara contra el saldo de hoy', () => {
  const cuenta = { id: 'a', name: 'Principal', startBalance: 1000000 };
  const transactions = [
    { accountId: 'a', type: 'expense', amount: 500000, date: '2026-12-28', estado: 'confirmado' },
  ];
  const r = calcularCuadreCuenta({ accounts: [cuenta], transactions }, 'a', 1000000, { fecha: '2026-12-10' });
  assert.equal(r.saldoActual, 1000000);
  assert.equal(r.necesario, false, 'el banco y la app coinciden hoy: no hay nada que ajustar');
});
