import { diasEntre, esDiaValido } from '../domain/fechas.js';
import { interpretarMonto } from '../domain/money.js';
import { categorizar } from './categorizacion.js';
import { hashTexto } from './ingesta.js';

const columnas = {
  debito: /\b(debito|cargo|salida)s?\b/,
  credito: /\b(credito|abono|entrada)s?\b/,
  fecha: /\b(fecha|date)\b/,
  descripcion: /\b(descripcion|concepto|comercio|detalle)\b/,
  referencia: /\b(referencia|documento)\b/,
  monto: /\b(valor|monto|importe)\b/,
};

export function detectarColumnas(encabezados) {
  const tipos = encabezados.map((campo) => {
    const clave = campo.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return Object.keys(columnas).find((tipo) => columnas[tipo].test(clave));
  });
  return Object.fromEntries(Object.keys(columnas).map((tipo) => [tipo, tipos.indexOf(tipo)]));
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

export function parsearCsv(texto) {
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
    const inicio = registros.findIndex((fila) => {
      if (fila.length < 2) return false;
      const { fecha, descripcion, monto, debito, credito } = detectarColumnas(fila);
      return [fecha, descripcion, monto, debito, credito].filter((i) => i >= 0).length >= 2;
    });
    if (inicio < 0) continue;
    const encabezados = registros[inicio].map((s) => s.trim());
    const filas = registros.slice(inicio + 1);
    const puntos = encabezados.length * (1 + filas.filter((f) => f.length === encabezados.length).length);
    if (!mejor || puntos > mejor.puntos) mejor = { puntos, resultado: { delimitador, encabezados, filas } };
  }
  if (!mejor && error) throw error;
  return mejor?.resultado ?? { delimitador: ';', encabezados: [], filas: [] };
}

const meses = 'ene jan|feb|mar|abr apr|may|jun|jul|ago aug|sep sept|oct|nov|dic dec'
  .split('|')
  .map((mes) => mes.split(' '));

export function normalizarFechaCsv(valor) {
  const texto = String(valor ?? '')
    .trim()
    .toLowerCase();
  const iso = /^(\d{4})([-/]?)(\d{2})\2(\d{2})$/.exec(texto);
  let anio, mes, dia;
  if (iso) [, anio, , mes, dia] = iso;
  else {
    const local = /^(\d{1,2})([ /-])(\d{1,2}|[a-z]{3,4})\2(\d{4})$/.exec(texto);
    if (!local) return null;
    [, dia, , mes, anio] = local;
    if (/[a-z]/.test(mes)) mes = meses.findIndex((alias) => alias.includes(mes)) + 1;
  }
  return esDiaValido(Number(anio), Number(mes), Number(dia))
    ? `${anio}-${String(mes).padStart(2, '0')}-${dia.padStart(2, '0')}`
    : null;
}

export function normalizarMontoCsv(valor) {
  let texto = String(valor ?? '').trim();
  const negativo = texto.startsWith('-') || texto.endsWith('-') || texto.startsWith('(');
  if (texto.startsWith('(') && texto.endsWith(')')) texto = texto.slice(1, -1);
  else if (/^[+-]/.test(texto)) texto = texto.slice(1);
  else if (texto.endsWith('-')) texto = texto.slice(0, -1);
  texto = texto
    .trim()
    .replace(/^(?:COP\s*)?\$?\s*/i, '')
    .replace(/\s*COP$/i, '');
  if (
    !/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?)$/.test(texto)
  )
    return null;
  const monto = interpretarMonto(texto);
  return Number.isSafeInteger(monto) ? (negativo ? -monto : monto) : null;
}

function montoFila(fila, c) {
  if (fila[c.monto]?.trim()) return normalizarMontoCsv(fila[c.monto]);
  const lado = (i) => (fila[i]?.trim() ? normalizarMontoCsv(fila[i]) : 0);
  const debito = lado(c.debito);
  const credito = lado(c.credito);
  if (debito == null || credito == null || (debito && credito)) return null;
  return Math.abs(credito) - Math.abs(debito);
}

function yaExiste(fila, existentes, accountId, tarjetaId) {
  return existentes.some(
    (t) =>
      t.estado !== 'descartado' &&
      t.type === fila.type &&
      t.amount === fila.amount &&
      (accountId == null || t.accountId == null || accountId === t.accountId) &&
      (tarjetaId == null || t.tarjetaId == null || tarjetaId === t.tarjetaId) &&
      Math.abs(diasEntre(t.date, fila.fecha)) <= 1,
  );
}

export function analizarExtractoCsv(
  texto,
  datos,
  { accountId = null, tarjetaId = null, diccionario = {}, invertirSigno = false } = {},
) {
  const { encabezados, filas: registros } = parsearCsv(texto);
  const c = detectarColumnas(encabezados);
  if (c.fecha < 0 || (c.monto < 0 && c.debito < 0 && c.credito < 0))
    throw new Error('El extracto requiere encabezados de fecha y valor, débito o crédito');
  const filas = [];
  let duplicados = 0;
  for (const registro of registros) {
    const fecha = normalizarFechaCsv(registro[c.fecha]);
    const monto = montoFila(registro, c);
    if (!fecha || !monto || registro.length !== encabezados.length) continue;
    const descripcion = registro[c.descripcion]?.trim() ?? '';
    const type = (invertirSigno ? -monto : monto) < 0 ? 'expense' : 'income';
    const { categoria } = categorizar(descripcion, type, datos.reglas ?? [], diccionario);
    const fila = {
      fecha,
      descripcion,
      amount: Math.abs(monto),
      type,
      category: categoria,
      hashLinea: hashTexto(JSON.stringify(registro)),
    };
    const duplicado = yaExiste(fila, datos.transactions ?? [], accountId, tarjetaId);
    if (duplicado) duplicados++;
    filas.push({ ...fila, duplicado });
  }
  return {
    total: registros.length,
    nuevos: filas.length - duplicados,
    duplicados,
    omitidas: registros.length - filas.length,
    filas,
  };
}

export function importarFilasCsv(
  filas,
  datos,
  { accountId = null, tarjetaId = null, estado = 'confirmado', nuevoId },
) {
  const nuevos = [];
  for (const f of filas) {
    if (f.duplicado || f.seleccionada === false || yaExiste(f, datos.transactions, accountId, tarjetaId))
      continue;
    nuevos.push({
      id: nuevoId(),
      date: f.fecha,
      amount: f.amount,
      type: f.type,
      category: f.category,
      comercio: f.descripcion,
      origen: 'importacion',
      estado,
      accountId,
      tarjetaId,
      note: '',
      method: tarjetaId ? 'Crédito' : '',
      fuentes: [{ fuente: 'csv', hash: f.hashLinea }],
    });
  }
  for (const movimiento of nuevos) datos.transactions.push(movimiento);
  return { importados: nuevos.length, omitidos: filas.length - nuevos.length };
}
