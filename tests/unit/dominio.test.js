import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aEntero,
  sumar,
  formatear,
  formatearConSigno,
  prorratear,
  interpretarMonto,
  mediana,
} from '../../js/domain/money.js';
import { mediana as medianaAlertas } from '../../js/domain/alertas.js';
import { mediana as medianaPresupuesto } from '../../js/domain/presupuesto.js';
import {
  diaBogota,
  horaBogota,
  instanteBogota,
  isoBogota,
  esDiaValido,
  diasEntre,
  sumarDias,
  sumarMeses,
  ultimoDiaMes,
  diaDelMes,
  interpretarFecha,
  interpretarHora,
} from '../../js/domain/fechas.js';
import { normalizarComercio } from '../../js/domain/categorias.js';
import {
  saldoCuenta,
  efectoEnCuenta,
  efectoEnTarjeta,
  estadisticasMes,
  tipoCanonico,
} from '../../js/domain/movimientos.js';
import {
  tasaMensual,
  saldoTarjeta,
  cupoDisponible,
  utilizacion,
  proximasFechas,
  amortizacion,
  estadoDiferida,
  pagoMinimoEstimado,
  costoPagoMinimo,
  alertasTarjeta,
  cicloVigente,
  actualizarCiclos,
  sincronizarCiclos,
} from '../../js/domain/tarjetas.js';
import {
  simular,
  compararEstrategias,
  flujoCaja,
  pagarVsCdt,
  proyeccionCdt,
} from '../../js/domain/deudas.js';
import {
  avancePresupuestos,
  detectarRecurrentes,
  patrimonio,
  efectivoDelMes,
} from '../../js/domain/presupuesto.js';

test('money: redondeo y formato', () => {
  assert.equal(aEntero(10.5), 11);
  assert.equal(aEntero(-10.5), -11);
  assert.equal(aEntero('abc'), 0);
  assert.equal(aEntero('1500'), 1500);
  assert.equal(aEntero(-0.2), 0);
  assert.equal(sumar([0.1, 0.2, 1]), 1);
  assert.equal(formatear(1234567), '$1.234.567');
  assert.equal(formatear(-1234), '-$1.234');
  assert.equal(formatear(0), '$0');
  assert.equal(formatear(999), '$999');
});

test('money: el prorrateo suma exactamente el total', () => {
  assert.deepEqual(prorratear(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(prorratear(10, [3, 7]), [3, 7]);
  assert.deepEqual(prorratear(0, [1, 2]), [0, 0]);
  assert.deepEqual(prorratear(5, []), []);
  assert.throws(() => prorratear(5, [0, 0]), RangeError);
  for (const total of [1, 7, 1000001]) {
    assert.equal(
      prorratear(total, [0.3, 0.3, 0.4]).reduce((a, b) => a + b),
      total,
    );
  }
});

test('money: montos de banco en ambos estilos', () => {
  const casos = {
    '$1,550,555.00': 1550555,
    '$29,000.00': 29000,
    '$116,500': 116500,
    '30,000.00': 30000,
    '$1.234.567': 1234567,
    '1.234.567,89': 1234568,
    '$5,500': 5500,
    'COP 19000': 19000,
    '1500,50': 1501,
    1500.5: 1501,
    '1.500': 1500,
    '1,500': 1500,
    '$ 75.500': 75500,
  };
  for (const [texto, esperado] of Object.entries(casos))
    assert.equal(interpretarMonto(texto), esperado, texto);
  assert.equal(interpretarMonto('$1.234.567,89.'), 1234568, 'punto final de oración');
  assert.equal(interpretarMonto('$1,234.567'), 1234567, 'tres dígitos finales son miles');
  assert.equal(interpretarMonto(null), null);
  assert.equal(interpretarMonto('sin monto'), null);
});

test('fechas: zona Bogotá', () => {
  const i = '2026-11-07T03:30:00Z'; // 22:30 del 6 en Bogotá
  assert.equal(diaBogota(i), '2026-11-06');
  assert.equal(horaBogota(i), '22:30');
  assert.equal(isoBogota(i), '2026-11-06T22:30:00-05:00');
  assert.equal(instanteBogota('2026-11-06', '22:30'), Date.parse(i));
  assert.equal(instanteBogota('2026-11-06'), Date.parse('2026-11-06T12:00:00-05:00'));
});

test('fechas: aritmética de calendario', () => {
  assert.equal(esDiaValido(2026, 2, 29), false);
  assert.equal(esDiaValido(2028, 2, 29), true);
  assert.equal(diasEntre('2026-12-31', '2027-01-01'), 1);
  assert.equal(sumarDias('2026-02-28', 1), '2026-03-01');
  assert.equal(sumarMeses('2026-11', 2), '2027-01');
  assert.equal(sumarMeses('2026-01', -1), '2025-12');
  assert.equal(ultimoDiaMes('2028-02'), 29);
  assert.equal(diaDelMes('2026-02', 31), '2026-02-28');
});

test('fechas: interpretar mensajes', () => {
  const ref = new Date('2027-01-02T12:00:00-05:00');
  assert.equal(interpretarFecha('31/12', ref), '2026-12-31');
  assert.equal(interpretarFecha('01/01', ref), '2027-01-01');
  assert.equal(interpretarFecha('05/11/26', ref), '2026-11-05');
  assert.equal(interpretarFecha('05-11-2026', ref), '2026-11-05');
  assert.equal(interpretarFecha('31/02/2026', ref), null);
  assert.equal(interpretarFecha('sin fecha', ref), null);
  assert.equal(interpretarHora('07:02:40'), '07:02');
  assert.equal(interpretarHora('2:15 pm'), '14:15');
  assert.equal(interpretarHora('12:05 a.m.'), '00:05');
  assert.equal(interpretarHora('25:00'), null);
  assert.equal(interpretarHora(null), null);
});

test('comercio normalizado', () => {
  assert.equal(normalizarComercio('  Éxito  Calle-80 S.A.S '), 'EXITO CALLE 80');
  assert.equal(normalizarComercio('COMUNICACION CELULAR COMCEL S'), 'COMUNICACION CELULAR COMCEL');
  assert.equal(normalizarComercio(null), '');
  // Idempotente: lo que guarda una regla vuelve a dar lo mismo al normalizarlo otra vez.
  for (const nombre of ['X SA SAS', 'Rappi S.A.', 'Juan Valdez Ltda.', 'SAS', 'ALMACENES S A S LTDA']) {
    const una = normalizarComercio(nombre);
    assert.equal(normalizarComercio(una), una, nombre);
  }
  assert.equal(normalizarComercio('X SA SAS'), 'X');
  assert.equal(normalizarComercio('SAS'), 'SAS', 'un nombre que es solo la sigla no queda vacío');
});

const tx = (o) => ({ id: 'x', date: '2026-11-05', amount: 1000, estado: 'confirmado', ...o });

test('contabilidad: la compra con tarjeta es gasto y deuda; el pago no es gasto', () => {
  const lista = [
    tx({ type: 'income', amount: 5000000, accountId: 'a', category: 'Salario' }),
    tx({ type: 'expense', amount: 200000, tarjetaId: 'c', category: 'Alimentación' }),
    tx({ type: 'pago_tarjeta', amount: 150000, accountId: 'a', tarjetaId: 'c' }),
    tx({ type: 'interes', amount: 3000, tarjetaId: 'c', category: 'Deudas' }),
  ];
  const s = estadisticasMes(lista, '2026-11');
  assert.equal(s.income, 5000000);
  assert.equal(s.expense, 203000, 'el pago de tarjeta no suma al gasto');
  assert.equal(s.byCategory['Alimentación'], 200000);
  assert.equal(
    saldoCuenta({ id: 'a', startBalance: 100 }, lista),
    100 + 5000000 - 150000,
    'la compra con tarjeta no toca la cuenta',
  );
  assert.equal(saldoTarjeta({ id: 'c', saldoInicial: 10000 }, lista), 10000 + 200000 - 150000 + 3000);
});

test('contabilidad: pendientes y descartados no afectan nada', () => {
  const lista = [
    tx({ type: 'expense', accountId: 'a', tarjetaId: 'c', estado: 'pendiente_revision' }),
    tx({ type: 'income', accountId: 'a', estado: 'descartado' }),
  ];
  assert.equal(saldoCuenta({ id: 'a', startBalance: 0 }, lista), 0);
  assert.equal(saldoTarjeta({ id: 'c' }, lista), 0);
  assert.equal(estadisticasMes(lista, '2026-11').expense, 0);
  assert.equal(estadisticasMes(lista, '2026-11').count, 0);
});

test('contabilidad: tipos heredados y nuevos sobre cuentas', () => {
  const e = (o, id = 'a') => efectoEnCuenta(tx(o), id);
  assert.equal(e({ type: 'withdraw_in', accountId: 'a' }), 1000);
  assert.equal(e({ type: 'transfer_out', accountId: 'a' }), -1000);
  assert.equal(e({ type: 'transfer_in', targetType: 'goal' }), 0);
  assert.equal(e({ type: 'avance', accountId: 'a', tarjetaId: 'c' }), 1000);
  assert.equal(e({ type: 'transferencia', accountId: 'a', cuentaDestinoId: 'b' }), -1000);
  assert.equal(e({ type: 'transferencia', accountId: 'a', cuentaDestinoId: 'b' }, 'b'), 1000);
  assert.equal(e({ type: 'cuota_manejo', accountId: 'a' }), -1000);
  assert.equal(e({ type: 'cuota_manejo', accountId: 'a', tarjetaId: 'c' }), 0);
  assert.equal(e({ type: 'otro', accountId: 'a' }), 0);
  assert.equal(efectoEnTarjeta(tx({ type: 'avance', tarjetaId: 'c' }), 'c'), 1000);
  assert.equal(efectoEnTarjeta(tx({ type: 'income', tarjetaId: 'c' }), 'c'), 0);
  assert.equal(tipoCanonico('expense'), 'gasto');
  assert.equal(tipoCanonico('raro'), 'raro');
  assert.equal(estadisticasMes([tx({ type: 'expense' })], '2026-11').byCategory.Otros, 1000);
  assert.equal(
    estadisticasMes([tx({ type: 'income', amount: 100 }), tx({ type: 'expense', amount: 25 })], '2026-11')
      .savingsRate,
    75,
  );
});

test('tarjetas: tasa, cupo y semáforo en los límites', () => {
  assert.ok(Math.abs(tasaMensual(26.82) - 0.02) < 0.00002);
  assert.equal(tasaMensual(0), 0);
  assert.throws(() => tasaMensual('x'), RangeError);
  const t = { cupoTotal: 1000 };
  assert.equal(cupoDisponible(t, 400), 600);
  assert.equal(cupoDisponible(t, 1500), 0);
  assert.deepEqual(utilizacion(t, 300), { porcentaje: 30, color: 'verde' });
  assert.deepEqual(utilizacion(t, 310), { porcentaje: 31, color: 'ambar' });
  assert.deepEqual(utilizacion(t, 600), { porcentaje: 60, color: 'ambar' });
  assert.deepEqual(utilizacion(t, 610), { porcentaje: 61, color: 'rojo' });
  assert.deepEqual(utilizacion({ cupoTotal: 0 }, 100), { porcentaje: 0, color: 'verde' });
});

test('tarjetas: próximas fechas', () => {
  const t = { diaCorte: 15, diaLimitePago: 30 };
  assert.deepEqual(proximasFechas(t, '2026-11-10'), { corte: '2026-11-15', limitePago: '2026-11-30' });
  assert.deepEqual(proximasFechas(t, '2026-11-20'), { corte: '2026-12-15', limitePago: '2026-11-30' });
  const u = { diaCorte: 25, diaLimitePago: 10 };
  assert.deepEqual(proximasFechas(u, '2026-11-05'), { corte: '2026-11-25', limitePago: '2026-11-10' });
  assert.deepEqual(proximasFechas(u, '2026-11-12'), { corte: '2026-11-25', limitePago: '2026-12-10' });
  assert.equal(proximasFechas({ diaCorte: 31, diaLimitePago: 15 }, '2026-02-10').corte, '2026-02-28');
});

test('amortización: valor de referencia y cuadre', () => {
  // 1.000.000 a 12 cuotas, 26,82 % EA ≈ 2 % m.v.: cuota francesa ≈ 94.560.
  const r = amortizacion(1000000, 12, 26.82);
  assert.ok(Math.abs(r.valorCuota - 94560) < 30, `cuota ${r.valorCuota}`);
  assert.equal(r.tabla.length, 12);
  assert.equal(r.tabla.at(-1).saldo, 0);
  assert.equal(
    r.tabla.reduce((s, f) => s + f.capital, 0),
    1000000,
  );
  assert.equal(
    r.tabla.reduce((s, f) => s + f.interes, 0),
    r.totalIntereses,
  );
  for (const f of r.tabla) assert.equal(f.cuota, f.capital + f.interes);
});

test('amortización: una cuota, sin interés y entradas inválidas', () => {
  const una = amortizacion(100000, 1, 26.82);
  assert.equal(una.tabla[0].capital, 100000);
  const sin = amortizacion(100, 3, 0);
  assert.deepEqual(
    sin.tabla.map((f) => f.capital),
    [34, 34, 32],
  );
  assert.equal(sin.totalIntereses, 0);
  assert.throws(() => amortizacion(0, 3, 10), RangeError);
  assert.throws(() => amortizacion(100, 0, 10), RangeError);
  assert.throws(() => amortizacion(100, 1.5, 10), RangeError);
});

test('compra diferida: estado', () => {
  const c = { montoOriginal: 1200, nCuotas: 3, tasaEA: 0, cuotasPagadas: 1 };
  assert.deepEqual(estadoDiferida({ ...c, cuotasPagadas: 0 }).saldoPendiente, 1200);
  const e = estadoDiferida(c);
  assert.equal(e.saldoPendiente, 800);
  assert.equal(e.restantes, 2);
  assert.equal(e.proximaCuota.n, 2);
  assert.equal(estadoDiferida({ ...c, cuotasPagadas: 3 }).proximaCuota, null);
});

test('pago mínimo: estimación, costo y deuda no liquidable', () => {
  assert.equal(pagoMinimoEstimado(0, 26.82), 0);
  assert.equal(pagoMinimoEstimado(1000000, 26.82), Math.round(50000 + 1000000 * tasaMensual(26.82)));
  assert.equal(pagoMinimoEstimado(10000, 0), 10000, 'el piso no supera la deuda');
  const c = costoPagoMinimo(1000000, 26.82);
  assert.equal(c.liquidable, true);
  assert.ok(c.meses > 12 && c.intereses > 0);
  assert.equal(costoPagoMinimo(0, 26.82).meses, 0);
  const nunca = costoPagoMinimo(10000000, 300, { porcentaje: 0, piso: 1000 });
  assert.equal(nunca.liquidable, false);
});

test('ciclo vigente: por fecha, no por orden de registro', () => {
  const c = [
    { tarjetaId: 'x', fechaCorte: '2026-03-15' },
    { tarjetaId: 'x', fechaCorte: '2026-02-15' },
    { tarjetaId: 'x', fechaCorte: '2026-12-15' },
    { tarjetaId: 'y', fechaCorte: '2026-04-15' },
  ];
  assert.equal(cicloVigente(c, 'x', '2026-11-01').fechaCorte, '2026-03-15');
  assert.equal(cicloVigente(c, 'z', '2026-11-01'), null);
  const pagos = [
    { type: 'pago_tarjeta', tarjetaId: 'x', amount: 60, date: '2026-03-20', estado: 'confirmado' },
    { type: 'pago_tarjeta', tarjetaId: 'x', amount: 500, date: '2026-03-20', estado: 'pendiente_revision' },
  ];
  const [a, b] = actualizarCiclos(
    [
      { tarjetaId: 'x', fechaCorte: '2026-03-15', pagoMinimo: 50 },
      { tarjetaId: 'x', fechaCorte: '2026-03-15', pagoMinimo: 100 },
    ],
    pagos,
    'x',
  );
  assert.equal(a.pagado, true);
  assert.equal(b.pagado, undefined);
  assert.deepEqual(actualizarCiclos([{ tarjetaId: 'y', pagado: false }], pagos, 'x'), [
    { tarjetaId: 'y', pagado: false },
  ]);
});

test('alertas de tarjeta: 7, 3 y 1 día', () => {
  const t = { alias: 'Visa', diaCorte: 15, diaLimitePago: 30, cupoTotal: 1000, cuotaManejo: 20000 };
  const de = (hoy, saldo = 100, extra) => alertasTarjeta(t, saldo, { hoy, ...extra });
  assert.ok(de('2026-11-23').some((a) => a.tipo === 'limite_pago' && a.dias === 7 && a.nivel === 'aviso'));
  assert.ok(de('2026-11-27').some((a) => a.tipo === 'limite_pago' && a.dias === 3));
  assert.ok(de('2026-11-29').some((a) => a.tipo === 'limite_pago' && a.nivel === 'urgente'));
  assert.ok(de('2026-11-30').some((a) => a.mensaje.includes('hoy es el límite')));
  assert.ok(!de('2026-11-24').some((a) => a.tipo === 'limite_pago'));
  assert.ok(!de('2026-11-23', 0).some((a) => a.tipo === 'limite_pago'), 'sin deuda no se alerta el pago');
  assert.ok(de('2026-11-13').some((a) => a.tipo === 'corte' && a.dias === 2));
  assert.ok(de('2026-11-13').some((a) => a.tipo === 'cuota_manejo'));
  assert.ok(
    !de('2026-11-29', 100, { cicloActual: { pagado: true, fechaLimitePago: '2026-11-30' } }).some(
      (a) => a.tipo === 'limite_pago',
    ),
    'ciclo ya pagado',
  );
  assert.ok(de('2026-11-02', 700).some((a) => a.tipo === 'utilizacion'));
  assert.ok(
    de('2026-11-02', 100, { cicloActual: { pagado: false, fechaLimitePago: '2026-11-01' } }).some(
      (a) => a.tipo === 'minimo_no_cubierto',
    ),
  );
  assert.ok(
    alertasTarjeta({ ultimos4: '1234', diaCorte: 15, diaLimitePago: 30 }, 100, {
      hoy: '2026-11-13',
    })[0].mensaje.includes('*1234'),
  );
});

const D = [
  { id: 'a', saldo: 1000000, tasaEA: 30, pagoMinimo: 50000 },
  { id: 'b', saldo: 300000, tasaEA: 15, pagoMinimo: 20000 },
];

test('simulador: avalancha nunca paga más intereses que bola de nieve', () => {
  const r = compararEstrategias(D, 200000, '2026-11');
  assert.ok(r.avalancha.intereses <= r.bola_de_nieve.intereses);
  assert.ok(r.avalancha.meses > 0);
  assert.equal(r.avalancha.serie.at(-1), 0);
  assert.equal(r.avalancha.interesesAhorrados, r.soloMinimos.intereses - r.avalancha.intereses);
  assert.ok(r.avalancha.interesesAhorrados > 0);
});

test('simulador: caso calculable a mano', () => {
  // Sin interés: 1.000 con 100/mes → 10 meses, libre en 2027-09.
  const r = simular([{ id: 'x', saldo: 1000, tasaEA: 0, pagoMinimo: 10 }], {
    estrategia: 'avalancha',
    presupuesto: 100,
    mesInicio: '2026-11',
  });
  assert.equal(r.meses, 10);
  assert.equal(r.intereses, 0);
  assert.equal(r.fechaLibertad, '2027-09');
  assert.equal(r.serie.length, 11);
});

test('simulador: el orden de prioridad cambia a quién paga', () => {
  const dos = [
    { id: 'cara', saldo: 500, tasaEA: 0, pagoMinimo: 0 },
    { id: 'pequena', saldo: 100, tasaEA: 0, pagoMinimo: 0 },
  ];
  assert.equal(
    simular(dos, { estrategia: 'bola_de_nieve', presupuesto: 600, mesInicio: '2026-01' }).meses,
    1,
  );
  assert.throws(
    () => simular(dos, { estrategia: 'magia', presupuesto: 100, mesInicio: '2026-01' }),
    RangeError,
  );
});

test('simulador: casos no factibles y sin deudas', () => {
  const cero = simular([], { estrategia: 'avalancha', presupuesto: 1, mesInicio: '2026-11' });
  assert.deepEqual([cero.factible, cero.meses, cero.fechaLibertad], [true, 0, '2026-11']);
  const poco = simular(D, { estrategia: 'avalancha', presupuesto: 10, mesInicio: '2026-11' });
  assert.equal(poco.factible, false);
  assert.match(poco.motivo, /mínimos/);
  const eterno = simular([{ id: 'x', saldo: 1000000, tasaEA: 100, pagoMinimo: 1000 }], {
    estrategia: 'avalancha',
    presupuesto: 1000,
    mesInicio: '2026-11',
  });
  assert.equal(eterno.factible, false);
  assert.match(eterno.motivo, /intereses/);
  assert.equal(
    compararEstrategias([{ id: 'x', saldo: 1000000, tasaEA: 100, pagoMinimo: 1000 }], 500000, '2026-11')
      .avalancha.interesesAhorrados,
    null,
  );
});

test('simulador: la base de solo mínimos no reinvierte ni cuenta deudas saldadas', () => {
  const lista = [
    { id: 'z', saldo: 0, tasaEA: 25, pagoMinimo: 200000 },
    { id: 'a', saldo: 1000000, tasaEA: 30, pagoMinimo: 100000 },
    { id: 'b', saldo: 100000, tasaEA: 15, pagoMinimo: 50000 },
  ];
  const r = compararEstrategias(lista, 150000, '2026-11');
  assert.ok(r.avalancha.interesesAhorrados >= 0);
  assert.ok(r.bola_de_nieve.interesesAhorrados >= 0);
  assert.ok(r.soloMinimos.meses > r.bola_de_nieve.meses, 'sin reinvertir tarda más');
});

test('flujo de caja: cuotas y recurrentes', () => {
  const f = flujoCaja({
    mesInicio: '2026-11',
    meses: 3,
    ingresoMensual: 1000,
    recurrentes: [{ monto: 100 }],
    diferidas: [{ montoOriginal: 200, nCuotas: 2, tasaEA: 0, cuotasPagadas: 0 }],
  });
  assert.deepEqual(
    f.map((x) => x.cuotas),
    [100, 100, 0],
  );
  assert.deepEqual(
    f.map((x) => x.neto),
    [800, 800, 900],
  );
  assert.equal(f[2].mes, '2027-01');
  assert.equal(flujoCaja({ mesInicio: '2026-11' }).length, 12);
});

test('compromisos por mes: las cuotas que faltan parten de las facturadas, no de "+1 cuota"', () => {
  const compra = { montoOriginal: 300, nCuotas: 3, tasaEA: 0, cuotasPagadas: 2, cuotasCausadas: 1 };
  const f = flujoCaja({ mesInicio: '2026-11', meses: 3, diferidas: [compra] });
  assert.deepEqual(
    f.map((x) => x.cuotas),
    [100, 100, 0],
  );
});

test('comparador tarjeta vs CDT', () => {
  const r = pagarVsCdt({ monto: 1000000, tasaTarjetaEA: 25, tasaCdtEA: 10, meses: 12 });
  assert.equal(r.interesEvitado, 250000);
  assert.equal(r.rendimientoCdt, 96000);
  assert.equal(r.diferencia, 154000);
});

test('presupuesto: alertas 80 % y 100 %', () => {
  const lista = [
    tx({ type: 'expense', category: 'A', amount: 79 }),
    tx({ type: 'expense', category: 'B', amount: 80 }),
    tx({ type: 'expense', category: 'C', amount: 100 }),
  ];
  const a = avancePresupuestos(
    [
      { categoria: 'A', limite: 100 },
      { categoria: 'B', limite: 100 },
      { categoria: 'C', limite: 100 },
      { categoria: 'D', limite: 0 },
    ],
    lista,
    '2026-11',
  );
  assert.deepEqual(
    a.map((x) => x.nivel),
    ['ok', 'alerta', 'excedido', 'ok'],
  );
});

test('recurrentes: detección', () => {
  const gen = (comercio, montos) =>
    montos.map((amount, i) => tx({ type: 'expense', comercio, amount, date: `2026-0${i + 1}-10` }));
  const lista = [
    ...gen('NETFLIX', [30000, 30000, 31000]),
    ...gen('EXITO', [20000, 200000, 50000]),
    ...gen('UBER', [10000, 10000]),
  ];
  lista.push(
    tx({ type: 'expense', comercio: 'SPOTIFY', amount: 1, date: '2026-01-01' }),
    tx({ type: 'expense', comercio: 'SPOTIFY', amount: 1, date: '2026-03-01' }),
    tx({ type: 'expense', comercio: 'SPOTIFY', amount: 1, date: '2026-05-01' }),
  );
  lista.push(
    tx({ type: 'expense', amount: 5, date: '2026-01-01' }),
    tx({ type: 'expense', comercio: 'NETFLIX', amount: 99999, date: '2026-11-01' }),
  );
  const r = detectarRecurrentes(lista, '2026-11');
  assert.deepEqual(
    r.map((x) => x.comercio),
    ['NETFLIX'],
  );
  assert.equal(r[0].costoAnual, 30000 * 12);
});

test('patrimonio: la tarjeta suma al pasivo', () => {
  const datos = {
    accounts: [{ id: 'a', startBalance: 1000 }],
    pockets: [{ id: 'p', startBalance: 50 }],
    goals: [{ id: 'g', contributions: [{ amount: 10 }] }],
    investments: [{ id: 'i', amount: 500 }],
    tarjetas: [
      { id: 'c', saldoInicial: 300 },
      { id: 'z', saldoInicial: 999, estado: 'cerrada' },
    ],
    deudas: [{ saldo: 100 }],
    transactions: [
      tx({ type: 'transfer_in', targetType: 'pocket', targetId: 'p', amount: 5 }),
      tx({ type: 'withdraw_out', targetType: 'goal', targetId: 'g', amount: 2 }),
    ],
  };
  const p = patrimonio(datos);
  assert.equal(p.activos, 1000 + 55 + 8 + 500);
  // La tarjeta cerrada que aún debe sigue en el pasivo (ver docs/DECISIONES.md).
  assert.equal(p.pasivos, 400 + 999);
  assert.equal(p.neto, 1563 - 1399);
  assert.equal(
    patrimonio({ accounts: [], pockets: [], goals: [], investments: [], transactions: [] }).pasivos,
    0,
  );
});

test('CDT: el neto descuenta la retención del 4 % solo sobre el rendimiento', () => {
  // $10.000.000 al 10 % EA por 365 días: rinde $1.000.000, retención $40.000.
  const p = proyeccionCdt({ monto: 10000000, tasaEA: 10, dias: 365 });
  assert.deepEqual(p, { bruto: 11000000, rendimiento: 1000000, retencion: 40000, neto: 10960000 });
  assert.equal(proyeccionCdt({ monto: 1000000, tasaEA: 10, dias: 0 }).neto, 1000000);
  assert.equal(proyeccionCdt({ monto: 1000000, tasaEA: 12, dias: 180, retencion: 0 }).retencion, 0);
});

test('efectivo del mes: retiros frente a gastos en efectivo', () => {
  const datos = {
    accounts: [
      { id: 'b', tipo: 'ahorros' },
      { id: 'e', tipo: 'efectivo' },
    ],
    transactions: [
      { type: 'transferencia', accountId: 'b', cuentaDestinoId: 'e', amount: 150000, date: '2026-10-28' },
      {
        type: 'transferencia',
        accountId: 'b',
        cuentaDestinoId: 'e',
        amount: 50000,
        date: '2026-10-29',
        estado: 'pendiente_revision',
      },
      { type: 'transferencia', accountId: 'b', cuentaDestinoId: 'e', amount: 70000, date: '2026-09-30' },
      { type: 'expense', accountId: 'e', amount: 40000, date: '2026-10-29' },
      { type: 'expense', accountId: 'b', amount: 99000, date: '2026-10-29' },
    ],
  };
  assert.deepEqual(efectivoDelMes(datos, '2026-10'), {
    retirado: 150000,
    gastado: 40000,
    sinRastrear: 110000,
  });
  datos.transactions.push({ type: 'expense', accountId: 'e', amount: 200000, date: '2026-10-30' });
  assert.equal(efectivoDelMes(datos, '2026-10').sinRastrear, 0);
});

test('ciclos: el estado pagado se recalcula en ambos sentidos y para todas las tarjetas', () => {
  const ciclo = { tarjetaId: 'v', fechaCorte: '2026-11-12', pagoMinimo: 100000, pagado: false };
  const pago = {
    type: 'pago_tarjeta',
    tarjetaId: 'v',
    amount: 168861,
    date: '2026-11-12',
    estado: 'confirmado',
  };
  // Pago registrado antes que el extracto (o llegado por mensaje del banco): igual cuenta.
  const d = { tarjetas: [{ id: 'v' }, { id: 'm' }], ciclos: [ciclo], transactions: [pago] };
  sincronizarCiclos(d);
  assert.equal(d.ciclos[0].pagado, true);
  // Si el pago se borra o se descarta, el ciclo vuelve a estar pendiente y su alerta regresa.
  d.transactions = [{ ...pago, estado: 'descartado' }];
  sincronizarCiclos(d);
  assert.equal(d.ciclos[0].pagado, false);
  // Un pago anterior al corte no paga ese extracto.
  d.transactions = [{ ...pago, date: '2026-11-11' }];
  assert.equal(sincronizarCiclos(d).ciclos[0].pagado, false);
  assert.deepEqual(sincronizarCiclos({ tarjetas: [], transactions: [] }).ciclos, []);
});

test('formatearConSigno: signo explícito sin depender del color', () => {
  assert.equal(formatearConSigno(1500), '+$1.500');
  assert.equal(formatearConSigno(-1234567), '−$1.234.567');
  assert.equal(formatearConSigno(0), '$0');
  assert.equal(formatearConSigno('abc'), '$0');
});

test('mediana única: exacta por defecto y redondeada al peso con redondear', () => {
  assert.equal(mediana([]), 0);
  assert.equal(mediana([], { redondear: true }), 0);
  assert.equal(mediana([5, 1, 3]), 3);
  assert.equal(mediana([4, 1, 3, 2]), 2.5);
  assert.equal(mediana([4, 1, 3, 2], { redondear: true }), 3);
  assert.equal(mediana([1000, 1001], { redondear: true }), 1001);
  const entrada = [3, 1, 2, 4];
  mediana(entrada);
  assert.deepEqual(entrada, [3, 1, 2, 4], 'no ordena la lista original');
  // Cada llamador conserva su comportamiento: alertas exacta (MAD), presupuesto en pesos enteros.
  assert.equal(medianaAlertas, mediana);
  assert.equal(medianaAlertas([4, 1, 3, 2]), 2.5);
  assert.equal(medianaPresupuesto([4, 1, 3, 2]), 3);
});

test('C7: cuotas marcadas como pagadas que aún no se facturan se detectan', async () => {
  const { cuotasAdelantadas } = await import('../../js/domain/tarjetas.js');
  const compra = {
    id: 'c',
    montoOriginal: 1200000,
    nCuotas: 12,
    tasaEA: 0,
    cuotasPagadas: 5,
    cuotasCausadas: 2,
  };
  assert.equal(cuotasAdelantadas(compra, []), 3);
  assert.equal(cuotasAdelantadas({ ...compra, cuotasPagadas: 2 }, []), 0);
});

test('compromisos por mes: el mes en curso usa el ingreso esperado y los fijos del mes', async () => {
  const { flujoCaja } = await import('../../js/domain/deudas.js');
  const filas = flujoCaja({
    mesInicio: '2026-12',
    meses: 2,
    ingresoMensual: 4000000,
    recurrentes: [{ monto: 1000000 }],
    primerMes: { ingresos: 5200000, recurrentes: 1100000 },
  });
  assert.deepEqual(
    filas.map((f) => [f.mes, f.ingresos, f.recurrentes, f.neto]),
    [
      ['2026-12', 5200000, 1100000, 4100000],
      ['2027-01', 4000000, 1000000, 3000000],
    ],
  );
});

test('fijos y plantillas: un ingreso no va a tarjeta, nunca cuenta y tarjeta a la vez, y se olvida una cuenta borrada', async () => {
  const { validarPlantilla, validarGastoFijo, olvidarMedioDePago } = await import('../../js/domain/fijos.js');
  const ing = validarPlantilla({
    nombre: 'Sueldo',
    tipo: 'income',
    monto: 100,
    tarjetaId: 'c',
    accountId: null,
  });
  assert.equal(ing.tarjetaId, null);
  const g = validarGastoFijo({
    nombre: 'Netflix',
    tipo: 'expense',
    monto: 100,
    diaMes: 5,
    tarjetaId: 'c',
    accountId: 'a',
  });
  assert.deepEqual([g.accountId, g.tarjetaId], [null, 'c']);
  const datos = { gastosFijos: [{ accountId: 'a' }], plantillas: [{ tarjetaId: 'c' }] };
  olvidarMedioDePago(datos, { accountId: 'a' });
  olvidarMedioDePago(datos, { tarjetaId: 'c' });
  assert.equal(datos.gastosFijos[0].accountId, null);
  assert.equal(datos.plantillas[0].tarjetaId, null);
});

test('extracto de tarjeta guardado dos veces: un solo ciclo y un solo interés; con el del banco, ninguno extra', async () => {
  const { guardarExtractoTarjeta } = await import('../../js/domain/tarjetas.js');
  const t = { id: 'c' };
  const datos = { ciclos: [], transactions: [] };
  let n = 0;
  const id = () => `x${++n}`;
  const campos = {
    fechaCorte: '2026-12-25',
    fechaLimitePago: '2027-01-10',
    pagoTotal: 900000,
    pagoMinimo: 90000,
    intereses: 120000,
  };
  guardarExtractoTarjeta(datos, t, campos, id);
  const r = guardarExtractoTarjeta(datos, t, { ...campos, intereses: 110000 }, id);
  assert.equal(r.nuevo, false);
  assert.equal(datos.ciclos.length, 1);
  assert.deepEqual(
    datos.transactions.map((x) => x.amount),
    [110000],
  );
  const conBanco = {
    ciclos: [],
    transactions: [
      {
        id: 'b',
        type: 'interes',
        amount: 120000,
        date: '2026-12-26',
        tarjetaId: 'c',
        estado: 'confirmado',
        fuentes: [{ fuente: 'gmail', rowId: '1' }],
      },
    ],
  };
  guardarExtractoTarjeta(conBanco, t, campos, id);
  assert.equal(conBanco.transactions.length, 1);
});

test('extracto: un pago futuro no lo cubre todavía y un abono parcial baja lo que falta del mínimo', async () => {
  const { sincronizarCiclos, pagoEsperadoCiclo } = await import('../../js/domain/tarjetas.js');
  const tarjeta = {
    id: 'c',
    alias: 'Visa',
    diaCorte: 25,
    diaLimitePago: 11,
    tasaEA: 30,
    saldoInicial: 900000,
  };
  const ciclo = {
    id: 'ci',
    tarjetaId: 'c',
    fechaCorte: '2026-11-25',
    fechaLimitePago: '2026-12-11',
    pagoMinimo: 100000,
    pagoTotal: 900000,
    pagado: false,
  };
  const datos = {
    tarjetas: [tarjeta],
    ciclos: [ciclo],
    accounts: [{ id: 'a', startBalance: 0 }],
    comprasDiferidas: [],
    transactions: [
      {
        id: 'f',
        type: 'pago_tarjeta',
        amount: 100000,
        date: '2026-12-17',
        tarjetaId: 'c',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
  };
  sincronizarCiclos(datos, '2026-12-10');
  assert.equal(datos.ciclos[0].pagado, false);
  datos.transactions = [
    {
      id: 'p',
      type: 'pago_tarjeta',
      amount: 40000,
      date: '2026-12-01',
      tarjetaId: 'c',
      accountId: 'a',
      estado: 'confirmado',
    },
  ];
  sincronizarCiclos(datos, '2026-12-10');
  const e = pagoEsperadoCiclo(tarjeta, datos, '2026-12-10');
  assert.equal(e.fuente, 'extracto');
  assert.equal(e.monto, 60000);
});

test('compromisos por mes: una deuda casi saldada no se repite y una cuota que vence el mes siguiente no cae en este', async () => {
  const { flujoCaja } = await import('../../js/domain/deudas.js');
  const filas = flujoCaja({
    mesInicio: '2027-01',
    meses: 3,
    recurrentes: [{ monto: 50000, meses: 2 }],
    diferidas: [{ montoOriginal: 120000, nCuotas: 2, tasaEA: 0, cuotasCausadas: 0, desfase: 1 }],
  });
  assert.deepEqual(
    filas.map((f) => f.recurrentes),
    [50000, 50000, 0],
  );
  assert.deepEqual(
    filas.map((f) => f.cuotas),
    [0, 60000, 60000],
  );
});

test('recurrentes: una suscripción sin cobros desde hace meses ya no se proyecta; el ritmo ignora lo futuro', async () => {
  const { ritmoCategorias } = await import('../../js/domain/alertas.js');
  const lista = ['01', '02', '03'].map((m) =>
    tx({ type: 'expense', comercio: 'STREAMING', amount: 50000, date: `2026-${m}-10` }),
  );
  assert.deepEqual(detectarRecurrentes(lista, '2026-12'), []);
  assert.equal(detectarRecurrentes(lista, '2026-05').length, 1);
  const hist = [];
  for (const m of ['09', '10', '11'])
    hist.push(tx({ type: 'expense', category: 'Ropa', amount: 100000, date: `2026-${m}-15` }));
  hist.push(tx({ type: 'expense', category: 'Ropa', amount: 80000, date: '2026-12-25' }));
  assert.equal(ritmoCategorias(hist, '2026-12-10').length, 0);
});

test('amortización: un abono que salda el préstamo deja la cuota en cero', async () => {
  const { simularAbonoCapital } = await import('../../js/domain/deudas.js');
  const r = simularAbonoCapital({
    montoInicial: 100000,
    plazoMeses: 2,
    tasaMV: 0,
    cuotasPagadas: 0,
    abonoUnico: 100000,
  });
  assert.equal(r.reducirPlazo.cuotasNuevas, 0);
  assert.equal(r.reducirPlazo.cuotaNueva, 0);
  assert.equal(r.reducirCuota.cuotaNueva, 0);
});

test('extracto: corte y límite propuestos son del mismo ciclo', async () => {
  const { cortePorPagar } = await import('../../js/domain/tarjetas.js');
  const r = cortePorPagar({ diaCorte: 15, diaLimitePago: 12 }, '2026-12-10');
  assert.deepEqual(r, { corte: '2026-11-15', limitePago: '2026-12-12' });
  assert.ok(r.limitePago >= r.corte);
});

test('fijos: dos servicios del mismo comercio en cuentas distintas no se cubren con un solo cobro', async () => {
  const { cobrosDelFijo } = await import('../../js/domain/fijos.js');
  const a = { id: 'fa', nombre: 'Claro', tipo: 'expense', accountId: 'A' };
  const b = { id: 'fb', nombre: 'Claro', tipo: 'expense', accountId: 'B' };
  const tx = [
    {
      id: 'c',
      type: 'expense',
      amount: 60000,
      date: '2026-12-05',
      comercio: 'CLARO',
      accountId: 'A',
      estado: 'confirmado',
    },
  ];
  assert.equal(cobrosDelFijo(tx, a, '2026-12').length, 1);
  assert.equal(cobrosDelFijo(tx, b, '2026-12').length, 0);
});

test('extracto sin pago mínimo no se guarda (saldría pagado sin pagar nada)', async () => {
  const { guardarExtractoTarjeta } = await import('../../js/domain/tarjetas.js');
  assert.throws(
    () =>
      guardarExtractoTarjeta(
        { ciclos: [], transactions: [] },
        { id: 'c' },
        { fechaCorte: '2026-12-15', fechaLimitePago: '2027-01-05', pagoTotal: 1500000, pagoMinimo: 0 },
        () => 'x',
      ),
    /mínimo/,
  );
});

test('atajo de una compra a cuotas con tarjeta conserva las cuotas', async () => {
  const { validarPlantilla, movimientoDesdePlantilla } = await import('../../js/domain/fijos.js');
  const p = validarPlantilla({ nombre: 'Tenis', tipo: 'expense', monto: 300000, tarjetaId: 'v', cuotas: 3 });
  assert.equal(p.cuotas, 3);
  const m = movimientoDesdePlantilla(p, { id: 'm', fecha: '2026-12-10' });
  assert.equal(m.esCuota, true);
  assert.deepEqual(m.cuotaInfo, { nCuotas: 3 });
  assert.equal(
    validarPlantilla({ nombre: 'X', tipo: 'expense', monto: 1, accountId: 'a', cuotas: 3 }).cuotas,
    null,
  );
});

test('compra a cuotas dividida: borrar una parte baja el monto del plan al guardar', async () => {
  const { sincronizarTodasLasDiferidas, montoDeCompra } = await import('../../js/domain/causacion.js');
  const datos = {
    tarjetas: [{ id: 'v', tasaEA: 0 }],
    comprasDiferidas: [
      {
        id: 'd',
        movimientoId: 'm1',
        tarjetaId: 'v',
        nCuotas: 6,
        montoOriginal: 1200000,
        fechaCompra: '2026-12-01',
        mesInicio: '2026-12',
        cuotasPagadas: 0,
      },
    ],
    transactions: [
      {
        id: 'm1',
        type: 'expense',
        amount: 700000,
        date: '2026-12-01',
        tarjetaId: 'v',
        esCuota: true,
        estado: 'confirmado',
      },
      {
        id: 'm2',
        type: 'expense',
        amount: 300000,
        date: '2026-12-01',
        tarjetaId: 'v',
        divididoDe: 'm1',
        estado: 'confirmado',
      },
      {
        id: 'm3',
        type: 'expense',
        amount: 200000,
        date: '2026-12-01',
        tarjetaId: 'v',
        divididoDe: 'm2',
        estado: 'confirmado',
      },
    ],
  };
  assert.equal(montoDeCompra(datos.transactions[0], datos.transactions), 1200000);
  datos.transactions = datos.transactions.filter((t) => t.id !== 'm2' && t.id !== 'm3');
  sincronizarTodasLasDiferidas(datos);
  assert.equal(datos.comprasDiferidas[0].montoOriginal, 700000);
});

test('tarjeta: el mínimo del extracto manda aunque su fecha límite no sea el día configurado', async () => {
  const { pagoEsperadoCiclo } = await import('../../js/domain/tarjetas.js');
  const tarjeta = { id: 'v', diaCorte: 5, diaLimitePago: 20, tasaEA: 0, saldoInicial: 0 };
  const datos = {
    tarjetas: [tarjeta],
    comprasDiferidas: [],
    ciclos: [
      {
        id: 'c',
        tarjetaId: 'v',
        fechaCorte: '2026-12-05',
        fechaLimitePago: '2026-12-21',
        pagoMinimo: 200000,
        pagoTotal: 1000000,
      },
    ],
    transactions: [
      { id: 'g', type: 'expense', amount: 1000000, date: '2026-11-20', tarjetaId: 'v', estado: 'confirmado' },
    ],
  };
  const p = pagoEsperadoCiclo(tarjeta, datos, '2026-12-10');
  assert.equal(p.monto, 200000);
  assert.equal(p.limitePago, '2026-12-21');
  assert.equal(p.fuente, 'extracto');
});

test('compromisos de una deuda: nunca piden más de lo que se debe', async () => {
  const { compromisosDeDeuda, flujoCaja } = await import('../../js/domain/deudas.js');
  const d = { saldo: 40000, cuota: 100000, tasaEA: 0, cuotasRestantes: null, pagadoEn: () => 0 };
  const c = compromisosDeDeuda(d, '2026-12');
  assert.equal(c.esteMes, 40000);
  assert.deepEqual(c.recurrentes, []);
  const d2 = { saldo: 250000, cuota: 100000, tasaEA: 0, cuotasRestantes: null, pagadoEn: () => 0 };
  const c2 = compromisosDeDeuda(d2, '2026-12');
  const filas = flujoCaja({
    mesInicio: '2026-12',
    meses: 4,
    primerMes: { ingresos: 0, recurrentes: c2.esteMes },
    recurrentes: c2.recurrentes,
  });
  assert.deepEqual(
    filas.map((f) => f.recurrentes),
    [100000, 100000, 50000, 0],
  );
});

test('pagando solo el mínimo: si el extracto exige toda la deuda, es un solo mes', async () => {
  const { costoPagoMinimo } = await import('../../js/domain/tarjetas.js');
  assert.equal(costoPagoMinimo(60000, 0, { primerPago: 60000 }).meses, 1);
  assert.ok(costoPagoMinimo(60000, 0).meses > 1);
});

test('presupuesto: $99.600 de $100.000 no supera el límite; un gasto futuro no cuenta en el ritmo', async () => {
  const { avanceConRitmo } = await import('../../js/domain/presupuesto.js');
  const [a] = avancePresupuestos(
    [{ categoria: 'A', limite: 100000 }],
    [tx({ type: 'expense', category: 'A', amount: 99600 })],
    '2026-11',
  );
  assert.equal(a.nivel, 'alerta');
  const [r] = avanceConRitmo(
    [{ categoria: 'A', limite: 300000 }],
    [
      {
        id: 'f',
        type: 'expense',
        category: 'A',
        amount: 200000,
        date: '2026-04-25',
        accountId: 'x',
        estado: 'confirmado',
      },
    ],
    '2026-04-10',
  );
  assert.equal(r.gastado, 0);
});

test('fijos: un solo cobro "Claro" cubre un solo fijo (el de monto más parecido)', async () => {
  const { cobrosDelFijo } = await import('../../js/domain/fijos.js');
  const internet = { id: 'i', nombre: 'Claro', tipo: 'expense', monto: 80000, accountId: 'A' };
  const celular = { id: 'c', nombre: 'Claro', tipo: 'expense', monto: 50000, accountId: 'A' };
  const tx = [
    {
      id: 'x',
      type: 'expense',
      amount: 80000,
      date: '2026-12-05',
      comercio: 'CLARO',
      accountId: 'A',
      estado: 'confirmado',
    },
  ];
  const fijos = [internet, celular];
  assert.equal(cobrosDelFijo(tx, internet, '2026-12', fijos).length, 1);
  assert.equal(cobrosDelFijo(tx, celular, '2026-12', fijos).length, 0);
});

test('fijo dividido: confirmar una parte no esconde la otra', async () => {
  const { fijoYaCobrado } = await import('../../js/domain/fijos.js');
  const datos = {
    gastosFijos: [{ id: 'f', nombre: 'Luz', tipo: 'expense', monto: 120000, accountId: 'A' }],
    transactions: [
      {
        id: 'p1',
        type: 'expense',
        amount: 70000,
        date: '2026-12-05',
        comercio: 'Luz',
        accountId: 'A',
        fijoId: 'f',
        origen: 'fijo',
        estado: 'confirmado',
      },
      {
        id: 'p2',
        type: 'expense',
        amount: 50000,
        date: '2026-12-05',
        comercio: 'Luz',
        accountId: 'A',
        fijoId: 'f',
        origen: 'fijo',
        divididoDe: 'p1',
        estado: 'pendiente_revision',
      },
    ],
  };
  assert.equal(fijoYaCobrado(datos, datos.transactions[1]), false);
});

test('lote: los cobros reales van antes que los fijos previstos', async () => {
  const { ordenLote } = await import('../../js/ui/ingesta.js');
  const datos = {
    transactions: [
      { id: 'f', origen: 'fijo' },
      { id: 'g', origen: 'gmail' },
    ],
  };
  assert.deepEqual(ordenLote(datos, ['f', 'g']), ['g', 'f']);
});

test('duplicar: la copia no hereda el grupo del abono ni el cobro del CDT', async () => {
  const { copiaIndependiente } = await import('../../js/domain/movimientos.js');
  const c = copiaIndependiente(
    {
      id: 'a',
      type: 'pago_deuda',
      amount: 90000,
      pagoId: 'pg',
      cobroCdtId: 'tr',
      fuentes: [{ fuente: 'gmail' }],
    },
    { id: 'b' },
  );
  assert.equal(c.pagoId, undefined);
  assert.equal(c.cobroCdtId, undefined);
  assert.equal(c.id, 'b');
  assert.deepEqual(c.fuentes, []);
});

test('+1 cuota de un préstamo: capital e interés comparten pagoId', async () => {
  const { pagarCuotaPrestamo } = await import('../../js/domain/deudas.js');
  let n = 0;
  const datos = { accounts: [{ id: 'a' }], transactions: [] };
  const prestamo = {
    id: 'p',
    nombre: 'JFK',
    montoInicial: 10000000,
    plazoMeses: 24,
    tasaMV: 2,
    cuotasPagadas: 0,
  };
  pagarCuotaPrestamo(datos, prestamo, { accountId: 'a', fecha: '2026-12-05', nuevoId: () => `x${++n}` });
  const ids = new Set(datos.transactions.map((t) => t.pagoId));
  assert.equal(datos.transactions.length, 2);
  assert.equal(ids.size, 1);
  assert.ok([...ids][0]);
});

test('fijo: un pago con otro texto, mismo monto y cuenta, días antes, ya lo cubre', async () => {
  const { estadoFijoEnMes } = await import('../../js/domain/fijos.js');
  const fijo = {
    id: 'f',
    nombre: 'Arriendo',
    tipo: 'expense',
    monto: 1500000,
    diaMes: 5,
    accountId: 'a',
    activo: true,
  };
  const tx = [
    {
      id: 't',
      type: 'expense',
      amount: 1500000,
      date: '2026-12-03',
      accountId: 'a',
      comercio: 'JUAN PEREZ',
      estado: 'confirmado',
    },
  ];
  assert.equal(estadoFijoEnMes(tx, fijo, '2026-12').registrado, true);
  // Otro monto u otra cuenta no lo cubren.
  assert.equal(estadoFijoEnMes([{ ...tx[0], amount: 1400000 }], fijo, '2026-12').registrado, false);
  assert.equal(estadoFijoEnMes([{ ...tx[0], accountId: 'b' }], fijo, '2026-12').registrado, false);
  assert.equal(estadoFijoEnMes([{ ...tx[0], date: '2026-12-20' }], fijo, '2026-12').registrado, false);
});

function tarjetaConCuotas({ pagado = 0, tasaEA = 0 } = {}) {
  const tarjeta = { id: 'v', diaCorte: 15, diaLimitePago: 30, tasaEA, saldoInicial: 0, estado: 'activa' };
  const transactions = [
    { id: 'g', type: 'expense', amount: 600000, date: '2026-12-01', tarjetaId: 'v', estado: 'confirmado' },
  ];
  if (pagado)
    transactions.push({
      id: 'p',
      type: 'pago_tarjeta',
      amount: pagado,
      date: '2026-12-05',
      tarjetaId: 'v',
      accountId: 'a',
      estado: 'confirmado',
    });
  return {
    tarjeta,
    datos: {
      tarjetas: [tarjeta],
      ciclos: [],
      comprasDiferidas: [
        {
          id: 'd',
          tarjetaId: 'v',
          movimientoId: 'g',
          montoOriginal: 600000,
          nCuotas: 3,
          tasaEA,
          cuotasPagadas: 0,
        },
      ],
      transactions,
    },
  };
}

test('tarjeta pagada en su total: no quedan cuotas por pagar', async () => {
  const { pagosEsperadosTarjeta, minimoTarjeta } = await import('../../js/domain/tarjetas.js');
  const { tarjeta, datos } = tarjetaConCuotas({ pagado: 600000 });
  assert.deepEqual(pagosEsperadosTarjeta(tarjeta, datos, '2026-12-10'), []);
  assert.equal(minimoTarjeta(tarjeta, datos, '2026-12-10'), 0);
});

test('tarjeta con abono mayor que el resto: las cuotas no pasan de lo que se debe', async () => {
  const { pagosEsperadosTarjeta } = await import('../../js/domain/tarjetas.js');
  const { tarjeta, datos } = tarjetaConCuotas({ pagado: 500000 });
  const total = pagosEsperadosTarjeta(tarjeta, datos, '2026-12-10').reduce((s, p) => s + p.monto, 0);
  assert.equal(total, 100000);
});

test('compromisos por mes: las cuotas de tarjeta caen en el mes de su fecha límite, como en Próximos pagos', async () => {
  const { cuotasTarjetasPorMes } = await import('../../js/domain/tarjetas.js');
  const { datos } = tarjetaConCuotas();
  // Corte 15 dic → límite 30 dic: la primera cuota es de diciembre, aunque no se haya causado.
  assert.deepEqual(cuotasTarjetasPorMes(datos, '2026-12-10', 4), [200000, 200000, 200000, 0]);
  const pagada = tarjetaConCuotas({ pagado: 600000 }).datos;
  assert.deepEqual(cuotasTarjetasPorMes(pagada, '2026-12-10', 4), [0, 0, 0, 0]);
});

test('flujo de caja: una compra a cuotas de una tarjeta sin tasa no rompe la estrategia', async () => {
  const { flujoCaja } = await import('../../js/domain/deudas.js');
  const filas = flujoCaja({
    mesInicio: '2026-12',
    meses: 2,
    diferidas: [{ montoOriginal: 600000, nCuotas: 3, tasaEA: undefined }],
  });
  assert.equal(filas[0].cuotas, 200000);
});

test('mínimo de tarjeta: una compra a cuotas antes de su primer corte usa su primera cuota', async () => {
  const { minimoTarjeta } = await import('../../js/domain/tarjetas.js');
  const { tarjeta, datos } = tarjetaConCuotas();
  tarjeta.diaCorte = 25;
  tarjeta.diaLimitePago = 10;
  // Hoy 5 dic: el límite del 10 dic es del corte de noviembre (sin la compra); la cuota vence el 10 ene.
  assert.equal(minimoTarjeta(tarjeta, datos, '2026-12-05'), 200000);
});

test('otras deudas: el mínimo no pasa de lo que falta (carga de deuda y simulador)', async () => {
  const { deudasDelUsuario } = await import('../../js/domain/deudas.js');
  const datos = {
    deudas: [{ id: 'l', nombre: 'Libranza', saldo: 5000000, pagoMinimo: 500000, tasaEA: 0 }],
    transactions: [
      {
        id: 'a',
        type: 'pago_deuda',
        amount: 4900000,
        date: '2026-11-05',
        deudaId: 'l',
        accountId: 'x',
        estado: 'confirmado',
      },
    ],
  };
  const [d] = deudasDelUsuario(datos);
  assert.equal(d.saldo, 100000);
  assert.equal(d.cuota, 100000);
});

test('próximos pagos: la cuota de este mes de un préstamo, vencida y sin pagar, sigue por pagar', async () => {
  const { eventosProyeccion } = await import('../../js/domain/proyeccion.js');
  const datos = {
    accounts: [{ id: 'a', initialBalance: 0 }],
    tarjetas: [],
    transactions: [],
    prestamos: [
      {
        id: 'm',
        nombre: 'Moto',
        montoInicial: 1000000,
        plazoMeses: 2,
        tasaMV: 0,
        cuotasPagadas: 0,
        diaPago: 5,
      },
    ],
  };
  const ev = eventosProyeccion(datos, '2026-12-10', '2027-02-08').filter((e) => e.titulo === 'Moto');
  assert.equal(ev.length, 2);
  assert.equal(ev[0].fecha, '2026-12-10');
  assert.equal(ev[0].vencio, '2026-12-05');
});

test('patrimonio: un movimiento descartado de hace meses no alarga la serie', async () => {
  const { serieNetoMensual } = await import('../../js/domain/patrimonio.js');
  const datos = {
    accounts: [{ id: 'a', initialBalance: 0 }],
    transactions: [
      { id: 'x', type: 'expense', amount: 5000, date: '2026-06-01', accountId: 'a', estado: 'descartado' },
      { id: 'i', type: 'income', amount: 3000000, date: '2026-12-05', accountId: 'a', estado: 'confirmado' },
    ],
  };
  assert.equal(serieNetoMensual(datos, '2026-12', { hoy: '2026-12-10' }).length, 1);
});

test('CDT cobrado: sus tres movimientos se reconocen como parte del cobro', async () => {
  const { cobrarCdt, esDelCobroDeCdt } = await import('../../js/domain/patrimonio.js');
  const inv = {
    id: 'c',
    entity: 'Banco',
    amount: 1000000,
    rate: 10,
    termMonths: 12,
    startDate: '2025-12-01',
  };
  const datos = { accounts: [{ id: 'a' }], investments: [inv], transactions: [] };
  let n = 0;
  const movs = cobrarCdt(datos, inv, { accountId: 'a', fecha: '2026-12-02', nuevoId: () => `m${++n}` });
  datos.transactions.push(...movs.filter((m) => !datos.transactions.includes(m)));
  for (const m of datos.transactions) assert.equal(esDelCobroDeCdt(datos, m), true, m.type);
  assert.equal(esDelCobroDeCdt(datos, { id: 'z', type: 'expense', transferencia_id: 'otro' }), false);
});

test('editar un fijo: su cobro pendiente del mes toma el monto nuevo; el confirmado no cambia', async () => {
  const { actualizarPendienteDelFijo } = await import('../../js/domain/fijos.js');
  const fijo = {
    id: 'f',
    nombre: 'Internet',
    tipo: 'expense',
    monto: 90000,
    diaMes: 5,
    accountId: 'a',
    categoria: 'Servicios',
  };
  const datos = {
    transactions: [
      {
        id: 'p',
        fijoId: 'f',
        origen: 'fijo',
        estado: 'pendiente_revision',
        amount: 80000,
        date: '2026-12-05',
        accountId: 'a',
      },
      {
        id: 'c',
        fijoId: 'f',
        origen: 'fijo',
        estado: 'confirmado',
        amount: 80000,
        date: '2026-11-05',
        accountId: 'a',
      },
    ],
  };
  assert.equal(actualizarPendienteDelFijo(datos, fijo, '2026-12'), 1);
  assert.equal(datos.transactions[0].amount, 90000);
  assert.equal(datos.transactions[1].amount, 80000);
});

test('editar un fijo: las partes de su pendiente dividido no toman cada una el monto completo', async () => {
  const { actualizarPendienteDelFijo } = await import('../../js/domain/fijos.js');
  const fijo = { id: 'f', nombre: 'Arriendo', tipo: 'expense', monto: 1100000, diaMes: 5, accountId: 'a' };
  const base = {
    fijoId: 'f',
    origen: 'fijo',
    estado: 'pendiente_revision',
    date: '2026-12-05',
    accountId: 'a',
  };
  const datos = {
    transactions: [
      { ...base, id: 'p', amount: 700000 },
      { ...base, id: 'q', amount: 300000, divididoDe: 'p' },
    ],
  };
  actualizarPendienteDelFijo(datos, fijo, '2026-12');
  assert.deepEqual(
    datos.transactions.map((t) => t.amount),
    [700000, 300000],
  );
});

test('fijos: dos fijos del mismo monto y cuenta se cubren uno a uno con dos pagos', async () => {
  const { cobrosDelFijo } = await import('../../js/domain/fijos.js');
  const juan = { id: 'j', nombre: 'Colegio Juan', tipo: 'expense', monto: 500000, diaMes: 5, accountId: 'A' };
  const ana = { id: 'n', nombre: 'Colegio Ana', tipo: 'expense', monto: 500000, diaMes: 6, accountId: 'A' };
  const pago = (id, date) => ({
    id,
    type: 'expense',
    amount: 500000,
    date,
    comercio: 'PAGO PSE COLEGIO',
    accountId: 'A',
    estado: 'confirmado',
  });
  const tx = [pago('x', '2026-12-05'), pago('y', '2026-12-06')];
  const fijos = [juan, ana];
  assert.equal(cobrosDelFijo(tx, juan, '2026-12', fijos).length, 1);
  assert.equal(cobrosDelFijo(tx, ana, '2026-12', fijos).length, 1);
  // Con un solo pago, solo uno queda cubierto.
  assert.equal(
    cobrosDelFijo([tx[0]], ana, '2026-12', fijos).length +
      cobrosDelFijo([tx[0]], juan, '2026-12', fijos).length,
    1,
  );
});

test('fijos: el arriendo del día 1 pagado el 30 del mes anterior cubre el del mes', async () => {
  const { cobrosDelFijo } = await import('../../js/domain/fijos.js');
  const fijo = { id: 'f', nombre: 'Arriendo', tipo: 'expense', monto: 1000000, diaMes: 1, accountId: 'A' };
  const tx = [
    {
      id: 't',
      type: 'expense',
      amount: 1000000,
      date: '2026-11-30',
      comercio: 'TRANSFERENCIA A JUAN PEREZ',
      accountId: 'A',
      estado: 'confirmado',
    },
  ];
  assert.equal(cobrosDelFijo(tx, fijo, '2026-12', [fijo]).length, 1);
});

test('tarjeta con el extracto de este ciclo pagado: la cuota siguiente sigue por pagar', async () => {
  const { cuotasTarjetasPorMes, minimoTarjeta } = await import('../../js/domain/tarjetas.js');
  const tarjeta = { id: 'v', diaCorte: 15, diaLimitePago: 30, tasaEA: 0, saldoInicial: 0, estado: 'activa' };
  const datos = {
    tarjetas: [tarjeta],
    ciclos: [
      {
        id: 'k',
        tarjetaId: 'v',
        fechaCorte: '2026-12-15',
        fechaLimitePago: '2026-12-30',
        pagoMinimo: 300000,
        pagoTotal: 600000,
        pagado: true,
      },
    ],
    comprasDiferidas: [
      {
        id: 'd',
        tarjetaId: 'v',
        movimientoId: 'g',
        montoOriginal: 600000,
        nCuotas: 2,
        tasaEA: 0,
        cuotasPagadas: 0,
      },
    ],
    transactions: [
      { id: 'g', type: 'expense', amount: 600000, date: '2026-12-10', tarjetaId: 'v', estado: 'confirmado' },
      {
        id: 'p',
        type: 'pago_tarjeta',
        amount: 300000,
        date: '2026-12-18',
        tarjetaId: 'v',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
  };
  assert.deepEqual(cuotasTarjetasPorMes(datos, '2026-12-20', 3), [0, 300000, 0]);
  assert.equal(minimoTarjeta(tarjeta, datos, '2026-12-20'), 300000);
});

test('compromisos por mes: una deuda saldada este mes cuenta lo pagado; la última cuota de un préstamo lleva su interés', async () => {
  const { compromisosDeDeuda } = await import('../../js/domain/deudas.js');
  const saldada = {
    origen: 'deuda',
    saldo: 0,
    cuota: 0,
    tasaEA: 0,
    cuotasRestantes: null,
    pagadoEn: () => 500000,
  };
  assert.equal(compromisosDeDeuda(saldada, '2026-12').esteMes, 500000);
  const ultima = {
    origen: 'prestamo',
    saldo: 927056,
    cuota: 945596,
    tasaEA: 26.8,
    cuotasRestantes: 1,
    pagadoEn: () => 0,
  };
  assert.equal(compromisosDeDeuda(ultima, '2026-12').esteMes, 945596);
});

test('alertas: un cobro fijo de inicio de mes no se extrapola como gasto diario', async () => {
  const { ritmoCategorias } = await import('../../js/domain/alertas.js');
  const g = (id, date, amount, extra = {}) => ({
    id,
    type: 'expense',
    amount,
    date,
    accountId: 'a',
    category: 'Servicios',
    comercio: `SERV ${id}`,
    estado: 'confirmado',
    ...extra,
  });
  const tx = [
    g('s', '2026-09-02', 180000),
    g('o', '2026-10-02', 220000),
    g('n', '2026-11-02', 260000),
    g('d', '2026-12-02', 220000, { fijoId: 'fj1' }),
  ];
  const r = ritmoCategorias(tx, '2026-12-07');
  assert.equal(r.filter((x) => x.id.startsWith('ritmo:Servicios')).length, 0);
});
