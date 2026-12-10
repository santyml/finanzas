import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizar,
  interpretarMontoBusqueda,
  interpretarConsulta,
  esAnio,
  textoMovimiento,
  coincideMovimiento,
  buscarMovimientos,
  buscarAcciones,
  buscar,
  tolerancia,
} from '../../js/domain/busqueda.js';

const HOY = '2026-12-09';

const datos = {
  accounts: [
    { id: 'b', name: 'Bancolombia Ahorros' },
    { id: 'n', name: 'Nequi' },
  ],
  tarjetas: [{ id: 'tc', alias: 'Visa Oro' }],
  deudas: [{ id: 'd1', nombre: 'Crédito carro' }],
  transactions: [
    {
      id: 't1',
      type: 'expense',
      amount: 45000,
      date: '2026-12-02',
      accountId: 'b',
      category: 'Mercado',
      comercio: 'Éxito Laureles',
    },
    {
      id: 't2',
      type: 'expense',
      amount: 45900,
      date: '2025-12-20',
      accountId: 'n',
      category: 'Restaurantes',
      comercio: 'Crepes',
      note: 'cumpleaños',
    },
    { id: 't3', type: 'income', amount: 3000000, date: '2026-11-30', accountId: 'b', category: 'Salario' },
    {
      id: 't4',
      type: 'expense',
      amount: 120000,
      date: '2026-11-15',
      tarjetaId: 'tc',
      category: 'Ropa',
      comercio: 'Zara',
    },
    { id: 't5', type: 'transfer_out', amount: 50000, date: '2026-12-01', accountId: 'b', note: 'meta' },
    { id: 't6', type: 'transfer_in', amount: 50000, date: '2026-12-01', note: 'meta' },
    { id: 't7', type: 'interes', amount: 80000, date: '2026-12-08', accountId: 'b', deudaId: 'd1' },
    {
      id: 't8',
      type: 'expense',
      amount: 1500000,
      date: '2026-10-05',
      accountId: 'b',
      category: 'Vivienda',
      comercio: 'Arriendo',
    },
  ],
};

test('normalizar quita tildes, mayúsculas y espacios de más', () => {
  assert.equal(normalizar('  ÉXITO   Laureles '), 'exito laureles');
  assert.equal(normalizar('Cumpleaños'), 'cumpleanos');
  assert.equal(normalizar(null), '');
});

test('interpretarMontoBusqueda entiende montos colombianos', () => {
  assert.equal(interpretarMontoBusqueda('45000'), 45000);
  assert.equal(interpretarMontoBusqueda('45.000'), 45000);
  assert.equal(interpretarMontoBusqueda('$45.000'), 45000);
  assert.equal(interpretarMontoBusqueda('1.500.000'), 1500000);
  assert.equal(interpretarMontoBusqueda('45k'), 45000);
  assert.equal(interpretarMontoBusqueda('45K'), 45000);
  assert.equal(interpretarMontoBusqueda('1,5k'), 1500);
  assert.equal(interpretarMontoBusqueda('1,5m'), 1500000);
  assert.equal(interpretarMontoBusqueda('2.5millones'), 2500000);
  assert.equal(interpretarMontoBusqueda('3palos'), 3000000);
  assert.equal(interpretarMontoBusqueda('cop 20000'), 20000);
});

test('interpretarMontoBusqueda descarta lo que no es monto', () => {
  assert.equal(interpretarMontoBusqueda('45'), null);
  assert.equal(interpretarMontoBusqueda('exito'), null);
  assert.equal(interpretarMontoBusqueda('12a'), null);
  assert.equal(interpretarMontoBusqueda('1.2.3'), null);
});

test('tolerancia: 5 % con mínimo de $1.000', () => {
  assert.equal(tolerancia(10000), 1000);
  assert.equal(tolerancia(1000000), 50000);
});

test('interpretarConsulta separa texto, monto y mes', () => {
  const c = interpretarConsulta('Éxito 45k dic', { hoy: HOY });
  assert.deepEqual(c.terminos, ['exito']);
  assert.equal(c.monto.valor, 45000);
  assert.equal(c.monto.min, 42750);
  assert.equal(c.monto.max, 47250);
  assert.deepEqual(c.rango, { desde: '2026-12-01', hasta: '2026-12-31', etiqueta: '2026-12' });
  assert.equal(c.vacia, false);
});

test('interpretarConsulta: monto con sufijo separado ("45 mil", "2 millones")', () => {
  assert.equal(interpretarConsulta('45 mil', { hoy: HOY }).monto.valor, 45000);
  assert.equal(interpretarConsulta('$2 millones', { hoy: HOY }).monto.valor, 2000000);
  assert.equal(interpretarConsulta('1,5 palos', { hoy: HOY }).monto.valor, 1500000);
});

test('interpretarConsulta: un mes futuro se refiere al año pasado y se puede fijar el año', () => {
  assert.equal(interpretarConsulta('enero', { hoy: HOY }).rango.etiqueta, '2026-01');
  assert.equal(interpretarConsulta('dic', { hoy: '2026-03-01' }).rango.etiqueta, '2025-12');
  assert.equal(interpretarConsulta('dic 2025', { hoy: HOY }).rango.etiqueta, '2025-12');
  assert.equal(interpretarConsulta('sept.', { hoy: HOY }).rango.hasta, '2026-09-30');
  assert.equal(interpretarConsulta('feb', { hoy: '2028-12-01' }).rango.hasta, '2028-02-29');
  assert.equal(interpretarConsulta('2025-06', { hoy: HOY }).rango.desde, '2025-06-01');
});

test('interpretarConsulta: hoy y ayer', () => {
  assert.deepEqual(interpretarConsulta('hoy', { hoy: HOY }).rango, {
    desde: HOY,
    hasta: HOY,
    etiqueta: 'hoy',
  });
  assert.equal(interpretarConsulta('ayer', { hoy: '2026-12-01' }).rango.desde, '2026-11-30');
});

test('interpretarConsulta vacía y con signos', () => {
  assert.equal(interpretarConsulta('   ', { hoy: HOY }).vacia, true);
  assert.deepEqual(interpretarConsulta('"zara",', { hoy: HOY }).terminos, ['zara']);
  // Solo se toma el primer monto y el primer mes; lo demás queda como texto.
  const c = interpretarConsulta('45k 50k dic ene', { hoy: HOY });
  assert.equal(c.monto.valor, 45000);
  assert.deepEqual(c.terminos, ['50k', 'ene']);
});

test('textoMovimiento incluye cuenta, tarjeta, deuda y tipo', () => {
  assert.match(
    textoMovimiento(datos.transactions[0], datos),
    /exito laureles.*mercado.*bancolombia ahorros.*gasto/,
  );
  assert.match(textoMovimiento(datos.transactions[3], datos), /visa oro/);
  assert.match(textoMovimiento(datos.transactions[6], datos), /credito carro/);
  assert.equal(textoMovimiento({ type: 'otro' }), '');
});

test('coincideMovimiento: oculta la mitad interna de un abono', () => {
  const c = interpretarConsulta('meta', { hoy: HOY });
  assert.equal(coincideMovimiento(datos.transactions[4], c, datos), false);
  assert.equal(coincideMovimiento(datos.transactions[5], c, datos), true);
});

test('buscarMovimientos por comercio sin tildes y por concepto', () => {
  const r = buscarMovimientos(datos, interpretarConsulta('exito', { hoy: HOY }));
  assert.deepEqual(
    r.items.map((t) => t.id),
    ['t1'],
  );
  assert.deepEqual(
    buscarMovimientos(datos, interpretarConsulta('CUMPLEAÑOS', { hoy: HOY })).items.map((t) => t.id),
    ['t2'],
  );
});

test('buscarMovimientos por monto aproximado, ordenado y con totales', () => {
  const r = buscarMovimientos(datos, interpretarConsulta('45k', { hoy: HOY }));
  assert.deepEqual(
    r.items.map((t) => t.id),
    ['t1', 't2'],
  );
  assert.equal(r.total, 2);
  assert.equal(r.gastos, 90900);
  assert.equal(r.ingresos, 0);
});

test('busca por etiquetas libres, oculta descartados y no suma lo que no cuenta', () => {
  const d = {
    accounts: [],
    transactions: [
      {
        id: 'a',
        type: 'expense',
        amount: 30000,
        date: '2026-12-01',
        comercio: 'Hotel',
        etiquetas: ['viaje'],
      },
      {
        id: 'b',
        type: 'expense',
        amount: 20000,
        date: '2026-12-02',
        comercio: 'Taxi',
        etiquetas: ['viaje'],
        estado: 'pendiente_revision',
      },
      {
        id: 'c',
        type: 'expense',
        amount: 10000,
        date: '2026-12-03',
        comercio: 'Bus',
        etiquetas: ['viaje'],
        estado: 'descartado',
      },
    ],
  };
  const r = buscarMovimientos(d, interpretarConsulta('viaje', { hoy: HOY }));
  assert.deepEqual(
    r.items.map((t) => t.id),
    ['b', 'a'],
    'el descartado no aparece',
  );
  assert.equal(r.total, 2);
  assert.equal(r.gastos, 30000, 'el pendiente aparece pero no suma');
});

test('buscarMovimientos por mes, cuenta y categoría combinados', () => {
  assert.deepEqual(
    buscarMovimientos(datos, interpretarConsulta('dic', { hoy: HOY })).items.map((t) => t.id),
    ['t7', 't1', 't6'],
  );
  assert.deepEqual(
    buscarMovimientos(datos, interpretarConsulta('nequi dic 2025', { hoy: HOY })).items.map((t) => t.id),
    ['t2'],
  );
  const salario = buscarMovimientos(datos, interpretarConsulta('salario', { hoy: HOY }));
  assert.equal(salario.ingresos, 3000000);
  assert.deepEqual(buscarMovimientos(datos, interpretarConsulta('mercado nov', { hoy: HOY })).items, []);
});

test('buscarMovimientos respeta el límite pero cuenta todo', () => {
  const r = buscarMovimientos(datos, interpretarConsulta('gasto', { hoy: HOY }), { limite: 2 });
  assert.equal(r.items.length, 2);
  assert.equal(r.total, 5);
  assert.equal(buscarMovimientos({}, interpretarConsulta('x', { hoy: HOY })).total, 0);
  assert.equal(
    coincideMovimiento(datos.transactions[0], interpretarConsulta('', { hoy: HOY }), datos),
    false,
  );
});

const ACCIONES = [
  { id: 'gasto', titulo: 'Nuevo gasto', palabras: ['registrar', 'anotar', 'compra'] },
  { id: 'importar', titulo: 'Importar extracto', palabras: ['xlsx', 'csv', 'banco'] },
  { id: 'cuadrar', titulo: 'Cuadrar saldo', palabras: ['ajustar', 'cuenta'] },
  { id: 'ingreso', titulo: 'Nuevo ingreso', palabras: ['registrar', 'salario'] },
];

test('buscarAcciones filtra por título y palabras clave, sin tildes', () => {
  assert.deepEqual(
    buscarAcciones(ACCIONES, interpretarConsulta('importar extracto', { hoy: HOY })).map((a) => a.id),
    ['importar'],
  );
  assert.deepEqual(
    buscarAcciones(ACCIONES, interpretarConsulta('cuadrar', { hoy: HOY })).map((a) => a.id),
    ['cuadrar'],
  );
  assert.deepEqual(
    buscarAcciones(ACCIONES, interpretarConsulta('registrar', { hoy: HOY })).map((a) => a.id),
    ['gasto', 'ingreso'],
  );
  assert.deepEqual(
    buscarAcciones(ACCIONES, interpretarConsulta('gasto', { hoy: HOY })).map((a) => a.id),
    ['gasto'],
  );
  assert.deepEqual(
    buscarAcciones(ACCIONES, interpretarConsulta('nuevo', { hoy: HOY })).map((a) => a.id),
    ['gasto', 'ingreso'],
  );
  assert.equal(buscarAcciones(ACCIONES, interpretarConsulta('', { hoy: HOY })).length, 4);
  assert.deepEqual(buscarAcciones(ACCIONES, interpretarConsulta('45k', { hoy: HOY })), []);
  assert.deepEqual(
    buscarAcciones([{ id: 'x', titulo: 'Ver saldo' }], interpretarConsulta('saldo', { hoy: HOY })).map(
      (a) => a.id,
    ),
    ['x'],
  );
});

test('buscar agrupa acciones y movimientos con el total', () => {
  const r = buscar(datos, 'salario', { hoy: HOY, acciones: ACCIONES });
  assert.deepEqual(
    r.acciones.map((a) => a.id),
    ['ingreso'],
  );
  assert.deepEqual(
    r.movimientos.items.map((t) => t.id),
    ['t3'],
  );
  assert.equal(r.total, 2);
  const vacia = buscar(datos, '', { hoy: HOY, acciones: ACCIONES });
  assert.equal(vacia.movimientos.total, 0);
  assert.equal(vacia.total, 4);
  assert.equal(buscar(datos, 'zara', { hoy: HOY }).total, 1);
});

test('interpretarConsulta: un año suelto es rango del año, no monto', () => {
  const c = interpretarConsulta('2025', { hoy: HOY });
  assert.equal(c.monto, null);
  assert.deepEqual(c.rango, { desde: '2025-01-01', hasta: '2025-12-31', etiqueta: '2025' });
  assert.equal(interpretarConsulta('2025 dic', { hoy: HOY }).rango.etiqueta, '2025-12');
  assert.equal(interpretarConsulta('$2025', { hoy: HOY }).monto.valor, 2025);
  assert.equal(interpretarConsulta('2025k', { hoy: HOY }).monto.valor, 2025000);
  assert.equal(interpretarMontoBusqueda('2025'), null);
});

test('interpretarConsulta: tras un mes solo se toma como año uno plausible', () => {
  const c = interpretarConsulta('dic 5000', { hoy: HOY });
  assert.deepEqual(c.rango, { desde: '2026-12-01', hasta: '2026-12-31', etiqueta: '2026-12' });
  assert.equal(c.monto.valor, 5000);
  assert.equal(esAnio('2025', 2026), true);
  assert.equal(esAnio('2027', 2026), true);
  assert.equal(esAnio('2028', 2026), false);
  assert.equal(esAnio('5000', 2026), false);
  assert.equal(esAnio('1899', 2026), false);
});
