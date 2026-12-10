/**
 * Consistencia entre pantallas: el mismo concepto debe dar el mismo número en toda la app.
 * Un único dataset sintético y, para cada par de pantallas, la aserción de que coinciden.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatear } from '../../js/domain/money.js';
import { estadisticasMes, promedioCategoria, textoTasaAhorro } from '../../js/domain/movimientos.js';
import { patrimonio, saldoRecurso, regla503020 } from '../../js/domain/presupuesto.js';
import { cuantoPuedoGastar, contarPorRevisar } from '../../js/domain/gastoHoy.js';
import {
  serieNetoMensual,
  resumenPatrimonio,
  planesMetas,
  saldoMeta,
  textoPlan,
} from '../../js/domain/patrimonio.js';
import {
  patrimonioHistorico,
  comparativoCategorias,
  proximosCompromisos,
  proyeccionCierre,
} from '../../js/domain/analisis.js';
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
  // Ahorro muestra el mismo plan/texto que Inicio; el saldo se corta en hoy, como el patrimonio.
  assert.equal(plan.actual, saldoMeta(d, d.goals[0], HOY));
  // Abonos confirmados a la meta + legacy de septiembre + bolsillo (sin el abono pendiente de 5 M
  // ni el legacy de enero, que aún no llega).
  assert.equal(plan.actual, 4 * 300000 + 250000 + 400000 + 100000);
  assert.equal(saldoMeta(d, d.goals[0]) - plan.actual, 800000, 'sin corte sí contaría el abono futuro');
  assert.equal(plan.ritmo, Math.round((3 * 300000 + 250000) / 3));
  assert.equal(plan.estado, 'atrasada');
  assert.equal(plan.mesesRestantes, 7);
  assert.match(textoPlan(plan), /Necesitas \$\s?578\.572\/mes durante 7 meses/);
});

test('saldos de recursos: un abono pendiente o descartado no infla bolsillo ni meta', () => {
  const d = dataset();
  assert.equal(saldoRecurso(d.transactions, 'pocket', 'p1'), 100000);
  assert.equal(saldoRecurso(d.transactions, 'goal', 'g1'), 1200000);
});

test('saldo hoy: el "Disponible" de la portada es el saldo inicial del flujo de caja y de "Puedes gastar hoy"', () => {
  const d = dataset();
  const hero = liquidez(d, HOY);
  const p = proyectarFlujoCaja(d, HOY, 90);
  assert.equal(hero, p.saldoInicial);
  assert.equal(hero, cuantoPuedoGastar(d, HOY).caja.saldo);
  // Cuentas al corte de hoy + bolsillos (el bolsillo con su abono confirmado, no el pendiente).
  const cuentas = patrimonio(d, { corte: HOY }).desglose.cuentas;
  assert.equal(hero, cuentas + 400000 + 100000);
  // El ingreso programado del 28 no está en el saldo de hoy: entra en su fecha, una sola vez.
  assert.equal(liquidez(d) - hero, 900000);
  const programados = p.eventos.filter((e) => e.tipo === 'programado');
  assert.deepEqual(programados, [
    {
      fecha: '2026-12-28',
      tipo: 'programado',
      titulo: 'Otros ingresos',
      monto: 900000,
      entra: true,
      detalle: 'ya registrado con fecha futura',
    },
  ]);
});

test('fijos en revisión: siguen en la proyección y en los compromisos hasta confirmarse', () => {
  const d = dataset();
  const fijos = eventosProyeccion(d, HOY, '2026-12-31').filter((e) => e.tipo === 'fijo');
  assert.deepEqual(fijos, [
    {
      fecha: HOY,
      tipo: 'fijo',
      titulo: 'Arriendo',
      monto: 1250000,
      entra: false,
      detalle: 'gasto fijo por confirmar',
      vencio: '2026-12-05',
    },
  ]);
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

test('próximos pagos: cada uno es un evento del flujo de caja, con el mismo monto', () => {
  const d = dataset();
  d.investments = [
    { id: 'i1', entity: 'Banco X', amount: 2000000, rate: 10, termMonths: 3, startDate: '2026-09-20' },
  ];
  d.deudas = [{ id: 'de1', nombre: 'Libranza', saldo: 4000000, tasaEA: 18, pagoMinimo: 250000, diaPago: 20 }];
  const compromisos = proximosCompromisos(d, HOY, 30);
  const eventos = proyectarFlujoCaja(d, HOY, 30).eventos;
  assert.ok(
    compromisos.some((c) => c.tipo === 'cdt'),
    'el CDT que vence está en Próximos pagos',
  );
  assert.ok(
    eventos.some((e) => e.tipo === 'cdt'),
    '…y en el flujo de caja',
  );
  for (const c of compromisos) {
    const igual = eventos.find(
      (e) =>
        e.tipo === c.tipo &&
        e.titulo === c.titulo &&
        e.monto === c.monto &&
        (e.vencio ?? e.fecha) === c.fecha,
    );
    assert.ok(igual, `${c.tipo} ${c.titulo} ${c.fecha} está en el flujo de caja`);
  }
  // Y "Puedes gastar hoy" usa esos mismos eventos para su límite de caja.
  const caja = cuantoPuedoGastar(d, HOY).caja;
  assert.ok(caja.comprometido > 0);
});

test('lo fijo que falta del mes: el mismo en "Puedes gastar hoy" y en el cierre estimado, también si va a tarjeta', () => {
  const d = dataset();
  d.tarjetas = [{ id: 'tj', alias: 'Visa', diaCorte: 15, diaLimitePago: 30, tasaEA: 30, saldoInicial: 0 }];
  d.gastosFijos.push({
    id: 'f2',
    nombre: 'Gimnasio',
    tipo: 'expense',
    monto: 90000,
    diaMes: 20,
    tarjetaId: 'tj',
  });
  const plan = cuantoPuedoGastar(d, HOY).plan;
  const cierre = proyeccionCierre(d, HOY);
  // Arriendo en revisión (1.250.000) + gimnasio a tarjeta (90.000).
  assert.equal(plan.porVenir, 1250000 + 90000);
  assert.equal(cierre.fijosPendientes, plan.porVenir);
});

test('ingreso esperado del mes: el mismo en "Puedes gastar hoy" y en el cierre estimado', () => {
  const d = dataset();
  // Este mes entra más que el promedio: ambos usan lo que ya entró.
  d.transactions.push({
    id: 'bono',
    type: 'income',
    amount: 2000000,
    date: '2026-12-02',
    estado: 'confirmado',
    accountId: 'b',
  });
  const cierre = proyeccionCierre(d, HOY);
  const plan = cuantoPuedoGastar(d, HOY).plan;
  // Salario + bono + el ingreso ya programado para el 28 (esperado este mes; la caja lo suma en su fecha).
  assert.equal(cierre.ingresoEsperado, 4000000 + 2000000 + 900000);
  const gastado = estadisticasMes(d.transactions, MES).expense;
  assert.equal(plan.disponible, Math.round(cierre.ingresoEsperado * 0.8) - gastado - plan.porVenir);
});

test('un recurrente que ya es un fijo no se repite, aunque el nombre venga distinto', async () => {
  const { recurrentesSinFijo } = await import('../../js/domain/proyeccion.js');
  const transactions = ['2026-09', '2026-10', '2026-11'].flatMap((m) => [
    { type: 'expense', amount: 40000, date: `${m}-20`, comercio: 'NETFLIX.COM S.A.S.', estado: 'confirmado' },
    { type: 'expense', amount: 90000, date: `${m}-08`, comercio: 'BODYTECH', estado: 'confirmado' },
  ]);
  const d = { transactions, gastosFijos: [] };
  assert.deepEqual(
    recurrentesSinFijo(d, MES)
      .map((r) => r.comercio)
      .sort(),
    ['BODYTECH', 'NETFLIX COM'],
  );
  d.gastosFijos = [
    { id: 'a', nombre: 'Netflix.com SAS', monto: 40000, diaMes: 20 },
    { id: 'b', nombre: 'Gimnasio', comercio: 'Bodytech', monto: 90000, diaMes: 8, activo: false },
  ];
  assert.deepEqual(recurrentesSinFijo(d, MES), []);
});

test('cobro fijo que llega por extracto con otro monto: reemplaza al fijo, no se cuenta dos veces', () => {
  const d = dataset();
  // El arriendo de diciembre llega por el banco (sin fijoId) con otro monto.
  d.transactions.push({
    id: 'real',
    type: 'expense',
    amount: 1230000,
    date: '2026-12-06',
    comercio: 'ARRIENDO',
    category: 'Vivienda',
    accountId: 'b',
    estado: 'confirmado',
  });
  assert.deepEqual(
    eventosProyeccion(d, HOY, '2026-12-31').filter((e) => e.tipo === 'fijo'),
    [],
    'el flujo de caja ya no lo espera',
  );
  assert.equal(
    proximosCompromisos(d, HOY, 30).filter((c) => c.tipo === 'fijo' && c.fecha < '2027-01-01').length,
    0,
  );
  const plan = cuantoPuedoGastar(d, HOY).plan;
  assert.equal(plan.porVenir, 0, 'el plan no lo reserva otra vez');
  assert.equal(proyeccionCierre(d, HOY).fijosPendientes, 0);
});

test('el pendiente del fijo cuyo cobro real ya llegó no cuenta como por revisar', () => {
  const d = dataset();
  d.ingesta = [];
  assert.equal(contarPorRevisar(d), 2, 'el arriendo generado y el abono pendiente al bolsillo');
  d.transactions.push({
    id: 'real',
    type: 'expense',
    amount: 1230000,
    date: '2026-12-06',
    comercio: 'ARRIENDO',
    accountId: 'b',
    estado: 'confirmado',
  });
  assert.equal(contarPorRevisar(d), 1);
});

test('préstamos de Amortización: el mismo saldo en patrimonio, simulador y flujo de caja', async () => {
  const { deudasDelUsuario, tablaAmortizacionPrestamo } = await import('../../js/domain/deudas.js');
  const prestamo = {
    id: 'pr1',
    nombre: 'Vehículo',
    montoInicial: 24000000,
    plazoMeses: 48,
    tasaMV: 1.2,
    cuotasPagadas: 10,
    diaPago: 15,
  };
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 5000000 }],
    transactions: [],
    tarjetas: [],
    deudas: [],
    prestamos: [prestamo],
    pockets: [],
    goals: [],
    investments: [],
    comprasDiferidas: [],
    gastosFijos: [],
  };
  const e = tablaAmortizacionPrestamo(prestamo);
  const lista = deudasDelUsuario(datos);
  assert.equal(lista.length, 1);
  assert.equal(lista[0].saldo, e.saldoActual);
  assert.equal(patrimonio(datos, { corte: '2026-12-10' }).pasivos, e.saldoActual, 'el préstamo es pasivo');
  const cuotas = eventosProyeccion(datos, '2026-12-10', '2027-01-31').filter((ev) => ev.tipo === 'deuda');
  assert.deepEqual(
    cuotas.map((c) => [c.fecha, c.monto]),
    [
      ['2026-12-15', e.cuotaMensual],
      ['2027-01-15', e.cuotaMensual],
    ],
  );
  // Marcar la cuota del mes la saca del flujo de caja de este mes.
  prestamo.ultimaCuotaMes = '2026-12';
  assert.equal(
    eventosProyeccion(datos, '2026-12-10', '2027-01-31').filter((ev) => ev.tipo === 'deuda').length,
    1,
  );
});

test('borrar bolsillo, meta o CDT con dinero: saldoAntesDeEliminar lo impide hasta retirarlo', async () => {
  const { saldoAntesDeEliminar } = await import('../../js/domain/presupuesto.js');
  const datos = {
    pockets: [{ id: 'p', startBalance: 100000 }],
    goals: [{ id: 'g', contributions: [{ amount: 50000, date: '2026-10-01' }] }],
    investments: [{ id: 'i', amount: 1000000 }],
    transactions: [
      {
        id: 't1',
        type: 'transfer_in',
        amount: 200000,
        targetType: 'pocket',
        targetId: 'p',
        date: '2026-11-01',
      },
      { id: 't2', type: 'transfer_in', amount: 80000, targetType: 'goal', targetId: 'g', date: '2026-12-20' },
    ],
  };
  assert.equal(saldoAntesDeEliminar(datos, 'pocket', 'p'), 300000);
  assert.equal(saldoAntesDeEliminar(datos, 'goal', 'g'), 130000, 'cuenta lo programado a futuro');
  assert.equal(saldoAntesDeEliminar(datos, 'investment', 'i'), 0, 'el capital del CDT es declarado');
  datos.transactions.push({
    id: 't3',
    type: 'withdraw_out',
    amount: 300000,
    targetType: 'pocket',
    targetId: 'p',
    date: '2026-12-01',
  });
  assert.equal(saldoAntesDeEliminar(datos, 'pocket', 'p'), 0);
});

test('ingreso fijo "Salario" y la nómina detectada se proyectan una sola vez', () => {
  const nomina = (mes) => ({
    id: `n${mes}`,
    type: 'income',
    amount: 5000000,
    date: `${mes}-30`,
    comercio: 'PAGO DE NOMI EMPRESA',
    accountId: 'a',
    estado: 'confirmado',
  });
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 0 }],
    transactions: ['2026-09', '2026-10', '2026-11'].map(nomina),
    tarjetas: [],
    deudas: [],
    prestamos: [],
    pockets: [],
    goals: [],
    investments: [],
    comprasDiferidas: [],
    gastosFijos: [
      {
        id: 'f',
        nombre: 'Salario',
        tipo: 'income',
        monto: 5000000,
        diaMes: 30,
        accountId: 'a',
        activo: true,
      },
    ],
  };
  const ingresos = eventosProyeccion(datos, '2026-12-10', '2027-01-31').filter((e) => e.entra);
  assert.deepEqual(
    ingresos.map((e) => e.fecha),
    ['2026-12-30', '2027-01-30'],
  );
});

test('cobrar un CDT vencido: patrimonio sube solo el rendimiento neto y el CDT queda en cero', async () => {
  const { cobrarCdt, valorAlVencimientoCdt } = await import('../../js/domain/patrimonio.js');
  const { saldoAntesDeEliminar } = await import('../../js/domain/presupuesto.js');
  const inv = {
    id: 'i',
    entity: 'Banco X',
    amount: 10000000,
    rate: 12,
    startDate: '2025-12-01',
    termMonths: 12,
  };
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 0 }],
    transactions: [],
    tarjetas: [],
    deudas: [],
    pockets: [],
    goals: [],
    investments: [inv],
  };
  const v = valorAlVencimientoCdt(datos, inv);
  const antes = patrimonio(datos, { corte: '2026-12-10' }).neto;
  let n = 0;
  cobrarCdt(datos, inv, { accountId: 'a', fecha: '2026-12-10', nuevoId: () => `x${++n}` });
  const despues = patrimonio(datos, { corte: '2026-12-10' });
  assert.equal(despues.neto - antes, v.neto - inv.amount);
  assert.equal(saldoAntesDeEliminar(datos, 'investment', 'i'), 0);
  assert.equal(
    eventosProyeccion(datos, '2026-12-10', '2027-03-31').some((e) => e.tipo === 'cdt'),
    false,
  );
  assert.equal(estadisticasMes(datos.transactions, '2026-12').income, v.neto - inv.amount);
});

test('cuota de préstamo pagada desde una cuenta: baja la cuenta, el interés es gasto y el pasado no cambia', async () => {
  const { pagarCuotaPrestamo, tablaAmortizacionPrestamo } = await import('../../js/domain/deudas.js');
  const prestamo = {
    id: 'pr',
    nombre: 'Carro',
    montoInicial: 12000000,
    plazoMeses: 24,
    tasaMV: 1,
    cuotasPagadas: 0,
    desde: '2026-10-01',
  };
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 5000000 }],
    transactions: [],
    tarjetas: [],
    deudas: [],
    prestamos: [prestamo],
    pockets: [],
    goals: [],
    investments: [],
  };
  const fila = tablaAmortizacionPrestamo(prestamo).tabla[0];
  const antes = patrimonio(datos, { corte: '2026-12-10' });
  pagarCuotaPrestamo(datos, prestamo, {
    accountId: 'a',
    fecha: '2026-12-10',
    nuevoId: (() => {
      let n = 0;
      return () => `c${++n}`;
    })(),
  });
  const despues = patrimonio(datos, { corte: '2026-12-10' });
  // Sale la cuota completa de la cuenta; el pasivo baja solo el capital: el neto cae el interés.
  assert.equal(antes.neto - despues.neto, fila.interes);
  assert.equal(estadisticasMes(datos.transactions, '2026-12').expense, fila.interes);
  // El cierre de noviembre no cambia por una cuota pagada en diciembre.
  assert.equal(patrimonio(datos, { corte: '2026-11-30' }).pasivos, 12000000);
  // Antes de su alta, el préstamo no existía.
  assert.equal(patrimonio(datos, { corte: '2026-09-30' }).pasivos, 0);
});

test('editar un gasto de tarjeta a una cuenta: baja la cuenta, no la tarjeta, y se va su plan', async () => {
  const { cambiarMedioDePago } = await import('../../js/domain/causacion.js');
  const { saldoCuenta } = await import('../../js/domain/movimientos.js');
  const { saldoTarjeta } = await import('../../js/domain/tarjetas.js');
  const mov = {
    id: 'g',
    type: 'expense',
    amount: 120000,
    date: '2026-12-01',
    tarjetaId: 'c',
    accountId: null,
    method: 'Crédito',
    estado: 'confirmado',
  };
  const datos = {
    accounts: [{ id: 'a', name: 'Ahorros', startBalance: 500000 }],
    tarjetas: [{ id: 'c', alias: 'Visa', saldoInicial: 0 }],
    transactions: [
      mov,
      {
        id: 'i',
        type: 'interes',
        amount: 3000,
        date: '2026-12-20',
        tarjetaId: 'c',
        diferidaId: 'd',
        estado: 'confirmado',
      },
    ],
    comprasDiferidas: [{ id: 'd', movimientoId: 'g', tarjetaId: 'c' }],
  };
  cambiarMedioDePago(datos, mov, { accountId: 'a' });
  assert.equal(mov.tarjetaId, undefined);
  assert.equal(saldoCuenta(datos.accounts[0], datos.transactions), 380000);
  assert.equal(saldoTarjeta(datos.tarjetas[0], datos.transactions), 0);
  assert.equal(datos.comprasDiferidas.length, 0);
  assert.throws(() => cambiarMedioDePago(datos, { type: 'income' }, { tarjetaId: 'c' }));
});

test('pagar de más una tarjeta: el saldo a favor sigue en el patrimonio', () => {
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 100000 }],
    tarjetas: [{ id: 'c', alias: 'Visa', saldoInicial: 20000 }],
    transactions: [
      {
        id: 'p',
        type: 'pago_tarjeta',
        amount: 50000,
        date: '2026-12-01',
        accountId: 'a',
        tarjetaId: 'c',
        estado: 'confirmado',
      },
    ],
    pockets: [],
    goals: [],
    investments: [],
    deudas: [],
  };
  assert.equal(patrimonio(datos).neto, 80000);
  assert.equal(patrimonio(datos).desglose.aFavorTarjetas, 30000);
});

test('proyección: un traslado futuro a un bolsillo no es un pago y un cobro recurrente ya registrado a futuro no se duplica', () => {
  const tx = [];
  for (const m of ['09', '10', '11'])
    tx.push({
      id: `r${m}`,
      type: 'expense',
      amount: 80000,
      date: `2026-${m}-05`,
      comercio: 'INTERNET',
      accountId: 'a',
      estado: 'confirmado',
    });
  tx.push({
    id: 'rf',
    type: 'expense',
    amount: 80000,
    date: '2027-01-05',
    comercio: 'INTERNET',
    accountId: 'a',
    estado: 'confirmado',
  });
  tx.push({
    id: 'o',
    type: 'transfer_out',
    amount: 100000,
    date: '2026-12-28',
    accountId: 'a',
    targetType: 'pocket',
    targetId: 'p',
    transferencia_id: 'tr',
    estado: 'confirmado',
  });
  tx.push({
    id: 'i',
    type: 'transfer_in',
    amount: 100000,
    date: '2026-12-28',
    targetType: 'pocket',
    targetId: 'p',
    transferencia_id: 'tr',
    estado: 'confirmado',
  });
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 1000000 }],
    pockets: [{ id: 'p', name: 'Viaje', startBalance: 0 }],
    goals: [],
    investments: [],
    tarjetas: [],
    deudas: [],
    gastosFijos: [],
    transactions: tx,
  };
  const ev = eventosProyeccion(datos, '2026-12-20', '2027-01-31');
  assert.equal(ev.filter((e) => e.fecha === '2026-12-28').length, 0);
  assert.equal(ev.filter((e) => e.fecha === '2027-01-05').length, 1);
});

test('titular de Inicio y proyección del mes: con base para estimar, ambos hablan del cierre', async () => {
  const { estadoAhorroMes, proyeccionCierre } = await import('../../js/domain/analisis.js');
  const tx = [];
  for (const m of ['09', '10', '11']) {
    tx.push({
      id: `i${m}`,
      type: 'income',
      amount: 5000000,
      date: `2026-${m}-01`,
      accountId: 'a',
      estado: 'confirmado',
    });
    tx.push({
      id: `g${m}`,
      type: 'expense',
      amount: 4500000,
      date: `2026-${m}-20`,
      category: 'Varios',
      accountId: 'a',
      estado: 'confirmado',
    });
  }
  tx.push({
    id: 'i12',
    type: 'income',
    amount: 5000000,
    date: '2026-12-01',
    accountId: 'a',
    estado: 'confirmado',
  });
  tx.push({
    id: 'g12',
    type: 'expense',
    amount: 400000,
    date: '2026-12-02',
    category: 'Varios',
    accountId: 'a',
    estado: 'confirmado',
  });
  const datos = {
    accounts: [{ id: 'a', startBalance: 0 }],
    tarjetas: [],
    deudas: [],
    pockets: [],
    goals: [],
    investments: [],
    gastosFijos: [],
    transactions: tx,
  };
  const e = estadoAhorroMes(datos, '2026-12-03', 20);
  const p = proyeccionCierre(datos, '2026-12-03');
  assert.equal(e.base, 'cierre');
  assert.equal(e.estado === 'cumple', p.tasaProyectada >= 20);
});

test('CDT cobrado cuyo retiro se borró vuelve a estar por cobrar', async () => {
  const { cobrarCdt, revisarCobrosCdt } = await import('../../js/domain/patrimonio.js');
  const inv = { id: 'i', entity: 'X', amount: 1000000, rate: 10, startDate: '2025-12-01', termMonths: 12 };
  const datos = {
    accounts: [{ id: 'a', startBalance: 0 }],
    transactions: [],
    investments: [inv],
    pockets: [],
    goals: [],
  };
  let n = 0;
  cobrarCdt(datos, inv, { accountId: 'a', fecha: '2026-12-10', nuevoId: () => `x${++n}` });
  assert.equal(revisarCobrosCdt(datos), 0);
  datos.transactions = [];
  assert.equal(revisarCobrosCdt(datos), 1);
  assert.equal(inv.cobrado, undefined);
});

test('mover una compra a cuotas a otra tarjeta: la deuda y sus intereses pasan completos', async () => {
  const { cambiarMedioDePago } = await import('../../js/domain/causacion.js');
  const { saldoTarjeta } = await import('../../js/domain/tarjetas.js');
  const mov = {
    id: 'g',
    type: 'expense',
    amount: 100000,
    date: '2026-10-01',
    tarjetaId: 'A',
    estado: 'confirmado',
    esCuota: true,
  };
  const datos = {
    tarjetas: [
      { id: 'A', tasaEA: 30, saldoInicial: 0 },
      { id: 'B', tasaEA: 30, saldoInicial: 0 },
    ],
    comprasDiferidas: [
      {
        id: 'd',
        movimientoId: 'g',
        tarjetaId: 'A',
        montoOriginal: 100000,
        nCuotas: 6,
        tasaEA: 30,
        cuotasPagadas: 0,
        cuotasCausadas: 1,
        mesInicio: '2026-10',
        fechaCompra: '2026-10-01',
      },
    ],
    transactions: [
      mov,
      {
        id: 'i',
        type: 'interes',
        amount: 1000,
        date: '2026-10-15',
        tarjetaId: 'A',
        diferidaId: 'd',
        estado: 'confirmado',
      },
    ],
  };
  const total = saldoTarjeta(datos.tarjetas[0], datos.transactions);
  cambiarMedioDePago(datos, mov, { tarjetaId: 'B' });
  assert.equal(saldoTarjeta(datos.tarjetas[0], datos.transactions), 0);
  assert.equal(saldoTarjeta(datos.tarjetas[1], datos.transactions) > 100000, true);
  assert.ok(total > 100000);
});

test('meta sin abonos manuales: lo que se le abonó igual cuenta en su avance, como en el patrimonio', async () => {
  const { saldoMeta } = await import('../../js/domain/patrimonio.js');
  const meta = {
    id: 'g',
    name: 'Viaje',
    target: 2000000,
    includeContributions: false,
    pocketIds: ['p'],
    contributions: [],
  };
  const datos = {
    accounts: [{ id: 'a', startBalance: 1000000 }],
    pockets: [{ id: 'p', startBalance: 100000 }],
    goals: [meta],
    investments: [],
    tarjetas: [],
    deudas: [],
    transactions: [
      {
        id: 'o',
        type: 'transfer_out',
        amount: 500000,
        date: '2026-12-01',
        accountId: 'a',
        targetType: 'goal',
        targetId: 'g',
        transferencia_id: 't',
        estado: 'confirmado',
      },
      {
        id: 'i',
        type: 'transfer_in',
        amount: 500000,
        date: '2026-12-01',
        targetType: 'goal',
        targetId: 'g',
        transferencia_id: 't',
        estado: 'confirmado',
      },
    ],
  };
  assert.equal(saldoMeta(datos, meta), 600000);
  assert.equal(patrimonio(datos).desglose.metas, 500000);
});

test('CDT: borrar su cobro también quita el rendimiento; deshacerlo lo devuelve; los aportes no se vuelven negativos', async () => {
  const { cobrarCdt, revisarCobrosCdt, valorAlVencimientoCdt } = await import(
    '../../js/domain/patrimonio.js'
  );
  let n = 0;
  const inv = {
    id: 'c',
    entity: 'Banco',
    amount: 1000000,
    rate: 10,
    termMonths: 12,
    startDate: '2025-12-01',
  };
  const datos = {
    accounts: [{ id: 'a', startBalance: 0 }],
    investments: [inv],
    transactions: [
      {
        id: 'ap1',
        type: 'transfer_out',
        amount: 200000,
        date: '2026-01-05',
        accountId: 'a',
        targetType: 'investment',
        targetId: 'c',
        transferencia_id: 'x',
        estado: 'confirmado',
      },
      {
        id: 'ap2',
        type: 'transfer_in',
        amount: 200000,
        date: '2026-01-05',
        targetType: 'investment',
        targetId: 'c',
        transferencia_id: 'x',
        estado: 'confirmado',
      },
    ],
  };
  const antes = valorAlVencimientoCdt(datos, inv);
  const movs = cobrarCdt(datos, inv, { accountId: 'a', fecha: '2026-12-02', nuevoId: () => `m${++n}` });
  assert.equal(valorAlVencimientoCdt(datos, inv).aportes, 200000);
  assert.equal(valorAlVencimientoCdt(datos, inv).neto, antes.neto);
  const rendimiento = movs.find((t) => t.type === 'income');
  const retiro = datos.transactions.filter((t) => t.transferencia_id === inv.cobroId);
  datos.transactions = datos.transactions.filter((t) => t.transferencia_id !== inv.cobroId);
  revisarCobrosCdt(datos);
  assert.equal(inv.cobrado, undefined);
  assert.equal(rendimiento.estado, 'descartado');
  datos.transactions.push(...retiro);
  revisarCobrosCdt(datos);
  assert.equal(inv.cobrado, '2026-12-02');
  assert.equal(rendimiento.estado, 'confirmado');
});

test('CDT: no se cobra con un aporte fechado después del cobro', async () => {
  const { cobrarCdt } = await import('../../js/domain/patrimonio.js');
  const inv = { id: 'c', amount: 1000000, rate: 10, termMonths: 12, startDate: '2025-12-01' };
  const datos = {
    accounts: [{ id: 'a' }],
    investments: [inv],
    transactions: [
      {
        id: 'f',
        type: 'transfer_in',
        amount: 200000,
        date: '2026-12-20',
        targetType: 'investment',
        targetId: 'c',
        estado: 'confirmado',
      },
    ],
  };
  assert.throws(
    () => cobrarCdt(datos, inv, { accountId: 'a', fecha: '2026-12-10', nuevoId: () => 'x' }),
    /posterior/,
  );
});

test('proyección: un pago de tarjeta programado cubre el mínimo de ese vencimiento, no se resta dos veces', async () => {
  const { eventosProyeccion } = await import('../../js/domain/proyeccion.js');
  const datos = {
    accounts: [{ id: 'a', startBalance: 500000 }],
    tarjetas: [{ id: 'v', alias: 'Visa', diaCorte: 5, diaLimitePago: 20, tasaEA: 0, saldoInicial: 0 }],
    ciclos: [
      {
        id: 'c',
        tarjetaId: 'v',
        fechaCorte: '2026-12-05',
        fechaLimitePago: '2026-12-20',
        pagoMinimo: 100000,
        pagoTotal: 100000,
      },
    ],
    comprasDiferidas: [],
    gastosFijos: [],
    transactions: [
      { id: 'g', type: 'expense', amount: 100000, date: '2026-12-01', tarjetaId: 'v', estado: 'confirmado' },
      {
        id: 'p',
        type: 'pago_tarjeta',
        amount: 100000,
        date: '2026-12-20',
        tarjetaId: 'v',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
  };
  const ev = eventosProyeccion(datos, '2026-12-10', '2026-12-31');
  const salidas = ev.filter((e) => !e.entra).reduce((s, e) => s + e.monto, 0);
  assert.equal(salidas, 100000);
});

test('proyección: un fijo "Nómina" no reemplaza las dos quincenas detectadas', async () => {
  const { eventosProyeccion } = await import('../../js/domain/proyeccion.js');
  const tx = [];
  for (const mes of ['2026-09', '2026-10', '2026-11'])
    for (const dia of ['15', '30'])
      tx.push({
        id: `${mes}-${dia}`,
        type: 'income',
        amount: 1000000,
        date: `${mes}-${dia}`,
        comercio: 'Nómina',
        accountId: 'a',
        estado: 'confirmado',
      });
  const datos = {
    accounts: [{ id: 'a', startBalance: 0 }],
    tarjetas: [],
    comprasDiferidas: [],
    gastosFijos: [
      { id: 'f', nombre: 'Nómina', tipo: 'income', monto: 1000000, diaMes: 15, accountId: 'a', activo: true },
    ],
    transactions: tx,
  };
  const ev = eventosProyeccion(datos, '2026-12-01', '2026-12-31');
  const entra = ev.filter((e) => e.entra).reduce((s, e) => s + e.monto, 0);
  assert.equal(entra, 2000000);
});

test('deuda saldada y eliminada: sigue en el pasivo de los meses en que se debía', async () => {
  const { deudasDelUsuario } = await import('../../js/domain/deudas.js');
  const { datosAlCorte } = await import('../../js/domain/presupuesto.js');
  const datos = {
    deudas: [
      {
        id: 'd',
        nombre: 'Préstamo amigo',
        saldo: 500000,
        pagoMinimo: 100000,
        desde: '2026-11-01',
        eliminada: '2026-12-10',
      },
    ],
    prestamos: [],
    transactions: [
      {
        id: 'p',
        type: 'pago_deuda',
        amount: 500000,
        date: '2026-12-05',
        deudaId: 'd',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
  };
  assert.equal(deudasDelUsuario(datos).length, 0);
  const nov = deudasDelUsuario(datosAlCorte(datos, '2026-11-30'));
  assert.equal(nov.length, 1);
  assert.equal(nov[0].saldo, 500000);
});

test('puedes gastar hoy: con solo un bolsillo, la caja también limita', async () => {
  const { cuantoPuedoGastar } = await import('../../js/domain/gastoHoy.js');
  const datos = {
    accounts: [],
    pockets: [{ id: 'p', name: 'Bolsillo', startBalance: 30000 }],
    tarjetas: [],
    deudas: [],
    goals: [],
    investments: [],
    comprasDiferidas: [],
    gastosFijos: [],
    budgets: [{ category: 'Comida', limit: 300000 }],
    presupuestos: { '2026-04': { Comida: 300000 } },
    transactions: [],
    settings: {},
  };
  const r = cuantoPuedoGastar(datos, '2026-04-01');
  assert.ok(r.caja, 'la caja se calcula con el bolsillo');
  assert.ok(r.porDia <= r.caja.porDia);
});

test('préstamo saldado y eliminado: sigue en el pasivo de los meses pasados', async () => {
  const { deudasDelUsuario } = await import('../../js/domain/deudas.js');
  const { datosAlCorte } = await import('../../js/domain/presupuesto.js');
  const datos = {
    deudas: [],
    prestamos: [
      {
        id: 'p',
        nombre: 'Moto',
        montoInicial: 1200000,
        plazoMeses: 12,
        tasaMV: 0,
        cuotasPagadas: 12,
        desde: '2025-12-01',
        eliminada: '2026-12-10',
        fechasCuotas: ['2026-12-01'],
      },
    ],
    transactions: [],
  };
  assert.equal(deudasDelUsuario(datos).length, 0);
  assert.equal(deudasDelUsuario(datosAlCorte(datos, '2026-11-30')).length, 1);
});

test('mes en curso hasta hoy: anillo, En qué se va y 50/30/20 no cuentan lo programado para después', async () => {
  const { estadoAhorroMes, comparativoCategorias } = await import('../../js/domain/analisis.js');
  const { regla503020 } = await import('../../js/domain/presupuesto.js');
  const tx = [
    {
      id: 'i',
      type: 'income',
      amount: 100000,
      date: '2026-12-02',
      accountId: 'a',
      category: 'Salario',
      estado: 'confirmado',
    },
    {
      id: 'g',
      type: 'expense',
      amount: 20000,
      date: '2026-12-05',
      accountId: 'a',
      category: 'Mercado',
      estado: 'confirmado',
    },
    {
      id: 'f',
      type: 'expense',
      amount: 30000,
      date: '2026-12-20',
      accountId: 'a',
      category: 'Mercado',
      estado: 'confirmado',
    },
  ];
  const datos = { transactions: tx, accounts: [{ id: 'a' }], settings: {} };
  const hoy = '2026-12-10';
  assert.equal(estadoAhorroMes(datos, hoy, 20).hastaHoy.savingsRate, 80);
  assert.equal(
    comparativoCategorias(tx, '2026-12', 3, hoy).find((c) => c.categoria === 'Mercado').actual,
    20000,
  );
  const regla = regla503020(tx, '2026-12', undefined, hoy);
  const gastado = regla.grupos.filter((g) => g.clave !== 'ahorro').reduce((s, g) => s + g.monto, 0);
  assert.equal(gastado, 20000);
});

test('Inicio: el aviso de CDT no incluye uno ya cobrado; el historial nombra el préstamo de Amortización', async () => {
  const { cdtsPorVencer } = await import('../../js/domain/patrimonio.js');
  const { nombreDeDeuda } = await import('../../js/domain/deudas.js');
  const inv = {
    id: 'c',
    entity: 'Banco',
    amount: 5000000,
    rate: 10,
    termMonths: 12,
    startDate: '2025-12-10',
  };
  assert.equal(cdtsPorVencer([inv], '2026-12-10').length, 1);
  assert.equal(cdtsPorVencer([{ ...inv, cobrado: '2026-12-10' }], '2026-12-10').length, 0);
  assert.equal(nombreDeDeuda({ deudas: [], prestamos: [{ id: 'p', nombre: 'JFK' }] }, 'p'), 'JFK');
});

test('reportes del mes en curso hasta hoy: resumen imprimible y prompt (decisión 26)', async () => {
  const { resumenMes, agregados } = await import('../../js/services/reportes.js');
  const tx = [
    {
      id: 'i',
      type: 'income',
      amount: 3000000,
      date: '2026-12-01',
      accountId: 'a',
      category: 'Salario',
      estado: 'confirmado',
    },
    {
      id: 'g',
      type: 'expense',
      amount: 1000000,
      date: '2026-12-05',
      accountId: 'a',
      category: 'Alimentación',
      estado: 'confirmado',
    },
    {
      id: 'f',
      type: 'expense',
      amount: 1500000,
      date: '2026-12-20',
      accountId: 'a',
      category: 'Vivienda',
      estado: 'confirmado',
    },
  ];
  const datos = {
    transactions: tx,
    accounts: [{ id: 'a', startBalance: 0 }],
    tarjetas: [],
    deudas: [],
    settings: {},
  };
  const r = resumenMes(datos, '2026-12', { hoy: '2026-12-10' });
  assert.equal(r.gastos ?? r.expense ?? r.totales?.gastos, 1000000);
  assert.equal(
    agregados(datos, '2026-12', { hoy: '2026-12-10' }).gastos ??
      agregados(datos, '2026-12', { hoy: '2026-12-10' }).actual?.expense,
    1000000,
  );
});
