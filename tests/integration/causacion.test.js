/**
 * Integración: compras a cuotas, causación de intereses, saldo de la tarjeta y pago proyectado
 * deben contar la misma historia.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  proponerCausacionTodas,
  aplicarCausacion,
  cuotasCausadasDe,
  claveCausacion,
  quitarDiferidasDe,
  sincronizarDiferidas,
  fechaDeCompra,
} from '../../js/domain/causacion.js';
import {
  saldoTarjeta,
  estadoDiferida,
  amortizacionDiferida,
  pagoEsperadoCiclo,
  pagosEsperadosTarjeta,
  pagoMinimoEstimado,
  cortePorPagar,
} from '../../js/domain/tarjetas.js';
import { eventosProyeccion, gastoVariableDiario } from '../../js/domain/proyeccion.js';
import { registrarDiferida, descartar } from '../../js/services/ingesta.js';

const tarjeta = {
  id: 'tj',
  alias: 'Visa',
  diaCorte: 15,
  diaLimitePago: 30,
  tasaEA: 30,
  saldoInicial: 0,
  cupoTotal: 5000000,
};

/** Compra de $1.200.000 a 6 cuotas el 10 de octubre, más gastos de caja de contexto. */
function escenario({ pagos = [], hoyCompra = '2026-10-10', extra = [] } = {}) {
  let n = 0;
  const datos = {
    accounts: [{ id: 'b', tipo: 'ahorros', startBalance: 5000000 }],
    pockets: [],
    goals: [],
    investments: [],
    tarjetas: [{ ...tarjeta }],
    ciclos: [],
    deudas: [],
    gastosFijos: [],
    settings: {},
    comprasDiferidas: [],
    transactions: [],
  };
  const mov = {
    id: 'm1',
    date: hoyCompra,
    type: 'expense',
    amount: 1200000,
    tarjetaId: 'tj',
    accountId: null,
    category: 'Hogar',
    comercio: 'TIENDA',
    estado: 'confirmado',
    fuentes: [],
    esCuota: true,
    cuotaInfo: { nCuotas: 6 },
  };
  datos.transactions.push(mov);
  registrarDiferida(datos, mov, () => 'd1');
  for (const mes of ['2026-09', '2026-10', '2026-11']) {
    datos.transactions.push({
      id: `g${++n}`,
      date: `${mes}-20`,
      type: 'expense',
      amount: 600000,
      accountId: 'b',
      category: 'Alimentación',
      comercio: 'MERCADO',
      estado: 'confirmado',
    });
  }
  for (const [date, amount] of pagos) {
    datos.transactions.push({
      id: `p${++n}`,
      date,
      type: 'pago_tarjeta',
      amount,
      accountId: 'b',
      tarjetaId: 'tj',
      estado: 'confirmado',
    });
  }
  datos.transactions.push(...extra);
  return datos;
}

const { tabla } = amortizacionDiferida({ montoOriginal: 1200000, nCuotas: 6, tasaEA: 30 });
const HOY = '2026-12-09';

test('causación: el saldo sube exactamente los intereses, el gasto variable no cambia y el pago los refleja', () => {
  // El usuario pagó las cuotas 1 y 2 en sus límites (sin interés causado aún en la app).
  const datos = escenario({
    pagos: [
      ['2026-10-30', tabla[0].cuota],
      ['2026-11-30', tabla[1].cuota],
    ],
  });
  const t = datos.tarjetas[0];
  const saldoAntes = saldoTarjeta(t, datos.transactions);
  const gastoAntes = gastoVariableDiario(datos.transactions, HOY.slice(0, 7));

  const propuestas = proponerCausacionTodas(datos, { hoy: HOY });
  const r = aplicarCausacion(datos, propuestas);
  assert.equal(r.cuotas, 2);
  assert.equal(r.intereses, tabla[0].interes + tabla[1].interes);

  const saldoDespues = saldoTarjeta(t, datos.transactions);
  assert.equal(saldoDespues - saldoAntes, r.intereses);
  assert.equal(gastoVariableDiario(datos.transactions, HOY.slice(0, 7)), gastoAntes);

  // Con las 2 cuotas marcadas como pagadas, "Saldo" de la compra coincide con "Debes hoy".
  datos.comprasDiferidas[0].cuotasPagadas = 2;
  const estado = estadoDiferida(datos.comprasDiferidas[0], datos.transactions);
  assert.equal(estado.cuotasCausadas, 2);
  assert.equal(estado.saldoPendiente, saldoDespues);
  assert.equal(saldoDespues, tabla[1].saldo);

  // Pago esperado del 30 de diciembre: la cuota 3 completa, con su interés.
  const pago = pagoEsperadoCiclo(t, datos, HOY);
  assert.equal(pago.corte, '2026-12-15');
  assert.equal(pago.limitePago, '2026-12-30');
  assert.equal(pago.monto, tabla[2].cuota);
  assert.ok(pago.monto > tabla[2].capital);

  // La proyección usa los mismos pagos: cuotas 3, 4 y 5 (capital + interés) en el horizonte.
  const eventos = eventosProyeccion(datos, HOY, '2027-03-09').filter((e) => e.tipo === 'tarjeta');
  assert.deepEqual(
    eventos.map((e) => [e.fecha, e.monto]),
    [
      ['2026-12-30', tabla[2].cuota],
      ['2027-01-30', tabla[3].cuota],
      ['2027-02-28', tabla[4].cuota],
    ],
  );
});

test('pago esperado: cuotas de la diferida + mínimo estimado sobre el resto, con interés en cada corte', () => {
  const otra = {
    id: 'x1',
    date: '2026-11-25',
    type: 'expense',
    amount: 400000,
    tarjetaId: 'tj',
    estado: 'confirmado',
  };
  const datos = escenario({
    pagos: [
      ['2026-10-30', tabla[0].cuota],
      ['2026-11-30', tabla[1].cuota],
    ],
    extra: [otra],
  });
  aplicarCausacion(datos, proponerCausacionTodas(datos, { hoy: HOY }));
  const t = datos.tarjetas[0];
  const pagos = pagosEsperadosTarjeta(t, datos, HOY, '2027-02-28');
  assert.equal(pagos[0].monto, tabla[2].cuota + pagoMinimoEstimado(400000, 30));
  // El resto causa interés: el segundo estimado sale de (resto + interés − pago).
  const i = Math.pow(1.3, 1 / 12) - 1;
  const resto1 = 400000 + Math.round(400000 * i) - pagoMinimoEstimado(400000, 30);
  assert.equal(pagos[1].monto, tabla[3].cuota + pagoMinimoEstimado(resto1, 30));

  // El mínimo del extracto, si existe, manda en el primer límite; uno pagado cuenta 0.
  datos.ciclos = [
    { tarjetaId: 'tj', fechaCorte: '2026-12-15', fechaLimitePago: '2026-12-30', pagoMinimo: 250000 },
  ];
  assert.equal(pagoEsperadoCiclo(t, datos, '2026-12-16').monto, 250000);
  assert.equal(pagoEsperadoCiclo(t, datos, '2026-12-16').fuente, 'extracto');
  datos.ciclos[0].pagado = true;
  assert.equal(pagoEsperadoCiclo(t, datos, '2026-12-16').monto, 0);
});

test('tarjeta sin tasa no lanza RangeError al estimar el pago', () => {
  const datos = escenario();
  datos.tarjetas[0].tasaEA = undefined;
  const p = pagoEsperadoCiclo(datos.tarjetas[0], datos, HOY);
  assert.ok(Number.isFinite(p.monto));
  assert.ok(p.monto > 0);
});

test('"+1 cuota" antes del corte no impide causar el interés de esa cuota', () => {
  const datos = escenario({ hoyCompra: '2026-11-20' });
  const compra = datos.comprasDiferidas[0];
  // 10 de diciembre: el usuario adelanta el pago de la cuota 1, que se factura el 15.
  assert.deepEqual(proponerCausacionTodas(datos, { hoy: '2026-12-10' }), []);
  compra.cuotasPagadas = 1;
  assert.deepEqual(proponerCausacionTodas(datos, { hoy: '2026-12-10' }), []);

  const propuestas = proponerCausacionTodas(datos, { hoy: '2026-12-15' });
  assert.equal(propuestas.length, 1);
  assert.deepEqual(
    propuestas[0].movimientos.map((m) => [m.causacionId, m.amount, m.date]),
    [[claveCausacion('d1', 1), tabla[0].interes, '2026-12-15']],
  );
  aplicarCausacion(datos, propuestas);
  assert.equal(compra.cuotasPagadas, 1);
  assert.equal(compra.cuotasCausadas, 1);
});

test('datos viejos sin cuotasCausadas: se deriva de los intereses causados', () => {
  const datos = escenario();
  const compra = datos.comprasDiferidas[0];
  delete compra.cuotasCausadas;
  // Antes, la causación subía cuotasPagadas; aquí solo existe el interés de la cuota 1.
  compra.cuotasPagadas = 1;
  datos.transactions.push({
    id: 'i1',
    date: '2026-10-15',
    type: 'interes',
    amount: tabla[0].interes,
    tarjetaId: 'tj',
    estado: 'confirmado',
    causacionId: claveCausacion('d1', 1),
    diferidaId: 'd1',
  });
  assert.equal(cuotasCausadasDe(compra, datos.transactions), 1);
  const [p] = proponerCausacionTodas(datos, { hoy: HOY });
  assert.deepEqual(
    p.movimientos.map((m) => m.causacionId),
    [claveCausacion('d1', 2)],
  );
  assert.equal(cuotasCausadasDe({ ...compra, cuotasCausadas: '3' }, []), 3);
});

test('borrar la compra no deja intereses huérfanos y deshacer los restaura', () => {
  const datos = escenario();
  aplicarCausacion(datos, proponerCausacionTodas(datos, { hoy: HOY }));
  const t = datos.tarjetas[0];
  const saldoAntes = saldoTarjeta(t, datos.transactions);
  const totalAntes = datos.transactions.length;
  assert.equal(datos.transactions.filter((x) => x.diferidaId === 'd1').length, 2);

  // Lo mismo que hace "Eliminar" en el historial.
  const movimiento = datos.transactions.find((x) => x.id === 'm1');
  const eliminadosTx = [structuredClone(movimiento)];
  const quitado = quitarDiferidasDe(datos, 'm1');
  const eliminadasDif = quitado.diferidas.map((c) => structuredClone(c));
  eliminadosTx.push(...quitado.intereses.map((x) => structuredClone(x)));
  datos.transactions = datos.transactions.filter((x) => x.id !== 'm1');

  const ids = new Set(datos.comprasDiferidas.map((c) => c.id));
  assert.equal(datos.transactions.filter((x) => x.diferidaId && !ids.has(x.diferidaId)).length, 0);
  assert.equal(saldoTarjeta(t, datos.transactions), 0);

  // Deshacer.
  for (const tx of eliminadosTx)
    if (!datos.transactions.some((x) => x.id === tx.id)) datos.transactions.push(tx);
  for (const d of eliminadasDif) datos.comprasDiferidas.push(d);
  assert.equal(datos.transactions.length, totalAntes);
  assert.equal(saldoTarjeta(t, datos.transactions), saldoAntes);
  assert.deepEqual(proponerCausacionTodas(datos, { hoy: HOY }), []);

  // Un movimiento sin diferida no quita nada.
  assert.deepEqual(quitarDiferidasDe(datos, 'g1'), { diferidas: [], intereses: [] });
});

test('descartar la compra también elimina sus intereses', () => {
  const datos = escenario();
  aplicarCausacion(datos, proponerCausacionTodas(datos, { hoy: HOY }));
  descartar(datos, 'm1');
  assert.equal(datos.comprasDiferidas.length, 0);
  assert.equal(datos.transactions.filter((x) => x.diferidaId).length, 0);
  assert.equal(saldoTarjeta(datos.tarjetas[0], datos.transactions), 0);
});

test('editar el monto de la compra recalcula los intereses que ya se causaron', () => {
  const datos = escenario();
  aplicarCausacion(datos, proponerCausacionTodas(datos, { hoy: HOY }));
  const causados = datos.transactions.filter((x) => x.diferidaId);
  assert.ok(causados.length > 0);
  const mov = datos.transactions.find((x) => x.id === 'm1');
  mov.amount = 600000;
  sincronizarDiferidas(datos, mov);
  const nueva = amortizacionDiferida(datos.comprasDiferidas[0]).tabla;
  for (const t of causados) {
    const k = Number(t.causacionId.split(':').pop());
    assert.equal(t.amount, nueva[k - 1].interes, `cuota ${k}`);
  }
  // Y no se vuelven a proponer: siguen siendo los mismos movimientos.
  assert.deepEqual(proponerCausacionTodas(datos, { hoy: HOY }), []);
});

test('editar fecha y monto del movimiento sincroniza la diferida', () => {
  const datos = escenario();
  const mov = datos.transactions.find((x) => x.id === 'm1');
  mov.date = '2026-10-20';
  mov.amount = 900000;
  assert.equal(sincronizarDiferidas(datos, mov), 1);
  const c = datos.comprasDiferidas[0];
  assert.equal(c.fechaCompra, '2026-10-20');
  assert.equal(c.mesInicio, '2026-10');
  assert.equal(c.montoOriginal, 900000);
  assert.equal(sincronizarDiferidas(datos, mov), 0);
  // Aun sin sincronizar, la fecha de compra se toma del movimiento.
  mov.date = '2026-10-25';
  assert.equal(fechaDeCompra(c, datos.transactions), '2026-10-25');
  // La primera cuota pasa al corte de noviembre: el 15 de noviembre se causa solo la 1.
  const [p] = proponerCausacionTodas(datos, { hoy: '2026-11-15' });
  assert.equal(p.movimientos.length, 1);
  assert.equal(p.movimientos[0].date, '2026-11-15');
});

test('corte el día 31: en febrero se factura el 28 y el pago esperado lo sigue', () => {
  const t31 = { ...tarjeta, id: 't31', diaCorte: 31, diaLimitePago: 15 };
  const t2 = amortizacionDiferida({ montoOriginal: 600000, nCuotas: 3, tasaEA: 30 }).tabla;
  const mov = {
    id: 'm31',
    date: '2027-01-20',
    type: 'expense',
    amount: 600000,
    tarjetaId: 't31',
    estado: 'confirmado',
    esCuota: true,
    cuotaInfo: { nCuotas: 3 },
  };
  const datos = {
    tarjetas: [t31],
    ciclos: [],
    comprasDiferidas: [],
    transactions: [
      mov,
      {
        id: 'pg',
        date: '2027-02-15',
        type: 'pago_tarjeta',
        amount: t2[0].cuota,
        accountId: 'b',
        tarjetaId: 't31',
        estado: 'confirmado',
      },
    ],
  };
  registrarDiferida(datos, mov, () => 'd31');

  const propuestas = proponerCausacionTodas(datos, { hoy: '2027-02-28' });
  assert.deepEqual(
    propuestas[0].movimientos.map((m) => m.date),
    ['2027-01-31', '2027-02-28'],
  );
  aplicarCausacion(datos, propuestas);
  datos.comprasDiferidas[0].cuotasPagadas = 1;

  assert.deepEqual(cortePorPagar(t31, '2027-03-01'), { corte: '2027-02-28', limitePago: '2027-03-15' });
  const pago = pagoEsperadoCiclo(t31, datos, '2027-03-01');
  assert.equal(pago.corte, '2027-02-28');
  assert.equal(pago.monto, t2[1].cuota);
  // Lo que suma la compra a "Debes hoy" coincide con el saldo de la tarjeta.
  assert.equal(
    estadoDiferida(datos.comprasDiferidas[0], datos.transactions).saldoPendiente,
    saldoTarjeta(t31, datos.transactions),
  );
});

test('el interés real del banco reemplaza a los estimados del mismo corte, sin sumarse', async () => {
  const { cubrirInteresesEstimados } = await import('../../js/domain/causacion.js');
  const { saldoTarjeta } = await import('../../js/domain/tarjetas.js');
  const tarjeta = { id: 'visa', saldoInicial: 0 };
  const estimado = (id, monto) => ({
    id,
    type: 'interes',
    amount: monto,
    date: '2026-11-25',
    tarjetaId: 'visa',
    origen: 'causacion',
    estado: 'confirmado',
    causacionId: `diferida:${id}:1`,
  });
  const real = {
    id: 'r',
    type: 'interes',
    amount: 61000,
    date: '2026-11-25',
    tarjetaId: 'visa',
    origen: 'importacion',
    estado: 'confirmado',
  };
  const datos = { transactions: [estimado('e1', 30000), estimado('e2', 28000), real] };
  cubrirInteresesEstimados(datos);
  assert.equal(saldoTarjeta(tarjeta, datos.transactions), 61000, 'solo el cobro real');
  // Si el cobro real se descarta, los estimados vuelven a contar.
  real.estado = 'descartado';
  cubrirInteresesEstimados(datos);
  assert.equal(saldoTarjeta(tarjeta, datos.transactions), 58000);
});
