/** Gestión visual de reglas aprendidas: comercio → categoría y reglas de parser ("Enseñar a la app"). */

import { h, campo, selector } from './dom.js';
import { icono } from './iconos.js';
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import { plural } from '../domain/fechas.js';
import {
  filtrarReglas,
  editarRegla,
  borrarRegla,
  filtrarReglasParser,
  editarTipoReglaParser,
  borrarReglaParser,
  movimientosDeRegla,
} from '../services/categorizacion.js';
import { TIPOS_PARSER } from './ingesta.js';

/**
 * Tarjeta con buscador y listas editables. Se crea una sola vez: `actualizar()` redibuja las listas
 * con los datos vigentes sin perder la búsqueda, si está abierta ni lo que se lleva editado.
 * @param {{datos:()=>object, guardar:()=>Promise, preguntar:(t:string)=>Promise<boolean>, toast:(t:string)=>void}} ctx
 * @param {(fn:Function)=>Function} accion envoltura que muestra errores como aviso
 * @returns {{elemento:HTMLElement, actualizar:()=>void}}
 */
export function crearSeccionReglas(ctx, accion) {
  let busqueda = '';
  // Cambios sin guardar en las filas de comercio, por comercio original.
  const editados = new Map();
  const contenido = h('div', { class: 'margen-arriba-chico' });
  const resumen = h('summary', {});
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

  /**
   * Tras redibujar, el foco vuelve a la fila `i` de la lista (o a la que ocupa su lugar si se
   * eliminó): a `selector` dentro de ella, y al buscador si la lista quedó vacía.
   */
  const enfocarFila = (lista, i, selector = 'input, select') => {
    const filas = contenido.querySelectorAll(`[data-lista="${lista}"] > li`);
    const fila = filas[Math.min(i, filas.length - 1)];
    (fila?.querySelector(selector) ?? buscador).focus();
  };

  function filaComercio(regla, i) {
    const clave = regla.comercioNormalizado;
    const borrador = editados.get(clave) ?? {};
    const recordar = () => editados.set(clave, { comercio: nombre.value, categoria: categoria.value });
    const nombre = h('input', {
      type: 'text',
      value: borrador.comercio ?? clave,
      'aria-label': `Comercio de la regla ${clave}`,
      oninput: recordar,
    });
    const categoria = selector(categoriasPara(regla.categoria), borrador.categoria ?? regla.categoria, {
      'aria-label': `Categoría de la regla ${clave}`,
      onchange: recordar,
    });
    const guardarCambio = accion(async () => {
      const datos = ctx.datos();
      // Lo ya clasificado con la regla vieja: se ofrece moverlo para que Historial, Análisis y
      // Presupuestos no queden con dos categorías para el mismo comercio.
      const afectados =
        categoria.value !== regla.categoria
          ? movimientosDeRegla(datos.transactions, datos.reglas, clave, regla.categoria)
          : [];
      datos.reglas = editarRegla(datos.reglas, clave, {
        comercio: nombre.value,
        categoria: categoria.value,
      });
      const aplicar =
        afectados.length > 0 &&
        (await ctx.preguntar(
          `¿Pasar también a "${categoria.value}" ${plural(afectados.length, 'movimiento', 'movimientos')} de ${clave} que están en "${regla.categoria}"?`,
        ));
      if (aplicar) for (const t of afectados) t.category = categoria.value;
      await ctx.guardar();
      editados.delete(clave);
      ctx.toast(
        aplicar
          ? `Regla actualizada y ${plural(afectados.length, 'movimiento recategorizado', 'movimientos recategorizados')}`
          : afectados.length
            ? 'Regla actualizada: se aplicará a los movimientos nuevos'
            : 'Regla actualizada',
      );
      if (aplicar) ctx.renderAll?.();
      pintar();
      enfocarFila('comercios', i, 'button');
    });
    const borrar = accion(async () => {
      if (!(await ctx.preguntar(`¿Eliminar la regla de ${clave}?`))) return;
      const datos = ctx.datos();
      datos.reglas = borrarRegla(datos.reglas, clave);
      await ctx.guardar();
      editados.delete(clave);
      ctx.toast('Regla eliminada');
      pintar();
      enfocarFila('comercios', i);
    });
    return h(
      'li',
      { class: 'formulario separador-bloque' },
      nombre,
      categoria,
      h(
        'button',
        {
          type: 'button',
          class: 'btn-ghost',
          'aria-label': `Guardar regla de ${clave}`,
          onclick: guardarCambio,
        },
        'Guardar',
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn-ghost peligro',
          'aria-label': `Eliminar regla de ${clave}`,
          onclick: borrar,
        },
        icono('eliminar'),
        'Eliminar',
      ),
    );
  }

  function filaParser(regla, i) {
    const opciones = TIPOS_PARSER.some(([v]) => v === regla.tipo)
      ? TIPOS_PARSER
      : [...TIPOS_PARSER, [regla.tipo, regla.tipo]];
    const tipo = selector(opciones, regla.tipo, {
      'aria-label': `Tipo de movimiento para el patrón ${regla.regex}`,
      onchange: accion(async (e) => {
        const datos = ctx.datos();
        datos.reglasParser = editarTipoReglaParser(datos.reglasParser, regla.id, e.target.value);
        await ctx.guardar();
        ctx.toast('Regla actualizada');
      }),
    });
    const borrar = accion(async () => {
      if (!(await ctx.preguntar('¿Eliminar esta regla de lectura de mensajes?'))) return;
      const datos = ctx.datos();
      datos.reglasParser = borrarReglaParser(datos.reglasParser, regla.id);
      await ctx.guardar();
      ctx.toast('Regla eliminada');
      pintar();
      enfocarFila('parser', i);
    });
    return h(
      'li',
      { class: 'formulario separador-bloque' },
      h('code', {}, regla.regex),
      tipo,
      h(
        'button',
        {
          type: 'button',
          class: 'btn-ghost peligro',
          'aria-label': `Eliminar regla del patrón ${regla.regex}`,
          onclick: borrar,
        },
        icono('eliminar'),
        'Eliminar',
      ),
    );
  }

  function pintar() {
    const datos = ctx.datos();
    const total = (datos.reglas?.length ?? 0) + (datos.reglasParser?.length ?? 0);
    resumen.textContent = `Reglas aprendidas · ${plural(total, 'regla', 'reglas')}`;
    const comercios = filtrarReglas(datos.reglas ?? [], busqueda);
    const parser = filtrarReglasParser(datos.reglasParser ?? [], busqueda);
    contenido.replaceChildren(
      h('h3', {}, `Comercio → categoría (${comercios.length})`),
      comercios.length
        ? h('ul', { class: 'lista-reglas', 'data-lista': 'comercios' }, comercios.map(filaComercio))
        : h(
            'p',
            { class: 'nota' },
            busqueda
              ? 'Ninguna regla coincide con la búsqueda.'
              : 'Aún no hay reglas. Se crean al corregir la categoría de un movimiento.',
          ),
      h('h3', {}, `Lectura de mensajes (${parser.length})`),
      parser.length
        ? h('ul', { class: 'lista-reglas', 'data-lista': 'parser' }, parser.map(filaParser))
        : h(
            'p',
            { class: 'nota' },
            busqueda
              ? 'Ninguna regla coincide con la búsqueda.'
              : 'Aún no hay reglas. Se crean con "Enseñar a la app" en la bandeja de ingesta.',
          ),
    );
  }

  const elemento = h(
    'div',
    { class: 'card' },
    h(
      'details',
      { class: 'detalle' },
      resumen,
      h('div', { class: 'margen-arriba-chico' }, campo('Buscar', buscador), contenido),
    ),
  );
  pintar();
  return {
    elemento,
    /** Redibuja con los datos vigentes salvo que la persona esté escribiendo dentro. */
    actualizar: () => {
      if (!elemento.contains(document.activeElement)) pintar();
    },
  };
}
