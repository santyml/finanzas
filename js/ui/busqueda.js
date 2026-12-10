/**
 * Búsqueda global tipo paleta de comandos: lupa en la barra (y en el riel de escritorio), atajos
 * `/` y Ctrl/⌘+K. Busca movimientos y acciones; la lógica vive en js/domain/busqueda.js.
 */

import { h, montar, monto, montoFlujo, desplazarA } from './dom.js';
import { icono } from './iconos.js';
import { buscar } from '../domain/busqueda.js';
import { diaBogota, fechaCorta, plural } from '../domain/fechas.js';

const ES_GASTO = new Set(['expense', 'interes', 'cuota_manejo']);

/** ¿El foco está en un campo donde `/` debe escribirse tal cual? */
function escribiendo(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * @param {object} ctx contexto de la app (datos, abrirEdicion)
 * @param {{ir:Function, abrirRegistro:Function, ingesta:object}} navegacion
 */
export function crearBusquedaUI(ctx, { ir, abrirRegistro, ingesta }) {
  const irSeccion = (pestana, seccion) => {
    ir(pestana);
    setTimeout(() => desplazarA(document.getElementById(seccion)), 30);
  };
  const registrar = (tipo) => {
    abrirRegistro();
    document.querySelector(`.type-pill[data-type="${tipo}"]`)?.click();
    document.getElementById('txAmount')?.focus();
  };
  const subtab = (id) => {
    ir('movimientos');
    ingesta.abrirSubtab?.(id);
  };

  /** Acciones fijas más una de "Cuadrar saldo" por cada cuenta. Cada una lleva su icono. */
  function acciones() {
    const cuentas = ctx.datos().accounts ?? [];
    const base = [
      {
        id: 'gasto',
        titulo: 'Nuevo gasto',
        icono: 'sumar',
        palabras: ['registrar', 'anotar', 'compra', 'pago'],
        ejecutar: () => registrar('expense'),
      },
      {
        id: 'ingreso',
        titulo: 'Nuevo ingreso',
        icono: 'sumar',
        palabras: ['registrar', 'anotar', 'salario', 'sueldo'],
        ejecutar: () => registrar('income'),
      },
      {
        id: 'traslado',
        titulo: 'Nuevo traslado entre cuentas',
        icono: 'traslado',
        palabras: ['transferencia', 'mover'],
        ejecutar: () => registrar('transfer'),
      },
      {
        id: 'rapido',
        titulo: 'Entrada rápida',
        icono: 'rayo',
        palabras: ['registrar', 'una linea', 'dictar'],
        ejecutar: () => {
          ir('inicio');
          setTimeout(() => document.getElementById('entradaRapidaInput')?.focus(), 50);
        },
      },
      {
        id: 'importar',
        titulo: 'Importar extractos',
        icono: 'movimientos',
        palabras: ['xlsx', 'csv', 'excel', 'banco', 'cargar', 'alertas'],
        ejecutar: () => subtab('importar'),
      },
      {
        id: 'pendientes',
        titulo: 'Revisar pendientes',
        icono: 'check',
        palabras: ['gmail', 'ingesta', 'bandeja', 'confirmar'],
        ejecutar: () => subtab('pendientes'),
      },
      {
        id: 'analisis',
        titulo: 'Análisis por categoría',
        icono: 'analisis',
        palabras: ['categorias', 'etiquetas', 'gastos'],
        ejecutar: () => subtab('analisis'),
      },
      {
        id: 'cuadrar',
        titulo: 'Cuadrar saldo',
        icono: 'billetera',
        palabras: ['ajustar', 'cuenta', 'conciliar'],
        // Con una sola cuenta no hay nada que elegir: abre el cuadre directamente.
        ejecutar: () =>
          cuentas.length === 1
            ? ctx.abrirEdicion?.('cuadre', cuentas[0].id)
            : irSeccion('ahorro', 'accountsList'),
      },
      {
        id: 'cuentas',
        titulo: 'Ir a cuentas y metas',
        icono: 'ahorro',
        palabras: ['bolsillos', 'ahorro', 'cdt'],
        ejecutar: () => ir('ahorro'),
      },
      {
        id: 'deudas',
        titulo: 'Ir a deudas y tarjetas',
        icono: 'tarjeta',
        palabras: ['credito', 'amortizacion', 'cupo'],
        ejecutar: () => ir('tarjetas'),
      },
      {
        id: 'presupuesto',
        titulo: 'Presupuestos y cobros fijos',
        icono: 'calendario',
        palabras: ['suscripciones', 'fijos'],
        ejecutar: () => irSeccion('mas', 'vistaPresupuesto'),
      },
      {
        id: 'reportes',
        titulo: 'Reportes mensuales',
        icono: 'analisis',
        palabras: ['resumen', 'informe', 'imprimir', 'pdf'],
        ejecutar: () => irSeccion('mas', 'seccionReportes'),
      },
      {
        id: 'copias',
        titulo: 'Recordatorios y copias',
        icono: 'nube',
        palabras: ['respaldo', 'backup', 'restaurar', 'recordatorio', 'notificaciones'],
        ejecutar: () => irSeccion('mas', 'seccionCopias'),
      },
      {
        id: 'ajustes',
        titulo: 'Ajustes',
        icono: 'candado',
        palabras: ['pin', 'tema', 'drive', 'seguridad', 'gmail', 'ingesta', 'reglas', 'exportar', 'csv'],
        ejecutar: () => irSeccion('mas', 'vistaAjustes'),
      },
    ];
    // Con una sola cuenta, la acción genérica ya abre su cuadre: no hace falta repetirla.
    const porCuenta = (cuentas.length > 1 ? cuentas : []).map((a) => ({
      id: `cuadrar-${a.id}`,
      titulo: `Cuadrar saldo · ${a.name}`,
      icono: 'billetera',
      palabras: ['ajustar', 'cuenta'],
      ejecutar: () => ctx.abrirEdicion?.('cuadre', a.id),
    }));
    return [...base, ...porCuenta];
  }

  const input = h('input', {
    type: 'search',
    id: 'busquedaGlobalInput',
    class: 'busqueda-input',
    placeholder: 'Busca "éxito", "45k", "dic" o una acción',
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': 'busquedaGlobalLista',
    'aria-autocomplete': 'list',
    'aria-label': 'Buscar movimientos y acciones',
  });
  const resumen = h('div', { class: 'busqueda-resumen', 'aria-live': 'polite' });
  const lista = h('div', {
    id: 'busquedaGlobalLista',
    class: 'busqueda-lista',
    role: 'listbox',
    'aria-label': 'Resultados',
  });
  const caja = h(
    'div',
    {
      class: 'modal-box busqueda-caja',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Búsqueda global',
    },
    h('div', { class: 'busqueda-cab' }, icono('buscar'), input, h('kbd', { class: 'busqueda-kbd' }, 'Esc')),
    resumen,
    lista,
  );
  const overlay = h('div', { class: 'modal-overlay busqueda-overlay', id: 'busquedaGlobal' }, caja);
  document.body.append(overlay);

  let opciones = [];
  let activo = 0;
  let previo = null;

  function marcarActivo(i) {
    if (!opciones.length) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    activo = (i + opciones.length) % opciones.length;
    opciones.forEach((o, j) => o.el.setAttribute('aria-selected', String(j === activo)));
    input.setAttribute('aria-activedescendant', opciones[activo].el.id);
    opciones[activo].el.scrollIntoView?.({ block: 'nearest' });
  }

  function opcion(contenido, ejecutar) {
    const indice = opciones.length;
    const el = h(
      'div',
      {
        id: `busqueda-op-${indice}`,
        class: 'busqueda-op',
        role: 'option',
        'aria-selected': 'false',
        onclick: () => elegir(indice),
        onmousemove: () => activo !== indice && marcarActivo(indice),
      },
      contenido,
    );
    opciones.push({ el, ejecutar });
    return el;
  }

  function filaMovimiento(t, datos) {
    const cuenta = datos.accounts?.find((a) => a.id === t.accountId)?.name;
    const tarjeta = t.tarjetaId ? datos.tarjetas?.find((x) => x.id === t.tarjetaId)?.alias : null;
    const titulo = t.comercio || t.note || t.category || 'Movimiento';
    const sub = [
      fechaCorta(t.date),
      t.date?.slice(0, 4),
      t.comercio ? t.category : null,
      tarjeta ? `Tarjeta ${tarjeta}` : cuenta,
    ]
      .filter(Boolean)
      .join(' · ');
    // Entra con +, sale con −; un traslado o un pago de tarjeta no es ninguno de los dos.
    const valor = t.type === 'income' ? t.amount : ES_GASTO.has(t.type) ? -t.amount : null;
    return opcion(
      [
        h(
          'div',
          { class: 'busqueda-op-texto' },
          h('span', { class: 'busqueda-op-titulo' }, titulo),
          h('span', { class: 'busqueda-op-sub' }, sub),
        ),
        h(
          'span',
          { class: `busqueda-op-monto${valor == null ? ' neutral' : ''}` },
          valor == null ? monto(t.amount) : montoFlujo(valor),
        ),
      ],
      () => ctx.abrirEdicion?.('transaction', t.id),
    );
  }

  function render() {
    const datos = ctx.datos();
    const r = buscar(datos, input.value, { hoy: diaBogota(), acciones: acciones(), limite: 40 });
    opciones = [];
    const grupos = [];
    if (r.acciones.length) {
      grupos.push(
        h(
          'div',
          { class: 'busqueda-grupo', role: 'group', 'aria-label': 'Acciones' },
          h('div', { class: 'busqueda-grupo-titulo' }, 'Acciones'),
          r.acciones
            .slice(0, r.consulta.vacia ? 8 : 6)
            .map((a) =>
              opcion(
                [
                  h('span', { class: 'busqueda-op-icono' }, icono(a.icono)),
                  h('span', { class: 'busqueda-op-titulo' }, a.titulo),
                ],
                a.ejecutar,
              ),
            ),
        ),
      );
    }
    const m = r.movimientos;
    if (m.total) {
      const visibles = m.items.length < m.total ? ` (se muestran ${m.items.length})` : '';
      grupos.push(
        h(
          'div',
          { class: 'busqueda-grupo', role: 'group', 'aria-label': 'Movimientos' },
          h('div', { class: 'busqueda-grupo-titulo' }, `Movimientos · ${m.total}${visibles}`),
          m.items.map((t) => filaMovimiento(t, datos)),
        ),
      );
    }
    if (r.consulta.vacia) {
      montar(resumen, 'Escribe un comercio, un monto aproximado (45k, 45.000) o un mes (dic).');
    } else if (!r.total) {
      montar(resumen, 'Nada coincide con lo que buscas.');
    } else {
      montar(
        resumen,
        `${plural(r.total, 'resultado', 'resultados')}`,
        m.gastos ? [' · gastos ', montoFlujo(-m.gastos)] : null,
        m.ingresos ? [' · ingresos ', montoFlujo(m.ingresos)] : null,
      );
    }
    montar(lista, grupos);
    input.setAttribute('aria-expanded', String(opciones.length > 0));
    marcarActivo(0);
  }

  function abrir() {
    if (overlay.classList.contains('show') || document.body.classList.contains('bloqueado')) return;
    // No abrir encima del menú lateral, de otro modal ni del resumen imprimible.
    if (document.querySelector('#menuDrawer:not([hidden]), .modal-overlay.show, #resumenImprimible')) return;
    previo = document.activeElement;
    overlay.classList.add('show');
    document.body.classList.add('con-modal');
    input.value = '';
    render();
    setTimeout(() => input.focus(), 0);
  }

  function cerrar({ devolverFoco = true } = {}) {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show');
    input.setAttribute('aria-expanded', 'false');
    if (!document.querySelector('.modal-overlay.show, #menuDrawer:not([hidden])')) {
      document.body.classList.remove('con-modal');
    }
    if (devolverFoco && previo?.isConnected) previo.focus();
  }

  function elegir(i) {
    const op = opciones[i];
    if (!op) return;
    cerrar({ devolverFoco: false });
    op.ejecutar();
  }

  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      marcarActivo(activo + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      marcarActivo(activo - 1);
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault();
      marcarActivo(0);
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault();
      marcarActivo(opciones.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      elegir(activo);
    } else if (e.key === 'Tab') {
      // El foco se queda en el campo: Tab recorre los resultados como las flechas.
      e.preventDefault();
      marcarActivo(activo + (e.shiftKey ? -1 : 1));
    }
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) cerrar();
  });
  document.addEventListener('keydown', (e) => {
    const abierta = overlay.classList.contains('show');
    if (abierta && e.key === 'Escape') {
      e.preventDefault();
      cerrar();
      // Que el Escape no cierre también el menú o modal de debajo.
      e.stopImmediatePropagation();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (abierta) cerrar();
      else abrir();
      return;
    }
    if (e.key === '/' && !abierta && !e.ctrlKey && !e.metaKey && !e.altKey && !escribiendo(e.target)) {
      if (document.querySelector('.modal-overlay.show')) return;
      e.preventDefault();
      abrir();
    }
  });

  const botonLupa = (clase) =>
    h(
      'button',
      {
        type: 'button',
        class: clase,
        'aria-label': 'Buscar (/ o Ctrl+K)',
        title: 'Buscar (/ o Ctrl+K)',
        'aria-haspopup': 'dialog',
        onclick: abrir,
      },
      icono('buscar'),
    );
  document.querySelector('.barra-superior')?.append(botonLupa('menu-toggle busqueda-lupa'));
  const riel = document.querySelector('#navInferior .riel-marca');
  if (riel) {
    const b = botonLupa('riel-buscar');
    b.append(h('span', {}, 'Buscar'), h('kbd', { class: 'busqueda-kbd' }, 'Ctrl K'));
    riel.after(b);
  }

  return { abrir, cerrar };
}
