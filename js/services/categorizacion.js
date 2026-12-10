/** Categorización: reglas del usuario > diccionario > sugerencia por tipo. */
import { aEntero } from '../domain/money.js';

import { normalizarComercio } from '../domain/categorias.js';

const POR_TIPO = {
  nomina: 'Salario',
  transferencia_recibida: 'Transferencias recibidas',
  consignacion: 'Otros ingresos',
  transferencia_enviada: 'Transferencias',
  cuota_manejo: 'Cobros bancarios',
  intereses: 'Deudas',
  comision: 'Cobros bancarios',
  cuatro_por_mil: 'Cobros bancarios',
  iva: 'Cobros bancarios',
};

/** La regla cuyo comercio aparece como palabras completas dentro de `clave`; gana la más larga. */
function contenidoMasLargo(clave, reglas) {
  let mejor = null;
  for (const r of reglas) {
    const nombre = r.comercioNormalizado;
    if (!nombre || !` ${clave} `.includes(` ${nombre} `)) continue;
    if (!mejor || nombre.length > mejor.comercioNormalizado.length) mejor = r;
  }
  return mejor;
}

/** La regla que decide la categoría de un comercio ya normalizado: la exacta, o la contenida más larga. */
function reglaQueAplica(clave, reglas) {
  return reglas.find((r) => r.comercioNormalizado === clave) ?? contenidoMasLargo(clave, reglas);
}

/**
 * Movimientos existentes que esa regla clasifica y que siguen en la categoría `categoria` (la que
 * tenía la regla antes de editarla). Son los que "aplicar a los existentes" cambiaría.
 */
export function movimientosDeRegla(transacciones, reglas, comercioNormalizado, categoria) {
  return transacciones.filter((t) => {
    if (t.estado === 'descartado' || t.category !== categoria) return false;
    const clave = normalizarComercio(t.comercio || t.note);
    return !!clave && reglaQueAplica(clave, reglas)?.comercioNormalizado === comercioNormalizado;
  });
}

/**
 * @param {string|null} comercio
 * @param {string} tipo tipo devuelto por el parser
 * @param {Array<{comercioNormalizado:string,categoria:string}>} reglas
 * @param {Record<string,string>} diccionario
 * @returns {{categoria:string, fuente:'usuario'|'diccionario'|'tipo'|'defecto'}}
 */
export function categorizar(comercio, tipo, reglas = [], diccionario = {}) {
  const clave = normalizarComercio(comercio);
  if (clave) {
    const regla = reglaQueAplica(clave, reglas);
    if (regla) return { categoria: regla.categoria, fuente: 'usuario' };
    if (diccionario[clave]) return { categoria: diccionario[clave], fuente: 'diccionario' };
    // Coincidencia por palabras completas: "EXITO CALLE 80" encuentra "EXITO". La más larga gana.
    const mejor = contenidoMasLargo(
      clave,
      Object.keys(diccionario).map((nombre) => ({ comercioNormalizado: nombre })),
    );
    if (mejor) return { categoria: diccionario[mejor.comercioNormalizado], fuente: 'diccionario' };
  }
  if (POR_TIPO[tipo]) return { categoria: POR_TIPO[tipo], fuente: 'tipo' };
  return { categoria: 'Otros', fuente: 'defecto' };
}

/** Aprende una corrección del usuario, reemplazando la regla previa del mismo comercio. */
export function aprender(reglas, comercio, categoria) {
  const comercioNormalizado = normalizarComercio(comercio);
  if (!comercioNormalizado || !categoria) return reglas;
  return [
    ...reglas.filter((r) => r.comercioNormalizado !== comercioNormalizado),
    { comercioNormalizado, categoria, origen: 'usuario' },
  ];
}

/* --- Gestión visual de reglas aprendidas --- */

/** Texto para comparar en búsquedas: minúsculas y sin tildes. */
function paraBuscar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Reglas comercio → categoría que coinciden con la búsqueda (por comercio o categoría),
 * ordenadas alfabéticamente por comercio. No muta la entrada.
 * @param {Array<{comercioNormalizado:string,categoria:string}>} reglas
 * @param {string} [busqueda]
 */
export function filtrarReglas(reglas = [], busqueda = '') {
  const q = paraBuscar(busqueda);
  return reglas
    .filter((r) => !q || paraBuscar(`${r.comercioNormalizado} ${r.categoria}`).includes(q))
    .sort((a, b) => a.comercioNormalizado.localeCompare(b.comercioNormalizado, 'es'));
}

/**
 * Edita una regla: cambia su categoría y, si se da, el nombre del comercio. Si el comercio nuevo
 * ya tenía regla, esta la reemplaza (no quedan duplicados). No muta la entrada.
 */
export function editarRegla(reglas, comercioNormalizado, { comercio, categoria } = {}) {
  const actual = reglas.find((r) => r.comercioNormalizado === comercioNormalizado);
  if (!actual) throw new Error('La regla ya no existe');
  const nuevaClave = comercio == null ? comercioNormalizado : normalizarComercio(comercio);
  if (!nuevaClave) throw new Error('Escribe el nombre del comercio');
  const nuevaCategoria = String(categoria ?? actual.categoria).trim();
  if (!nuevaCategoria) throw new Error('Elige una categoría');
  return [
    ...reglas.filter(
      (r) => r.comercioNormalizado !== comercioNormalizado && r.comercioNormalizado !== nuevaClave,
    ),
    { ...actual, comercioNormalizado: nuevaClave, categoria: nuevaCategoria },
  ];
}

/** Quita la regla del comercio indicado. */
export function borrarRegla(reglas, comercioNormalizado) {
  return reglas.filter((r) => r.comercioNormalizado !== comercioNormalizado);
}

/**
 * Reglas de parser ("Enseñar a la app") que coinciden con la búsqueda por tipo o patrón.
 * @param {Array<{id:string,tipo:string,regex:string}>} reglasParser
 * @param {string} [busqueda]
 */
export function filtrarReglasParser(reglasParser = [], busqueda = '') {
  const q = paraBuscar(busqueda);
  return reglasParser.filter((r) => !q || paraBuscar(`${r.tipo} ${r.regex}`).includes(q));
}

/** Cambia el tipo de movimiento que produce una regla de parser. */
export function editarTipoReglaParser(reglasParser, id, tipo) {
  if (!tipo) throw new Error('Elige un tipo de movimiento');
  if (!reglasParser.some((r) => r.id === id)) throw new Error('La regla ya no existe');
  return reglasParser.map((r) => (r.id === id ? { ...r, tipo } : r));
}

/** Quita la regla de parser con ese id. */
export function borrarReglaParser(reglasParser, id) {
  return reglasParser.filter((r) => r.id !== id);
}

/**
 * Unifica una categoría en otra en todo lo que la nombra: reglas aprendidas, presupuestos, gastos
 * fijos y plantillas (del mismo tipo). Los movimientos los cambia quien llama, que ya los eligió.
 * Si ambas tenían presupuesto, el destino suma los dos límites: el gasto también se suma. Muta.
 * @param {'gastos'|'ingresos'} clase
 */
export function unificarCategoria(datos, origen, destino, clase = 'gastos') {
  if (!origen || !destino || origen === destino) return;
  const tipo = clase === 'ingresos' ? 'income' : 'expense';
  for (const r of datos.reglas ?? []) if (r.categoria === origen) r.categoria = destino;
  for (const x of [...(datos.gastosFijos ?? []), ...(datos.plantillas ?? [])])
    if (x.categoria === origen && (x.tipo ?? 'expense') === tipo) x.categoria = destino;
  if (tipo !== 'expense') return;
  const lista = datos.presupuestos ?? [];
  const viejo = lista.find((p) => p.categoria === origen);
  if (!viejo) return;
  const existente = lista.find((p) => p.categoria === destino);
  if (existente) {
    existente.limite = aEntero(existente.limite) + aEntero(viejo.limite);
    datos.presupuestos = lista.filter((p) => p !== viejo);
  } else viejo.categoria = destino;
}
