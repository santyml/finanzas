/** Exportación e importación de copias, con cifrado opcional AES-GCM y PBKDF2. */

import { buscarCandidatoManual } from './conciliacion.js';
import { buscarDuplicado, completarDesdeFuente } from './deduplicacion.js';

const ITERACIONES = 310000;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Copia sin secretos: el token, la URL y la clave nunca salen en un export. */
export function exportable(datos) {
  const copia = structuredClone(datos);
  if (copia.settings?.ingesta) {
    delete copia.settings.ingesta.token;
    delete copia.settings.ingesta.url;
  }
  delete copia.settings?.pinHash;
  delete copia.settings?.pinSal;
  delete copia.settings?.pinIteraciones;
  delete copia.settings?.pinIntentos;
  delete copia.settings?.pinBloqueoHasta;
  delete copia.settings?.biometria;
  delete copia.settings?.nube?.clave;
  delete copia.settings?.apiKey;
  return copia;
}

/** Valida la forma mínima de una copia antes de reemplazar los datos. */
const CAMPOS_LISTA = [
  'accounts',
  'pockets',
  'transactions',
  'goals',
  'investments',
  'reports',
  'tarjetas',
  'ciclos',
  'comprasDiferidas',
  'deudas',
  'ingesta',
  'reglas',
  'reglasParser',
  'presupuestos',
  'gastosFijos',
  'plantillas',
  'prestamos',
  'log',
];

export function validarCopia(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj))
    throw new Error('La copia no tiene el formato esperado');
  for (const campo of CAMPOS_LISTA) {
    if (obj[campo] !== undefined && !Array.isArray(obj[campo]))
      throw new Error(`El campo ${campo} no es una lista`);
  }
  if (obj.settings !== undefined && !esObjetoPlano(obj.settings))
    throw new Error('El campo settings no es un objeto plano');
  if (obj.schemaVersion !== undefined && !Number.isInteger(obj.schemaVersion))
    throw new Error('schemaVersion inválido');
  // Un JSON cualquiera ({} o de otra app) no es un respaldo: reemplazaría todo por un libro vacío.
  const conocidos = [...CAMPOS_LISTA, 'settings', 'schemaVersion'];
  if (!conocidos.some((c) => obj[c] !== undefined))
    throw new Error('Este archivo no es un respaldo de la app: no tiene cuentas, movimientos ni ajustes');
  return obj;
}

function esObjetoPlano(val) {
  return (
    val !== null && typeof val === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(val))
  );
}

function sanitizarObjeto(val) {
  if (Array.isArray(val)) return val.map(sanitizarObjeto);
  if (val === null || typeof val !== 'object') return val;
  const limpio = {};
  for (const [clave, valor] of Object.entries(val)) {
    if (!['__proto__', 'constructor', 'prototype'].includes(clave)) limpio[clave] = sanitizarObjeto(valor);
  }
  return limpio;
}

/** Restaura el libro sin importar credenciales ni políticas de otro dispositivo. */
export function prepararRestauracion(datosActuales, copiaImportada, migrarFn) {
  const limpia = sanitizarObjeto(validarCopia(copiaImportada));
  const { datos: nuevos } = migrarFn(limpia);
  for (const r of nuevos.reports ?? []) delete r?.aiHtml;
  const settings = (nuevos.settings ??= {});
  const locales = datosActuales.settings ?? {};
  delete settings.apiKey;
  delete settings.nube?.clave;
  for (const clave of [
    'pinHash',
    'pinSal',
    'pinIteraciones',
    'pinIntentos',
    'pinBloqueoHasta',
    'biometria',
    'bloqueoAutoMin',
    'bloquearAlOcultar',
    'segundosGraciaOculto',
  ]) {
    delete settings[clave];
    if (Object.hasOwn(locales, clave)) settings[clave] = structuredClone(locales[clave]);
  }
  if (!esObjetoPlano(settings.ingesta)) settings.ingesta = {};
  for (const clave of ['url', 'token']) {
    delete settings.ingesta[clave];
    if (Object.hasOwn(locales.ingesta ?? {}, clave)) settings.ingesta[clave] = locales.ingesta[clave];
  }
  // Campos opcionales que la UI asume bien formados: si la copia los trae dañados, se descartan
  // (mejor perderlos que romper Análisis, la causación o el filtro de etiquetas).
  if (!Array.isArray(settings.alertasDescartadas)) settings.alertasDescartadas = [];
  for (const c of nuevos.comprasDiferidas ?? []) {
    if (c && Object.hasOwn(c, 'fechaCompra') && !FECHA_RE.test(c.fechaCompra)) delete c.fechaCompra;
  }
  for (const t of nuevos.transactions ?? []) {
    if (t && Object.hasOwn(t, 'etiquetas') && !Array.isArray(t.etiquetas)) delete t.etiquetas;
  }
  // Un cobro fijo con día o monto inválido rompería Inicio y el flujo de caja: queda pausado para
  // que el usuario lo corrija (no se borra).
  for (const f of nuevos.gastosFijos ?? []) {
    const dia = Number(f?.diaMes);
    if (f && (!Number.isInteger(dia) || dia < 1 || dia > 31 || !(Number(f.monto) > 0))) {
      f.diaMes = Number.isInteger(dia) ? Math.min(31, Math.max(1, dia)) : 1;
      f.activo = false;
    }
  }
  conservarSincronizados(nuevos, datosActuales);
  return nuevos;
}

/**
 * El servidor no reenvía lo que ya confirmó: los mensajes del banco sincronizados después de la
 * copia (y sus movimientos) se traen de los datos actuales, junto con el cursor de sincronización.
 * Si la copia ya tiene un registro propio equivalente, el movimiento traído queda por revisar.
 */
function conservarSincronizados(nuevos, actuales) {
  const enCopia = new Set((nuevos.ingesta ?? []).map((i) => i?.rowId));
  const idsCopia = new Set((nuevos.transactions ?? []).map((t) => t?.id));
  const traidos = [];
  for (const item of actuales.ingesta ?? []) {
    if (!item?.rowId || enCopia.has(item.rowId)) continue;
    const itemCopia = structuredClone(item);
    (nuevos.ingesta ??= []).push(itemCopia);
    const mov = (actuales.transactions ?? []).find((t) => t.id === item.movimientoId);
    if (mov && idsCopia.has(mov.id)) {
      // La copia ya tiene este movimiento, pero en una versión anterior: gana lo que el correo le
      // agregó después (cuotas, referencia, fuentes) y su plan de cuotas si la copia no lo tiene.
      const enLaCopia = nuevos.transactions.find((t) => t.id === mov.id);
      completarDesdeFuente(enLaCopia, mov);
      traerPlan(nuevos, actuales, mov.id, idsCopia, traidos);
      continue;
    }
    // El mismo cargo puede estar en la copia con otro id (importado del extracto): se le une.
    const yaEnCopia =
      mov && mov.estado !== 'descartado'
        ? buscarDuplicado(
            mov,
            'gmail',
            (nuevos.transactions ?? []).filter((t) => t.fuentes?.length),
          )
        : null;
    if (yaEnCopia) {
      completarDesdeFuente(yaEnCopia, mov);
      itemCopia.movimientoId = yaEnCopia.id;
      // Su plan de cuotas (y los intereses que causó) pasa al movimiento que conserva la copia.
      traerPlan(nuevos, actuales, mov.id, idsCopia, traidos, yaEnCopia.id);
      continue;
    }
    if (mov && !idsCopia.has(mov.id)) {
      const copia = structuredClone(mov);
      // Lo que el usuario ya descartó sigue descartado.
      const candidato =
        copia.estado === 'descartado' ? null : buscarCandidatoManual(copia, nuevos.transactions ?? []);
      if (candidato) {
        copia.estado = 'pendiente_revision';
        copia.conciliarCon = candidato.id;
      }
      traidos.push(copia);
      idsCopia.add(mov.id);
      // Con el movimiento vienen sus partes (si se dividió), su compra a cuotas y los intereses
      // que esta causó: sin ellos el gasto quedaría corto o la deuda sin plan.
      const partes = (actuales.transactions ?? []).filter(
        (t) => t.divididoDe === mov.id && !idsCopia.has(t.id),
      );
      for (const t of partes) {
        traidos.push({ ...structuredClone(t), ...(candidato && { estado: 'pendiente_revision' }) });
        idsCopia.add(t.id);
      }
      const ids = new Set([mov.id, ...partes.map((t) => t.id)]);
      const idsDif = new Set((nuevos.comprasDiferidas ?? []).map((c) => c?.id));
      for (const c of actuales.comprasDiferidas ?? []) {
        if (!ids.has(c.movimientoId) || idsDif.has(c.id)) continue;
        (nuevos.comprasDiferidas ??= []).push(structuredClone(c));
        for (const t of actuales.transactions ?? [])
          if (t.diferidaId === c.id && !idsCopia.has(t.id)) {
            traidos.push(structuredClone(t));
            idsCopia.add(t.id);
          }
      }
    }
  }
  (nuevos.transactions ??= []).push(...traidos);
  // Las cuentas y tarjetas creadas después de la copia a las que pertenecen esos movimientos
  // vienen con ellos: si no, su dinero quedaría en el historial sin sumar a ningún saldo.
  for (const [lista, campos] of [
    ['accounts', ['accountId', 'cuentaDestinoId']],
    ['tarjetas', ['tarjetaId']],
  ]) {
    const ids = new Set((nuevos[lista] ?? []).map((x) => x?.id));
    for (const t of traidos)
      for (const c of campos) {
        const id = t[c];
        if (!id || ids.has(id)) continue;
        const original = (actuales[lista] ?? []).find((x) => x.id === id);
        if (original) {
          (nuevos[lista] ??= []).push(structuredClone(original));
          ids.add(id);
        }
      }
  }
  (nuevos.settings ??= {}).sync = unirSync(nuevos.settings.sync, actuales.settings?.sync);
}

/**
 * El cursor de sincronización más avanzado de los dos (un dispositivo recién instalado lo tiene en
 * blanco: tomar el suyo obligaría a releer todo), los acuses de ambos y la fecha más reciente.
 */
function unirSync(copia, actual) {
  if (!actual) return copia;
  if (!copia) return structuredClone(actual);
  // El cursor es opaco: manda el del dispositivo, salvo que esté en blanco o ambos sean números.
  const vacio = (c) => c == null || c === '';
  const cursor = vacio(actual.cursor)
    ? (copia.cursor ?? null)
    : /^\d+$/.test(String(actual.cursor)) && /^\d+$/.test(String(copia.cursor ?? ''))
      ? String(Math.max(Number(actual.cursor), Number(copia.cursor)))
      : actual.cursor;
  return {
    ...structuredClone(copia),
    ...structuredClone(actual),
    cursor,
    ackPendientes: [...new Set([...(copia.ackPendientes ?? []), ...(actual.ackPendientes ?? [])])],
    ultima: [copia.ultima, actual.ultima].filter(Boolean).sort().at(-1) ?? null,
  };
}

function b64(bytes) {
  const arr = new Uint8Array(bytes);
  let binario = '';
  const BLOQUE = 0x8000;
  for (let i = 0; i < arr.length; i += BLOQUE) {
    binario += String.fromCharCode(...arr.subarray(i, i + BLOQUE));
  }
  return btoa(binario);
}
const deB64 = (s) => {
  const binario = atob(s);
  const out = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) out[i] = binario.charCodeAt(i);
  return out;
};

async function derivarClave(clave, sal, iteraciones = ITERACIONES) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: sal, iterations: iteraciones, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Cifra un objeto con una clave escrita por el usuario. */
export async function cifrar(obj, clave) {
  if (!clave || clave.length < 8) throw new Error('La clave debe tener al menos 8 caracteres');
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const llave = await derivarClave(clave, sal);
  const cifrado = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    llave,
    new TextEncoder().encode(JSON.stringify(obj)),
  );
  return {
    formato: 'finanzas-cifrado-v1',
    iteraciones: ITERACIONES,
    sal: b64(sal),
    iv: b64(iv),
    datos: b64(cifrado),
  };
}

/** ¿Es un archivo cifrado por `cifrar`? */
export const estaCifrado = (obj) => obj?.formato === 'finanzas-cifrado-v1';

/** Descifra; una clave incorrecta produce un error comprensible. */
export async function descifrar(paquete, clave) {
  if (typeof clave !== 'string' || !clave)
    throw new Error('Esta copia está cifrada: escribe su clave en «Clave de la copia» y vuelve a restaurar');
  if (
    !estaCifrado(paquete) ||
    !['sal', 'iv', 'datos'].every(
      (campo) => typeof paquete[campo] === 'string' && paquete[campo].trim().length > 0,
    )
  )
    throw new Error('Formato incorrecto o archivo dañado');
  const { iteraciones = ITERACIONES } = paquete;
  if (!Number.isInteger(iteraciones) || iteraciones < 100000 || iteraciones > 1000000)
    throw new Error('Archivo dañado: iteraciones inválidas');
  try {
    const llave = await derivarClave(clave, deB64(paquete.sal), iteraciones);
    const plano = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deB64(paquete.iv) },
      llave,
      deB64(paquete.datos),
    );
    return JSON.parse(new TextDecoder().decode(plano));
  } catch {
    throw new Error('Clave incorrecta o archivo dañado');
  }
}

/** Trae el plan de cuotas de un movimiento (y los intereses que causó) si la copia no lo tiene. */
function traerPlan(nuevos, actuales, movimientoId, idsCopia, traidos, destinoId = movimientoId) {
  if ((nuevos.comprasDiferidas ?? []).some((c) => c.movimientoId === destinoId)) return;
  for (const c of actuales.comprasDiferidas ?? []) {
    if (c.movimientoId !== movimientoId) continue;
    (nuevos.comprasDiferidas ??= []).push({ ...structuredClone(c), movimientoId: destinoId });
    for (const t of actuales.transactions ?? [])
      if (t.diferidaId === c.id && !idsCopia.has(t.id)) {
        traidos.push(structuredClone(t));
        idsCopia.add(t.id);
      }
  }
}
