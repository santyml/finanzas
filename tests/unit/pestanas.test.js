import test from 'node:test';
import assert from 'node:assert/strict';

test('dos pestañas: la segunda no pisa lo que guardó la primera', async () => {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const a = await import('../../js/db.js?pestana=a');
  const b = await import('../../js/db.js?pestana=b');
  const da = (await a.cargar()).datos;
  const db = (await b.cargar()).datos;
  da.transactions.push({ id: 'x', amount: 50000 });
  await a.guardar(da);
  db.transactions.push({ id: 'y', amount: 20000 });
  await assert.rejects(() => b.guardar(db), /otra pestaña/);
  const guardado = JSON.parse(mem.get('finance-data'));
  assert.deepEqual(
    guardado.transactions.map((t) => t.id),
    ['x'],
  );
  // La misma pestaña sigue guardando sin problema.
  da.transactions.push({ id: 'z', amount: 1 });
  await a.guardar(da);
  delete globalThis.localStorage;
});
