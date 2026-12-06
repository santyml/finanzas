/**
 * Respaldo cifrado en la nube: Google Drive a través del mismo Apps Script de la ingesta.
 * La copia se cifra en el navegador (AES-GCM, ver backup.js) antes de salir: el script y Drive
 * solo reciben el paquete `finanzas-cifrado-v1`; la clave nunca viaja.
 */

import { cifrar, descifrar, estaCifrado, exportable, validarCopia } from './backup.js';
import { ErrorSync, urlValida } from './sync.js';

const MAX_RESPALDO = 4 * 1024 * 1024;
const MENSAJE_GRANDE = 'La copia supera 4 MB y el script no la acepta';

const MENSAJES = {
  unauthorized: 'Token incorrecto o rotado',
  rate_limited: 'Demasiadas consultas; intenta en un minuto',
  bad_request: 'El script rechazó el respaldo (¿Code.gs desactualizado o copia sin cifrar?)',
  drive_unavailable: 'El script no tiene acceso a Google Drive; vuelve a ejecutar instalar()',
  internal: 'Error interno del script',
};

function validarConexion(url, token) {
  if (!urlValida(url))
    throw new ErrorSync('url_invalida', false, 'La URL debe ser de script.google.com con HTTPS');
  if (typeof token !== 'string' || token.length < 32)
    throw new ErrorSync('token_invalido', false, 'El token debe tener al menos 32 caracteres');
}

function validarClave(clave) {
  if (typeof clave !== 'string' || clave.length < 8)
    throw new ErrorSync('clave_invalida', false, 'La clave debe tener al menos 8 caracteres');
}

/** Un POST al script; devuelve el JSON con `ok: true` o lanza ErrorSync. */
async function llamar({ url, token, fetchImpl, timeoutMs = 30000 }, params) {
  if (typeof fetchImpl !== 'function') throw new ErrorSync('red', true, 'No hay conexión disponible');
  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      // text/plain evita el preflight de CORS, que Apps Script no responde.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...params, token }),
      redirect: 'follow',
      signal: ctl.signal,
    });
  } catch (err) {
    throw new ErrorSync(
      err?.name === 'AbortError' ? 'timeout' : 'red',
      true,
      'No se pudo conectar con el script',
    );
  } finally {
    clearTimeout(reloj);
  }
  if (res.status === 429 || res.status >= 500)
    throw new ErrorSync('servidor', true, `El servidor respondió ${res.status}`);
  let json;
  try {
    json = JSON.parse(await res.text());
  } catch {
    throw new ErrorSync(
      'respuesta_html',
      false,
      'El script respondió una página, no datos. Revisa que el despliegue sea "Cualquier usuario".',
    );
  }
  if (!json || typeof json !== 'object')
    throw new ErrorSync('respuesta_invalida', false, 'Respuesta no válida');
  if (json.ok !== true) {
    const codigo = String(json.error ?? 'desconocido');
    throw new ErrorSync(
      codigo,
      codigo === 'internal' || codigo === 'rate_limited',
      MENSAJES[codigo] ?? `Error del script: ${codigo}`,
    );
  }
  return json;
}

/**
 * Cifra los datos con la clave del usuario y los sube como respaldo único (reemplaza el anterior;
 * el script conserva una copia de la versión previa).
 * @returns {Promise<{ok:true, updatedAt:string, bytes:number}>}
 */
export async function subirRespaldoNube({
  url,
  token,
  datos,
  clave,
  fetchImpl = globalThis.fetch,
  timeoutMs,
}) {
  validarConexion(url, token);
  validarClave(clave);
  const limpio = exportable(datos);
  // AES-GCM añade 16 bytes y base64 crece 4/3: se descarta antes de gastar en cifrar.
  const estimado = Math.ceil(((new TextEncoder().encode(JSON.stringify(limpio)).length + 16) * 4) / 3) + 200;
  if (estimado > MAX_RESPALDO) throw new ErrorSync('muy_grande', false, MENSAJE_GRANDE);
  let cifrado;
  try {
    cifrado = await cifrar(limpio, clave);
  } catch (err) {
    throw new ErrorSync('cifrado_fallido', false, `No se pudo cifrar la copia: ${err.message}`);
  }
  if (JSON.stringify(cifrado).length > MAX_RESPALDO) throw new ErrorSync('muy_grande', false, MENSAJE_GRANDE);
  const res = await llamar({ url, token, fetchImpl, timeoutMs }, { action: 'backup_save', payload: cifrado });
  return { ok: true, updatedAt: res.updatedAt ?? null, bytes: Number(res.bytes) || 0 };
}

/**
 * Descarga y descifra el respaldo. Una clave incorrecta lanza "Clave incorrecta o archivo dañado".
 * @returns {Promise<{encontrado:boolean, datos:object|null, updatedAt:string|null}>}
 */
export async function descargarRespaldoNube({ url, token, clave, fetchImpl = globalThis.fetch, timeoutMs }) {
  validarConexion(url, token);
  validarClave(clave);
  const res = await llamar({ url, token, fetchImpl, timeoutMs }, { action: 'backup_load' });
  if (!res.found) return { encontrado: false, datos: null, updatedAt: null };
  if (!estaCifrado(res.payload))
    throw new ErrorSync('respuesta_invalida', false, 'El respaldo guardado no está cifrado o está dañado');
  const datos = validarCopia(await descifrar(res.payload, clave));
  return { encontrado: true, datos, updatedAt: res.updatedAt ?? null };
}

/**
 * Consulta si hay respaldo, cuándo se subió y cuánto pesa, sin descargarlo.
 * @returns {Promise<{encontrado:boolean, updatedAt:string|null, bytes:number}>}
 */
export async function estadoRespaldoNube({ url, token, fetchImpl = globalThis.fetch, timeoutMs }) {
  validarConexion(url, token);
  const res = await llamar({ url, token, fetchImpl, timeoutMs }, { action: 'backup_info' });
  return {
    encontrado: res.found === true,
    updatedAt: res.updatedAt ?? null,
    bytes: Number(res.bytes) || 0,
  };
}
