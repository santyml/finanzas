import test from 'node:test';
import assert from 'node:assert/strict';
import { detectarBanco } from '../../js/services/bancosExtracto.js';
import { analizarExtractoCsv, detectarColumnas, normalizarMontoCsv } from '../../js/services/importarCsv.js';
import { parsearHojaXml } from '../../js/services/importarXlsx.js';

test('Débito/Crédito: el signo no se invierte aunque sea tarjeta', () => {
  const csv = 'Fecha,Descripción,Débito,Crédito\n2026-11-05,COMPRA TIENDA,50000,\n2026-11-06,PAGO,,50000\n';
  const r = analizarExtractoCsv(csv, {}, { invertirSigno: true });
  assert.deepEqual(
    r.filas.map((f) => f.type),
    ['expense', 'income'],
  );
  // Con columna única de valor sí se invierte.
  const unica = 'Fecha,Descripción,Valor\n2026-11-05,COMPRA TIENDA,50000\n';
  assert.equal(analizarExtractoCsv(unica, {}, { invertirSigno: true }).filas[0].type, 'expense');
});

test('cuenta Nu no es tarjeta; Falabella tarjeta solo con CMR o tarjeta', () => {
  assert.equal(detectarBanco(['Fecha', 'Monto', 'Saldo'], 'Cuenta Nu - extracto').tarjeta, false);
  assert.equal(detectarBanco(['Fecha', 'Monto', 'Cuotas'], 'Tarjeta Nu').tarjeta, true);
  assert.equal(detectarBanco(['Fecha', 'Valor'], 'Banco Falabella cuenta de ahorros').tarjeta, false);
  assert.equal(detectarBanco(['Fecha', 'Valor'], 'Banco Falabella CMR').tarjeta, true);
  assert.equal(detectarBanco(['Fecha', 'Valor'], 'Tarjeta Banco Falabella').tarjeta, true);
});

test('las filas de datos no influyen en la detección del banco', () => {
  const csv =
    'Bancolombia\nFecha,Descripción,Referencia,Valor,Saldo\n2026-11-05,TRANSFERENCIA A NEQUI,1,-10000,5000\n';
  assert.equal(analizarExtractoCsv(csv, {}).banco.id, 'bancolombia');
});

test('"Número de transacción" no es la descripción', () => {
  assert.equal(detectarColumnas(['Fecha', 'Número de transacción', 'Descripción', 'Valor']).descripcion, 2);
  assert.equal(detectarColumnas(['Fecha', 'Nro transaccion', 'Valor', 'Transacción']).descripcion, 3);
  assert.equal(detectarColumnas(['Fecha', 'Transacción', 'Detalle', 'Valor']).descripcion, 2);
});

test('xlsx: celdas numéricas con error de coma flotante se redondean', () => {
  const hoja = parsearHojaXml(
    '<sheetData><row r="1"><c r="A1"><v>-45000.000000000007</v></c><c r="B1" t="n"><v>12.345</v></c></row></sheetData>',
  );
  assert.deepEqual(hoja, [['-45000', '12.35']]);
  assert.equal(normalizarMontoCsv(hoja[0][0]), -45000);
});
