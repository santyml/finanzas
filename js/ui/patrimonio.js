/** Inicio: patrimonio neto mes a mes (gráfico SVG propio) y plan de las metas de ahorro. */

import { h, s, monto, encabezado } from './dom.js';
import { formatear } from '../domain/money.js';
import { plural } from '../domain/fechas.js';
import { resumenSerie } from '../domain/patrimonio.js';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** `2026-03` → `mar 26`. */
export function etiquetaMes(mes) {
  return `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(2, 4)}`;
}

/** Monto compacto para ejes: 2,5 M, 850 mil. */
function compacto(v) {
  const abs = Math.abs(v);
  const signo = v < 0 ? '−' : '';
  if (abs >= 1e6) return `${signo}${(abs / 1e6).toFixed(abs >= 1e8 ? 0 : 1).replace('.', ',')} M`;
  if (abs >= 1e3) return `${signo}${Math.round(abs / 1e3)} mil`;
  return `${signo}${abs}`;
}

const firmado = (v) => `${v >= 0 ? '+' : '−'}${formatear(Math.abs(v))}`;

/** Gráfico de línea con eje Y (mín., máx. y cero si cae en el rango) y meses en el eje X. */
function grafico(serie) {
  const ancho = 320;
  const alto = 160;
  const izq = 46;
  const der = 8;
  const arriba = 10;
  const abajo = 22;
  const valores = serie.map((x) => x.neto);
  let min = Math.min(...valores);
  let max = Math.max(...valores);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const x = (i) => izq + (serie.length === 1 ? 0 : (i / (serie.length - 1)) * (ancho - izq - der));
  const y = (v) => arriba + (1 - (v - min) / (max - min)) * (alto - arriba - abajo);
  const marcas = [max, min, ...(min < 0 && max > 0 ? [0] : [])];
  const paso = Math.max(1, Math.ceil(serie.length / 6));
  const puntos = serie.map((p, i) => `${x(i).toFixed(1)},${y(p.neto).toFixed(1)}`).join(' ');
  return s(
    'svg',
    {
      class: 'grafico-neto',
      viewBox: `0 0 ${ancho} ${alto}`,
      role: 'img',
      'aria-label': `Patrimonio neto de ${etiquetaMes(serie[0].mes)} a ${etiquetaMes(serie.at(-1).mes)}`,
    },
    marcas.map((v) => [
      s('line', {
        class: v === 0 ? 'eje cero' : 'eje',
        x1: izq,
        x2: ancho - der,
        y1: y(v).toFixed(1),
        y2: y(v).toFixed(1),
      }),
      s(
        'text',
        { class: 'etiqueta', x: izq - 4, y: (y(v) + 3).toFixed(1), 'text-anchor': 'end' },
        compacto(v),
      ),
    ]),
    serie.map((p, i) =>
      i % paso === 0 || i === serie.length - 1
        ? s(
            'text',
            { class: 'etiqueta', x: x(i).toFixed(1), y: alto - 6, 'text-anchor': 'middle' },
            etiquetaMes(p.mes),
          )
        : null,
    ),
    s('polyline', { class: 'linea', points: puntos }),
    serie.map((p, i) =>
      s(
        'circle',
        {
          class: 'punto',
          cx: x(i).toFixed(1),
          cy: y(p.neto).toFixed(1),
          r: i === serie.length - 1 ? 4 : 2.5,
        },
        document.body.classList.contains('discreto')
          ? null
          : s('title', {}, `${etiquetaMes(p.mes)}: ${formatear(p.neto)}`),
      ),
    ),
  );
}

/** Tarjeta "Patrimonio en el tiempo": gráfico, resumen y tabla con la variación mes a mes. */
export function seccionEvolucion(serie) {
  if (serie.length < 2) return null;
  const r = resumenSerie(serie);
  const claseCambio = (v) => (v > 0 ? 'sube' : v < 0 ? 'baja' : '');
  return [
    encabezado('Patrimonio en el tiempo', plural(serie.length, 'mes', 'meses')),
    h(
      'div',
      { class: 'card' },
      grafico(serie),
      h(
        'p',
        { class: `patrimonio-cambio ${claseCambio(r.cambioTotal)}` },
        `${firmado(r.cambioTotal)} desde ${etiquetaMes(serie[0].mes)} (${firmado(r.promedioMensual)} al mes en promedio).`,
      ),
      h(
        'p',
        { class: 'nota' },
        `Mejor mes: ${etiquetaMes(r.mejor.mes)} (${firmado(r.mejor.variacion)}). Peor: ${etiquetaMes(r.peor.mes)} (${firmado(r.peor.variacion)}). Reconstruido desde tu historial; el mes actual va a la fecha.`,
      ),
      h(
        'details',
        { class: 'detalle' },
        h('summary', {}, 'Ver mes a mes'),
        h(
          'div',
          { class: 'tabla-neto-caja' },
          h(
            'table',
            { class: 'tabla tabla-neto' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Mes'), h('th', {}, 'Neto'), h('th', {}, 'Variación'))),
            h(
              'tbody',
              {},
              [...serie]
                .reverse()
                .map((p) =>
                  h(
                    'tr',
                    {},
                    h('td', {}, etiquetaMes(p.mes)),
                    h('td', {}, monto(p.neto)),
                    h(
                      'td',
                      { class: `monto ${claseCambio(p.variacion)}` },
                      p.variacion == null
                        ? '—'
                        : `${firmado(p.variacion)}${p.variacionPct == null ? '' : ` (${p.variacionPct.toString().replace('.', ',')} %)`}`,
                    ),
                  ),
                ),
            ),
          ),
        ),
      ),
    ),
  ];
}

const ESTADO = {
  alcanzada: ['Alcanzada', 'ok'],
  a_tiempo: ['A tiempo', 'ok'],
  atrasada: ['Atrasada', 'mal'],
  sin_fecha: ['Sin fecha', 'sin_datos'],
};

function textoPlan(p) {
  if (p.estado === 'alcanzada') return 'Ya tienes lo que necesitas para esta meta.';
  const ritmo =
    p.ritmo > 0
      ? `Al ritmo de los últimos 3 meses (${formatear(p.ritmo)}/mes) llegas en ${etiquetaMes(p.fechaEstimada)}.`
      : 'En los últimos 3 meses no le has abonado: a este ritmo no llegas.';
  if (p.estado === 'sin_fecha') return `${ritmo} Ponle fecha objetivo para saber cuánto aportar al mes.`;
  const necesario =
    p.mesesRestantes === 0
      ? `La fecha ya pasó; faltan ${formatear(p.restante)}.`
      : `Necesitas ${formatear(p.aporteNecesario)}/mes durante ${plural(p.mesesRestantes, 'mes', 'meses')} (contando este).`;
  return `${necesario} ${ritmo}`;
}

/** Tarjeta "Plan de metas": aporte necesario, fecha estimada y estado de cada meta. */
export function seccionPlanMetas(planes) {
  if (!planes.length) return null;
  const atrasadas = planes.filter((p) => p.estado === 'atrasada').length;
  return [
    encabezado('Plan de metas', atrasadas ? `${atrasadas} atrasada${atrasadas > 1 ? 's' : ''}` : 'al día'),
    h(
      'div',
      { class: 'card' },
      planes.map((p) =>
        h(
          'div',
          { class: `salud-item salud-${ESTADO[p.estado][1]}` },
          h(
            'div',
            { class: 'fila-simple' },
            h('b', {}, p.nombre || 'Meta'),
            h('span', { class: 'salud-valor monto' }, `${formatear(p.actual)} de ${formatear(p.objetivo)}`),
            h('span', { class: `salud-estado salud-${ESTADO[p.estado][1]}` }, ESTADO[p.estado][0]),
          ),
          h(
            'div',
            {
              class: 'meta-barra',
              role: 'progressbar',
              'aria-valuemin': '0',
              'aria-valuemax': '100',
              'aria-valuenow': String(p.porcentaje),
            },
            h('span', { style: { width: `${p.porcentaje}%` } }),
          ),
          h('p', { class: 'salud-consejo' }, textoPlan(p)),
        ),
      ),
    ),
  ];
}
