/** Gestión visual de reglas aprendidas: comercio → categoría y reglas de parser ("Enseñar a la app"). */

import { h, campo, selector } from './dom.js';
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import { plural } from '../domain/fechas.js';
import {
  filtrarReglas,
  editarRegla,
  borrarRegla,
  filtrarReglasParser,
  editarTipoReglaParser,
  borrarReglaParser,
} from '../services/categorizacion.js';
import { TIPOS_PARSER } from './ingesta.js';

/**
 * Tarjeta con buscador y listas editables. Se redibuja sola al editar o borrar.
 * @param {{datos:()=>object, guardar:()=>Promise, preguntar:(t:string)=>Promise<boolean>, toast:(t:string)=>void}} ctx
 * @param {(fn:Function)=>Function} accion envoltura que muestra errores como aviso
 */
export function seccionReglas(ctx, accion) {
  let busqueda = '';
  const contenido = h('div', { class: 'margen-arriba-chico' });
  const buscador = h('input', {
    type: 'search',
    placeholder: 'Buscar comercio, categoría o patrón',
    autocomplete: 'off',
    oninput: (e) => {
      busqueda = e.target.value;
      pintar();
    },
  });

  const categoriasPara = (actual) => {
    const lista = [...new Set([...CATEGORIAS_GASTO, ...CATEGORIAS_INGRESO, actual])];
    return lista.map((c) => [c, c]);
  };

  function filaComercio(regla) {
    const nombre = h('input', { type: 'text', value: regla.comercioNormalizado, 'aria-label': 'Comercio' });
    const categoria = selector(categoriasPara(regla.categoria), regla.categoria, {
      'aria-label': 'Categoría',
    });
    const guardarCambio = accion(async () => {
      const datos = ctx.datos();
      datos.reglas = editarRegla(datos.reglas, regla.comercioNormalizado, {
        comercio: nombre.value,
        categoria: categoria.value,
      });
      await ctx.guardar();
      ctx.toast('Regla actualizada');
      pintar();
    });
    const borrar = accion(async () => {
      if (!(await ctx.preguntar(`¿Borrar la regla de ${regla.comercioNormalizado}?`))) return;
      const datos = ctx.datos();
      datos.reglas = borrarRegla(datos.reglas, regla.comercioNormalizado);
      await ctx.guardar();
      ctx.toast('Regla borrada');
      pintar();
    });
    return h(
      'li',
      { class: 'formulario separador-bloque' },
      nombre,
      categoria,
      h('button', { type: 'button', class: 'btn-ghost', onclick: guardarCambio }, 'Guardar'),
      h('button', { type: 'button', class: 'btn-ghost peligro', onclick: borrar }, 'Borrar'),
    );
  }

  function filaParser(regla) {
    const opciones = TIPOS_PARSER.some(([v]) => v === regla.tipo)
      ? TIPOS_PARSER
      : [...TIPOS_PARSER, [regla.tipo, regla.tipo]];
    const tipo = selector(opciones, regla.tipo, {
      'aria-label': 'Tipo de movimiento',
      onchange: accion(async (e) => {
        const datos = ctx.datos();
        datos.reglasParser = editarTipoReglaParser(datos.reglasParser, regla.id, e.target.value);
        await ctx.guardar();
        ctx.toast('Regla actualizada');
      }),
    });
    const borrar = accion(async () => {
      if (!(await ctx.preguntar('¿Borrar esta regla de lectura de mensajes?'))) return;
      const datos = ctx.datos();
      datos.reglasParser = borrarReglaParser(datos.reglasParser, regla.id);
      await ctx.guardar();
      ctx.toast('Regla borrada');
      pintar();
    });
    return h(
      'li',
      { class: 'formulario separador-bloque' },
      h('code', {}, regla.regex),
      tipo,
      h('button', { type: 'button', class: 'btn-ghost peligro', onclick: borrar }, 'Borrar'),
    );
  }

  function pintar() {
    const datos = ctx.datos();
    const comercios = filtrarReglas(datos.reglas ?? [], busqueda);
    const parser = filtrarReglasParser(datos.reglasParser ?? [], busqueda);
    contenido.replaceChildren(
      h('h3', {}, `Comercio → categoría (${comercios.length})`),
      comercios.length
        ? h('ul', { class: 'lista-reglas' }, comercios.map(filaComercio))
        : h(
            'p',
            { class: 'nota' },
            busqueda
              ? 'Ninguna regla coincide con la búsqueda.'
              : 'Aún no hay reglas. Se crean al corregir la categoría de un movimiento.',
          ),
      h('h3', {}, `Lectura de mensajes (${parser.length})`),
      parser.length
        ? h('ul', { class: 'lista-reglas' }, parser.map(filaParser))
        : h(
            'p',
            { class: 'nota' },
            busqueda
              ? 'Ninguna regla coincide con la búsqueda.'
              : 'Aún no hay reglas. Se crean con "Enseñar a la app" en la bandeja de ingesta.',
          ),
    );
  }

  pintar();
  const datos = ctx.datos();
  const total = (datos.reglas?.length ?? 0) + (datos.reglasParser?.length ?? 0);
  return h(
    'div',
    { class: 'card' },
    h(
      'details',
      { class: 'detalle' },
      h('summary', {}, `Reglas aprendidas · ${plural(total, 'regla', 'reglas')}`),
      h('div', { class: 'margen-arriba-chico' }, campo('Buscar', buscador), contenido),
    ),
  );
}
