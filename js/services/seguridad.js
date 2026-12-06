export const ITERACIONES_PIN = 310000;
export const ITERACIONES_PIN_LEGADO = 200000;

const aBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const deBase64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
export const aBase64Url = (bytes) =>
  aBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const deBase64Url = (str) => deBase64(str.replaceAll('-', '+').replaceAll('_', '/'));

export function igualTiempoConstante(a, b) {
  const texto = typeof a === 'string';
  if (texto ? typeof b !== 'string' : !(a instanceof Uint8Array && b instanceof Uint8Array)) return false;
  let diferencia = Number(a.length !== b.length);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diferencia |= texto ? a.charCodeAt(i) ^ b.charCodeAt(i) : a[i] ^ b[i];
  }
  return diferencia === 0;
}

export async function hashPin(pin, salBase64 = null, iteraciones = ITERACIONES_PIN) {
  const sal = salBase64 === null ? crypto.getRandomValues(new Uint8Array(16)) : deBase64(salBase64);
  const clave = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: sal, iterations: iteraciones, hash: 'SHA-256' },
    clave,
    256,
  );
  return { hash: aBase64(bits), sal: aBase64(sal), iteraciones };
}

export async function verificarPin(pin, settings) {
  if (!settings?.pinHash || !settings.pinSal) return false;
  try {
    const { hash } = await hashPin(pin, settings.pinSal, settings.pinIteraciones ?? ITERACIONES_PIN_LEGADO);
    return igualTiempoConstante(hash, settings.pinHash);
  } catch {
    return false;
  }
}

export function calcularEsperaBloqueo(intentosFallidos) {
  if (intentosFallidos >= 6) return 300_000;
  return [0, 0, 0, 15_000, 30_000, 60_000][intentosFallidos] ?? 0;
}

export function registrarIntentoFallido(settings, ahoraMs = Date.now()) {
  const intentos = (settings.pinIntentos || 0) + 1;
  settings.pinIntentos = intentos;
  const esperaMs = calcularEsperaBloqueo(intentos);
  if (esperaMs > 0) settings.pinBloqueoHasta = ahoraMs + esperaMs;
  return { intentos, esperaMs, bloqueoHasta: settings.pinBloqueoHasta ?? 0 };
}

export function limpiarIntentos(settings) {
  settings.pinIntentos = 0;
  delete settings.pinBloqueoHasta;
}

export const tiempoRestanteBloqueo = (settings, ahoraMs = Date.now()) =>
  Math.max(0, (settings.pinBloqueoHasta || 0) - ahoraMs);
export const tieneBloqueoActivo = (settings) =>
  Boolean(settings?.pinHash || settings?.biometria?.credentialId);

export async function soportaBiometria(win = globalThis) {
  try {
    return (
      win.isSecureContext !== false &&
      typeof win.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable === 'function' &&
      (await win.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) === true
    );
  } catch {
    return false;
  }
}

async function solicitarCredencial(nav, metodo, publicKey) {
  try {
    const cred = await nav.credentials[metodo]({ publicKey });
    if (!cred) throw new Error('No se recibió una credencial biométrica');
    return cred;
  } catch (error) {
    if (['AbortError', 'NotAllowedError'].includes(error.name))
      throw new Error('Solicitud biométrica cancelada o no autorizada', { cause: error });
    throw error;
  }
}

export async function registrarBiometria({
  nombreUsuario = 'Usuario',
  rpName = 'Finanzas Tracker',
  rpId,
  nav = globalThis.navigator,
  win = globalThis,
} = {}) {
  const azar = win.crypto ?? crypto;
  const cred = await solicitarCredencial(nav, 'create', {
    challenge: azar.getRandomValues(new Uint8Array(32)),
    rp: { name: rpName, ...(rpId ? { id: rpId } : {}) },
    user: { id: azar.getRandomValues(new Uint8Array(16)), name: nombreUsuario, displayName: nombreUsuario },
    pubKeyCredParams: [
      { alg: -7, type: 'public-key' },
      { alg: -257, type: 'public-key' },
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    },
    timeout: 60000,
    attestation: 'none',
  });
  if (!cred.rawId?.byteLength) throw new Error('La credencial biométrica no tiene identificador');
  return {
    credentialId: aBase64Url(cred.rawId),
    creadoEn: new Date().toISOString(),
    transports: cred.response?.getTransports?.() ?? ['internal'],
  };
}

export async function verificarBiometria(biometria, { nav = globalThis.navigator, win = globalThis } = {}) {
  if (!biometria?.credentialId) throw new Error('No hay credencial biométrica registrada');
  const challenge = (win.crypto ?? crypto).getRandomValues(new Uint8Array(32));
  const retoB64Url = aBase64Url(challenge);
  const cred = await solicitarCredencial(nav, 'get', {
    challenge,
    allowCredentials: [
      {
        id: deBase64Url(biometria.credentialId),
        type: 'public-key',
        transports: biometria.transports ?? ['internal'],
      },
    ],
    userVerification: 'required',
    timeout: 60000,
  });
  let cliente;
  try {
    cliente = JSON.parse(new TextDecoder().decode(cred.response?.clientDataJSON));
  } catch {
    throw new Error('Datos de cliente biométrico inválidos');
  }
  if (cliente?.type !== 'webauthn.get') throw new Error('Tipo de respuesta biométrica incorrecto');
  if (!igualTiempoConstante(retoB64Url, cliente.challenge)) throw new Error('El reto biométrico no coincide');
  const origen = win.location?.origin;
  if (origen && origen !== 'null' && cliente.origin !== origen)
    throw new Error('El origen biométrico no coincide');
  return true;
}

export function crearControlBloqueo({
  doc = globalThis.document,
  win = globalThis,
  minutosInactividad = 5,
  segundosGraciaOculto = 15,
  bloquearAlOcultar = true,
  estaActivo = () => true,
  alBloquear,
}) {
  let detenido = false;
  let timer;
  let ocultoDesde = null;
  const actividad = ['pointerdown', 'keydown', 'touchstart'];

  function bloquear(motivo) {
    win.clearTimeout(timer);
    ocultoDesde = null;
    if (!detenido && estaActivo()) alBloquear(motivo);
  }
  function reiniciar() {
    win.clearTimeout(timer);
    if (!detenido && minutosInactividad > 0 && estaActivo())
      timer = win.setTimeout(() => bloquear('inactividad'), minutosInactividad * 60000);
  }
  function visibilidad() {
    if (doc.hidden) {
      ocultoDesde ??= Date.now();
    } else {
      const vencido = ocultoDesde !== null && Date.now() - ocultoDesde >= segundosGraciaOculto * 1000;
      ocultoDesde = null;
      if (bloquearAlOcultar && vencido) bloquear('segundo_plano');
    }
  }
  doc.addEventListener('visibilitychange', visibilidad);
  for (const evento of actividad) doc.addEventListener(evento, reiniciar);
  reiniciar();
  return {
    detener() {
      detenido = true;
      win.clearTimeout(timer);
      doc.removeEventListener('visibilitychange', visibilidad);
      for (const evento of actividad) doc.removeEventListener(evento, reiniciar);
    },
    reiniciar,
    bloquearAhora: () => bloquear('manual'),
  };
}
