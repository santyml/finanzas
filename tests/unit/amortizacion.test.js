import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tasaMvAEa,
  tasaEaAMv,
  tablaAmortizacionPrestamo,
  simularAbonoCapital,
} from '../../js/domain/deudas.js';

test('conversión entre tasa MV y EA es simétrica', () => {
  const ea = tasaMvAEa(1.4374);
  assert.ok(Math.abs(ea - 18.69) < 0.05);
  assert.ok(Math.abs(tasaEaAMv(ea) - 1.4374) < 0.001);
});

test('tabla de amortización JFK: 25M a 36 cuotas al 1.4374% MV y 9 pagadas', () => {
  const res = tablaAmortizacionPrestamo({
    montoInicial: 25000000,
    plazoMeses: 36,
    tasaMV: 1.4374,
    cuotasPagadas: 9,
  });
  assert.ok(Math.abs(res.cuotaMensual - 894411) <= 10);
  assert.equal(res.cuotasPagadas, 9);
  assert.equal(res.cuotasRestantes, 27);
  assert.equal(res.tabla.length, 36);
  assert.equal(res.tabla[35].saldo, 0);
  assert.equal(res.capitalPagado + res.saldoActual, 25000000);
  assert.ok(res.saldoActual > 19000000 && res.saldoActual < 21000000);
});

test('simulador abono a capital: reducir plazo ahorra más intereses que reducir cuota', () => {
  const sim = simularAbonoCapital({
    montoInicial: 25000000,
    plazoMeses: 36,
    tasaMV: 1.4374,
    cuotasPagadas: 9,
    abonoUnico: 3000000,
    abonoMensual: 0,
  });
  assert.ok(sim.reducirPlazo.cuotasAhorradas >= 4);
  assert.ok(sim.reducirPlazo.interesesAhorrados > sim.reducirCuota.interesesAhorrados);
  assert.ok(sim.reducirCuota.ahorroMensualCuota > 100000);
});

test('abono total liquida el préstamo en 0 cuotas y sin intereses restantes', () => {
  const sim = simularAbonoCapital({
    montoInicial: 5000000,
    plazoMeses: 12,
    tasaMV: 0,
    cuotasPagadas: 2,
    abonoUnico: 5000000,
  });
  assert.equal(sim.saldoTrasAbono, 0);
  assert.equal(sim.reducirPlazo.cuotasNuevas, 0);
  assert.equal(sim.reducirCuota.cuotaNueva, 0);
});

test('sin abono, reducir plazo termina en las mismas cuotas restantes (el residuo de redondeo se absorbe)', () => {
  for (const [montoInicial, plazoMeses, tasaMV, cuotasPagadas] of [
    [25000000, 6, 0.5, 0],
    [25000000, 6, 0.5, 3],
    [25000000, 36, 1.4374, 9],
    [3333333, 48, 2.1, 0],
    [25000000, 48, 3, 9],
    [7777777, 12, 0.5, 9],
  ]) {
    const s = simularAbonoCapital({ montoInicial, plazoMeses, tasaMV, cuotasPagadas });
    assert.equal(
      s.reducirPlazo.cuotasNuevas,
      s.base.cuotasRestantes,
      `${montoInicial}/${plazoMeses}/${tasaMV}/${cuotasPagadas}`,
    );
    assert.equal(s.reducirPlazo.interesesAhorrados, 0);
  }
});
