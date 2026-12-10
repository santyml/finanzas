/**
 * Deduplicación de movimientos ingeridos.
 *
 * La misma compra puede llegar por el correo del banco y también pegarse a mano, pero dos compras
 * iguales de una misma fuente son compras distintas. Por eso solo se fusionan mensajes de fuentes
 * diferentes.
 */

import { diasEntre, instanteBogota } from '../domain/fechas.js';
import { normalizarComercio } from '../domain/categorias.js';

const VENTANA_MS = 10 * 60 * 1000;

/** Huella estable para consultas y exportes; la decisión real la toma `esMismoMovimiento`. */
export function huella(m) {
  if (m.referenciaBanco) return `ref|${m.referenciaBanco}`;
  return [m.type, m.amount, m.ultimos4 ?? '', normalizarComercio(m.comercio), m.date].join('|');
}

/** Distancia de edición, para tolerar comercios escritos distinto entre un mensaje y otro. */
function distancia(a, b) {
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    for (let j = 1; j <= b.length; j++) {
      actual[j] = Math.min(previa[j] + 1, actual[j - 1] + 1, previa[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previa = actual;
  }
  return previa[b.length];
}

/** Comercios equivalentes: vacío en alguno, contención, o al menos 80 % de similitud. */
export function comerciosParecidos(a, b) {
  const x = normalizarComercio(a);
  const y = normalizarComercio(b);
  if (!x || !y || x === y || x.includes(y) || y.includes(x)) return true;
  return 1 - distancia(x, y) / Math.max(x.length, y.length) >= 0.8;
}

/**
 * Fechas compatibles cuando falta la hora: ±1 día (el banco puede registrar al día siguiente lo
 * que el correo avisó cerca de la medianoche), o ±3 días si ambos comercios existen y se parecen.
 * Es la misma tolerancia que usa el importador de extractos.
 */
export function fechasCercanas(fechaA, fechaB, comercioA, comercioB) {
  const dias = Math.abs(diasEntre(String(fechaA).slice(0, 10), String(fechaB).slice(0, 10)));
  if (!Number.isFinite(dias)) return false;
  return (
    dias <= 1 ||
    (dias <= 3 &&
      !!String(comercioA ?? '').trim() &&
      !!String(comercioB ?? '').trim() &&
      comerciosParecidos(comercioA, comercioB))
  );
}

/**
 * Completa un movimiento existente con los datos que trae otra fuente del mismo evento (correo,
 * extracto o registro ingerido al conciliar). Nunca pisa lo que ya tiene; agrega las fuentes
 * que falten.
 * @returns {object} el existente
 */
export function completarDesdeFuente(existente, nuevo, { precisarTipo = false } = {}) {
  for (const campo of ['hora', 'ultimos4', 'tipoMensaje', 'referenciaBanco', 'cuotaInfo']) {
    if (nuevo[campo] != null) existente[campo] ??= nuevo[campo];
  }
  if (nuevo.esCuota && !existente.esCuota) existente.esCuota = true;
  if (!existente.comercio && nuevo.comercio) existente.comercio = nuevo.comercio;
  // Un registro "sin cuenta" toma la cuenta o tarjeta del banco: si no, ni el saldo ni la deuda se mueven.
  if (!existente.accountId && !existente.tarjetaId && (nuevo.accountId || nuevo.tarjetaId)) {
    for (const campo of ['accountId', 'tarjetaId', 'cuentaDestinoId', 'method'])
      if (nuevo[campo] != null) existente[campo] = nuevo[campo];
  }
  // Un pago de tarjeta visto primero en el extracto de la tarjeta no sabía de qué cuenta salió:
  // el débito de la cuenta se lo dice (sigue por revisar hasta que el usuario lo confirme).
  if (existente.type === 'pago_tarjeta' && !existente.accountId && nuevo.accountId && !nuevo.tarjetaId)
    existente.accountId = nuevo.accountId;
  // El extracto de la cuenta ve un pago de tarjeta o un retiro como un débito más; el correo sabe
  // qué es. Si el existente solo vino del banco (nadie lo clasificó a mano), toma el tipo preciso
  // para que la deuda baje o el efectivo suba, y deje de contarse como gasto.
  const precisos = ['pago_tarjeta', 'transferencia'];
  // `precisarTipo`: el usuario dijo que son el mismo (Conciliar); entonces lo que sabe el banco
  // también corrige un registro manual.
  const delBanco = precisarTipo || (existente.origen !== 'manual' && (existente.fuentes ?? []).length > 0);
  if (
    delBanco &&
    ['expense', 'income'].includes(existente.type) &&
    precisos.includes(nuevo.type) &&
    (existente.accountId == null || nuevo.accountId == null || existente.accountId === nuevo.accountId)
  ) {
    const destino = nuevo.type === 'pago_tarjeta' ? 'tarjetaId' : 'cuentaDestinoId';
    if (nuevo[destino]) {
      existente.type = nuevo.type;
      existente[destino] = nuevo[destino];
      existente.accountId ??= nuevo.accountId ?? null;
      existente.category = '';
    }
  }
  existente.fuentes ??= [];
  for (const f of nuevo.fuentes ?? []) {
    const repetida = existente.fuentes.some(
      (e) => e.fuente === f.fuente && (e.rowId ?? e.hash) === (f.rowId ?? f.hash),
    );
    if (!repetida) existente.fuentes.push(f);
  }
  return existente;
}

/**
 * ¿El texto del débito dice que es un pago de tarjeta de crédito? ("PAGO TARJETA VISA", "ABONO TC").
 * No basta "tarjeta": "RECARGA DE TARJETA CIVICA" o "MANEJO TARJETA DEB" son otros cargos.
 */
export function esTextoDePagoTarjeta(t) {
  const texto = [t.comercio, t.descripcion, t.note].filter(Boolean).join(' ');
  const s = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (/\bDEB(ITO)?\b/.test(s)) return false;
  return (
    /\b(PAGO|PAG|ABONO|PG)\b.*\b(TARJ\w*|TC|T\.C\.?|CREDITO|VISA|MASTER\w*|AMEX|DINERS)\b/.test(s) ||
    /\b(TC|VISA|MASTERCARD|AMEX)\b.*\b(PAGO|ABONO)\b/.test(s)
  );
}

/**
 * ¿Describen el mismo evento dos movimientos de tipos que pueden diferir según la fuente? El
 * extracto de la cuenta ve un retiro o un pago de tarjeta como débito; el correo los reconoce como
 * traslado o pago. Es simétrica: la usan el correo y el importador de extractos.
 * @returns {'igual'|'cruzado'|null} 'cruzado' cuando el tipo difiere pero la cuenta lo confirma
 */
export function tiposCompatibles(a, b) {
  // Una compra con tarjeta de crédito y un débito de cuenta nunca son el mismo cargo.
  // Un pago de tarjeta sin cuenta conocida (extracto de la tarjeta) no es "solo tarjeta": salió de
  // alguna cuenta.
  const soloTarjeta = (x) => !!x.tarjetaId && !x.accountId && x.type !== 'pago_tarjeta';
  const soloCuenta = (x) => !!x.accountId && !x.tarjetaId;
  if ((soloTarjeta(a) && soloCuenta(b)) || (soloCuenta(a) && soloTarjeta(b))) return null;
  // Dos tarjetas distintas nunca comparten un cargo.
  if (a.tarjetaId && b.tarjetaId && a.tarjetaId !== b.tarjetaId) return null;
  if (a.type === b.type)
    return a.accountId == null || b.accountId == null || a.accountId === b.accountId ? 'igual' : null;
  const cruce = (t, o) => {
    if (t.type === 'transferencia')
      return (
        (o.type === 'expense' && o.accountId != null && t.accountId === o.accountId) ||
        (o.type === 'income' && o.accountId != null && t.cuentaDestinoId === o.accountId)
      );
    if (t.type === 'pago_tarjeta')
      // En el extracto de la cuenta el pago sale como débito; en el de la tarjeta, como abono.
      return (
        (o.type === 'expense' && o.accountId != null && t.accountId === o.accountId) ||
        // Pago visto en el extracto de la tarjeta (sin cuenta) frente al débito que el banco
        // registró en la cuenta: el mismo pago. Solo contra un débito que vino del banco; uno
        // anotado a mano lo decide el usuario en Conciliar.
        (o.type === 'expense' &&
          o.accountId != null &&
          t.accountId == null &&
          !o.tarjetaId &&
          o.origen !== 'manual' &&
          (o.fuentes ?? []).length > 0 &&
          // Y solo si el débito dice que es un pago de tarjeta: otro débito del mismo monto (el
          // arriendo a un tercero) no se convierte en pago de tarjeta.
          esTextoDePagoTarjeta(o)) ||
        ((o.type === 'income' || o.type === 'pago_tarjeta') &&
          o.tarjetaId != null &&
          t.tarjetaId === o.tarjetaId)
      );
    // El cobro de un CDT entra a la cuenta: el extracto lo ve como un abono.
    if (t.type === 'withdraw_in' && t.cobroCdtId)
      return o.type === 'income' && o.accountId != null && t.accountId === o.accountId;
    // Un abono a deuda sale de la cuenta: el extracto lo ve como un débito más.
    if (t.type === 'pago_deuda')
      return o.type === 'expense' && o.accountId != null && t.accountId === o.accountId && !o.tarjetaId;
    return false;
  };
  return cruce(a, b) || cruce(b, a) ? 'cruzado' : null;
}

/** ¿Son el mismo movimiento bancario? Ver reglas al inicio del archivo. */
export function esMismoMovimiento(a, b) {
  // La misma referencia con otro monto es otro movimiento (otro banco puede repetir el número).
  if (a.referenciaBanco && b.referenciaBanco)
    return (
      a.referenciaBanco === b.referenciaBanco &&
      (a.montoIngerido ?? a.amount) === (b.montoIngerido ?? b.amount) &&
      !!tiposCompatibles(a, b)
    );
  // Tras dividir un movimiento, sigue valiendo el monto que informó el banco.
  const tipos = tiposCompatibles(a, b);
  if (!tipos || (a.montoIngerido ?? a.amount) !== (b.montoIngerido ?? b.amount)) return false;
  if (a.ultimos4 && b.ultimos4 && a.ultimos4 !== b.ultimos4) return false;
  // Tipos cruzados: el texto del extracto ("RETIRO CAJERO …") no se parece al del correo; manda la
  // cuenta, el monto y una fecha a ±1 día, la misma regla del importador.
  if (tipos === 'cruzado')
    return Math.abs(diasEntre(String(a.date).slice(0, 10), String(b.date).slice(0, 10))) <= 1;
  const ta = instanteBogota(a.date, a.hora);
  const tb = instanteBogota(b.date, b.hora);
  // Sin hora en alguno de los dos, la misma tolerancia de fechas que el importador de extractos.
  const cerca =
    a.hora && b.hora
      ? Math.abs(ta - tb) <= VENTANA_MS
      : fechasCercanas(a.date, b.date, a.comercio, b.comercio);
  return cerca && comerciosParecidos(a.comercio, b.comercio);
}

/**
 * Busca el movimiento existente con el que fusionar el nuevo.
 * Se descartan los que ya tienen un mensaje de esa fuente.
 * @param {object} nuevo candidato
 * @param {string} fuente 'gmail' | 'manual'
 * @param {object[]} existentes
 * @returns {object|null}
 */
export function buscarDuplicado(nuevo, fuente, existentes) {
  for (const t of existentes) {
    // Sin fuentes: es manual o una parte dividida; lo manual se ofrece en Conciliación. Un cargo
    // del extracto que el usuario descartó sí cuenta: el correo se une a él y sigue descartado.
    // Un rechazo (o lo descartado de otra fuente) no es la compra aprobada.
    if (!t.fuentes?.length) continue;
    if (
      t.estado === 'descartado' &&
      (t.tipoMensaje === 'rechazo' || !t.fuentes.some((f) => f.fuente === 'csv'))
    )
      continue;
    if (t.fuentes.some((f) => f.fuente === fuente)) continue;
    if (esMismoMovimiento(nuevo, t)) return t;
  }
  return null;
}
