/**
 * Canal de ingesta: mensaje → parser → movimiento → deduplicación → categoría → estado.
 * Muta el objeto `datos` en memoria; el llamador guarda antes de confirmar al servidor.
 */

import { aEntero } from '../domain/money.js';
import { quitarDiferidasDe, montoDeCompra } from '../domain/causacion.js';
import { normalizarTexto } from '../parsers/bancolombia/comun.js';
import { aprender, categorizar } from './categorizacion.js';
import { buscarDuplicado, completarDesdeFuente } from './deduplicacion.js';
import { buscarCandidatoManual } from './conciliacion.js';
import { bancos as bancosOtros } from '../parsers/bancos/otros.js';

/** tipo del parser → cómo se registra. */
const MAPA_TIPOS = {
  compra_debito: { type: 'expense' },
  compra_credito: { type: 'expense', tarjeta: true },
  compra_diferida: { type: 'expense', tarjeta: true },
  pago_qr: { type: 'expense' },
  pago_servicio: { type: 'expense' },
  recarga: { type: 'expense' },
  transferencia_enviada: { type: 'expense', siempreRevisar: true },
  retiro_cajero: { type: 'transferencia', efectivo: true },
  nomina: { type: 'income' },
  consignacion: { type: 'income' },
  transferencia_recibida: { type: 'income', siempreRevisar: true },
  pago_tarjeta: { type: 'pago_tarjeta', tarjeta: true },
  avance: { type: 'avance', tarjeta: true },
  cuota_manejo: { type: 'cuota_manejo', tarjetaOpcional: true },
  intereses: { type: 'interes', tarjetaOpcional: true },
  comision: { type: 'expense' },
  cuatro_por_mil: { type: 'expense' },
  iva: { type: 'expense' },
  rechazo: { type: 'expense', descartar: true },
};

/** Hash no criptográfico (cyrb53): identifica textos ya vistos sin conservarlos. */
export function hashTexto(texto) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** "Ahorros"/"Corriente" del mensaje → tipo de cuenta tal como se guarda en accounts. */
const TIPOS_CUENTA_TEXTO = {
  ahorro: 'ahorros',
  ahorros: 'ahorros',
  corriente: 'corriente',
  corrientes: 'corriente',
};

/** Si el mensaje dice el tipo de cuenta y solo una cuenta del usuario es de ese tipo, es ella. */
function porTipoCuenta(cuentasBanco, tipoCuentaTexto) {
  const tipo = TIPOS_CUENTA_TEXTO[tipoCuentaTexto?.toLowerCase()];
  if (!tipo) return null;
  const coincidencias = cuentasBanco.filter((a) => a.tipo === tipo);
  return coincidencias.length === 1 ? coincidencias[0] : null;
}

/** Dígitos que identifican una cuenta: los de la cuenta y los de su tarjeta débito. */
export function digitosDeCuenta(cuentaObj) {
  return [cuentaObj.ultimos4, cuentaObj.ultimos4Debito].filter((d) => /^\d{4}$/.test(d ?? ''));
}

const BANCOS_CONOCIDOS = [['Bancolombia', /\bbancolombia\b/i], ...bancosOtros];

/** ¿La cuenta puede ser del banco del mensaje? Si alguno de los dos no se sabe, sí. */
function mismoBanco(cuenta, bancoMensaje) {
  if (!bancoMensaje) return true;
  const texto = `${cuenta.banco ?? ''} ${cuenta.name ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const deCuenta = BANCOS_CONOCIDOS.find(([, re]) => re.test(texto))?.[0];
  return !deCuenta || deCuenta === bancoMensaje;
}

/** Resuelve cuenta y tarjeta por últimos 4; con una sola cuenta y sin coincidencia, usa esa. */
function asociar(parseado, regla, datos) {
  const { ultimos4 } = parseado;
  const tarjetas = (datos.tarjetas || []).filter((t) => t.estado !== 'cerrada');
  const tarjeta = ultimos4 ? tarjetas.find((t) => t.ultimos4 === ultimos4) : null;
  const usaTarjeta = regla.tarjeta || (regla.tarjetaOpcional && tarjeta);
  let accountId = null;
  const cuentasBanco = datos.accounts.filter((a) => a.tipo !== 'efectivo');
  if (!usaTarjeta || regla.type === 'pago_tarjeta' || regla.type === 'avance') {
    // Si los dígitos ya identifican la tarjeta, no dicen nada sobre la cuenta.
    const digitosCuenta = tarjeta ? null : ultimos4;
    // Los mensajes traen a veces los dígitos de la cuenta y a veces los de la tarjeta débito
    // ("T.Deb **2436" en compras y retiros): ambos identifican la misma cuenta.
    const porUltimos = digitosCuenta
      ? cuentasBanco.find((a) => digitosDeCuenta(a).includes(digitosCuenta))
      : null;
    // Con una sola cuenta se asume esa, salvo que tenga otros dígitos (sería una cuenta no
    // registrada) o que sea de otro banco que el del mensaje.
    const unica =
      cuentasBanco.length === 1 &&
      (!digitosCuenta || !digitosDeCuenta(cuentasBanco[0]).length) &&
      mismoBanco(cuentasBanco[0], parseado.banco)
        ? cuentasBanco[0]
        : null;
    // Sin dígitos (ej. nómina que no los trae), el tipo de cuenta del mensaje desempata si es único.
    const porTipo = !digitosCuenta ? porTipoCuenta(cuentasBanco, parseado.tipoCuenta) : null;
    accountId = porUltimos?.id ?? unica?.id ?? porTipo?.id ?? null;
  }
  return { tarjetaId: usaTarjeta ? (tarjeta?.id ?? null) : null, accountId };
}

/** Construye el movimiento en estado inicial a partir de la salida del parser. */
export function aMovimiento(parseado, item, datos, contexto) {
  const regla = MAPA_TIPOS[parseado.tipo] ?? { type: 'expense' };
  const { categoria, fuente: origenCategoria } = categorizar(
    parseado.comercio,
    parseado.tipo,
    datos.reglas,
    contexto.diccionario,
  );
  const { tarjetaId, accountId } = asociar(parseado, regla, datos);
  const efectivo = regla.efectivo ? datos.accounts.find((a) => a.tipo === 'efectivo') : null;
  const fuente = { fuente: item.fuente, rowId: item.rowId, patronId: parseado.patronId };
  return {
    id: contexto.nuevoId(),
    date: parseado.fecha,
    hora: parseado.hora,
    amount: aEntero(parseado.monto),
    type: regla.type,
    category: regla.type === 'transferencia' || regla.type === 'pago_tarjeta' ? '' : categoria,
    accountId,
    tarjetaId,
    cuentaDestinoId: efectivo?.id ?? null,
    comercio: parseado.comercio ?? '',
    ...(origenCategoria === 'diccionario' ||
    (origenCategoria === 'usuario' &&
      categorizar(parseado.comercio, parseado.tipo, [], contexto.diccionario).fuente === 'diccionario')
      ? { comercioConocido: parseado.comercio }
      : {}),
    note: '',
    method: tarjetaId ? 'Crédito' : '',
    origen: item.fuente === 'gmail' ? 'gmail' : 'importacion',
    estado: 'pendiente_revision',
    ultimos4: parseado.ultimos4,
    referenciaBanco: parseado.referencia,
    fuentes: [fuente],
    esCuota: parseado.cuotas != null && parseado.cuotas > 1,
    cuotaInfo: parseado.cuotas ? { nCuotas: parseado.cuotas } : null,
    confianza: parseado.confianza,
    // Tipo de mensaje del banco (compra_credito, retiro_cajero…): el `type` contable no lo distingue.
    tipoMensaje: parseado.tipo,
  };
}

/** Decide el estado final según confianza, ajustes y datos faltantes. */
function decidirEstado(mov, parseado, ajustes, regla) {
  if (regla.descartar) return 'descartado';
  if (regla.siempreRevisar) return 'pendiente_revision';
  // Un movimiento con dos lados necesita ambos para no descuadrar ningún saldo.
  const dosLados = mov.type === 'pago_tarjeta' || mov.type === 'avance';
  const asociado = dosLados
    ? mov.tarjetaId && mov.accountId
    : regla.efectivo
      ? mov.accountId && mov.cuentaDestinoId
      : regla.tarjeta
        ? mov.tarjetaId
        : mov.accountId || mov.tarjetaId;
  const umbral = ajustes?.umbralAutoConfirmar ?? 0.9;
  const auto = ajustes?.autoConfirmar !== false;
  return auto && asociado && parseado.confianza >= umbral ? 'confirmado' : 'pendiente_revision';
}

/**
 * Procesa un mensaje. Es idempotente por `rowId`: reprocesar no duplica.
 * @param {object} datos estado de la app (se muta)
 * @param {{rowId:string,fuente:string,recibidoEn:string,textoRelevante:string}} entrada
 * @param {{registro:object,diccionario:object,nuevoId:()=>string}} contexto
 * @returns {{resultado:'repetido'|'publicidad'|'no_reconocido'|'duplicado'|'descartado'|'pendiente'|'confirmado', movimientoId?:string}}
 */
export function procesarMensaje(datos, entrada, contexto) {
  const yaVisto = datos.ingesta.find((i) => i.rowId === entrada.rowId);
  if (yaVisto && yaVisto.estado !== 'error')
    return { resultado: 'repetido', movimientoId: yaVisto.movimientoId };

  const conservar = !!datos.settings.ingesta?.conservarTexto;
  const item = {
    rowId: entrada.rowId,
    fuente: entrada.fuente,
    recibidoEn: entrada.recibidoEn,
    hashTexto: hashTexto(entrada.textoRelevante),
    estado: 'nuevo',
    movimientoId: null,
    error: null,
  };
  if (yaVisto) datos.ingesta.splice(datos.ingesta.indexOf(yaVisto), 1);
  datos.ingesta.push(item);

  if (contexto.registro.esPublicidad?.(entrada.textoRelevante)) {
    item.estado = 'publicidad';
    return { resultado: 'publicidad' };
  }

  const parseado = contexto.registro.analizar(entrada.textoRelevante, {
    fuente: entrada.fuente,
    recibidoEn: entrada.recibidoEn,
  });
  if (!parseado) {
    item.estado = 'no_reconocido';
    // Se conserva aunque el ajuste esté apagado: sin el texto no se le puede enseñar a la app.
    item.textoRelevante = entrada.textoRelevante;
    return { resultado: 'no_reconocido' };
  }

  const mov = aMovimiento(parseado, item, datos, contexto);
  item.estado = 'importado';
  if (conservar) item.textoRelevante = entrada.textoRelevante;

  const regla = MAPA_TIPOS[parseado.tipo] ?? {};
  // Un rechazo no es el mismo evento que una compra aprobada igual.
  const existente = regla.descartar ? null : buscarDuplicado(mov, item.fuente, datos.transactions);
  if (existente) {
    // El correo puede llegar después del extracto: completa lo que este no traía.
    completarDesdeFuente(existente, mov);
    if (
      existente.esCuota &&
      existente.tarjetaId &&
      existente.estado === 'confirmado' &&
      existente.type === 'expense'
    )
      registrarDiferida(datos, existente, contexto.nuevoId);
    item.movimientoId = existente.id;
    return { resultado: 'duplicado', movimientoId: existente.id };
  }

  mov.estado = decidirEstado(mov, parseado, datos.settings.ingesta, regla);
  const candidato = mov.estado === 'descartado' ? null : buscarCandidatoManual(mov, datos.transactions);
  if (candidato) {
    // Un posible registro manual previo siempre pasa por revisión para no contar doble.
    mov.estado = 'pendiente_revision';
    mov.conciliarCon = candidato.id;
  }
  datos.transactions.push(mov);
  if (mov.esCuota && mov.tarjetaId && mov.estado === 'confirmado') {
    registrarDiferida(datos, mov, contexto.nuevoId);
  }
  item.movimientoId = mov.id;
  const resultado =
    mov.estado === 'descartado' ? 'descartado' : mov.estado === 'confirmado' ? 'confirmado' : 'pendiente';
  return { resultado, movimientoId: mov.id };
}

/**
 * Crea el plan de cuotas de una compra diferida, usando la tasa de la tarjeta. Si el movimiento
 * ya tiene plan no hace nada. `cuotasPagadas`/`cuotasCausadas`: cuotas ya facturadas antes de
 * registrarlo (p. ej. un extracto que muestra la cuota 3/12).
 */
export function registrarDiferida(
  datos,
  mov,
  nuevoId,
  {
    // Si el extracto dijo "cuota k de N", las k-1 anteriores ya se facturaron.
    cuotasPagadas = Math.max(0, (Number(mov.cuotaInfo?.cuotaActual) || 1) - 1),
    cuotasCausadas = cuotasPagadas,
  } = {},
) {
  datos.comprasDiferidas ??= [];
  if (datos.comprasDiferidas.some((c) => c.movimientoId === mov.id)) return;
  const tarjeta = (datos.tarjetas ?? []).find((t) => t.id === mov.tarjetaId);
  if (!tarjeta || !mov.cuotaInfo?.nCuotas) return;
  datos.comprasDiferidas.push({
    id: nuevoId(),
    tarjetaId: tarjeta.id,
    movimientoId: mov.id,
    // Dividido por categorías, la compra sigue siendo el total (ver montoDeCompra).
    montoOriginal: montoDeCompra(mov, datos.transactions ?? []),
    nCuotas: mov.cuotaInfo.nCuotas,
    cuotasPagadas,
    cuotasCausadas,
    tasaEA: tarjeta.tasaEA,
    mesInicio: mov.date.slice(0, 7),
    fechaCompra: mov.date,
  });
}

/** El diccionario opcional permite comprobar también comercios de movimientos anteriores. */
export function esTransferenciaPersona(mov, diccionario) {
  if (
    mov.type === 'transferencia' ||
    ['transferencia_enviada', 'transferencia_recibida', 'pago_qr'].includes(mov.tipoMensaje)
  )
    return true;
  const comercio = mov.comercio?.trim();
  if (
    !comercio ||
    comercio === mov.comercioConocido ||
    (diccionario && categorizar(comercio, mov.tipoMensaje, [], diccionario).fuente === 'diccionario')
  )
    return false;
  const telefono = comercio.replace(/[\s().-]/g, '');
  if (/^(?:nequi:?)?(?:\+?57)?3\d{9}$/i.test(telefono)) return true;
  return (
    /^[\p{L}]{2,}(?: [\p{L}]{2,}){1,4}$/u.test(comercio) &&
    !/\b(?:tienda|supermercado|panader[ií]a|restaurante|almac[eé]n|sas|ltda)\b/i.test(comercio)
  );
}

/** Confirma el movimiento y recuerda la corrección salvo que el usuario lo desactive. */
export function confirmar(datos, id, cambios = {}, contexto = {}) {
  const mov = datos.transactions.find((t) => t.id === id);
  if (!mov) throw new Error('El movimiento ya no existe');
  const categoriaPrevia = mov.category;
  const { comercio, note, ...resto } = cambios;
  Object.assign(mov, resto, { estado: 'confirmado' });
  if (comercio !== undefined) mov.comercio = comercio;
  if (note !== undefined) mov.note = note;
  delete mov.conciliarCon;
  if (contexto.recordarRegla !== false && mov.category !== categoriaPrevia && mov.comercio)
    datos.reglas = aprender(datos.reglas, mov.comercio, mov.category);
  if (mov.type === 'expense' && mov.esCuota && mov.tarjetaId) {
    if (!contexto.nuevoId) throw new Error('Falta el generador de identificadores para la compra a cuotas');
    registrarDiferida(datos, mov, contexto.nuevoId);
  }
  aprenderDigitos(datos, mov);
  return mov;
}

/**
 * Si el usuario asoció a mano un mensaje con dígitos desconocidos a una cuenta, la cuenta los
 * aprende (en el campo libre) para que el próximo mensaje igual se asocie solo.
 */
function aprenderDigitos(datos, mov) {
  const d = mov.ultimos4;
  if (!/^\d{4}$/.test(d ?? '') || !mov.accountId || mov.tarjetaId) return;
  // Los dígitos de un mensaje de tarjeta de crédito (o ambiguo, como la cuota de manejo) no son
  // de la cuenta aunque el usuario la elija como origen: aprenderlos mezclaría productos.
  const regla = MAPA_TIPOS[mov.tipoMensaje];
  if (!regla || regla.tarjeta || regla.tarjetaOpcional) return;
  const yaConocidos = [
    ...datos.accounts.flatMap(digitosDeCuenta),
    ...(datos.tarjetas || []).map((t) => t.ultimos4),
  ];
  if (yaConocidos.includes(d)) return;
  const acc = datos.accounts.find((a) => a.id === mov.accountId);
  if (!acc || acc.tipo === 'efectivo') return;
  if (!acc.ultimos4) acc.ultimos4 = d;
  else if (!acc.ultimos4Debito) acc.ultimos4Debito = d;
}

/**
 * Descarta: el movimiento queda registrado para que el mensaje no reaparezca, sin afectar saldos.
 * Su compra a cuotas y los intereses que esta causó se eliminan (no deben quedar huérfanos).
 */
export function descartar(datos, id) {
  const mov = datos.transactions.find((t) => t.id === id);
  if (!mov) throw new Error('El movimiento ya no existe');
  mov.estado = 'descartado';
  delete mov.conciliarCon;
  quitarDiferidasDe(datos, id);
  // Las otras partes de un cargo dividido que no era mío tampoco lo son.
  for (const t of datos.transactions)
    if (t.divididoDe === id && t.estado === 'pendiente_revision') t.estado = 'descartado';
  return mov;
}

/**
 * Divide un pendiente en partes. La suma debe coincidir con el total original.
 * @param {Array<{amount:number,category:string}>} partes
 */
export function dividir(datos, id, partes, nuevoId) {
  const mov = datos.transactions.find((t) => t.id === id);
  if (!mov) throw new Error('El movimiento ya no existe');
  const suma = partes.reduce((s, p) => s + aEntero(p.amount), 0);
  if (partes.length < 2 || partes.some((p) => aEntero(p.amount) <= 0))
    throw new Error('Cada parte debe tener un monto positivo');
  if (suma !== mov.amount) throw new Error('Las partes deben sumar el total del movimiento');
  // Las partes nuevas no tienen fuentes: el mensaje del banco queda ligado a la primera.
  const nuevos = partes.slice(1).map((p) => ({
    ...mov,
    id: nuevoId(),
    amount: aEntero(p.amount),
    category: p.category,
    // Siempre al movimiento original: dividir una parte otra vez no crea "nietas".
    divididoDe: mov.divididoDe ?? mov.id,
    fuentes: [],
    esCuota: false,
    cuotaInfo: null,
    // Solo la primera parte se concilia con el registro manual o lleva la referencia del banco.
    conciliarCon: undefined,
    referenciaBanco: null,
  }));
  for (const n of nuevos) delete n.conciliarCon;
  mov.montoIngerido = mov.montoIngerido ?? mov.amount;
  mov.amount = aEntero(partes[0].amount);
  mov.category = partes[0].category;
  datos.transactions.push(...nuevos);
  return [mov, ...nuevos];
}

/** Regla nueva desde un texto no reconocido: escapa el texto y convierte el monto y la fecha en grupos. */
export function proponerRegla(texto, tipo) {
  const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const base = normalizarTexto(texto);
  const montoRe = /\$\s?[\d.,]*\d|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?\b/;
  const fechaRe = /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/;
  const horaRe = /\b\d{1,2}:\d{2}(?::\d{2})?\b/;
  const ultimosRe = /\*{1,2}\d{4}\b/;
  if (!montoRe.test(base)) throw new Error('No encontré un monto en este mensaje');
  // Se conserva hasta el último dato útil: lo que sigue suele ser publicidad o teléfonos.
  const fin = Math.max(
    ...[montoRe, fechaRe, horaRe, ultimosRe].map((re) => {
      const m = re.exec(base);
      return m ? m.index + m[0].length : 0;
    }),
  );
  const util = base.slice(0, fin);
  let regex = escapar(util);
  const reemplazar = (re, grupo) => {
    const m = re.exec(util);
    if (m) regex = regex.replace(escapar(m[0]), () => grupo);
  };
  const cuerpo = util.replace(/^Bancolombia:? ?/i, '');
  const nombre = elegirComercio(cuerpo);
  if (nombre) regex = regex.replace(escapar(nombre), () => '(?<comercio>.+?)');
  reemplazar(montoRe, '\\$?\\s*(?<monto>[\\d.,]*\\d)');
  reemplazar(ultimosRe, '\\*{1,2}(?<ultimos4>\\d{4})');
  reemplazar(fechaRe, '(?<fecha>\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?)');
  reemplazar(horaRe, '(?<hora>\\d{1,2}:\\d{2}(?::\\d{2})?)');
  return {
    id: `usuario_${hashTexto(base)}`,
    tipo,
    confianza: 0.9,
    verificado: false,
    origen: 'usuario',
    regex: regex.replace(/^Bancolombia: ?/i, ''),
  };
}

/** Siglas del banco o del medio de pago que van en mayúsculas pero nunca son el comercio. */
const SIGLAS_NO_COMERCIO = new Set(['PSE', 'QR', 'ACH', 'COP', 'ATM', 'CDT', 'GMF', 'IVA']);

/**
 * Elige el comercio o la persona de un mensaje: entre los nombres en mayúsculas, prefiere el que
 * sigue a "a", "en", "para", "de" o "con" ("pago PSE por $X a ETB COLOMBIA" → ETB COLOMBIA) y
 * descarta siglas como PSE o QR. Entre candidatos igual de buenos, el más largo.
 */
export function elegirComercio(cuerpo) {
  let mejor = null;
  for (const m of cuerpo.matchAll(/\b[A-Z][A-Z0-9&*]+(?: [A-Z0-9&*]+)*\b/g)) {
    if (m[0].split(' ').every((w) => SIGLAS_NO_COMERCIO.has(w))) continue;
    const trasPreposicion = /\b(?:a|al|en|para|de|con)\s+$/i.test(cuerpo.slice(0, m.index));
    // Un nombre pegado a minúsculas sin espacio sigue siendo el mismo comercio ("DLO*Didi").
    const cola = (/^[^\s.,;:]+/.exec(cuerpo.slice(m.index + m[0].length)) ?? [''])[0];
    const texto = m[0] + cola;
    const puntaje = (trasPreposicion ? 1000 : 0) + texto.length;
    if (!mejor || puntaje > mejor.puntaje) mejor = { texto, puntaje };
  }
  return mejor?.texto ?? null;
}

/** Borra textos de mensajes no reconocidos con más de N días. */
export function purgarTextos(datos, dias, ahora = Date.now()) {
  let borrados = 0;
  for (const item of datos.ingesta) {
    if (item.textoRelevante && ahora - Date.parse(item.recibidoEn) > dias * 86400000) {
      delete item.textoRelevante;
      borrados++;
    }
  }
  return borrados;
}

/**
 * Qué completar en un pendiente para aceptarlo en lote ("Aceptar todos"). Devuelve `null` si no se
 * puede aceptar sin adivinar: un pago o avance de tarjeta sin cuenta de origen, o sin tarjeta,
 * se queda en Pendientes (convertirlo en gasto sumaría a la deuda en vez de bajarla).
 * @param {object} mov
 * @param {string|null} defectoId cuenta por defecto elegida en la pantalla
 * @returns {object|null}
 */
export function cambiosParaLote(mov, defectoId, tarjetas = []) {
  if (!(aEntero(mov.amount) > 0)) return null;
  const cambios = {};
  const accId = mov.accountId || defectoId || null;
  // Una tarjeta cerrada ya no suma al pasivo: el cargo no se vería en ningún saldo.
  if (mov.tarjetaId && tarjetas.some((t) => t.id === mov.tarjetaId && t.estado === 'cerrada')) return null;
  if (['pago_tarjeta', 'avance'].includes(mov.type)) {
    if (!mov.tarjetaId || !accId) return null;
    if (!mov.accountId) cambios.accountId = accId;
    return cambios;
  }
  // Un retiro o traslado necesita dos cuentas propias distintas; convertirlo en gasto inflaría el
  // gasto del mes con dinero que solo cambió de lugar.
  if (mov.type === 'transferencia')
    return accId && mov.cuentaDestinoId && accId !== mov.cuentaDestinoId
      ? mov.accountId
        ? cambios
        : { accountId: accId }
      : null;
  // Una compra a crédito sin tarjeta identificada no se carga a la cuenta por defecto.
  const credito = mov.tipoMensaje === 'compra_credito' || mov.esCuota;
  if (credito && !mov.tarjetaId) return null;
  if (!mov.accountId && !mov.tarjetaId && accId) cambios.accountId = accId;
  return cambios;
}
