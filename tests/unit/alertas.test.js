import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mediana,
  mad,
  gastosInusuales,
  cobrosDuplicados,
  subidasSuscripcion,
  ritmoCategorias,
  generarAlertas,
  descartar,
  MAX_DESCARTADAS,
} from '../../js/domain/alertas.js';

let n = 0;
const gasto = (date, amount, extra = {}) => ({
  id: `t${++n}`,
  type: 'expense',
  estado: 'confirmado',
  date,
  amount,
  category: 'Alimentación',
  ...extra,
});
const MESES_PREVIOS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

/** Mercados de entre $80.000 y $120.000 dos veces al mes durante seis meses. */
function historiaMercado() {
  const tx = [];
  MESES_PREVIOS.forEach((m, i) => {
    tx.push(gasto(`${m}-05`, 80000 + i * 5000, { comercio: 'EXITO' }));
    tx.push(gasto(`${m}-20`, 100000 + i * 4000, { comercio: 'D1' }));
  });
  return tx;
}

test('mediana y MAD', () => {
  assert.equal(mediana([]), 0);
  assert.equal(mediana([3, 1, 2]), 2);
  assert.equal(mediana([4, 1, 3, 2]), 2.5);
  assert.equal(mad([1, 1, 2, 2, 4, 6, 9]), 1);
  assert.equal(mad([5, 5, 5]), 0);
});

test('gastosInusuales: detecta un pago muy por encima de la categoría', () => {
  const tx = [
    ...historiaMercado(),
    gasto('2026-12-03', 950000, { comercio: 'CARULLA' }),
    gasto('2026-12-04', 90000),
  ];
  const alertas = gastosInusuales(tx, '2026-12-09');
  assert.equal(alertas.length, 1);
  const [a] = alertas;
  assert.equal(a.tipo, 'inusual');
  assert.equal(a.monto, 950000);
  assert.equal(a.fecha, '2026-12-03');
  assert.equal(a.severidad, 'alta');
  assert.match(a.titulo, /Alimentación/);
  assert.match(a.texto, /CARULLA/);
  assert.match(a.texto, /\$950\.000/);
  assert.ok(a.accion.length > 10);
  assert.ok(a.id.startsWith('inusual:t'));
});

test('gastosInusuales: severidad media, sin comercio y categoría por defecto', () => {
  const tx = MESES_PREVIOS.map((m) => gasto(`${m}-10`, 100000, { category: undefined }));
  tx.push(gasto('2026-12-02', 300000, { category: undefined, id: undefined }));
  const [a] = gastosInusuales(tx, '2026-12-09');
  assert.equal(a.severidad, 'media');
  assert.match(a.titulo, /Otros/);
  assert.match(a.texto, /^Un pago/);
  assert.equal(a.id, 'inusual:2026-12-02:300000:Otros');
});

test('gastosInusuales: no alerta sin historia suficiente, por poco, ni movimientos que no cuentan', () => {
  const pocos = [gasto('2026-11-01', 10000), gasto('2026-12-01', 900000)];
  assert.deepEqual(gastosInusuales(pocos, '2026-12-09'), []);
  const tx = [
    ...historiaMercado(),
    gasto('2026-12-03', 150000),
    gasto('2026-12-04', 900000, { estado: 'descartado' }),
    gasto('2026-12-05', 900000, { type: 'income' }),
    gasto('2026-12-20', 900000), // futuro respecto a hoy
    gasto('2026-12-06', 900000, { category: 'Viajes' }), // categoría sin historia
  ];
  assert.deepEqual(gastosInusuales(tx, '2026-12-09'), []);
});

test('gastosInusuales: ignora historia anterior a la ventana', () => {
  const viejos = ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05'].map((m) => gasto(`${m}-01`, 10000));
  assert.deepEqual(gastosInusuales([...viejos, gasto('2026-12-01', 900000)], '2026-12-09'), []);
});

test('cobrosDuplicados: mismo comercio y monto en 3 días o menos', () => {
  const a = gasto('2026-12-01', 45900, { comercio: 'Rappi S.A.S.' });
  const b = gasto('2026-12-03', 45900, { comercio: 'RAPPI' });
  const lejos = gasto('2026-12-08', 45900, { comercio: 'RAPPI' });
  const otroMonto = gasto('2026-12-02', 46000, { comercio: 'RAPPI' });
  const alertas = cobrosDuplicados([a, b, lejos, otroMonto], '2026-12-09');
  assert.equal(alertas.length, 1);
  assert.equal(alertas[0].tipo, 'duplicado');
  assert.equal(alertas[0].severidad, 'alta');
  assert.equal(alertas[0].id, `duplicado:${[a.id, b.id].sort().join(':')}`);
  assert.match(alertas[0].texto, /2 días de diferencia/);
  assert.match(alertas[0].texto, /\$45\.900/);
});

test('cobrosDuplicados: mismo día y un día de diferencia', () => {
  const tx = [
    gasto('2026-12-05', 20000, { comercio: 'UBER' }),
    gasto('2026-12-05', 20000, { comercio: 'UBER' }),
    gasto('2026-12-06', 20000, { comercio: 'UBER' }),
  ];
  const alertas = cobrosDuplicados(tx, '2026-12-09');
  assert.equal(alertas.length, 2);
  assert.match(alertas[0].texto, /el mismo día/);
  assert.match(alertas[1].texto, /1 día de diferencia/);
});

test('cobrosDuplicados: fuera de ventana, sin comercio, descartados o futuros no cuentan', () => {
  const tx = [
    gasto('2026-10-01', 20000, { comercio: 'UBER' }),
    gasto('2026-10-02', 20000, { comercio: 'UBER' }),
    gasto('2026-12-01', 5000),
    gasto('2026-12-01', 5000),
    gasto('2026-12-02', 7000, { comercio: 'X', estado: 'pendiente_revision' }),
    gasto('2026-12-02', 7000, { comercio: 'X' }),
    gasto('2026-12-10', 7000, { comercio: 'X' }),
  ];
  assert.deepEqual(cobrosDuplicados(tx, '2026-12-09'), []);
});

test('cobrosDuplicados: usa la nota si no hay comercio', () => {
  const tx = [gasto('2026-12-01', 5000, { note: 'Tienda' }), gasto('2026-12-02', 5000, { note: 'tienda' })];
  assert.equal(cobrosDuplicados(tx, '2026-12-09').length, 1);
});

const netflix = (montos, mesFinal = '2026-12') =>
  montos.map((v, i) =>
    gasto(`${mesFinalMenos(mesFinal, montos.length - 1 - i)}-07`, v, {
      comercio: 'NETFLIX',
      category: 'Suscripciones',
    }),
  );
function mesFinalMenos(mes, k) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 - k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

test('subidasSuscripcion: detecta el aumento de precio', () => {
  const [a] = subidasSuscripcion(netflix([38900, 38900, 38900, 44900]), '2026-12-09');
  assert.equal(a.tipo, 'suscripcion');
  assert.equal(a.id, 'suscripcion:NETFLIX:2026-12');
  assert.equal(a.monto, 6000);
  assert.equal(a.severidad, 'media');
  assert.match(a.texto, /\$38\.900 a \$44\.900/);
  assert.match(a.texto, /\+15 %/);
  assert.match(a.texto, /\$72\.000 más al año/);
});

test('subidasSuscripcion: aumento grande es severidad alta; vale el cobro del mes anterior', () => {
  const [a] = subidasSuscripcion(netflix([20000, 20000, 26000], '2026-11'), '2026-12-09');
  assert.equal(a.severidad, 'alta');
  assert.equal(a.id, 'suscripcion:NETFLIX:2026-11');
});

test('subidasSuscripcion: no alerta en casos que no son subidas de precio', () => {
  const hoy = '2026-12-09';
  assert.deepEqual(subidasSuscripcion(netflix([38900, 38900, 38900]), hoy), [], 'precio igual');
  assert.deepEqual(subidasSuscripcion(netflix([38900, 39000]), hoy), [], 'poca historia');
  assert.deepEqual(subidasSuscripcion(netflix([38900, 38900, 77800]), hoy), [], 'cobro doble');
  assert.deepEqual(subidasSuscripcion(netflix([30000, 45000, 50000]), hoy), [], 'montos irregulares');
  assert.deepEqual(subidasSuscripcion(netflix([38900, 38900, 44900], '2026-09'), hoy), [], 'ya no cobra');
  assert.deepEqual(subidasSuscripcion(netflix([38900, 38900, 30000]), hoy), [], 'bajó');
  const conHueco = [
    gasto('2026-08-07', 10000, { comercio: 'SPOTIFY' }),
    gasto('2026-09-07', 10000, { comercio: 'SPOTIFY' }),
    gasto('2026-11-07', 10000, { comercio: 'SPOTIFY' }),
    gasto('2026-12-07', 13000, { comercio: 'SPOTIFY' }),
  ];
  assert.deepEqual(subidasSuscripcion(conHueco, hoy), [], 'meses no consecutivos');
  assert.deepEqual(subidasSuscripcion([gasto('2026-12-01', 1000)], hoy), [], 'sin comercio');
});

test('subidasSuscripcion: muestra el nombre del cobro más reciente', () => {
  const tx = netflix([38900, 38900, 44900]);
  tx[2].comercio = 'Netflix';
  tx.reverse();
  const [a] = subidasSuscripcion(tx, '2026-12-09');
  assert.match(a.titulo, /^Netflix subió/);
});

/** Restaurantes: $200.000 al mes en seis meses, en cuatro salidas. */
function historiaRestaurantes() {
  return MESES_PREVIOS.flatMap((m) =>
    [3, 10, 17, 24].map((d) =>
      gasto(`${m}-${String(d).padStart(2, '0')}`, 50000, { category: 'Restaurantes' }),
    ),
  );
}

test('ritmoCategorias: proyecta por encima del promedio', () => {
  const tx = [
    ...historiaRestaurantes(),
    gasto('2026-12-02', 80000, { category: 'Restaurantes' }),
    gasto('2026-12-08', 70000, { category: 'Restaurantes' }),
  ];
  const [a] = ritmoCategorias(tx, '2026-12-10');
  assert.equal(a.tipo, 'ritmo');
  assert.equal(a.id, 'ritmo:Restaurantes:2026-12');
  assert.equal(a.severidad, 'media'); // 150.000 en 10 días → 465.000 proyectado vs 200.000
  assert.equal(a.monto, 465000 - 200000);
  assert.match(a.titulo, /va por encima/);
  assert.match(a.texto, /al día 10/);
  assert.match(a.accion, /\$50\.000/);
});

test('ritmoCategorias: exceso leve es severidad baja', () => {
  const tx = [...historiaRestaurantes(), gasto('2026-12-05', 80000, { category: 'Restaurantes' })];
  const [a] = ritmoCategorias(tx, '2026-12-10'); // 80.000/10*31 = 248.000
  assert.equal(a.severidad, 'baja');
});

test('ritmoCategorias: ya superó el promedio', () => {
  const tx = [...historiaRestaurantes(), gasto('2026-12-02', 250000, { category: 'Restaurantes' })];
  const [a] = ritmoCategorias(tx, '2026-12-03');
  assert.equal(a.severidad, 'alta');
  assert.match(a.titulo, /ya superó/);
  assert.match(a.texto, /faltan 28 días/);
  assert.equal(a.monto, 50000);
});

test('ritmoCategorias: no alerta en los primeros días, dentro del margen ni sin historia', () => {
  const tx = [...historiaRestaurantes(), gasto('2026-12-02', 100000, { category: 'Restaurantes' })];
  assert.deepEqual(ritmoCategorias(tx, '2026-12-03'), [], 'muy temprano en el mes');
  const parejo = [...historiaRestaurantes(), gasto('2026-12-10', 60000, { category: 'Restaurantes' })];
  assert.deepEqual(ritmoCategorias(parejo, '2026-12-15'), [], 'dentro del margen');
  assert.deepEqual(ritmoCategorias([gasto('2026-12-02', 900000)], '2026-12-20'), [], 'sin historia');
  const chico = MESES_PREVIOS.map((m) => gasto(`${m}-01`, 10000, { category: 'Café' }));
  chico.push(gasto('2026-12-02', 30000, { category: 'Café' }));
  assert.deepEqual(ritmoCategorias(chico, '2026-12-10'), [], 'promedio muy pequeño');
});

test('ritmoCategorias: los cobros recurrentes no se proyectan como gasto diario', () => {
  const tx = MESES_PREVIOS.map((m) =>
    gasto(`${m}-05`, 1000000, { category: 'Vivienda', comercio: 'ARRIENDO' }),
  );
  tx.push(gasto('2026-12-05', 1000000, { category: 'Vivienda', comercio: 'ARRIENDO' }));
  assert.deepEqual(ritmoCategorias(tx, '2026-12-10'), []);
});

test('generarAlertas: combina, ordena por severidad y omite descartadas', () => {
  const tx = [
    ...historiaRestaurantes(),
    gasto('2026-12-05', 80000, { category: 'Restaurantes' }), // ritmo, baja
    ...netflix([38900, 38900, 38900, 44900]), // suscripción, media
    gasto('2026-12-06', 45900, { comercio: 'RAPPI', category: 'Domicilios' }),
    gasto('2026-12-06', 45900, { comercio: 'RAPPI', category: 'Domicilios' }), // duplicado, alta
  ];
  const datos = { transactions: tx, settings: {} };
  const todas = generarAlertas(datos, '2026-12-10');
  assert.deepEqual(
    todas.map((a) => a.tipo),
    ['duplicado', 'suscripcion', 'ritmo'],
  );
  datos.settings.alertasDescartadas = [todas[0].id];
  assert.deepEqual(
    generarAlertas(datos, '2026-12-10').map((a) => a.tipo),
    ['suscripcion', 'ritmo'],
  );
});

test('generarAlertas: datos vacíos o incompletos', () => {
  assert.deepEqual(generarAlertas({}, '2026-12-10'), []);
  assert.deepEqual(generarAlertas(null, '2026-12-10'), []);
});

test('descartar: agrega sin repetir, no muta y limita el tamaño', () => {
  const original = ['a', 'b'];
  assert.deepEqual(descartar(original, 'a'), ['b', 'a']);
  assert.deepEqual(original, ['a', 'b']);
  assert.deepEqual(descartar(undefined, 'x'), ['x']);
  const muchas = Array.from({ length: MAX_DESCARTADAS }, (_, i) => `id${i}`);
  const r = descartar(muchas, 'nueva');
  assert.equal(r.length, MAX_DESCARTADAS);
  assert.equal(r.at(-1), 'nueva');
  assert.equal(r[0], 'id1');
});
