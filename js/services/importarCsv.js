import { esDiaValido } from '../domain/fechas.js';
import { interpretarMonto } from '../domain/money.js';
import { categorizar } from './categorizacion.js';
import { completarDesdeFuente, fechasCercanas, tiposCompatibles } from './deduplicacion.js';
import { tipoCanonico } from '../domain/movimientos.js';
import { hashTexto, registrarDiferida } from './ingesta.js';
import { detectarBanco } from './bancosExtracto.js';
import { parsearEtiquetas } from '../domain/etiquetas.js';

const columnas = {
  // Columnas de destino del CSV que exporta la app (van primero: son nombres exactos).
  cuentaId: /^cuenta_id$/,
  cuentaDestinoId: /^cuenta_destino_id$/,
  tarjetaCol: /^tarjeta_id$/,
  recurso: /^recurso$/,
  deudaId: /^deuda_id$/,
  trasladoId: /^traslado_id$/,
  cuotas: /\b(cuotas?|plazo|nro\.? cuotas?|numero de cuotas)\b/,
  debito: /\b(debito|cargo|salida|retiro)s?\b/,
  credito: /\b(credito|abono|entrada|deposito)s?\b/,
  fecha: /\b(fecha|date|dia)\b/,
  tipo: /\b(tipo|clase|naturaleza)\b/,
  monto: /\b(valor|monto|importe|amount)\b/,
  descripcion: /\b(descripcion|concepto|comercio|detalle|establecimiento|transaccion|movimiento)\b/,
  referencia: /\b(referencia|documento|dcto|comprobante|cus|autorizacion|nro_?doc)\b/,
  categoria: /\b(categoria|rubro)\b/,
  nota: /\b(nota|observacion|observaciones|comentario)\b/,
  // Columnas del CSV que exporta la propia app: exportar y volver a importar no pierde nada.
  etiquetas: /\b(etiquetas?|tags?)\b/,
  esCuota: /^es_cuota$/,
  hora: /^hora$/,
};
// "Valor cuota", "Saldo pendiente" o "Valor original" no son el monto del movimiento
// cuando existe una columna de valor más específica; se resuelve en detectarColumnas.
const ignorarMonto = /\b(saldo|cuota|original|pendiente|diferir|intereses?|tasa)\b/;
// "Número de transacción" o "Código de movimiento" son identificadores, no descripciones.
const noDescripcion = /\b(numero|codigo|nro|no|num|id)\b/;
const descripcionPreferida = /\b(descripcion|concepto|detalle)\b/;

export function plantillaCsvMovimientos() {
  return [
    'fecha,tipo,monto,comercio,categoria,referencia,nota',
    '2026-01-05,gasto,25000,Panadería,Alimentación,123456,Compra de pan',
    '2026-01-15,ingreso,900000,Empresa,Salario,987654,Primera quincena',
  ].join('\r\n');
}

export function detectarColumnas(encabezados) {
  const claves = encabezados.map((campo) =>
    String(campo ?? '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .trim(),
  );
  const tipos = claves.map((clave) => {
    if (/\bsaldo\b/.test(clave)) return undefined;
    // "Valor cuota" es un monto, no el número de cuotas.
    if (/\b(valor|monto)\b/.test(clave) && columnas.cuotas.test(clave)) return 'monto';
    return Object.keys(columnas).find(
      (tipo) => columnas[tipo].test(clave) && !(tipo === 'descripcion' && noDescripcion.test(clave)),
    );
  });
  const resultado = Object.fromEntries(Object.keys(columnas).map((tipo) => [tipo, tipos.indexOf(tipo)]));
  // Con varias columnas de monto se prefiere la que no es cuota/original/pendiente.
  const montos = tipos.flatMap((tipo, i) => (tipo === 'monto' ? [i] : []));
  // Si solo hay de esas, "Valor original" es la compra; "Valor cuota" es solo una parte de ella.
  if (montos.length > 1)
    resultado.monto =
      montos.find((i) => !ignorarMonto.test(claves[i])) ??
      montos.find((i) => /\boriginal\b/.test(claves[i])) ??
      montos[0];
  // Con varias columnas de descripción se prefiere descripción/concepto/detalle.
  const descripciones = tipos.flatMap((tipo, i) => (tipo === 'descripcion' ? [i] : []));
  if (descripciones.length > 1)
    resultado.descripcion =
      descripciones.find((i) => descripcionPreferida.test(claves[i])) ?? descripciones[0];
  return resultado;
}

function leerRegistros(texto, delimitador) {
  const registros = [];
  let fila = [];
  let campo = '';
  let citado = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' && (citado || !campo)) {
      if (citado && texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else citado = !citado;
    } else if (!citado && c === delimitador) {
      fila.push(campo);
      campo = '';
    } else if (!citado && (c === '\n' || c === '\r')) {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo);
      if (fila.some((v) => v.trim())) registros.push(fila);
      fila = [];
      campo = '';
    } else campo += c;
  }
  if (citado) throw new Error('Campo CSV con comillas sin cerrar');
  fila.push(campo);
  if (fila.some((v) => v.trim())) registros.push(fila);
  return registros;
}

function detectarPeriodo(metadatos) {
  function periodo(inicio, fin) {
    const desde = normalizarFechaCsv(inicio);
    const hasta = normalizarFechaCsv(fin);
    return desde && hasta && desde <= hasta ? { desde, hasta } : null;
  }
  for (const [i, fila] of metadatos.entries()) {
    const etiquetas = fila.map((campo) => campo.trim().toUpperCase());
    const desde = etiquetas.indexOf('DESDE');
    const hasta = etiquetas.indexOf('HASTA');
    if (desde >= 0 && hasta >= 0) return periodo(metadatos[i + 1]?.[desde], metadatos[i + 1]?.[hasta]);
  }
  const fechas = metadatos.flatMap((fila) =>
    fila.flatMap((campo) => campo.match(/\b\d{4}[-/]\d{2}[-/]\d{2}\b/g) ?? []),
  );
  if (fechas.length !== 2) return null;
  return periodo(...fechas);
}

export function parsearCsv(texto) {
  return parsearCsvConMetadatos(texto).resultado;
}

/** Igual que parsearCsv, más `metadatos`: el texto de las líneas previas al encabezado. */
function parsearCsvConMetadatos(texto) {
  const limpio = texto.replace(/^\uFEFF/, '');
  let mejor = null;
  let error;
  for (const delimitador of [';', ',', '\t']) {
    let registros;
    try {
      registros = leerRegistros(limpio, delimitador);
    } catch (e) {
      error = e;
      continue;
    }
    let inicio = registros.findIndex((fila) => {
      if (fila.length < 2) return false;
      const { fecha, monto, debito, credito } = detectarColumnas(fila);
      return fecha >= 0 && (monto >= 0 || debito >= 0 || credito >= 0);
    });
    if (inicio < 0)
      inicio = registros.findIndex((fila) => {
        if (fila.length < 2) return false;
        const { fecha, descripcion, monto, debito, credito } = detectarColumnas(fila);
        return [fecha, descripcion, monto, debito, credito].filter((i) => i >= 0).length >= 2;
      });
    if (inicio < 0) continue;
    const encabezados = registros[inicio].map((s) => s.trim());
    const filas = registros.slice(inicio + 1);
    const puntos = encabezados.length * (1 + filas.filter((f) => f.length === encabezados.length).length);
    if (!mejor || puntos > mejor.puntos) {
      const periodo = detectarPeriodo(registros.slice(0, inicio));
      const metadatos = registros
        .slice(0, inicio)
        .map((fila) => fila.join(' '))
        .join('\n');
      mejor = {
        puntos,
        metadatos,
        resultado: { delimitador, encabezados, filas, ...(periodo && { periodo }) },
      };
    }
  }
  if (!mejor && error) throw error;
  return {
    resultado: mejor?.resultado ?? { delimitador: ';', encabezados: [], filas: [] },
    metadatos: mejor?.metadatos ?? '',
  };
}

const meses = 'ene jan|feb|mar|abr apr|may|jun|jul|ago aug|sep sept set|oct|nov|dic dec'
  .split('|')
  .map((mes) => mes.split(' '));
const mesesLargos = (
  'enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre ' +
  'january february march april june july august september october november december sept'
).split(' ');

export function normalizarFechaCsv(valor, contextoPeriodo) {
  let texto = String(valor ?? '')
    .trim()
    .toLowerCase();
  // Serial de Excel (días desde 1899-12-30), típico de celdas fecha en .xlsx.
  if (/^\d{5}(?:\.\d+)?$/.test(texto)) {
    const serial = Math.floor(Number(texto));
    if (serial < 20000 || serial > 80000) return null;
    return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
  }
  // "12 de diciembre de 2026", "12 dic. 2026", "12/12/2026 10:30", "12-dic-26".
  texto = texto
    .replace(/[ t]\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s*m\.?)?$/, '')
    .replace(/\s+de\s+/g, ' ')
    .replace(/([a-z])\.(?=[\s/-])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const anioCorto = /^(\d{1,2})([ /-])(\d{1,2}|[a-z]{3,10})\2(\d{2})$/.exec(texto);
  if (anioCorto) texto = `${anioCorto[1]}${anioCorto[2]}${anioCorto[3]}${anioCorto[2]}20${anioCorto[4]}`;
  const corta = /^(\d{1,2})\/(\d{2})$/.exec(texto);
  if (corta && contextoPeriodo) {
    const { desde, hasta, anioDefecto } = contextoPeriodo;
    if (!desde || !hasta) return normalizarFechaCsv(`${texto}/${anioDefecto}`);
    const inicio = normalizarFechaCsv(desde);
    const fin = normalizarFechaCsv(hasta);
    if (!inicio || !fin) return null;
    for (let anio = Number(inicio.slice(0, 4)); anio <= Number(fin.slice(0, 4)); anio++) {
      const fecha = normalizarFechaCsv(`${texto}/${anio}`);
      if (fecha && fecha >= inicio && fecha <= fin) return fecha;
    }
    return null;
  }
  const iso = /^(\d{4})([-/]?)(\d{2})\2(\d{2})$/.exec(texto);
  let anio, mes, dia;
  if (iso) [, anio, , mes, dia] = iso;
  else {
    const local = /^(\d{1,2})([ /-])(\d{1,2}|[a-z]{3,10})\2(\d{4})$/.exec(texto);
    if (!local) return null;
    [, dia, , mes, anio] = local;
    if (/[a-z]/.test(mes)) {
      const nombre = mes;
      mes =
        meses.findIndex((alias) =>
          alias.some((a) => nombre === a || (nombre.length >= 4 && nombre.startsWith(a))),
        ) + 1;
      if (nombre.length >= 4 && !mesesLargos.includes(nombre)) mes = 0;
    }
  }
  return esDiaValido(Number(anio), Number(mes), Number(dia))
    ? `${anio}-${String(mes).padStart(2, '0')}-${dia.padStart(2, '0')}`
    : null;
}

export function normalizarMontoCsv(valor) {
  let texto = String(valor ?? '')
    .trim()
    // "$ -1.234,56" / "COP -1.234": la moneda antes del signo.
    .replace(/^(?:COP\s*|\$\s*)+(?=[-+(])/i, '');
  // Formato contable de Excel: "$ -" o "-" representa cero.
  if (/^(?:COP\s*)?\$?\s*-\s*$/i.test(texto)) return 0;
  const negativo = texto.startsWith('-') || texto.endsWith('-') || texto.startsWith('(');
  if (texto.startsWith('(') && texto.endsWith(')')) texto = texto.slice(1, -1);
  else if (/^[+-]/.test(texto)) texto = texto.slice(1);
  else if (texto.endsWith('-')) texto = texto.slice(0, -1);
  texto = texto
    .trim()
    .replace(/^(?:COP\s*)?\$?\s*/i, '')
    .replace(/\s*COP$/i, '')
    .replace(/^\./, '0.');
  if (
    !/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?)$/.test(texto)
  )
    return null;
  const monto = interpretarMonto(texto);
  return Number.isSafeInteger(monto) ? (negativo ? -monto : monto) : null;
}

/** "3", "1/12", "01 de 12" → texto normalizado de cuotas; vacío o inválido → null. */
export function normalizarCuotas(valor) {
  const texto = String(valor ?? '').trim();
  // "N/N pagada": plan terminado, exportado por la app.
  const fin = /^(\d{1,3})\/(\d{1,3})\s+pagada$/i.exec(texto);
  if (fin && fin[1] === fin[2] && fin[1] !== '0') return `${fin[1]}/${fin[2]} pagada`;
  const m = /^0*(\d{1,3})(?:\s*(?:\/|de)\s*0*(\d{1,3}))?$/i.exec(texto);
  if (!m || m[1] === '0') return null;
  return m[2] ? `${m[1]}/${m[2]}` : m[1];
}

/**
 * Monto con signo de la fila. `columnaUnica` indica que vino de la columna de valor
 * (signo según el banco); con columnas Débito/Crédito el signo ya es definitivo.
 */
function montoFila(fila, c) {
  if (fila[c.monto]?.trim()) return { monto: normalizarMontoCsv(fila[c.monto]), columnaUnica: true };
  const lado = (i) => (fila[i]?.trim() ? normalizarMontoCsv(fila[i]) : 0);
  const debito = lado(c.debito);
  const credito = lado(c.credito);
  if (debito == null || credito == null || (debito && credito)) return { monto: null, columnaUnica: false };
  return { monto: Math.abs(credito) - Math.abs(debito), columnaUnica: false };
}

function referenciaEmbebida(texto) {
  return /\b(?:referencia|ref|cus|autorizaci[oó]n|aut|documento|doc|comprobante|comp)\b[:.\s#-]*([a-z0-9-]+)/i.exec(
    texto,
  )?.[1];
}

export function extraerReferencia(texto) {
  const ref = String(referenciaEmbebida(texto) ?? texto ?? '')
    .replace(/\s/g, '')
    .replace(/^0+/, '')
    .toUpperCase();
  return /^[A-Z0-9-]{4,}$/.test(ref) ? ref : null;
}

/**
 * Monto con que el banco informó cada movimiento. Las partes de una división son un solo
 * movimiento original: solo la cabeza (la que no tiene `divididoDe`) participa, con el monto
 * ingerido o, si no se guardó, la suma de todas sus partes.
 */
function montosOriginales(existentes) {
  const partes = new Map();
  for (const t of existentes) {
    if (t.divididoDe != null && t.estado !== 'descartado')
      partes.set(t.divididoDe, (partes.get(t.divididoDe) ?? 0) + Math.abs(t.amount));
  }
  // Un abono a deuda (capital + interés, mismo `pagoId`) es un solo débito: lo representa el
  // capital (o el interés, si no hubo capital) con la suma de ambos.
  // Igual el cobro de un CDT: capital (withdraw_in) + rendimiento (income) llegan en un abono.
  const grupo = (t) => (t.pagoId ? `p:${t.pagoId}` : t.cobroCdtId ? `c:${t.cobroCdtId}` : null);
  const esCabeza = (t) => t.type === 'pago_deuda' || t.type === 'withdraw_in';
  const pagos = new Map();
  for (const t of existentes) {
    const clave = grupo(t);
    if (!clave || t.estado === 'descartado') continue;
    const g = pagos.get(clave) ?? { cabeza: null, suma: 0 };
    g.suma += Math.abs(t.amount);
    if (!g.cabeza || (esCabeza(t) && !esCabeza(g.cabeza))) g.cabeza = t;
    pagos.set(clave, g);
  }
  return (t) => {
    if (t.divididoDe != null) return null;
    const clave = grupo(t);
    if (clave && pagos.has(clave)) {
      const g = pagos.get(clave);
      return g.cabeza === t ? g.suma : null;
    }
    if (t.montoIngerido != null) return Math.abs(t.montoIngerido);
    return Math.abs(t.amount) + (partes.get(t.id) ?? 0);
  };
}

/** ¿El tipo de la fila del extracto describe el mismo evento que el movimiento existente? */
function tiposEquivalentes(fila, t, { accountId, tarjetaId }) {
  // Abonos de tarjeta importados antes como ingreso con tarjetaId.
  if (fila.type === 'pago_tarjeta' && t.type === 'income')
    return tarjetaId != null && t.tarjetaId === tarjetaId;
  // La fila viene del banco (como el débito del extracto de la cuenta): así se une con el pago que
  // ya se vio en el extracto de la tarjeta, en cualquier orden.
  return !!tiposCompatibles(
    {
      type: fila.type,
      accountId,
      tarjetaId,
      descripcion: fila.descripcion,
      origen: 'importacion',
      fuentes: [{ fuente: 'csv' }],
    },
    t,
  );
}

export function buscarCoincidenciaExistente(fila, existentes, { accountId, tarjetaId, usados } = {}) {
  const montoOriginal = montosOriginales(existentes);
  // `usados`: existentes ya emparejados con otra fila del mismo análisis (dos tintos iguales en el
  // extracto y uno solo registrado: solo una fila es duplicada).
  const vigentes = existentes.filter(
    // Un movimiento del banco que el usuario descartó o eliminó sigue siendo el ancla de su cargo:
    // la fila sale como ya vista (se puede forzar), no vuelve a entrar sola.
    (t) =>
      t.origen !== 'causacion' &&
      (t.estado !== 'descartado' || t.fuentes?.length > 0) &&
      montoOriginal(t) === fila.amount &&
      !usados?.has(t),
  );
  const ref = extraerReferencia(fila.referencia);
  if (ref) {
    // La misma referencia en un débito y en su abono (transferencia entre cuentas propias, reverso)
    // son dos movimientos: también deben coincidir el tipo y la tarjeta.
    const existente = vigentes.find(
      (t) =>
        !(tarjetaId != null && t.tarjetaId != null && tarjetaId !== t.tarjetaId) &&
        (!t.type || tiposEquivalentes(fila, t, { accountId, tarjetaId })) &&
        [t.referenciaBanco, referenciaEmbebida(t.comercio), referenciaEmbebida(t.note)].some(
          (valor) => extraerReferencia(valor) === ref,
        ),
    );
    if (existente) return { existente, motivo: 'Misma referencia' };
  }
  for (const t of vigentes) {
    if (tarjetaId != null && t.tarjetaId != null && tarjetaId !== t.tarjetaId) continue;
    if (!tiposEquivalentes(fila, t, { accountId, tarjetaId })) continue;
    if (fechasCercanas(t.date, fila.fecha, fila.descripcion, t.comercio)) {
      return {
        existente: t,
        motivo:
          t.estado === 'descartado'
            ? `Lo descartaste (${t.date})`
            : (t.origen === 'gmail' ? 'Coincide con correo del ' : 'Ya existe el ') + t.date,
      };
    }
  }
  return null;
}

const tiposExportados = new Map();
for (const tipo of [
  'income',
  'expense',
  'transferencia',
  'transfer_in',
  'transfer_out',
  'withdraw_in',
  'withdraw_out',
  'pago_tarjeta',
  'avance',
  'interes',
  'cuota_manejo',
  'pago_deuda',
]) {
  tiposExportados.set(tipoCanonico(tipo), tipo);
  tiposExportados.set(tipo, tipo);
}

/** Etiquetas, marca de cuota y hora, si el CSV las trae (el exportado por la app las trae). */
function columnasPropias(registro, c) {
  const etiquetas = c.etiquetas >= 0 ? parsearEtiquetas(registro[c.etiquetas]) : [];
  const esCuota = c.esCuota >= 0 && /^(1|si|sí|true|x)$/i.test(String(registro[c.esCuota] ?? '').trim());
  const hora = c.hora >= 0 ? String(registro[c.hora] ?? '').trim() : '';
  const leer = (col) => (c[col] >= 0 ? String(registro[c[col]] ?? '').trim() : '');
  const destino = Object.fromEntries(
    ['cuentaId', 'cuentaDestinoId', 'tarjetaCol', 'recurso', 'deudaId', 'trasladoId'].flatMap((k) =>
      leer(k) ? [[k, leer(k)]] : [],
    ),
  );
  return {
    ...(c.cuentaId >= 0 && { destinoPropio: destino }),
    ...(etiquetas.length && { etiquetas }),
    ...(esCuota && { esCuota: true }),
    ...(/^\d{1,2}:\d{2}$/.test(hora) && { hora: hora.padStart(5, '0') }),
  };
}

export function analizarExtractoCsv(
  texto,
  datos,
  { accountId = null, tarjetaId = null, diccionario = {}, invertirSigno, usados = new Set() } = {},
) {
  const {
    resultado: { encabezados, filas: registros, periodo = null },
    metadatos,
  } = parsearCsvConMetadatos(texto);
  const c = detectarColumnas(encabezados);
  // Solo las líneas previas al encabezado: las filas de datos ("TRANSFERENCIA A NEQUI")
  // no deben influir en la detección del banco.
  const banco = detectarBanco(encabezados, metadatos);
  // En extractos de tarjeta las compras vienen positivas: por defecto se invierte el signo. Si el
  // banco no se reconoce, decide el destino: solo una tarjeta implica extracto de tarjeta.
  const invertir = invertirSigno ?? banco?.tarjeta ?? (tarjetaId != null && accountId == null);
  const esTarjeta = tarjetaId != null || !!banco?.tarjeta;
  if (c.fecha < 0 || (c.monto < 0 && c.debito < 0 && c.credito < 0))
    throw new Error('El extracto requiere encabezados de fecha y valor, débito o crédito');
  const filas = [];
  let duplicados = 0;
  // Los movimientos internos (abono/retiro de bolsillo, meta o CDT) solo se reconocen en el CSV de
  // la propia app, que trae `recurso`; en un extracto, "Abono" o "Retiro" se leen por su signo.
  const tiposInternos = new Set(['transfer_in', 'transfer_out', 'withdraw_in', 'withdraw_out']);
  for (const crudo of registros) {
    // Excel no escribe las celdas vacías del final de una fila: se completan hasta el encabezado.
    const registro =
      crudo.length < encabezados.length
        ? [...crudo, ...Array(encabezados.length - crudo.length).fill('')]
        : crudo;
    const fecha = normalizarFechaCsv(registro[c.fecha], periodo);
    const { monto, columnaUnica } = montoFila(registro, c);
    if (!fecha || !monto || registro.length !== encabezados.length) continue;
    const descripcion = registro[c.descripcion]?.trim() ?? '';
    const cuotas = normalizarCuotas(registro[c.cuotas]);
    const abono = (invertir && columnaUnica ? -monto : monto) > 0;
    // Un abono en el extracto de una tarjeta es un pago a la tarjeta (baja la deuda), no un ingreso.
    const tipoDeclarado = tiposExportados.get(registro[c.tipo]?.trim().toLowerCase());
    const type =
      (tipoDeclarado && (!tiposInternos.has(tipoDeclarado) || c.recurso >= 0) ? tipoDeclarado : null) ??
      (abono ? (esTarjeta ? 'pago_tarjeta' : 'income') : esTarjeta ? cargoDeTarjeta(descripcion) : 'expense');
    const fila = {
      fecha,
      descripcion,
      amount: Math.abs(monto),
      type,
      category:
        type === 'pago_tarjeta'
          ? ''
          : registro[c.categoria]?.trim() ||
            categorizar(descripcion, type, datos.reglas ?? [], diccionario).categoria,
      referencia:
        extraerReferencia(registro[c.referencia]) ?? extraerReferencia(referenciaEmbebida(descripcion)),
      nota: [registro[c.nota]?.trim(), cuotas && cuotas !== '1' ? `Cuotas: ${cuotas}` : '']
        .filter(Boolean)
        .join(' · '),
      ...(cuotas && { cuotas }),
      ...columnasPropias(registro, c),
      hashLinea: hashTexto(JSON.stringify(registro)),
    };
    // El mismo destino con que se importará la fila (en el CSV de la app, el de cada fila).
    const destinoFila = destinoDeFila(fila, datos, accountId, tarjetaId);
    const cruce = buscarCoincidenciaExistente(fila, datos.transactions ?? [], {
      accountId: destinoFila.accountId,
      tarjetaId: destinoFila.tarjetaId,
      usados,
    });
    if (cruce) usados.add(cruce.existente);
    const duplicado = cruce !== null;
    if (duplicado) duplicados++;
    filas.push({
      ...fila,
      duplicado,
      duplicadoDe: cruce?.existente.id ?? null,
      motivoDuplicado: cruce?.motivo ?? null,
      seleccionada: !duplicado,
    });
  }
  return {
    total: registros.length,
    ...(banco && { banco }),
    periodo,
    nuevos: filas.length - duplicados,
    duplicados,
    omitidas: registros.length - filas.length,
    filas,
  };
}

export function analizarVariosCsv(archivos, datos, opciones = {}) {
  const transactions = [...(datos.transactions ?? [])];
  const resumen = { archivos: [], total: 0, nuevos: 0, duplicados: 0, omitidas: 0, filas: [] };
  for (const { nombre, texto } of archivos) {
    // Cada archivo empareja por su cuenta: dos extractos que se solapan traen el mismo cargo, y
    // ambos deben reconocerlo como ya registrado.
    const resultado = analizarExtractoCsv(
      texto,
      { ...datos, transactions },
      { ...opciones, usados: new Set() },
    );
    resumen.archivos.push({ nombre, ...resultado });
    for (const clave of ['total', 'nuevos', 'duplicados', 'omitidas']) resumen[clave] += resultado[clave];
    for (const f of resultado.filas) {
      resumen.filas.push(f);
      if (!f.duplicado) {
        // Con el destino de la fila (en el CSV de la app, el de cada fila): dos cargos iguales en
        // cuentas distintas no son el mismo.
        const destino = destinoDeFila(
          f,
          { ...datos, transactions },
          opciones.accountId ?? null,
          opciones.tarjetaId ?? null,
        );
        transactions.push({
          accountId: destino.accountId,
          tarjetaId: destino.tarjetaId,
          date: f.fecha,
          amount: f.amount,
          type: f.type,
          comercio: f.descripcion,
          referenciaBanco: f.referencia,
          note: f.nota,
        });
      }
    }
  }
  return resumen;
}

/** "k/N" o "N" → { cuotaActual: k, nCuotas: N }; sin cuotas → null. */
export function interpretarCuotas(cuotas) {
  const m = /^(\d+)(?:\/(\d+))?$/.exec(String(cuotas ?? ''));
  if (!m) return null;
  const nCuotas = Number(m[2] ?? m[1]);
  const cuotaActual = m[2] ? Number(m[1]) : 1;
  if (!nCuotas || cuotaActual < 1 || cuotaActual > nCuotas) return null;
  return { cuotaActual, nCuotas };
}

/** Campos de compra a cuotas del movimiento a partir del texto "k/N" de la fila. */
function camposCuotas(f) {
  // "N/N pagada" (exportado por la app): el plan ya terminó, todas sus cuotas están facturadas.
  const pagada = /^\s*(\d+\/\d+)\s+pagada\s*$/i.exec(String(f.cuotas ?? ''));
  if (pagada) {
    const fin = interpretarCuotas(pagada[1]);
    if (fin && fin.nCuotas >= 2)
      return {
        esCuota: true,
        cuotaInfo: { nCuotas: fin.nCuotas, cuotaActual: fin.nCuotas },
        cuotaActual: fin.nCuotas + 1,
      };
  }
  const info = interpretarCuotas(f.cuotas);
  if (!info || info.nCuotas < 2)
    return { esCuota: false, cuotaInfo: null, cuotaActual: info?.cuotaActual ?? 1 };
  // La cuota actual queda en el movimiento: si se confirma después (desde Pendientes), el plan
  // arranca con las anteriores ya facturadas.
  return {
    esCuota: true,
    cuotaInfo: { nCuotas: info.nCuotas, cuotaActual: info.cuotaActual },
    cuotaActual: info.cuotaActual,
  };
}

/** Crea el plan de cuotas si el movimiento es una compra a cuotas confirmada en una tarjeta. */
function planDeCuotas(datos, mov, cuotaActual, nuevoId) {
  if (!mov.esCuota || !mov.tarjetaId || mov.estado !== 'confirmado' || mov.type !== 'expense') return;
  datos.comprasDiferidas ??= [];
  datos.tarjetas ??= [];
  // La cuota k del extracto implica que ya se facturaron las k-1 anteriores.
  const previas = Math.max(0, cuotaActual - 1);
  registrarDiferida(datos, mov, nuevoId, { cuotasPagadas: previas, cuotasCausadas: previas });
}

/**
 * Destino de una fila del CSV que exporta la app: su cuenta, tarjeta, destino, bolsillo/meta/CDT y
 * deuda, si existen en estos datos. Si no (otro dispositivo), manda el destino elegido al importar.
 */
/**
 * Tipo de un cargo en el extracto de una tarjeta según su descripción: los intereses y la cuota de
 * manejo los cobra el banco (y cubren el interés que la app estimó); un avance es dinero recibido.
 */
function cargoDeTarjeta(descripcion) {
  const d = String(descripcion ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/\bintereses?\b/.test(d) && !/\bcompra\b/.test(d)) return 'interes';
  if (/\bcuota de manejo\b/.test(d)) return 'cuota_manejo';
  if (/\bavances?\b/.test(d)) return 'avance';
  return 'expense';
}

const TIPOS_TRASLADO = new Set(['transfer_in', 'transfer_out', 'withdraw_in', 'withdraw_out']);

function destinoDeFila(f, datos, accountId, tarjetaId) {
  const p = f.destinoPropio;
  if (!p) return { accountId, tarjetaId, extra: {} };
  // En el CSV de la app, una fila sin cuenta ni tarjeta escritas era así (gasto "sin cuenta",
  // abono a un bolsillo): no se le pone la cuenta elegida, que bajaría un saldo que no se movió.
  const sinMedio = !p.cuentaId && !p.tarjetaCol;
  if (sinMedio) {
    accountId = null;
    tarjetaId = null;
  }
  const existe = (lista, id) => !!id && (lista ?? []).some((x) => x.id === id);
  const cuenta = existe(datos.accounts, p.cuentaId) ? p.cuentaId : null;
  const tarjeta = existe(datos.tarjetas, p.tarjetaCol) ? p.tarjetaCol : null;
  const extra = {};
  if (existe(datos.accounts, p.cuentaDestinoId)) extra.cuentaDestinoId = p.cuentaDestinoId;
  const [tipoRec, idRec] = String(p.recurso ?? '').split(':');
  const listas = { pocket: datos.pockets, goal: datos.goals, investment: datos.investments };
  if (listas[tipoRec] && existe(listas[tipoRec], idRec))
    Object.assign(extra, { targetType: tipoRec, targetId: idRec });
  if (existe(datos.deudas, p.deudaId)) extra.deudaId = p.deudaId;
  // Toda pata de un traslado interno (también la entrada a la cuenta de un retiro de bolsillo, que
  // no lleva recurso) conserva su vínculo.
  if (p.trasladoId && (extra.targetType || TIPOS_TRASLADO.has(f.type))) extra.transferencia_id = p.trasladoId;
  return cuenta || tarjeta
    ? { accountId: cuenta, tarjetaId: tarjeta, extra }
    : { accountId, tarjetaId, extra };
}

export function importarFilasCsv(
  filas,
  datos,
  { accountId: cuentaElegida = null, tarjetaId: tarjetaElegida = null, estado = 'confirmado', nuevoId },
) {
  const nuevos = [];
  // Igual que en el análisis: un existente solo puede ser el duplicado de una fila.
  const usados = new Set(
    filas
      .filter((f) => f.duplicadoDe != null && f.duplicado && !(f.forzar === true && f.seleccionada !== false))
      .map((f) => datos.transactions.find((t) => t.id === f.duplicadoDe))
      .filter(Boolean),
  );
  for (const f of filas) {
    const { accountId, tarjetaId, extra } = destinoDeFila(f, datos, cuentaElegida, tarjetaElegida);
    const cuotas = camposCuotas(f);
    if (f.duplicado && !(f.forzar === true && f.seleccionada !== false)) {
      const existente =
        f.duplicadoDe != null
          ? datos.transactions.find((t) => t.id === f.duplicadoDe && t.estado !== 'descartado')
          : f.referencia
            ? buscarCoincidenciaExistente(f, nuevos, { accountId, tarjetaId })?.existente
            : null;
      if (existente) {
        // El extracto completa lo que el correo o el registro previo no traían (cuotas, referencia).
        // También el medio de pago (un registro "sin cuenta" toma la del extracto) y el tipo preciso
        // (el débito de la cuenta que el extracto de la tarjeta muestra como pago).
        completarDesdeFuente(existente, {
          type: f.type,
          accountId,
          tarjetaId,
          method: tarjetaId ? 'Crédito' : undefined,
          cuentaDestinoId: extra.cuentaDestinoId,
          referenciaBanco: f.referencia ?? null,
          esCuota: cuotas.esCuota,
          cuotaInfo: cuotas.cuotaInfo,
          fuentes: f.referencia ? [{ fuente: 'csv', hash: f.hashLinea }] : [],
        });
        if (nuevoId) planDeCuotas(datos, existente, cuotas.cuotaActual, nuevoId);
        if (f.etiquetas?.length && !existente.etiquetas?.length) existente.etiquetas = [...f.etiquetas];
      }
    }
    if (
      f.seleccionada === false ||
      (f.forzar !== true &&
        (f.duplicado ||
          (() => {
            const c = buscarCoincidenciaExistente(f, datos.transactions, { accountId, tarjetaId, usados });
            if (c) usados.add(c.existente);
            return c;
          })()))
    )
      continue;
    // Un pago de tarjeta tiene dos lados: sin la cuenta de origen queda para que el usuario la elija.
    // Igual un traslado sin dos cuentas distintas o un avance sin tarjeta y cuenta: confirmados,
    // el dinero desaparecería o aparecería de la nada.
    const pagoSinOrigen =
      (['pago_tarjeta', 'avance'].includes(f.type) && (!accountId || !tarjetaId)) ||
      (f.type === 'transferencia' &&
        (!accountId || !extra.cuentaDestinoId || accountId === extra.cuentaDestinoId)) ||
      // Un abono o retiro de bolsillo, meta o CDT que no existe aquí: el otro lado no tendría dónde caer.
      (TIPOS_TRASLADO.has(f.type) && !!f.destinoPropio?.recurso && !extra.targetType);
    const mov = {
      id: nuevoId(),
      date: f.fecha,
      amount: f.amount,
      type: f.type,
      category: f.category,
      comercio: f.descripcion,
      origen: 'importacion',
      estado: pagoSinOrigen ? 'pendiente_revision' : estado,
      accountId,
      tarjetaId,
      note: f.nota ?? '',
      referenciaBanco: f.referencia ?? null,
      method: tarjetaId ? 'Crédito' : '',
      ...(f.cuotas && { cuotas: f.cuotas }),
      ...(cuotas.esCuota && { esCuota: true, cuotaInfo: cuotas.cuotaInfo }),
      ...(!cuotas.esCuota && f.esCuota && { esCuota: true }),
      ...(f.etiquetas?.length && { etiquetas: [...f.etiquetas] }),
      ...(f.hora && { hora: f.hora }),
      fuentes: [{ fuente: 'csv', hash: f.hashLinea }],
      ...extra,
    };
    nuevos.push(mov);
    planDeCuotas(datos, mov, cuotas.cuotaActual, nuevoId);
  }
  for (const movimiento of nuevos) datos.transactions.push(movimiento);
  return { importados: nuevos.length, omitidos: filas.length - nuevos.length };
}

const sinTildes = (texto) =>
  String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

/**
 * Tarjeta sugerida como destino de un extracto de tarjeta: la abierta cuyo banco o alias
 * coincide con el banco detectado (Nu, Falabella, Bancolombia…); si no hay, la primera abierta.
 */
export function sugerirTarjeta(tarjetas = [], banco) {
  const abiertas = (tarjetas ?? []).filter((t) => t.estado !== 'cerrada');
  const clave = sinTildes(banco?.nombre)
    .split(/\s+/)
    .find((p) => p && p !== 'banco');
  const coincide = (t) =>
    clave && new RegExp(`\\b${clave}\\b`).test(sinTildes(`${t.banco ?? ''} ${t.alias ?? ''}`));
  return abiertas.find(coincide) ?? abiertas[0] ?? null;
}

/** UTF-8 si el archivo lo es; si no, Windows-1252 (los CSV de Excel en español: "Débito"). */
export function decodificarTexto(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}
