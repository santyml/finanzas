import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectarBanco } from '../../js/services/bancosExtracto.js';
import {
  analizarExtractoCsv,
  detectarColumnas,
  importarFilasCsv,
  normalizarCuotas,
  normalizarFechaCsv,
  normalizarMontoCsv,
} from '../../js/services/importarCsv.js';

// Fixtures 100 % sintéticos (comercios y montos inventados), no son extractos reales.
const fixture = (nombre) =>
  readFileSync(new URL(`../fixtures/bancos-sinteticos/${nombre}`, import.meta.url), 'utf8');
const resumen = (r) => r.filas.map((f) => [f.fecha, f.descripcion, f.amount, f.type, f.cuotas ?? null]);

test('Nu: tarjeta detectada, signo invertido, cuotas y montos con $', () => {
  const r = analizarExtractoCsv(fixture('nu.csv'), {});
  assert.deepEqual(r.banco, { id: 'nu', nombre: 'Nu', tarjeta: true });
  assert.deepEqual(resumen(r), [
    ['2026-11-05', 'TIENDA EJEMPLO UNO', 120000, 'expense', '1/3'],
    ['2026-11-12', 'CAFE SINTETICO', 15500, 'expense', '1'],
    ['2026-11-20', 'Pago recibido gracias', 135500, 'pago_tarjeta', null],
  ]);
  assert.equal(r.filas[0].nota, 'Cuotas: 1/3');
  assert.equal(r.filas[1].nota, '');
  // El usuario puede forzar el signo explícitamente.
  assert.equal(
    analizarExtractoCsv(fixture('nu.csv'), {}, { invertirSigno: false }).filas[0].type,
    'pago_tarjeta',
  );
});

test('Davivienda: débito/crédito separados, "$ -" como cero y saldo ignorado', () => {
  const r = analizarExtractoCsv(fixture('davivienda.csv'), {});
  assert.equal(r.banco.id, 'davivienda');
  assert.equal(r.banco.tarjeta, false);
  assert.deepEqual(resumen(r), [
    ['2026-12-01', 'COMPRA SUPERMERCADO DEMO', 45300, 'expense', null],
    ['2026-12-03', 'TRANSFERENCIA RECIBIDA', 1234568, 'income', null],
  ]);
});

test('Falabella: prefiere "Valor" sobre "Valor cuota" y fechas con mes en texto', () => {
  const r = analizarExtractoCsv(fixture('falabella.csv'), {});
  assert.equal(r.banco.id, 'falabella');
  assert.deepEqual(resumen(r), [
    ['2026-12-02', 'ALMACEN FICTICIO', 600000, 'expense', '6'],
    ['2026-12-15', 'ABONO', 200000, 'pago_tarjeta', null],
  ]);
});

test('Bancolombia tarjeta de crédito: valor original, autorización como referencia', () => {
  const r = analizarExtractoCsv(fixture('bancolombia_tc.csv'), {});
  assert.equal(r.banco.id, 'bancolombia_tc');
  assert.deepEqual(resumen(r), [
    ['2026-12-10', 'RESTAURANTE PRUEBA', 89900, 'expense', '1/1'],
    ['2026-12-11', 'AEROLINEA DEMO', 1200000, 'expense', '1/12'],
  ]);
  assert.equal(r.filas[0].referencia, '123456');
  const datos = { transactions: [] };
  importarFilasCsv(r.filas, datos, { tarjetaId: 't1', nuevoId: () => 'id' });
  assert.equal(datos.transactions[1].cuotas, '1/12');
  assert.equal(datos.transactions[1].method, 'Crédito');
});

test('Nequi: TSV con signo explícito', () => {
  const r = analizarExtractoCsv(fixture('nequi.tsv'), {});
  assert.equal(r.banco.id, 'nequi');
  assert.deepEqual(resumen(r), [
    ['2026-12-06', 'Envío a OTRA PERSONA', 50000, 'expense', null],
    ['2026-12-07', 'Recarga desde banco', 200000, 'income', null],
  ]);
});

test('detectarBanco: sin señales suficientes no adivina; Bancolombia ahorros por metadatos', () => {
  assert.equal(detectarBanco(['Fecha', 'Valor']), null);
  assert.equal(detectarBanco(), null);
  assert.deepEqual(
    detectarBanco(['Fecha', 'Descripción', 'Sucursal', 'Valor'], 'BANCOLOMBIA S.A. Cuenta ahorros'),
    {
      id: 'bancolombia',
      nombre: 'Bancolombia',
      tarjeta: false,
    },
  );
});

test('sinónimos de encabezados', () => {
  const c = detectarColumnas([
    'Día',
    'Establecimiento',
    'Tipo de movimiento',
    'Retiros',
    'Depósitos',
    'Nro. cuotas',
  ]);
  assert.deepEqual([c.fecha, c.descripcion, c.tipo, c.debito, c.credito, c.cuotas], [0, 1, 2, 3, 4, 5]);
  const m = detectarColumnas(['Fecha transacción', 'Concepto', 'Valor cuota', 'Monto', 'Saldo']);
  assert.deepEqual([m.fecha, m.descripcion, m.monto], [0, 1, 3]);
});

test('fechas colombianas: texto, año corto, hora y serial de Excel', () => {
  for (const v of [
    '12 dic 2026',
    '12 dic. 2026',
    '12 de diciembre de 2026',
    '12-DIC-26',
    '12/12/2026 10:30',
    '12/12/26',
  ])
    assert.equal(normalizarFechaCsv(v), '2026-12-12', v);
  assert.equal(normalizarFechaCsv('1 septiembre 2026'), '2026-09-01');
  assert.equal(normalizarFechaCsv('1 setiembre 2026'), '2026-09-01');
  assert.equal(normalizarFechaCsv('1 june 2026'), '2026-06-01');
  assert.equal(normalizarFechaCsv('46000'), '2025-12-09');
  for (const v of ['1 juno 2026', '10000', '99999']) assert.equal(normalizarFechaCsv(v), null, v);
});

test('montos colombianos con moneda y formato contable', () => {
  assert.equal(normalizarMontoCsv('$ 1.234.567,89'), 1234568);
  assert.equal(normalizarMontoCsv('$ -1.234,00'), -1234);
  assert.equal(normalizarMontoCsv('COP -500'), -500);
  assert.equal(normalizarMontoCsv('$ -'), 0);
  assert.equal(normalizarMontoCsv('-'), 0);
});

test('normalizarCuotas', () => {
  assert.equal(normalizarCuotas('03'), '3');
  assert.equal(normalizarCuotas('01 de 12'), '1/12');
  for (const v of ['', null, '0', 'abc']) assert.equal(normalizarCuotas(v), null);
});

test('detectarBanco: el extracto de ahorros de la sucursal virtual es Bancolombia, no Cuenta Nu', () => {
  // Estructura sintética que imita el XLSX de la sucursal virtual (sin datos reales).
  const meta = [
    'Información Cliente:',
    'CLIENTE,DIRECCIÓN,CIUDAD',
    'PERSONA EJEMPLO,Calle 1,BOGOTA',
    'Información General:',
    'DESDE,HASTA,TIPO CUENTA,NRO CUENTA,SUCURSAL',
    '2026/04/01,2026/06/30,CUENTA DE AHORROS,00000000000,SUCURSAL EJEMPLO',
    'Resumen:',
    'SALDO ANTERIOR,TOTAL ABONOS,TOTAL CARGOS,SALDO ACTUAL,SALDO PROMEDIO,CUPO SUGERIDO,INTERESES,RETEFUENTE',
  ].join('\n');
  const enc = ['FECHA', 'DESCRIPCIÓN', 'SUCURSAL', 'DCTO.', 'VALOR', 'SALDO'];
  assert.equal(detectarBanco(enc, meta).id, 'bancolombia');
  // Aun sin el resumen, sucursal y documento pesan más que fecha y saldo genéricos.
  assert.equal(detectarBanco(enc, '').id, 'bancolombia');
  // El CSV que exporta la propia app no es de ningún banco.
  assert.equal(detectarBanco(['fecha', 'tipo', 'monto', 'comercio', 'categoria'], ''), null);
});
