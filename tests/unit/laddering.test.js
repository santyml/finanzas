import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularLaddering, interpretarEscalones, TASA_GMF_POR_MIL } from '../../js/domain/laddering.js';
import { proyeccionCdt } from '../../js/domain/deudas.js';

const ESCALERA = [
  { dias: 90, tasaEA: 9 },
  { dias: 180, tasaEA: 9.5 },
  { dias: 360, tasaEA: 10 },
  { dias: 540, tasaEA: 10.5 },
];
const base = (extra = {}) => ({ monto: 10000000, fechaInicio: '2026-01-31', escalones: ESCALERA, ...extra });

/** Cálculo independiente de interés compuesto EA en base 365 y retención redondeada a pesos. */
const esperado = (capital, ea, dias, ret = 4) => {
  const interes = Math.round(capital * (Math.pow(1 + ea / 100, dias / 365) - 1));
  const retencion = Math.round((interes * ret) / 100);
  return { interes, retencion, neto: capital + interes - retencion };
};

test('reparte el monto en partes iguales y calcula cada escalón', () => {
  const r = simularLaddering(base());
  assert.equal(r.calendario.length, 4);
  assert.deepEqual(
    r.calendario.map((c) => c.capital),
    [2500000, 2500000, 2500000, 2500000],
  );
  for (const c of r.calendario) {
    const e = esperado(c.capital, c.tasaEA, c.dias);
    assert.equal(c.interesBruto, e.interes);
    assert.equal(c.retencion, e.retencion);
    assert.equal(c.neto, e.neto);
    assert.equal(c.gmf, 0);
    assert.equal(c.disponible, c.neto);
    assert.ok(Number.isInteger(c.interesBruto) && Number.isInteger(c.retencion));
  }
  // Valores de referencia: 2.500.000 a 90 días al 9 % EA.
  assert.equal(r.calendario[0].interesBruto, 53692);
  assert.equal(r.calendario[0].retencion, 2148);
});

test('coincide con proyeccionCdt (reutiliza la lógica del comparador)', () => {
  const r = simularLaddering(base());
  const p = proyeccionCdt({ monto: 2500000, tasaEA: 10, dias: 360 });
  assert.equal(r.calendario[2].interesBruto, p.rendimiento);
  assert.equal(r.calendario[2].retencion, p.retencion);
  assert.equal(r.calendario[2].neto, p.neto);
});

test('fechas de vencimiento: suma días calendario cruzando fin de mes, año y febrero', () => {
  const r = simularLaddering(base());
  assert.deepEqual(
    r.calendario.map((c) => c.fechaVencimiento),
    ['2026-05-01', '2026-07-30', '2027-01-26', '2027-07-25'],
  );
  assert.deepEqual(
    r.calendario.map((c) => c.mes),
    ['2026-05', '2026-07', '2027-01', '2027-07'],
  );
  // Año bisiesto: 2028-02-28 + 1 día = 29 de febrero.
  const b = simularLaddering({
    monto: 1000000,
    fechaInicio: '2028-02-28',
    escalones: [{ dias: 1, tasaEA: 10 }],
  });
  assert.equal(b.calendario[0].fechaVencimiento, '2028-02-29');
  const nb = simularLaddering({
    monto: 1000000,
    fechaInicio: '2027-02-28',
    escalones: [{ dias: 1, tasaEA: 10 }],
  });
  assert.equal(nb.calendario[0].fechaVencimiento, '2027-03-01');
});

test('totales cuadran con la suma del calendario', () => {
  const r = simularLaddering(base());
  const suma = (k) => r.calendario.reduce((s, c) => s + c[k], 0);
  assert.equal(r.totales.capital, 10000000);
  assert.equal(r.totales.interesBruto, suma('interesBruto'));
  assert.equal(r.totales.retencion, suma('retencion'));
  assert.equal(r.totales.gmf, 0);
  assert.equal(r.totales.disponible, suma('disponible'));
  assert.equal(r.totales.rendimientoNeto, r.totales.disponible - 10000000);
  assert.equal(r.totales.rendimientoNeto, r.totales.interesBruto - r.totales.retencion);
  assert.equal(r.totales.rendimientoNetoPct, 7.8);
});

test('monto no divisible: el prorrateo suma exactamente el capital', () => {
  const r = simularLaddering({ ...base(), monto: 10000001, escalones: ESCALERA.slice(0, 3) });
  const partes = r.calendario.map((c) => c.capital);
  assert.equal(
    partes.reduce((s, x) => s + x, 0),
    10000001,
  );
  assert.ok(Math.max(...partes) - Math.min(...partes) <= 1);
});

test('el monto se redondea a pesos (decimales y texto)', () => {
  const r = simularLaddering({ ...base(), monto: '4000000.6' });
  assert.equal(r.totales.capital, 4000001);
});

test('reparto con pesos personalizados', () => {
  const r = simularLaddering({ ...base(), pesos: [1, 1, 1, 2] });
  assert.deepEqual(
    r.calendario.map((c) => c.capital),
    [2000000, 2000000, 2000000, 4000000],
  );
});

test('escalones desordenados se ordenan por plazo y conservan su número original', () => {
  const r = simularLaddering({ ...base(), escalones: [ESCALERA[3], ESCALERA[0], ESCALERA[1]] });
  assert.deepEqual(
    r.calendario.map((c) => [c.n, c.dias]),
    [
      [2, 90],
      [3, 180],
      [1, 540],
    ],
  );
});

test('GMF 4 × 1000 sobre lo que se retira al vencer', () => {
  const r = simularLaddering(base({ gmf: true }));
  for (const c of r.calendario) {
    assert.equal(c.gmf, Math.round((c.neto * TASA_GMF_POR_MIL) / 1000));
    assert.equal(c.disponible, c.neto - c.gmf);
  }
  assert.equal(
    r.totales.gmf,
    r.calendario.reduce((s, c) => s + c.gmf, 0),
  );
  assert.equal(r.totales.rendimientoNeto, r.totales.interesBruto - r.totales.retencion - r.totales.gmf);
  assert.equal(r.unico.gmf, Math.round((11528167 * 4) / 1000));
  assert.equal(r.unico.disponible, 11528167 - r.unico.gmf);
});

test('retención configurable, incluida cero', () => {
  const r = simularLaddering(base({ retencion: 0 }));
  assert.equal(r.totales.retencion, 0);
  assert.equal(r.totales.rendimientoNeto, r.totales.interesBruto);
  const r7 = simularLaddering(base({ retencion: 7 }));
  const e = esperado(2500000, 9, 90, 7);
  assert.equal(r7.calendario[0].retencion, e.retencion);
});

test('liquidez por mes: incluye meses sin vencimientos y el acumulado termina en el total', () => {
  const r = simularLaddering(base());
  assert.equal(r.liquidez[0].mes, '2026-01');
  assert.equal(r.liquidez.at(-1).mes, '2027-07');
  assert.equal(r.liquidez.length, 19);
  assert.equal(r.liquidez.find((l) => l.mes === '2026-02').disponible, 0);
  assert.equal(r.liquidez.find((l) => l.mes === '2026-05').disponible, r.calendario[0].disponible);
  assert.equal(r.liquidez.find((l) => l.mes === '2026-06').acumulado, r.calendario[0].disponible);
  assert.equal(r.liquidez.at(-1).acumulado, r.totales.disponible);
  for (let i = 1; i < r.liquidez.length; i++)
    assert.equal(r.liquidez[i].acumulado, r.liquidez[i - 1].acumulado + r.liquidez[i].disponible);
});

test('dos escalones que vencen el mismo mes se suman en la liquidez de ese mes', () => {
  const r = simularLaddering({
    monto: 2000000,
    fechaInicio: '2026-03-01',
    escalones: [
      { dias: 31, tasaEA: 8 },
      { dias: 35, tasaEA: 8.2 },
    ],
  });
  assert.deepEqual(
    r.liquidez.map((l) => l.mes),
    ['2026-03', '2026-04'],
  );
  assert.equal(r.liquidez[1].disponible, r.totales.disponible);
});

test('comparación contra un único CDT al plazo más largo', () => {
  const r = simularLaddering(base());
  const e = esperado(10000000, 10.5, 540);
  assert.equal(r.unico.dias, 540);
  assert.equal(r.unico.tasaEA, 10.5);
  assert.equal(r.unico.fechaVencimiento, '2027-07-25');
  assert.equal(r.unico.interesBruto, e.interes);
  assert.equal(r.unico.retencion, e.retencion);
  assert.equal(r.unico.disponible, e.neto);
  assert.equal(r.unico.rendimientoNeto, e.neto - 10000000);
  assert.equal(r.comparacion.diferenciaNeta, r.totales.rendimientoNeto - r.unico.rendimientoNeto);
  assert.ok(r.comparacion.diferenciaNeta < 0, 'la escalera rinde menos pero da liquidez antes');
  assert.equal(r.comparacion.primeraLiquidez, '2026-05-01');
  assert.equal(r.comparacion.diasPrimeraLiquidez, 90);
  assert.equal(r.comparacion.diasLiquidezUnico, 540);
});

test('con un solo escalón la escalera es igual al CDT único', () => {
  const r = simularLaddering({ ...base(), escalones: [{ dias: 360, tasaEA: 11 }] });
  assert.equal(r.comparacion.diferenciaNeta, 0);
  assert.equal(r.totales.disponible, r.unico.disponible);
});

test('empate en el plazo más largo: el único usa la mejor tasa', () => {
  const r = simularLaddering({
    ...base(),
    escalones: [
      { dias: 360, tasaEA: 10 },
      { dias: 360, tasaEA: 11 },
    ],
  });
  assert.equal(r.unico.tasaEA, 11);
});

test('tasa cero: sin intereses ni retención', () => {
  const r = simularLaddering({ ...base(), escalones: [{ dias: 90, tasaEA: 0 }] });
  assert.equal(r.totales.interesBruto, 0);
  assert.equal(r.totales.rendimientoNeto, 0);
  assert.equal(r.totales.rendimientoNetoPct, 0);
});

test('validaciones con mensajes claros', () => {
  assert.throws(() => simularLaddering(base({ monto: 0 })), /monto/);
  assert.throws(() => simularLaddering(base({ monto: 'abc' })), /monto/);
  assert.throws(() => simularLaddering(base({ fechaInicio: '2026-02-30' })), /fecha/);
  assert.throws(() => simularLaddering(base({ fechaInicio: '31/01/2026' })), /fecha/);
  assert.throws(() => simularLaddering(base({ fechaInicio: undefined })), /fecha/);
  assert.throws(() => simularLaddering(base({ escalones: [] })), /escalón/);
  assert.throws(() => simularLaddering(base({ escalones: null })), /escalón/);
  assert.throws(() => simularLaddering(base({ escalones: [{ dias: 0, tasaEA: 9 }] })), /plazo/);
  assert.throws(() => simularLaddering(base({ escalones: [{ dias: 90.5, tasaEA: 9 }] })), /plazo/);
  assert.throws(() => simularLaddering(base({ escalones: [{ dias: 4000, tasaEA: 9 }] })), /plazo/);
  assert.throws(() => simularLaddering(base({ escalones: [{ dias: 90, tasaEA: -1 }] })), /tasa/);
  assert.throws(() => simularLaddering(base({ escalones: [{ dias: 90, tasaEA: 'x' }] })), /tasa/);
  assert.throws(() => simularLaddering(base({ escalones: [{ dias: 90 }] })), /tasa/);
  assert.throws(() => simularLaddering(base({ retencion: -1 })), /retención/);
  assert.throws(() => simularLaddering(base({ pesos: [1, 1] })), /reparto/);
  assert.throws(() => simularLaddering(base({ pesos: [1, 1, 1, -1] })), /reparto/);
  assert.throws(() => simularLaddering(base({ pesos: [0, 0, 0, 1] })), /pequeño/);
  assert.throws(() => simularLaddering({ ...base(), monto: 3 }), /pequeño/);
});

test('interpretarEscalones: formatos aceptados', () => {
  const esperado = [
    { dias: 90, tasaEA: 9.5 },
    { dias: 180, tasaEA: 10 },
  ];
  assert.deepEqual(interpretarEscalones('90:9.5, 180:10'), esperado);
  assert.deepEqual(interpretarEscalones('90:9.5,180:10'), esperado);
  assert.deepEqual(interpretarEscalones('90:9,5; 180:10'), esperado);
  assert.deepEqual(interpretarEscalones('90:9,5,180:10'), esperado);
  assert.deepEqual(interpretarEscalones('90 días: 9.5%\n180 dias:10 %'), esperado);
});

test('interpretarEscalones: errores', () => {
  assert.throws(() => interpretarEscalones(''), /al menos/);
  assert.throws(() => interpretarEscalones(null), /al menos/);
  assert.throws(() => interpretarEscalones('90'), /No entiendo/);
  assert.throws(() => interpretarEscalones('noventa:9'), /No entiendo/);
});
