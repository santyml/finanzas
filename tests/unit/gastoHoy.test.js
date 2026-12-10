import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cuantoPuedoGastar,
  limiteCaja,
  limitePlan,
  avisosConfianza,
  contarPorRevisar,
  HORIZONTE_CAJA,
} from '../../js/domain/gastoHoy.js';
import { liquidez, ritmoDelMes } from '../../js/domain/salud.js';
import { eventosProyeccion, proyectarFlujoCaja } from '../../js/domain/proyeccion.js';
import { sumarDias } from '../../js/domain/fechas.js';

const HOY = '2026-12-10';

/** Salario de $4 M el 1, arriendo fijo de $1,2 M el 5, restaurantes y Netflix ($40.000 el 20). */
function datos({ saldoInicial = 10000000, netflixDic = false } = {}) {
  const transactions = [];
  let n = 0;
  const mov = (t) => transactions.push({ id: `t${++n}`, accountId: 'b', estado: 'confirmado', ...t });
  for (const mes of ['2026-09', '2026-10', '2026-11']) {
    mov({ type: 'income', amount: 4000000, date: `${mes}-01`, category: 'Salario', comercio: 'EMPRESA' });
    mov({ type: 'expense', amount: 1200000, date: `${mes}-05`, category: 'Vivienda', fijoId: 'f1' });
    mov({ type: 'expense', amount: 200000, date: `${mes}-12`, category: 'Restaurantes' });
    mov({
      type: 'expense',
      amount: 40000,
      date: `${mes}-20`,
      category: 'Suscripciones',
      comercio: 'NETFLIX',
    });
  }
  mov({ type: 'income', amount: 4000000, date: '2026-12-01', category: 'Salario', comercio: 'EMPRESA' });
  mov({ type: 'expense', amount: 1200000, date: '2026-12-05', category: 'Vivienda', fijoId: 'f1' });
  mov({ type: 'expense', amount: 450000, date: '2026-12-09', category: 'Restaurantes' });
  if (netflixDic)
    mov({
      type: 'expense',
      amount: 40000,
      date: '2026-12-08',
      category: 'Suscripciones',
      comercio: 'NETFLIX',
    });
  return {
    accounts: [{ id: 'b', tipo: 'ahorros', startBalance: saldoInicial }],
    pockets: [],
    goals: [],
    investments: [],
    tarjetas: [],
    ciclos: [],
    deudas: [],
    presupuestos: [],
    ingesta: [],
    gastosFijos: [
      {
        id: 'f1',
        nombre: 'Arriendo',
        tipo: 'expense',
        monto: 1200000,
        diaMes: 5,
        ultimoMesGenerado: '2026-12',
      },
    ],
    settings: {},
    transactions,
  };
}

/** Gastar `porDia` cada día (hoy incluido) con los eventos en su fecha: ¿algún día queda negativo? */
function quedaNegativo(d, porDia) {
  const eventos = eventosProyeccion(d, HOY, sumarDias(HOY, HORIZONTE_CAJA));
  let saldo = liquidez(d);
  for (let i = 0; i <= HORIZONTE_CAJA; i++) {
    const fecha = sumarDias(HOY, i);
    for (const e of eventos) if (e.fecha === fecha) saldo += e.entra ? e.monto : -e.monto;
    saldo -= porDia;
    if (saldo < 0) return true;
  }
  return false;
}

test('plan: ingreso promedio menos meta de ahorro, lo gastado y los cobros recurrentes que faltan', () => {
  const d = datos();
  const plan = limitePlan(d, HOY);
  // 4 M × 80 % − (1,2 M + 450 k) = 1,55 M; Netflix del 20 aún no llega: se reserva.
  assert.equal(plan.base, 'ingreso');
  assert.equal(plan.porVenir, 40000);
  assert.equal(plan.disponible, 1510000);
  assert.equal(plan.dias, 22);
  assert.equal(plan.porDia, Math.floor(1510000 / 22));
  // Ya cobrado este mes: no se reserva dos veces (y sí está en lo gastado).
  const cobrado = limitePlan(datos({ netflixDic: true }), HOY);
  assert.equal(cobrado.porVenir, 0);
  assert.equal(cobrado.disponible, 1510000);
});

test('plan con presupuestos: es el ritmo de los presupuestos, sin reservar fijos aparte', () => {
  const d = datos();
  d.presupuestos = [{ categoria: 'Restaurantes', limite: 600000 }];
  const plan = limitePlan(d, HOY);
  assert.equal(plan.base, 'presupuesto');
  assert.equal(plan.porVenir, 0);
  assert.deepEqual({ ...plan, porVenir: undefined }, { ...ritmoDelMes(d, HOY), porVenir: undefined });
});

test('con caja de sobra, manda el plan', () => {
  const r = cuantoPuedoGastar(datos(), HOY);
  assert.equal(r.limitante, 'plan');
  assert.equal(r.porDia, r.plan.porDia);
  assert.ok(r.caja.porDia > r.plan.porDia);
  assert.match(r.explicacion, /Te quedan \$\s?1\.510\.000 para cerrar el mes ahorrando el 20 %/);
});

test('con poca caja, manda la caja y el número nunca deja el saldo en negativo', () => {
  // Saldo de hoy bajo: la próxima nómina es el 1 de enero y el arriendo el 5.
  const d = datos({ saldoInicial: -9730000 }); // $300.000 hoy;
  const r = cuantoPuedoGastar(d, HOY);
  assert.equal(r.limitante, 'caja');
  assert.ok(r.porDia < r.plan.porDia);
  assert.ok(r.porDia > 0);
  assert.equal(quedaNegativo(d, r.porDia), false, 'gastando el número cada día no queda negativo');
  assert.equal(quedaNegativo(d, r.porDia + 1000), true, 'y es el máximo: un poco más sí');
  assert.match(r.explicacion, /^Tienes \$\s?[\d.]+ y hasta el \d+ de \w+ salen/);
});

test('caja: parte del mismo disponible de la portada y del flujo de caja', () => {
  const d = datos();
  const caja = limiteCaja(d, HOY);
  assert.equal(caja.saldo, liquidez(d));
  assert.equal(caja.saldo, proyectarFlujoCaja(d, HOY).saldoInicial);
});

test('sin dinero: el número es 0, no negativo, y explica cuánto faltaría', () => {
  const d = datos({ saldoInicial: -10100000 }); // −$70.000 hoy;
  const r = cuantoPuedoGastar(d, HOY);
  assert.equal(r.porDia, 0);
  assert.equal(r.limitante, 'caja');
  assert.match(r.explicacion, /^No te alcanza/);
});

test('sin cuentas: solo el plan, y avisa que falta el saldo real', () => {
  const d = datos();
  d.accounts = [];
  const r = cuantoPuedoGastar(d, HOY);
  assert.equal(r.caja, null);
  assert.equal(r.limitante, 'plan');
  assert.ok(r.avisos.some((a) => a.id === 'sin_cuentas'));
  assert.equal(r.confiable, false);
});

test('sin datos: no inventa un número', () => {
  const r = cuantoPuedoGastar({ accounts: [], transactions: [], settings: {} }, HOY);
  assert.equal(r.porDia, null);
  assert.equal(r.limitante, null);
});

test('confianza: por revisar cuenta igual que el botón de Inicio, y avisa si no hay registros recientes', () => {
  const d = datos();
  assert.deepEqual(avisosConfianza(d, HOY), []);
  assert.equal(cuantoPuedoGastar(d, HOY).confiable, true);
  d.transactions.push({ id: 'p', type: 'expense', amount: 1, date: HOY, estado: 'pendiente_revision' });
  d.ingesta = [{ estado: 'no_reconocido' }, { estado: 'procesado' }];
  assert.equal(contarPorRevisar(d), 2);
  assert.match(avisosConfianza(d, HOY).find((a) => a.id === 'revisar').texto, /^Tienes 2 movimientos/);
  const tarde = avisosConfianza(datos(), '2026-12-20');
  assert.match(tarde.find((a) => a.id === 'desactualizado').texto, /9 de dic/);
});

test('confianza: efectivo retirado sin gastos anotados', () => {
  const d = datos();
  d.accounts.push({ id: 'e', tipo: 'efectivo', startBalance: 0 });
  d.transactions.push({
    id: 'r',
    type: 'transferencia',
    amount: 200000,
    date: '2026-12-09',
    accountId: 'b',
    cuentaDestinoId: 'e',
  });
  const aviso = avisosConfianza(d, HOY).find((a) => a.id === 'efectivo');
  assert.match(aviso.texto, /\$\s?200\.000 sin rastrear/);
});

test('confianza: sin un mes completo de historia, avisa que el plan usa solo lo que ha entrado', () => {
  const d = datos();
  d.transactions = d.transactions.filter((t) => t.date >= '2026-12-01');
  const r = cuantoPuedoGastar(d, HOY);
  assert.equal(r.plan.base, 'ingreso');
  assert.ok(r.avisos.some((a) => a.id === 'sin_historia'));
  assert.equal(r.confiable, false);
  assert.ok(!avisosConfianza(datos(), HOY).some((a) => a.id === 'sin_historia'), 'con historia no avisa');
});

test('límite de caja: 300.000 sin eventos alcanzan 10.000 diarios en 30 días', () => {
  const d = {
    accounts: [{ id: 'a', name: 'Banco', startBalance: 300000 }],
    transactions: [],
    pockets: [],
    goals: [],
    investments: [],
    tarjetas: [],
    deudas: [],
    gastosFijos: [],
  };
  assert.equal(limiteCaja(d, '2026-12-10').porDia, 10000);
});
