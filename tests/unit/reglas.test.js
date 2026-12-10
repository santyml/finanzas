import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filtrarReglas,
  editarRegla,
  borrarRegla,
  filtrarReglasParser,
  editarTipoReglaParser,
  borrarReglaParser,
  movimientosDeRegla,
} from '../../js/services/categorizacion.js';

const reglas = [
  { comercioNormalizado: 'RAPPI', categoria: 'Domicilios', origen: 'usuario' },
  { comercioNormalizado: 'EXITO', categoria: 'Mercado', origen: 'usuario' },
  { comercioNormalizado: 'CINE COLOMBIA', categoria: 'Entretenimiento', origen: 'usuario' },
];

test('filtrarReglas ordena por comercio y busca sin tildes ni mayúsculas', () => {
  assert.deepEqual(
    filtrarReglas(reglas).map((r) => r.comercioNormalizado),
    ['CINE COLOMBIA', 'EXITO', 'RAPPI'],
  );
  assert.deepEqual(
    filtrarReglas(reglas, 'éxito').map((r) => r.comercioNormalizado),
    ['EXITO'],
  );
  assert.deepEqual(
    filtrarReglas(reglas, 'domici').map((r) => r.categoria),
    ['Domicilios'],
  );
  assert.equal(filtrarReglas(undefined, 'x').length, 0);
  // No muta el arreglo original.
  assert.equal(reglas[0].comercioNormalizado, 'RAPPI');
});

test('editarRegla cambia categoría y comercio sin duplicar', () => {
  const r1 = editarRegla(reglas, 'RAPPI', { categoria: 'Restaurantes' });
  assert.equal(r1.length, 3);
  assert.equal(r1.find((r) => r.comercioNormalizado === 'RAPPI').categoria, 'Restaurantes');
  assert.equal(reglas[0].categoria, 'Domicilios');

  // Renombrar a un comercio que ya tenía regla la reemplaza.
  const r2 = editarRegla(reglas, 'RAPPI', { comercio: 'éxito', categoria: 'Domicilios' });
  assert.equal(r2.length, 2);
  const exito = r2.find((r) => r.comercioNormalizado === 'EXITO');
  assert.equal(exito.categoria, 'Domicilios');
  assert.equal(exito.origen, 'usuario');

  assert.throws(() => editarRegla(reglas, 'NO EXISTE', { categoria: 'X' }), /ya no existe/);
  assert.throws(() => editarRegla(reglas, 'RAPPI', { comercio: '   ' }), /comercio/);
  assert.throws(() => editarRegla(reglas, 'RAPPI', { categoria: ' ' }), /categoría/);
});

test('borrarRegla quita solo la indicada', () => {
  const r = borrarRegla(reglas, 'EXITO');
  assert.deepEqual(
    r.map((x) => x.comercioNormalizado),
    ['RAPPI', 'CINE COLOMBIA'],
  );
  assert.equal(reglas.length, 3);
});

const parser = [
  { id: 'usuario_1', tipo: 'compra_debito', regex: 'Compraste (?<monto>.+) en (?<comercio>.+)' },
  { id: 'usuario_2', tipo: 'pago_servicio', regex: 'Pagaste (?<monto>.+)' },
];

test('reglas de parser: filtrar, cambiar tipo y borrar', () => {
  assert.equal(filtrarReglasParser(parser).length, 2);
  assert.deepEqual(
    filtrarReglasParser(parser, 'PAGASTE').map((r) => r.id),
    ['usuario_2'],
  );
  assert.deepEqual(
    filtrarReglasParser(parser, 'debito').map((r) => r.id),
    ['usuario_1'],
  );
  assert.equal(filtrarReglasParser(undefined).length, 0);

  const editadas = editarTipoReglaParser(parser, 'usuario_1', 'compra_credito');
  assert.equal(editadas[0].tipo, 'compra_credito');
  assert.equal(parser[0].tipo, 'compra_debito');
  assert.throws(() => editarTipoReglaParser(parser, 'usuario_1', ''), /tipo/);
  assert.throws(() => editarTipoReglaParser(parser, 'otro', 'iva'), /ya no existe/);

  assert.deepEqual(
    borrarReglaParser(parser, 'usuario_1').map((r) => r.id),
    ['usuario_2'],
  );
});

test('movimientosDeRegla: lo que esa regla clasificó y sigue en la categoría vieja', () => {
  const reglas = [
    { comercioNormalizado: 'EXITO', categoria: 'Mercado' },
    { comercioNormalizado: 'EXITO VIAJES', categoria: 'Viajes' },
  ];
  const tx = [
    { id: 1, comercio: 'Éxito S.A.S.', category: 'Mercado' },
    { id: 2, comercio: 'EXITO CALLE 80', category: 'Mercado' },
    { id: 3, comercio: 'EXITO VIAJES', category: 'Mercado' }, // lo decide la regla más larga
    { id: 4, comercio: 'EXITO', category: 'Hogar' }, // el usuario lo movió a mano
    { id: 5, comercio: 'EXITO', category: 'Mercado', estado: 'descartado' },
    { id: 6, note: 'Exito', category: 'Mercado' },
  ];
  assert.deepEqual(
    movimientosDeRegla(tx, reglas, 'EXITO', 'Mercado').map((t) => t.id),
    [1, 2, 6],
  );
});
