import test from 'node:test';
import assert from 'node:assert/strict';
import {
  claveEtiqueta,
  normalizarEtiqueta,
  parsearEtiquetas,
  etiquetasDe,
  textoEtiquetas,
  tieneEtiqueta,
  etiquetasDisponibles,
  desglosePorEtiqueta,
  LARGO_MAXIMO,
  MAXIMO_POR_MOVIMIENTO,
} from '../../js/domain/etiquetas.js';
import { migrar } from '../../js/services/migraciones.js';

test('claveEtiqueta ignora tildes, mayúsculas y espacios', () => {
  assert.equal(claveEtiqueta('  Viaje   Cartagena '), 'viaje cartagena');
  assert.equal(claveEtiqueta('Medellín'), 'medellin');
  assert.equal(claveEtiqueta(null), '');
});

test('normalizarEtiqueta quita # y recorta al largo máximo', () => {
  assert.equal(normalizarEtiqueta('  #viaje  '), 'viaje');
  assert.equal(normalizarEtiqueta('##a   b'), 'a b');
  assert.equal(normalizarEtiqueta('x'.repeat(50)).length, LARGO_MAXIMO);
  assert.equal(normalizarEtiqueta(undefined), '');
});

test('parsearEtiquetas separa por coma o punto y coma y quita repetidos', () => {
  assert.deepEqual(parsearEtiquetas('viaje, #Cartagena; VIAJE, , cartagena'), ['viaje', 'Cartagena']);
  assert.deepEqual(parsearEtiquetas(['Mamá', 'mama', ' ']), ['Mamá']);
  assert.deepEqual(parsearEtiquetas(''), []);
  assert.deepEqual(parsearEtiquetas(undefined), []);
  const muchas = Array.from({ length: 15 }, (_, i) => `e${i}`).join(',');
  assert.equal(parsearEtiquetas(muchas).length, MAXIMO_POR_MOVIMIENTO);
});

test('movimientos viejos sin etiquetas siguen funcionando', () => {
  const viejo = { id: 'a', amount: 1000, category: 'Comida' };
  assert.deepEqual(etiquetasDe(viejo), []);
  assert.deepEqual(etiquetasDe(null), []);
  assert.deepEqual(etiquetasDe({ etiquetas: 'no es lista' }), []);
  assert.equal(textoEtiquetas(viejo), '');
  assert.equal(tieneEtiqueta(viejo, ''), true);
  assert.equal(tieneEtiqueta(viejo, 'viaje'), false);
  assert.deepEqual(desglosePorEtiqueta([viejo]), []);
});

test('migrar conserva las etiquetas y no exige el campo', () => {
  const { datos } = migrar({
    schemaVersion: 4,
    transactions: [
      { id: 'a', amount: 100, etiquetas: ['viaje'] },
      { id: 'b', amount: 200 },
    ],
  });
  assert.deepEqual(datos.transactions[0].etiquetas, ['viaje']);
  assert.deepEqual(etiquetasDe(datos.transactions[1]), []);
});

test('tieneEtiqueta compara sin tildes ni mayúsculas', () => {
  const t = { etiquetas: ['Viaje Medellín', 'trabajo'] };
  assert.equal(tieneEtiqueta(t, 'viaje medellin'), true);
  assert.equal(tieneEtiqueta(t, '#TRABAJO'), false); // el # solo se limpia al guardar
  assert.equal(tieneEtiqueta(t, 'TRABAJO'), true);
  assert.equal(textoEtiquetas(t), 'Viaje Medellín, trabajo');
});

test('etiquetasDisponibles lista sin repetidos y en orden', () => {
  const txs = [{ etiquetas: ['viaje', 'Ávila'] }, { etiquetas: ['Viaje', 'casa'] }, {}];
  assert.deepEqual(etiquetasDisponibles(txs), ['Ávila', 'casa', 'viaje']);
  assert.deepEqual(etiquetasDisponibles(undefined), []);
});

test('desglosePorEtiqueta suma completo en cada etiqueta y ordena de mayor a menor', () => {
  const txs = [
    { amount: 50000, etiquetas: ['viaje', 'Cartagena'] },
    { amount: 20000, etiquetas: ['viaje'] },
    { amount: 30000, etiquetas: ['casa'] },
    { amount: 30000, etiquetas: ['arriendo'] },
    { amount: 999, category: 'sin etiquetas' },
  ];
  assert.deepEqual(desglosePorEtiqueta(txs), [
    { nombre: 'viaje', total: 70000, cantidad: 2 },
    { nombre: 'Cartagena', total: 50000, cantidad: 1 },
    { nombre: 'arriendo', total: 30000, cantidad: 1 },
    { nombre: 'casa', total: 30000, cantidad: 1 },
  ]);
  assert.deepEqual(desglosePorEtiqueta(undefined), []);
});
