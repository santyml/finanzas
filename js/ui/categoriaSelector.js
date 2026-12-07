import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import { h } from './dom.js';

export const VALOR_OTRA = '__otra__';

export function crearSelectorCategoria({
  tipo = 'expense',
  valor = '',
  personalizadas = [],
  ariaLabel = 'Categoría',
  placeholderOtra = 'Escribe la categoría (ej. Empanadas, Mascotas)',
  onChange,
} = {}) {
  const select = h('select', {
    'aria-label': ariaLabel,
    onchange: () => {
      inputOtra.hidden = select.value !== VALOR_OTRA;
      if (!inputOtra.hidden) inputOtra.focus();
      onChange?.(leer());
    },
  });
  const inputOtra = h('input', {
    type: 'text',
    class: 'cat-otra-input',
    'aria-label': `${ariaLabel}: otra categoría`,
    placeholder: placeholderOtra,
    autocomplete: 'off',
    hidden: true,
    oninput: () => onChange?.(leer()),
  });
  const elemento = h('div', { class: 'cat-selector' }, select, inputOtra);
  let opciones;

  function leer() {
    return select.value === VALOR_OTRA ? inputOtra.value.trim() : select.value;
  }

  function establecer(cat) {
    const texto = cat.trim();
    inputOtra.hidden = !texto || opciones.has(texto);
    inputOtra.value = inputOtra.hidden ? '' : texto;
    select.value = inputOtra.hidden ? texto || select.options[0].value : VALOR_OTRA;
  }

  function reconstruir(nuevoTipo, extras) {
    const base = nuevoTipo === 'income' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
    opciones = new Set(base);
    for (const cat of extras) {
      const texto = cat.trim();
      if (texto && texto !== VALOR_OTRA) opciones.add(texto);
    }
    select.replaceChildren(
      ...Array.from(opciones, (cat) => h('option', { value: cat }, cat)),
      h('option', { value: VALOR_OTRA }, 'Otra categoría (escribir…)'),
    );
  }

  function actualizarTipo(nuevoTipo, nuevasPersonalizadas = personalizadas) {
    const anterior = leer();
    personalizadas = nuevasPersonalizadas;
    reconstruir(nuevoTipo, personalizadas);
    establecer(opciones.has(anterior) ? anterior : '');
  }

  reconstruir(tipo, personalizadas);
  establecer(valor);
  return { elemento, select, valor: leer, establecer, actualizarTipo };
}
