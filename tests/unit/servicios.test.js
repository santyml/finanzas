import { buscarCoincidenciaExistente } from '../../js/services/importarCsv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  huella,
  esMismoMovimiento,
  comerciosParecidos,
  buscarDuplicado,
} from '../../js/services/deduplicacion.js';
import { categorizar, aprender } from '../../js/services/categorizacion.js';
import {
  procesarMensaje,
  confirmar,
  descartar,
  dividir,
  proponerRegla,
  elegirComercio,
  esTransferenciaPersona,
  purgarTextos,
  hashTexto,
  registrarDiferida,
} from '../../js/services/ingesta.js';
import {
  paresPorConciliar,
  vincular,
  mantenerSeparados,
  buscarCandidatoManual,
} from '../../js/services/conciliacion.js';
import { migrar, VERSION_ACTUAL } from '../../js/services/migraciones.js';
import { exportable, validarCopia, cifrar, descifrar, estaCifrado } from '../../js/services/backup.js';
import { agregados, promptReporte } from '../../js/services/reportes.js';
import { celdaCsv, aCsv, tablasPowerBi, archivosCsv } from '../../js/services/exportacion.js';
import { registrar } from '../../js/services/registro.js';
import { crearRegistro } from '../../js/parsers/registry.js';
import { estadisticasMes, saldoCuenta, textoTasaAhorro } from '../../js/domain/movimientos.js';
import { saldoTarjeta } from '../../js/domain/tarjetas.js';

const leer = (r) => JSON.parse(readFileSync(new URL(r, import.meta.url), 'utf8'));
const registro = crearRegistro(leer('../../js/parsers/bancolombia/patrones.json'));
const diccionario = leer('../../data/comercios.json');
const v4 = () => leer('../fixtures/export-v4-sintetico.json');

function base(extra = {}) {
  const { datos } = migrar({
    accounts: [{ id: 'a', name: 'Ahorros', type: 'Ahorros', startBalance: 1000000, ultimos4: '1234' }],
    ...extra,
  });
  datos.accounts[0].ultimos4 = '1234';
  return datos;
}
let n = 0;
const ctx = { registro, diccionario, nuevoId: () => `m${++n}` };
const msg = (rowId, texto, fuente = 'gmail') => ({
  rowId,
  fuente,
  recibidoEn: '2026-11-07T08:00:00-05:00',
  textoRelevante: texto,
});
const PAGO =
  'Bancolombia: Pagaste $5,500.00 a COMUNICACION CELULAR COMCEL S desde tu producto 1234 el 05/11/2026 07:02:40. ¿Dudas?';

test('migración: conserva todo el formato v4', () => {
  const orig = v4();
  const { datos, desde, hasta, migro } = migrar(orig);
  assert.deepEqual([desde, hasta, migro], [1, VERSION_ACTUAL, true]);
  assert.equal(orig.schemaVersion, undefined, 'el original no se toca');
  assert.equal(datos.transactions.length, orig.transactions.length);
  assert.equal(datos.accounts[0].startBalance, 1000000);
  assert.equal(datos.accounts[0].tipo, 'ahorros');
  assert.equal(datos.accounts[1].tipo, 'efectivo');
  assert.equal(datos.transactions[1].amount, 50001);
  assert.equal(datos.transactions[1].origen, 'manual');
  assert.equal(datos.transactions[1].estado, 'confirmado');
  assert.equal(datos.pockets[0].startBalance, 100000);
  assert.ok(!('balance' in datos.pockets[0]));
  assert.equal(datos.goals[0].contributions[0].amount, 30000);
  assert.equal(datos.reports[0].monthKey, '2026-09');
  assert.equal(datos.settings.reminderHour, 21);
  assert.equal(datos.settings.ingesta.activa, false, 'la sincronización nace desactivada');
  assert.deepEqual(datos.tarjetas, []);
});

test('migración: los saldos no cambian', () => {
  const { datos } = migrar(v4());
  assert.equal(
    saldoCuenta(datos.accounts[0], datos.transactions),
    1000000 + 2000000 - 50001 - 100000 + 20000,
  );
});

test('migración: idempotente, datos vacíos y versión futura', () => {
  const una = migrar(v4()).datos;
  const dos = migrar(una);
  assert.equal(dos.migro, false);
  assert.deepEqual(dos.datos, una);
  assert.equal(migrar({}).datos.schemaVersion, VERSION_ACTUAL);
  assert.throws(() => migrar({ schemaVersion: 99 }), /más nueva/);
});

test('deduplicación: comercios parecidos', () => {
  assert.equal(comerciosParecidos('EXITO', 'Éxito Calle 80'), true);
  assert.equal(comerciosParecidos('CARULLA', 'CARULA'), true);
  assert.equal(comerciosParecidos('', 'X'), true);
  assert.equal(comerciosParecidos('NETFLIX', 'SPOTIFY'), false);
});

test('deduplicación: reglas de igualdad', () => {
  const m = {
    type: 'expense',
    amount: 10,
    date: '2026-11-05',
    hora: '10:00',
    comercio: 'EXITO',
    ultimos4: '1',
  };
  assert.equal(esMismoMovimiento(m, { ...m, hora: '10:10' }), true);
  assert.equal(esMismoMovimiento(m, { ...m, hora: '10:11' }), false);
  assert.equal(esMismoMovimiento(m, { ...m, amount: 11 }), false);
  assert.equal(esMismoMovimiento(m, { ...m, ultimos4: '2' }), false);
  assert.equal(esMismoMovimiento(m, { ...m, hora: null }), true);
  // Sin hora: ±1 día, o ±3 si los comercios se parecen (misma tolerancia que el importador).
  assert.equal(esMismoMovimiento(m, { ...m, hora: null, date: '2026-11-06' }), true);
  assert.equal(esMismoMovimiento(m, { ...m, hora: null, date: '2026-11-08' }), true);
  assert.equal(esMismoMovimiento(m, { ...m, hora: null, date: '2026-11-09' }), false);
  assert.equal(esMismoMovimiento(m, { ...m, hora: null, date: '2026-11-07', comercio: 'ALKOSTO' }), false);
  assert.equal(esMismoMovimiento({ ...m, referenciaBanco: 'A' }, { ...m, referenciaBanco: 'B' }), false);
  assert.match(huella(m), /expense\|10/);
  assert.equal(huella({ ...m, referenciaBanco: 'A' }), 'ref|A');
  assert.ok(
    buscarDuplicado(m, 'gmail', [{ ...m, origen: 'manual', fuentes: [{ fuente: 'manual' }] }]),
    'un manual ya vinculado recibe la segunda fuente',
  );
  assert.equal(buscarDuplicado(m, 'gmail', [{ ...m, origen: 'manual', fuentes: [] }]), null);
  assert.equal(
    buscarDuplicado(m, 'gmail', [{ ...m, estado: 'descartado', fuentes: [{ fuente: 'manual' }] }]),
    null,
  );
});

test('ingesta: mismo rowId no duplica', () => {
  const d = base();
  assert.equal(procesarMensaje(d, msg('r1', PAGO), ctx).resultado, 'confirmado');
  assert.equal(procesarMensaje(d, msg('r1', PAGO), ctx).resultado, 'repetido');
  assert.equal(d.transactions.length, 1);
  assert.equal(d.ingesta.length, 1);
});

test('ingesta: un mensaje pegado y su correo se fusionan', () => {
  const d = base();
  procesarMensaje(d, msg('r1', PAGO, 'manual'), ctx);
  const r = procesarMensaje(d, msg('r2', PAGO, 'gmail'), ctx);
  assert.equal(r.resultado, 'duplicado');
  assert.equal(d.transactions.length, 1);
  assert.deepEqual(
    d.transactions[0].fuentes.map((f) => f.fuente),
    ['manual', 'gmail'],
  );
});

test('ingesta: dos compras legítimas iguales de una misma fuente son dos movimientos', () => {
  const d = base();
  procesarMensaje(d, msg('r1', PAGO), ctx);
  const r = procesarMensaje(d, msg('r2', PAGO), ctx);
  assert.notEqual(r.resultado, 'duplicado');
  assert.equal(d.transactions.length, 2);
  // Y si después se pegan a mano los dos mensajes, cada uno se empareja con uno distinto.
  procesarMensaje(d, msg('r3', PAGO, 'manual'), ctx);
  procesarMensaje(d, msg('r4', PAGO, 'manual'), ctx);
  assert.equal(d.transactions.length, 2);
  assert.ok(d.transactions.every((t) => t.fuentes.length === 2));
});

test('ingesta: no guarda el texto completo de lo importado', () => {
  const d = base();
  procesarMensaje(d, msg('r1', PAGO), ctx);
  assert.equal(d.ingesta[0].textoRelevante, undefined);
  assert.equal(d.ingesta[0].hashTexto, hashTexto(PAGO));
  const c = base();
  c.settings.ingesta.conservarTexto = true;
  procesarMensaje(c, msg('r1', PAGO), ctx);
  assert.equal(c.ingesta[0].textoRelevante, PAGO);
});

test('ingesta: confianza y estados', () => {
  const d = base();
  procesarMensaje(d, msg('r1', PAGO), ctx);
  assert.equal(d.transactions[0].estado, 'confirmado');
  assert.equal(d.transactions[0].category, 'Servicios');
  const t = procesarMensaje(
    d,
    msg(
      'r2',
      'Bancolombia: Transferiste $19,000 desde tu cuenta *1234 a la cuenta *00000000000 el 06/11/2026 a las 16:01.',
    ),
    ctx,
  );
  assert.equal(t.resultado, 'pendiente', 'una transferencia puede ser a cuenta propia: siempre se revisa');
  const manual = base();
  manual.settings.ingesta.autoConfirmar = false;
  assert.equal(procesarMensaje(manual, msg('r1', PAGO), ctx).resultado, 'pendiente');
  const sinCuenta = base();
  sinCuenta.accounts.push({ id: 'b', name: 'Otra' });
  sinCuenta.accounts[0].ultimos4 = '9999';
  assert.equal(procesarMensaje(sinCuenta, msg('r1', PAGO), ctx).resultado, 'pendiente');
});

test('ingesta: rechazo, no reconocido y reintento tras error', () => {
  const d = base();
  const r = procesarMensaje(
    d,
    msg(
      'r1',
      'Bancolombia: Tu compra por $45.000 en NETFLIX con tu T.Cred *1234 no fue exitosa el 08/01/2026 a las 11:11.',
    ),
    ctx,
  );
  assert.equal(r.resultado, 'descartado');
  assert.equal(saldoCuenta(d.accounts[0], d.transactions), 1000000);
  const x = procesarMensaje(d, msg('r2', 'Bancolombia: formato nuevo sin nada conocido'), ctx);
  assert.equal(x.resultado, 'no_reconocido');
  assert.ok(d.ingesta.find((i) => i.rowId === 'r2').textoRelevante);
  d.ingesta.find((i) => i.rowId === 'r2').estado = 'error';
  assert.equal(procesarMensaje(d, msg('r2', PAGO), ctx).resultado, 'confirmado');
  assert.equal(d.ingesta.filter((i) => i.rowId === 'r2').length, 1);
});

test('ingesta: la publicidad no crea movimiento ni guarda su texto', () => {
  const d = base();
  const r = procesarMensaje(
    d,
    msg('r1', 'Bancolombia: Todos los premios son libres de impuestos. Sorteo de $100.000'),
    ctx,
  );
  assert.equal(r.resultado, 'publicidad');
  assert.equal(d.transactions.length, 0);
  assert.equal(d.ingesta[0].textoRelevante, undefined);
  assert.equal(procesarMensaje(d, msg('r1', 'x'), ctx).resultado, 'repetido');
});

test('ingesta: flujo de tarjeta completo por últimos 4', () => {
  const d = base();
  d.tarjetas.push({
    id: 'c',
    alias: 'Visa',
    ultimos4: '5566',
    cupoTotal: 2000000,
    tasaEA: 26.82,
    diaCorte: 15,
    diaLimitePago: 30,
  });
  procesarMensaje(
    d,
    msg(
      'r1',
      'Bancolombia: Compraste $100,000.00 con tu T.Cred *5566 en EXITO el 05/11/2026 a las 10:00. ¿Dudas?',
    ),
    ctx,
  );
  const compra = d.transactions.at(-1);
  assert.equal(compra.tarjetaId, 'c');
  assert.equal(compra.accountId, null);
  compra.estado = 'confirmado';
  procesarMensaje(
    d,
    msg(
      'r2',
      'Bancolombia: Compraste $1,200,000.00 con tu T.Cred *5566 en ALKOSTO en 12 cuotas el 05/11/2026 a las 11:00.',
    ),
    ctx,
  );
  const dif = d.transactions.at(-1);
  assert.equal(dif.esCuota, true);
  confirmar(d, dif.id, {}, ctx);
  assert.equal(d.comprasDiferidas.length, 1);
  registrarDiferida(d, dif, ctx.nuevoId);
  assert.equal(d.comprasDiferidas.length, 1, 'no repite el plan');
  const pago = confirmar(
    d,
    procesarMensaje(
      d,
      msg('r3', 'Bancolombia: Pagaste $150,000.00 a tu Tarjeta de Credito *5566 el 06/11/2026 a las 09:30.'),
      ctx,
    ).movimientoId,
  );
  assert.equal(pago.type, 'pago_tarjeta');
  assert.equal(saldoTarjeta(d.tarjetas[0], d.transactions), 100000 + 1200000 - 150000);
  assert.equal(estadisticasMes(d.transactions, '2026-11').expense, 1300000);
  assert.equal(saldoCuenta(d.accounts[0], d.transactions), 1000000 - 150000);
});

test('ingesta: retiro va a la cuenta de efectivo y no es gasto', () => {
  const d = base();
  d.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo', startBalance: 0 });
  const id = procesarMensaje(
    d,
    msg(
      'r1',
      'Bancolombia: Retiraste $200,000.00 de tu cuenta *1234 en CAJERO EJEMPLO el 05/11/2026 a las 08:15.',
    ),
    ctx,
  ).movimientoId;
  confirmar(d, id);
  assert.equal(saldoCuenta(d.accounts[1], d.transactions), 200000);
  assert.equal(estadisticasMes(d.transactions, '2026-11').expense, 0);
});

const RETIRO_REAL =
  'Bancolombia: Retiraste $150.000,00 en METR_BELLO6 de tu T.Deb **2436 el 28/10/2026 a las 18:14. ¿Dudas?, llamanos al 6045109095. Estamos cerca';

test('retiro real con T.Deb: se asocia por los dígitos de la tarjeta débito y se confirma solo', () => {
  const d = base();
  d.accounts[0].ultimos4Debito = '2436';
  d.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo', startBalance: 0 });
  const r = procesarMensaje(d, msg('rr1', RETIRO_REAL, 'manual'), ctx);
  assert.equal(r.resultado, 'confirmado');
  const mov = d.transactions.find((t) => t.id === r.movimientoId);
  assert.equal(mov.type, 'transferencia');
  assert.equal(mov.accountId, 'a');
  assert.equal(mov.cuentaDestinoId, 'e');
  assert.equal(mov.comercio, 'METR BELLO6');
  assert.equal(mov.date, '2026-10-28');
  assert.equal(mov.hora, '18:14');
  // Banco baja, efectivo sube, y no cuenta como gasto del mes.
  assert.equal(saldoCuenta(d.accounts[0], d.transactions), 1000000 - 150000);
  assert.equal(saldoCuenta(d.accounts[1], d.transactions), 150000);
  assert.equal(estadisticasMes(d.transactions, '2026-10').expense, 0);
  // El mismo retiro por correo se fusiona; no se duplica.
  assert.equal(procesarMensaje(d, msg('rr2', RETIRO_REAL, 'gmail'), ctx).resultado, 'duplicado');
  assert.equal(saldoCuenta(d.accounts[1], d.transactions), 150000);
});

test('retiro real sin dígitos de débito registrados queda en revisión, no en una cuenta equivocada', () => {
  const d = base();
  d.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo', startBalance: 0 });
  const r = procesarMensaje(d, msg('rr1', RETIRO_REAL, 'manual'), ctx);
  assert.equal(r.resultado, 'pendiente');
  assert.equal(d.transactions.find((t) => t.id === r.movimientoId).accountId, null);
});

test('retiro real sin cuenta de efectivo queda en revisión', () => {
  const d = base();
  d.accounts[0].ultimos4Debito = '2436';
  const r = procesarMensaje(d, msg('rr1', RETIRO_REAL, 'manual'), ctx);
  assert.equal(r.resultado, 'pendiente');
});

test('al confirmar a mano un retiro con T.Deb desconocida, la cuenta aprende esos dígitos', () => {
  const d = base();
  d.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo', startBalance: 0 });
  const r1 = procesarMensaje(d, msg('rr1', RETIRO_REAL, 'manual'), ctx);
  assert.equal(r1.resultado, 'pendiente');
  confirmar(d, r1.movimientoId, { accountId: 'a', cuentaDestinoId: 'e' });
  assert.equal(d.accounts[0].ultimos4, '1234', 'no pisa los dígitos de la cuenta');
  assert.equal(d.accounts[0].ultimos4Debito, '2436');
  assert.equal(d.accounts[1].ultimos4Debito, undefined, 'el efectivo no aprende dígitos');
  const otro = RETIRO_REAL.replace('28/10/2026', '30/10/2026');
  assert.equal(procesarMensaje(d, msg('rr2', otro, 'manual'), ctx).resultado, 'confirmado');
});

test('confirmar una compra con tarjeta de crédito no registrada no enseña esos dígitos a la cuenta', () => {
  const d = base();
  const r = procesarMensaje(
    d,
    msg(
      'cc1',
      'Bancolombia: Compraste $250,000.00 con tu T.Cred *9988 en ALKOSTO el 05/11/2026 a las 10:00.',
    ),
    ctx,
  );
  assert.equal(r.resultado, 'pendiente');
  confirmar(d, r.movimientoId, { accountId: 'a', tarjetaId: null });
  assert.equal(d.accounts[0].ultimos4Debito, undefined);
  assert.notEqual(d.accounts[0].ultimos4, '9988');
});

test('una cuenta sin dígitos sigue siendo la única candidata', () => {
  const d = base();
  d.accounts[0].ultimos4 = null;
  d.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo', startBalance: 0 });
  assert.equal(procesarMensaje(d, msg('rr1', RETIRO_REAL, 'manual'), ctx).resultado, 'confirmado');
});

test('ingesta: reconoce transferencias, nombres personales y celulares Nequi', () => {
  for (const tipoMensaje of ['transferencia_enviada', 'pago_qr', 'transferencia_recibida'])
    assert.equal(esTransferenciaPersona({ tipoMensaje }), true);
  assert.equal(esTransferenciaPersona({ type: 'transferencia' }), true);
  assert.equal(esTransferenciaPersona({ comercio: 'Juan Pérez' }), true);
  assert.equal(esTransferenciaPersona({ comercio: 'Nequi +57 300 123 4567' }), true);
  assert.equal(esTransferenciaPersona({ comercio: 'Arturo Calle' }, diccionario), false);
  const d = base();
  procesarMensaje(
    d,
    msg('r1', 'Bancolombia: Compraste $50,000 en JUAN VALDEZ con tu T.Deb *1234, el 06/11/2026 a las 14:01.'),
    ctx,
  );
  assert.equal(d.transactions[0].tipoMensaje, 'compra_debito');
  assert.equal(esTransferenciaPersona(d.transactions[0]), false);
});

test('confirmar: editar comercio y nota no obliga a recordar una regla', () => {
  for (const contexto of [{ recordarRegla: false }, {}, { recordarRegla: true }]) {
    const d = base();
    d.transactions.push({ id: 'qr', tipoMensaje: 'pago_qr', comercio: 'JUAN PEREZ', category: 'Otros' });
    const mov = confirmar(
      d,
      'qr',
      { comercio: 'Empanadas', note: 'Merienda', category: 'Alimentación' },
      contexto,
    );
    assert.equal(mov.comercio, 'Empanadas');
    assert.equal(mov.note, 'Merienda');
    assert.equal(mov.category, 'Alimentación');
    assert.deepEqual(
      d.reglas,
      contexto.recordarRegla === false
        ? []
        : [{ comercioNormalizado: 'EMPANADAS', categoria: 'Alimentación', origen: 'usuario' }],
    );
    confirmar(d, 'qr', { comercio: undefined, note: undefined });
    assert.equal(mov.comercio, 'Empanadas');
    assert.equal(mov.note, 'Merienda');
    confirmar(d, 'qr', { comercio: '', note: '' });
    assert.equal(mov.comercio, '');
    assert.equal(mov.note, '');
  }
});

test('revisión: confirmar, descartar y dividir', () => {
  const d = base();
  d.settings.ingesta.autoConfirmar = false;
  const { movimientoId: id } = procesarMensaje(d, msg('r1', PAGO), ctx);
  assert.equal(confirmar(d, id, { category: 'Otros' }).category, 'Otros');
  assert.equal(descartar(d, id).estado, 'descartado');
  assert.throws(() => confirmar(d, 'nada'), /ya no existe/);
  assert.throws(() => descartar(d, 'nada'), /ya no existe/);
  assert.throws(() => dividir(d, 'nada', [], ctx.nuevoId), /ya no existe/);
  assert.throws(
    () =>
      dividir(
        d,
        id,
        [
          { amount: 1, category: 'A' },
          { amount: 2, category: 'B' },
        ],
        ctx.nuevoId,
      ),
    /sumar/,
  );
  assert.throws(() => dividir(d, id, [{ amount: 5500, category: 'A' }], ctx.nuevoId), /positivo/);
  const partes = dividir(
    d,
    id,
    [
      { amount: 5000, category: 'A' },
      { amount: 500, category: 'B' },
    ],
    ctx.nuevoId,
  );
  assert.deepEqual(
    partes.map((p) => p.amount),
    [5000, 500],
  );
  assert.equal(partes[1].divididoDe, id);
});

test('conciliación con registro manual', () => {
  const d = base();
  d.transactions.push({
    id: 'manual',
    date: '2026-11-05',
    type: 'expense',
    amount: 5500,
    category: 'Servicios',
    accountId: 'a',
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [],
  });
  const r = procesarMensaje(d, msg('r1', PAGO), ctx);
  assert.equal(r.resultado, 'pendiente');
  assert.equal(paresPorConciliar(d.transactions).length, 1);
  vincular(d, r.movimientoId);
  assert.equal(d.transactions.length, 1);
  assert.equal(d.transactions[0].id, 'manual');
  assert.equal(d.transactions[0].fuentes.length, 1);
  assert.equal(d.ingesta[0].movimientoId, 'manual');
  assert.throws(() => vincular(d, 'nada'), /No hay/);

  const s = base();
  s.transactions.push({
    id: 'manual',
    date: '2026-11-05',
    type: 'expense',
    amount: 5500,
    origen: 'manual',
    fuentes: [],
  });
  const r2 = procesarMensaje(s, msg('r1', PAGO), ctx);
  mantenerSeparados(s, r2.movimientoId);
  assert.equal(s.transactions.length, 2);
  assert.equal(paresPorConciliar(s.transactions).length, 0);
  assert.throws(() => mantenerSeparados(s, 'nada'), /ya no existe/);
  assert.equal(
    buscarCandidatoManual({ type: 'expense', amount: 5500, date: '2026-11-08' }, s.transactions),
    null,
  );
});

test('categorización y aprendizaje', () => {
  const dic = { EXITO: 'Alimentación', 'EXITO EXPRESS': 'Entretenimiento' };
  assert.equal(categorizar('Éxito', 'compra_debito', [], dic).fuente, 'diccionario');
  assert.equal(categorizar('EXITO CALLE 80', 'compra_debito', [], dic).categoria, 'Alimentación');
  assert.equal(
    categorizar('EXITO EXPRESS 3', 'compra_debito', [], dic).categoria,
    'Entretenimiento',
    'gana la coincidencia más larga',
  );
  assert.equal(categorizar('DESCONOCIDO', 'nomina', [], dic).categoria, 'Salario');
  assert.equal(categorizar(null, 'compra_debito', [], dic).fuente, 'defecto');
  const reglas = aprender(aprender([], 'Exito', 'Otros'), 'EXITO', 'Vivienda');
  assert.equal(reglas.length, 1);
  assert.equal(categorizar('EXITO', 'compra_debito', reglas, dic).fuente, 'usuario');
  assert.equal(categorizar('EXITO', 'compra_debito', reglas, dic).categoria, 'Vivienda');
  assert.equal(aprender([], '', 'X').length, 0);
});

test('enseñar: la regla propuesta reconoce el mensaje', () => {
  const texto = 'Bancolombia: Abonaste $45.000 al fondo X desde **1234 el 03/11/2026 a las 10:15.';
  const regla = proponerRegla(texto, 'compra_debito');
  const r = crearRegistro({ patrones: [] }, [regla]).analizar(texto, { fuente: 'manual' });
  assert.equal(r.monto, 45000);
  assert.equal(r.fecha, '2026-11-03');
  assert.equal(r.hora, '10:15');
  assert.equal(r.ultimos4, '1234');
});

test('purga de textos', () => {
  const d = {
    ingesta: [
      { recibidoEn: '2026-01-01T00:00:00Z', textoRelevante: 'x' },
      { recibidoEn: '2026-11-01T00:00:00Z', textoRelevante: 'y' },
      { recibidoEn: '2026-01-01T00:00:00Z' },
    ],
  };
  assert.equal(purgarTextos(d, 30, Date.parse('2026-11-07T00:00:00Z')), 1);
  assert.equal(d.ingesta[0].textoRelevante, undefined);
  assert.equal(d.ingesta[1].textoRelevante, 'y');
});

test('copias: sin secretos, validación y cifrado', async () => {
  const d = base();
  d.settings.ingesta.token = 'secreto';
  d.settings.ingesta.url = 'https://x';
  d.settings.apiKey = 'k';
  d.settings.pinHash = 'p';
  const e = exportable(d);
  assert.ok(!JSON.stringify(e).includes('secreto'));
  assert.equal(e.settings.apiKey, undefined);
  assert.equal(d.settings.ingesta.token, 'secreto', 'no toca el original');
  assert.throws(() => validarCopia(null), /formato/);
  assert.throws(() => validarCopia([]), /formato/);
  assert.throws(() => validarCopia({ accounts: 1 }), /accounts/);
  assert.throws(() => validarCopia({ schemaVersion: 'x' }), /schemaVersion/);
  assert.ok(validarCopia({ accounts: [] }));
  const paquete = await cifrar({ a: 1 }, 'clave-larga');
  assert.equal(estaCifrado(paquete), true);
  assert.equal(estaCifrado({}), false);
  assert.ok(!JSON.stringify(paquete).includes('"a"'));
  assert.deepEqual(await descifrar(paquete, 'clave-larga'), { a: 1 });
  await assert.rejects(descifrar(paquete, 'otra-clave'), /incorrecta/);
  await assert.rejects(cifrar({}, 'corta'), /8 caracteres/);
});

test('reportes: solo agregados', () => {
  const d = base();
  d.goals.push({ id: 'g', name: 'Meta secreta', contributions: [] });
  d.investments.push({ id: 'i', entity: 'Banco Secreto', amount: 100 });
  d.transactions.push(
    {
      id: 't',
      date: '2026-11-05',
      type: 'expense',
      amount: 1000,
      category: 'Salud',
      comercio: 'CLINICA PRIVADA',
      note: 'nota privada',
      accountId: 'a',
    },
    { id: 'u', date: '2026-10-05', type: 'expense', amount: 400, category: 'Salud', accountId: 'a' },
  );
  const a = agregados(d, '2026-11');
  assert.equal(a.variacionPorCategoria.Salud, 600);
  const p = promptReporte(a);
  for (const privado of ['CLINICA', 'nota privada', 'Meta secreta', 'Banco Secreto', 'Ahorros', '1234'])
    assert.ok(!p.includes(privado), privado);
  assert.match(p, /Salud: \$1\.000 \(\+\$600/);
  assert.match(promptReporte(agregados(base(), '2026-11')), /sin gastos/);
});

test('revisión cruzada: una compra aprobada no se funde con su rechazo', () => {
  const d = base();
  procesarMensaje(
    d,
    msg(
      'r1',
      'Bancolombia: Tu compra por $50,000 en EXITO con tu T.Deb *1234 fue rechazada el 06/11/2026 a las 14:00.',
      'manual',
    ),
    ctx,
  );
  const r = procesarMensaje(
    d,
    msg(
      'r2',
      'Bancolombia: Compraste $50,000 en EXITO con tu T.Deb *1234, el 06/11/2026 a las 14:01.',
      'gmail',
    ),
    ctx,
  );
  assert.equal(r.resultado, 'confirmado');
  assert.equal(saldoCuenta(d.accounts[0], d.transactions), 950000);
  const inverso = base();
  procesarMensaje(
    inverso,
    msg(
      'r1',
      'Bancolombia: Compraste $50,000 en EXITO con tu T.Deb *1234, el 06/11/2026 a las 14:01.',
      'manual',
    ),
    ctx,
  );
  procesarMensaje(
    inverso,
    msg(
      'r2',
      'Bancolombia: Tu compra por $50,000 en EXITO con tu T.Deb *1234 fue rechazada el 06/11/2026 a las 14:00.',
      'gmail',
    ),
    ctx,
  );
  assert.equal(inverso.transactions.find((t) => t.estado === 'confirmado').fuentes.length, 1);
});

test('revisión cruzada: movimientos de dos lados exigen ambos', () => {
  const d = base();
  d.accounts.push({ id: 'b', name: 'Otra', tipo: 'ahorros', ultimos4: '1111' });
  d.tarjetas.push({ id: 'c', alias: 'V', ultimos4: '5566', tasaEA: 20 });
  d.settings.ingesta.umbralAutoConfirmar = 0.5;
  assert.equal(
    procesarMensaje(
      d,
      msg('r1', 'Bancolombia: Pagaste $1,000 a tu Tarjeta de Credito *5566 el 06/11/2026 a las 09:30.'),
      ctx,
    ).resultado,
    'pendiente',
  );
  const sinEfectivo = base();
  sinEfectivo.settings.ingesta.umbralAutoConfirmar = 0.5;
  assert.equal(
    procesarMensaje(
      sinEfectivo,
      msg('r1', 'Bancolombia: Retiraste $1,000 de tu cuenta *1234 en CAJERO el 05/11/2026 a las 08:15.'),
      ctx,
    ).resultado,
    'pendiente',
  );
});

test('revisión cruzada: la cuenta única no absorbe otra cuenta', () => {
  const d = base();
  assert.equal(
    procesarMensaje(d, msg('r1', PAGO.replace('producto 1234', 'producto 9999')), ctx).resultado,
    'pendiente',
  );
  assert.equal(d.transactions[0].accountId, null);
  const sinDigitos = base();
  sinDigitos.accounts[0].ultimos4 = null;
  sinDigitos.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo' });
  procesarMensaje(sinDigitos, msg('r1', PAGO), ctx);
  assert.equal(sinDigitos.transactions[0].accountId, 'a', 'el efectivo no cuenta como cuenta bancaria');
});

test('ingesta: nómina sin últimos 4 usa el tipo de cuenta cuando es único', () => {
  const NOMINA_SIN_DIGITOS =
    'Bancolombia: Recibiste un pago de Nomina de EMPRESA EJEMPLO por $1,550,555.00 en tu cuenta de Ahorros el 29/10/2026 a las 13:44.';
  const d = base();
  d.accounts.push({ id: 'b', name: 'Corriente', tipo: 'corriente', ultimos4: '9999' });
  procesarMensaje(d, msg('r1', NOMINA_SIN_DIGITOS), ctx);
  assert.equal(d.transactions[0].accountId, 'a', 'la única cuenta de Ahorros resuelve la nómina sin dígitos');

  const dosAhorros = base();
  dosAhorros.accounts.push({ id: 'b', name: 'Otra Ahorros', tipo: 'ahorros', ultimos4: '9999' });
  procesarMensaje(dosAhorros, msg('r1', NOMINA_SIN_DIGITOS), ctx);
  assert.equal(
    dosAhorros.transactions[0].accountId,
    null,
    'con dos cuentas del mismo tipo no hay forma de adivinar cuál es',
  );
});

test('revisión cruzada: manual vinculado recibe la segunda fuente', () => {
  const d = base();
  d.transactions.push({
    id: 'manual',
    date: '2026-11-05',
    type: 'expense',
    amount: 5500,
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [],
  });
  vincular(d, procesarMensaje(d, msg('r1', PAGO, 'manual'), ctx).movimientoId);
  assert.equal(procesarMensaje(d, msg('r2', PAGO, 'gmail'), ctx).resultado, 'duplicado');
  assert.equal(d.transactions.length, 1);
});

test('revisión cruzada: confirmar aprende y las cuotas siguen al movimiento', () => {
  const d = base();
  d.tarjetas.push({ id: 'c', alias: 'V', ultimos4: '5566', tasaEA: 20 });
  d.settings.ingesta.autoConfirmar = false;
  const { movimientoId: id } = procesarMensaje(d, msg('r1', PAGO), ctx);
  confirmar(d, id, { category: 'Salud' });
  assert.equal(d.reglas[0].categoria, 'Salud');
  d.settings.ingesta.autoConfirmar = true;
  d.settings.ingesta.umbralAutoConfirmar = 0.5;
  const dif = procesarMensaje(
    d,
    msg(
      'r2',
      'Bancolombia: Compraste $600,000.00 con tu T.Cred *5566 en ALKOSTO en 6 cuotas el 05/11/2026 a las 11:00.',
    ),
    ctx,
  );
  assert.equal(d.comprasDiferidas.length, 1);
  descartar(d, dif.movimientoId);
  assert.equal(d.comprasDiferidas.length, 0, 'sin cuotas fantasma');
  d.settings.ingesta.autoConfirmar = false;
  const otra = procesarMensaje(
    d,
    msg(
      'r3',
      'Bancolombia: Compraste $700,000.00 con tu T.Cred *5566 en ALKOSTO en 6 cuotas el 05/11/2026 a las 11:00.',
    ),
    ctx,
  );
  assert.throws(() => confirmar(d, otra.movimientoId), /identificadores/);
});

test('revisión cruzada: dividir no duplica cuando llega la segunda fuente', () => {
  const d = base();
  d.settings.ingesta.autoConfirmar = false;
  const { movimientoId: id } = procesarMensaje(d, msg('r1', PAGO, 'manual'), ctx);
  const [a, b] = dividir(
    d,
    id,
    [
      { amount: 5000, category: 'A' },
      { amount: 500, category: 'B' },
    ],
    ctx.nuevoId,
  );
  assert.notEqual(a.fuentes, b.fuentes);
  assert.deepEqual(b.fuentes, []);
  assert.equal(procesarMensaje(d, msg('r2', PAGO, 'gmail'), ctx).resultado, 'duplicado');
  assert.equal(d.transactions.length, 2);
});

test('enseñar: dato al inicio, comercio variable y sin monto', () => {
  const texto =
    'Bancolombia: El 06/11/2026 a las 14:30 abonaste en EXITO NORTE por $120.000 con tu tarjeta *1234. Publicidad larga';
  const regla = proponerRegla(texto, 'compra_debito');
  const r = crearRegistro({ patrones: [] }, [regla]);
  const uno = r.analizar(texto, { fuente: 'manual' });
  assert.equal(uno.monto, 120000);
  assert.equal(uno.ultimos4, '1234');
  assert.equal(uno.comercio, 'EXITO NORTE');
  assert.equal(
    r.analizar(texto.replace('EXITO NORTE', 'CARULLA').replace('120.000', '5.000'), { fuente: 'manual' })
      .monto,
    5000,
  );
  assert.throws(() => proponerRegla('Bancolombia: aviso sin cifras', 'iva'), /monto/);
});

test('Power BI: tablas y CSV seguro', () => {
  assert.equal(celdaCsv('a,b'), '"a,b"');
  assert.equal(celdaCsv('a"b'), '"a""b"');
  assert.equal(celdaCsv('=1+1'), "'=1+1");
  assert.equal(celdaCsv(-5), '-5');
  assert.equal(celdaCsv(null), '');
  assert.equal(aCsv(['a'], [{ a: 1 }]), 'a\r\n1');
  const d = base();
  d.tarjetas.push({ id: 'c', alias: 'Visa', cupoTotal: 10, tasaEA: 1 });
  d.deudas.push({ id: 'd', tipo: 'consumo', saldo: 5, tasaEA: 2 });
  d.transactions.push(
    { id: 't', date: '2026-10-30', type: 'expense', amount: 10, category: 'X', accountId: 'a' },
    { id: 'p', date: '2026-10-30', type: 'expense', amount: 10, estado: 'pendiente_revision' },
  );
  const t = tablasPowerBi(d, '2026-11-02');
  assert.equal(t.movimientos.length, 1, 'excluye pendientes');
  assert.equal(t.movimientos[0].tipo, 'gasto');
  assert.equal(t.calendario[0].fecha, '2026-10-01');
  assert.equal(t.calendario.at(-1).fecha, '2026-11-02');
  assert.equal(t.tarjetas[0].cupo_total, 10);
  assert.equal(t.deudas[0].saldo, 5);
  const csv = archivosCsv(t);
  assert.ok(csv['movimientos.csv'].startsWith('id,fecha'));
  assert.equal(archivosCsv({ vacia: [] })['vacia.csv'], '');
  assert.deepEqual(tablasPowerBi(base(), '2026-11-02').calendario, []);
});

test('tablasPowerBi: movimientos.csv incluye etiquetas', () => {
  const d = base();
  d.transactions.push({
    id: 'e',
    date: '2026-10-30',
    type: 'expense',
    amount: 10,
    accountId: 'a',
    etiquetas: ['viaje', 'Cartagena'],
  });
  const t = tablasPowerBi(d, '2026-11-02');
  assert.equal(t.movimientos[0].etiquetas, 'viaje; Cartagena');
});

test('registro local: acotado y sin tokens', () => {
  const log = [];
  registrar(log, 'error', 'fallo https://x/exec?action=ack&token=abc123&ids=1');
  registrar(log, 'info', 'clave 0123456789abcdef0123456789abcdef0123');
  assert.ok(!log[0].mensaje.includes('abc123'));
  assert.ok(!log[1].mensaje.includes('0123456789abcdef'));
  for (let i = 0; i < 250; i++) registrar(log, 'info', 'x');
  assert.equal(log.length, 200);
});

test('tasa de ahorro: mismo texto en todas las pantallas, sin porcentajes absurdos', () => {
  assert.equal(textoTasaAhorro({ income: 1000, expense: 800, savingsRate: 20 }), '20 %');
  assert.equal(textoTasaAhorro({ income: 1000, expense: 1500, savingsRate: -50 }), '-50 %');
  assert.equal(textoTasaAhorro({ income: 116500, expense: 605500, savingsRate: -420 }), 'Déficit');
  assert.equal(textoTasaAhorro({ income: 0, expense: 10, savingsRate: 0 }), 'Sin ingresos');
  assert.equal(textoTasaAhorro({ income: 0, expense: 0, savingsRate: 0 }), '0 %');
});

test('enseñar: el comercio es el que sigue a "a/en/para", no una sigla como PSE', () => {
  const primero =
    'Bancolombia: Hiciste un pago PSE por $230.000,00 a ETB COLOMBIA desde tu cuenta *1234 el 10/11/2026 a las 11:20.';
  const regla = proponerRegla(primero, 'pago_servicio');
  const r = crearRegistro({ patrones: [] }, [regla]);
  assert.equal(r.analizar(primero, { fuente: 'manual' }).comercio, 'ETB COLOMBIA');
  const segundo = r.analizar(
    'Bancolombia: Hiciste un pago PSE por $54.900,00 a CLARO COLOMBIA desde tu cuenta *1234 el 11/11/2026 a las 08:05.',
    { fuente: 'manual' },
  );
  assert.equal(segundo.monto, 54900);
  assert.equal(segundo.comercio, 'CLARO COLOMBIA');
  assert.equal(segundo.fecha, '2026-11-11');
  assert.equal(elegirComercio('Compraste $9.900 en DLO*Didi con tu T.Deb *1234'), 'DLO*Didi');
  assert.equal(
    elegirComercio('Pago QR exitoso por $12.000 en PANADERIA LA 80 desde tu cuenta'),
    'PANADERIA LA 80',
  );
  assert.equal(elegirComercio('Abonaste $45.000 al fondo X desde **1234'), null);
});

test('Power BI: un retiro exporta su cuenta destino y el saldo del efectivo se puede reconstruir', () => {
  const d = base();
  d.accounts.push({ id: 'e', name: 'Efectivo', tipo: 'efectivo', startBalance: 20000 });
  d.transactions.push(
    {
      id: 'r',
      date: '2026-11-10',
      type: 'transferencia',
      amount: 150000,
      accountId: 'a',
      cuentaDestinoId: 'e',
      estado: 'confirmado',
    },
    {
      id: 'g',
      date: '2026-11-11',
      type: 'expense',
      amount: 40000,
      accountId: 'e',
      category: 'Transporte',
      estado: 'confirmado',
    },
  );
  const { movimientos } = tablasPowerBi(d, '2026-11-12');
  const retiro = movimientos.find((m) => m.id === 'r');
  assert.equal(retiro.cuenta_id, 'a');
  assert.equal(retiro.cuenta_destino_id, 'e');
  assert.equal(movimientos.find((m) => m.id === 'g').cuenta_destino_id, '');
  const efectivo = movimientos.reduce((s, m) => {
    if (m.cuenta_destino_id === 'e') s += m.monto;
    if (m.cuenta_id === 'e' && m.tipo === 'gasto') s -= m.monto;
    return s;
  }, 20000);
  assert.equal(efectivo, saldoCuenta(d.accounts[1], d.transactions));
});

test('validarCopia rechaza prestamos que no son una lista (la pantalla de Amortizaciones fallaría)', () => {
  assert.throws(() => validarCopia({ prestamos: { a: 1 } }), /prestamos/);
  assert.doesNotThrow(() => validarCopia({ prestamos: [] }));
});

test('conciliación: un cobro fijo confirmado es candidato, y nunca para dos correos a la vez', () => {
  const fijo = {
    id: 'f',
    type: 'expense',
    amount: 1500000,
    date: '2026-12-05',
    origen: 'fijo',
    estado: 'confirmado',
  };
  const correo1 = { id: 'g1', type: 'expense', amount: 1500000, date: '2026-12-05', origen: 'gmail' };
  assert.equal(buscarCandidatoManual(correo1, [fijo, correo1]), fijo);
  // Otro pendiente ya lo reclama: el segundo correo no puede ir al mismo registro.
  const reclamado = { ...correo1, conciliarCon: 'f', estado: 'pendiente_revision' };
  const correo2 = { id: 'g2', type: 'expense', amount: 1500000, date: '2026-12-05', origen: 'gmail' };
  assert.equal(buscarCandidatoManual(correo2, [fijo, reclamado, correo2]), null);
});

test('completar desde la fuente: un registro sin cuenta toma la tarjeta del banco', async () => {
  const { completarDesdeFuente } = await import('../../js/services/deduplicacion.js');
  const manual = { id: 'm', amount: 300000, accountId: null, tarjetaId: null };
  completarDesdeFuente(manual, {
    tarjetaId: 'visa',
    method: 'Crédito',
    fuentes: [{ fuente: 'gmail', rowId: 1 }],
  });
  assert.equal(manual.tarjetaId, 'visa');
  const conCuenta = { id: 'c', accountId: 'b' };
  completarDesdeFuente(conCuenta, { tarjetaId: 'visa' });
  assert.equal(conCuenta.tarjetaId, undefined, 'lo que ya tiene cuenta no se pisa');
});

test('deduplicación simétrica: un retiro importado del extracto no se duplica al llegar su correo', async () => {
  const { buscarDuplicado } = await import('../../js/services/deduplicacion.js');
  const delExtracto = {
    id: 'x',
    type: 'expense',
    amount: 300000,
    date: '2026-12-03',
    comercio: 'RETIRO CAJERO CC ANDINO',
    accountId: 'banco',
    origen: 'importacion',
    fuentes: [{ fuente: 'csv', hash: 'h1' }],
  };
  const correo = {
    type: 'transferencia',
    amount: 300000,
    date: '2026-12-03',
    comercio: 'Cajero Andino',
    accountId: 'banco',
    cuentaDestinoId: 'efectivo',
  };
  assert.equal(buscarDuplicado(correo, 'gmail', [delExtracto]), delExtracto);
  // Otra cuenta: no es el mismo evento.
  assert.equal(buscarDuplicado({ ...correo, accountId: 'otra' }, 'gmail', [delExtracto]), null);
  // Pago de tarjeta: débito en la cuenta frente al pago reconocido en el correo.
  const pagoExtracto = { ...delExtracto, id: 'p', comercio: 'PAGO TC VISA', amount: 900000 };
  const pagoCorreo = {
    type: 'pago_tarjeta',
    amount: 900000,
    date: '2026-12-04',
    accountId: 'banco',
    tarjetaId: 'visa',
  };
  assert.equal(buscarDuplicado(pagoCorreo, 'gmail', [pagoExtracto]), pagoExtracto);
});

test('dividir: solo la primera parte concilia, y la compra a cuotas conserva el total del banco', () => {
  let n = 0;
  const datos = {
    tarjetas: [{ id: 'visa', tasaEA: 28 }],
    comprasDiferidas: [],
    transactions: [
      {
        id: 'man',
        type: 'expense',
        amount: 600000,
        date: '2026-12-01',
        origen: 'manual',
        estado: 'confirmado',
      },
      {
        id: 'g',
        type: 'expense',
        amount: 600000,
        date: '2026-12-01',
        origen: 'gmail',
        estado: 'pendiente_revision',
        tarjetaId: 'visa',
        esCuota: true,
        cuotaInfo: { nCuotas: 6 },
        conciliarCon: 'man',
        referenciaBanco: 'R1',
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
    ],
  };
  const [primera, segunda] = dividir(
    datos,
    'g',
    [
      { amount: 400000, category: 'Hogar' },
      { amount: 200000, category: 'Ropa' },
    ],
    () => `n${++n}`,
  );
  assert.equal(primera.conciliarCon, 'man');
  assert.equal('conciliarCon' in segunda, false);
  assert.equal(segunda.referenciaBanco, null);
  registrarDiferida(datos, primera, () => `d${++n}`);
  assert.equal(datos.comprasDiferidas[0].montoOriginal, 600000);
});

test('export Power BI: nota, referencia, recurso y deuda; bolsillos, metas, inversiones y préstamos al día', () => {
  const datos = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 1000000 }],
    pockets: [{ id: 'p', name: 'Viajes', startBalance: 0 }],
    goals: [{ id: 'g', name: 'Moto', target: 5000000 }],
    investments: [
      { id: 'i', entity: 'CDT X', amount: 2000000, rate: 11, startDate: '2026-06-01', termMonths: 12 },
    ],
    tarjetas: [],
    deudas: [],
    prestamos: [
      { id: 'pr', nombre: 'Carro', montoInicial: 1200000, plazoMeses: 12, tasaMV: 0, cuotasPagadas: 2 },
    ],
    transactions: [
      {
        id: 't1',
        type: 'transfer_in',
        amount: 300000,
        accountId: 'a',
        targetType: 'pocket',
        targetId: 'p',
        date: '2026-12-01',
        note: 'ahorro',
        estado: 'confirmado',
      },
      {
        id: 't2',
        type: 'expense',
        amount: 90000,
        accountId: 'a',
        date: '2026-12-02',
        referenciaBanco: 'R77',
        estado: 'confirmado',
      },
      { id: 't3', type: 'expense', amount: 50000, accountId: 'a', date: '2026-12-30', estado: 'confirmado' },
    ],
  };
  const t = tablasPowerBi(datos, '2026-12-10');
  const m = Object.fromEntries(t.movimientos.map((x) => [x.id, x]));
  assert.equal(m.t1.nota, 'ahorro');
  assert.equal(m.t1.recurso, 'pocket:p');
  assert.equal(m.t2.referencia, 'R77');
  assert.equal(t.bolsillos[0].saldo, 300000);
  assert.equal(
    t.cuentas[0].saldo,
    saldoCuenta(datos.accounts[0], datos.transactions.slice(0, 2)),
    'el gasto programado del 30 aún no cuenta',
  );
  assert.deepEqual(
    t.deudas.map((d) => [d.tipo, d.saldo]),
    [['prestamo', 1000000]],
  );
  assert.equal(t.inversiones[0].capital, 2000000);
  assert.equal(t.metas[0].objetivo, 5000000);
});

test('flujos: registro propio ya completado por el extracto sigue siendo candidato para el correo', () => {
  const manual = {
    id: 'm',
    type: 'expense',
    amount: 32000,
    date: '2026-12-02',
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [{ fuente: 'csv', hash: 'h' }],
  };
  const correo = {
    id: 'g',
    type: 'expense',
    amount: 32000,
    date: '2026-12-02',
    origen: 'gmail',
    fuentes: [{ fuente: 'gmail', rowId: 'r' }],
  };
  assert.equal(buscarCandidatoManual(correo, [manual, correo]), manual);
  // Ya tiene un correo: el segundo correo no es el mismo registro.
  manual.fuentes.push({ fuente: 'gmail', rowId: 'r0' });
  assert.equal(buscarCandidatoManual(correo, [manual, correo]), null);
});

test('flujos: un traslado a mano es candidato del correo de transferencia enviada (gasto)', () => {
  const traslado = {
    id: 't',
    type: 'transferencia',
    amount: 500000,
    date: '2026-12-02',
    origen: 'manual',
    estado: 'confirmado',
    accountId: 'aho',
    cuentaDestinoId: 'cte',
  };
  const correo = {
    id: 'g',
    type: 'expense',
    amount: 500000,
    date: '2026-12-02',
    accountId: 'aho',
    fuentes: [{ fuente: 'gmail', rowId: 'r' }],
  };
  assert.equal(buscarCandidatoManual(correo, [traslado, correo]), traslado);
});

test('flujos: una compra con tarjeta no es duplicado de un débito de cuenta del extracto', async () => {
  const { tiposCompatibles } = await import('../../js/services/deduplicacion.js');
  assert.equal(
    tiposCompatibles(
      { type: 'expense', accountId: 'aho' },
      { type: 'expense', tarjetaId: 'visa', accountId: null },
    ),
    null,
  );
  assert.equal(
    tiposCompatibles({ type: 'expense', accountId: 'aho' }, { type: 'expense', accountId: 'aho' }),
    'igual',
  );
});

test('flujos: dos filas iguales del extracto y un solo registro: solo una es duplicada', async () => {
  const { analizarExtractoCsv } = await import('../../js/services/importarCsv.js');
  const datos = {
    transactions: [
      {
        id: 'm',
        type: 'expense',
        amount: 5000,
        date: '2026-12-03',
        comercio: 'tinto',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
  };
  const csv = 'Fecha,Descripción,Valor\n2026-12-03,CAFE,-5000\n2026-12-03,CAFE,-5000\n';
  const r = analizarExtractoCsv(csv, datos, { accountId: 'a' });
  assert.equal(r.duplicados, 1);
  assert.equal(r.nuevos, 1);
});

test('flujos: vincular un ingerido dividido descarta sus otras partes; descartar también', () => {
  let n = 0;
  const base = () => ({
    tarjetas: [],
    comprasDiferidas: [],
    ingesta: [],
    transactions: [
      {
        id: 'man',
        type: 'expense',
        amount: 100000,
        date: '2026-12-01',
        origen: 'manual',
        estado: 'confirmado',
      },
      {
        id: 'g',
        type: 'expense',
        amount: 100000,
        date: '2026-12-01',
        origen: 'gmail',
        estado: 'pendiente_revision',
        conciliarCon: 'man',
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
    ],
  });
  const d1 = base();
  dividir(
    d1,
    'g',
    [
      { amount: 70000, category: 'A' },
      { amount: 30000, category: 'B' },
    ],
    () => `p${++n}`,
  );
  vincular(d1, 'g');
  assert.equal(d1.transactions.filter((t) => t.estado !== 'descartado').length, 1);
  const d2 = base();
  dividir(
    d2,
    'g',
    [
      { amount: 70000, category: 'A' },
      { amount: 30000, category: 'B' },
    ],
    () => `q${++n}`,
  );
  descartar(d2, 'g');
  assert.equal(d2.transactions.filter((t) => t.estado === 'pendiente_revision').length, 0);
});

test('flujos: el plan de cuotas de una compra dividida conserva el total al editarla', async () => {
  const { sincronizarDiferidas } = await import('../../js/domain/causacion.js');
  const datos = {
    tarjetas: [{ id: 'visa', diaCorte: 25 }],
    comprasDiferidas: [
      {
        id: 'd',
        movimientoId: 'g',
        tarjetaId: 'visa',
        montoOriginal: 1200000,
        nCuotas: 12,
        fechaCompra: '2026-12-01',
        mesInicio: '2026-12',
      },
    ],
    transactions: [
      {
        id: 'g',
        type: 'expense',
        amount: 800000,
        montoIngerido: 1200000,
        date: '2026-12-01',
        tarjetaId: 'visa',
        estado: 'confirmado',
      },
      {
        id: 'g2',
        type: 'expense',
        amount: 400000,
        divididoDe: 'g',
        date: '2026-12-01',
        tarjetaId: 'visa',
        estado: 'confirmado',
      },
    ],
  };
  sincronizarDiferidas(datos, datos.transactions[0]);
  assert.equal(datos.comprasDiferidas[0].montoOriginal, 1200000);
});

test('aceptar todos: un pago de tarjeta sin cuenta se queda pendiente; con cuenta por defecto la toma', async () => {
  const { cambiosParaLote } = await import('../../js/services/ingesta.js');
  const pago = { type: 'pago_tarjeta', amount: 1000000, tarjetaId: 'c1', accountId: null };
  assert.equal(cambiosParaLote(pago, null), null);
  assert.deepEqual(cambiosParaLote(pago, 'a'), { accountId: 'a' });
  assert.equal(cambiosParaLote({ type: 'avance', accountId: 'a', tarjetaId: null }, 'a'), null);
  assert.deepEqual(
    cambiosParaLote({ type: 'expense', amount: 5000, accountId: null, tarjetaId: null }, 'a'),
    {
      accountId: 'a',
    },
  );
});

test('el correo de pago de tarjeta precisa el débito que ya trajo el extracto de la cuenta', async () => {
  const { completarDesdeFuente } = await import('../../js/services/deduplicacion.js');
  const debito = {
    id: 'x',
    type: 'expense',
    amount: 500000,
    accountId: 'a',
    category: 'Otros',
    origen: 'csv',
    fuentes: [{ fuente: 'csv', hash: 'h' }],
  };
  completarDesdeFuente(debito, {
    type: 'pago_tarjeta',
    amount: 500000,
    accountId: 'a',
    tarjetaId: 'c1',
    fuentes: [{ fuente: 'gmail', rowId: '9' }],
  });
  assert.equal(debito.type, 'pago_tarjeta');
  assert.equal(debito.tarjetaId, 'c1');
  // Lo que el usuario clasificó a mano no se toca.
  const manual = {
    type: 'expense',
    amount: 500000,
    accountId: 'a',
    origen: 'manual',
    fuentes: [{ fuente: 'csv', hash: 'h' }],
  };
  completarDesdeFuente(manual, { type: 'pago_tarjeta', accountId: 'a', tarjetaId: 'c1', fuentes: [] });
  assert.equal(manual.type, 'expense');
});

test('conciliar: un fijo descartado no recibe el correo real y la sugerencia se limpia', async () => {
  const { paresPorConciliar, vincular, limpiarConciliaciones } = await import(
    '../../js/services/conciliacion.js'
  );
  const datos = {
    transactions: [
      { id: 'f', type: 'expense', amount: 1500000, date: '2026-12-05', origen: 'fijo', estado: 'descartado' },
      {
        id: 'g',
        type: 'expense',
        amount: 1500000,
        date: '2026-12-05',
        origen: 'gmail',
        estado: 'pendiente_revision',
        conciliarCon: 'f',
        fuentes: [{ fuente: 'gmail', rowId: '1' }],
      },
    ],
    ingesta: [],
  };
  assert.equal(paresPorConciliar(datos.transactions).length, 0);
  assert.throws(() => vincular(datos, 'g'));
  assert.equal(datos.transactions.length, 2);
  assert.equal(limpiarConciliaciones(datos.transactions), 1);
  assert.equal(datos.transactions[1].conciliarCon, undefined);
});

test('enseñar a la app: una regla aprendida de un correo de Nequi reconoce ese correo por Gmail', async () => {
  const { proponerRegla } = await import('../../js/services/ingesta.js');
  const { crearRegistro } = await import('../../js/parsers/registry.js');
  const texto = 'Nequi te cuenta: movimiento de salida por $23.500 hacia PANADERIA LA 14';
  const sin = crearRegistro({ patrones: [] }, []);
  assert.equal(sin.analizar(texto, { fuente: 'gmail' }), null);
  const con = crearRegistro({ patrones: [] }, [proponerRegla(texto, 'compra_debito')]);
  const r = con.analizar(texto, { fuente: 'gmail' });
  assert.equal(r?.monto, 23500);
});

test('registro rápido: tarjeta y cuenta nombradas cargan solo a la tarjeta; cuotas sin tarjeta clara se preguntan', async () => {
  const { parsearEntradaRapida } = await import('../../js/services/rapido.js');
  const datos = {
    accounts: [{ id: 'a', name: 'Bancolombia' }],
    tarjetas: [
      { id: 'v', alias: 'Visa' },
      { id: 'm', alias: 'Master' },
    ],
    reglas: [],
  };
  const r = parsearEntradaRapida('mercado 250000 bancolombia visa', datos, { hoy: '2026-12-10' });
  assert.equal(r.ok, true);
  assert.deepEqual(
    [r.accountId ?? r.movimiento?.accountId ?? null, r.tarjetaId ?? r.movimiento?.tarjetaId],
    [null, 'v'],
  );
  assert.equal(parsearEntradaRapida('tv 1200000 6 cuotas', datos, { hoy: '2026-12-10' }).ok, false);
});

test('revisar pendiente: ni ingreso a tarjeta ni cargo a tarjeta cerrada', async () => {
  const { validarEdicionPendiente: v } = await import('../../js/ui/ingesta.js');
  const cuentas = [{ id: 'a' }];
  const tarjetas = [{ id: 'c' }, { id: 'z', estado: 'cerrada' }];
  assert.match(v('income', 'tarjeta:c', '', '', cuentas, tarjetas), /ingreso/);
  assert.match(v('expense', 'tarjeta:z', '', '', cuentas, tarjetas), /cerrada/);
  assert.equal(v('expense', 'tarjeta:c', '', '', cuentas, tarjetas), '');
});

test('unificar categoría: el presupuesto, los fijos y las reglas siguen a la nueva', async () => {
  const { unificarCategoria } = await import('../../js/services/categorizacion.js');
  const datos = {
    reglas: [{ comercio: 'EXITO', categoria: 'Mercado' }],
    presupuestos: [
      { categoria: 'Mercado', limite: 200000 },
      { categoria: 'Alimentación', limite: 300000 },
    ],
    gastosFijos: [{ nombre: 'Canasta', tipo: 'expense', categoria: 'Mercado' }],
    plantillas: [{ nombre: 'Pan', tipo: 'expense', categoria: 'Mercado' }],
  };
  unificarCategoria(datos, 'Mercado', 'Alimentación');
  assert.deepEqual(datos.presupuestos, [{ categoria: 'Alimentación', limite: 500000 }]);
  assert.equal(datos.gastosFijos[0].categoria, 'Alimentación');
  assert.equal(datos.plantillas[0].categoria, 'Alimentación');
  assert.equal(datos.reglas[0].categoria, 'Alimentación');
});

test('aceptar todos: retiro sin destino, compra a crédito sin tarjeta y cargo a tarjeta cerrada quedan pendientes', async () => {
  const { cambiosParaLote } = await import('../../js/services/ingesta.js');
  assert.equal(
    cambiosParaLote({ type: 'transferencia', amount: 400000, accountId: 'a', cuentaDestinoId: null }, 'a'),
    null,
  );
  assert.deepEqual(
    cambiosParaLote({ type: 'transferencia', amount: 400000, accountId: 'a', cuentaDestinoId: 'e' }, 'a'),
    {},
  );
  assert.equal(
    cambiosParaLote({ type: 'expense', amount: 600000, tipoMensaje: 'compra_credito', esCuota: true }, 'a'),
    null,
  );
  assert.equal(
    cambiosParaLote({ type: 'expense', amount: 150000, tarjetaId: 'v' }, 'a', [
      { id: 'v', estado: 'cerrada' },
    ]),
    null,
  );
  assert.equal(cambiosParaLote({ type: 'expense', amount: 0 }, 'a'), null);
});

test('deduplicación: misma referencia con otro monto no se funde; un cargo del extracto descartado absorbe su correo', async () => {
  const { buscarDuplicado, esMismoMovimiento } = await import('../../js/services/deduplicacion.js');
  const a = { type: 'expense', amount: 20000, date: '2026-12-01', accountId: 'a', referenciaBanco: '123456' };
  const b = { type: 'expense', amount: 90000, date: '2026-12-05', accountId: 'b', referenciaBanco: '123456' };
  assert.equal(esMismoMovimiento(a, b), false);
  const descartado = {
    id: 'x',
    type: 'expense',
    amount: 80000,
    date: '2026-12-03',
    comercio: 'TIENDA',
    accountId: 'a',
    estado: 'descartado',
    fuentes: [{ fuente: 'csv', hash: 'h' }],
  };
  const correo = { type: 'expense', amount: 80000, date: '2026-12-03', comercio: 'TIENDA', accountId: 'a' };
  assert.equal(buscarDuplicado(correo, 'gmail', [descartado])?.id, 'x');
});

test('importar: un lote con extracto de tarjeta y de cuenta se pide por separado', async () => {
  const { mezclaTarjetaYCuenta } = await import('../../js/ui/ingesta.js');
  assert.equal(mezclaTarjetaYCuenta([{ banco: { tarjeta: true } }, { banco: { tarjeta: false } }]), true);
  assert.equal(mezclaTarjetaYCuenta([{ banco: { tarjeta: true } }, { banco: null }]), true);
  assert.equal(mezclaTarjetaYCuenta([{ banco: { tarjeta: true } }, { banco: { tarjeta: true } }]), false);
  assert.equal(mezclaTarjetaYCuenta([{ banco: null }]), false);
});

test('deduplicación: cargos iguales en dos tarjetas distintas no se funden', async () => {
  const { tiposCompatibles } = await import('../../js/services/deduplicacion.js');
  const a = { type: 'expense', amount: 80000, tarjetaId: 'tc1', accountId: null };
  const b = { type: 'expense', amount: 80000, tarjetaId: 'tc2', accountId: null };
  assert.equal(tiposCompatibles(a, b), null);
  assert.equal(tiposCompatibles(a, { ...b, tarjetaId: 'tc1' }), 'igual');
});

test('deduplicación: el pago del extracto de la tarjeta es el débito que el banco ya registró en la cuenta', async () => {
  const { tiposCompatibles } = await import('../../js/services/deduplicacion.js');
  const pago = { type: 'pago_tarjeta', amount: 500000, tarjetaId: 'tc1', accountId: null };
  const debitoBanco = {
    type: 'expense',
    amount: 500000,
    accountId: 'acc1',
    descripcion: 'PAGO TARJETA VISA',
    origen: 'importacion',
    fuentes: [{ fuente: 'csv' }],
  };
  assert.equal(tiposCompatibles(pago, debitoBanco), 'cruzado');
  // Otro débito del mismo monto (el arriendo a un tercero) no es el pago de la tarjeta.
  assert.equal(tiposCompatibles(pago, { ...debitoBanco, descripcion: 'TRANSFERENCIA A JUAN PEREZ' }), null);
  assert.equal(tiposCompatibles(pago, { ...debitoBanco, descripcion: 'RECARGA DE TARJETA CIVICA' }), null);
  assert.equal(tiposCompatibles(pago, { ...debitoBanco, descripcion: 'C MANEJO TARJ DEB' }), null);
  // Un gasto anotado a mano no se absorbe solo: se decide en Conciliar.
  assert.equal(tiposCompatibles(pago, { ...debitoBanco, origen: 'manual', fuentes: [] }), null);
});

test('importar: la misma referencia en un débito y en un abono son dos movimientos', () => {
  const existentes = [
    {
      id: 'd',
      type: 'expense',
      amount: 1000000,
      date: '2026-12-01',
      accountId: 'acc1',
      referenciaBanco: '987654',
      estado: 'confirmado',
    },
  ];
  const r = buscarCoincidenciaExistente(
    { type: 'income', amount: 1000000, fecha: '2026-12-01', referencia: '987654', descripcion: 'ABONO' },
    existentes,
    { accountId: 'acc2' },
  );
  assert.equal(r, null);
});

test('conciliar: "es el mismo" con el correo de un pago de tarjeta lo vuelve pago y no gasto', async () => {
  const { vincular } = await import('../../js/services/conciliacion.js');
  const datos = {
    ingesta: [],
    comprasDiferidas: [],
    transactions: [
      {
        id: 'man',
        type: 'expense',
        amount: 500000,
        date: '2026-12-05',
        accountId: 'acc1',
        origen: 'manual',
        estado: 'confirmado',
        category: 'Otros',
        fuentes: [],
      },
      {
        id: 'ing',
        type: 'pago_tarjeta',
        amount: 500000,
        date: '2026-12-05',
        accountId: 'acc1',
        tarjetaId: 'tc1',
        origen: 'gmail',
        estado: 'pendiente_revision',
        conciliarCon: 'man',
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
    ],
  };
  const m = vincular(datos, 'ing');
  assert.equal(m.type, 'pago_tarjeta');
  assert.equal(m.tarjetaId, 'tc1');
  assert.equal(datos.transactions.length, 1);
});

test('conciliar: un cobro fijo pendiente unido a su correo queda confirmado', async () => {
  const { vincular } = await import('../../js/services/conciliacion.js');
  const datos = {
    ingesta: [],
    transactions: [
      {
        id: 'f',
        type: 'expense',
        amount: 45000,
        date: '2026-12-10',
        accountId: 'acc1',
        origen: 'fijo',
        fijoId: 'n',
        estado: 'pendiente_revision',
        fuentes: [],
      },
      {
        id: 'g',
        type: 'expense',
        amount: 45000,
        date: '2026-12-10',
        accountId: 'acc1',
        origen: 'gmail',
        estado: 'pendiente_revision',
        conciliarCon: 'f',
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
    ],
  };
  assert.equal(vincular(datos, 'g').estado, 'confirmado');
});

test('conciliar: las partes ya confirmadas del correo dividido no se suman al registro manual', async () => {
  const { vincular } = await import('../../js/services/conciliacion.js');
  const datos = {
    ingesta: [],
    transactions: [
      {
        id: 'man',
        type: 'expense',
        amount: 100000,
        date: '2026-12-05',
        accountId: 'a',
        origen: 'manual',
        estado: 'confirmado',
        fuentes: [],
      },
      {
        id: 'g',
        type: 'expense',
        amount: 60000,
        date: '2026-12-05',
        accountId: 'a',
        origen: 'gmail',
        estado: 'pendiente_revision',
        conciliarCon: 'man',
        fuentes: [{ fuente: 'gmail', rowId: 'r' }],
      },
      {
        id: 'g2',
        type: 'expense',
        amount: 40000,
        date: '2026-12-05',
        accountId: 'a',
        divididoDe: 'g',
        estado: 'confirmado',
        fuentes: [],
      },
    ],
  };
  vincular(datos, 'g');
  const vigentes = datos.transactions.filter((t) => t.estado === 'confirmado');
  assert.equal(
    vigentes.reduce((s, t) => s + t.amount, 0),
    100000,
  );
});

test('pago de tarjeta del extracto de la tarjeta toma la cuenta del débito que llega después', async () => {
  const { completarDesdeFuente } = await import('../../js/services/deduplicacion.js');
  const pago = {
    type: 'pago_tarjeta',
    amount: 200000,
    tarjetaId: 'v',
    accountId: null,
    estado: 'pendiente_revision',
  };
  completarDesdeFuente(pago, { type: 'expense', amount: 200000, accountId: 'a' });
  assert.equal(pago.accountId, 'a');
});

test('alerta de Lulo con una sola cuenta Bancolombia: no se carga a esa cuenta', () => {
  const d = {
    ...base(),
    accounts: [{ id: 'b', name: 'Bancolombia Ahorros', tipo: 'ahorros', startBalance: 200000 }],
  };
  procesarMensaje(d, msg('l1', 'Lulo Bank: Compraste $50.000 en TIENDA el 10/12/2026', 'manual'), ctx);
  const t = d.transactions.at(-1);
  assert.equal(t.accountId, null);
});

test('mensaje pegado sin fecha: la misma alerta en otro día es otra compra', async () => {
  const { idMensajePegado } = await import('../../js/ui/ingesta.js');
  const t = 'Nequi: Pagaste $15.000 en TIENDA';
  assert.notEqual(idMensajePegado(t, '2026-12-07T10:00'), idMensajePegado(t, '2026-12-08T10:00'));
  const f = 'Bancolombia: Compraste $15.000 en TIENDA el 06/12/2026';
  assert.equal(idMensajePegado(f, '2026-12-07T10:00'), idMensajePegado(f, '2026-12-08T10:00'));
});

test('importar: el débito de la cuenta se une al pago que ya entró desde el extracto de la tarjeta', () => {
  const datos = {
    accounts: [{ id: 'a' }],
    tarjetas: [{ id: 'v', estado: 'activa' }],
    reglas: [],
    transactions: [
      {
        id: 'pg',
        type: 'pago_tarjeta',
        amount: 2000000,
        date: '2026-12-05',
        tarjetaId: 'v',
        accountId: null,
        origen: 'importacion',
        estado: 'pendiente_revision',
        fuentes: [{ fuente: 'csv', hash: 'h' }],
      },
    ],
  };
  const r = buscarCoincidenciaExistente(
    { type: 'expense', amount: 2000000, fecha: '2026-12-05', descripcion: 'PAGO TARJETA VISA' },
    datos.transactions,
    { accountId: 'a' },
  );
  assert.equal(r?.existente.id, 'pg');
});

test('conciliar: un abono a deuda con interés se ofrece para el correo de su débito total', async () => {
  const { buscarCandidatoManual } = await import('../../js/services/conciliacion.js');
  const tx = [
    {
      id: 'i',
      type: 'interes',
      amount: 50000,
      date: '2026-12-05',
      accountId: 'a',
      deudaId: 'd',
      pagoId: 'g',
      origen: 'manual',
      estado: 'confirmado',
      fuentes: [],
    },
    {
      id: 'c',
      type: 'pago_deuda',
      amount: 450000,
      date: '2026-12-05',
      accountId: 'a',
      deudaId: 'd',
      pagoId: 'g',
      origen: 'manual',
      estado: 'confirmado',
      fuentes: [],
    },
  ];
  const correo = {
    id: 'm',
    type: 'expense',
    amount: 500000,
    date: '2026-12-05',
    accountId: 'a',
    fuentes: [{ fuente: 'gmail', rowId: 'r' }],
  };
  assert.equal(buscarCandidatoManual(correo, [...tx, correo])?.id, 'c');
});

test('conciliar: un traslado a mano recibe el correo de la salida y el de la entrada', async () => {
  const { buscarCandidatoManual, vincular } = await import('../../js/services/conciliacion.js');
  const datos = {
    ingesta: [],
    transactions: [
      {
        id: 't',
        type: 'transferencia',
        amount: 1000000,
        date: '2026-12-05',
        accountId: 'A',
        cuentaDestinoId: 'B',
        origen: 'manual',
        estado: 'confirmado',
        fuentes: [],
      },
    ],
  };
  const sale = {
    id: 's',
    type: 'expense',
    amount: 1000000,
    date: '2026-12-05',
    accountId: 'A',
    origen: 'gmail',
    estado: 'pendiente_revision',
    fuentes: [{ fuente: 'gmail', rowId: 'r1' }],
  };
  sale.conciliarCon = buscarCandidatoManual(sale, [...datos.transactions, sale])?.id;
  datos.transactions.push(sale);
  assert.equal(sale.conciliarCon, 't');
  vincular(datos, 's');
  const entra = {
    id: 'e',
    type: 'income',
    amount: 1000000,
    date: '2026-12-05',
    accountId: 'B',
    origen: 'gmail',
    estado: 'pendiente_revision',
    fuentes: [{ fuente: 'gmail', rowId: 'r2' }],
  };
  assert.equal(buscarCandidatoManual(entra, [...datos.transactions, entra])?.id, 't');
});

test('importar: un extracto de tarjeta no entra a una cuenta aunque se elija en Destino', async () => {
  const { extractoAdmiteDestino } = await import('../../js/ui/ingesta.js');
  const archivos = [{ banco: { nombre: 'Bancolombia', tarjeta: true } }];
  assert.equal(extractoAdmiteDestino(archivos, { tarjetaId: null }), false);
  assert.equal(extractoAdmiteDestino(archivos, { tarjetaId: 'v' }), true);
  assert.equal(
    extractoAdmiteDestino([{ banco: { nombre: 'Bancolombia', tarjeta: false } }], { tarjetaId: null }),
    true,
  );
});

test('importar: el pago del extracto de la tarjeta no se une con el arriendo del mismo monto', () => {
  const existentes = [
    {
      id: 'arr',
      type: 'expense',
      amount: 500000,
      date: '2026-12-10',
      accountId: 'A',
      comercio: 'JUAN PEREZ',
      origen: 'gmail',
      estado: 'confirmado',
      fuentes: [{ fuente: 'gmail' }],
    },
    {
      id: 'pg',
      type: 'pago_tarjeta',
      amount: 500000,
      date: '2026-12-10',
      accountId: 'A',
      tarjetaId: 'T',
      origen: 'gmail',
      estado: 'confirmado',
      fuentes: [{ fuente: 'gmail' }],
    },
  ];
  const r = buscarCoincidenciaExistente(
    { type: 'pago_tarjeta', amount: 500000, fecha: '2026-12-10', descripcion: 'ABONO PAGO GRACIAS' },
    existentes,
    { tarjetaId: 'T' },
  );
  assert.equal(r?.existente.id, 'pg');
});

test('conciliar: el correo del abono de un CDT cobrado (capital + rendimiento) se ofrece con su cobro', async () => {
  const { buscarCandidatoManual } = await import('../../js/services/conciliacion.js');
  const { cobrarCdt } = await import('../../js/domain/patrimonio.js');
  const inv = {
    id: 'c',
    entity: 'Banco',
    amount: 10000000,
    rate: 10,
    termMonths: 12,
    startDate: '2025-12-01',
  };
  const datos = { accounts: [{ id: 'A' }], investments: [inv], transactions: [] };
  let n = 0;
  cobrarCdt(datos, inv, { accountId: 'A', fecha: '2026-12-02', nuevoId: () => `m${++n}` });
  const total = datos.transactions.filter((t) => t.accountId === 'A').reduce((s, t) => s + t.amount, 0);
  const correo = {
    id: 'e',
    type: 'income',
    amount: total,
    date: '2026-12-02',
    accountId: 'A',
    fuentes: [{ fuente: 'gmail', rowId: 'r' }],
  };
  assert.equal(buscarCandidatoManual(correo, [...datos.transactions, correo])?.type, 'withdraw_in');
});
