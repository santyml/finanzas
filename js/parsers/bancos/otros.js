import { normalizarComercio } from '../../domain/categorias.js';
import { diaBogota, horaBogota, interpretarFecha, interpretarHora } from '../../domain/fechas.js';
import { interpretarMonto } from '../../domain/money.js';
import { normalizarTexto } from '../bancolombia/comun.js';

export const bancos = [
  ['Banco de Bogotá', /\bbanco de bogota\b/i],
  ['Nequi', /\bnequi\b/i],
  ['Daviplata', /\bdaviplata\b/i],
  ['Davivienda', /\bdavivienda\b/i],
  ['Nu', /\bnu\b/i],
  ['Lulo Bank', /\blulo(?: bank)?\b/i],
];

const operaciones = [
  [
    'transferencia_recibida',
    /\b(?:recibiste|te enviaron|transferencia recibida|recarga recibida|recargaste)\b/i,
  ],
  [
    'transferencia_enviada',
    /\b(?:enviaste|transferiste|transferencia (?:enviada|exitosa|realizada)|realizaste una transferencia)\b/i,
  ],
  ['retiro_cajero', /\b(?:retiraste|retiro (?:exitoso|realizado|en cajero))\b/i],
  ['compra', /\b(?:compraste|compra (?:aprobada|exitosa|realizada|con tarjeta)|realizaste una compra)\b/i],
  ['pago_servicio', /\b(?:pagaste|pago (?:pse|aprobado|exitoso|de servicios?)|realizaste un pago)\b/i],
];

function identificar(texto) {
  if (
    /\b(?:rechazad[ao]|declinad[ao]|denegad[ao]|pendiente|no (?:aprobada?|realizaste)|si (?:compraste|pagaste|recibiste))\b/i.test(
      texto,
    )
  )
    return null;
  const banco = bancos.find(([, patron]) => patron.test(texto))?.[0];
  if (!banco) return null;
  // Un mensaje de Bancolombia lo lee su propio lector; "Transferiste a Bancolombia" desde Nequi no.
  const posBanco = texto.search(bancos.find(([b]) => b === banco)[1]);
  const posBancolombia = texto.search(/\bbancolombia\b/i);
  if (posBancolombia >= 0 && posBancolombia < posBanco) return null;
  for (const [tipo, patron] of operaciones) {
    const accion = patron.exec(texto);
    if (!accion) continue;
    const detalle = texto.slice(accion.index + accion[0].length);
    const importe = /^(?:[^$!?.;]{0,100}?)\s*(?:\$|COP\s*\$?)\s*(\d+(?:[.,]\d+)*)/i.exec(detalle);
    if (importe && !/\bsaldo\b/i.test(importe[0])) return { banco, tipo, detalle, importe };
  }
  return null;
}

function parsear(texto, recibidoEn) {
  // El pie de seguridad ("Si no realizaste esta compra, llama…") no cambia lo que pasó.
  const n = normalizarTexto(texto).split(/\bsi no (?:realizaste|reconoces|hiciste|fuiste)\b/i)[0];
  const operacion = identificar(n);
  if (!operacion) return null;
  const { banco, detalle, importe } = operacion;
  let { tipo } = operacion;
  const monto = interpretarMonto(importe[1]);
  if (!Number.isSafeInteger(monto) || monto <= 0) return null;
  if (tipo === 'compra' || (tipo === 'pago_servicio' && /con (?:tu |la )?tarjeta/i.test(n))) {
    const credito = /\bcredito\b/i.test(n) || (banco === 'Nu' && !/\b(?:debito|cuenta)\b/i.test(n));
    tipo = credito ? 'compra_credito' : 'compra_debito';
  }
  const luego = detalle.slice(importe[0].length);
  const antes = importe[0].split(/(?:\$|\bCOP\b)/i)[0].replace(/\s+por(?: valor de)?\s*$/i, '');
  const destino = /^\s*(?:en|a|de|para)\s+(.+)/i.exec(luego) ?? /\ben\s+(.+)/i.exec(antes);
  const nombre = destino?.[1].split(/[.;,!?]|\s+(?:el \d|a las|con (?:tu|la)|en \d+ cuotas|saldo\b)/i)[0];
  const referencia = recibidoEn ?? new Date();
  // AAAA-MM-DD primero; "3/12" sin año solo es fecha si va tras "el" (si no, suele ser una cuota).
  const iso = /\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/.exec(n);
  const textoFecha = iso
    ? `${iso[3]}/${iso[2]}/${iso[1]}`
    : (/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/.exec(n)?.[0] ??
      /\bel\s+(\d{1,2}[/-]\d{1,2})\b(?![/-])/i.exec(n)?.[1]);
  const fecha = interpretarFecha(textoFecha, referencia);
  const hora = interpretarHora(/\b\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?/i.exec(n)?.[0]);
  const cuotas = /\b(\d+)\s+cuotas?\b/i.exec(n);
  return {
    tipo,
    monto,
    comercio: normalizarComercio(nombre) || null,
    ultimos4: /(?:\*+|terminad[ao] en\s+)(\d{4})\b/i.exec(n)?.[1] ?? null,
    fecha: fecha ?? diaBogota(referencia),
    hora: hora ?? (fecha ? null : horaBogota(referencia)),
    cuotas: cuotas ? Number(cuotas[1]) : null,
    confianza: fecha ? 0.95 : 0.75,
    banco,
    referencia:
      /\b(?:ref(?:erencia)?|cus|aut(?:orizacion)?|aprobacion)[:.\s#]*([a-z0-9-]{4,20})/i.exec(n)?.[1] ?? null,
  };
}

export function crearParserOtrosBancos() {
  return {
    nombre: 'otros_bancos',
    soporta: (texto) => identificar(normalizarTexto(texto)) !== null,
    parsear,
    id: 'otros_bancos',
    fuentes: ['gmail', 'manual'],
    analizar: parsear,
  };
}
