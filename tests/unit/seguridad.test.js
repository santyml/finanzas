import test from 'node:test';
import assert from 'node:assert/strict';
import * as seguridad from '../../js/services/seguridad.js';
import {
  cifrar,
  descifrar,
  exportable,
  prepararRestauracion,
  validarCopia,
} from '../../js/services/backup.js';
import { migrar } from '../../js/services/migraciones.js';
import { celdaCsv } from '../../js/services/exportacion.js';
import { estadisticasMes } from '../../js/domain/movimientos.js';
import { plural, fechaCorta } from '../../js/domain/fechas.js';

test('copia: comprueba el tipo de cada colección y exige ajustes planos', () => {
  for (const campo of [
    'accounts',
    'pockets',
    'transactions',
    'goals',
    'investments',
    'reports',
    'tarjetas',
    'ciclos',
    'comprasDiferidas',
    'deudas',
    'ingesta',
    'reglas',
    'reglasParser',
    'presupuestos',
    'gastosFijos',
    'plantillas',
    'log',
  ]) {
    assert.throws(() => prepararRestauracion({}, { [campo]: {} }, migrar), /no es una lista/);
  }
  for (const settings of [null, [], false, new Date()]) {
    assert.throws(() => validarCopia({ settings }), /settings/);
  }
});

test('restauración: conserva solo la seguridad del dispositivo, sin modificar los originales', () => {
  const settings = {
    pinHash: 'h',
    pinSal: 's',
    pinIteraciones: 310000,
    pinIntentos: 2,
    pinBloqueoHasta: 50,
    biometria: { id: 'local' },
    bloqueoAutoMin: 0,
    bloquearAlOcultar: false,
    segundosGraciaOculto: 0,
    ingesta: { url: 'url local', token: 'token local' },
  };
  const copia = {
    settings: {
      ...Object.fromEntries(Object.keys(settings).map((k) => [k, 'importado'])),
      apiKey: 'clave',
      ingesta: { token: 'externo', url: 'externa', activa: true },
    },
    reports: [
      JSON.parse('{"aiHtml":"html","datos":[{"__proto__":1,"constructor":2,"prototype":3,"valor":4}]}'),
    ],
  };
  const originales = structuredClone({ settings, copia });
  const resultado = prepararRestauracion({ settings }, copia, migrar);
  assert.deepEqual(resultado.reports, [{ datos: [{ valor: 4 }] }]);
  for (const clave of Object.keys(settings)) {
    if (clave !== 'ingesta') assert.deepEqual(resultado.settings[clave], settings[clave]);
  }
  assert.deepEqual(resultado.settings.ingesta, { ...settings.ingesta, activa: true });
  assert.ok(!Object.hasOwn(resultado.settings, 'apiKey'));
  resultado.settings.biometria.id = 'cambiado';
  assert.deepEqual({ settings, copia }, originales);
  const sinSeguridad = prepararRestauracion({}, copia, migrar).settings;
  for (const clave of Object.keys(settings)) {
    if (clave !== 'ingesta') assert.ok(!Object.hasOwn(sinSeguridad, clave));
  }
  assert.deepEqual(sinSeguridad.ingesta, { activa: true });
});

test('restauración: descarta campos opcionales dañados en vez de romper la UI', () => {
  const copia = {
    settings: { alertasDescartadas: 'a1' },
    transactions: [
      { id: 't1', type: 'expense', amount: 1000, date: '2026-12-01', etiquetas: 'viaje' },
      { id: 't2', type: 'expense', amount: 2000, date: '2026-12-02', etiquetas: ['viaje'] },
    ],
    comprasDiferidas: [
      { id: 'c1', tarjetaId: 'tj', montoOriginal: 1000, nCuotas: 2, fechaCompra: '10/01/2026' },
      { id: 'c2', tarjetaId: 'tj', montoOriginal: 1000, nCuotas: 2, fechaCompra: '2026-01-10' },
      { id: 'c3', tarjetaId: 'tj', montoOriginal: 1000, nCuotas: 2, fechaCompra: 20260110 },
    ],
  };
  const r = prepararRestauracion({}, copia, migrar);
  assert.deepEqual(r.settings.alertasDescartadas, []);
  const tx = Object.fromEntries(r.transactions.map((t) => [t.id, t]));
  assert.ok(!Object.hasOwn(tx.t1, 'etiquetas'));
  assert.deepEqual(tx.t2.etiquetas, ['viaje']);
  const compras = Object.fromEntries(r.comprasDiferidas.map((c) => [c.id, c]));
  assert.ok(!Object.hasOwn(compras.c1, 'fechaCompra'));
  assert.equal(compras.c2.fechaCompra, '2026-01-10');
  assert.ok(!Object.hasOwn(compras.c3, 'fechaCompra'));

  for (const alertasDescartadas of [undefined, null, { a: 1 }, 3]) {
    const s = prepararRestauracion({}, { settings: { alertasDescartadas } }, migrar).settings;
    assert.deepEqual(s.alertasDescartadas, []);
  }
  const bien = prepararRestauracion({}, { settings: { alertasDescartadas: ['x'] } }, migrar).settings;
  assert.deepEqual(bien.alertasDescartadas, ['x']);
});

test('CSV: trata fórmulas ocultas como texto y omite celdas compuestas', () => {
  for (const valor of ['  =1', '\0\t+1', '\u001f-2', '\u00a0@x']) assert.equal(celdaCsv(valor), `'${valor}`);
  assert.equal(celdaCsv('\r=1,2'), `"'\r=1,2"`);
  assert.equal(celdaCsv(['=1']), '');
  assert.equal(celdaCsv({ toString: '=1' }), '');
});

test('categorías: los nombres heredados se acumulan como cualquier gasto', () => {
  const tx = ['constructor', '__proto__', 'constructor'].map((category) => ({
    type: 'expense',
    amount: 5,
    date: '2026-12-05',
    category,
  }));
  const { byCategory } = estadisticasMes(tx, '2026-12');
  assert.equal(byCategory.constructor, 10);
  assert.equal(byCategory.__proto__, 5);
});

test('plural y fecha corta en español', () => {
  assert.equal(plural(1, 'día', 'días'), '1 día');
  assert.equal(plural('-1', 'día', 'días'), '-1 día');
  assert.equal(plural(5, 'movimiento', 'movimientos'), '5 movimientos');
  assert.equal(fechaCorta('2026-12-05'), '5 de dic');
  assert.equal(fechaCorta('2024-02-29'), '29 de feb');
  for (const dia of ['2026-02-29', '2026-2-01', null]) assert.equal(fechaCorta(dia), dia ?? '');
});

test('igualdad: contenido completo, longitudes distintas y bytes cero', () => {
  for (const [a, b, esperado] of [
    ['', '', true],
    ['PIN', 'PIN', true],
    ['PIN', 'PiN', false],
    ['a', 'a\0', false],
    ['\ud800', '\ud801', false],
  ]) {
    assert.equal(seguridad.igualTiempoConstante(a, b), esperado);
  }
  for (const [a, b, esperado] of [
    [[0], [0], true],
    [[0], [1], false],
    [[], [0], false],
  ]) {
    assert.equal(seguridad.igualTiempoConstante(Uint8Array.from(a), Uint8Array.from(b)), esperado);
  }
});

test('PIN: sal aleatoria, PBKDF2 actual y vector legado sin pinIteraciones', async () => {
  const { hash, sal, iteraciones } = await seguridad.hashPin('0246');
  assert.equal(iteraciones, 310000);
  assert.equal(atob(sal).length, 16);
  assert.equal(atob(hash).length, 32);
  assert.notEqual((await seguridad.hashPin('0246')).sal, sal);
  const settings = { pinHash: hash, pinSal: sal, pinIteraciones: iteraciones };
  assert.equal(await seguridad.verificarPin('0246', settings), true);
  assert.equal(await seguridad.verificarPin('246', settings), false);
  assert.equal(
    await seguridad.verificarPin('0246', {
      pinSal: 'AAAAAAAAAAAAAAAAAAAAAA==',
      pinHash: '3WG9ZOsEGlcSkpawpdvOQDvza7OI3jsGEydWQGv6Kio=',
    }),
    true,
  );
  assert.equal(await seguridad.verificarPin('0246', {}), false);
  assert.equal(await seguridad.verificarPin('0246', { ...settings, pinSal: '!' }), false);
});

test('intentos: plazos progresivos, vencimiento y limpieza', () => {
  const settings = {};
  assert.equal(seguridad.calcularEsperaBloqueo(0), 0);
  for (const [i, esperaMs] of [0, 0, 15000, 30000, 60000, 300000, 300000].entries()) {
    const ahora = 1000 + i;
    assert.deepEqual(seguridad.registrarIntentoFallido(settings, ahora), {
      intentos: i + 1,
      esperaMs,
      bloqueoHasta: esperaMs ? ahora + esperaMs : 0,
    });
    assert.equal(settings.pinIntentos, i + 1);
    assert.equal(seguridad.tiempoRestanteBloqueo(settings, ahora + 1), Math.max(0, esperaMs - 1));
    assert.equal(seguridad.tiempoRestanteBloqueo(settings, ahora + esperaMs), 0);
  }
  seguridad.limpiarIntentos(settings);
  assert.deepEqual(settings, { pinIntentos: 0 });
  assert.equal(seguridad.tieneBloqueoActivo(settings), false);
  assert.equal(seguridad.tieneBloqueoActivo({ pinHash: 'hash' }), true);
  assert.equal(seguridad.tieneBloqueoActivo({ biometria: { credentialId: 'id' } }), true);
});

const origin = 'https://finanzas.example';
const win = {
  crypto,
  location: { origin },
  PublicKeyCredential: class {
    static async isUserVerifyingPlatformAuthenticatorAvailable() {
      return true;
    }
  },
};

test('disponibilidad biométrica: plataforma, contexto seguro y errores', async () => {
  assert.equal(await seguridad.soportaBiometria(win), true);
  for (const entorno of [
    {},
    { ...win, isSecureContext: false },
    { PublicKeyCredential: {} },
    { PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => false } },
    {
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => {
          throw new Error('Sin acceso');
        },
      },
    },
  ]) {
    assert.equal(await seguridad.soportaBiometria(entorno), false);
  }
});

test('registro y verificación: opciones, retos frescos y rechazo de respuestas manipuladas', async () => {
  const id = Uint8Array.of(251, 255);
  const retos = new Set();
  let cambios = {};
  const nav = {
    credentials: {
      async create({ publicKey }) {
        assert.deepEqual(publicKey.rp, { name: 'Finanzas Tracker', id: 'finanzas.example' });
        assert.equal(publicKey.user.id.byteLength, 16);
        assert.equal(publicKey.user.name, 'Usuario');
        assert.equal(publicKey.user.displayName, 'Usuario');
        assert.deepEqual(publicKey.pubKeyCredParams, [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ]);
        assert.deepEqual(publicKey.authenticatorSelection, {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          userVerification: 'required',
        });
        assert.equal(publicKey.attestation, 'none');
        assert.equal(publicKey.timeout, 60000);
        assert.equal(publicKey.challenge.byteLength, 32);
        retos.add(seguridad.aBase64Url(publicKey.challenge));
        return { rawId: id.buffer, response: { getTransports: () => ['internal'] } };
      },
      async get({ publicKey }) {
        assert.deepEqual(publicKey.allowCredentials, [{ id, type: 'public-key', transports: ['internal'] }]);
        assert.equal(publicKey.userVerification, 'required');
        assert.equal(publicKey.timeout, 60000);
        assert.equal(publicKey.challenge.byteLength, 32);
        const challenge = seguridad.aBase64Url(publicKey.challenge);
        assert.ok(!retos.has(challenge));
        retos.add(challenge);
        const cliente = { challenge, origin, type: 'webauthn.get', ...cambios };
        return { response: { clientDataJSON: new TextEncoder().encode(JSON.stringify(cliente)).buffer } };
      },
    },
  };
  const biometria = await seguridad.registrarBiometria({ nav, win, rpId: 'finanzas.example' });
  assert.deepEqual(biometria, {
    credentialId: '-_8',
    creadoEn: new Date(biometria.creadoEn).toISOString(),
    transports: ['internal'],
  });
  const verificar = () => seguridad.verificarBiometria(biometria, { nav, win });
  assert.equal(await verificar(), true);
  for (const [alteracion, error] of [
    [{ challenge: 'otro' }, /reto/],
    [{ origin: 'https://otro.example' }, /origen/],
    [{ type: 'webauthn.create' }, /Tipo/],
  ]) {
    cambios = alteracion;
    await assert.rejects(verificar(), error);
  }
  nav.credentials.get = async () => ({ response: { clientDataJSON: Uint8Array.of(0) } });
  await assert.rejects(verificar(), /inválidos/);
  await assert.rejects(seguridad.verificarBiometria(null, { nav, win }), /registrada/);
});

test('biometría: cancelación del navegador y ausencia de credencial', async () => {
  for (const [solicitar, error] of [
    [async () => null, /credencial/],
    [
      async () => {
        throw Object.assign(new Error(), { name: 'NotAllowedError' });
      },
      /cancelada/,
    ],
  ]) {
    const nav = { credentials: { create: solicitar, get: solicitar } };
    await assert.rejects(seguridad.registrarBiometria({ nav, win }), error);
    await assert.rejects(seguridad.verificarBiometria({ credentialId: 'AQ' }, { nav, win }), error);
  }
});

test('control: cada actividad renueva el plazo; detener desarma eventos y temporizador', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const doc = new globalThis.EventTarget();
  const motivos = [];
  let activo = true;
  const control = seguridad.crearControlBloqueo({
    doc,
    minutosInactividad: 1,
    estaActivo: () => activo,
    alBloquear: (m) => motivos.push(m),
  });
  for (const evento of ['pointerdown', 'keydown', 'touchstart']) {
    t.mock.timers.tick(59999);
    doc.dispatchEvent(new Event(evento));
  }
  t.mock.timers.tick(59999);
  assert.deepEqual(motivos, []);
  t.mock.timers.tick(1);
  assert.deepEqual(motivos, ['inactividad']);
  control.reiniciar();
  activo = false;
  t.mock.timers.tick(60000);
  activo = true;
  control.bloquearAhora();
  control.reiniciar();
  control.detener();
  doc.dispatchEvent(new Event('pointerdown'));
  control.reiniciar();
  t.mock.timers.tick(60000);
  assert.deepEqual(motivos, ['inactividad', 'manual']);
});

test('segundo plano: antes y justo al vencer la gracia, sin gracia y opción desactivada', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  for (const [gracia, tiempo, habilitado, bloquea] of [
    [15, 14999, true, false],
    [15, 15000, true, true],
    [0, 0, true, true],
    [0, 100, false, false],
  ]) {
    const doc = new globalThis.EventTarget();
    const motivos = [];
    const control = seguridad.crearControlBloqueo({
      doc,
      minutosInactividad: 0,
      segundosGraciaOculto: gracia,
      bloquearAlOcultar: habilitado,
      alBloquear: (m) => motivos.push(m),
    });
    const visibilidad = (oculto) => {
      doc.hidden = oculto;
      doc.dispatchEvent(new Event('visibilitychange'));
    };
    visibilidad(true);
    t.mock.timers.tick(tiempo);
    visibilidad(false);
    visibilidad(false);
    control.detener();
    visibilidad(true);
    t.mock.timers.tick(15000);
    visibilidad(false);
    assert.deepEqual(motivos, bloquea ? ['segundo_plano'] : []);
  }
});

test('exportable elimina secretos y conserva preferencias y original', () => {
  const settings = {
    pinHash: 'h',
    pinSal: 's',
    pinIteraciones: 310000,
    pinIntentos: 2,
    pinBloqueoHasta: 1,
    biometria: { credentialId: 'id' },
    nube: { clave: 'c', activa: true },
    apiKey: 'k',
    ingesta: { token: 't', url: 'u', activa: true },
  };
  const original = structuredClone(settings);
  assert.deepEqual(exportable({ settings }), {
    settings: { ingesta: { activa: true }, nube: { activa: true } },
  });
  assert.deepEqual(settings, original);
  assert.deepEqual(exportable({}), {});
});

test('descifrado: iteraciones del paquete, valor por defecto y rechazo de manipulación', async () => {
  const clave = 'clave-larga';
  const paquete = {
    formato: 'finanzas-cifrado-v1',
    iteraciones: 100000,
    sal: 'AAAAAAAAAAAAAAAAAAAAAA==',
    iv: 'AAAAAAAAAAAAAAAA',
    datos: 'tpgtU/GmqZyuW62NsmatOx6hSYM1x/SKrdze',
  };
  assert.deepEqual(await descifrar(paquete, clave), { saldo: 7 });
  const sinIteraciones = await cifrar({ saldo: 8 }, clave);
  delete sinIteraciones.iteraciones;
  assert.deepEqual(await descifrar(sinIteraciones, clave), { saldo: 8 });
  await assert.rejects(descifrar(paquete, ''), /escribe su clave/);
  await assert.rejects(descifrar(null, clave), /dañado/);
  for (const cambio of [
    { formato: 'otro' },
    { sal: '' },
    { iv: null },
    { datos: ' ' },
    { datos: '%%%%' },
    { sal: '**' },
    { iv: 'AA==' },
    { iteraciones: 100001 },
  ]) {
    await assert.rejects(descifrar({ ...paquete, ...cambio }, clave), /dañado/);
  }
  for (const iteraciones of [99999, 1000001, '100000', 100000.5, null]) {
    await assert.rejects(descifrar({ ...paquete, iteraciones }, clave), /iteraciones/);
  }
});

test('restaurar una copia conserva los mensajes del banco sincronizados después de ella', () => {
  const copia = {
    transactions: [
      {
        id: 'm1',
        type: 'expense',
        amount: 50000,
        date: '2026-11-30',
        origen: 'manual',
        estado: 'confirmado',
      },
    ],
    ingesta: [{ rowId: 'r1', estado: 'importado', movimientoId: null }],
    settings: { sync: { cursor: 'viejo', ackPendientes: [] } },
  };
  const actuales = {
    settings: { sync: { cursor: 'nuevo', ackPendientes: [] } },
    ingesta: [
      { rowId: 'r1', estado: 'importado', movimientoId: null },
      { rowId: 'r2', estado: 'importado', movimientoId: 'g2' },
      { rowId: 'r3', estado: 'importado', movimientoId: 'g3' },
    ],
    transactions: [
      {
        id: 'g2',
        type: 'expense',
        amount: 80000,
        date: '2026-12-08',
        origen: 'gmail',
        estado: 'confirmado',
        fuentes: [{ fuente: 'gmail', rowId: 'r2' }],
      },
      // Equivale al registro manual de la copia: queda por revisar para no contar doble.
      {
        id: 'g3',
        type: 'expense',
        amount: 50000,
        date: '2026-11-30',
        origen: 'gmail',
        estado: 'confirmado',
        fuentes: [{ fuente: 'gmail', rowId: 'r3' }],
      },
    ],
  };
  const r = prepararRestauracion(actuales, copia, migrar);
  assert.deepEqual(
    r.ingesta.map((i) => i.rowId),
    ['r1', 'r2', 'r3'],
  );
  const g2 = r.transactions.find((t) => t.id === 'g2');
  const g3 = r.transactions.find((t) => t.id === 'g3');
  assert.equal(g2.estado, 'confirmado');
  assert.equal(g3.estado, 'pendiente_revision');
  assert.equal(g3.conciliarCon, 'm1');
  assert.equal(r.settings.sync.cursor, 'nuevo');
});

test('restaurar: un cobro fijo con día inválido queda pausado en vez de romper Inicio', () => {
  const r = prepararRestauracion(
    {},
    { gastosFijos: [{ id: 'f', nombre: 'Arriendo', monto: 100, dia: 5 }] },
    migrar,
  );
  assert.equal(r.gastosFijos[0].activo, false);
  assert.equal(r.gastosFijos[0].diaMes, 1);
});

test('restaurar trae las partes divididas, la compra a cuotas y sus intereses de lo sincronizado', () => {
  const actuales = {
    ingesta: [{ rowId: 'r1', estado: 'importado', movimientoId: 'g' }],
    transactions: [
      {
        id: 'g',
        type: 'expense',
        amount: 70000,
        date: '2026-12-01',
        origen: 'gmail',
        estado: 'confirmado',
        tarjetaId: 'visa',
        fuentes: [{ fuente: 'gmail', rowId: 'r1' }],
      },
      {
        id: 'g2',
        type: 'expense',
        amount: 30000,
        date: '2026-12-01',
        origen: 'gmail',
        estado: 'confirmado',
        tarjetaId: 'visa',
        divididoDe: 'g',
        fuentes: [],
      },
      {
        id: 'int',
        type: 'interes',
        amount: 2000,
        date: '2026-12-25',
        origen: 'causacion',
        estado: 'confirmado',
        tarjetaId: 'visa',
        diferidaId: 'd1',
        causacionId: 'diferida:d1:1',
      },
    ],
    comprasDiferidas: [{ id: 'd1', movimientoId: 'g', tarjetaId: 'visa', montoOriginal: 100000, nCuotas: 6 }],
  };
  const r = prepararRestauracion(actuales, { transactions: [], ingesta: [], comprasDiferidas: [] }, migrar);
  assert.deepEqual(r.transactions.map((t) => t.id).sort(), ['g', 'g2', 'int']);
  assert.deepEqual(
    r.comprasDiferidas.map((c) => c.id),
    ['d1'],
  );
});

test('restaurar en un dispositivo nuevo conserva el cursor de la copia y no revive lo descartado', () => {
  const copia = {
    transactions: [
      { id: 'm', type: 'expense', amount: 50000, date: '2026-12-01', origen: 'manual', estado: 'confirmado' },
    ],
    ingesta: [],
    settings: { sync: { cursor: '450', ackPendientes: ['a'], ultima: '2026-12-01T10:00:00' } },
  };
  const actuales = {
    settings: { sync: { cursor: null, ackPendientes: [], ultima: null } },
    ingesta: [{ rowId: 'r9', estado: 'descartado', movimientoId: 'g' }],
    transactions: [
      {
        id: 'g',
        type: 'expense',
        amount: 50000,
        date: '2026-12-01',
        origen: 'gmail',
        estado: 'descartado',
        fuentes: [{ fuente: 'gmail', rowId: 'r9' }],
      },
    ],
  };
  const r = prepararRestauracion(actuales, copia, migrar);
  assert.equal(r.settings.sync.cursor, '450');
  assert.equal(r.settings.sync.ultima, '2026-12-01T10:00:00');
  const g = r.transactions.find((t) => t.id === 'g');
  assert.equal(g.estado, 'descartado');
  assert.equal(g.conciliarCon, undefined);
});

test('restaurar un JSON que no es respaldo ({} u otra app) no borra el libro', () => {
  assert.throws(
    () => prepararRestauracion({ accounts: [{ id: 'a', startBalance: 1000000 }] }, {}, migrar),
    /no es un respaldo/,
  );
  assert.throws(
    () => prepararRestauracion({}, { nombre: 'otra app', items: [] }, migrar),
    /no es un respaldo/,
  );
});

test('restaurar trae la cuenta nueva de un movimiento sincronizado después de la copia', () => {
  const copia = { accounts: [{ id: 'a', name: 'Banco', startBalance: 0 }], transactions: [], ingesta: [] };
  const actuales = {
    accounts: [
      { id: 'a', name: 'Banco', startBalance: 0 },
      { id: 'n', name: 'Nómina', startBalance: 0 },
    ],
    ingesta: [{ rowId: 'r', estado: 'importado', movimientoId: 'g' }],
    transactions: [
      {
        id: 'g',
        type: 'income',
        amount: 900000,
        date: '2026-12-08',
        accountId: 'n',
        origen: 'gmail',
        estado: 'confirmado',
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
    ],
  };
  const r = prepararRestauracion(actuales, copia, migrar);
  assert.ok(r.accounts.some((a) => a.id === 'n'));
});

test('restaurar: el correo sincronizado se une al mismo cargo que la copia trajo del extracto', () => {
  const cargo = {
    type: 'expense',
    amount: 120000,
    date: '2026-12-03',
    comercio: 'EXITO',
    accountId: 'a',
    estado: 'confirmado',
  };
  const copia = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 0 }],
    ingesta: [],
    transactions: [{ ...cargo, id: 'csv1', origen: 'importacion', fuentes: [{ fuente: 'csv', hash: 'h' }] }],
  };
  const actuales = {
    accounts: copia.accounts,
    ingesta: [{ rowId: 'r', estado: 'importado', movimientoId: 'g' }],
    transactions: [
      { ...cargo, id: 'g', origen: 'gmail', hora: '10:00', fuentes: [{ fuente: 'gmail', rowId: 'r' }] },
    ],
  };
  const r = prepararRestauracion(actuales, copia, migrar);
  assert.equal(r.transactions.filter((t) => t.estado === 'confirmado').length, 1);
  assert.equal(r.ingesta.find((i) => i.rowId === 'r').movimientoId, 'csv1');
});

test('restaurar: un movimiento que la copia ya tenía recupera el plan de cuotas que el correo le agregó', () => {
  const base = {
    id: 'm1',
    type: 'expense',
    amount: 1200000,
    date: '2026-12-01',
    comercio: 'TV',
    tarjetaId: 'v',
    estado: 'confirmado',
    origen: 'gmail',
  };
  const copia = {
    tarjetas: [{ id: 'v' }],
    ingesta: [],
    comprasDiferidas: [],
    transactions: [{ ...base, fuentes: [] }],
  };
  const actuales = {
    tarjetas: [{ id: 'v' }],
    ingesta: [{ rowId: 'r', estado: 'importado', movimientoId: 'm1' }],
    comprasDiferidas: [{ id: 'd', movimientoId: 'm1', tarjetaId: 'v', nCuotas: 6, cuotasPagadas: 0 }],
    transactions: [
      { ...base, esCuota: true, cuotaInfo: { nCuotas: 6 }, fuentes: [{ fuente: 'gmail', rowId: 'r' }] },
    ],
  };
  const r = prepararRestauracion(actuales, copia, migrar);
  assert.equal(r.comprasDiferidas.length, 1);
  assert.equal(r.transactions[0].esCuota, true);
});

test('restaurar: al unir el correo con el cargo de la copia también llega su plan de cuotas', () => {
  const cargo = {
    type: 'expense',
    amount: 600000,
    date: '2026-12-03',
    comercio: 'TV',
    tarjetaId: 'v',
    estado: 'confirmado',
  };
  const copia = {
    tarjetas: [{ id: 'v' }],
    ingesta: [],
    comprasDiferidas: [],
    transactions: [{ ...cargo, id: 'csv1', origen: 'importacion', fuentes: [{ fuente: 'csv', hash: 'h' }] }],
  };
  const actuales = {
    tarjetas: [{ id: 'v' }],
    ingesta: [{ rowId: 'r', estado: 'importado', movimientoId: 'g' }],
    comprasDiferidas: [{ id: 'd', movimientoId: 'g', tarjetaId: 'v', nCuotas: 6 }],
    transactions: [
      {
        ...cargo,
        id: 'g',
        origen: 'gmail',
        esCuota: true,
        cuotaInfo: { nCuotas: 6 },
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
      {
        id: 'int',
        type: 'interes',
        amount: 6000,
        date: '2026-12-05',
        tarjetaId: 'v',
        diferidaId: 'd',
        origen: 'causacion',
        estado: 'confirmado',
      },
    ],
  };
  const r = prepararRestauracion(actuales, copia, migrar);
  assert.equal(r.comprasDiferidas[0]?.movimientoId, 'csv1');
  assert.ok(r.transactions.some((t) => t.id === 'int'));
});
