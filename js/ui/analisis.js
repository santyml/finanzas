/**
 * Pestaña Análisis: alertas locales, desglose mensual o anual por categoría (y por etiqueta libre),
 * detalle de pagos y unificación de categorías en lote.
 */

import { unificarCategoria } from '../services/categorizacion.js';
import { categoriaDe, cuenta, TIPOS_GASTO } from '../domain/movimientos.js';
import { aEntero } from '../domain/money.js';
import { h, montar, monto, campo, selector, vacio, irA, encabezado, seguro } from './dom.js';
import { icono } from './iconos.js';
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import { diaBogota } from '../domain/fechas.js';
import { desglosePorEtiqueta } from '../domain/etiquetas.js';
import { generarAlertas, descartar } from '../domain/alertas.js';

const pl = (n, s, p) => `${n} ${Math.abs(n) === 1 ? s : p}`;
const esGasto = (t) => TIPOS_GASTO.has(t.type);

export function crearAnalisisUI(ctx) {
  let mesSeleccionado = diaBogota().slice(0, 7);
  let todoElAnio = false;
  let clase = 'gastos';
  let etiquetaActiva = '';
  let editandoEtiqueta = '';
  // Lo escrito en "Editar / unificar categoría" sobrevive a los redibujos: `{ para, texto }`.
  let borradorNombre = null;

  const avisar = ctx.toast;
  const accion = (fn) => seguro(fn, avisar);

  function filtrarMovimientos(datos) {
    const confirmados = (datos.transactions ?? []).filter(
      // Hasta hoy: lo programado para después aún no se gastó (como en Presupuestos).
      (t) =>
        cuenta(t) &&
        String(t.date ?? '').slice(0, 10) <= diaBogota() &&
        (todoElAnio || (t.date ?? '').startsWith(mesSeleccionado)),
    );
    return confirmados.filter((t) => (clase === 'ingresos' ? t.type === 'income' : esGasto(t)));
  }

  function agruparPorCategoria(movimientos) {
    const grupos = new Map();
    for (const m of movimientos) {
      const cat = categoriaDe(m);
      if (!grupos.has(cat)) grupos.set(cat, { nombre: cat, total: 0, movimientos: [] });
      const g = grupos.get(cat);
      g.total += aEntero(m.amount);
      g.movimientos.push(m);
    }
    return [...grupos.values()].sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre));
  }

  const ETIQUETA_SEVERIDAD = { alta: 'Importante', media: 'Revisar', baja: 'Para tener en cuenta' };

  /** Texto con las cifras envueltas en `.monto`, para que el modo discreto las oculte. */
  const conMontos = (texto) =>
    texto
      .split(/(-?\$\d{1,3}(?:\.\d{3})*)/)
      .map((parte, i) => (i % 2 ? h('span', { class: 'monto' }, parte) : parte));

  /** Tarjeta de alertas locales del mes en curso (no depende del mes elegido en el análisis). */
  function tarjetaAlertas(datos) {
    const alertas = generarAlertas(datos, diaBogota());
    if (!alertas.length) return null;
    const descartarAlerta = (id, i) =>
      accion(async () => {
        datos.settings ??= {};
        datos.settings.alertasDescartadas = descartar(datos.settings.alertasDescartadas, id);
        await ctx.guardar();
        avisar('Alerta descartada. No volverá a aparecer.');
        render();
        // El foco pasa a la alerta que ocupa su lugar o, si no quedan, al selector de mes.
        const quedan = document.querySelectorAll('#vistaAnalisis .alerta-descartar');
        (
          quedan[Math.min(i, quedan.length - 1)] ?? document.querySelector('#vistaAnalisis .mes-compacto')
        )?.focus();
      });
    return h(
      'div',
      { class: 'card alertas', role: 'region', 'aria-label': 'Alertas' },
      encabezado('Alertas', pl(alertas.length, 'alerta', 'alertas')),
      h(
        'ul',
        { class: 'alertas-lista' },
        alertas.map((a, i) =>
          h(
            'li',
            { class: `alerta alerta-${a.severidad}` },
            h(
              'div',
              { class: 'alerta-cab' },
              h('span', { class: 'alerta-severidad' }, ETIQUETA_SEVERIDAD[a.severidad]),
              h('strong', { class: 'alerta-titulo' }, a.titulo),
            ),
            h('p', { class: 'alerta-texto' }, conMontos(a.texto)),
            h('p', { class: 'alerta-accion nota' }, conMontos(a.accion)),
            h(
              'button',
              {
                type: 'button',
                class: 'btn-ghost alerta-descartar',
                'aria-label': `Descartar alerta: ${a.titulo}`,
                onclick: descartarAlerta(a.id, i),
              },
              icono('cerrar'),
              'Descartar',
            ),
          ),
        ),
      ),
      h(
        'p',
        { class: 'nota' },
        'Calculadas en tu dispositivo con tus propios movimientos; nada sale de aquí.',
      ),
    );
  }

  function render() {
    const contenedor = document.getElementById('vistaAnalisis');
    if (!contenedor) return;
    const datos = ctx.datos();
    const movimientos = filtrarMovimientos(datos);
    const grupos = agruparPorCategoria(movimientos);
    const total = grupos.reduce((s, g) => s + g.total, 0);

    if (etiquetaActiva && !grupos.some((g) => g.nombre === etiquetaActiva)) etiquetaActiva = '';
    if (!etiquetaActiva && grupos.length) etiquetaActiva = grupos[0].nombre;

    const mesIn = h('input', {
      type: 'month',
      class: 'mes-compacto',
      value: mesSeleccionado,
      disabled: todoElAnio,
      'aria-label': 'Mes del análisis',
      onchange: (e) => {
        if (!e.target.value) return;
        mesSeleccionado = e.target.value;
        todoElAnio = false;
        editandoEtiqueta = '';
        render();
      },
    });
    const btnTodo = h(
      'button',
      {
        type: 'button',
        class: 'filtro',
        'aria-pressed': String(todoElAnio),
        onclick: () => {
          todoElAnio = !todoElAnio;
          editandoEtiqueta = '';
          render();
        },
      },
      'Todo el historial',
    );
    const btnGastos = h(
      'button',
      {
        type: 'button',
        class: 'filtro',
        'aria-pressed': String(clase === 'gastos'),
        onclick: () => {
          clase = 'gastos';
          etiquetaActiva = '';
          editandoEtiqueta = '';
          render();
        },
      },
      'Gastos',
    );
    const btnIngresos = h(
      'button',
      {
        type: 'button',
        class: 'filtro',
        'aria-pressed': String(clase === 'ingresos'),
        onclick: () => {
          clase = 'ingresos';
          etiquetaActiva = '';
          editandoEtiqueta = '';
          render();
        },
      },
      'Ingresos',
    );

    const controles = h(
      'div',
      { class: 'card formulario' },
      h('div', { class: 'analisis-controles' }, mesIn, btnTodo),
      h(
        'div',
        { class: 'filtros', role: 'group', 'aria-label': 'Tipo de movimiento' },
        btnGastos,
        btnIngresos,
      ),
    );

    if (!grupos.length) {
      montar(
        contenedor,
        tarjetaAlertas(datos),
        controles,
        vacio(
          'Sin movimientos en este periodo',
          todoElAnio
            ? `No hay ${clase} registrados todavía.`
            : `No hay ${clase} en ${mesSeleccionado}. Prueba con otro mes o toca "Todo el historial".`,
          todoElAnio ? { texto: 'Importar extractos', alHacer: irA('importar') } : null,
        ),
      );
      return;
    }

    const mayor = grupos[0];
    const pctMayor = total > 0 ? Math.round((mayor.total / total) * 100) : 0;

    const resumen = h(
      'div',
      { class: 'summary-cards' },
      h(
        'div',
        { class: 'summary-card' },
        h('div', { class: 'label' }, clase === 'gastos' ? 'Total gastado' : 'Total ingresos'),
        h('div', { class: 'value' }, monto(total)),
      ),
      h(
        'div',
        { class: 'summary-card' },
        h('div', { class: 'label' }, 'Movimientos'),
        h('div', { class: 'value' }, String(movimientos.length)),
      ),
      h(
        'div',
        { class: 'summary-card' },
        h('div', { class: 'label' }, 'Mayor categoría'),
        h('div', { class: 'value analisis-pct' }, `${pctMayor}%`),
      ),
    );

    const listaEtiquetas = h(
      'div',
      { class: 'card' },
      encabezado('Por categoría', pl(grupos.length, 'categoría', 'categorías')),
      h(
        'div',
        { class: 'analisis-lista' },
        grupos.map((g) => {
          const pct = total > 0 ? Math.round((g.total / total) * 100) : 0;
          const seleccionada = g.nombre === etiquetaActiva;
          const barra = h('span', { class: 'analisis-barra-relleno' });
          barra.style.setProperty('width', `${Math.max(pct, 2)}%`);
          return h(
            'button',
            {
              type: 'button',
              class: `analisis-item${seleccionada ? ' activa' : ''}`,
              'aria-pressed': String(seleccionada),
              onclick: () => {
                etiquetaActiva = g.nombre;
                editandoEtiqueta = '';
                render();
              },
            },
            h(
              'div',
              { class: 'analisis-item-cab' },
              h('span', { class: 'analisis-item-nombre' }, g.nombre),
              h('span', { class: 'analisis-item-cifras' }, monto(g.total), ` (${pct}%)`),
            ),
            h('div', { class: 'analisis-barra' }, barra),
            h('div', { class: 'analisis-item-sub' }, pl(g.movimientos.length, 'pago', 'pagos')),
          );
        }),
      ),
    );

    const grupoActivo = grupos.find((g) => g.nombre === etiquetaActiva) ?? grupos[0];
    const categoriasBase = clase === 'ingresos' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
    const renombrarBtn = h(
      'button',
      {
        type: 'button',
        id: 'analisisEditarBtn',
        class: 'btn-ghost',
        'aria-expanded': String(editandoEtiqueta === grupoActivo.nombre),
        onclick: () => {
          const abrir = editandoEtiqueta !== grupoActivo.nombre;
          editandoEtiqueta = abrir ? grupoActivo.nombre : '';
          borradorNombre = null;
          render();
          document.getElementById(abrir ? 'analisisNuevoNombre' : 'analisisEditarBtn')?.focus();
        },
      },
      editandoEtiqueta === grupoActivo.nombre ? 'Cancelar edición' : 'Editar / unificar categoría',
    );

    let panelEditar = null;
    if (editandoEtiqueta === grupoActivo.nombre) {
      const sugerida = selector(
        [['', 'Elige una categoría estándar…'], ...categoriasBase.map((c) => [c, c])],
        categoriasBase.includes(grupoActivo.nombre) ? grupoActivo.nombre : '',
      );
      const recordar = (texto) => (borradorNombre = { para: grupoActivo.nombre, texto });
      const nuevoNombre = h('input', {
        type: 'text',
        id: 'analisisNuevoNombre',
        value: borradorNombre?.para === grupoActivo.nombre ? borradorNombre.texto : grupoActivo.nombre,
        placeholder: 'Nombre correcto (ej. Pensión y ahorro)',
        'aria-label': `Nuevo nombre de la categoría ${grupoActivo.nombre}`,
        oninput: (e) => recordar(e.target.value),
      });
      sugerida.onchange = () => {
        if (!sugerida.value) return;
        nuevoNombre.value = sugerida.value;
        recordar(sugerida.value);
      };
      const guardarEtiqueta = accion(async () => {
        const destino = nuevoNombre.value.trim();
        if (!destino) throw new Error('Escribe el nombre correcto de la categoría');
        if (destino === grupoActivo.nombre) {
          editandoEtiqueta = '';
          borradorNombre = null;
          render();
          document.getElementById('analisisEditarBtn')?.focus();
          return;
        }
        const coinciden = datos.transactions.filter((t) => {
          const cat = categoriaDe(t);
          const coincideTipo = clase === 'ingresos' ? t.type === 'income' : esGasto(t);
          return coincideTipo && cat === grupoActivo.nombre;
        });
        if (
          !(await ctx.preguntar(
            `¿Cambiar la categoría «${grupoActivo.nombre}» por «${destino}» en todos los ${pl(coinciden.length, 'movimiento', 'movimientos')} del historial?`,
          ))
        )
          return;
        for (const t of coinciden) t.category = destino;
        // Reglas, presupuesto, fijos y plantillas siguen a la categoría: si no, el presupuesto
        // quedaría en $0 gastado y los fijos volverían a crear la categoría vieja.
        unificarCategoria(datos, grupoActivo.nombre, destino, clase);
        await ctx.guardar();
        etiquetaActiva = destino;
        editandoEtiqueta = '';
        borradorNombre = null;
        avisar(
          `${pl(coinciden.length, 'movimiento actualizado', 'movimientos actualizados')} a «${destino}».`,
        );
        ctx.renderAll();
        document.getElementById('analisisEditarBtn')?.focus();
      });
      panelEditar = h(
        'div',
        { class: 'formulario analisis-editar', role: 'group', 'aria-label': 'Unificar categoría' },
        campo('Elegir categoría estándar', sugerida),
        campo('O escribir el nombre exacto', nuevoNombre),
        h(
          'button',
          { type: 'button', class: 'btn-accent', onclick: guardarEtiqueta },
          'Aplicar a todos los pagos',
        ),
      );
    }

    const movsOrdenados = [...grupoActivo.movimientos].sort(
      (a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.amount - a.amount,
    );
    const detalleEtiqueta = h(
      'div',
      { class: 'card' },
      encabezado(grupoActivo.nombre, `${pl(movsOrdenados.length, 'movimiento', 'movimientos')}`),
      h('div', { class: 'analisis-detalle-total con-cifras' }, 'Total: ', monto(grupoActivo.total)),
      renombrarBtn,
      panelEditar,
      h(
        'div',
        { class: 'analisis-movs' },
        movsOrdenados
          .slice(0, 80)
          .map((m) =>
            h(
              'div',
              { class: 'analisis-mov-fila' },
              h(
                'div',
                { class: 'analisis-mov-info' },
                h('div', { class: 'analisis-mov-titulo' }, m.comercio || m.note || grupoActivo.nombre),
                h(
                  'div',
                  { class: 'analisis-mov-sub' },
                  `${m.date}${m.note && m.comercio ? ` · ${m.note}` : ''}`,
                ),
              ),
              monto(m.amount),
            ),
          ),
        movsOrdenados.length > 80
          ? h('p', { class: 'nota' }, `Mostrando los 80 más recientes de ${movsOrdenados.length}.`)
          : null,
      ),
    );

    const porEtiquetaLibre = desglosePorEtiqueta(movimientos);
    const listaEtiquetasLibres = porEtiquetaLibre.length
      ? h(
          'div',
          { class: 'card' },
          encabezado('Por etiqueta', pl(porEtiquetaLibre.length, 'etiqueta', 'etiquetas')),
          h(
            'p',
            { class: 'nota' },
            'Un movimiento con varias etiquetas suma completo en cada una, así que los porcentajes pueden pasar del 100 %.',
          ),
          h(
            'div',
            { class: 'analisis-lista' },
            porEtiquetaLibre.map((g) => {
              const pct = total > 0 ? Math.round((g.total / total) * 100) : 0;
              const barra = h('span', { class: 'analisis-barra-relleno' });
              barra.style.setProperty('width', `${Math.min(Math.max(pct, 2), 100)}%`);
              return h(
                'div',
                { class: 'analisis-item' },
                h(
                  'div',
                  { class: 'analisis-item-cab' },
                  h('span', { class: 'analisis-item-nombre' }, g.nombre),
                  h('span', { class: 'analisis-item-cifras' }, monto(g.total), ` (${pct}%)`),
                ),
                h('div', { class: 'analisis-barra' }, barra),
                h('div', { class: 'analisis-item-sub' }, pl(g.cantidad, 'pago', 'pagos')),
              );
            }),
          ),
        )
      : null;

    montar(
      contenedor,
      tarjetaAlertas(datos),
      controles,
      resumen,
      listaEtiquetas,
      listaEtiquetasLibres,
      detalleEtiqueta,
    );
  }

  return { render };
}
