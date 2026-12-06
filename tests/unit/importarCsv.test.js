import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsearCsv,
  detectarColumnas,
  normalizarFechaCsv,
  normalizarMontoCsv,
  analizarExtractoCsv,
  importarFilasCsv,
} from '../../js/services/importarCsv.js';
import { crearParserOtrosBancos } from '../../js/parsers/bancos/otros.js';

for (const sep of [',', ';', '\t']) {
  test(`CSV ${JSON.stringify(sep)}: encabezado tras metadatos, BOM y campos RFC-4180`, () => {
    const encabezados = ['Fecha', 'Concepto', 'Valor'];
    const texto = [
      '\uFEFFExtracto cuenta 1234;Davivienda,Bancolombia',
      'Fecha generación: 01/02/2026',
      '',
      encabezados.join(sep),
      ['20260201', '"Tienda, ""A"";\nSucursal 2"', '200'].join(sep),
      '',
      '',
    ].join('\r\n');
    assert.deepEqual(parsearCsv(texto), {
      delimitador: sep,
      encabezados,
      filas: [['20260201', 'Tienda, "A";\nSucursal 2', '200']],
    });
  });
}

test('encabezados acentuados y compuestos, alias y columnas ausentes', () => {
  assert.deepEqual(
    detectarColumnas(['DATE', 'Comercio', 'Importe', 'Valor Débito', 'Valor CRÉDITO', 'Documento']),
    { fecha: 0, descripcion: 1, monto: 2, debito: 3, credito: 4, referencia: 5 },
  );
  for (const texto of ['Descripción;Importe', 'Fecha;Detalle', '', 'sólo metadatos']) {
    assert.throws(() => analizarExtractoCsv(texto, {}), /fecha y valor/);
  }
  assert.throws(() => parsearCsv('Fecha,Valor\n"sin cierre,200'), /comillas/);
});

test('fechas numéricas, meses en español e inglés y calendario', () => {
  for (const valor of ['2026-05-05', '2026/05/05', '05/05/2026', '05-05-2026', '20260505', '05/May/2026']) {
    assert.equal(normalizarFechaCsv(valor), '2026-05-05');
  }
  assert.equal(normalizarFechaCsv('15-ene-2026'), '2026-01-15');
  assert.equal(normalizarFechaCsv('15 mar 2026'), '2026-03-15');
  assert.equal(normalizarFechaCsv('20240229'), '2024-02-29');
  for (const invalida of [null, '29/02/2026', '01-xyz-2026', '2026-05/05'])
    assert.equal(normalizarFechaCsv(invalida), null);
});

test('pesos con signo, moneda, miles, decimales y formatos inválidos', () => {
  for (const valor of ['-45000', '-$45.000,00', '(45.000)', '45.000-'])
    assert.equal(normalizarMontoCsv(valor), -45000);
  for (const valor of ['+$120.000', '120,000.00', '120.000,00', 'COP 120000'])
    assert.equal(normalizarMontoCsv(valor), 120000);
  assert.equal(normalizarMontoCsv('-1,50'), -2);
  for (const valor of ['', null, 'abc2', '--5', '2.1.2', '(200', '9'.repeat(20)])
    assert.equal(normalizarMontoCsv(valor), null);
});

test('débitos y créditos, categorización y conteos de filas inválidas', () => {
  const texto =
    'Fecha;Comercio;Salida;Entrada\n20260101;A;5;0\n20260102;B;;10\n20260103;;0;0\nmal;;1;\n20260101;;1;2\n20260101;;abc;\n20260101;;;2;sobra';
  const datos = { reglas: [{ comercioNormalizado: 'A', categoria: 'Personal' }] };
  const { filas, ...resumen } = analizarExtractoCsv(texto, datos, {
    diccionario: { A: 'Otro', B: 'Salario' },
  });
  assert.deepEqual(resumen, { total: 7, nuevos: 2, duplicados: 0, omitidas: 5 });
  assert.deepEqual(
    filas.map((f) => [f.amount, f.type, f.category]),
    [
      [5, 'expense', 'Personal'],
      [10, 'income', 'Salario'],
    ],
  );
});

test('monto firmado e inversión para tarjetas', () => {
  const texto = 'Fecha;Monto\n2026/03/01;200\n2026/03/04;-15\n2026/03/05;0';
  for (const invertirSigno of [false, true]) {
    const { filas } = analizarExtractoCsv(texto, {}, { invertirSigno });
    assert.deepEqual(
      filas.map((f) => f.type),
      invertirSigno ? ['expense', 'income'] : ['income', 'expense'],
    );
  }
});

test('deduplicación por fecha, producto y tipo, ignorando descartados', () => {
  const base = { date: '2026-02-01', amount: 50, type: 'expense' };
  for (const [cambios, duplicado] of [
    [{ date: '2026-01-31' }, true],
    [{ date: '2026-02-02' }, true],
    [{ date: '2026-01-30' }, false],
    [{ accountId: 'otra' }, false],
    [{ tarjetaId: 'otra' }, false],
    [{ type: 'income' }, false],
    [{ amount: 49 }, false],
    [{ estado: 'descartado' }, false],
    [{ accountId: 'a', tarjetaId: 't' }, true],
  ]) {
    const r = analizarExtractoCsv(
      'Fecha;Monto\n20260201;-50',
      { transactions: [{ ...base, ...cambios }] },
      { accountId: 'a', tarjetaId: 't' },
    );
    assert.equal(r.filas[0].duplicado, duplicado);
    assert.equal(r.duplicados, Number(duplicado));
  }
});

test('importación seleccionada, persistencia de la fuente y reintentos', () => {
  const datos = { transactions: [] };
  const texto = 'Fecha;Detalle;Cargo\n20260101;Metro;20\n20260101;Pan;5';
  const { filas } = analizarExtractoCsv(texto, datos);
  filas[1].seleccionada = false;
  const opciones = { nuevoId: () => 'id', accountId: 'a', tarjetaId: 't' };
  assert.deepEqual(importarFilasCsv(filas, datos, opciones), { importados: 1, omitidos: 1 });
  assert.deepEqual(datos.transactions, [
    {
      id: 'id',
      date: '2026-01-01',
      amount: 20,
      type: 'expense',
      category: 'Otros',
      comercio: 'Metro',
      origen: 'importacion',
      estado: 'confirmado',
      accountId: 'a',
      tarjetaId: 't',
      note: '',
      method: 'Crédito',
      fuentes: [{ fuente: 'csv', hash: filas[0].hashLinea }],
    },
  ]);
  assert.deepEqual(importarFilasCsv(filas, datos, opciones), { importados: 0, omitidos: 2 });
  const revision = analizarExtractoCsv(texto, datos);
  assert.equal(revision.duplicados, 1);
  assert.deepEqual(
    importarFilasCsv(revision.filas, datos, { nuevoId: () => 'pan', estado: 'pendiente_revision' }),
    { importados: 1, omitidos: 1 },
  );
  assert.equal(datos.transactions[1].estado, 'pendiente_revision');
});

const parser = crearParserOtrosBancos();
const recibido = '2026-03-11T03:30:00Z';
for (const [banco, mensaje, tipo, comercio] of [
  ['Nequi', 'Enviaste $45.000 a María', 'transferencia_enviada', 'MARIA'],
  ['Nequi', 'Recibiste $45.000 de Juan', 'transferencia_recibida', 'JUAN'],
  ['Nequi', 'Recargaste $45.000', 'transferencia_recibida', null],
  ['Nequi', 'Pagaste $45.000 en Éxito con tu tarjeta Nequi', 'compra_debito', 'EXITO'],
  ['Daviplata', 'Retiraste $45.000', 'retiro_cajero', null],
  ['Davivienda', 'Pago PSE por $45.000 a ETB', 'pago_servicio', 'ETB'],
  ['Davivienda', 'Compraste con tu tarjeta de crédito por $45.000 en Cine', 'compra_credito', 'CINE'],
  ['Nu', 'Compra aprobada por $45.000 en Metro', 'compra_credito', 'METRO'],
  ['Nu', 'Cuenta Nu: transferencia realizada por COP 45000 a Rosa', 'transferencia_enviada', 'ROSA'],
  ['Lulo Bank', 'Compraste $45.000 en Tienda', 'compra_debito', 'TIENDA'],
  ['Lulo Bank', 'Transferiste $45.000 a Luis', 'transferencia_enviada', 'LUIS'],
]) {
  test(`${banco}: ${mensaje}`, () => {
    const texto = `${banco}: ${mensaje}`;
    assert.ok(parser.soporta(texto));
    assert.deepEqual(parser.analizar(texto, recibido), {
      tipo,
      monto: 45000,
      comercio,
      ultimos4: null,
      fecha: '2026-03-10',
      hora: '22:30',
      cuotas: null,
      confianza: 0.75,
      banco,
    });
  });
}

test('parser conserva los datos explícitos de tarjeta y fecha', () => {
  const r = parser.parsear(
    'Nu Colombia: compra aprobada en Metro por $500 el 09/03/2026 a las 2:15 pm con tu tarjeta **1234 en 3 cuotas',
    recibido,
  );
  assert.deepEqual(r, {
    tipo: 'compra_credito',
    monto: 500,
    comercio: 'METRO',
    ultimos4: '1234',
    fecha: '2026-03-09',
    hora: '14:15',
    cuotas: 3,
    confianza: 0.95,
    banco: 'Nu',
  });
});

test('no reconoce otros bancos, publicidad, saldos ni compras fallidas', () => {
  for (const texto of [
    'Bancolombia: enviaste $200 a Nequi',
    'Enviaste $200 a Juan',
    'Nequi: descubre nuestra tarjeta',
    'Nu: compra rechazada por $100',
    'Lulo: compraste ayer. Saldo $100',
    'Nequi: pagaste un servicio; tu saldo es $50',
  ]) {
    assert.equal(parser.soporta(texto), false);
    assert.equal(parser.parsear(texto, recibido), null);
  }
  assert.equal(parser.parsear('Nequi: enviaste $0 a Luis', recibido), null);
});
