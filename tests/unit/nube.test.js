import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { crearMock, TOKEN_MOCK } from '../../integraciones/apps_script/mock/server.js';
import { descargarRespaldoNube, estadoRespaldoNube, subirRespaldoNube } from '../../js/services/nube.js';
import { cifrar } from '../../js/services/backup.js';

const CLAVE = 'clave-muy-secreta';
const DATOS = {
  schemaVersion: 6,
  accounts: [{ id: 'a', name: 'Ahorros', type: 'Ahorros', startBalance: 150000 }],
  transactions: [
    { id: 't1', accountId: 'a', amount: -5500, description: 'COMCEL PAGO MOVIL', date: '2026-11-05' },
    { id: 't2', accountId: 'a', amount: 116500, description: 'Transferencia PERSONA', date: '2026-11-01' },
  ],
  settings: {
    ingesta: { url: 'https://script.google.com/macros/s/x/exec', token: TOKEN_MOCK },
    nube: { clave: CLAVE },
    pinHash: 'hash-del-pin',
  },
};

async function escenario(t, opciones = {}) {
  const { servidor, estado } = crearMock(opciones);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  t.after(() => servidor.close());
  const url = `http://127.0.0.1:${servidor.address().port}/exec`;
  return { url, estado, base: { url, token: TOKEN_MOCK } };
}

const respuesta =
  (texto, status = 200) =>
  async () =>
    new Response(texto, { status });

test('nube: sube cifrado, consulta estado y descarga íntegro', async (t) => {
  const e = await escenario(t);
  assert.deepEqual(await estadoRespaldoNube(e.base), { encontrado: false, updatedAt: null, bytes: 0 });
  assert.deepEqual(await descargarRespaldoNube({ ...e.base, clave: CLAVE }), {
    encontrado: false,
    datos: null,
    updatedAt: null,
  });

  const subida = await subirRespaldoNube({ ...e.base, datos: DATOS, clave: CLAVE });
  assert.equal(subida.ok, true);
  assert.ok(subida.bytes > 0);
  assert.ok(!Number.isNaN(Date.parse(subida.updatedAt)));

  // Lo guardado en el servidor es solo el paquete cifrado: ni token, ni clave, ni datos en claro.
  const guardado = e.estado.respaldo.json;
  assert.equal(JSON.parse(guardado).formato, 'finanzas-cifrado-v1');
  for (const secreto of [TOKEN_MOCK, CLAVE, 'COMCEL', 'Ahorros', 'hash-del-pin', 'accounts'])
    assert.ok(!guardado.includes(secreto), `no debe contener ${secreto}`);

  const info = await estadoRespaldoNube(e.base);
  assert.deepEqual(info, { encontrado: true, updatedAt: subida.updatedAt, bytes: subida.bytes });

  const bajada = await descargarRespaldoNube({ ...e.base, clave: CLAVE });
  assert.equal(bajada.encontrado, true);
  assert.equal(bajada.updatedAt, subida.updatedAt);
  assert.deepEqual(bajada.datos.accounts, DATOS.accounts);
  assert.deepEqual(bajada.datos.transactions, DATOS.transactions);
  // exportable() quitó los secretos antes de cifrar.
  assert.equal(bajada.datos.settings.ingesta.token, undefined);
  assert.equal(bajada.datos.settings.nube.clave, undefined);
  assert.equal(bajada.datos.settings.pinHash, undefined);
  assert.equal(DATOS.settings.ingesta.token, TOKEN_MOCK, 'no modifica los datos originales');

  // Subir otra vez reemplaza y conserva la versión previa.
  await subirRespaldoNube({ ...e.base, datos: { ...DATOS, transactions: [] }, clave: CLAVE });
  assert.equal(e.estado.respaldoPrevio.json, guardado);
  assert.deepEqual((await descargarRespaldoNube({ ...e.base, clave: CLAVE })).datos.transactions, []);
});

test('nube: clave incorrecta, token incorrecto y URL inválida', async (t) => {
  const e = await escenario(t);
  await subirRespaldoNube({ ...e.base, datos: DATOS, clave: CLAVE });
  await assert.rejects(descargarRespaldoNube({ ...e.base, clave: 'otra-clave-123' }), /Clave incorrecta/);
  const malo = { url: e.url, token: 'x'.repeat(40) };
  await assert.rejects(estadoRespaldoNube(malo), (err) => err.codigo === 'unauthorized');
  await assert.rejects(
    subirRespaldoNube({ ...malo, datos: DATOS, clave: CLAVE }),
    (err) => err.codigo === 'unauthorized' && /Token/.test(err.message),
  );
  await assert.rejects(
    descargarRespaldoNube({ ...malo, clave: CLAVE }),
    (err) => err.codigo === 'unauthorized',
  );
  await assert.rejects(
    estadoRespaldoNube({ url: 'http://evil.example/exec', token: TOKEN_MOCK }),
    (err) => err.codigo === 'url_invalida',
  );
  await assert.rejects(
    subirRespaldoNube({
      url: 'https://script.google.com.evil.com/',
      token: TOKEN_MOCK,
      datos: DATOS,
      clave: CLAVE,
    }),
    (err) => err.codigo === 'url_invalida',
  );
  await assert.rejects(
    estadoRespaldoNube({ url: e.url, token: 'corto' }),
    (err) => err.codigo === 'token_invalido',
  );
  await assert.rejects(
    subirRespaldoNube({ ...e.base, datos: DATOS, clave: 'corta' }),
    (err) => err.codigo === 'clave_invalida',
  );
  await assert.rejects(
    descargarRespaldoNube({ ...e.base, clave: undefined }),
    (err) => err.codigo === 'clave_invalida',
  );
});

test('nube: el servidor rechaza un respaldo sin cifrar o con campos extra', async (t) => {
  const e = await escenario(t);
  const post = async (cuerpo) =>
    (await fetch(e.url, { method: 'POST', body: JSON.stringify({ token: TOKEN_MOCK, ...cuerpo }) })).json();
  const malo = { ok: false, error: 'bad_request' };
  assert.deepEqual(await post({ action: 'backup_save', payload: DATOS }), malo);
  assert.deepEqual(await post({ action: 'backup_save' }), malo);
  assert.deepEqual(await post({ action: 'backup_save', payload: [1] }), malo);
  assert.deepEqual(
    await post({ action: 'backup_save', payload: { formato: 'finanzas-cifrado-v1', sal: 'a', iv: 'b' } }),
    malo,
  );
  const cifrado = await cifrar({ accounts: [] }, CLAVE);
  assert.deepEqual(await post({ action: 'backup_save', payload: { ...cifrado, iteraciones: 'mil' } }), malo);
  assert.deepEqual(await post({ action: 'backup_save', payload: { ...cifrado, datos: '<script>' } }), malo);
  assert.equal(e.estado.respaldo, null);
  // Los campos desconocidos se descartan: nada en claro llega a guardarse junto al cifrado.
  const r = await post({ action: 'backup_save', payload: { ...cifrado, notas: 'saldo 1.000.000' } });
  assert.equal(r.ok, true);
  assert.ok(!e.estado.respaldo.json.includes('saldo'));
  // Las acciones de respaldo no se atienden por GET (el token iría en la URL).
  const get = await (await fetch(`${e.url}?action=backup_info&token=${TOKEN_MOCK}`)).json();
  assert.deepEqual(get, malo);
});

test('nube: errores de red, HTTP, HTML y del script', async (t) => {
  const e = await escenario(t);
  const con = (fetchImpl, extra = {}) => ({ ...e.base, fetchImpl, ...extra });
  await assert.rejects(
    estadoRespaldoNube(con(respuesta('<html>Iniciar sesión</html>'))),
    (err) => err.codigo === 'respuesta_html' && !err.reintentable,
  );
  await assert.rejects(
    estadoRespaldoNube(con(respuesta('null'))),
    (err) => err.codigo === 'respuesta_invalida',
  );
  await assert.rejects(
    estadoRespaldoNube(con(respuesta('{}', 503))),
    (err) => err.codigo === 'servidor' && err.reintentable,
  );
  await assert.rejects(
    estadoRespaldoNube(con(respuesta('{"ok":false,"error":"rate_limited"}'))),
    (err) => err.codigo === 'rate_limited' && err.reintentable,
  );
  await assert.rejects(
    subirRespaldoNube({
      ...con(respuesta('{"ok":false,"error":"bad_request"}')),
      datos: DATOS,
      clave: CLAVE,
    }),
    (err) => err.codigo === 'bad_request' && /rechazó/.test(err.message),
  );
  await assert.rejects(estadoRespaldoNube(con(respuesta('{"ok":false}'))), /desconocido/);
  await assert.rejects(
    estadoRespaldoNube(
      con(async () => {
        throw new TypeError('sin red');
      }),
    ),
    (err) => err.codigo === 'red' && err.reintentable,
  );
  await assert.rejects(estadoRespaldoNube(con(null)), (err) => err.codigo === 'red');
  const colgado = (_u, { signal }) =>
    new Promise((_, rej) =>
      signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))),
    );
  await assert.rejects(estadoRespaldoNube(con(colgado, { timeoutMs: 5 })), (err) => err.codigo === 'timeout');
  // Un respaldo guardado sin cifrar (manipulado) no se acepta.
  await assert.rejects(
    descargarRespaldoNube({
      ...con(respuesta(JSON.stringify({ ok: true, found: true, payload: DATOS }))),
      clave: CLAVE,
    }),
    /no está cifrado/,
  );
  // Campos ausentes en la respuesta se normalizan.
  assert.deepEqual(await estadoRespaldoNube(con(respuesta('{"ok":true,"found":true}'))), {
    encontrado: true,
    updatedAt: null,
    bytes: 0,
  });
  const sube = await subirRespaldoNube({ ...con(respuesta('{"ok":true}')), datos: DATOS, clave: CLAVE });
  assert.deepEqual(sube, { ok: true, updatedAt: null, bytes: 0 });
  // La petición va por POST en texto plano, con el token en el cuerpo.
  let visto;
  await estadoRespaldoNube(
    con(async (url, init) => {
      visto = { url, init };
      return new Response('{"ok":true,"found":false}');
    }),
  );
  assert.equal(visto.url, e.url);
  assert.equal(visto.init.method, 'POST');
  assert.equal(visto.init.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.deepEqual(JSON.parse(visto.init.body), { action: 'backup_info', token: TOKEN_MOCK });
});

test('nube: una copia de más de 4 MB no se envía', async (t) => {
  const e = await escenario(t);
  const grande = { accounts: [], transactions: [], relleno: 'x'.repeat(3.2 * 1024 * 1024) };
  await assert.rejects(
    subirRespaldoNube({ ...e.base, datos: grande, clave: CLAVE, fetchImpl: () => assert.fail('no envía') }),
    (err) => err.codigo === 'muy_grande',
  );
});

test('nube: una copia de 300 KB se sube y se descarga', async (t) => {
  const e = await escenario(t);
  const transactions = Array.from({ length: 3000 }, (_, i) => ({
    id: `t${i}`,
    accountId: 'a',
    amount: -1000 - i,
    description: `COMPRA EN COMERCIO NUMERO ${i}`,
    date: '2026-11-05',
  }));
  await subirRespaldoNube({ ...e.base, datos: { ...DATOS, transactions }, clave: CLAVE });
  const { datos } = await descargarRespaldoNube({ ...e.base, clave: CLAVE });
  assert.equal(datos.transactions.length, 3000);
});

/* ---------- Code.gs con dobles de Apps Script ---------- */

const CODIGO = readFileSync(new URL('../../integraciones/apps_script/Code.gs', import.meta.url), 'utf8');
const TOKEN_GS = 'g'.repeat(48);

function cargarScript({ conDrive = true } = {}) {
  const props = new Map([['TOKEN', TOKEN_GS]]);
  const archivos = new Map();
  let n = 0;
  const archivo = (nombre, contenido) => {
    const id = `f${++n}`;
    const f = {
      nombre,
      contenido,
      papelera: false,
      getId: () => id,
      setContent: (c) => (f.contenido = c),
      getBlob: () => ({ getDataAsString: () => f.contenido }),
      makeCopy: (nom) => archivo(nom, f.contenido),
      setTrashed: (v) => (f.papelera = v),
      isTrashed: () => f.papelera,
    };
    archivos.set(id, f);
    return f;
  };
  const ctx = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k) ?? null,
        setProperty: (k, v) => props.set(k, v),
        deleteProperty: (k) => props.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }),
    },
    Utilities: { formatDate: (d) => new Date(d).toISOString() },
    Logger: { log() {} },
    console: { error() {} },
  };
  if (conDrive)
    ctx.DriveApp = {
      createFile: (nombre, contenido) => archivo(nombre, contenido),
      getFileById: (id) => {
        if (!archivos.has(id)) throw new Error('no existe');
        return archivos.get(id);
      },
    };
  vm.createContext(ctx);
  vm.runInContext(CODIGO, ctx);
  const post = (cuerpo) =>
    ctx.doPost({ postData: { contents: JSON.stringify({ token: TOKEN_GS, ...cuerpo }) } });
  return { ctx, props, archivos, post };
}

test('Code.gs: backup_save, backup_load y backup_info en Drive con copia previa', async () => {
  const s = cargarScript();
  assert.deepEqual(s.post({ action: 'backup_info' }), { ok: true, found: false, updatedAt: null, bytes: 0 });
  assert.deepEqual(s.post({ action: 'backup_load' }), { ok: true, found: false, payload: null });

  const uno = await cifrar({ accounts: [{ id: 'a' }] }, CLAVE);
  const r1 = s.post({ action: 'backup_save', payload: { ...uno, extra: 'en claro' } });
  assert.equal(r1.ok, true);
  assert.equal(r1.bytes, JSON.stringify(uno).length);
  const id = s.props.get('BACKUP_FILE_ID');
  assert.equal(s.archivos.get(id).nombre, 'Finanzas-Tracker-Backup.enc.json');
  assert.ok(!s.archivos.get(id).contenido.includes('en claro'));
  assert.deepEqual(s.post({ action: 'backup_load' }).payload, uno);
  assert.deepEqual(s.post({ action: 'backup_info' }), {
    ok: true,
    found: true,
    updatedAt: r1.updatedAt,
    bytes: r1.bytes,
  });

  const dos = await cifrar({ accounts: [] }, CLAVE);
  s.post({ action: 'backup_save', payload: dos });
  const previa = s.props.get('BACKUP_PREV_FILE_ID');
  assert.equal(JSON.parse(s.archivos.get(previa).contenido).datos, uno.datos);
  assert.equal(s.props.get('BACKUP_FILE_ID'), id, 'reutiliza el mismo archivo');
  assert.deepEqual(s.post({ action: 'backup_load' }).payload, dos);
  // Un tercer guardado manda a la papelera la copia previa anterior.
  s.post({ action: 'backup_save', payload: uno });
  assert.equal(s.archivos.get(previa).papelera, true);

  // Archivo borrado a mano: se trata como inexistente y se crea otro.
  s.archivos.delete(id);
  assert.equal(s.post({ action: 'backup_info' }).found, false);
  assert.equal(s.post({ action: 'backup_save', payload: dos }).ok, true);
  assert.notEqual(s.props.get('BACKUP_FILE_ID'), id);

  // Rechazos: sin cifrar, token incorrecto, por GET.
  assert.equal(s.post({ action: 'backup_save', payload: { accounts: [] } }).error, 'bad_request');
  assert.equal(s.post({ action: 'backup_save', payload: { ...uno, iteraciones: 1.5 } }).error, 'bad_request');
  assert.equal(s.post({ action: 'backup_save', payload: { ...uno, iv: '' } }).error, 'bad_request');
  assert.equal(s.post({ action: 'backup_load', token: TOKEN_GS + 'x' }).error, 'unauthorized');
  assert.equal(s.post({ action: 'backup_load', token: 'g'.repeat(47) + 'h' }).error, 'unauthorized');
  assert.equal(s.ctx.doGet({ parameter: { token: TOKEN_GS, action: 'backup_info' } }).error, 'bad_request');
  assert.equal(s.ctx.doPost({ postData: { contents: 'null' } }).error, 'bad_request');
});

test('Code.gs: sin Drive guarda en propiedades solo respaldos pequeños', async () => {
  const s = cargarScript({ conDrive: false });
  const chico = await cifrar({ accounts: [] }, CLAVE);
  assert.equal(s.post({ action: 'backup_save', payload: chico }).ok, true);
  assert.deepEqual(s.post({ action: 'backup_load' }).payload, chico);
  assert.equal(s.post({ action: 'backup_info' }).found, true);
  const grande = await cifrar({ relleno: 'x'.repeat(20000) }, CLAVE);
  assert.equal(s.post({ action: 'backup_save', payload: grande }).error, 'drive_unavailable');
});

test('Code.gs: igualConstante_, remitentes y bancos', () => {
  const s = cargarScript();
  assert.equal(s.ctx.igualConstante_('abc', 'abc'), true);
  assert.equal(s.ctx.igualConstante_('abc', 'abd'), false);
  assert.equal(s.ctx.igualConstante_('abc', 'abcd'), false);
  assert.equal(s.ctx.igualConstante_('', ''), true);
  // Un token configurado corto no autoriza aunque coincida.
  s.props.set('TOKEN', 'corto');
  assert.equal(s.post({ action: 'backup_info', token: 'corto' }).error, 'unauthorized');

  const re = s.ctx.remitenteValido_();
  for (const de of [
    'Bancolombia <alertasynotificaciones@an.notificacionesbancolombia.com>',
    'Nequi <notificaciones@nequi.com.co>',
    'Nu <hola@nu.com.co>',
    'Lulo <no-reply@lulobank.com>',
    'Daviplata <x@daviplata.com>',
  ])
    assert.ok(re.test(de), de);
  assert.equal(re.test('Promo <ofertas@tienda.com>'), false);
  s.props.set('REMITENTE_REGEX', 'tienda\\.com');
  assert.equal(s.ctx.remitenteValido_().test('Promo <ofertas@tienda.com>'), true);
  s.props.set('REMITENTE_REGEX', '([');
  assert.equal(s.ctx.remitenteValido_().test('Nequi <x@nequi.com.co>'), true, 'regex inválida → defecto');

  assert.equal(s.ctx.bancoDe_('Nu <hola@nu.com.co>').tag, 'nu');
  assert.equal(s.ctx.bancoDe_('x@tienda.com'), null);
  const correo = (texto) => ({ getPlainBody: () => texto, getBody: () => '' });
  const nequi = s.ctx.bancoDe_('x@nequi.com.co');
  assert.equal(
    s.ctx.extraerTexto_(correo('Te enviaron $50.000 desde 3001234567'), nequi).slice(0, 7),
    'Nequi: ',
  );
  assert.equal(s.ctx.extraerTexto_(correo('Nequi: Recibiste $50.000'), nequi), 'Nequi: Recibiste $50.000');
  assert.equal(s.ctx.extraerTexto_(correo('Conoce nuestras ofertas'), nequi), '');
  // "banco" solo no es el Banco de Bogotá: se antepone el nombre completo.
  const bogota = s.ctx.bancoDe_('x@bancodebogota.com.co');
  assert.match(
    s.ctx.extraerTexto_(correo('Nuestro banco le informa que compraste $75.000 en D1'), bogota),
    /^Banco de Bogot/,
  );
  assert.equal(
    s.ctx.extraerTexto_(correo('Hola. Bancolombia: Compraste $1.000 en X'), s.ctx.bancoDe_('bancolombia')),
    'Bancolombia: Compraste $1.000 en X',
  );
  assert.equal(s.ctx.extraerTexto_(correo('Publicidad'), null), '');
  assert.match(s.ctx.CONSULTA_GMAIL_DEFECTO ?? CODIGO, /from:bancolombia[\s\S]*from:nequi/);
});
