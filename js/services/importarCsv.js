import { diasEntre, esDiaValido } from '../domain/fechas.js';
import { interpretarMonto } from '../domain/money.js';
import { categorizar } from './categorizacion.js';
import { comerciosParecidos } from './deduplicacion.js';
import { tipoCanonico } from '../domain/movimientos.js';
import { hashTexto } from './ingesta.js';

const columnas = {
  debito: /\b(debito|cargo|salida)s?\b/,
  credito: /\b(credito|abono|entrada)s?\b/,
  fecha: /\b(fecha|date)\b/,
  descripcion: /\b(descripcion|concepto|comercio|detalle)\b/,
  referencia: /\b(referencia|documento|dcto|comprobante|cus|autorizacion|nro_?doc)\b/,
  tipo: /\b(tipo|clase|naturaleza)\b/,
  categoria: /\b(categoria|rubro)\b/,
  nota: /\b(nota|observacion|observaciones|comentario)\b/,
  monto: /\b(valor|monto|importe)\b/,
};

export function plantillaCsvMovimientos() {
  return [
    'fecha,tipo,monto,comercio,categoria,referencia,nota',
    '2026-01-05,gasto,25000,Panadería,Alimentación,123456,Compra de pan',
    '2026-01-15,ingreso,900000,Empresa,Salario,987654,Primera quincena',
  ].join('\r\n');
}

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
      mejor = { puntos, resultado: { delimitador, encabezados, filas, ...(periodo && { periodo }) } };
    }
  }
  if (!mejor && error) throw error;
  return mejor?.resultado ?? { delimitador: ';', encabezados: [], filas: [] };
}

const meses = 'ene jan|feb|mar|abr apr|may|jun|jul|ago aug|sep sept|oct|nov|dic dec'
  .split('|')
  .map((mes) => mes.split(' '));

export function normalizarFechaCsv(valor, contextoPeriodo) {
  const texto = String(valor ?? '')
    .trim()
    .toLowerCase();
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
    .replace(/\s*COP$/i, '')
    .replace(/^\./, '0.');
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

export function buscarCoincidenciaExistente(fila, existentes, { accountId, tarjetaId } = {}) {
  const vigentes = existentes.filter((t) => t.estado !== 'descartado' && Math.abs(t.amount) === fila.amount);
  const ref = extraerReferencia(fila.referencia);
  if (ref) {
    const existente = vigentes.find((t) =>
      [t.referenciaBanco, referenciaEmbebida(t.comercio), referenciaEmbebida(t.note)].some(
        (valor) => extraerReferencia(valor) === ref,
      ),
    );
    if (existente) return { existente, motivo: 'Misma referencia' };
  }
  for (const t of vigentes) {
    if (t.amount !== fila.amount || (tarjetaId != null && t.tarjetaId != null && tarjetaId !== t.tarjetaId))
      continue;
    if (t.type === 'transferencia' && fila.type !== t.type) {
      if (
        accountId == null ||
        !(
          (fila.type === 'income' && t.cuentaDestinoId === accountId) ||
          (fila.type === 'expense' && t.accountId === accountId)
        )
      )
        continue;
    } else if (
      t.type !== fila.type ||
      (accountId != null && t.accountId != null && t.accountId !== accountId)
    )
      continue;
    const dias = Math.abs(diasEntre(t.date, fila.fecha));
    if (
      dias <= 1 ||
      (dias <= 3 &&
        fila.descripcion?.trim() &&
        t.comercio?.trim() &&
        comerciosParecidos(fila.descripcion, t.comercio))
    ) {
      return {
        existente: t,
        motivo: (t.origen === 'gmail' ? 'Coincide con correo del ' : 'Ya existe el ') + t.date,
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

export function analizarExtractoCsv(
  texto,
  datos,
  { accountId = null, tarjetaId = null, diccionario = {}, invertirSigno = false } = {},
) {
  const { encabezados, filas: registros, periodo = null } = parsearCsv(texto);
  const c = detectarColumnas(encabezados);
  if (c.fecha < 0 || (c.monto < 0 && c.debito < 0 && c.credito < 0))
    throw new Error('El extracto requiere encabezados de fecha y valor, débito o crédito');
  const filas = [];
  let duplicados = 0;
  for (const registro of registros) {
    const fecha = normalizarFechaCsv(registro[c.fecha], periodo);
    const monto = montoFila(registro, c);
    if (!fecha || !monto || registro.length !== encabezados.length) continue;
    const descripcion = registro[c.descripcion]?.trim() ?? '';
    const type =
      tiposExportados.get(registro[c.tipo]?.trim().toLowerCase()) ??
      ((invertirSigno ? -monto : monto) < 0 ? 'expense' : 'income');
    const fila = {
      fecha,
      descripcion,
      amount: Math.abs(monto),
      type,
      category:
        registro[c.categoria]?.trim() ||
        categorizar(descripcion, type, datos.reglas ?? [], diccionario).categoria,
      referencia:
        extraerReferencia(registro[c.referencia]) ?? extraerReferencia(referenciaEmbebida(descripcion)),
      nota: registro[c.nota]?.trim() ?? '',
      hashLinea: hashTexto(JSON.stringify(registro)),
    };
    const cruce = buscarCoincidenciaExistente(fila, datos.transactions ?? [], { accountId, tarjetaId });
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
    const resultado = analizarExtractoCsv(texto, { ...datos, transactions }, opciones);
    resumen.archivos.push({ nombre, ...resultado });
    for (const clave of ['total', 'nuevos', 'duplicados', 'omitidas']) resumen[clave] += resultado[clave];
    for (const f of resultado.filas) {
      resumen.filas.push(f);
      if (!f.duplicado)
        transactions.push({
          date: f.fecha,
          amount: f.amount,
          type: f.type,
          comercio: f.descripcion,
          referenciaBanco: f.referencia,
          note: f.nota,
        });
    }
  }
  return resumen;
}

export function importarFilasCsv(
  filas,
  datos,
  { accountId = null, tarjetaId = null, estado = 'confirmado', nuevoId },
) {
  const nuevos = [];
  for (const f of filas) {
    if (f.duplicado && f.referencia && !(f.forzar === true && f.seleccionada !== false)) {
      const existente =
        f.duplicadoDe != null
          ? datos.transactions.find((t) => t.id === f.duplicadoDe && t.estado !== 'descartado')
          : buscarCoincidenciaExistente(f, nuevos, { accountId, tarjetaId })?.existente;
      if (existente) {
        existente.referenciaBanco ??= f.referencia;
        existente.fuentes ??= [];
        if (!existente.fuentes.some((s) => s.fuente === 'csv' && s.hash === f.hashLinea))
          existente.fuentes.push({ fuente: 'csv', hash: f.hashLinea });
      }
    }
    if (
      f.seleccionada === false ||
      (f.forzar !== true &&
        (f.duplicado || buscarCoincidenciaExistente(f, datos.transactions, { accountId, tarjetaId })))
    )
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
      note: f.nota ?? '',
      referenciaBanco: f.referencia ?? null,
      method: tarjetaId ? 'Crédito' : '',
      fuentes: [{ fuente: 'csv', hash: f.hashLinea }],
    });
  }
  for (const movimiento of nuevos) datos.transactions.push(movimiento);
  return { importados: nuevos.length, omitidos: filas.length - nuevos.length };
}
