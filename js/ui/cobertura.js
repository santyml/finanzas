/** Cobertura del año (Movimientos › Importar): qué meses tienen movimientos y cuáles faltan. */

import { h } from './dom.js';
import { plural } from '../domain/fechas.js';
import { mapaCoberturaAnual } from '../domain/cobertura.js';

const ETIQUETA_FUENTE = { correo: 'Correo', csv: 'Extracto', manual: 'Manual', fijo: 'Fijo' };

/** Bloque con la cuadrícula de meses del año de `dia` y una nota con los huecos. */
export function bloqueCobertura(datos, dia) {
  const anio = dia.slice(0, 4);
  const cobertura = mapaCoberturaAnual(datos, Number(anio), dia);
  return [
    h(
      'h3',
      { class: 'separador-bloque' },
      `Cobertura ${anio} · ${cobertura.mesesCubiertos}/${cobertura.mesesTranscurridos} meses`,
    ),
    h(
      'div',
      { class: 'cobertura-grid', role: 'list', 'aria-label': `Cobertura mensual de ${anio}` },
      cobertura.meses.map((m) =>
        h(
          'div',
          {
            class: `cobertura-mes cobertura-mes--${m.estado}`,
            role: 'listitem',
            title: m.cantidad
              ? `${m.nombre}: ${plural(m.cantidad, 'movimiento', 'movimientos')} (${m.fuentes.map((f) => ETIQUETA_FUENTE[f] ?? f).join(', ')})`
              : `${m.nombre}: ${m.estado === 'futuro' ? 'mes futuro' : 'sin movimientos'}`,
          },
          h('span', { class: 'cobertura-nombre' }, m.nombre),
          h('span', { class: 'cobertura-cant' }, m.estado === 'futuro' ? '·' : String(m.cantidad)),
        ),
      ),
    ),
    h(
      'p',
      { class: 'nota' },
      cobertura.mesesVacios.length
        ? `Sin movimientos en: ${cobertura.mesesVacios.join(', ')}.${cobertura.huecos.length ? ` Hay ${plural(cobertura.huecos.length, 'tramo', 'tramos')} de más de 14 días sin registros.` : ''}`
        : 'Tienes movimientos registrados en todos los meses transcurridos del año.',
    ),
  ];
}
