/**
 * Etiquetas libres por movimiento (además de la categoría principal).
 *
 * El campo `etiquetas` es opcional: un movimiento sin él (datos viejos) se trata como lista vacía,
 * así que no hace falta migrar el esquema. Las comparaciones ignoran mayúsculas y tildes.
 */

import { aEntero } from './money.js';

export const LARGO_MAXIMO = 30;
export const MAXIMO_POR_MOVIMIENTO = 10;

/** Clave de comparación: sin tildes, en minúscula y sin espacios sobrantes. */
export function claveEtiqueta(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Limpia una etiqueta: quita `#` inicial, espacios dobles y la recorta al largo máximo. */
export function normalizarEtiqueta(texto) {
  return String(texto ?? '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LARGO_MAXIMO)
    .trim();
}

/**
 * Convierte el texto que escribe el usuario ("viaje, #Cartagena, viaje") en una lista limpia y sin
 * repetidos. Acepta comas o punto y coma como separador.
 * @param {string|string[]} entrada
 * @returns {string[]}
 */
export function parsearEtiquetas(entrada) {
  const partes = Array.isArray(entrada) ? entrada : String(entrada ?? '').split(/[,;]/);
  const vistas = new Set();
  const salida = [];
  for (const parte of partes) {
    const etiqueta = normalizarEtiqueta(parte);
    const clave = claveEtiqueta(etiqueta);
    if (!clave || vistas.has(clave)) continue;
    vistas.add(clave);
    salida.push(etiqueta);
    if (salida.length >= MAXIMO_POR_MOVIMIENTO) break;
  }
  return salida;
}

/** Etiquetas de un movimiento; los datos viejos sin el campo devuelven `[]`. */
export function etiquetasDe(t) {
  return Array.isArray(t?.etiquetas) ? parsearEtiquetas(t.etiquetas) : [];
}

/** Texto para mostrar o editar: "viaje, Cartagena". */
export function textoEtiquetas(t) {
  return etiquetasDe(t).join(', ');
}

/** ¿El movimiento lleva la etiqueta? Sin etiqueta de filtro, todo coincide. */
export function tieneEtiqueta(t, etiqueta) {
  const buscada = claveEtiqueta(etiqueta);
  if (!buscada) return true;
  return etiquetasDe(t).some((e) => claveEtiqueta(e) === buscada);
}

/** Etiquetas usadas en una lista de movimientos, sin repetidos y en orden alfabético. */
export function etiquetasDisponibles(transacciones) {
  const porClave = new Map();
  for (const t of transacciones ?? []) {
    for (const e of etiquetasDe(t)) {
      const clave = claveEtiqueta(e);
      if (!porClave.has(clave)) porClave.set(clave, e);
    }
  }
  return [...porClave.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

/**
 * Suma por etiqueta. Un movimiento con varias etiquetas cuenta completo en cada una, así que los
 * totales pueden sumar más que el total general (no son excluyentes).
 * @returns {{nombre:string, total:number, cantidad:number}[]} de mayor a menor
 */
export function desglosePorEtiqueta(transacciones) {
  const grupos = new Map();
  for (const t of transacciones ?? []) {
    for (const e of etiquetasDe(t)) {
      const clave = claveEtiqueta(e);
      if (!grupos.has(clave)) grupos.set(clave, { nombre: e, total: 0, cantidad: 0 });
      const g = grupos.get(clave);
      g.total += aEntero(t.amount);
      g.cantidad += 1;
    }
  }
  return [...grupos.values()].sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'));
}
