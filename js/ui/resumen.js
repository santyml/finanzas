/** "Resumen del mes" imprimible: vista limpia que se guarda como PDF con el diálogo de impresión. */

import { h, monto, atraparTab } from './dom.js';
import { formatear, formatearConSigno } from '../domain/money.js';
import { resumenMes } from '../services/reportes.js';
import { diaBogota } from '../domain/fechas.js';

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** "noviembre de 2026" a partir de `2026-11`. */
export function nombreMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} de ${a}`;
}

/** "+12 %", "−8 %" o "nuevo" si no había base. */
function textoCambio(c) {
  if (c.porcentaje == null) return c.absoluto ? 'nuevo' : '—';
  return `${c.porcentaje > 0 ? '+' : ''}${c.porcentaje} %`;
}

function cifra(titulo, valor, c, anterior) {
  return h(
    'div',
    { class: 'resumen-cifra' },
    h('span', { class: 'resumen-cifra-titulo' }, titulo),
    h('b', { class: 'monto' }, formatear(valor)),
    h('span', { class: 'nota' }, `${textoCambio(c)} vs. mes anterior (`, monto(anterior), ')'),
  );
}

/** Nodo del resumen, sin botones (todo lo que contiene se imprime). */
export function vistaResumen(r) {
  return h(
    'article',
    { class: 'resumen-mes' },
    h('h1', {}, `Resumen de ${nombreMes(r.mes)}`),
    r.sinDatos
      ? h('p', { class: 'nota' }, 'No hay movimientos registrados en este mes.')
      : [
          h(
            'div',
            { class: 'resumen-cifras' },
            cifra('Ingresos', r.ingresos, r.cambios.ingresos, r.anterior.ingresos),
            cifra('Gastos', r.gastos, r.cambios.gastos, r.anterior.gastos),
            cifra('Balance', r.ahorro, r.cambios.ahorro, r.anterior.ahorro),
          ),
          h('p', {}, `Tasa de ahorro: ${r.textoTasaAhorro} (mes anterior: ${r.textoTasaAhorroAnterior}).`),
          h('h2', {}, 'Dónde se fue el dinero'),
          r.topCategorias.length
            ? h(
                'table',
                { class: 'resumen-tabla' },
                h(
                  'thead',
                  {},
                  h(
                    'tr',
                    {},
                    h('th', { scope: 'col' }, 'Categoría'),
                    h('th', { scope: 'col' }, 'Gasto'),
                    h('th', { scope: 'col' }, '% del gasto'),
                    h('th', { scope: 'col' }, 'Vs. mes anterior'),
                  ),
                ),
                h(
                  'tbody',
                  {},
                  r.topCategorias.map((c) =>
                    h(
                      'tr',
                      {},
                      h('td', {}, c.categoria),
                      h('td', { class: 'monto' }, formatear(c.monto)),
                      h('td', {}, `${c.participacion} %`),
                      h('td', {}, textoCambio(c.cambio)),
                    ),
                  ),
                ),
              )
            : h('p', { class: 'nota' }, 'Sin gastos este mes.'),
          r.mayoresCambios.length
            ? [
                h('h2', {}, 'Cambios frente al mes anterior'),
                h(
                  'ul',
                  {},
                  r.mayoresCambios.map((c) =>
                    h(
                      'li',
                      {},
                      `${c.categoria}: `,
                      h('span', { class: 'monto' }, formatearConSigno(c.cambio.absoluto)),
                      ` (${textoCambio(c.cambio)})`,
                    ),
                  ),
                ),
              ]
            : null,
        ],
    h('p', { class: 'nota resumen-pie' }, 'Generado en tu dispositivo con Finanzas Tracker.'),
  );
}

/**
 * Abre el resumen a pantalla completa con botones para imprimir (o guardar como PDF) y cerrar.
 * Es un diálogo modal: el foco queda atrapado dentro, Escape lo cierra sin afectar lo de debajo y
 * el foco vuelve al botón que lo abrió. Al imprimir, `@media print` oculta todo lo demás.
 */
export function abrirResumenMes(datos, mes) {
  document.getElementById('resumenImprimible')?.remove();
  const previo = document.activeElement;
  const cerrar = () => {
    capa.remove();
    document.removeEventListener('keydown', alTeclear, true);
    if (!document.querySelector('.modal-overlay.show, #menuDrawer:not([hidden])'))
      document.body.classList.remove('con-modal');
    if (previo?.isConnected) previo.focus();
  };
  const alTeclear = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cerrar();
      return;
    }
    atraparTab(e, capa);
  };
  const capa = h(
    'div',
    {
      id: 'resumenImprimible',
      class: 'resumen-capa',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Resumen del mes',
    },
    h(
      'div',
      { class: 'resumen-acciones no-imprimir' },
      h(
        'button',
        { type: 'button', class: 'btn-accent', onclick: () => window.print() },
        'Imprimir / guardar PDF',
      ),
      h('button', { type: 'button', class: 'btn-ghost', onclick: cerrar }, 'Cerrar'),
    ),
    vistaResumen(resumenMes(datos, mes, { hoy: diaBogota() })),
  );
  // En captura: el Escape se atiende aquí antes que en la búsqueda global o el menú.
  document.addEventListener('keydown', alTeclear, true);
  document.body.classList.add('con-modal');
  document.body.append(capa);
  capa.querySelector('button')?.focus();
  return capa;
}
