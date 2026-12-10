/**
 * Pruebas de humo en un navegador real contra el mock.
 * Uso: CHROMIUM=/ruta/chrome npm run test:smoke   (sale con 1 si alguna falla)
 */
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { crearMock, TOKEN_MOCK } from '../../integraciones/apps_script/mock/server.js';
import { datosReales } from '../fixtures/datos-reales.mjs';

const SALIDA = process.env.SMOKE_SALIDA;
if (SALIDA) mkdirSync(SALIDA, { recursive: true });

function buscarChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), '.cache/ms-playwright');
  const carpeta = readdirSync(base).find((n) => /^chromium-\d+/.test(n));
  return join(base, carpeta, 'chrome-linux64/chrome');
}

const { servidor, estado } = crearMock({ servirApp: true });
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;
const navegador = await chromium.launch({ executablePath: buscarChromium() });

const errores = [];
async function nuevaPagina(opciones = {}) {
  const contexto = await navegador.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    ...opciones,
  });
  const pagina = await contexto.newPage();
  pagina.on('pageerror', (e) => errores.push(`pageerror: ${e.message}`));
  pagina.on('console', (m) => {
    if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text() + m.location().url))
      errores.push(`console: ${m.text()}`);
  });
  return { contexto, pagina };
}
const tab = async (p, nombre) => {
  if (nombre === 'Más') {
    const menu = p.locator('#menuBtn');
    if (await menu.isVisible()) {
      await menu.click();
      await p.locator('#menuDrawer [data-menu-ir="mas"]').first().click();
      return;
    }
    await p.locator('#navInferior .riel-mas').click();
    return;
  }
  if (nombre === 'Análisis') {
    await p.locator('#navInferior button', { hasText: 'Movs' }).click();
    await p.locator('#vistaIngesta .subtab', { hasText: 'Análisis' }).click();
    return;
  }
  const mapa = { Tarjetas: 'Deudas', Ahorro: 'Cuentas' };
  await p.locator('#navInferior button', { hasText: mapa[nombre] ?? nombre }).click();
  if (nombre === 'Tarjetas') {
    const sub = p.locator('#vistaTarjetas .subtab', { hasText: 'Tarjetas' });
    if (await sub.isVisible()) await sub.click();
  }
};
const foto = async (p, nombre) => {
  if (SALIDA) await p.screenshot({ path: join(SALIDA, `${nombre}.png`), fullPage: true });
};
const datos = (p) =>
  p.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('finanzas-tracker-db', 1);
        r.onsuccess = () => {
          const g = r.result.transaction('kv').objectStore('kv').get('finance-data');
          g.onsuccess = () => res(JSON.parse(g.result));
        };
      }),
  );

/** Guarda `valor` (objeto) como datos de la app y recarga. */
async function sembrar(p, valor) {
  await p.evaluate(
    (json) =>
      new Promise((res) => {
        const r = indexedDB.open('finanzas-tracker-db', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => {
          const tx = r.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(json, 'finance-data');
          tx.oncomplete = res;
        };
      }),
    JSON.stringify(valor),
  );
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
}

/**
 * Día fijo para las pruebas que dependen del calendario (alertas, flujo de caja, mes del historial):
 * el 20 de noviembre de 2026 a mediodía en Bogotá, dentro del último mes de `datosReales()`.
 */
const AHORA_FIJO = new Date('2026-11-20T12:00:00-05:00');

/** `datosReales()` con lo que las pruebas de las funciones nuevas necesitan encontrar. */
function datosConNovedades() {
  const d = datosReales();
  const base = { estado: 'confirmado', origen: 'manual', fuentes: [], note: '', accountId: 'ban' };
  d.transactions.push(
    {
      ...base,
      id: 'exito45',
      type: 'expense',
      amount: 45000,
      date: '2026-11-19',
      category: 'Alimentación',
      comercio: 'ALMACENES ÉXITO LAURELES',
    },
    // Cobro repetido: garantiza al menos una alerta de "posible cobro duplicado".
    ...['2026-11-16', '2026-11-17'].map((date, i) => ({
      ...base,
      id: `dup${i}`,
      type: 'expense',
      amount: 16900,
      date,
      category: 'Entretenimiento',
      comercio: 'SPOTIFY P0123',
    })),
  );
  d.reglas = [
    { comercioNormalizado: 'RAPPI', categoria: 'Alimentación', origen: 'usuario' },
    { comercioNormalizado: 'CINE COLOMBIA', categoria: 'Entretenimiento', origen: 'usuario' },
  ];
  return d;
}

/** Textos con cifras de dinero visibles (sin difuminar) dentro de `selector`. */
const cifrasVisibles = (p, selector) =>
  p.evaluate((sel) => {
    const oculto = (e) => {
      for (let n = e; n; n = n.parentElement)
        if (window.getComputedStyle(n).filter.includes('blur')) return true;
      return false;
    };
    return [...document.querySelectorAll(sel)]
      .flatMap((raiz) => [raiz, ...raiz.querySelectorAll('*')])
      .filter(
        (e) =>
          e.getClientRects().length &&
          [...e.childNodes].some((n) => n.nodeType === 3 && /\$\s?\d/.test(n.textContent)),
      )
      .filter((e) => !oculto(e))
      .map((e) => e.textContent.trim().slice(0, 60));
  }, selector);

const pruebas = [];
const prueba = (n, f) => pruebas.push([n, f]);
const COMPARTIDO = {};

prueba('abre datos v4 sin pérdida y conserva un respaldo', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  const v4 = readFileSync(new URL('../fixtures/export-v4-sintetico.json', import.meta.url), 'utf8');
  await p.addInitScript((d) => {
    if (!localStorage.getItem('sembrado')) {
      localStorage.setItem('finance-data', d);
      localStorage.setItem('sembrado', '1');
    }
  }, v4);
  const inicio = Date.now();
  await p.goto(BASE);
  // Inicio responde "¿cuánto puedo gastar hoy?" de entrada: lo primero que se ve, en menos de 10 s.
  await p.waitForFunction(
    () => /^\$[\d.]+$/.test(document.getElementById('heroGastable')?.textContent ?? ''),
    null,
    {
      timeout: 10000,
    },
  );
  assert.ok(Date.now() - inicio < 10000, 'la cifra aparece en menos de 10 s');
  assert.equal(await p.textContent('#heroGastableTitulo'), 'Puedes gastar hoy');
  assert.ok(await p.locator('#heroGastable').isVisible(), 'la cifra está a la vista sin desplazarse');
  const caja = await p.locator('#heroGastable').boundingBox();
  assert.ok(caja && caja.y + caja.height <= 844, 'dentro de la primera pantalla');
  await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
  const d = await datos(p);
  // Es la cifra del dominio con los datos guardados, no un cálculo aparte de la vista.
  const esperado = await p.evaluate(async (datosApp) => {
    const { cuantoPuedoGastar } = await import('./js/domain/gastoHoy.js');
    const { diaBogota } = await import('./js/domain/fechas.js');
    const { formatear } = await import('./js/domain/money.js');
    const { migrar } = await import('./js/services/migraciones.js');
    return formatear(cuantoPuedoGastar(migrar(datosApp).datos, diaBogota()).porDia);
  }, d);
  assert.equal(await p.textContent('#heroGastable'), esperado, 'portada = cuantoPuedoGastar');
  assert.equal(d.schemaVersion, 4);
  assert.equal(d.transactions.length, 6);
  // Disponible hoy = cuentas y efectivo ($2.919.999) + bolsillos ($280.000), como el flujo de caja.
  const disponible = await p.textContent('#headerTotalBalance');
  assert.equal(disponible, '$3.199.999', 'saldo de cuentas, efectivo y bolsillos');
  const saldoHoy = p.locator('.flujo-caja .fila-simple b').first();
  if (await saldoHoy.count())
    assert.equal(await saldoHoy.textContent(), disponible, 'hero = saldo hoy del flujo');
  assert.ok(
    await p.evaluate(() => localStorage.getItem('finance-data.respaldo.v1')),
    'hay instantánea previa',
  );
  await foto(p, '01-inicio');
  await contexto.close();
});

prueba('flujo completo: mensaje del script → pendiente → confirmado → ack', async () => {
  const { pagina: p } = await nuevaPagina();
  COMPARTIDO.p = p;
  // Fecha fija: la compra a cuotas de la prueba siguiente se registra "hoy" y su primer corte (día
  // 15) no debe caer dentro de la prueba según el día en que se corra, o se causarían intereses.
  const instante = new Date('2026-11-10T09:00:00-05:00');
  await p.clock.setFixedTime(instante);
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Ahorros');
  await p.fill('#accBalance', '1000000');
  await p.fill('#accUltimos4', '1234');
  await p.click('#addAccBtn');
  await p.waitForSelector('.acc-row');
  assert.ok(!(await p.textContent('#accountsList')).includes('undefined'));

  const recibido = instante.toISOString();
  estado.agregar(
    'gmail',
    'g1',
    recibido,
    'Bancolombia: Pagaste $5,500.00 a COMUNICACION CELULAR COMCEL S desde tu producto 1234 el 05/11/2026 07:02:40.',
  );
  estado.agregar(
    'gmail',
    'g2',
    recibido,
    'Bancolombia: Recibiste una transferencia por $116,500 de <img src=x onerror=alert(1)> EJEMPLO en tu cuenta **1234, el 01/11/2026 a las 14:23.',
  );
  estado.agregar('gmail', 'g3', recibido, 'Bancolombia: formato <b>desconocido</b> nunca visto');

  await tab(p, 'Más');
  const url = p.locator('#vistaAjustesIngesta input[type=url]');
  await url.fill(`${BASE}exec`);
  await p.locator('#vistaAjustesIngesta input[type=password]').fill(TOKEN_MOCK);
  await p.getByRole('button', { name: 'Probar conexión y activar' }).click();
  await p.waitForFunction(
    () =>
      document.querySelector('.nav-badge') &&
      !document.querySelector('[aria-label*="por revisar"] .nav-badge')?.hidden,
  );
  await tab(p, 'Movs');
  await foto(p, '02-pendientes');
  assert.equal(estado.filas.filter((f) => f.estado === 'nuevo').length, 0, 'ack tras guardar');
  const d = await datos(p);
  assert.equal(d.transactions.find((t) => t.amount === 5500).estado, 'confirmado');
  assert.equal(d.transactions.find((t) => t.amount === 116500).estado, 'pendiente_revision');
  assert.equal(await p.locator('#vistaIngesta img').count(), 0, 'sin HTML inyectado');
  assert.ok(
    !JSON.stringify(d.ingesta.find((i) => i.rowId === 'r_000001')).includes('COMCEL'),
    'sin texto crudo',
  );

  const fila = p.locator('.fila-pendiente').first();
  assert.equal(await fila.getByLabel('Cuenta de destino').isVisible(), false);
  await fila.getByLabel('Tipo').selectOption('transferencia');
  assert.equal(
    await fila.getByLabel('Cuenta de destino').isVisible(),
    true,
    'el campo aparece al cambiar el tipo',
  );
  await fila.getByLabel('Tipo').selectOption('income');
  await p.getByRole('button', { name: 'Confirmar' }).click();
  await p.waitForFunction(() =>
    document.querySelectorAll('#vistaIngesta .subtab')[0].textContent.includes('(0)'),
  );
  assert.equal((await datos(p)).transactions.find((t) => t.amount === 116500).estado, 'confirmado');
  await p.locator('.subtab', { hasText: 'No reconocidos' }).click();
  assert.ok((await p.textContent('#vistaIngesta')).includes('<b>desconocido</b>'), 'se ve como texto');
  await p.getByRole('button', { name: 'Ignorar' }).click();
});

prueba('tarjeta: compra a cuotas y pago no cuentan doble', async () => {
  const p = COMPARTIDO.p;
  await tab(p, 'Tarjetas');
  await p.locator('summary', { hasText: 'Agregar tarjeta' }).click();
  const v = p.locator('#vistaTarjetas');
  await v.getByLabel('Alias').fill('Visa prueba');
  await v.getByLabel('Últimos 4 dígitos').fill('5566');
  await v.getByLabel('Cupo total').fill('2000000');
  await v.getByLabel('Día de corte').fill('15');
  await v.getByLabel('Día límite de pago').fill('30');
  await v.getByLabel('Tasa efectiva anual (%)').first().fill('26.82');
  await p.getByRole('button', { name: 'Guardar tarjeta' }).click();
  await p.waitForSelector('.tarjeta-visual');

  await tab(p, 'Movs');
  await p.locator('.type-pill.expense').click();
  await p.fill('#txAmount', '600000');
  await p.fill('#txCategory', 'Otros');
  await p.selectOption('#txAccount', { label: 'Tarjeta Visa prueba' });
  await p.fill('#txCuotas', '6');
  await p.fill('#txComercio', 'ALKOSTO');
  assert.equal(await p.inputValue('#txDate'), '2026-11-10', 'la compra usa el día fijo');
  await p.click('#addTxBtn');
  await p.waitForFunction(() => document.querySelector('#historyList').textContent.includes('ALKOSTO'));

  await tab(p, 'Tarjetas');
  await p.locator('summary', { hasText: 'Registrar pago' }).click();
  await p.getByLabel('Monto del pago').fill('100000');
  await p.getByRole('button', { name: 'Registrar pago' }).dblclick();
  await p.waitForTimeout(300);
  await foto(p, '03-tarjetas');

  const d = await datos(p);
  assert.equal(d.comprasDiferidas.length, 1);
  assert.equal(d.comprasDiferidas[0].fechaCompra, '2026-11-10');
  assert.ok(!d.transactions.some((t) => t.origen === 'causacion'), 'aún no hay cuotas facturadas');
  assert.ok(d.transactions.some((t) => t.type === 'pago_tarjeta' && t.amount === 100000));
  assert.ok(
    (await p.textContent('#vistaTarjetas .tarjeta-visual')).includes('$500.000'),
    'deuda = compra − pago',
  );
  await tab(p, 'Inicio');
  const panel = await p.textContent('#vistaPanel');
  assert.ok(panel.includes('$500.000'), 'la deuda aparece en pasivos');
  await foto(p, '04-panel');
});

prueba('pegado manual y registro funcionan sin conexión, y el SW sirve la app', async () => {
  const { pagina: p, contexto } = await nuevaPagina({ serviceWorkers: 'allow' });
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  await contexto.setOffline(true);
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
  await tab(p, 'Movs');
  await p.locator('.subtab', { hasText: 'Importar' }).click();
  await p
    .getByLabel('Mensajes del banco')
    .fill(
      'Bancolombia: Transferiste $19,000 desde tu cuenta *1234 a la cuenta *00000000000 el 06/11/2026 a las 16:01.\n\nBancolombia: Recargaste 30,000.00 a Tarjeta Civica desde tu cuenta *1234 el 04/11/2026 16:52',
    );
  await p.getByRole('button', { name: 'Importar mensajes' }).click();
  await p.waitForFunction(() =>
    document.querySelectorAll('#vistaIngesta .subtab')[0].textContent.includes('(2)'),
  );
  await p.fill('#txAmount', '1000');
  await p.click('#addTxBtn');
  await p.waitForTimeout(200);
  assert.equal((await datos(p)).transactions.length, 3);
  await contexto.close();
});

prueba('sin scroll horizontal en ninguna pestaña y objetivos táctiles de 48 px', async () => {
  const p = COMPARTIDO.p;
  for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Análisis', 'Más']) {
    await tab(p, t);
    const desborde = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (desborde > 0) {
      const culpables = await p.evaluate(() =>
        [...document.querySelectorAll('main *')]
          .filter((e) => e.offsetParent && e.getBoundingClientRect().right > window.innerWidth + 1)
          .slice(0, 5)
          .map((e) => `${e.tagName}#${e.id}.${e.className}`),
      );
      assert.fail(`${t} desborda ${desborde}px: ${culpables.join(' ')}`);
    }
    const pequenos = await p.evaluate(() =>
      [...document.querySelectorAll('button.btn-accent, button.btn-ghost, .nav-btn')]
        .filter((b) => b.offsetParent && b.getBoundingClientRect().height < 47)
        .map((b) => b.textContent.slice(0, 30)),
    );
    assert.deepEqual(pequenos, [], `botones pequeños en ${t}`);
    await foto(p, `05-${t}`);
  }
});

prueba('montos de millones en 320, 360 y 390 px: sin desbordes ni cifras recortadas', async () => {
  const json = JSON.stringify(datosReales());
  for (const ancho of [320, 360, 390]) {
    const { pagina: p, contexto } = await nuevaPagina({ viewport: { width: ancho, height: 800 } });
    await p.goto(BASE);
    await p.evaluate(
      (valor) =>
        new Promise((res) => {
          const r = indexedDB.open('finanzas-tracker-db', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => {
            const tx = r.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(valor, 'finance-data');
            tx.oncomplete = res;
          };
        }),
      json,
    );
    await p.reload();
    await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
    for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Análisis', 'Más']) {
      await tab(p, t);
      await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      const r = await p.evaluate(() => ({
        desborde: document.documentElement.scrollWidth - window.innerWidth,
        // Una cifra de dinero nunca debe quedar cortada con "…".
        cifrasCortadas: [...document.querySelectorAll('.monto, .kpi-valor, .sum-card .val')]
          .filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.textContent.trim()),
        // Ni partida en dos líneas ("$3.200.0" / "00").
        cifrasPartidas: [...document.querySelectorAll('.monto, .kpi-valor, .sum-card .val')]
          .filter((e) => e.offsetParent && /\$\s?[\d.]+/.test(e.textContent))
          .filter((e) => {
            const rango = document.createRange();
            rango.selectNodeContents(e);
            return new Set([...rango.getClientRects()].map((x) => Math.round(x.top))).size > 1;
          })
          .map((e) => e.textContent.trim()),
      }));
      assert.ok(r.desborde <= 0, `${ancho}px ${t}: desborde de ${r.desborde}px`);
      assert.deepEqual(r.cifrasCortadas, [], `${ancho}px ${t}: cifras recortadas`);
      assert.deepEqual(r.cifrasPartidas, [], `${ancho}px ${t}: cifras partidas en dos líneas`);
    }
    await contexto.close();
  }
});

prueba(
  'celular en otra zona horaria (Punta Cana, UTC): todas las pantallas usan el día de Bogotá',
  async () => {
    // 23:30 del 30 de noviembre en Bogotá ya es 1 de diciembre en Punta Cana y en UTC.
    const instante = Date.parse('2026-11-30T23:30:00-05:00');
    for (const zona of ['America/Santo_Domingo', 'UTC']) {
      const { pagina: p, contexto } = await nuevaPagina({ timezoneId: zona });
      await contexto.addInitScript((ms) => {
        const D = Date;
        Date = class extends D {
          constructor(...a) {
            super(...(a.length ? a : [ms]));
          }
          static now() {
            return ms;
          }
        };
      }, instante);
      await p.goto(BASE);
      await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
      const r = await p.evaluate(() => ({
        titular: document.getElementById('monthHeadline').textContent,
        historial: document.getElementById('historyMonth').value,
        registro: document.getElementById('txDate').value,
      }));
      assert.match(r.titular, /noviembre/, `${zona}: ${r.titular}`);
      assert.equal(r.historial, '2026-11', zona);
      assert.equal(r.registro, '2026-11-30', zona);
      await contexto.close();
    }
  },
);

prueba('duplicar un movimiento del banco crea una copia manual que sí se concilia', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Ahorros');
  await p.fill('#accBalance', '500000');
  await p.fill('#accUltimos4', '1234');
  await p.fill('#accUltimos4Debito', '2436');
  await p.click('#addAccBtn');
  await tab(p, 'Movs');
  const hoy = await p.inputValue('#txDate');
  const [a, m, d] = hoy.split('-');
  const alerta = (comercio) =>
    `Bancolombia: Compraste $18.000,00 en ${comercio} con tu T.Deb **2436, el ${d}/${m}/${a} a las 12:30.`;
  await p.locator('.subtab', { hasText: 'Importar' }).click();
  await p.getByLabel('Mensajes del banco').fill(alerta('ALMUERZO EJEMPLO'));
  await p.getByRole('button', { name: 'Importar mensajes' }).click();
  await p.waitForTimeout(300);
  const original = (await datos(p)).transactions.find((t) => t.amount === 18000);
  const duplicar = p.locator(`button[data-act="dup"][data-id="${original.id}"]`);
  await p.locator('#historyList details.fila', { has: duplicar }).locator('summary').click();
  await duplicar.click();
  await p.waitForTimeout(300);
  const copia = (await datos(p)).transactions.find((t) => t.amount === 18000 && t.id !== original.id);
  assert.equal(copia.origen, 'manual');
  assert.deepEqual(copia.fuentes, []);
  // Más tarde llega el mensaje real de ese segundo almuerzo: se propone conciliar, no se duplica.
  await p.locator('.subtab', { hasText: 'Importar' }).click();
  await p.getByLabel('Mensajes del banco').fill(alerta('OTRO ALMUERZO'));
  await p.getByRole('button', { name: 'Importar mensajes' }).click();
  await p.waitForTimeout(300);
  const nuevo = (await datos(p)).transactions.find(
    (t) => t.amount === 18000 && t.id !== original.id && t.id !== copia.id,
  );
  assert.equal(nuevo.conciliarCon, copia.id);
  await contexto.close();
});

prueba(
  'nombres e ids con HTML (de un respaldo o escritos por el usuario) se muestran como texto',
  async () => {
    const mal = '<img src=x data-inyectado=1><b data-inyectado=1>X</b>';
    const datosMal = datosReales();
    datosMal.pockets[0].name = `Bolsillo ${mal}`;
    datosMal.investments[0].entity = `CDT ${mal}`;
    datosMal.goals[0] = {
      ...datosMal.goals[0],
      id: 'g" data-inyectado="1',
      name: `Meta ${mal}`,
      pocketIds: ['p1'],
      investmentIds: ['i1'],
    };
    datosMal.accounts[0].name = `Cuenta ${mal}`;
    datosMal.tarjetas[0].alias = `Visa ${mal}`;
    const { pagina: p, contexto } = await nuevaPagina();
    await p.goto(BASE);
    await p.evaluate(
      (valor) =>
        new Promise((res) => {
          const r = indexedDB.open('finanzas-tracker-db', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => {
            const tx = r.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(valor, 'finance-data');
            tx.oncomplete = res;
          };
        }),
      JSON.stringify(datosMal),
    );
    await p.reload();
    await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
    for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Análisis', 'Más']) {
      await tab(p, t);
      await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      assert.equal(await p.locator('[data-inyectado]').count(), 0, `HTML inyectado en ${t}`);
    }
    await contexto.close();
  },
);

prueba('modo discreto oculta toda cifra de dinero y el bloqueo con PIN es opaco', async () => {
  const d = datosReales();
  d.settings.discreto = true;
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
  await p.evaluate(
    (valor) =>
      new Promise((res) => {
        const r = indexedDB.open('finanzas-tracker-db', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => {
          const tx = r.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(valor, 'finance-data');
          tx.oncomplete = res;
        };
      }),
    JSON.stringify(d),
  );
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
  for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Análisis', 'Más']) {
    await tab(p, t);
    const fugas = await p.evaluate(() => {
      const oculto = (e) => {
        for (let n = e; n; n = n.parentElement)
          if (window.getComputedStyle(n).filter.includes('blur')) return true;
        return false;
      };
      return [...document.querySelectorAll('header *, main *')]
        .filter(
          (e) =>
            e.offsetParent &&
            [...e.childNodes].some((n) => n.nodeType === 3 && /\$\s?\d/.test(n.textContent)),
        )
        .filter((e) => !oculto(e))
        .map((e) => e.textContent.trim().slice(0, 40));
    });
    assert.deepEqual(fugas, [], `cifras visibles en modo discreto (${t})`);
    // Tampoco en lo que lee el lector de pantalla: etiquetas accesibles y títulos de gráficos.
    const fugasOcultas = await p.evaluate(() =>
      [...document.querySelectorAll('[aria-label], svg title')]
        .map((e) => (e.tagName.toLowerCase() === 'title' ? e.textContent : e.getAttribute('aria-label')))
        .filter((texto) => /\$\s?\d/.test(texto)),
    );
    assert.deepEqual(fugasOcultas, [], `cifras en etiquetas accesibles en modo discreto (${t})`);
  }
  await tab(p, 'Más');
  await p.getByPlaceholder('4 a 8 dígitos').fill('2580');
  await p.getByRole('button', { name: 'Activar PIN' }).click();
  await p.waitForTimeout(500);
  await p.reload();
  await p.waitForSelector('input[aria-label="PIN"]');
  const fondo = await p.evaluate(
    () => window.getComputedStyle(document.getElementById('overlayPin')).backgroundColor,
  );
  assert.ok(!/rgba\(.*,\s*0?\.\d+\)/.test(fondo), `bloqueo translúcido: ${fondo}`);
  await contexto.close();
});

prueba('traslado entre cuentas, abono a una deuda y buscador del historial', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto', { state: 'attached' });
  await tab(p, 'Ahorro');
  for (const [nombre, tipo, saldo] of [
    ['Ahorros', 'Ahorros', '1000000'],
    ['Billetera', 'Efectivo', '0'],
  ]) {
    await p.click('#accFormToggle');
    await p.fill('#accName', nombre);
    await p.selectOption('#accType', tipo);
    await p.fill('#accBalance', saldo);
    await p.click('#addAccBtn');
    await p.waitForFunction(
      (n) => document.querySelectorAll('.acc-row').length === n,
      nombre === 'Ahorros' ? 1 : 2,
    );
  }

  // Traslado: mueve dinero entre cuentas propias y no es ingreso ni gasto.
  await tab(p, 'Movs');
  await p.locator('.type-pill.transfer').click();
  assert.equal(await p.locator('#txCategory').isVisible(), false, 'un traslado no lleva categoría');
  await p.fill('#txAmount', '200000');
  await p.selectOption('#txAccount', { label: 'Ahorros' });
  await p.selectOption('#txDestino', { label: 'Billetera' });
  await p.click('#addTxBtn');
  await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 1);
  let d = await datos(p);
  const traslado = d.transactions.find((t) => t.type === 'transferencia');
  assert.equal(traslado.amount, 200000);
  assert.ok(
    traslado.accountId && traslado.cuentaDestinoId && traslado.accountId !== traslado.cuentaDestinoId,
  );
  assert.equal(await p.textContent('#headerTotalBalance'), '$1.000.000', 'el total no cambia');
  assert.equal(await p.textContent('#sumExpense'), '$0', 'no cuenta como gasto');

  // Abono a un préstamo: el capital baja la deuda y solo el interés es gasto.
  await tab(p, 'Tarjetas');
  await p.locator('#vistaTarjetas .subtab', { hasText: 'Estrategia' }).click();
  const v = p.locator('#vistaTarjetas');
  await p.locator('summary', { hasText: 'Agregar deuda' }).click();
  await v.getByLabel('Nombre').fill('Libranza');
  await v.getByLabel('Saldo', { exact: true }).fill('4000000');
  await v.getByLabel('Tasa efectiva anual (%)').last().fill('18');
  await v.getByLabel('Pago mínimo', { exact: true }).fill('300000');
  await p.getByRole('button', { name: 'Guardar deuda' }).click();
  await p.locator('summary', { hasText: 'Registrar abono a Libranza' }).click();
  await v.getByLabel('Valor total que pagaste').fill('300000');
  await v.getByLabel('De ese valor, intereses').fill('20000');
  await p.getByRole('button', { name: 'Registrar abono' }).click();
  await p.waitForFunction(() => document.getElementById('vistaTarjetas').textContent.includes('$3.720.000'));
  d = await datos(p);
  assert.equal(d.transactions.find((t) => t.type === 'pago_deuda').amount, 280000);
  assert.equal(d.transactions.find((t) => t.type === 'interes').amount, 20000);
  await tab(p, 'Inicio');
  assert.equal(await p.textContent('#sumExpense'), '\u2212$20.000', 'solo el interés es gasto');
  assert.equal(await p.textContent('#headerTotalBalance'), '$700.000');
  assert.ok(
    (await p.textContent('#vistaProximos')).includes('Próximos pagos') === false,
    'la cuota del mes ya se abonó',
  );

  // Menú lateral accesible: aria-expanded, foco dentro, Tab atrapado, Escape y retorno del foco.
  {
    assert.ok(await p.locator('#menuBtn').isVisible(), 'el botón de menú debe verse a 390 px');
    await p.locator('#menuBtn').focus();
    await p.keyboard.press('Enter');
    assert.equal(await p.getAttribute('#menuBtn', 'aria-expanded'), 'true');
    assert.ok(await p.evaluate(() => document.getElementById('menuDrawer').contains(document.activeElement)));
    for (let i = 0; i < 12; i++) await p.keyboard.press('Tab');
    assert.ok(
      await p.evaluate(() => document.getElementById('menuDrawer').contains(document.activeElement)),
      'el foco salió del menú con Tab',
    );
    await p.keyboard.press('Escape');
    assert.ok(await p.locator('#menuDrawer').isHidden());
    assert.equal(await p.getAttribute('#menuBtn', 'aria-expanded'), 'false');
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'menuBtn');
  }

  // Buscador y filtros del historial.
  await tab(p, 'Movs');
  await p.fill('#historySearch', 'libranza');
  await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 2);
  await p.fill('#historySearch', '');
  await p.locator('#historyFilters .filtro', { hasText: 'Gastos' }).click();
  await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 1);
  assert.ok((await p.textContent('#historySummary')).includes('salieron $20.000'));
  await contexto.close();
});

prueba(
  'búsqueda global: Ctrl+K, "45k" y Enter abre el movimiento; Escape cierra solo la búsqueda',
  async () => {
    const { pagina: p, contexto } = await nuevaPagina();
    await p.clock.setFixedTime(AHORA_FIJO);
    await p.goto(BASE);
    await sembrar(p, datosConNovedades());
    const busqueda = p.locator('#busquedaGlobal');

    // Escape cierra la búsqueda, devuelve el foco y no toca lo de debajo.
    await tab(p, 'Movs');
    await p.locator('#historySearch').focus();
    await p.keyboard.press('Control+K');
    await busqueda.and(p.locator('.show')).waitFor();
    await p.waitForFunction(() => document.activeElement?.id === 'busquedaGlobalInput');
    await p.keyboard.press('Escape');
    assert.ok(!(await busqueda.evaluate((e) => e.classList.contains('show'))), 'la búsqueda se cerró');
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'historySearch', 'el foco vuelve');
    assert.equal(await p.locator('.modal-overlay.show').count(), 0, 'no quedó otro modal abierto');
    assert.ok(!(await p.evaluate(() => document.body.classList.contains('con-modal'))));
    assert.ok(await p.locator('#historyList').isVisible(), 'sigue en Movimientos');

    await p.keyboard.press('Control+K');
    await p.waitForFunction(() => document.activeElement?.id === 'busquedaGlobalInput');
    await p.keyboard.type('45k');
    await p.waitForFunction(() =>
      document.querySelector('#busquedaGlobal .busqueda-resumen')?.textContent.includes('resultado'),
    );
    const primera = p.locator('#busquedaGlobal .busqueda-op[aria-selected="true"]');
    assert.match(await primera.textContent(), /ÉXITO/, 'el más reciente cerca de $45.000 va primero');
    await p.keyboard.press('Enter');
    await p.locator('#editModalOverlay.show').waitFor();
    assert.ok(!(await busqueda.evaluate((e) => e.classList.contains('show'))));
    assert.equal(await p.textContent('#editModalTitle'), 'Editar gasto');
    assert.equal(await p.inputValue('#editTxEtiquetas'), '');

    // Etiquetar "viaje" desde el modal y verlo en el filtro del historial y en Análisis.
    await p.fill('#editTxEtiquetas', 'viaje');
    await p.click('#editModalSaveBtn');
    await p.waitForFunction(() => !document.querySelector('#editModalOverlay.show'));
    assert.deepEqual((await datos(p)).transactions.find((t) => t.id === 'exito45').etiquetas, ['viaje']);
    await tab(p, 'Movs');
    assert.equal(await p.inputValue('#historyMonth'), '2026-11');
    const filtro = p.locator('#historyEtiqueta');
    assert.ok(await filtro.isVisible(), 'aparece el filtro de etiquetas');
    await filtro.selectOption('viaje');
    await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 1);
    assert.match(await p.textContent('#historyList'), /Etiquetas: viaje/);
    await filtro.selectOption('');
    await tab(p, 'Análisis');
    const libres = p.locator('#vistaAnalisis .card', { hasText: 'Por etiqueta' });
    await libres.waitFor();
    assert.match(await libres.textContent(), /viaje/);
    assert.match(await libres.textContent(), /1 pago/);
    await contexto.close();
  },
);

prueba('Inicio avisa del flujo de caja; Análisis muestra alertas y "Descartar" las recuerda', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.clock.setFixedTime(AHORA_FIJO);
  await p.goto(BASE);
  await sembrar(p, datosConNovedades());

  await tab(p, 'Inicio');
  const aviso = p.locator('#vistaPanel .card.flujo-caja .chip');
  assert.ok(await aviso.isVisible(), 'aviso del flujo de caja en Inicio');
  assert.match(await aviso.textContent(), /quedarías en|punto más bajo/);

  await tab(p, 'Análisis');
  const alertas = p.locator('#vistaAnalisis .card.alertas');
  await alertas.waitFor();
  const items = alertas.locator('li.alerta');
  const antes = await items.count();
  assert.ok(antes >= 1);
  const duplicado = items.filter({ hasText: /SPOTIFY/i }).first();
  assert.ok(await duplicado.isVisible(), 'detecta el cobro repetido');
  await duplicado.getByRole('button', { name: /^Descartar alerta/ }).click();
  await p.waitForFunction(
    (n) => document.querySelectorAll('#vistaAnalisis .card.alertas li.alerta').length === n,
    antes - 1,
  );
  let d = await datos(p);
  assert.equal(d.settings.alertasDescartadas.length, 1);
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  await tab(p, 'Análisis');
  assert.equal(
    await p
      .locator('#vistaAnalisis .card.alertas li.alerta')
      .filter({ hasText: /SPOTIFY/i })
      .count(),
    0,
    'la alerta descartada no vuelve tras recargar',
  );

  // Vaciar movimientos también olvida las alertas descartadas.
  await tab(p, 'Más');
  await p.evaluate(() => document.querySelectorAll('#vistaAjustes details').forEach((x) => (x.open = true)));
  await p.getByRole('button', { name: 'Vaciar movimientos (empezar de 0)' }).click();
  await p.click('#confirmOkBtn');
  await p.waitForFunction(() => !document.querySelector('#confirmOverlay.show'));
  await p.waitForTimeout(300);
  d = await datos(p);
  assert.equal(d.transactions.length, 0);
  assert.ok(!d.settings.alertasDescartadas?.length, 'alertasDescartadas se borra al vaciar');
  await contexto.close();
});

prueba('escalera de CDT calcula; reglas aprendidas busca; resumen del mes cierra con Escape', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.clock.setFixedTime(AHORA_FIJO);
  await p.goto(BASE);
  await sembrar(p, datosConNovedades());

  await tab(p, 'Ahorro');
  const ladder = p.locator('#vistaLaddering');
  await ladder.locator('summary', { hasText: 'Simulador de escalera de CDT' }).click();
  // Valores por defecto: 4 escalones.
  assert.equal(await ladder.locator('table').first().locator('tbody tr').count(), 4);
  await ladder.getByLabel('Plazos y tasas (días:tasa EA, uno por escalón)').fill('90:9, 360:10');
  await ladder.getByRole('button', { name: 'Simular' }).click();
  await p.waitForFunction(() => document.querySelector('#vistaLaddering table tbody')?.children.length === 2);
  const calendario = await ladder.locator('table').first().textContent();
  assert.match(calendario, /90 d/);
  assert.match(calendario, /360 d/);
  assert.match(calendario, /18 feb 2027|feb 2027/i, 'vence 90 días después del 20 de noviembre');
  const kpis = await ladder.locator('.kpi-valor').allTextContents();
  assert.equal(kpis.length, 2);
  for (const k of kpis) assert.match(k, /^\$[\d.]+$/, `rendimiento calculado: ${k}`);
  await ladder.getByLabel('Plazos y tasas (días:tasa EA, uno por escalón)').fill('basura');
  await ladder.getByRole('button', { name: 'Simular' }).click();
  await p.waitForFunction(() => !document.querySelector('#vistaLaddering table'));

  await tab(p, 'Más');
  const resumenReglas = p.locator('#vistaAjustes summary', { hasText: 'Reglas aprendidas' });
  // Puede estar dentro de otro desplegable (Estado técnico): se abren los que la contienen.
  await resumenReglas.evaluate((x) => {
    for (let n = x.parentElement?.parentElement; n; n = n.parentElement)
      if (n.tagName === 'DETAILS') n.open = true;
  });
  await resumenReglas.click();
  const reglas = resumenReglas.locator('..');
  assert.ok(await reglas.evaluate((x) => x.open), 'la sección se abre');
  assert.match(await resumenReglas.textContent(), /2 reglas/);
  assert.match(await reglas.textContent(), /Comercio → categoría \(2\)/);
  await reglas.getByPlaceholder('Buscar comercio, categoría o patrón').fill('rappi');
  await p.waitForFunction(() =>
    [...document.querySelectorAll('#vistaAjustes h3')].some(
      (x) => x.textContent === 'Comercio → categoría (1)',
    ),
  );
  assert.equal(await reglas.locator('input[aria-label^="Comercio de la regla"]').inputValue(), 'RAPPI');
  await reglas.getByPlaceholder('Buscar comercio, categoría o patrón').fill('no existe');
  await p.waitForFunction(() =>
    document.querySelector('#vistaAjustes').textContent.includes('Ninguna regla coincide'),
  );

  await p.getByRole('button', { name: /^Este mes \(/ }).click();
  const resumen = p.locator('#resumenImprimible');
  await resumen.waitFor();
  assert.equal(await resumen.getAttribute('role'), 'dialog');
  assert.match(await resumen.textContent(), /noviembre/i);
  await p.keyboard.press('Escape');
  await resumen.waitFor({ state: 'detached' });
  // Escape ya no hace nada raro tras cerrar (el manejador se quitó).
  await p.keyboard.press('Escape');
  assert.equal(await resumen.count(), 0);
  await contexto.close();
});

prueba('modo discreto oculta las cifras de las tarjetas nuevas', async () => {
  const d = datosConNovedades();
  d.settings.discreto = true;
  const { pagina: p, contexto } = await nuevaPagina();
  await p.clock.setFixedTime(AHORA_FIJO);
  await p.goto(BASE);
  await sembrar(p, d);
  assert.ok(await p.evaluate(() => document.body.classList.contains('discreto')));

  await tab(p, 'Inicio');
  assert.ok(await p.locator('#vistaPanel .card.flujo-caja').isVisible());
  assert.deepEqual(await cifrasVisibles(p, '#vistaPanel .card.flujo-caja'), [], 'flujo de caja');

  await tab(p, 'Análisis');
  await p.locator('#vistaAnalisis .card.alertas').waitFor();
  assert.deepEqual(await cifrasVisibles(p, '#vistaAnalisis'), [], 'alertas y análisis');

  await tab(p, 'Ahorro');
  await p.locator('#vistaLaddering summary').click();
  assert.deepEqual(await cifrasVisibles(p, '#vistaLaddering'), [], 'escalera de CDT');

  await p.keyboard.press('Control+K');
  await p.waitForFunction(() => document.activeElement?.id === 'busquedaGlobalInput');
  await p.keyboard.type('45k');
  await p.waitForFunction(() => document.querySelector('#busquedaGlobal .busqueda-op-monto'));
  assert.deepEqual(await cifrasVisibles(p, '#busquedaGlobal'), [], 'búsqueda global');
  await p.keyboard.press('Escape');

  await tab(p, 'Más');
  await p.getByRole('button', { name: /^Este mes \(/ }).click();
  await p.locator('#resumenImprimible').waitFor();
  assert.deepEqual(await cifrasVisibles(p, '#resumenImprimible'), [], 'resumen del mes');
  await p.keyboard.press('Escape');
  await contexto.close();
});

let fallos = 0;
for (const [nombre, fn] of pruebas.filter(([n]) => !process.env.SOLO || n.includes(process.env.SOLO))) {
  try {
    await fn();
    console.log(`✔ ${nombre}`);
  } catch (err) {
    fallos++;
    console.error(`✖ ${nombre}\n  ${err.stack}`);
    if (COMPARTIDO.p && SALIDA)
      await COMPARTIDO.p
        .screenshot({ path: join(SALIDA, `fallo-${fallos}.png`), fullPage: true })
        .catch(() => {});
  }
}
if (errores.length) {
  fallos++;
  console.error('✖ Errores en el navegador:\n' + [...new Set(errores)].join('\n'));
}
await navegador.close();
servidor.close();
console.log(fallos ? `${fallos} fallo(s)` : 'Humo correcto');
process.exit(fallos ? 1 : 0);
