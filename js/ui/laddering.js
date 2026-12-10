/** Simulador de escalera (laddering) de CDT en la sección de Ahorro. Sin innerHTML: respeta la CSP. */

import { h, montar, monto, campo, entradaMonto, encabezado } from './dom.js';
import { aEntero, formatear } from '../domain/money.js';
import { diaBogota, fechaCorta } from '../domain/fechas.js';
import { simularLaddering, interpretarEscalones } from '../domain/laddering.js';

const conAnio = (dia) => `${fechaCorta(dia)} ${dia.slice(0, 4)}`;

function kpi(valor, etiqueta) {
  return h(
    'div',
    { class: 'kpi' },
    h('div', { class: 'kpi-valor monto' }, valor),
    h('div', { class: 'kpi-etiqueta' }, etiqueta),
  );
}

function tabla(encabezados, filas) {
  return h(
    'div',
    { class: 'tabla-scroll' },
    h(
      'table',
      { class: 'tabla' },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          encabezados.map((t) => h('th', { scope: 'col' }, t)),
        ),
      ),
      h(
        'tbody',
        {},
        filas.map((celdas) =>
          h(
            'tr',
            {},
            celdas.map((c) => h('td', {}, c)),
          ),
        ),
      ),
    ),
  );
}

function resultado(r) {
  const c = r.comparacion;
  const mejor = c.diferenciaNeta >= 0;
  return [
    h(
      'div',
      { class: 'panel-kpis' },
      kpi(
        formatear(r.totales.rendimientoNeto),
        `Rendimiento neto de la escalera (${r.totales.rendimientoNetoPct} %)`,
      ),
      kpi(formatear(r.unico.rendimientoNeto), `Un solo CDT a ${r.unico.dias} días`),
    ),
    h(
      'p',
      { class: 'nota' },
      `La escalera ${mejor ? 'rinde' : 'deja de ganar'} ${formatear(Math.abs(c.diferenciaNeta))}${mejor ? ' más' : ''} frente al CDT único, ` +
        `pero el primer dinero vuelve a los ${c.diasPrimeraLiquidez} días (${conAnio(c.primeraLiquidez)}) en vez de a los ${c.diasLiquidezUnico}.`,
    ),
    h('h3', {}, 'Calendario de vencimientos'),
    tabla(
      ['Vence', 'Plazo', 'Tasa EA', 'Capital', 'Interés bruto', 'Retención', 'GMF', 'Recibes'],
      r.calendario.map((x) => [
        conAnio(x.fechaVencimiento),
        `${x.dias} d`,
        `${x.tasaEA} %`,
        monto(x.capital),
        monto(x.interesBruto),
        monto(x.retencion),
        monto(x.gmf),
        monto(x.disponible),
      ]),
    ),
    h(
      'p',
      { class: 'nota' },
      `Totales: interés bruto ${formatear(r.totales.interesBruto)}, retención ${formatear(r.totales.retencion)}, ` +
        `GMF ${formatear(r.totales.gmf)}. CDT único: interés ${formatear(r.unico.interesBruto)}, ` +
        `retención ${formatear(r.unico.retencion)}, GMF ${formatear(r.unico.gmf)}, recibes ${formatear(r.unico.disponible)} el ${conAnio(r.unico.fechaVencimiento)}.`,
    ),
    h('h3', {}, 'Liquidez por mes'),
    tabla(
      ['Mes', 'Te llega', 'Acumulado'],
      r.liquidez.map((l) => [l.mes, monto(l.disponible), monto(l.acumulado)]),
    ),
    h(
      'p',
      { class: 'nota' },
      'Interés compuesto EA en base 365 y retención en la fuente sobre el rendimiento. No supone reinversión de los escalones que vencen. Es una simulación: confirma tasas y condiciones con cada entidad.',
    ),
  ];
}

export function crearLadderingUI() {
  let montado = false;

  function render() {
    const raiz = document.getElementById('vistaLaddering');
    // El formulario no depende de los datos guardados: se arma una vez y conserva lo escrito.
    if (!raiz || montado) return;
    montado = true;
    const montoEl = entradaMonto({ value: '10000000', placeholder: '10000000' });
    const inicio = h('input', { type: 'date', value: diaBogota() });
    const plazos = h('textarea', { rows: '3', spellcheck: 'false', 'aria-describedby': 'ladderAyuda' });
    plazos.value = '90:9, 180:9.5, 360:10, 540:10.5';
    const retencion = h('input', {
      type: 'number',
      inputmode: 'decimal',
      min: '0',
      max: '100',
      step: '0.1',
      value: '4',
    });
    const gmf = h('input', { type: 'checkbox' });
    const salida = h('div', { role: 'status', 'aria-live': 'polite' });

    const calcular = () => {
      try {
        const r = simularLaddering({
          monto: aEntero(montoEl.value),
          fechaInicio: inicio.value,
          escalones: interpretarEscalones(plazos.value),
          retencion: retencion.value === '' ? undefined : Number(retencion.value),
          gmf: gmf.checked,
        });
        montar(salida, resultado(r));
      } catch (e) {
        montar(salida, h('p', { class: 'nota' }, e.message));
      }
    };

    montar(
      raiz,
      h(
        'div',
        { class: 'card' },
        h(
          'details',
          { class: 'detalle' },
          h('summary', {}, 'Simulador de escalera de CDT'),
          h(
            'div',
            { class: 'formulario margen-arriba-chico' },
            encabezado('Escalera de CDT', 'simulador'),
            h(
              'div',
              { class: 'fila-campos' },
              campo('Monto total (COP)', montoEl),
              campo('Fecha de apertura', inicio),
            ),
            campo('Plazos y tasas (días:tasa EA, uno por escalón)', plazos),
            h(
              'div',
              { class: 'mini-hint', id: 'ladderAyuda' },
              'El monto se reparte en partes iguales entre los escalones. Ej.: 90:9, 180:9.5, 360:10, 540:10.5',
            ),
            h(
              'div',
              { class: 'fila-campos' },
              campo('Retención en la fuente (%)', retencion),
              h('label', { class: 'campo' }, gmf, ' Descontar GMF (4 × 1000) al retirar'),
            ),
            h('button', { type: 'button', class: 'btn-ghost', onclick: calcular }, 'Simular'),
            salida,
          ),
        ),
      ),
    );
    calcular();
  }

  return { render };
}
