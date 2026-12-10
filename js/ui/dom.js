/** Utilidades de interfaz. Todo texto entra como nodo de texto: aquí nunca se usa innerHTML. */

import { formatear, formatearConSigno } from '../domain/money.js';

/**
 * Crea un elemento. `on*` son eventos; `class` y `dataset` se tratan aparte; el resto, atributos.
 * @param {string} etiqueta
 * @param {object} [props]
 * @param {...(Node|string|number|null|false)} hijos
 */
export function h(etiqueta, props = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') el[k] = !!v;
    // Propiedades vía CSSOM, no el atributo `style`: así no depende de 'unsafe-inline' en la CSP.
    else if (k === 'style' && typeof v === 'object')
      for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else el.setAttribute(k, v === true ? '' : v);
  }
  agregar(el, hijos);
  return el;
}

/** true si el sistema pide reducir el movimiento (accesibilidad vestibular). */
export const menosMovimiento = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** scrollIntoView que solo anima cuando el usuario no pidió reducir movimiento. */
export function desplazarA(el, opciones = {}) {
  el?.scrollIntoView({ block: 'start', ...opciones, behavior: menosMovimiento() ? 'auto' : 'smooth' });
}

const ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Elementos enfocables y visibles dentro de `contenedor`, en orden de tabulación del DOM. */
export function enfocables(contenedor) {
  return [...contenedor.querySelectorAll(ENFOCABLES)].filter((el) => !el.closest('[hidden]'));
}

/**
 * Mantiene Tab / Shift+Tab dentro de `contenedor` (diálogos y menús modales).
 * Devuelve true si gestionó la tecla.
 */
export function atraparTab(e, contenedor) {
  if (e.defaultPrevented || e.key !== 'Tab') return false;
  const lista = enfocables(contenedor);
  if (!lista.length) {
    e.preventDefault();
    return true;
  }
  const primero = lista[0];
  const ultimo = lista[lista.length - 1];
  const activo = document.activeElement;
  if (e.shiftKey && (activo === primero || !contenedor.contains(activo))) {
    e.preventDefault();
    ultimo.focus();
    return true;
  }
  if (!e.shiftKey && (activo === ultimo || !contenedor.contains(activo))) {
    e.preventDefault();
    primero.focus();
    return true;
  }
  return false;
}

function agregar(el, hijos) {
  for (const hijo of hijos.flat(Infinity)) {
    if (hijo == null || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
}

const NS_SVG = 'http://www.w3.org/2000/svg';

/** Crea un elemento SVG con atributos e hijos. */
export function s(etiqueta, attrs = {}, ...hijos) {
  const el = document.createElementNS(NS_SVG, etiqueta);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  el.append(...hijos.flat().filter((x) => x != null && x !== false));
  return el;
}

/** Reemplaza el contenido de un contenedor. */
export function montar(id, ...hijos) {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  el.replaceChildren();
  // Las secciones arrancan con un esqueleto y aria-busy; el primer render los retira.
  if (el.tagName === 'SECTION') el.removeAttribute('aria-busy');
  agregar(el, hijos);
  return el;
}

/** Monto formateado que "modo discreto" puede ocultar. */
export const monto = (valor) => h('span', { class: 'monto' }, formatear(valor));

/**
 * Monto de un flujo: `+$` si entra, `−$` si sale. El signo y la clase (`entra`/`sale`) lo
 * distinguen; el color solo acompaña.
 */
export const montoFlujo = (valor) => {
  const n = Number(valor) || 0;
  return h(
    'span',
    { class: `monto monto-flujo${n > 0 ? ' entra' : n < 0 ? ' sale' : ''}` },
    formatearConSigno(n),
  );
};

/** Campo con etiqueta asociada, para lectores de pantalla. */
let contador = 0;
export function campo(etiqueta, control) {
  const id = control.id || `campo-${++contador}`;
  control.id = id;
  return h('label', { class: 'campo', for: id }, h('span', { class: 'campo-etiqueta' }, etiqueta), control);
}

/** Campo numérico de dinero. Acepta un texto como atajo del placeholder. */
export const entradaMonto = (props = {}) =>
  h('input', {
    type: 'number',
    inputmode: 'numeric',
    min: '0',
    step: '1000',
    ...(typeof props === 'string' ? { placeholder: props } : props),
  });

/** Selector a partir de pares `[valor, texto]`. */
export function selector(opciones, seleccionado, props = {}) {
  return h(
    'select',
    props,
    opciones.map(([v, t]) => h('option', { value: v, selected: v === seleccionado }, t)),
  );
}

/** Estado vacío útil: dice qué pasa y qué hacer. */
export const vacio = (titulo, texto, accion) =>
  h(
    'div',
    { class: 'vacio' },
    h('div', { class: 'vacio-titulo' }, titulo),
    h('div', { class: 'vacio-texto' }, texto),
    accion
      ? h(
          'button',
          { type: 'button', class: 'btn-ghost vacio-accion', onclick: accion.alHacer },
          accion.texto,
        )
      : null,
  );

/** Acción de un estado vacío que lleva a otra pantalla (`ir-a` lo atiende principal.js). */
export const irA = (destino) => () => document.dispatchEvent(new CustomEvent('ir-a', { detail: destino }));

export const encabezado = (titulo, etiqueta) =>
  h(
    'div',
    { class: 'section-head' },
    h('h2', {}, titulo),
    etiqueta ? h('span', { class: 'tag' }, etiqueta) : null,
  );

/**
 * Ejecuta una acción de usuario y muestra cualquier error en lugar de perderlo. Si la disparó un
 * botón, lo marca con `aria-busy` (spinner en CSS) y lo deshabilita mientras dura.
 */
export function seguro(fn, avisar) {
  let enCurso = false;
  return async (...args) => {
    // Un doble toque no debe registrar dos veces un pago.
    if (enCurso) return;
    enCurso = true;
    // globalThis: fuera del navegador (pruebas en Node) no existe HTMLButtonElement.
    const Boton = globalThis.HTMLButtonElement;
    const btn = Boton && args[0]?.currentTarget instanceof Boton ? args[0].currentTarget : null;
    if (btn) {
      btn.setAttribute('aria-busy', 'true');
      btn.disabled = true;
    }
    try {
      await fn(...args);
    } catch (err) {
      avisar(err.message || 'Ocurrió un error inesperado');
    } finally {
      enCurso = false;
      if (btn?.isConnected) {
        btn.removeAttribute('aria-busy');
        btn.disabled = false;
      }
    }
  };
}

/** Snackbar con "Deshacer". */
let relojSnack = null;
export function snackbar(mensaje, etiquetaAccion, accion) {
  const el = montar(
    'snackbar',
    h('span', {}, mensaje),
    accion
      ? h(
          'button',
          {
            class: 'snackbar-accion',
            onclick: async () => {
              el.classList.remove('show');
              await accion();
            },
          },
          etiquetaAccion,
        )
      : null,
  );
  el.classList.add('show');
  clearTimeout(relojSnack);
  relojSnack = setTimeout(() => el.classList.remove('show'), 6000);
}

/** Gráfico de líneas accesible con leyenda; el resumen numérico queda en una tabla aparte. */
export function graficoLineas(series, etiquetaEje) {
  const svgEl = s;
  const ancho = 320;
  const alto = 150;
  const margen = { izq: 4, der: 4, arr: 8, aba: 20 };
  const maxX = Math.max(1, ...series.map((s) => s.valores.length - 1));
  const maxY = Math.max(1, ...series.flatMap((s) => s.valores));
  const x = (i) => margen.izq + (i / maxX) * (ancho - margen.izq - margen.der);
  const y = (v) => margen.arr + (1 - v / maxY) * (alto - margen.arr - margen.aba);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${ancho} ${alto}`,
    class: 'grafico',
    role: 'img',
    'aria-label': series.map((s) => `${s.nombre}: ${s.valores.length - 1} meses`).join('; '),
  });
  svg.append(
    svgEl('line', {
      x1: margen.izq,
      x2: ancho - margen.der,
      y1: y(0),
      y2: y(0),
      stroke: 'var(--border)',
      'stroke-width': 1,
    }),
  );
  const nota = svgEl('text', {
    x: ancho - margen.der,
    y: alto - 5,
    'text-anchor': 'end',
    fill: 'var(--muted)',
    'font-size': 10,
  });
  nota.textContent = etiquetaEje;
  svg.append(nota);
  for (const s of series) {
    const puntos = s.valores.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const linea = svgEl('polyline', {
      points: puntos,
      fill: 'none',
      stroke: s.color,
      'stroke-width': 2,
      'stroke-linejoin': 'round',
      'stroke-dasharray': s.punteada ? '5 4' : 'none',
    });
    svg.append(linea);
  }
  const leyenda = h(
    'div',
    { class: 'leyenda' },
    series.map((s) =>
      h(
        'span',
        { class: 'leyenda-item' },
        h('span', { class: `leyenda-marca${s.punteada ? ' punteada' : ''}`, style: { '--color': s.color } }),
        s.nombre,
      ),
    ),
  );
  return h('figure', { class: 'figura' }, svg, leyenda);
}
