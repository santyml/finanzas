import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { descomprimirEntradaZip, esXlsx, leerEntradasZip, xlsxACsv } from '../../js/services/importarXlsx.js';
import {
  parsearCsv,
  detectarColumnas,
  normalizarFechaCsv,
  normalizarMontoCsv,
  analizarExtractoCsv,
  importarFilasCsv,
  analizarVariosCsv,
  plantillaCsvMovimientos,
  buscarCoincidenciaExistente,
  extraerReferencia,
} from '../../js/services/importarCsv.js';
import { tablasPowerBi, archivosCsv } from '../../js/services/exportacion.js';
import { crearParserOtrosBancos } from '../../js/parsers/bancos/otros.js';

for (const sep of [',', ';', '\t']) {
  test(`CSV ${JSON.stringify(sep)}: encabezado tras metadatos, BOM y campos RFC-4180`, () => {
    const encabezados = ['Fecha', 'Concepto', 'Valor'];
    const texto = [
      '\uFEFFExtracto cuenta 1234;Davivienda,Bancolombia',
      'Fecha generación: 01/02/2026',
      '',
      encabezados.join(sep),
      ['20260201', '"Tienda, ""A"";\nSucursal 2"', '200'].join(sep),
      '',
      '',
    ].join('\r\n');
    assert.deepEqual(parsearCsv(texto), {
      delimitador: sep,
      encabezados,
      filas: [['20260201', 'Tienda, "A";\nSucursal 2', '200']],
    });
  });
}

test('encabezados acentuados y compuestos, alias y columnas ausentes', () => {
  assert.deepEqual(
    detectarColumnas(['DATE', 'Comercio', 'Importe', 'Valor Débito', 'Valor CRÉDITO', 'Documento']),
    {
      fecha: 0,
      descripcion: 1,
      monto: 2,
      debito: 3,
      credito: 4,
      referencia: 5,
      tipo: -1,
      categoria: -1,
      nota: -1,
      cuotas: -1,
      etiquetas: -1,
      esCuota: -1,
      hora: -1,
      cuentaId: -1,
      cuentaDestinoId: -1,
      tarjetaCol: -1,
      recurso: -1,
      deudaId: -1,
      trasladoId: -1,
    },
  );
  for (const texto of ['Descripción;Importe', 'Fecha;Detalle', '', 'sólo metadatos']) {
    assert.throws(() => analizarExtractoCsv(texto, {}), /fecha y valor/);
  }
  assert.throws(() => parsearCsv('Fecha,Valor\n"sin cierre,200'), /comillas/);
});

test('fechas numéricas, meses en español e inglés y calendario', () => {
  for (const valor of ['2026-05-05', '2026/05/05', '05/05/2026', '05-05-2026', '20260505', '05/May/2026']) {
    assert.equal(normalizarFechaCsv(valor), '2026-05-05');
  }
  assert.equal(normalizarFechaCsv('15-ene-2026'), '2026-01-15');
  assert.equal(normalizarFechaCsv('15 mar 2026'), '2026-03-15');
  assert.equal(normalizarFechaCsv('20240229'), '2024-02-29');
  for (const invalida of [null, '29/02/2026', '01-xyz-2026', '2026-05/05'])
    assert.equal(normalizarFechaCsv(invalida), null);
});

test('pesos con signo, moneda, miles, decimales y formatos inválidos', () => {
  for (const valor of ['-45000', '-$45.000,00', '(45.000)', '45.000-'])
    assert.equal(normalizarMontoCsv(valor), -45000);
  for (const valor of ['+$120.000', '120,000.00', '120.000,00', 'COP 120000'])
    assert.equal(normalizarMontoCsv(valor), 120000);
  assert.equal(normalizarMontoCsv('-1,50'), -2);
  for (const valor of ['', null, 'abc2', '--5', '2.1.2', '(200', '9'.repeat(20)])
    assert.equal(normalizarMontoCsv(valor), null);
});

test('débitos y créditos, categorización y conteos de filas inválidas', () => {
  const texto =
    'Fecha;Comercio;Salida;Entrada\n20260101;A;5;0\n20260102;B;;10\n20260103;;0;0\nmal;;1;\n20260101;;1;2\n20260101;;abc;\n20260101;;;2;sobra';
  const datos = { reglas: [{ comercioNormalizado: 'A', categoria: 'Personal' }] };
  const { filas, ...resumen } = analizarExtractoCsv(texto, datos, {
    diccionario: { A: 'Otro', B: 'Salario' },
  });
  assert.deepEqual(resumen, { total: 7, nuevos: 2, duplicados: 0, omitidas: 5, periodo: null });
  assert.deepEqual(
    filas.map((f) => [f.amount, f.type, f.category]),
    [
      [5, 'expense', 'Personal'],
      [10, 'income', 'Salario'],
    ],
  );
});

test('monto firmado e inversión para tarjetas', () => {
  const texto = 'Fecha;Monto\n2026/03/01;200\n2026/03/04;-15\n2026/03/05;0';
  for (const invertirSigno of [false, true]) {
    const { filas } = analizarExtractoCsv(texto, {}, { invertirSigno });
    assert.deepEqual(
      filas.map((f) => f.type),
      invertirSigno ? ['expense', 'income'] : ['income', 'expense'],
    );
  }
});

test('deduplicación por fecha, producto y tipo, ignorando descartados', () => {
  const base = { date: '2026-02-01', amount: 50, type: 'expense' };
  for (const [cambios, duplicado] of [
    [{ date: '2026-01-31' }, true],
    [{ date: '2026-02-02' }, true],
    [{ date: '2026-01-30' }, false],
    [{ accountId: 'otra' }, false],
    [{ tarjetaId: 'otra' }, false],
    [{ type: 'income' }, false],
    [{ amount: 49 }, false],
    [{ estado: 'descartado' }, false],
    [{ accountId: 'a', tarjetaId: 't' }, true],
  ]) {
    const r = analizarExtractoCsv(
      'Fecha;Monto\n20260201;-50',
      { transactions: [{ ...base, ...cambios }] },
      { accountId: 'a', tarjetaId: 't' },
    );
    assert.equal(r.filas[0].duplicado, duplicado);
    assert.equal(r.duplicados, Number(duplicado));
  }
});

test('importación seleccionada, persistencia de la fuente y reintentos', () => {
  const datos = { transactions: [] };
  const texto = 'Fecha;Detalle;Cargo\n20260101;Metro;20\n20260101;Pan;5';
  const { filas } = analizarExtractoCsv(texto, datos);
  filas[1].seleccionada = false;
  const opciones = { nuevoId: () => 'id', accountId: 'a', tarjetaId: 't' };
  assert.deepEqual(importarFilasCsv(filas, datos, opciones), { importados: 1, omitidos: 1 });
  assert.deepEqual(datos.transactions, [
    {
      id: 'id',
      date: '2026-01-01',
      amount: 20,
      type: 'expense',
      category: 'Otros',
      comercio: 'Metro',
      origen: 'importacion',
      estado: 'confirmado',
      accountId: 'a',
      tarjetaId: 't',
      note: '',
      referenciaBanco: null,
      method: 'Crédito',
      fuentes: [{ fuente: 'csv', hash: filas[0].hashLinea }],
    },
  ]);
  assert.deepEqual(importarFilasCsv(filas, datos, opciones), { importados: 0, omitidos: 2 });
  const revision = analizarExtractoCsv(texto, datos);
  assert.equal(revision.duplicados, 1);
  assert.deepEqual(
    importarFilasCsv(revision.filas, datos, { nuevoId: () => 'pan', estado: 'pendiente_revision' }),
    { importados: 1, omitidos: 1 },
  );
  assert.equal(datos.transactions[1].estado, 'pendiente_revision');
});

const parser = crearParserOtrosBancos();
const recibido = '2026-03-11T03:30:00Z';
for (const [banco, mensaje, tipo, comercio] of [
  ['Nequi', 'Enviaste $45.000 a María', 'transferencia_enviada', 'MARIA'],
  ['Nequi', 'Recibiste $45.000 de Juan', 'transferencia_recibida', 'JUAN'],
  ['Nequi', 'Recargaste $45.000', 'transferencia_recibida', null],
  ['Nequi', 'Pagaste $45.000 en Éxito con tu tarjeta Nequi', 'compra_debito', 'EXITO'],
  ['Daviplata', 'Retiraste $45.000', 'retiro_cajero', null],
  ['Davivienda', 'Pago PSE por $45.000 a ETB', 'pago_servicio', 'ETB'],
  ['Davivienda', 'Compraste con tu tarjeta de crédito por $45.000 en Cine', 'compra_credito', 'CINE'],
  ['Nu', 'Compra aprobada por $45.000 en Metro', 'compra_credito', 'METRO'],
  ['Nu', 'Cuenta Nu: transferencia realizada por COP 45000 a Rosa', 'transferencia_enviada', 'ROSA'],
  ['Lulo Bank', 'Compraste $45.000 en Tienda', 'compra_debito', 'TIENDA'],
  ['Lulo Bank', 'Transferiste $45.000 a Luis', 'transferencia_enviada', 'LUIS'],
]) {
  test(`${banco}: ${mensaje}`, () => {
    const texto = `${banco}: ${mensaje}`;
    assert.ok(parser.soporta(texto));
    assert.deepEqual(parser.analizar(texto, recibido), {
      tipo,
      monto: 45000,
      comercio,
      ultimos4: null,
      fecha: '2026-03-10',
      hora: '22:30',
      cuotas: null,
      confianza: 0.75,
      banco,
      referencia: null,
    });
  });
}

test('parser conserva los datos explícitos de tarjeta y fecha', () => {
  const r = parser.parsear(
    'Nu Colombia: compra aprobada en Metro por $500 el 09/03/2026 a las 2:15 pm con tu tarjeta **1234 en 3 cuotas',
    recibido,
  );
  assert.deepEqual(r, {
    tipo: 'compra_credito',
    monto: 500,
    comercio: 'METRO',
    ultimos4: '1234',
    fecha: '2026-03-09',
    hora: '14:15',
    cuotas: 3,
    confianza: 0.95,
    banco: 'Nu',
    referencia: null,
  });
});

test('no reconoce otros bancos, publicidad, saldos ni compras fallidas', () => {
  for (const texto of [
    'Bancolombia: enviaste $200 a Nequi',
    'Enviaste $200 a Juan',
    'Nequi: descubre nuestra tarjeta',
    'Nu: compra rechazada por $100',
    'Lulo: compraste ayer. Saldo $100',
    'Nequi: pagaste un servicio; tu saldo es $50',
  ]) {
    assert.equal(parser.soporta(texto), false);
    assert.equal(parser.parsear(texto, recibido), null);
  }
  assert.equal(parser.parsear('Nequi: enviaste $0 a Luis', recibido), null);
});

test('plantilla y movimientos.csv conservan monto, tipo, comercio y categoría', () => {
  const datos = { accounts: [], transactions: [] };
  const { filas } = analizarExtractoCsv(plantillaCsvMovimientos(), datos);
  assert.deepEqual(
    filas.map((f) => f.type),
    ['expense', 'income'],
  );
  let id = 0;
  importarFilasCsv(filas, datos, { nuevoId: () => ++id });
  assert.deepEqual(
    datos.transactions.map((t) => [t.note, t.referenciaBanco]),
    [
      ['Compra de pan', '123456'],
      ['Primera quincena', '987654'],
    ],
  );
  datos.transactions.push({
    id: 3,
    date: '2026-01-16',
    amount: 45,
    type: 'transferencia',
    category: 'Propias',
    comercio: 'Banco',
  });
  const csv = archivosCsv(tablasPowerBi(datos, '2026-01-16'))['movimientos.csv'];
  const revision = analizarExtractoCsv(csv, {});
  assert.deepEqual(
    revision.filas.map((f) => [f.type, f.amount, f.descripcion, f.category]),
    datos.transactions.map((t) => [t.type, t.amount, t.comercio, t.category]),
  );
});

test('referencia exacta tiene prioridad incluso si la compensación fue otro mes', () => {
  for (const prefijo of ['REF', 'CUS', 'AUT', 'DOC', 'COMP'])
    assert.equal(extraerReferencia(`Compra ${prefijo} 00123456`), '123456');
  assert.equal(extraerReferencia('00 12 345'), '12345');
  assert.equal(extraerReferencia('0012'), null);
  const movimientos = [
    { id: 1, date: '2026-03-01', amount: 500, type: 'expense' },
    { id: 2, date: '2026-02-01', amount: -500, note: 'CUS 123456' },
  ];
  const {
    filas: [f],
  } = analizarExtractoCsv('Fecha;Monto;Concepto\n20260301;-500;Compra REF 00123456', {
    transactions: movimientos,
  });
  assert.deepEqual([f.duplicadoDe, f.motivoDuplicado, f.seleccionada], [2, 'Misma referencia', false]);
});

test('cruce de correo ±2–3 días, enriquecimiento idempotente y selección forzada', () => {
  for (const dia of ['07', '08', '12', '13']) {
    const t = {
      id: 1,
      date: `2026-05-${dia}`,
      type: 'expense',
      amount: 500,
      origen: 'gmail',
      comercio: 'Mercado',
    };
    const datos = { transactions: [t] };
    const {
      filas: [f],
    } = analizarExtractoCsv('Fecha;Cargo;Detalle;CUS\n20260510;500;Mercado Centro;00012345', datos);
    assert.equal(f.motivoDuplicado, `Coincide con correo del ${t.date}`);
    const opciones = { nuevoId: () => 2 };
    importarFilasCsv([f], datos, opciones);
    f.forzar = true;
    importarFilasCsv([f], datos, opciones);
    assert.equal(datos.transactions.length, 1);
    assert.equal(t.referenciaBanco, '12345');
    assert.deepEqual(t.fuentes, [{ fuente: 'csv', hash: f.hashLinea }]);
    f.seleccionada = true;
    assert.equal(importarFilasCsv([f], datos, opciones).importados, 1);
  }
});

test('transferencia existente cruza según la cuenta origen o destino', () => {
  const t = { accountId: 'A', cuentaDestinoId: 'B', type: 'transferencia', amount: 50, date: '2026-01-01' };
  for (const [type, accountId, coincide] of [
    ['expense', 'A', true],
    ['income', 'B', true],
    ['expense', 'B', false],
    ['income', null, false],
  ]) {
    const r = buscarCoincidenciaExistente({ type, amount: 50, fecha: t.date }, [t], { accountId });
    assert.equal(Boolean(r), coincide);
  }
});

test('tres extractos trimestrales comparten bordes y conservan sus conteos', () => {
  const archivos = [
    ['marzo', '20260331;-10'],
    ['junio', '20260331;-10\n20260630;20'],
    ['septiembre', '20260630;20\n20260930;30\nmal;3'],
  ].map(([nombre, registros]) => ({ nombre, texto: 'Fecha;Monto\n' + registros }));
  const r = analizarVariosCsv(archivos, {});
  assert.deepEqual([r.total, r.nuevos, r.duplicados, r.omitidas], [6, 3, 2, 1]);
  assert.deepEqual(
    r.archivos.map((a) => [a.nombre, a.duplicados]),
    [
      ['marzo', 0],
      ['junio', 1],
      ['septiembre', 1],
    ],
  );
  assert.equal(importarFilasCsv(r.filas, { transactions: [] }, { nuevoId: () => 'id' }).importados, 3);
});

test('Banco de Bogotá: reconoce el banco y captura la autorización', () => {
  const t = parser.parsear('Banco de Bogotá: compraste $500 en Metro. Autorización: AB-1234', recibido);
  assert.equal(t.banco, 'Banco de Bogotá');
  assert.equal(t.referencia, 'AB-1234');
});

function crearZip(archivos, comentario = '') {
  const locales = [];
  const directorio = [];
  let offset = 0;
  for (const [ruta, texto, metodo = 8] of archivos) {
    const nombre = Buffer.from(ruta);
    const contenido = Buffer.from(texto);
    const datos = metodo === 8 ? deflateRawSync(contenido) : contenido;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(metodo, 8);
    local.writeUInt32LE(crc32(contenido), 14);
    local.writeUInt32LE(datos.length, 18);
    local.writeUInt32LE(contenido.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    locales.push(local, nombre, datos);
    directorio.push(central, nombre);
    offset += local.length + nombre.length + datos.length;
  }
  const central = Buffer.concat(directorio);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50);
  fin.writeUInt16LE(archivos.length, 8);
  fin.writeUInt16LE(archivos.length, 10);
  fin.writeUInt32LE(central.length, 12);
  fin.writeUInt32LE(offset, 16);
  fin.writeUInt16LE(Buffer.byteLength(comentario), 20);
  return Buffer.concat([...locales, central, fin, Buffer.from(comentario)]);
}

function crearLibro(filas, cadenas) {
  const base = 'http://schemas.openxmlformats.org';
  const ns = `${base}/spreadsheetml/2006/main`;
  const rel = `${base}/officeDocument/2006/relationships`;
  const hoja = `worksheets/sheet${cadenas ? 2 : 1}.xml`;
  const partes = [
    ['xl/workbook.xml', 'sheet.main+xml'],
    [`xl/${hoja}`, 'worksheet+xml'],
  ];
  if (cadenas) partes.push(['xl/sharedStrings.xml', 'sharedStrings+xml']);
  const relaciones = (items) =>
    `<Relationships xmlns="${base}/package/2006/relationships">${items
      .map(([tipo, ruta], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${tipo}" Target="${ruta}"/>`)
      .join('')}</Relationships>`;
  const vinculadas = [['worksheet', hoja]];
  if (cadenas) vinculadas.push(['sharedStrings', 'sharedStrings.xml']);
  const archivos = [
    [
      '[Content_Types].xml',
      `<Types xmlns="${base}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${partes
        .map(
          ([ruta, tipo]) =>
            `<Override PartName="/${ruta}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${tipo}"/>`,
        )
        .join('')}</Types>`,
    ],
    ['_rels/.rels', relaciones([['officeDocument', 'xl/workbook.xml']])],
    [
      'xl/workbook.xml',
      `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Extracto" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    ['xl/_rels/workbook.xml.rels', relaciones(vinculadas)],
    [`xl/${hoja}`, `<worksheet xmlns="${ns}"><sheetData>${filas}</sheetData></worksheet>`],
  ];
  if (cadenas) archivos.push(['xl/sharedStrings.xml', `<sst xmlns="${ns}">${cadenas}</sst>`, 0]);
  return crearZip(archivos, 'x'.repeat(65535));
}

test('XLSX trimestral sin referencias de celda: período, pesos y conciliación por DCTO.', async () => {
  const filas = [
    ['DESDE', 'HASTA', 'TIPO CUENTA', 'NRO CUENTA', 'SUCURSAL'],
    ['2025/12/31', '2026/03/31', 'CUENTA DE AHORROS', '0000', 'Prueba'],
    ['FECHA', 'DESCRIPCIÓN', 'SUCURSAL', 'DCTO.', 'VALOR', 'SALDO'],
    ['31/12', 'Interés', '', '', '.57', '1'],
    ['1/01', 'Compra', '', '00054321', '-79,000.00', '0'],
    ['15/03', 'Retiro', '', '', '-200,000.00', '0'],
  ];
  const xml = filas
    .map((fila) => `<row>${fila.map((v) => `<c t="inlineStr"><is><t>${v}</t></is></c>`).join('')}</row>`)
    .join('');
  const libro = crearLibro(xml);
  assert.ok(esXlsx(libro));
  const datos = {
    transactions: [{ id: 1, origen: 'gmail', date: '2025-12-20', amount: 79000, note: 'CUS 54321' }],
  };
  const r = analizarExtractoCsv(await xlsxACsv(Uint8Array.from(libro).buffer), datos);
  assert.deepEqual(r.periodo, { desde: '2025-12-31', hasta: '2026-03-31' });
  assert.deepEqual(
    r.filas.map((f) => [f.fecha, f.amount, f.type]),
    [
      ['2025-12-31', 1, 'income'],
      ['2026-01-01', 79000, 'expense'],
      ['2026-03-15', 200000, 'expense'],
    ],
  );
  assert.deepEqual([r.filas[1].motivoDuplicado, r.filas[1].duplicadoDe], ['Misma referencia', 1]);
  let id = 1;
  assert.deepEqual(importarFilasCsv(r.filas, datos, { nuevoId: () => ++id }), { importados: 2, omitidos: 1 });
  assert.equal(datos.transactions[0].referenciaBanco, '54321');
});

test('XLSX: cadenas compartidas, columnas saltadas, celdas vacías y escapado CSV', async () => {
  const libro = crearLibro(
    `<row><c r="A1" t="s"><v>1</v></c><c r="C1" t="b"><v>1</v></c><c/><c><v>0</v></c></row>
     <row><c t="str"><v>&lt;&#65;&#x42;&gt;</v></c></row>`,
    '<si/><si><r><t>&quot;A&quot;,</t></r><r><t>&amp;&apos;\nB</t></r></si>',
  );
  assert.equal(await xlsxACsv(libro), `"""A"",&'\nB",,1,,0\r\n<AB>`);
});

test('período sin etiquetas, fechas sin contexto o fuera del rango y decimales sin cero', () => {
  assert.deepEqual(parsearCsv('2026-01-01;2026-03-31\nFecha;Monto').periodo, {
    desde: '2026-01-01',
    hasta: '2026-03-31',
  });
  assert.equal(normalizarFechaCsv('29/02', { anioDefecto: 2024 }), '2024-02-29');
  assert.equal(normalizarFechaCsv('29/02'), null);
  assert.equal(normalizarFechaCsv('1/04', { desde: '2025-12-31', hasta: '2026-03-31' }), null);
  assert.equal(normalizarMontoCsv('-.50'), -1);
  assert.equal(normalizarMontoCsv('.00'), 0);
});

test('XLSX rechaza ZIP truncado, directorio dañado, datos alterados y tamaños excesivos', async () => {
  const zip = crearZip([['xl/worksheets/sheet1.xml', '<row/>', 0]]);
  const [entrada] = leerEntradasZip(zip).values();
  assert.equal(await descomprimirEntradaZip(entrada.bytes, 0), entrada.bytes);
  assert.equal(esXlsx(new Uint8Array(3)), false);
  for (const pos of [
    0,
    zip.length - 22,
    zip.length - 22 - 46 - entrada.nombre.length,
    30 + entrada.nombre.length,
  ]) {
    const copia = Buffer.from(zip);
    copia[pos] ^= 1;
    await assert.rejects(xlsxACsv(copia), /ZIP\/XLSX/);
  }
  await assert.rejects(xlsxACsv(zip.subarray(0, 10)), /ZIP\/XLSX/);
  await assert.rejects(xlsxACsv(crearZip([['otro', '']])), /hoja/);
  await assert.rejects(descomprimirEntradaZip(zip, 99), /compresión.*99/);
  await assert.rejects(descomprimirEntradaZip(zip, 8), /ZIP dañada/);
  await assert.rejects(descomprimirEntradaZip(deflateRawSync('abc'), 8, 2), /demasiado grande/);
  await assert.rejects(xlsxACsv(new Uint8Array(15 * 1024 * 1024 + 1)), /15 MB/);
});

test('XLSX con prefijos XML (<x:row>) salta el bloque Resumen antes de Movimientos', async () => {
  const filas = [
    ['DESDE', 'HASTA', 'TIPO CUENTA', 'NRO CUENTA', 'SUCURSAL', '', '', ''],
    ['2026/03/31', '2026/06/30', 'CUENTA DE AHORROS', '0000', 'Prueba', '', '', ''],
    ['Resumen:', '', '', '', '', '', '', ''],
    ['SALDO ANTERIOR', 'TOTAL ABONOS', 'TOTAL CARGOS', 'SALDO ACTUAL', 'SALDO PROMEDIO', '', '', ''],
    ['100,000.00', '50,000.00', '20,000.00', '130,000.00', '110,000.00', '', '', ''],
    ['Movimientos:', '', '', '', '', '', '', ''],
    ['FECHA', 'DESCRIPCIÓN', 'SUCURSAL', 'DCTO.', 'VALOR', 'SALDO', '', ''],
    ['1/04', 'TRANSFERENCIA DESDE NEQUI', '', '', '12,000.00', '112,000.00', '', ''],
    ['1/04', 'PAGO QR TIENDA', '', '998877', '-4,500.00', '107,500.00', '', ''],
  ];
  const xml =
    '<x:row />' +
    filas
      .map((fila) => `<x:row>${fila.map((v) => `<x:c t="str"><x:v>${v}</x:v></x:c>`).join('')}</x:row>`)
      .join('');
  const zip = crearZip([
    [
      'xl/worksheets/sheet1.xml',
      `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${xml}</x:sheetData></x:worksheet>`,
    ],
  ]);
  const r = analizarExtractoCsv(await xlsxACsv(zip), { transactions: [] });
  assert.deepEqual(r.periodo, { desde: '2026-03-31', hasta: '2026-06-30' });
  assert.deepEqual(
    r.filas.map((f) => [f.fecha, f.amount, f.type, f.referencia]),
    [
      ['2026-04-01', 12000, 'income', null],
      ['2026-04-01', 4500, 'expense', '998877'],
    ],
  );
});

test('ida y vuelta: exportar movimientos a CSV y reimportarlos conserva etiquetas, cuota y hora', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const original = {
    accounts: [{ id: 'b' }],
    tarjetas: [],
    transactions: [
      {
        id: 'x1',
        type: 'expense',
        amount: 85000,
        date: '2026-11-20',
        hora: '19:05',
        category: 'Restaurantes',
        comercio: 'CREPES Y WAFFLES',
        accountId: 'b',
        estado: 'confirmado',
        etiquetas: ['viaje', 'Cartagena'],
      },
      {
        id: 'x2',
        type: 'expense',
        amount: 120000,
        date: '2026-11-21',
        category: 'Compras',
        comercio: 'FALABELLA',
        accountId: 'b',
        estado: 'confirmado',
        esCuota: true,
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  const destino = { accounts: [{ id: 'b' }], tarjetas: [], transactions: [], reglas: [] };
  const analisis = analizarExtractoCsv(csv, destino, { accountId: 'b', invertirSigno: false });
  let n = 0;
  importarFilasCsv(analisis.filas, destino, { accountId: 'b', nuevoId: () => `n${++n}` });
  const [a, b] = destino.transactions;
  assert.deepEqual(
    { tipo: a.type, monto: a.amount, fecha: a.date, hora: a.hora, cat: a.category, etiquetas: a.etiquetas },
    {
      tipo: 'expense',
      monto: 85000,
      fecha: '2026-11-20',
      hora: '19:05',
      cat: 'Restaurantes',
      etiquetas: ['viaje', 'Cartagena'],
    },
  );
  assert.equal(a.esCuota, undefined);
  assert.equal(b.esCuota, true);
  assert.equal(b.etiquetas, undefined);
  // Reimportar el mismo archivo encima no duplica.
  const otraVez = analizarExtractoCsv(csv, destino, { accountId: 'b', invertirSigno: false });
  assert.equal(otraVez.nuevos, 0);
});

test('ida y vuelta: cada fila vuelve a su cuenta, tarjeta, destino, bolsillo y deuda', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const base = {
    accounts: [{ id: 'b' }, { id: 'efe' }],
    tarjetas: [{ id: 'visa', alias: 'Visa' }],
    pockets: [{ id: 'p1', name: 'Viaje' }],
    deudas: [{ id: 'd1', nombre: 'Libranza', saldo: 1000000 }],
  };
  const c = { estado: 'confirmado', date: '2026-11-20' };
  const original = {
    ...base,
    transactions: [
      { ...c, id: '1', type: 'expense', amount: 50000, comercio: 'TIENDA', tarjetaId: 'visa' },
      {
        ...c,
        id: '2',
        type: 'transferencia',
        amount: 200000,
        comercio: 'RETIRO',
        accountId: 'b',
        cuentaDestinoId: 'efe',
      },
      {
        ...c,
        id: '3',
        type: 'transfer_in',
        amount: 80000,
        comercio: 'ABONO',
        accountId: 'b',
        targetType: 'pocket',
        targetId: 'p1',
      },
      { ...c, id: '4', type: 'pago_deuda', amount: 120000, comercio: 'CUOTA', accountId: 'b', deudaId: 'd1' },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  const destino = { ...structuredClone(base), transactions: [], reglas: [] };
  const analisis = analizarExtractoCsv(csv, destino, { accountId: 'b', invertirSigno: false });
  let n = 0;
  importarFilasCsv(analisis.filas, destino, { accountId: 'b', nuevoId: () => `n${++n}` });
  const por = Object.fromEntries(destino.transactions.map((t) => [t.comercio, t]));
  assert.equal(por.TIENDA.tarjetaId, 'visa');
  assert.equal(por.TIENDA.accountId, null);
  assert.equal(por.RETIRO.cuentaDestinoId, 'efe');
  assert.deepEqual([por.ABONO.targetType, por.ABONO.targetId], ['pocket', 'p1']);
  assert.equal(por.CUOTA.deudaId, 'd1');
});

test('extracto: dos filas iguales con un solo registro previo importan una al confirmar', () => {
  const datos = {
    transactions: [
      {
        id: 'm',
        type: 'expense',
        amount: 15000,
        date: '2026-12-05',
        comercio: 'almuerzo',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
    reglas: [],
  };
  const csv = 'Fecha,Descripción,Valor\n2026-12-05,RESTAURANTE,-15000\n2026-12-05,RESTAURANTE,-15000\n';
  const r = analizarExtractoCsv(csv, datos, { accountId: 'a' });
  let n = 0;
  const imp = importarFilasCsv(r.filas, datos, { accountId: 'a', nuevoId: () => `n${++n}` });
  assert.equal(imp.importados, 1);
});

test('extracto: "Abono" y "Retiro" en la columna Tipo de un banco se leen por el signo', () => {
  const r = analizarExtractoCsv(
    'Fecha,Tipo,Descripción,Valor\n2026-12-05,Abono,NOMINA,3000000\n2026-12-06,Retiro,CAJERO,-200000\n',
    { reglas: [] },
    { accountId: 'a' },
  );
  assert.deepEqual(
    r.filas.map((f) => f.type),
    ['income', 'expense'],
  );
});

test('xlsx: una fila sin las celdas vacías del final no se pierde', () => {
  const r = analizarExtractoCsv(
    'Fecha,Descripción,Débito,Crédito\n2026-12-05,COMPRA,50000\n2026-12-06,PAGO,,90000\n',
    { reglas: [] },
    { accountId: 'a' },
  );
  assert.equal(r.filas.length, 2);
});

test('extracto de tarjeta en Pendientes: al confirmar la cuota 4/12 el plan arranca con 3 facturadas', async () => {
  const { confirmar } = await import('../../js/services/ingesta.js');
  const datos = {
    transactions: [],
    reglas: [],
    tarjetas: [{ id: 'c', alias: 'Visa', tasaEA: 30 }],
    comprasDiferidas: [],
    accounts: [],
    ingesta: [],
  };
  const r = analizarExtractoCsv('Fecha,Descripción,Valor,Cuotas\n2026-09-05,TV,1200000,4/12\n', datos, {
    tarjetaId: 'c',
  });
  let n = 0;
  importarFilasCsv(r.filas, datos, {
    tarjetaId: 'c',
    estado: 'pendiente_revision',
    nuevoId: () => `n${++n}`,
  });
  const mov = datos.transactions[0];
  assert.equal(datos.comprasDiferidas.length, 0);
  confirmar(datos, mov.id, {}, { nuevoId: () => `d${++n}` });
  assert.equal(datos.comprasDiferidas[0].cuotasPagadas, 3);
});

test('otros bancos: fecha AAAA-MM-DD, pie de seguridad y destino Bancolombia', () => {
  const a = parser.analizar(
    'Nu: Compraste $50.000 en UBER el 2026-12-05 a las 14:30. Si no realizaste esta compra llama',
    recibido,
  );
  assert.equal(a.fecha, '2026-12-05');
  assert.equal(a.comercio, 'UBER');
  const b = parser.analizar('Nequi: Transferiste $100.000 a Bancolombia el 05/12/2026', recibido);
  assert.equal(b.tipo, 'transferencia_enviada');
  assert.equal(b.fecha, '2026-12-05');
  // "3/12" de una cuota no es una fecha.
  const c = parser.analizar('Nu: Compraste $90.000 en TIENDA, cuota 3/12', recibido);
  assert.equal(c.fecha, '2026-03-10');
  assert.equal(parser.soporta('Bancolombia le informa: Nequi recibio $5.000'), false);
});

test('CSV de Excel en Windows-1252: los encabezados con tilde se leen', async () => {
  const { decodificarTexto } = await import('../../js/services/importarCsv.js');
  const bytes = Uint8Array.from([
    ...Buffer.from('Fecha;Descripci'),
    0xf3,
    ...Buffer.from('n;D'),
    0xe9,
    ...Buffer.from('bito\n2026-12-05;PAN;5000\n'),
  ]);
  const texto = decodificarTexto(bytes);
  assert.match(texto, /Débito/);
  assert.equal(analizarExtractoCsv(texto, { reglas: [] }, { accountId: 'a' }).filas.length, 1);
  assert.equal(decodificarTexto(Buffer.from('Débito')), 'Débito');
});

test('ida y vuelta: una compra a cuotas vuelve con su plan en la cuota en curso', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const original = {
    accounts: [],
    tarjetas: [{ id: 'c', alias: 'Visa', tasaEA: 30 }],
    comprasDiferidas: [{ id: 'd', movimientoId: 'x', tarjetaId: 'c', nCuotas: 12, cuotasPagadas: 7 }],
    transactions: [
      {
        id: 'x',
        type: 'expense',
        amount: 1200000,
        date: '2026-04-02',
        comercio: 'TV',
        category: 'Hogar',
        tarjetaId: 'c',
        estado: 'confirmado',
        esCuota: true,
        cuotaInfo: { nCuotas: 12 },
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  const destino = {
    accounts: [],
    tarjetas: [{ id: 'c', alias: 'Visa', tasaEA: 30 }],
    comprasDiferidas: [],
    transactions: [],
    reglas: [],
  };
  const r = analizarExtractoCsv(csv, destino, { tarjetaId: 'c', invertirSigno: false });
  let n = 0;
  importarFilasCsv(r.filas, destino, { tarjetaId: 'c', nuevoId: () => `n${++n}` });
  assert.equal(destino.comprasDiferidas[0].nCuotas, 12);
  assert.equal(destino.comprasDiferidas[0].cuotasPagadas, 7);
});

test('dos extractos solapados con un cargo ya registrado: ninguno lo trae como nuevo', async () => {
  const { analizarVariosCsv } = await import('../../js/services/importarCsv.js');
  const datos = {
    transactions: [
      {
        id: 'm',
        type: 'expense',
        amount: 50000,
        date: '2026-12-05',
        comercio: 'TIENDA',
        accountId: 'a',
        estado: 'confirmado',
      },
    ],
    reglas: [],
  };
  const csv = 'Fecha,Descripción,Valor\n2026-12-05,TIENDA,-50000\n';
  const r = analizarVariosCsv(
    [
      { nombre: 'a.csv', texto: csv },
      { nombre: 'b.csv', texto: csv },
    ],
    datos,
    { accountId: 'a' },
  );
  assert.equal(r.nuevos, 0);
});

test('XLSX con otra hoja con datos: se avisa cuál queda sin importar', async () => {
  const { otrasHojasConDatos } = await import('../../js/services/importarXlsx.js');
  const hoja = (filas) =>
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${filas
      .map((f) => `<row>${f.map((v) => `<c t="str"><v>${v}</v></c>`).join('')}</row>`)
      .join('')}</sheetData></worksheet>`;
  const zip = crearZip([
    [
      'xl/worksheets/sheet1.xml',
      hoja([
        ['Fecha', 'Valor'],
        ['2026-12-01', '-1000'],
      ]),
    ],
    [
      'xl/worksheets/sheet2.xml',
      hoja([
        ['Fecha', 'Valor'],
        ['2026-11-01', '-2000'],
      ]),
    ],
    ['xl/worksheets/sheet3.xml', hoja([])],
  ]);
  assert.deepEqual(await otrasHojasConDatos(zip), ['sheet2']);
});

test('ida y vuelta: las dos patas de un traslado a un bolsillo siguen unidas', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const base = () => ({ accounts: [{ id: 'b' }], pockets: [{ id: 'p' }], tarjetas: [], reglas: [] });
  const original = {
    ...base(),
    transactions: [
      {
        id: 'o',
        type: 'transfer_out',
        amount: 70000,
        date: '2026-11-20',
        accountId: 'b',
        targetType: 'pocket',
        targetId: 'p',
        transferencia_id: 'tr1',
        estado: 'confirmado',
      },
      {
        id: 'i',
        type: 'transfer_in',
        amount: 70000,
        date: '2026-11-20',
        targetType: 'pocket',
        targetId: 'p',
        transferencia_id: 'tr1',
        estado: 'confirmado',
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  const destino = { ...base(), transactions: [] };
  const analisis = analizarExtractoCsv(csv, destino, { accountId: 'b', invertirSigno: false });
  let n = 0;
  importarFilasCsv(analisis.filas, destino, { accountId: 'b', nuevoId: () => `n${++n}` });
  const ids = destino.transactions.map((t) => t.transferencia_id);
  assert.equal(ids.length, 2);
  assert.ok(ids[0] && ids[0] === ids[1]);
});

test('importar: un gasto "sin cuenta" que aparece en el extracto toma la tarjeta del extracto', () => {
  const datos = {
    accounts: [{ id: 'acc1' }],
    tarjetas: [{ id: 'tc1', estado: 'activa' }],
    reglas: [],
    transactions: [
      {
        id: 's',
        type: 'expense',
        amount: 150000,
        date: '2026-12-05',
        comercio: 'TIENDA',
        accountId: null,
        tarjetaId: null,
        origen: 'manual',
        estado: 'confirmado',
      },
    ],
  };
  const r = analizarExtractoCsv('Fecha,Descripción,Valor\n2026-12-05,TIENDA,-150000\n', datos, {
    tarjetaId: 'tc1',
    invertirSigno: false,
  });
  assert.equal(r.filas[0].duplicado, true);
  importarFilasCsv(r.filas, datos, { tarjetaId: 'tc1', nuevoId: () => 'n' });
  assert.equal(datos.transactions.length, 1);
  assert.equal(datos.transactions[0].tarjetaId, 'tc1');
});

test('importar el CSV de la app: una fila sin cuenta sigue sin cuenta; un traslado sin destino queda pendiente', () => {
  const csv =
    'id,fecha,monto,tipo,cuenta_id,cuenta_destino_id,tarjeta_id,comercio\nx,2026-12-05,30000,gasto,,,,TINTO\ny,2026-12-06,400000,transferencia,zz1,zz2,,CAJERO\n';
  const datos = { accounts: [{ id: 'b' }], tarjetas: [], reglas: [], transactions: [] };
  const r = analizarExtractoCsv(csv, datos, { accountId: 'b', invertirSigno: false });
  let n = 0;
  importarFilasCsv(r.filas, datos, { accountId: 'b', nuevoId: () => `n${++n}` });
  const gasto = datos.transactions.find((t) => t.comercio === 'TINTO');
  assert.equal(gasto.accountId, null);
  const traslado = datos.transactions.find((t) => t.comercio === 'CAJERO');
  assert.equal(traslado.type, 'transferencia');
  assert.equal(traslado.estado, 'pendiente_revision');
});

test('ida y vuelta: un retiro de bolsillo conserva el vínculo de sus dos patas', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const base = () => ({ accounts: [{ id: 'b' }], pockets: [{ id: 'p' }], tarjetas: [], reglas: [] });
  const original = {
    ...base(),
    transactions: [
      {
        id: 'o',
        type: 'withdraw_out',
        amount: 200000,
        date: '2026-11-20',
        targetType: 'pocket',
        targetId: 'p',
        transferencia_id: 'tr9',
        estado: 'confirmado',
      },
      {
        id: 'i',
        type: 'withdraw_in',
        amount: 200000,
        date: '2026-11-20',
        accountId: 'b',
        transferencia_id: 'tr9',
        estado: 'confirmado',
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  const destino = { ...base(), transactions: [] };
  const analisis = analizarExtractoCsv(csv, destino, { accountId: 'b', invertirSigno: false });
  let n = 0;
  importarFilasCsv(analisis.filas, destino, { accountId: 'b', nuevoId: () => `n${++n}` });
  assert.deepEqual(
    destino.transactions.map((t) => t.transferencia_id),
    ['tr9', 'tr9'],
  );
});

test('vista previa del CSV de la app: cada fila se compara con su propia cuenta o tarjeta', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const datos = {
    accounts: [{ id: 'A' }],
    tarjetas: [{ id: 'V', estado: 'activa' }],
    reglas: [],
    transactions: [
      {
        id: '1',
        type: 'expense',
        amount: 10000,
        date: '2026-11-02',
        comercio: 'PAN',
        accountId: 'A',
        estado: 'confirmado',
      },
      {
        id: '2',
        type: 'expense',
        amount: 20000,
        date: '2026-11-03',
        comercio: 'CINE',
        tarjetaId: 'V',
        accountId: null,
        estado: 'confirmado',
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(datos, '2026-12-10').movimientos })['movimientos.csv'];
  const r = analizarExtractoCsv(csv, datos, { accountId: 'A', invertirSigno: false });
  assert.equal(r.duplicados, 2);
});

test('ida y vuelta: una compra a cuotas ya pagada no revive con una cuota pendiente', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const tarjetas = () => [{ id: 'c', alias: 'Visa', tasaEA: 30 }];
  const original = {
    accounts: [],
    tarjetas: tarjetas(),
    comprasDiferidas: [{ id: 'd', movimientoId: 'x', tarjetaId: 'c', nCuotas: 3, cuotasPagadas: 3 }],
    transactions: [
      {
        id: 'x',
        type: 'expense',
        amount: 600000,
        date: '2026-06-02',
        comercio: 'TV',
        category: 'Hogar',
        tarjetaId: 'c',
        estado: 'confirmado',
        esCuota: true,
        cuotaInfo: { nCuotas: 3 },
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  assert.match(csv, /3\/3 pagada/);
  const destino = { accounts: [], tarjetas: tarjetas(), comprasDiferidas: [], transactions: [], reglas: [] };
  const r = analizarExtractoCsv(csv, destino, { tarjetaId: 'c', invertirSigno: false });
  let n = 0;
  importarFilasCsv(r.filas, destino, { tarjetaId: 'c', nuevoId: () => `n${++n}` });
  assert.equal(destino.comprasDiferidas[0].cuotasPagadas, 3);
});

test('extracto de tarjeta: los intereses entran como interés y cubren el estimado, sin sumarse', async () => {
  const { cubrirInteresesEstimados } = await import('../../js/domain/causacion.js');
  const datos = {
    accounts: [],
    tarjetas: [{ id: 'tc', estado: 'activa' }],
    reglas: [],
    transactions: [
      {
        id: 'est',
        type: 'interes',
        origen: 'causacion',
        amount: 28000,
        date: '2026-12-05',
        tarjetaId: 'tc',
        estado: 'confirmado',
      },
    ],
  };
  const csv =
    'Fecha,Descripción,Valor\n2026-12-05,INTERESES CORRIENTES,-28000\n2026-12-06,CUOTA DE MANEJO,-35000\n';
  const r = analizarExtractoCsv(csv, datos, { tarjetaId: 'tc', invertirSigno: false });
  assert.deepEqual(
    r.filas.map((f) => [f.type, f.duplicado]),
    [
      ['interes', false],
      ['cuota_manejo', false],
    ],
  );
  importarFilasCsv(r.filas, datos, { tarjetaId: 'tc', nuevoId: () => 'n' + datos.transactions.length });
  cubrirInteresesEstimados(datos);
  assert.ok(datos.transactions.find((t) => t.id === 'est').cubiertoPor);
});

test('sugerir tarjeta: sin banco guardado, se reconoce por el nombre', async () => {
  const { sugerirTarjeta } = await import('../../js/services/importarCsv.js');
  const tarjetas = [
    { id: 'nu', banco: '', alias: 'Nu', estado: 'activa' },
    { id: 'v', banco: '', alias: 'Visa Bancolombia', estado: 'activa' },
  ];
  assert.equal(sugerirTarjeta(tarjetas, { nombre: 'Bancolombia', tarjeta: true })?.id, 'v');
});

test('extracto: el débito de un abono a deuda reconoce juntos su capital y su interés', () => {
  const datos = {
    accounts: [{ id: 'a' }],
    tarjetas: [],
    reglas: [],
    transactions: [
      {
        id: 'i',
        type: 'interes',
        amount: 10000,
        date: '2026-12-05',
        accountId: 'a',
        deudaId: 'd',
        pagoId: 'pg1',
        origen: 'manual',
        estado: 'confirmado',
      },
      {
        id: 'c',
        type: 'pago_deuda',
        amount: 100000,
        date: '2026-12-05',
        accountId: 'a',
        deudaId: 'd',
        pagoId: 'pg1',
        origen: 'manual',
        estado: 'confirmado',
      },
    ],
  };
  const r = analizarExtractoCsv('Fecha,Descripción,Valor\n2026-12-05,PAGO CREDITO,-110000\n', datos, {
    accountId: 'a',
    invertirSigno: false,
  });
  assert.equal(r.filas[0].duplicado, true);
  assert.equal(r.filas[0].duplicadoDe, 'c');
});

test('varios CSV propios: dos cargos iguales en cuentas distintas no se toman por duplicados', async () => {
  const { analizarVariosCsv } = await import('../../js/services/importarCsv.js');
  const datos = { accounts: [{ id: 'A' }, { id: 'B' }], tarjetas: [], reglas: [], transactions: [] };
  const fila = (cta) =>
    `id,fecha,monto,tipo,cuenta_id,cuenta_destino_id,tarjeta_id,comercio\nx${cta},2026-12-05,50000,gasto,${cta},,,TIENDA\n`;
  const r = analizarVariosCsv(
    [
      { nombre: 'a.csv', texto: fila('A') },
      { nombre: 'b.csv', texto: fila('B') },
    ],
    datos,
    { accountId: 'A', invertirSigno: false },
  );
  assert.equal(r.nuevos, 2);
});

test('columnas: entre "Valor cuota" y "Valor original", el monto es el original', () => {
  const c = detectarColumnas(['Fecha', 'Descripción', 'Valor cuota', 'Valor original', 'Cuotas']);
  assert.equal(c.monto, 3);
});

test('CSV propio: un traslado a un bolsillo que no existe aquí queda pendiente', async () => {
  const { tablasPowerBi, archivosCsv } = await import('../../js/services/exportacion.js');
  const original = {
    accounts: [{ id: 'b' }],
    pockets: [{ id: 'p' }],
    tarjetas: [],
    transactions: [
      {
        id: 'o',
        type: 'transfer_out',
        amount: 100000,
        date: '2026-11-20',
        accountId: 'b',
        targetType: 'pocket',
        targetId: 'p',
        transferencia_id: 't',
        estado: 'confirmado',
      },
      {
        id: 'i',
        type: 'transfer_in',
        amount: 100000,
        date: '2026-11-20',
        targetType: 'pocket',
        targetId: 'p',
        transferencia_id: 't',
        estado: 'confirmado',
      },
    ],
  };
  const csv = archivosCsv({ movimientos: tablasPowerBi(original, '2026-12-10').movimientos })[
    'movimientos.csv'
  ];
  const destino = { accounts: [{ id: 'b' }], pockets: [], tarjetas: [], reglas: [], transactions: [] };
  const r = analizarExtractoCsv(csv, destino, { accountId: 'b', invertirSigno: false });
  let n = 0;
  importarFilasCsv(r.filas, destino, { accountId: 'b', nuevoId: () => `n${++n}` });
  assert.ok(destino.transactions.every((t) => t.estado === 'pendiente_revision'));
});

test('xlsx: una fecha con hora cerca de medianoche no se redondea al día siguiente', async () => {
  const xml =
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row><c><v>45291.99931</v></c><c><v>-45000.000000000007</v></c></row></sheetData></worksheet>';
  const csv = await xlsxACsv(crearZip([['xl/worksheets/sheet1.xml', xml]]));
  assert.equal(csv, '45291.99931,-45000');
});

test('extracto: el abono del cobro de un CDT (capital + rendimiento) ya está registrado', async () => {
  const { cobrarCdt } = await import('../../js/domain/patrimonio.js');
  const inv = {
    id: 'c',
    entity: 'Banco',
    amount: 10000000,
    rate: 10,
    termMonths: 12,
    startDate: '2025-12-01',
  };
  const datos = { accounts: [{ id: 'a' }], tarjetas: [], reglas: [], investments: [inv], transactions: [] };
  let n = 0;
  const movs = cobrarCdt(datos, inv, { accountId: 'a', fecha: '2026-12-02', nuevoId: () => `m${++n}` });
  const total = movs.filter((t) => t.accountId === 'a').reduce((s, t) => s + t.amount, 0);
  const r = analizarExtractoCsv(
    `Fecha,Descripción,Valor\n2026-12-02,ABONO CANCELACION CDT,${total}\n`,
    datos,
    { accountId: 'a', invertirSigno: false },
  );
  assert.equal(r.filas[0].duplicado, true);
});
