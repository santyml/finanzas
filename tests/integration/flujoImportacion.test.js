// Flujo de punta a punta: extracto ↔ Gmail ↔ conciliación ↔ cuotas.
// Solo datos sintéticos (tests/fixtures/bancos-sinteticos y textos inventados).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrar } from '../../js/services/migraciones.js';
import { crearRegistro } from '../../js/parsers/registry.js';
import { procesarMensaje, confirmar, dividir } from '../../js/services/ingesta.js';
import { vincular, paresPorConciliar } from '../../js/services/conciliacion.js';
import {
  analizarExtractoCsv,
  importarFilasCsv,
  interpretarCuotas,
  sugerirTarjeta,
} from '../../js/services/importarCsv.js';
import { categorizar, aprender } from '../../js/services/categorizacion.js';
import { saldoTarjeta } from '../../js/domain/tarjetas.js';
import { estadisticasMes, saldoCuenta } from '../../js/domain/movimientos.js';
import { cobrosDuplicados } from '../../js/domain/alertas.js';
import { proponerCausacionTodas, aplicarCausacion } from '../../js/domain/causacion.js';

const leer = (r) => JSON.parse(readFileSync(new URL(r, import.meta.url), 'utf8'));
const fixture = (nombre) =>
  readFileSync(new URL(`../fixtures/bancos-sinteticos/${nombre}`, import.meta.url), 'utf8');
const registro = crearRegistro(leer('../../js/parsers/bancolombia/patrones.json'));
const diccionario = leer('../../data/comercios.json');

function escenario() {
  const { datos } = migrar({
    accounts: [{ id: 'a', name: 'Ahorros', type: 'Ahorros', startBalance: 1000000, ultimos4: '1234' }],
  });
  datos.accounts[0].ultimos4 = '1234';
  datos.tarjetas.push(
    {
      id: 'c',
      alias: 'Visa',
      banco: 'Bancolombia',
      ultimos4: '5566',
      cupoTotal: 5000000,
      tasaEA: 26.82,
      diaCorte: 15,
      diaLimitePago: 30,
      saldoInicial: 0,
    },
    {
      id: 'nu',
      alias: 'Nu',
      banco: 'Nu',
      ultimos4: '9900',
      cupoTotal: 3000000,
      tasaEA: 30,
      diaCorte: 25,
      diaLimitePago: 5,
      saldoInicial: 0,
    },
  );
  let n = 0;
  const ctx = { registro, diccionario, nuevoId: () => `m${++n}` };
  return { datos, ctx };
}

const correo = (rowId, texto) => ({
  rowId,
  fuente: 'gmail',
  recibidoEn: '2026-12-01T08:00:00-05:00',
  textoRelevante: texto,
});

function importar(datos, ctx, texto, destino, estado = 'confirmado') {
  const analisis = analizarExtractoCsv(texto, datos, { ...destino, diccionario });
  const r = importarFilasCsv(analisis.filas, datos, { ...destino, estado, nuevoId: ctx.nuevoId });
  return { analisis, ...r };
}

const vigentes = (datos) => datos.transactions.filter((t) => t.estado !== 'descartado');

test('extracto de tarjeta: compras suben la deuda, el abono queda como pago y la baja al confirmarlo', () => {
  const { datos, ctx } = escenario();
  const { analisis } = importar(datos, ctx, fixture('nu.csv'), { tarjetaId: 'nu' });
  assert.equal(analisis.banco.tarjeta, true);
  assert.deepEqual(
    datos.transactions.map((t) => [t.type, t.amount, t.estado]),
    [
      ['expense', 120000, 'confirmado'],
      ['expense', 15500, 'confirmado'],
      ['pago_tarjeta', 135500, 'pendiente_revision'],
    ],
  );
  const tarjeta = datos.tarjetas.find((t) => t.id === 'nu');
  assert.equal(saldoTarjeta(tarjeta, datos.transactions), 135500);
  // El abono no es un ingreso.
  assert.equal(estadisticasMes(datos.transactions, '2026-11').income, 0);
  // El usuario elige la cuenta de origen del pago y la deuda queda en cero.
  const pago = datos.transactions.find((t) => t.type === 'pago_tarjeta');
  confirmar(datos, pago.id, { accountId: 'a' }, ctx);
  assert.equal(saldoTarjeta(tarjeta, datos.transactions), 0);
  assert.equal(saldoCuenta(datos.accounts[0], datos.transactions), 1000000 - 135500);
  // La compra 1/3 quedó como compra a cuotas con su plan.
  assert.equal(datos.comprasDiferidas.length, 1);
  assert.equal(datos.comprasDiferidas[0].nCuotas, 3);
  // Reimportar el mismo extracto no duplica nada (tampoco el pago ya confirmado).
  const otra = importar(datos, ctx, fixture('nu.csv'), { tarjetaId: 'nu' });
  assert.equal(otra.importados, 0);
  assert.equal(datos.comprasDiferidas.length, 1);
});

test('extracto Falabella sin destino de tarjeta: signo invertido por banco y abono como pago pendiente', () => {
  const { datos, ctx } = escenario();
  importar(datos, ctx, fixture('falabella.csv'), { accountId: 'a' });
  assert.deepEqual(
    datos.transactions.map((t) => [t.type, t.estado]),
    [
      ['expense', 'confirmado'],
      ['pago_tarjeta', 'pendiente_revision'],
    ],
  );
  assert.equal(sugerirTarjeta(datos.tarjetas, { nombre: 'Nu' }).id, 'nu');
  assert.equal(
    sugerirTarjeta(datos.tarjetas, { nombre: 'Banco Falabella' }).id,
    'c',
    'sin coincidencia, la primera',
  );
  assert.equal(sugerirTarjeta([], { nombre: 'Nu' }), null);
});

test('extracto primero y correo con cuotas después: completa el movimiento, crea la diferida y no duplica', () => {
  const { datos, ctx } = escenario();
  importar(datos, ctx, 'Fecha;Descripción;Valor\n05/11/2026;ALKOSTO;1.200.000', { tarjetaId: 'c' });
  assert.equal(datos.transactions.length, 1);
  assert.equal(datos.comprasDiferidas.length, 0);
  const r = procesarMensaje(
    datos,
    correo(
      'g1',
      'Bancolombia: Compraste $1,200,000.00 con tu T.Cred *5566 en ALKOSTO en 12 cuotas el 05/11/2026 a las 11:00.',
    ),
    ctx,
  );
  assert.equal(r.resultado, 'duplicado');
  assert.equal(datos.transactions.length, 1, '0 duplicados');
  const mov = datos.transactions[0];
  assert.equal(mov.esCuota, true);
  assert.deepEqual(mov.cuotaInfo, { nCuotas: 12 });
  assert.equal(mov.hora, '11:00');
  assert.equal(mov.ultimos4, '5566');
  assert.equal(mov.tipoMensaje, 'compra_diferida');
  assert.deepEqual(
    mov.fuentes.map((f) => f.fuente),
    ['csv', 'gmail'],
  );
  assert.equal(datos.comprasDiferidas.length, 1);
  assert.equal(datos.comprasDiferidas[0].movimientoId, mov.id);
  // Reprocesar el correo no crea otro plan.
  procesarMensaje(datos, { ...correo('g1', 'x'), textoRelevante: 'x' }, ctx);
  assert.equal(datos.comprasDiferidas.length, 1);
  assert.equal(cobrosDuplicados(datos.transactions, '2026-11-10').length, 0);
});

test('correo primero y extracto con cuota 3/12 después: el extracto completa cuotas y plan sin duplicar', () => {
  const { datos, ctx } = escenario();
  const r = procesarMensaje(
    datos,
    correo(
      'g1',
      'Bancolombia: Compraste $900,000.00 con tu T.Cred *5566 en TIENDA DEMO el 05/09/2026 a las 10:00.',
    ),
    ctx,
  );
  if (r.resultado !== 'confirmado') confirmar(datos, r.movimientoId, {}, ctx);
  const csv = 'Fecha;Descripción;Valor;Cuotas\n05/09/2026;TIENDA DEMO;900.000;3/12';
  const { analisis, importados } = importar(datos, ctx, csv, { tarjetaId: 'c' });
  assert.equal(analisis.duplicados, 1);
  assert.equal(importados, 0);
  assert.equal(datos.transactions.length, 1);
  const mov = datos.transactions[0];
  assert.equal(mov.esCuota, true);
  assert.deepEqual(mov.cuotaInfo, { nCuotas: 12, cuotaActual: 3 });
  assert.equal(datos.comprasDiferidas.length, 1);
  assert.equal(datos.comprasDiferidas[0].cuotasPagadas, 2);
  assert.equal(datos.comprasDiferidas[0].cuotasCausadas, 2);
  importar(datos, ctx, csv, { tarjetaId: 'c' });
  assert.equal(datos.comprasDiferidas.length, 1, 'sin plan duplicado');
});

test('correo a las 23:55 y extracto al día siguiente: un solo movimiento y ninguna alerta', () => {
  const texto =
    'Bancolombia: Compraste $89,900.00 con tu T.Cred *5566 en RESTAURANTE PRUEBA el 09/12/2026 a las 23:55.';
  // Correo primero.
  {
    const { datos, ctx } = escenario();
    procesarMensaje(datos, correo('g1', texto), ctx);
    const { analisis } = importar(datos, ctx, fixture('bancolombia_tc.csv'), { tarjetaId: 'c' });
    assert.equal(analisis.duplicados, 1);
    const restaurante = vigentes(datos).filter((t) => t.amount === 89900);
    assert.equal(restaurante.length, 1);
    assert.equal(restaurante[0].referenciaBanco, '123456', 'el extracto aporta la referencia');
    assert.equal(cobrosDuplicados(datos.transactions, '2026-12-12').length, 0);
  }
  // Extracto primero.
  {
    const { datos, ctx } = escenario();
    importar(datos, ctx, fixture('bancolombia_tc.csv'), { tarjetaId: 'c' });
    const r = procesarMensaje(datos, correo('g1', texto), ctx);
    assert.equal(r.resultado, 'duplicado');
    const restaurante = vigentes(datos).filter((t) => t.amount === 89900);
    assert.equal(restaurante.length, 1);
    assert.equal(restaurante[0].hora, '23:55');
    assert.equal(cobrosDuplicados(datos.transactions, '2026-12-12').length, 0);
  }
});

test('movimiento dividido y luego extracto: no se reimporta ni genera alerta de cobro doble', () => {
  const { datos, ctx } = escenario();
  const r = procesarMensaje(
    datos,
    correo(
      'g1',
      'Bancolombia: Compraste $100,000.00 con tu T.Cred *5566 en EXITO el 05/11/2026 a las 10:00.',
    ),
    ctx,
  );
  dividir(
    datos,
    r.movimientoId,
    [
      { amount: 50000, category: 'Mercado' },
      { amount: 50000, category: 'Hogar' },
    ],
    ctx.nuevoId,
  );
  assert.equal(datos.transactions.length, 2);
  const { analisis, importados } = importar(datos, ctx, 'Fecha;Descripción;Valor\n05/11/2026;EXITO;100.000', {
    tarjetaId: 'c',
  });
  assert.equal(analisis.duplicados, 1);
  assert.equal(importados, 0);
  assert.equal(datos.transactions.length, 2);
  // Una parte sola (50.000) del extracto no se confunde con la división.
  const parte = analizarExtractoCsv('Fecha;Descripción;Valor\n05/11/2026;EXITO;50.000', datos, {
    tarjetaId: 'c',
  });
  assert.equal(parte.duplicados, 0);
  assert.equal(cobrosDuplicados(datos.transactions, '2026-11-10').length, 0);
});

test('cuotas importadas desde el extracto: la causación propone los intereses', () => {
  const { datos, ctx } = escenario();
  importar(datos, ctx, fixture('bancolombia_tc.csv'), { tarjetaId: 'c' });
  const aerolinea = datos.transactions.find((t) => t.comercio === 'AEROLINEA DEMO');
  assert.equal(aerolinea.esCuota, true);
  assert.equal(aerolinea.cuotaInfo.nCuotas, 12);
  const restaurante = datos.transactions.find((t) => t.comercio === 'RESTAURANTE PRUEBA');
  assert.equal(restaurante.esCuota, undefined, '1 de 1 no es compra a cuotas');
  assert.equal(datos.comprasDiferidas.length, 1);
  const propuestas = proponerCausacionTodas(datos, { hoy: '2027-02-20' });
  assert.equal(propuestas.length, 1);
  assert.equal(propuestas[0].movimientos.length, 3);
  assert.ok(
    propuestas[0].movimientos.every((m) => m.type === 'interes' && m.amount > 0 && m.tarjetaId === 'c'),
  );
  aplicarCausacion(datos, propuestas);
  // Los intereses mensuales (mismo comercio vacío/nota) no disparan cobro doble.
  assert.equal(cobrosDuplicados(datos.transactions, '2027-02-20').length, 0);
  // Una cuota 4/12 arranca la causación en la cuota 4.
  const otro = escenario();
  importar(otro.datos, otro.ctx, 'Fecha;Descripción;Valor;Cuotas\n01/10/2026;VIAJE DEMO;1.200.000;4/12', {
    tarjetaId: 'c',
  });
  const [p] = proponerCausacionTodas(otro.datos, { hoy: '2027-01-20' });
  assert.ok(p.movimientos.length > 0);
  assert.ok(p.movimientos.every((m) => Number(m.causacionId.split(':').at(-1)) >= 4));
});

test('conciliación con un registro manual: el ingerido aporta cuotas y el plan no se duplica', () => {
  const { datos, ctx } = escenario();
  datos.transactions.push({
    id: 'manual1',
    date: '2026-11-05',
    amount: 600000,
    type: 'expense',
    category: 'Hogar',
    tarjetaId: 'c',
    accountId: null,
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [],
    esCuota: false,
    cuotaInfo: null,
  });
  procesarMensaje(
    datos,
    correo(
      'g1',
      'Bancolombia: Compraste $600,000.00 con tu T.Cred *5566 en ALKOSTO en 6 cuotas el 05/11/2026 a las 11:00.',
    ),
    ctx,
  );
  const [par] = paresPorConciliar(datos.transactions);
  assert.equal(par.manual.id, 'manual1');
  const manual = vincular(datos, par.ingerido.id, { nuevoId: ctx.nuevoId });
  assert.equal(datos.transactions.length, 1);
  assert.equal(manual.esCuota, true);
  assert.deepEqual(manual.cuotaInfo, { nCuotas: 6 });
  assert.equal(manual.hora, '11:00');
  assert.equal(manual.comercio, 'ALKOSTO');
  assert.equal(datos.comprasDiferidas.length, 1);
  assert.equal(datos.comprasDiferidas[0].movimientoId, 'manual1');
});

test('reglas del usuario por palabras completas: la más larga gana antes que el diccionario', () => {
  let reglas = aprender([], 'RESTAURANTE PRUEBA', 'Salidas');
  reglas = aprender(reglas, 'PRUEBA', 'Otros gastos');
  assert.deepEqual(categorizar('COMPRA EN RESTAURANTE PRUEBA', 'compra_debito', reglas, {}), {
    categoria: 'Salidas',
    fuente: 'usuario',
  });
  assert.equal(categorizar('RESTAURANTE PRUEBAS', 'compra_debito', reglas, {}).fuente, 'defecto');
  // Aplica también al importar un extracto.
  const { datos } = escenario();
  datos.reglas = reglas;
  const r = analizarExtractoCsv(fixture('bancolombia_tc.csv'), datos, { tarjetaId: 'c' });
  assert.equal(r.filas[0].category, 'Salidas');
});

test('interpretarCuotas', () => {
  assert.deepEqual(interpretarCuotas('3/12'), { cuotaActual: 3, nCuotas: 12 });
  assert.deepEqual(interpretarCuotas('6'), { cuotaActual: 1, nCuotas: 6 });
  assert.equal(interpretarCuotas('13/12'), null);
  assert.equal(interpretarCuotas(null), null);
});
