/** Pantalla de Amortizaciones de préstamos y calculadora de abono a capital. */

import { h, montar, monto, campo, entradaMonto, vacio, encabezado, seguro, selector } from './dom.js';
import { icono } from './iconos.js';
import { aEntero, formatear } from '../domain/money.js';
import { diaBogota } from '../domain/fechas.js';
import {
  tasaMvAEa,
  tablaAmortizacionPrestamo,
  simularAbonoCapital,
  pagarCuotaPrestamo,
} from '../domain/deudas.js';

const pl = (n, s, p) => `${n} ${Math.abs(n) === 1 ? s : p}`;

export function crearAmortizacionUI(ctx) {
  const accion = (fn) => seguro(fn, ctx.toast);
  let formAbierto = false;
  let editandoId = null;
  let activoId = null;
  let abonoUnicoTxt = '2000000';
  let abonoMensualTxt = '0';

  function guardarPrestamo(actual, valores) {
    const nombre = valores.nombre.trim();
    const montoInicial = aEntero(valores.montoInicial);
    const plazoMeses = Math.round(Number(valores.plazoMeses) || 0);
    // Vacío no es 0 %: un préstamo sin tasa escrita mostraría cero intereses.
    const tasaMV = String(valores.tasaMV ?? '').trim() === '' ? NaN : Number(valores.tasaMV);
    const cuotasPagadas = Math.min(plazoMeses, Math.max(0, Math.round(Number(valores.cuotasPagadas) || 0)));
    if (!nombre) throw new Error('Escribe el nombre del préstamo');
    if (!(montoInicial > 0)) throw new Error('El monto inicial debe ser mayor que cero');
    if (!(plazoMeses >= 1 && plazoMeses <= 360)) throw new Error('El plazo debe estar entre 1 y 360 cuotas');
    if (!(tasaMV >= 0 && tasaMV <= 20)) throw new Error('La tasa mensual debe estar entre 0 % y 20 %');

    const datos = ctx.datos();
    datos.prestamos ??= [];
    const registro = {
      id: actual?.id ?? ctx.uid('pr'),
      desde: actual?.desde ?? diaBogota(),
      nombre,
      montoInicial,
      plazoMeses,
      tasaMV,
      cuotasPagadas,
    };
    if (actual) Object.assign(actual, registro);
    else {
      datos.prestamos.push(registro);
      activoId = registro.id;
    }
  }

  function formularioPrestamo(actual) {
    const nombre = h('input', {
      type: 'text',
      placeholder: 'Ej. JFK Cooperativa',
      value: actual?.nombre ?? '',
    });
    const montoIn = entradaMonto({
      placeholder: '25000000',
      value: actual?.montoInicial ?? '',
    });
    const plazoIn = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '1',
      max: '360',
      placeholder: '36',
      value: actual?.plazoMeses ?? '',
    });
    const tasaIn = h('input', {
      type: 'number',
      inputmode: 'decimal',
      min: '0',
      step: '0.0001',
      placeholder: '1.4374',
      value: actual?.tasaMV ?? '',
    });
    const pagadasIn = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '0',
      max: '360',
      placeholder: '9',
      value: actual?.cuotasPagadas ?? '0',
    });

    const guardar = accion(async () => {
      guardarPrestamo(actual, {
        nombre: nombre.value,
        montoInicial: montoIn.value,
        plazoMeses: plazoIn.value,
        tasaMV: tasaIn.value,
        cuotasPagadas: pagadasIn.value,
      });
      formAbierto = false;
      editandoId = null;
      await ctx.guardar();
      ctx.toast(actual ? 'Préstamo actualizado' : 'Préstamo agregado');
      ctx.renderAll();
    });

    return h(
      'div',
      { class: 'formulario' },
      campo('Nombre del préstamo', nombre),
      campo('Monto inicial (COP)', montoIn),
      campo('Plazo total (cuotas)', plazoIn),
      campo('Tasa mensual (% MV, ej. 1.4374)', tasaIn),
      campo('Cuotas ya pagadas', pagadasIn),
      h('button', { type: 'button', class: 'btn-accent', onclick: guardar }, 'Guardar préstamo'),
    );
  }

  function vistaDetallePrestamo(prestamo) {
    const estado = tablaAmortizacionPrestamo(prestamo);
    // De dónde sale la cuota: así baja la cuenta y el interés cuenta como gasto del mes.
    const cuentaCuota = selector(
      [
        ...ctx.datos().accounts.map((a) => [a.id, `Pagar desde ${a.name}`]),
        ['', 'Solo marcar (el banco ya la registró)'],
      ],
      ctx.datos().accounts[0]?.id ?? '',
      { 'aria-label': 'Cuenta desde la que pagas la cuota' },
    );
    const pct = Math.round((estado.cuotasPagadas / prestamo.plazoMeses) * 100);
    const barra = h('div', { class: 'amort-barra-fill' });
    barra.style.setProperty('width', `${Math.max(pct, 3)}%`);

    const abonoUnicoIn = entradaMonto({
      placeholder: 'Ej. 2000000',
      value: abonoUnicoTxt,
      'aria-label': 'Abono extra hoy',
    });
    const abonoMensualIn = entradaMonto({
      placeholder: 'Ej. 200000',
      value: abonoMensualTxt,
      'aria-label': 'Abono extra mensual',
    });
    const resultadoSim = h('div', { class: 'amort-sim-salida', role: 'status' });

    const recalcular = () => {
      abonoUnicoTxt = abonoUnicoIn.value;
      abonoMensualTxt = abonoMensualIn.value;
      const sim = simularAbonoCapital({
        ...prestamo,
        abonoUnico: aEntero(abonoUnicoTxt),
        abonoMensual: aEntero(abonoMensualTxt),
      });
      montar(
        resultadoSim,
        h(
          'div',
          { class: 'amort-opciones' },
          h(
            'div',
            { class: 'amort-opcion amort-opcion-rec' },
            h('div', { class: 'amort-opcion-tag' }, 'Opción 1 · Reducir plazo (recomendada)'),
            h(
              'div',
              { class: 'amort-opcion-dato con-cifras' },
              `Terminas en ${pl(sim.reducirPlazo.cuotasNuevas, 'cuota', 'cuotas')} (ahorras ${pl(sim.reducirPlazo.cuotasAhorradas, 'mes', 'meses')})`,
            ),
            h(
              'div',
              { class: 'nota con-cifras' },
              `Cuota mensual: ${formatear(sim.reducirPlazo.cuotaNueva)} · Ahorras ${formatear(sim.reducirPlazo.interesesAhorrados)} en intereses.`,
            ),
          ),
          h(
            'div',
            { class: 'amort-opcion' },
            h('div', { class: 'amort-opcion-tag' }, 'Opción 2 · Reducir cuota'),
            h(
              'div',
              { class: 'amort-opcion-dato con-cifras' },
              `Nueva cuota: ${formatear(sim.reducirCuota.cuotaNueva)}/mes (baja ${formatear(sim.reducirCuota.ahorroMensualCuota)})`,
            ),
            h(
              'div',
              { class: 'nota con-cifras' },
              `Sigues a ${pl(sim.reducirCuota.cuotasNuevas, 'cuota', 'cuotas')} · Ahorras ${formatear(sim.reducirCuota.interesesAhorrados)} en intereses.`,
            ),
          ),
        ),
      );
    };
    abonoUnicoIn.addEventListener('input', recalcular);
    abonoMensualIn.addEventListener('input', recalcular);
    recalcular();

    return h(
      'div',
      { class: 'formulario' },
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'amort-cab' },
          h(
            'div',
            {},
            h('h3', { class: 'amort-titulo' }, prestamo.nombre),
            h(
              'div',
              { class: 'nota' },
              `${prestamo.cuotasPagadas} de ${prestamo.plazoMeses} cuotas (${pct}%) · ${prestamo.tasaMV}% MV (${tasaMvAEa(prestamo.tasaMV).toFixed(2)}% EA)`,
            ),
          ),
          cuentaCuota,
          h(
            'div',
            { class: 'btn-row' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn-mini',
                onclick: accion(async () => {
                  const datos = ctx.datos();
                  const r = pagarCuotaPrestamo(datos, prestamo, {
                    accountId: cuentaCuota.value || null,
                    fecha: diaBogota(),
                    nuevoId: () => ctx.uid('t'),
                  });
                  await ctx.guardar();
                  ctx.toast(
                    cuentaCuota.value
                      ? `Cuota ${prestamo.cuotasPagadas}/${prestamo.plazoMeses} pagada: ${formatear(r.capital)} a capital y ${formatear(r.interes)} de intereses`
                      : `Cuota ${prestamo.cuotasPagadas}/${prestamo.plazoMeses} marcada, sin movimiento`,
                  );
                  ctx.renderAll();
                }),
              },
              '+1 cuota',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn-mini',
                onclick: () => {
                  editandoId = prestamo.id;
                  formAbierto = true;
                  ctx.renderAll();
                },
              },
              icono('editar'),
              'Editar',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn-mini peligro',
                onclick: accion(async () => {
                  // Las mismas reglas de "Otras deudas": con cuotas pagadas y saldo es una deuda real;
                  // saldado, se archiva para que los meses pasados conserven su pasivo.
                  const { saldoActual } = tablaAmortizacionPrestamo(prestamo);
                  const pagadas = Number(prestamo.cuotasPagadas) || 0;
                  if (pagadas > 0 && saldoActual > 0)
                    throw new Error(
                      `${prestamo.nombre} todavía debe ${formatear(saldoActual)}. Registra las cuotas que faltan (o corrige el préstamo) antes de eliminarlo.`,
                    );
                  if (
                    !(await ctx.preguntar(
                      `¿Eliminar el préstamo "${prestamo.nombre}"?${saldoActual > 0 ? ` Tu pasivo bajará ${formatear(saldoActual)}.` : ''}`,
                    ))
                  )
                    return;
                  if (pagadas > 0) prestamo.eliminada = diaBogota();
                  else
                    ctx.datos().prestamos = (ctx.datos().prestamos ?? []).filter((p) => p.id !== prestamo.id);
                  activoId = null;
                  await ctx.guardar();
                  ctx.renderAll();
                }),
              },
              icono('eliminar'),
              'Eliminar',
            ),
          ),
        ),
        h('div', { class: 'amort-barra' }, barra),
        h(
          'div',
          { class: 'summary-cards margen-arriba-chico' },
          h(
            'div',
            { class: 'summary-card' },
            h('div', { class: 'label' }, 'Debes hoy'),
            h('div', { class: 'value' }, monto(estado.saldoActual)),
          ),
          h(
            'div',
            { class: 'summary-card' },
            h('div', { class: 'label' }, 'Capital pago'),
            h('div', { class: 'value' }, monto(estado.capitalPagado)),
          ),
          h(
            'div',
            { class: 'summary-card' },
            h('div', { class: 'label' }, 'Cuota fija'),
            h('div', { class: 'value' }, monto(estado.cuotaMensual)),
          ),
        ),
        h(
          'p',
          { class: 'nota con-cifras' },
          `Llevas pagados ${formatear(estado.interesesPagados)} en intereses. En las ${pl(estado.cuotasRestantes, 'cuota restante', 'cuotas restantes')} pagarías ${formatear(estado.interesesRestantes)} más en intereses si no haces abonos extra.`,
        ),
      ),
      h(
        'div',
        { class: 'card formulario' },
        encabezado('Calculadora de abono a capital'),
        h(
          'div',
          { class: 'fila-campos' },
          campo('Abono extra hoy', abonoUnicoIn),
          campo('Extra cada mes', abonoMensualIn),
        ),
        resultadoSim,
      ),
      h(
        'div',
        { class: 'card' },
        h(
          'details',
          { class: 'detalle' },
          h('summary', {}, `Tabla de amortización (${prestamo.plazoMeses} cuotas)`),
          h(
            'div',
            { class: 'amort-tabla-wrap' },
            h(
              'table',
              { class: 'amort-tabla' },
              h(
                'thead',
                {},
                h(
                  'tr',
                  {},
                  h('th', {}, '#'),
                  h('th', {}, 'Cuota'),
                  h('th', {}, 'Capital'),
                  h('th', {}, 'Interés'),
                  h('th', {}, 'Saldo'),
                ),
              ),
              h(
                'tbody',
                {},
                estado.tabla.map((r) =>
                  h(
                    'tr',
                    { class: r.pagada ? 'amort-pagada' : '' },
                    h('td', {}, `${r.cuotaNum}${r.pagada ? ' ✓' : ''}`),
                    h('td', { class: 'monto' }, formatear(r.cuota)),
                    h('td', { class: 'monto' }, formatear(r.capital)),
                    h('td', { class: 'monto' }, formatear(r.interes)),
                    h('td', { class: 'monto' }, formatear(r.saldo)),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function render() {
    const datos = ctx.datos();
    const prestamos = (datos.prestamos ?? []).filter((p) => !p.eliminada);
    if (activoId && !prestamos.some((p) => p.id === activoId)) activoId = null;
    if (!activoId && prestamos.length) activoId = prestamos[0].id;
    const actual = prestamos.find((p) => p.id === activoId) ?? null;
    const editando = editandoId ? (prestamos.find((p) => p.id === editandoId) ?? null) : null;

    const barraSelector =
      prestamos.length > 1
        ? h(
            'div',
            { class: 'filtros', role: 'group', 'aria-label': 'Seleccionar préstamo' },
            prestamos.map((p) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'filtro',
                  'aria-pressed': String(p.id === activoId),
                  onclick: () => {
                    activoId = p.id;
                    ctx.renderAll();
                  },
                },
                p.nombre,
              ),
            ),
          )
        : null;

    return h(
      'div',
      { class: 'formulario' },
      encabezado(
        'Amortización de préstamos',
        `${prestamos.length} ${prestamos.length === 1 ? 'crédito' : 'créditos'}`,
      ),
      barraSelector,
      actual
        ? vistaDetallePrestamo(actual)
        : h(
            'div',
            { class: 'card formulario' },
            vacio(
              'Sin préstamos configurados',
              'Registra tu crédito (ej. JFK $25M a 36 cuotas) para ver tu progreso y simular abonos a capital.',
            ),
          ),
      h(
        'div',
        { class: 'card' },
        h(
          'details',
          {
            class: 'detalle',
            open: formAbierto,
            ontoggle: (e) => {
              formAbierto = e.target.open;
              // Cancelar una edición rehace el formulario: si no, "Agregar" guardaría encima del
              // préstamo que se estaba editando.
              if (!formAbierto && editandoId) {
                editandoId = null;
                ctx.renderAll();
              }
            },
          },
          h('summary', {}, editando ? `Editar ${editando.nombre}` : 'Agregar préstamo'),
          formularioPrestamo(editando),
        ),
      ),
    );
  }

  return { render };
}
