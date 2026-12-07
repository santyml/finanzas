/**
 * Code.gs corre en Google; aquí se ejecuta con dobles mínimos de las APIs de Apps Script para
 * verificar el contrato: POST con token en el cuerpo, cursor estable y archivo de filas viejas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const CODIGO = readFileSync(new URL('../../integraciones/apps_script/Code.gs', import.meta.url), 'utf8');
const TOKEN = 't'.repeat(48);

function crearHoja() {
  const celdas = [
    ['rowId', 'source', 'messageId', 'receivedAt', 'senderTag', 'textoRelevante', 'estado', 'ackEn'],
  ];
  const metricas = { setValues: 0, setValue: 0, formatos: [] };
  const rango = (r, c, nr = 1, nc = 1) => ({
    getValues: () => celdas.slice(r - 1, r - 1 + nr).map((f) => f.slice(c - 1, c - 1 + nc)),
    setValues: (v) => {
      metricas.setValues++;
      v.forEach((fila, i) => {
        celdas[r - 1 + i] ??= Array(8).fill('');
        fila.forEach((x, j) => (celdas[r - 1 + i][c - 1 + j] = x));
      });
    },
    setValue: (x) => {
      metricas.setValue++;
      celdas[r - 1][c - 1] = x;
    },
    setNumberFormat: (fmt) => {
      metricas.formatos.push({ r, c, nr, nc, fmt });
    },
    clearContent: () => {
      for (let i = 0; i < nr; i++)
        for (let j = 0; j < nc; j++) if (celdas[r - 1 + i]) celdas[r - 1 + i][c - 1 + j] = '';
    },
  });
  return {
    celdas,
    metricas,
    getLastRow: () => {
      let n = celdas.length;
      while (n > 1 && celdas[n - 1].every((x) => x === '')) n--;
      return n;
    },
    getRange: rango,
    // appendRow escribe después de la última fila con datos, como en Sheets.
    appendRow(fila) {
      const n = this.getLastRow();
      celdas[n] = fila.map((x) => (typeof x === 'string' ? x.replace(/^'/, '') : x));
    },
  };
}

function crearMensaje({ id, fecha, de = 'Bancolombia <alertasynotificaciones@an.notificacionesbancolombia.com>', texto }) {
  const dateObj = new Date(fecha);
  return {
    getId: () => id,
    getDate: () => dateObj,
    getFrom: () => de,
    getPlainBody: () => texto,
    getBody: () => '',
  };
}

function crearHilo(mensajes) {
  const etiquetas = new Set();
  return {
    etiquetas,
    getMessages: () => mensajes,
    addLabel: (et) => etiquetas.add(et.nombre),
  };
}

function cargarScript({
  hilos = [],
  conBatchGmail = true,
  enSearch = null,
  ahoraMs = null,
} = {}) {
  const props = new Map([
    ['SHEET_ID', 'hoja'],
    ['TOKEN', TOKEN],
  ]);
  const cacheMap = new Map();
  const hoja = crearHoja();
  const triggers = [];
  const logs = [];
  const busquedas = [];
  const etiquetas = new Map();
  let bloqueos = 0;
  let relojMs = ahoraMs;

  const crearEtiqueta = (nombre) => {
    const et = { nombre, hilosEtiquetados: 0 };
    if (conBatchGmail) {
      et.addToThreads = (lista) => {
        et.hilosEtiquetados += lista.length;
        lista.forEach((h) => h.etiquetas.add(nombre));
      };
    }
    etiquetas.set(nombre, et);
    return et;
  };

  const GmailApp = {
    getUserLabelByName: (nombre) => etiquetas.get(nombre) ?? null,
    createLabel: (nombre) => crearEtiqueta(nombre),
    search: (query, start = 0, max = 50) => {
      busquedas.push({ query, start, max });
      if (enSearch) enSearch({ query, start, max, busquedas });
      const mAfter = /after:(\d{4}\/\d{2}\/\d{2})/.exec(query);
      const mBefore = /before:(\d{4}\/\d{2}\/\d{2})/.exec(query);
      const afterMs = mAfter ? Date.parse(mAfter[1].replace(/\//g, '-') + 'T00:00:00Z') : -Infinity;
      const beforeMs = mBefore ? Date.parse(mBefore[1].replace(/\//g, '-') + 'T00:00:00Z') : Infinity;
      const filtrados = hilos.filter((h) =>
        h.getMessages().some((m) => {
          const t = m.getDate().getTime();
          return t >= afterMs && t < beforeMs;
        }),
      );
      return filtrados.slice(start, start + max);
    },
  };
  if (conBatchGmail) {
    GmailApp.getMessagesForThreads = (lista) => lista.map((h) => h.getMessages());
  }

  const ScriptApp = {
    getProjectTriggers: () => [...triggers],
    deleteTrigger: (t) => {
      const idx = triggers.indexOf(t);
      if (idx >= 0) triggers.splice(idx, 1);
    },
    newTrigger: (fn) => {
      const cfg = { handler: fn, minutos: null, dias: null, hora: null };
      const builder = {
        timeBased: () => builder,
        everyMinutes: (m) => {
          cfg.minutos = m;
          return builder;
        },
        everyDays: (d) => {
          cfg.dias = d;
          return builder;
        },
        atHour: (h) => {
          cfg.hora = h;
          return builder;
        },
        create: () => {
          const trig = { ...cfg, getHandlerFunction: () => cfg.handler };
          triggers.push(trig);
          return trig;
        },
      };
      return builder;
    },
  };

  const ctx = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k) ?? null,
        setProperty: (k, v) => props.set(k, v),
        deleteProperty: (k) => props.delete(k),
      }),
    },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => hoja }) },
    LockService: {
      getScriptLock: () => ({
        waitLock() {
          bloqueos++;
        },
        releaseLock() {},
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => {
          if (v === '') cacheMap.delete(k);
          else cacheMap.set(k, String(v));
        },
        remove: (k) => cacheMap.delete(k),
      }),
    },
    GmailApp,
    ScriptApp,
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }),
    },
    Utilities: {
      formatDate: (d) => new Date(d).toISOString(),
      computeDigest: (_a, t) => Array.from(createHash('sha256').update(t).digest()),
      DigestAlgorithm: { SHA_256: 'sha' },
      getUuid: () => crypto.randomUUID(),
    },
    Logger: { log: (m) => logs.push(String(m)) },
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(CODIGO, ctx);
  const VmDate = vm.runInContext('Date', ctx);
  const realNow = VmDate.now.bind(VmDate);
  VmDate.now = () => (relojMs == null ? realNow() : relojMs);
  const fijarReloj = (ms) => {
    relojMs = ms;
  };
  const avanzarReloj = (ms) => {
    relojMs = (relojMs == null ? realNow() : relojMs) + ms;
  };
  const post = (cuerpo) =>
    ctx.doPost({ postData: { contents: JSON.stringify({ token: TOKEN, ...cuerpo }) } });
  // Agrega una fila como lo hace la captura de Gmail.
  let n = 0;
  const correo = (text, receivedAt) => ({
    rowId: ctx.agregarFila_('gmail', `m_${++n}`, new Date(receivedAt), 'bancolombia', text),
  });
  return {
    ctx,
    hoja,
    props,
    cacheMap,
    triggers,
    logs,
    busquedas,
    etiquetas,
    post,
    correo,
    fijarReloj,
    avanzarReloj,
    getBloqueos: () => bloqueos,
  };
}

test('Apps Script: ping, pending y ack por POST con el token en el cuerpo', () => {
  const s = cargarScript();
  assert.equal(s.correo('Bancolombia: Compraste $1.000 en X', '2026-11-01T10:00:00-05:00').rowId, 'r_000001');
  assert.equal(s.post({ action: 'ping' }).pendientes, 1);
  const p = s.post({ action: 'pending', cursor: '', limit: 50 });
  assert.deepEqual(
    p.items.map((i) => i.rowId),
    ['r_000001'],
  );
  assert.equal(p.cursor, '1');
  assert.equal(s.post({ action: 'ack', ids: 'r_000001' }).acked, 1);
  assert.equal(s.post({ action: 'ping' }).pendientes, 0);
  assert.equal(s.post({ action: 'ping', token: 'x'.repeat(48) }).error, 'unauthorized');
  // Un POST sin acción (como el antiguo envío de mensajes desde el celular) se rechaza.
  assert.equal(s.post({ source: 'x', text: 'Bancolombia: Compraste $1' }).error, 'bad_request');
  // GET sigue funcionando para apps anteriores a 5.2.
  assert.equal(s.ctx.doGet({ parameter: { token: TOKEN, action: 'ping' } }).ok, true);
});

test('Apps Script: archivar lo importado viejo no mueve el cursor ni repite rowId', () => {
  const s = cargarScript();
  const viejo = new Date(Date.now() - 200 * 86400000).toISOString();
  const nuevo = new Date().toISOString();
  s.correo('Bancolombia: A $1', viejo);
  s.correo('Bancolombia: B $2', viejo);
  s.correo('Bancolombia: C $3', nuevo);
  s.post({ action: 'ack', ids: 'r_000001,r_000002' });
  const antes = s.post({ action: 'pending', cursor: '', limit: 50 });
  assert.deepEqual(
    antes.items.map((i) => i.rowId),
    ['r_000003'],
  );

  s.ctx.purgarTexto();
  assert.equal(s.hoja.getLastRow(), 2, 'solo queda la fila sin confirmar');

  // Un correo nuevo no reutiliza números ya entregados, y el cursor anterior sigue sirviendo.
  assert.equal(s.correo('Bancolombia: D $4', nuevo).rowId, 'r_000004');
  const despues = s.post({ action: 'pending', cursor: antes.cursor, limit: 50 });
  assert.deepEqual(
    despues.items.map((i) => i.rowId),
    ['r_000004'],
  );
  // Desde cero devuelve todo lo pendiente, sin huecos.
  const todo = s.post({ action: 'pending', cursor: '', limit: 50 });
  assert.deepEqual(
    todo.items.map((i) => i.rowId),
    ['r_000003', 'r_000004'],
  );
});

test('Apps Script: una hoja existente sin contador continúa la numeración', () => {
  const s = cargarScript();
  s.correo('Bancolombia: A $1', new Date().toISOString());
  s.correo('Bancolombia: B $2', new Date().toISOString());
  s.props.delete('ULTIMO_ROW'); // como una instalación anterior a 5.2
  assert.equal(s.correo('Bancolombia: C $3', new Date().toISOString()).rowId, 'r_000003');
});

test('Apps Script: accionAck_ escribe en lote y repetir ack no reescribe', () => {
  const s = cargarScript();
  const ahora = new Date().toISOString();
  s.correo('Bancolombia: A $1', ahora);
  s.correo('Bancolombia: B $2', ahora);
  s.correo('Bancolombia: C $3', ahora);
  s.correo('Bancolombia: D $4', ahora);
  s.hoja.metricas.setValues = 0;

  // Confirmar filas 1, 2 y 4 en un solo setValues (la fila 3 debe seguir "nuevo").
  const r = s.post({ action: 'ack', ids: 'r_000001,r_000002,r_000004' });
  assert.deepEqual(r, { ok: true, acked: 3 });
  assert.equal(s.hoja.metricas.setValues, 1, 'escribe todo el lote en una sola llamada');
  assert.equal(s.hoja.celdas[1][6], 'importado');
  assert.equal(s.hoja.celdas[2][6], 'importado');
  assert.equal(s.hoja.celdas[3][6], 'nuevo');
  assert.equal(s.hoja.celdas[4][6], 'importado');

  // Repetir el mismo ack cuenta como confirmado, pero no reescribe.
  const r2 = s.post({ action: 'ack', ids: ['r_000001', 'r_000004'] });
  assert.deepEqual(r2, { ok: true, acked: 2 });
  assert.equal(s.hoja.metricas.setValues, 1, 'sin escrituras adicionales al repetir ack');
});

test('Apps Script: purgarTextoViejo_ escribe en lote y conserva filas recientes o sin confirmar', () => {
  const s = cargarScript();
  const viejo = new Date(Date.now() - 45 * 86400000).toISOString();
  const nuevo = new Date().toISOString();
  s.correo('Bancolombia: Viejo 1 $100', viejo);
  s.correo('Bancolombia: Pendiente $200', viejo);
  s.correo('Bancolombia: Viejo 2 $300', viejo);
  s.correo('Bancolombia: Reciente $400', nuevo);
  s.post({ action: 'ack', ids: 'r_000001,r_000003,r_000004' });
  s.hoja.metricas.setValues = 0;
  s.hoja.metricas.setValue = 0;

  s.ctx.purgarTextoViejo_();
  assert.equal(s.hoja.metricas.setValues, 1, 'purga todas las filas en un solo setValues');
  assert.equal(s.hoja.metricas.setValue, 0, 'no escribe celda por celda');
  assert.equal(s.hoja.celdas[1][5], '');
  assert.equal(s.hoja.celdas[2][5], 'Bancolombia: Pendiente $200');
  assert.equal(s.hoja.celdas[3][5], '');
  assert.equal(s.hoja.celdas[4][5], 'Bancolombia: Reciente $400');
});

test('Apps Script: consultaBaseRemitentes_ limpia operadores temporales y actualizarConsultaTodosLosBancos actualiza la propiedad', () => {
  const s = cargarScript();
  assert.match(s.ctx.consultaBaseRemitentes_(), /from:bancolombia/);
  assert.doesNotMatch(s.ctx.consultaBaseRemitentes_(), /newer_than:/);

  s.props.set('CONSULTA_GMAIL', '(from:bancolombia OR from:nequi) newer_than:7d after:2026/01/01 before:2026/02/01 older_than:1d');
  assert.equal(s.ctx.consultaBaseRemitentes_(), '(from:bancolombia OR from:nequi)');

  s.props.set('CONSULTA_GMAIL', 'newer_than:7d');
  assert.match(s.ctx.consultaBaseRemitentes_(), /from:lulobank/, 'hace fallback a CONSULTA_REMITENTES_DEFECTO');

  s.props.set('CONSULTA_GMAIL', 'from:bancolombia newer_than:7d');
  const nueva = s.ctx.actualizarConsultaTodosLosBancos();
  assert.equal(s.props.get('CONSULTA_GMAIL'), nueva);
  assert.match(nueva, /from:bancolombia/);
  assert.match(nueva, /from:nequi/);
  assert.match(nueva, /from:daviplata/);
  assert.match(nueva, /from:nu\.com\.co/);
  assert.match(nueva, /from:lulobank/);
  assert.match(nueva, /from:bancodebogota/);
  assert.match(nueva, /newer_than:7d/);
});

test('Apps Script: capturarGmail escribe en lote (con y sin API batch de GmailApp)', () => {
  const ahora = new Date().toISOString();
  const hace20Dias = new Date(Date.now() - 20 * 86400000).toISOString();
  const h1 = crearHilo([
    crearMensaje({ id: 'g1', fecha: ahora, texto: 'Bancolombia: Compraste $10.000 en TIENDA 1' }),
    crearMensaje({ id: 'g2', fecha: ahora, de: 'Nequi <alertas@nequi.com.co>', texto: 'Recibiste $25.000 de ANA' }),
    crearMensaje({ id: 'g_viejo', fecha: hace20Dias, texto: 'Bancolombia: Compraste $5.000 en VIEJO' }),
    crearMensaje({ id: 'g_promo', fecha: ahora, de: 'Promo <ofertas@tienda.com>', texto: 'Compraste $1.000' }),
  ]);
  const s = cargarScript({ hilos: [h1], conBatchGmail: true });
  s.ctx.capturarGmail();
  assert.equal(s.hoja.getLastRow(), 3, 'agrega 2 mensajes válidos');
  assert.equal(s.hoja.metricas.setValues, 1, 'escribe ambos en un solo setValues');
  assert.equal(s.getBloqueos(), 1, 'adquiere el bloqueo una sola vez');
  assert.ok(h1.etiquetas.has('FINANZAS_PROCESADO'));
  assert.ok(s.hoja.metricas.formatos.some((f) => f.c === 6 && f.fmt === '@'));

  // Repetir captura no duplica.
  s.ctx.capturarGmail();
  assert.equal(s.hoja.getLastRow(), 3);

  // Fallback cuando GmailApp.getMessagesForThreads y etiqueta.addToThreads no existen.
  const h2 = crearHilo([
    crearMensaje({ id: 'g3', fecha: ahora, texto: 'Bancolombia: Compraste $30.000 en TIENDA 2' }),
  ]);
  const sFallback = cargarScript({ hilos: [h2], conBatchGmail: false });
  sFallback.ctx.capturarGmail();
  assert.equal(sFallback.hoja.getLastRow(), 2);
  assert.ok(h2.etiquetas.has('FINANZAS_PROCESADO'));
});

test('Apps Script: iniciarImportacionHistorica pagina ventanas mensuales, filtra rango y borra trigger al completar', () => {
  // 55 hilos en enero (fuerza 2 páginas de 50 + 5) y 2 hilos en febrero + 1 fuera de rango en diciembre.
  const hilos = [];
  for (let i = 1; i <= 55; i++) {
    const dia = String(((i - 1) % 28) + 1).padStart(2, '0');
    hilos.push(
      crearHilo([
        crearMensaje({
          id: `ene_${i}`,
          fecha: `2026-01-${dia}T12:00:00-05:00`,
          texto: `Bancolombia: Compraste $${i}.000 en COMERCIO ${i}`,
        }),
      ]),
    );
  }
  hilos.push(
    crearHilo([
      crearMensaje({
        id: 'feb_nequi',
        fecha: '2026-02-10T15:30:00-05:00',
        de: 'Nequi <notificaciones@nequi.com.co>',
        texto: 'Te enviaron $40.000 desde 3001234567',
      }),
      // Mismo hilo con un correo fuera del rango solicitado (marzo): debe filtrarse por [desdeMs, hastaMs).
      crearMensaje({
        id: 'mar_fuera',
        fecha: '2026-03-05T10:00:00-05:00',
        de: 'Nequi <notificaciones@nequi.com.co>',
        texto: 'Te enviaron $99.000 desde 3001234567',
      }),
    ]),
  );
  hilos.push(
    crearHilo([
      crearMensaje({
        id: 'feb_nu',
        fecha: '2026-02-20T22:30:00-05:00',
        de: 'Nu <hola@nu.com.co>',
        texto: 'Nu: Pagaste $15.000 en CAFE',
      }),
    ]),
  );
  hilos.push(
    crearHilo([
      crearMensaje({
        id: 'dic_fuera',
        fecha: '2025-12-31T23:59:00-05:00',
        texto: 'Bancolombia: Compraste $9.000 en ANTERIOR',
      }),
    ]),
  );

  const s = cargarScript({ hilos });
  // Agregar un disparador previo de capturarGmail para verificar que no se toca.
  s.ctx.ScriptApp.newTrigger('capturarGmail').timeBased().everyMinutes(10).create();

  const estado = s.ctx.iniciarImportacionHistorica('2026-01-01', '2026-02-20');
  assert.equal(estado.estado, 'completado');
  assert.equal(estado.ventanas.length, 2, 'enero y febrero');
  assert.equal(estado.filasAgregadas, 57, '55 de enero + 2 de febrero');
  assert.equal(s.hoja.getLastRow(), 58, 'encabezado + 57 filas');
  assert.ok(
    s.busquedas.some((b) => b.start === 0) && s.busquedas.some((b) => b.start === 50),
    'paginó con offset 0 y 50 dentro de enero',
  );
  assert.deepEqual(
    s.triggers.map((t) => t.getHandlerFunction()),
    ['capturarGmail'],
    'borró el trigger de backfill al completar y conservó el de capturarGmail',
  );
  assert.deepEqual(s.ctx.estadoImportacionHistorica().estado, 'completado');

  // Ningún mensaje fuera de rango entró.
  const idsHoja = s.hoja.celdas.slice(1).map((f) => f[2]);
  assert.ok(!idsHoja.includes('dic_fuera'));
  assert.ok(!idsHoja.includes('mar_fuera'));
  assert.ok(idsHoja.includes('feb_nu'), 'incluye compra nocturna del último día en hora Bogotá');
});

test('Apps Script: corte por presupuesto, lease, protección de archivarFilas_ y reanudación idempotente', () => {
  const hilos = [
    crearHilo([
      crearMensaje({ id: 'h_oct_1', fecha: '2025-10-05T10:00:00-05:00', texto: 'Bancolombia: Compraste $10.000 en OCT1' }),
    ]),
    crearHilo([
      crearMensaje({ id: 'h_nov_1', fecha: '2025-11-10T10:00:00-05:00', texto: 'Bancolombia: Compraste $20.000 en NOV1' }),
    ]),
    crearHilo([
      crearMensaje({ id: 'h_dic_1', fecha: '2025-12-15T10:00:00-05:00', texto: 'Bancolombia: Compraste $30.000 en DIC1' }),
    ]),
  ];
  let reloj = Date.parse('2026-04-01T12:00:00-05:00');
  const s = cargarScript({
    hilos,
    ahoraMs: reloj,
    enSearch: () => {
      // Cada página consume 150s simulados.
      reloj += 150000;
      s.fijarReloj(reloj);
    },
  });
  // Presupuesto blando de 200s -> procesa 1 página (150s < 200s), al intentar la 2da ya van 150s y procesa 2da?
  // Con 100s de presupuesto: página 1 tarda 150s -> antes de página 2 (150s >= 100s) corta exactamente tras 1 página.
  s.ctx.PRESUPUESTO_BACKFILL_MS = 100000;

  // Fila vieja ya importada que archivarFilas_ normalmente borraría (> 90 días).
  s.correo('Bancolombia: Antigua $1', '2025-01-01T10:00:00-05:00');
  s.post({ action: 'ack', ids: 'r_000001' });

  const paso1 = s.ctx.iniciarImportacionHistorica('2025-10-01', '2025-12-31');
  assert.equal(paso1.estado, 'en_curso', 'pausa por presupuesto tras primera ventana');
  assert.equal(paso1.indiceVentana, 1);
  assert.equal(paso1.filasAgregadas, 1);
  assert.equal(
    s.triggers.filter((t) => t.getHandlerFunction() === 'continuarImportacionHistorica').length,
    1,
    'mantiene el trigger cada 5 minutos mientras sigue en curso',
  );

  // archivarFilas_() NO archiva mientras BACKFILL_ESTADO está en_curso.
  s.ctx.archivarFilas_();
  assert.equal(s.hoja.celdas[1][2], 'm_1', 'no archivó filas durante el backfill');

  // Lease en CacheService evita solapamiento.
  s.cacheMap.set('BACKFILL_CORRIENDO', '1');
  const omitido = s.ctx.continuarImportacionHistorica();
  assert.equal(omitido.indiceVentana, 1, 'no avanza mientras el lease esté activo');
  s.cacheMap.delete('BACKFILL_CORRIENDO');

  // Reanudación 2 (noviembre) y 3 (diciembre).
  const paso2 = s.ctx.continuarImportacionHistorica();
  assert.equal(paso2.estado, 'en_curso');
  assert.equal(paso2.indiceVentana, 2);
  assert.equal(paso2.filasAgregadas, 2);

  const paso3 = s.ctx.continuarImportacionHistorica();
  assert.equal(paso3.estado, 'completado');
  assert.equal(paso3.filasAgregadas, 3);
  assert.equal(
    s.triggers.filter((t) => t.getHandlerFunction() === 'continuarImportacionHistorica').length,
    0,
    'borra el trigger automáticamente al completar',
  );

  // Re-ejecutar sobre el mismo rango es idempotente: 0 filas nuevas y 0 duplicados en hoja.
  const filasAntes = s.hoja.getLastRow();
  s.ctx.PRESUPUESTO_BACKFILL_MS = 1000000;
  const re = s.ctx.iniciarImportacionHistorica('2025-10-01', '2025-12-31');
  assert.equal(re.estado, 'completado');
  assert.equal(re.filasAgregadas, 0);
  assert.ok(re.omitidosDuplicados >= 3);
  assert.equal(s.hoja.getLastRow(), filasAntes, 'sin duplicados en la hoja');

  // Una vez completado, archivarFilas_() vuelve a operar respetando DIAS_ARCHIVO configurable.
  s.props.set('DIAS_ARCHIVO', '500');
  s.ctx.archivarFilas_();
  assert.equal(s.hoja.celdas[1][2], 'm_1', 'con DIAS_ARCHIVO=500 la fila de 2025-01-01 aún no vence');
  s.props.set('DIAS_ARCHIVO', '90');
  s.ctx.archivarFilas_();
  assert.ok(!s.hoja.celdas.slice(1).some((f) => f[2] === 'm_1'), 'archiva la fila vieja al terminar el backfill');
});

test('Apps Script: detenerImportacionHistorica, validación de fechas y accesos rápidos de año/octubre', () => {
  const hilos = [
    crearHilo([crearMensaje({ id: 'x1', fecha: '2026-01-10T10:00:00-05:00', texto: 'Bancolombia: Compraste $1.000 en A' })]),
    crearHilo([crearMensaje({ id: 'x2', fecha: '2026-02-10T10:00:00-05:00', texto: 'Bancolombia: Compraste $2.000 en B' })]),
  ];
  let reloj = Date.parse('2026-11-20T12:00:00-05:00');
  const s = cargarScript({
    hilos,
    ahoraMs: reloj,
    enSearch: () => {
      reloj += 500;
      s.fijarReloj(reloj);
    },
  });

  // Fechas inválidas o invertidas fallan.
  assert.throws(() => s.ctx.iniciarImportacionHistorica('2026/01/01', '2026-02-01'), /AAAA-MM-DD/);
  assert.throws(() => s.ctx.iniciarImportacionHistorica('2026-02-30', '2026-03-01'), /inexistente/);
  assert.throws(() => s.ctx.iniciarImportacionHistorica('2026-05-01', '2026-04-01'), /posterior/);

  // Iniciar con presupuesto pequeño para dejarlo en_curso y luego detenerlo.
  s.ctx.PRESUPUESTO_BACKFILL_MS = 100;
  const enCurso = s.ctx.iniciarImportacionHistorica('2026-01-01', '2026-03-01');
  assert.equal(enCurso.estado, 'en_curso');
  assert.equal(s.triggers.length, 1);

  const cancelado = s.ctx.detenerImportacionHistorica();
  assert.equal(cancelado.estado, 'cancelado');
  assert.equal(s.triggers.length, 0, 'detener borra el trigger');
  assert.equal(s.ctx.continuarImportacionHistorica().estado, 'cancelado');

  // Accesos rápidos: importarHistorialAnioActual e importarDesdeOctubre.
  s.ctx.PRESUPUESTO_BACKFILL_MS = 1000000;
  const hoyIso = new Date().toISOString().slice(0, 10);
  const anio = hoyIso.slice(0, 4);
  const anual = s.ctx.importarHistorialAnioActual();
  assert.equal(anual.desde, `${anio}-01-01`);
  assert.equal(anual.hasta, hoyIso);
  assert.equal(anual.estado, 'completado');

  const desdeOct = s.ctx.importarDesdeOctubre();
  const anioOct = hoyIso >= `${anio}-10-01` ? anio : String(Number(anio) - 1);
  assert.equal(desdeOct.desde, `${anioOct}-10-01`);
  assert.equal(desdeOct.hasta, hoyIso);
  assert.equal(desdeOct.estado, 'completado');
});
