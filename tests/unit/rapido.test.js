import test from 'node:test';
import assert from 'node:assert/strict';
import { parsearEntradaRapida, calcularAjusteEfectivo } from '../../js/services/rapido.js';
import {
  diaEfectivoDelMes,
  validarGastoFijo,
  fijosPendientesDelMes,
  proximosFijosDelMes,
  generarPendientesFijos,
  validarPlantilla,
  movimientoDesdePlantilla,
} from '../../js/domain/fijos.js';
import { diaBogota } from '../../js/domain/fechas.js';

const HOY = '2026-12-05';
const datosBase = () => ({
  accounts: [
    { id: 'a1', name: 'Bancolombia', tipo: 'ahorros', startBalance: 1000000 },
    { id: 'e1', name: 'Billetera', tipo: 'efectivo', startBalance: 50000 },
    { id: 'n1', name: 'Nequi', alias: 'Nequi', tipo: 'billetera', startBalance: 0 },
  ],
  tarjetas: [{ id: 't1', alias: 'Visa Oro', franquicia: 'Visa', ultimos4: '1234', estado: 'activa' }],
  reglas: [],
  transactions: [],
});
const p = (texto, datos = datosBase(), opciones = {}) =>
  parsearEntradaRapida(texto, datos, { hoy: HOY, ...opciones });

// ---------- parsearEntradaRapida: montos ----------

test('rápido: formatos de monto', () => {
  const casos = {
    'almuerzo 18500': 18500,
    'almuerzo $18.500': 18500,
    'almuerzo 18,500': 18500,
    'almuerzo 35k': 35000,
    'almuerzo 35.5k': 35500,
    'almuerzo 35,5k': 35500,
    'almuerzo 35 mil': 35000,
    'arriendo 2.5m': 2500000,
    'arriendo 1.2M': 1200000,
    'arriendo 1 millon': 1000000,
    'arriendo 2 millones': 2000000,
    'arriendo 1.500 mil': 1500000,
    'arriendo 2 palos': 2000000,
  };
  for (const [texto, monto] of Object.entries(casos)) assert.equal(p(texto).amount, monto, texto);
});

test('rápido: el dictado conserva todos los datos de la entrada numérica equivalente', () => {
  for (const [texto, numero] of [
    ['quince mil almuerzo efectivo', '15000 almuerzo efectivo'],
    ['treinta y cinco mil uber', '35000 uber'],
    ['medio millon arriendo', '500000 arriendo'],
    ['dos millones nomina', '2000000 nomina'],
    ['ciento veinte mil mercado', '120000 mercado'],
    ['Café medio millón visa 3 cuotas ayer', 'Café 500000 visa 3 cuotas ayer'],
  ])
    assert.deepEqual(p(texto), p(numero), texto);
  for (const [frase, miles] of Object.entries({
    'cinco mil': 5,
    'ocho mil': 8,
    'diez mil': 10,
    'doce mil': 12,
    'veinte mil': 20,
    'veinticinco mil': 25,
    'treinta mil': 30,
    'cuarenta mil': 40,
    'cincuenta mil': 50,
    'sesenta mil': 60,
    'setenta mil': 70,
    'ochenta mil': 80,
    'noventa mil': 90,
    'cien mil': 100,
    'doscientos mil': 200,
    'quinientos mil': 500,
    'un millón': 1000,
    'un millon': 1000,
  }))
    assert.equal(p(frase).amount, miles * 1000, frase);
});

test('rápido: sin monto válido devuelve error', () => {
  for (const texto of ['hola', '', null, 'almuerzo 0', 'almuerzo $0']) {
    const r = p(texto);
    assert.equal(r.ok, false, String(texto));
    assert.match(r.error, /monto/);
  }
});

test('rápido: prefiere el número que claramente es monto', () => {
  const r = p('2 almuerzos 36000');
  assert.equal(r.amount, 36000);
  assert.equal(r.comercio, '2 almuerzos');
  assert.equal(r.category, 'Alimentación');
  assert.equal(p('almuerzo 50').amount, 50);
});

// ---------- tipo ----------

test('rápido: tipo gasto por defecto e ingreso por + o palabras', () => {
  assert.equal(p('tinto 3500').type, 'expense');
  const mas = p('+450k venta bicicleta');
  assert.equal(mas.type, 'income');
  assert.equal(mas.amount, 450000);
  assert.equal(mas.comercio, 'bicicleta');
  assert.equal(mas.category, '');
  assert.equal(mas.categoriaSugerida, 'Otros ingresos');
  for (const texto of ['ingreso 100k', 'nomina 2m', 'salario 2m', 'recibi 50k', 'reembolso 20k']) {
    assert.equal(p(texto).type, 'income', texto);
  }
  const frase = p('1 millon me pagaron');
  assert.equal(frase.type, 'income');
  assert.equal(frase.comercio, '');
  const recibido = p('pago recibido 200k cliente');
  assert.equal(recibido.type, 'income');
  assert.equal(recibido.comercio, 'cliente');
  assert.equal(p('1.2M nomina').category, 'Salario');
});

test('rápido: ingreso no se carga a tarjeta', () => {
  const r = p('+100k tc');
  assert.equal(r.type, 'income');
  assert.equal(r.tarjetaId, null);
});

// ---------- fecha ----------

test('rápido: fechas relativas y explícitas', () => {
  assert.equal(p('tinto 3500').date, HOY);
  assert.equal(p('tinto 3500 hoy').date, HOY);
  assert.equal(p('tinto 3500 ayer').date, '2026-12-04');
  assert.equal(p('tinto 3500 antier').date, '2026-12-03');
  assert.equal(p('tinto 3500 anteayer').date, '2026-12-03');
  assert.equal(p('cine 40000 12/11').date, '2026-11-12');
  assert.equal(p('cine 40000 24/12').date, '2025-12-24', 'sin año no queda en el futuro');
  assert.equal(p('farmacia 18,500 2026-11-30').date, '2026-11-30');
  // Fechas inválidas no se toman como fecha.
  assert.equal(p('cine 40000 2026-02-31').date, HOY);
  assert.equal(p('cine 40000 31/02').date, HOY);
  assert.equal(parsearEntradaRapida('tinto 3500', datosBase()).date, diaBogota());
});

// ---------- cuotas y tarjetas ----------

test('rápido: cuotas en sus tres formas', () => {
  const tres = p('mercado 250k tc 3 cuotas');
  assert.equal(tres.cuotas, 3);
  assert.equal(tres.tarjetaId, 't1');
  assert.equal(tres.accountId, null);
  assert.equal(tres.comercio, 'mercado');
  assert.equal(p('tenis 300k 12c').cuotas, 12);
  const seis = p('tenis 300k a 6 cuotas');
  assert.equal(seis.cuotas, 6);
  assert.equal(seis.comercio, 'tenis');
  assert.equal(p('tenis 300k 1 cuota').cuotas, 1);
  // Fuera de rango: no son cuotas.
  assert.equal(p('tenis 300k 0c visa').cuotas, 1);
  assert.equal(p('tenis 300k 61 cuotas visa').cuotas, 1);
});

test('rápido: cuotas sin tarjeta eligen la única activa', () => {
  const r = p('tenis 300k 3 cuotas');
  assert.equal(r.tarjetaId, 't1');
  assert.equal(r.cuentaDetectada, true);
  const dos = datosBase();
  dos.tarjetas.push({ id: 't2', alias: 'Master', franquicia: 'Mastercard', estado: 'activa' });
  // Con varias tarjetas no se adivina ni se cargan las cuotas a la cuenta: se pregunta cuál.
  const ambiguo = p('tenis 300k 3 cuotas', dos);
  assert.equal(ambiguo.ok, false);
  assert.match(ambiguo.error, /tarjeta/);
});

test('rápido: tarjeta por alias, franquicia, red, últimos 4 o palabra genérica', () => {
  const dos = datosBase();
  dos.tarjetas.push(
    { id: 't2', alias: 'Master Negra', franquicia: 'Mastercard', estado: 'activa' },
    { id: 't3', alias: 'Vieja', red: 'Amex', estado: 'cerrada' },
    { id: 't4', alias: 'Apagada', red: 'Diners', activa: false },
  );
  assert.equal(p('cena 80k master negra', dos).tarjetaId, 't2');
  assert.equal(p('cena 80k visa', dos).tarjetaId, 't1');
  assert.equal(p('cena 80k 1234', dos).tarjetaId, 't1');
  assert.equal(p('cena 80k amex', dos).tarjetaId, null, 'cerrada no cuenta');
  assert.equal(p('cena 80k diners', dos).tarjetaId, null, 'inactiva no cuenta');
  const generica = p('cena 80k con tarjeta', dos);
  assert.equal(generica.tarjetaId, null, 'genérica con varias activas es ambigua');
  assert.equal(generica.comercio, 'cena con tarjeta');
  const una = p('cena 80k con tarjeta de credito visa');
  assert.equal(una.tarjetaId, 't1');
  assert.equal(una.comercio, 'cena');
  assert.equal(una.cuotas, 1);
});

// ---------- cuentas ----------

test('rápido: cuenta por nombre, alias, tipo y efectivo', () => {
  const efectivo = p('almuerzo 18500 efectivo');
  assert.equal(efectivo.accountId, 'e1');
  assert.equal(efectivo.cuentaDetectada, true);
  assert.equal(efectivo.comercio, 'almuerzo');
  assert.equal(p('almuerzo 18500 cash').accountId, 'e1');
  assert.equal(p('uber 35k con nequi').accountId, 'n1');
  assert.equal(p('uber 35k bancolombia').accountId, 'a1');
  assert.equal(p('uber 35k billetera').accountId, 'e1', 'el nombre gana sobre el tipo');
  assert.equal(p('uber 35k ahorros').accountId, 'a1');
  const viejo = { accounts: [{ id: 'x', name: 'Caja', type: 'Efectivo' }] };
  assert.equal(p('pan 2000 efectivo', viejo).accountId, 'x');
});

test('rápido: sin medio usa la primera cuenta y avisa', () => {
  const r = p('tinto 3500');
  assert.equal(r.accountId, 'a1');
  assert.equal(r.cuentaDetectada, false);
  const sinEfectivo = { accounts: [{ id: 'b', name: 'Banco', tipo: 'ahorros' }] };
  // Pagado en efectivo sin cuenta de efectivo: no se descuenta del banco.
  const e = p('tinto 3500 efectivo', sinEfectivo);
  assert.equal(e.accountId, null);
  assert.equal(e.comercio, 'tinto');
  const vacio = parsearEntradaRapida('tinto 3500', undefined, { hoy: HOY });
  assert.equal(vacio.accountId, null);
  assert.equal(vacio.tarjetaId, null);
});

// ---------- comercio y categoría ----------

test('rápido: comercio sin relleno en los bordes y con puntuación limpia', () => {
  assert.equal(p('35 mil mercado en el d1 antier').comercio, 'mercado en el d1');
  assert.equal(p('en la tienda, 12k, por favor.').comercio, 'tienda por favor');
  assert.equal(p('¿Corrientazo 12k?').comercio, 'Corrientazo');
});

test('rápido: categorías por mapa rápido', () => {
  const casos = {
    'almuerzo 18k': 'Alimentación',
    'tintos 5k': 'Alimentación',
    'transmilenio 3k': 'Transporte',
    'parqueadero 8k': 'Transporte',
    'drogueria 20k': 'Salud',
    'arriendo 1.5m': 'Vivienda',
    'internet 90k': 'Servicios',
    'polas 30k': 'Entretenimiento',
    'fruver 25k': 'Alimentación',
    'tenis 300k': '',
  };
  for (const [texto, cat] of Object.entries(casos)) assert.equal(p(texto).category, cat, texto);
  assert.equal(p('tenis 300k').categoriaSugerida, 'Otros');
  assert.equal(p('18k').category, '');
});

test('rápido: reglas del usuario y diccionario ganan al mapa rápido', () => {
  const datos = datosBase();
  datos.reglas = [{ comercioNormalizado: 'ALMUERZO', categoria: 'Trabajo' }];
  assert.equal(p('almuerzo 18k', datos).category, 'Trabajo');
  const conDic = p('cafe juan valdez 9k', datosBase(), { diccionario: { 'JUAN VALDEZ': 'Antojos' } });
  assert.equal(conDic.category, 'Antojos');
});

test('rápido: confianza sube con lo detectado', () => {
  assert.equal(p('almuerzo 18500 efectivo').confianza, 1);
  assert.equal(p('almuerzo 18500').confianza, 0.85);
  assert.equal(p('18500').confianza, 0.5);
  const r = p('almuerzo 18500');
  assert.equal(r.ok, true);
  assert.equal(r.note, '');
});

// ---------- calcularAjusteEfectivo ----------

test('ajuste efectivo: sin diferencia no propone nada', () => {
  const datos = datosBase();
  datos.transactions.push({ type: 'expense', amount: 10000, accountId: 'e1', estado: 'confirmado' });
  assert.deepEqual(calcularAjusteEfectivo(datos, 40000), {
    necesario: false,
    saldoActual: 40000,
    saldoReal: 40000,
    diferencia: 0,
    movimiento: null,
  });
});

test('ajuste efectivo: falta dinero → gasto', () => {
  const r = calcularAjusteEfectivo(datosBase(), '30000', { fecha: HOY });
  assert.equal(r.necesario, true);
  assert.equal(r.saldoActual, 50000);
  assert.equal(r.diferencia, -20000);
  assert.deepEqual(r.movimiento, {
    type: 'expense',
    amount: 20000,
    category: 'Otros',
    comercio: 'Ajuste de efectivo',
    note: 'Cuadre de efectivo (gastos sin anotar)',
    accountId: 'e1',
    tarjetaId: null,
    method: 'Efectivo',
    date: HOY,
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [],
    esCuota: false,
  });
});

test('ajuste efectivo: sobra dinero → ingreso, cuenta explícita y fecha por defecto', () => {
  const datos = datosBase();
  datos.accounts.push({ id: 'e2', name: 'Alcancía', type: 'Efectivo', startBalance: 1000 });
  const r = calcularAjusteEfectivo(datos, 6000, { accountId: 'e2' });
  assert.equal(r.diferencia, 5000);
  assert.equal(r.movimiento.type, 'income');
  assert.equal(r.movimiento.amount, 5000);
  assert.equal(r.movimiento.category, 'Otros ingresos');
  assert.equal(r.movimiento.note, 'Cuadre de efectivo');
  assert.equal(r.movimiento.accountId, 'e2');
  assert.equal(r.movimiento.date, diaBogota());
});

test('ajuste efectivo: errores', () => {
  assert.throws(
    () => calcularAjusteEfectivo({ accounts: [{ id: 'a', tipo: 'ahorros' }] }, 1000),
    /No tienes una cuenta de efectivo creada/,
  );
  assert.throws(() => calcularAjusteEfectivo({}, 1000), /No tienes una cuenta de efectivo creada/);
  assert.throws(() => calcularAjusteEfectivo(datosBase(), 0, { accountId: 'nada' }), /cuenta de efectivo/);
  assert.throws(() => calcularAjusteEfectivo(datosBase(), -5), /no puede ser negativo/);
});

// ---------- fijos ----------

const fijo = (extra = {}) => ({
  id: 'f1',
  nombre: 'Arriendo',
  tipo: 'expense',
  monto: 1500000,
  categoria: 'Vivienda',
  comercio: '',
  accountId: 'a1',
  diaMes: 5,
  activo: true,
  ultimoMesGenerado: null,
  ...extra,
});

test('fijos: diaEfectivoDelMes ajusta a meses cortos', () => {
  assert.equal(diaEfectivoDelMes('2026-02', 31), '2026-02-28');
  assert.equal(diaEfectivoDelMes('2028-02', 30), '2028-02-29');
  assert.equal(diaEfectivoDelMes('2026-04', 31), '2026-04-30');
  assert.equal(diaEfectivoDelMes('2026-01', 1), '2026-01-01');
  assert.throws(() => diaEfectivoDelMes('2026-1', 1), /AAAA-MM/);
  assert.throws(() => diaEfectivoDelMes('2026-01', 0), /entre 1 y 31/);
  assert.throws(() => diaEfectivoDelMes('2026-01', 32), /entre 1 y 31/);
});

test('fijos: validarGastoFijo normaliza y valida', () => {
  const v = validarGastoFijo({ nombre: '  Netflix ', monto: '26900.4', diaMes: '15' });
  assert.deepEqual(v, {
    id: null,
    nombre: 'Netflix',
    tipo: 'expense',
    monto: 26900,
    categoria: 'Otros',
    comercio: '',
    accountId: null,
    tarjetaId: null,
    diaMes: 15,
    activo: true,
    ultimoMesGenerado: null,
  });
  const ingreso = validarGastoFijo({
    id: 'x',
    nombre: 'Nómina',
    tipo: 'income',
    monto: 3e6,
    diaMes: 30,
    activo: false,
  });
  assert.equal(ingreso.categoria, 'Otros ingresos');
  assert.equal(ingreso.activo, false);
  assert.throws(() => validarGastoFijo({ nombre: ' ', monto: 1, diaMes: 1 }), /nombre/);
  assert.throws(() => validarGastoFijo(null), /nombre/);
  assert.throws(() => validarGastoFijo({ nombre: 'a', monto: 0, diaMes: 1 }), /mayor que cero/);
  assert.throws(() => validarGastoFijo({ nombre: 'a', monto: 1, diaMes: 0 }), /entre 1 y 31/);
  assert.throws(() => validarGastoFijo({ nombre: 'a', monto: 1, diaMes: 32 }), /entre 1 y 31/);
  assert.throws(() => validarGastoFijo({ nombre: 'a', monto: 1, diaMes: 2.5 }), /entre 1 y 31/);
  assert.throws(() => validarGastoFijo({ nombre: 'a', tipo: 'transferencia', monto: 1, diaMes: 1 }), /tipo/);
});

test('fijos: pendientes del mes según día, inactivos y ya registrados', () => {
  const datos = {
    gastosFijos: [
      fijo(),
      fijo({ id: 'f2', nombre: 'Gym', diaMes: 20 }),
      fijo({ id: 'f3', nombre: 'Viejo', activo: false }),
      fijo({ id: 'f4', nombre: 'Ya generado', ultimoMesGenerado: '2026-12' }),
      fijo({ id: 'f5', nombre: 'Registrado', diaMes: 1 }),
      fijo({ id: 'f6', nombre: 'Descartado sin marca', diaMes: 2 }),
      fijo({ id: 'f7', nombre: 'Mes pasado', diaMes: 3 }),
    ],
    transactions: [
      { fijoId: 'f5', date: '2026-12-01', estado: 'confirmado' },
      { fijoId: 'f6', date: '2026-12-02', estado: 'descartado' },
      { fijoId: 'f7', date: '2026-11-03', estado: 'confirmado' },
    ],
  };
  const pend = fijosPendientesDelMes(datos, HOY);
  assert.deepEqual(
    pend.map((x) => [x.fijo.id, x.fechaCobro]),
    [
      ['f1', '2026-12-05'],
      ['f6', '2026-12-02'],
      ['f7', '2026-12-03'],
    ],
  );
  assert.deepEqual(fijosPendientesDelMes({}, HOY), []);
});

test('fijos: próximos del mes ordenados', () => {
  const datos = {
    gastosFijos: [
      fijo({ id: 'a', diaMes: 28 }),
      fijo({ id: 'b', diaMes: 10 }),
      fijo({ id: 'c', diaMes: 1 }),
      fijo({ id: 'd', diaMes: 15, activo: false }),
    ],
  };
  assert.deepEqual(
    proximosFijosDelMes(datos, HOY).map((x) => [x.fijo.id, x.fechaCobro]),
    [
      ['b', '2026-12-10'],
      ['a', '2026-12-28'],
    ],
  );
});

test('fijos: generarPendientesFijos crea movimientos y es idempotente', () => {
  let n = 0;
  const nuevoId = () => `m${++n}`;
  const datos = {
    gastosFijos: [
      fijo(),
      fijo({
        id: 'f2',
        nombre: 'Netflix',
        comercio: 'NETFLIX',
        tarjetaId: 't1',
        accountId: undefined,
        diaMes: 3,
        monto: 26900.6,
      }),
    ],
  };
  const r = generarPendientesFijos(datos, HOY, nuevoId);
  assert.equal(r.cantidad, 2);
  assert.equal(datos.transactions.length, 2);
  assert.deepEqual(r.generados[0], {
    id: 'm1',
    type: 'expense',
    amount: 1500000,
    category: 'Vivienda',
    comercio: 'Arriendo',
    accountId: 'a1',
    tarjetaId: null,
    date: '2026-12-05',
    note: 'Cobro fijo programado',
    estado: 'pendiente_revision',
    origen: 'fijo',
    fijoId: 'f1',
    fuentes: [],
    esCuota: false,
  });
  assert.equal(r.generados[1].comercio, 'NETFLIX');
  assert.equal(r.generados[1].amount, 26901);
  assert.equal(r.generados[1].accountId, null);
  assert.equal(r.generados[1].tarjetaId, 't1');
  assert.ok(datos.gastosFijos.every((f) => f.ultimoMesGenerado === '2026-12'));

  const otraVez = generarPendientesFijos(datos, HOY, nuevoId);
  assert.equal(otraVez.cantidad, 0);
  assert.equal(datos.transactions.length, 2);
});

test('fijos: descartar no regenera en el mes, pero sí el mes siguiente', () => {
  let n = 0;
  const nuevoId = () => `m${++n}`;
  const datos = { gastosFijos: [fijo()], transactions: [] };
  generarPendientesFijos(datos, HOY, nuevoId);
  datos.transactions[0].estado = 'descartado';
  assert.equal(generarPendientesFijos(datos, '2026-12-20', nuevoId).cantidad, 0);
  const enero = generarPendientesFijos(datos, '2027-01-05', nuevoId);
  assert.equal(enero.cantidad, 1);
  assert.equal(enero.generados[0].date, '2027-01-05');
  assert.equal(generarPendientesFijos(datos, '2027-01-04', nuevoId).cantidad, 0);
});

test('fijos: día 31 en febrero se cobra el 28', () => {
  const datos = { gastosFijos: [fijo({ diaMes: 31 })], transactions: [] };
  assert.equal(generarPendientesFijos(datos, '2026-02-27', () => 'x').cantidad, 0);
  const r = generarPendientesFijos(datos, '2026-02-28', () => 'x');
  assert.equal(r.cantidad, 1);
  assert.equal(r.generados[0].date, '2026-02-28');
});

test('fijos: ingreso fijo conserva su tipo', () => {
  const datos = { gastosFijos: [fijo({ tipo: 'income', categoria: 'Salario', diaMes: 1 })] };
  assert.equal(generarPendientesFijos(datos, HOY, () => 'x').generados[0].type, 'income');
  const sinTipo = { gastosFijos: [fijo({ tipo: undefined })] };
  assert.equal(generarPendientesFijos(sinTipo, HOY, () => 'x').generados[0].type, 'expense');
});

// ---------- plantillas ----------

test('plantillas: validarPlantilla normaliza y valida', () => {
  assert.deepEqual(validarPlantilla({ nombre: ' Tinto ', monto: '3500' }), {
    id: null,
    nombre: 'Tinto',
    cuotas: null,
    tipo: 'expense',
    monto: 3500,
    categoria: 'Otros',
    comercio: '',
    accountId: null,
    tarjetaId: null,
    method: '',
    note: '',
  });
  const completa = validarPlantilla({
    id: 'p1',
    nombre: 'Venta',
    tipo: 'income',
    monto: 0,
    comercio: 'Cliente',
    accountId: 'a1',
    tarjetaId: null,
    method: 'Transferencia',
    note: 'x',
  });
  assert.equal(completa.categoria, 'Otros ingresos');
  assert.equal(completa.monto, 0);
  assert.throws(() => validarPlantilla({ nombre: '' }), /nombre/);
  assert.throws(() => validarPlantilla(undefined), /nombre/);
  assert.throws(() => validarPlantilla({ nombre: 'a', monto: -1 }), /negativo/);
  assert.throws(() => validarPlantilla({ nombre: 'a', tipo: 'otro' }), /tipo/);
});

test('plantillas: movimientoDesdePlantilla', () => {
  const plantilla = {
    id: 'p1',
    nombre: 'Tinto',
    monto: 3500,
    categoria: 'Alimentación',
    accountId: 'e1',
    method: 'Efectivo',
  };
  assert.deepEqual(movimientoDesdePlantilla(plantilla, { id: 'm1', fecha: HOY }), {
    id: 'm1',
    type: 'expense',
    amount: 3500,
    category: 'Alimentación',
    comercio: 'Tinto',
    accountId: 'e1',
    tarjetaId: null,
    method: 'Efectivo',
    note: '',
    date: HOY,
    estado: 'confirmado',
    origen: 'plantilla',
    plantillaId: 'p1',
    fuentes: [],
    esCuota: false,
    cuotaInfo: null,
  });
  const override = movimientoDesdePlantilla(plantilla, { montoOverride: '4200' });
  assert.equal(override.amount, 4200);
  assert.equal(override.id, null);
  assert.equal(override.date, diaBogota());
  assert.equal(movimientoDesdePlantilla({ ...plantilla, comercio: 'Juan Valdez' }).comercio, 'Juan Valdez');
  assert.throws(() => movimientoDesdePlantilla({ ...plantilla, monto: 0 }), /monto/);
  assert.throws(() => movimientoDesdePlantilla(plantilla, { montoOverride: 0 }), /monto/);
});

test('rápido: los últimos 4 de una tarjeta no se leen como monto', () => {
  const d = {
    accounts: [{ id: 'a', name: 'Banco' }],
    tarjetas: [{ id: 'v', alias: 'Visa', ultimos4: '1234' }],
    reglas: [],
  };
  const r = parsearEntradaRapida('1234 mercado 50000', d, { hoy: HOY });
  assert.equal(r.monto ?? r.amount, 50000);
  assert.equal(r.tarjetaId, 'v');
});

test('rápido: "tc" con dos tarjetas y sin nombrar cuál pregunta, no lo carga al banco', () => {
  const d = {
    accounts: [{ id: 'a', name: 'Bancolombia' }],
    tarjetas: [
      { id: 'v', alias: 'Visa' },
      { id: 'm', alias: 'Mastercard' },
    ],
    reglas: [],
  };
  const r = parsearEntradaRapida('mercado 250k tc', d, { hoy: HOY });
  assert.equal(r.ok, false);
  assert.match(r.error, /tarjeta/);
  assert.equal(parsearEntradaRapida('mercado 250k tc visa', d, { hoy: HOY }).tarjetaId, 'v');
});

test('rápido: los últimos 4 de una cuenta la eligen; dictado de millón y mil se suma; cuotas sin tarjeta preguntan', () => {
  const d = {
    accounts: [
      { id: 'A', name: 'Ahorros' },
      { id: 'B', name: 'Nómina', ultimos4: '9876' },
    ],
    tarjetas: [],
    reglas: [],
  };
  assert.equal(parsearEntradaRapida('mercado 30000 9876', d, { hoy: HOY }).accountId, 'B');
  assert.equal(parsearEntradaRapida('arriendo un millón doscientos mil', d, { hoy: HOY }).amount, 1200000);
  assert.equal(parsearEntradaRapida('tv 1.2M 6 cuotas', d, { hoy: HOY }).ok, false);
});
