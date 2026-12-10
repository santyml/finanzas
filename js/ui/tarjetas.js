/** Pantalla de tarjetas, deudas, simulador, flujo de caja y comparador con CDT. */

import { olvidarMedioDePago } from '../domain/fijos.js';
import {
  h,
  montar,
  monto,
  campo,
  entradaMonto,
  selector,
  vacio,
  encabezado,
  seguro,
  graficoLineas,
} from './dom.js';
import { icono } from './iconos.js';
import { aEntero, formatear, sumar } from '../domain/money.js';
import { diaBogota } from '../domain/fechas.js';
import {
  saldoTarjeta,
  guardarExtractoTarjeta,
  cupoDisponible,
  utilizacion,
  proximasFechas,
  cortePorPagar,
  limiteDePago,
  alertasTarjeta,
  estadoDiferida,
  cuotasAdelantadas,
  amortizacionDiferida,
  pagoEsperadoCiclo,
  minimoTarjeta,
  costoPagoMinimo,
  tasaMensual,
  actualizarCiclos,
  cicloVigente,
} from '../domain/tarjetas.js';
import {
  compararEstrategias,
  flujoCaja,
  pagarVsCdt,
  deudasDelUsuario,
  compromisosDeDeuda,
  tablaAmortizacionPrestamo,
} from '../domain/deudas.js';
import {
  avanceDiferida,
  fechaDeCompra,
  proponerCausacionTodas,
  aplicarCausacion,
  cuotasCausadasDe,
} from '../domain/causacion.js';
import { crearAmortizacionUI } from './amortizacion.js';
import { recurrentesSinFijo, cobrosFijosDelMes } from '../domain/proyeccion.js';
import { saldoCuenta, saldoDeuda, movimientosHasta } from '../domain/movimientos.js';
import { promediosMensuales, ingresoEsperadoDelMes } from '../domain/salud.js';

// Par categórico validado (azul/aqua), distinto de los colores de ingreso/gasto/marca.
const COLORES = { avalancha: '#3987E5', bola_de_nieve: '#C98500' };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** `2026-11-15` → `15 de nov`. */
const fechaLegible = (dia) => `${Number(dia.slice(8, 10))} de ${MESES[Number(dia.slice(5, 7)) - 1]}`;

export function crearTarjetasUI(ctx) {
  const accion = (fn) => seguro(fn, ctx.toast);
  let formularioAbierto = false;
  let presupuestoSim = '';
  let subtab = null;
  const amortizacionUI = crearAmortizacionUI(ctx);

  const nuevaTarjeta = () => {
    const alias = h('input', { type: 'text', placeholder: 'Visa Bancolombia' });
    const ultimos4 = h('input', {
      type: 'text',
      inputmode: 'numeric',
      maxlength: '4',
      pattern: '\\d{4}',
      placeholder: '1234',
      autocomplete: 'off',
    });
    const franquicia = selector(
      [
        ['Visa', 'Visa'],
        ['Mastercard', 'Mastercard'],
        ['Amex', 'American Express'],
        ['Otra', 'Otra'],
      ],
      'Visa',
    );
    const cupo = entradaMonto({ placeholder: '5000000' });
    const saldo = entradaMonto({ placeholder: '0' });
    const corte = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '1',
      max: '31',
      placeholder: '15',
    });
    const limite = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '1',
      max: '31',
      placeholder: '30',
    });
    const tasa = h('input', {
      type: 'number',
      inputmode: 'decimal',
      min: '0',
      step: '0.01',
      placeholder: '26.82',
    });
    const manejo = entradaMonto({ placeholder: '0' });
    const guardar = accion(async () => {
      const d = {
        alias: alias.value.trim(),
        ultimos4: ultimos4.value.trim(),
        diaCorte: Number(corte.value),
        diaLimitePago: Number(limite.value),
        tasaEA: Number(tasa.value),
        cupoTotal: aEntero(cupo.value),
      };
      if (!d.alias) throw new Error('Escribe un alias');
      if (!/^\d{4}$/.test(d.ultimos4)) throw new Error('Escribe solo los últimos 4 dígitos');
      if (!(d.diaCorte >= 1 && d.diaCorte <= 31 && d.diaLimitePago >= 1 && d.diaLimitePago <= 31))
        throw new Error('Los días deben estar entre 1 y 31');
      if (!(d.cupoTotal > 0)) throw new Error('Escribe el cupo total');
      if (!(tasa.value !== '' && d.tasaEA >= 0)) throw new Error('Escribe la tasa efectiva anual');
      ctx.datos().tarjetas.push({
        ...d,
        id: ctx.uid('c'),
        // El banco no se pregunta: se reconoce por el nombre (alias) al importar extractos.
        banco: '',
        franquicia: franquicia.value,
        saldoInicial: aEntero(saldo.value),
        cuotaManejo: aEntero(manejo.value),
        estado: 'activa',
      });
      formularioAbierto = false;
      await ctx.guardar();
      ctx.toast('Tarjeta guardada');
      ctx.renderAll();
    });
    return h(
      'div',
      { class: 'formulario' },
      campo('Alias', alias),
      campo('Últimos 4 dígitos', ultimos4),
      campo('Franquicia', franquicia),
      campo('Cupo total', cupo),
      campo('Deuda actual', saldo),
      campo('Día de corte', corte),
      campo('Día límite de pago', limite),
      campo('Tasa efectiva anual (%)', tasa),
      campo('Cuota de manejo mensual', manejo),
      h(
        'p',
        { class: 'nota' },
        'Nunca escribas el número completo, el CVV ni claves. La app no los necesita.',
      ),
      h('button', { class: 'btn-accent', onclick: guardar }, 'Guardar tarjeta'),
    );
  };

  function formPago(t, saldo) {
    const datos = ctx.datos();
    if (!datos.accounts.length)
      return h('p', { class: 'nota' }, 'Crea una cuenta en Ahorro para registrar pagos.');
    const cuenta = selector(
      datos.accounts.map((a) => [a.id, a.name]),
      datos.accounts[0].id,
    );
    const valor = entradaMonto({ placeholder: 'Monto', 'aria-label': 'Monto del pago' });
    // Pago esperado: mínimo del extracto o cuotas que se facturan + mínimo estimado del resto.
    const esperado = pagoEsperadoCiclo(t, datos, diaBogota());
    const minimo = minimoTarjeta(t, datos, diaBogota());
    const registrar = accion(async () => {
      const amount = aEntero(valor.value);
      if (amount <= 0) throw new Error('Escribe el monto del pago');
      const c = datos.accounts.find((a) => a.id === cuenta.value);
      const disponible = saldoCuenta(c, movimientosHasta(datos.transactions, diaBogota()));
      if (
        amount > disponible &&
        !(await ctx.preguntar(`La cuenta tiene ${formatear(disponible)}, menos que el pago. ¿Continuar?`))
      )
        return;
      if (
        amount > saldo &&
        !(await ctx.preguntar(
          `El pago supera la deuda de ${formatear(saldo)} y dejaría saldo a favor. ¿Continuar?`,
        ))
      )
        return;
      datos.transactions.push({
        id: ctx.uid('t'),
        date: diaBogota(),
        type: 'pago_tarjeta',
        amount,
        accountId: c.id,
        tarjetaId: t.id,
        category: '',
        note: '',
        origen: 'manual',
        estado: 'confirmado',
        fuentes: [],
      });
      datos.ciclos = actualizarCiclos(datos.ciclos, datos.transactions, t.id);
      await ctx.guardar();
      ctx.toast('Pago registrado. No cuenta como gasto.');
      ctx.renderAll();
    });
    return h(
      'div',
      { class: 'formulario' },
      campo('Desde', cuenta),
      valor,
      h(
        'div',
        { class: 'btn-row' },
        // Con el extracto ya cubierto no se sugiere otro pago: solo el total, si quiere abonar.
        esperado.fuente === 'pagado'
          ? h('span', { class: 'nota' }, 'Extracto pagado')
          : h(
              'button',
              {
                class: 'btn-ghost',
                onclick: () => {
                  valor.value = minimo;
                },
              },
              `${esperado.fuente === 'extracto' ? 'Lo que falta del mínimo' : 'Pago esperado'} ${formatear(minimo)}`,
            ),
        h(
          'button',
          {
            class: 'btn-ghost',
            onclick: () => {
              valor.value = Math.max(0, saldo);
            },
          },
          'Total',
        ),
      ),
      h('button', { class: 'btn-accent', onclick: registrar }, 'Registrar pago'),
    );
  }

  function formExtracto(t) {
    // El corte y el límite del mismo extracto (el que se paga en el próximo límite).
    const porPagar = cortePorPagar(t);
    const fechaCorte = h('input', { type: 'date', value: porPagar.corte });
    const limite = h('input', { type: 'date', value: porPagar.limitePago });
    const total = entradaMonto({ placeholder: 'Pago total' });
    const minimo = entradaMonto({ placeholder: 'Pago mínimo' });
    const interes = entradaMonto({ placeholder: 'Intereses cobrados' });
    const guardar = accion(async () => {
      const datos = ctx.datos();
      if (!fechaCorte.value || !limite.value) throw new Error('Escribe las fechas del extracto');
      if (limite.value < fechaCorte.value) throw new Error('La fecha límite no puede ser anterior al corte');
      if (aEntero(total.value) <= 0) throw new Error('Escribe el pago total del extracto');
      if (aEntero(minimo.value) > aEntero(total.value))
        throw new Error('El pago mínimo no puede superar el total');
      const { nuevo } = guardarExtractoTarjeta(
        datos,
        t,
        {
          fechaCorte: fechaCorte.value,
          fechaLimitePago: limite.value,
          pagoTotal: aEntero(total.value),
          pagoMinimo: aEntero(minimo.value),
          intereses: aEntero(interes.value),
        },
        () => ctx.uid('ci'),
      );
      await ctx.guardar();
      ctx.toast(nuevo ? 'Extracto guardado' : 'Extracto de ese corte corregido');
      ctx.renderAll();
    });
    return h(
      'details',
      { class: 'detalle' },
      h('summary', {}, 'Registrar extracto'),
      h(
        'div',
        { class: 'formulario' },
        campo('Fecha de corte', fechaCorte),
        campo('Fecha límite', limite),
        campo('Pago total', total),
        campo('Pago mínimo', minimo),
        campo('Intereses', interes),
        h('button', { class: 'btn-ghost', onclick: guardar }, 'Guardar extracto'),
      ),
    );
  }

  function tarjetaVisual(t) {
    const datos = ctx.datos();
    const saldo = saldoTarjeta(t, movimientosHasta(datos.transactions, diaBogota()));
    const uso = utilizacion(t, saldo);
    const fechas = proximasFechas(t);
    const ciclo = cicloVigente(datos.ciclos, t.id);
    const alertas = alertasTarjeta(t, saldo, { cicloActual: ciclo });
    // El mismo pago esperado de "Lo que falta del mínimo": si el extracto exige más, la simulación arranca con él.
    const esperado = saldo > 0 ? pagoEsperadoCiclo(t, datos) : null;
    const costo =
      saldo > 0
        ? costoPagoMinimo(saldo, t.tasaEA || 0, {
            primerPago: esperado?.fuente === 'extracto' ? esperado.monto : 0,
          })
        : null;
    const diferidas = datos.comprasDiferidas.filter((c) => {
      if (c.tarjetaId !== t.id) return false;
      try {
        return estadoDiferida(c, datos.transactions).restantes > 0;
      } catch {
        return false;
      }
    });
    const etiquetaUso = { verde: 'uso sano', ambar: 'uso medio', rojo: 'uso alto' }[uso.color];
    return h(
      'article',
      { class: 'tarjeta-visual' },
      h(
        'div',
        { class: 'tv-cara' },
        h('div', { class: 'tv-alias' }, t.alias),
        h('div', { class: 'tv-deuda' }, h('small', {}, 'Debes hoy'), monto(saldo)),
        h('div', { class: 'tv-numero' }, `•••• ${t.ultimos4}`),
      ),
      h(
        'div',
        { class: 'tv-cifras' },
        h('div', {}, h('small', {}, 'Cupo disponible'), monto(cupoDisponible(t, saldo))),
        h('div', {}, h('small', {}, 'Cupo total'), monto(t.cupoTotal)),
      ),
      h(
        'div',
        {
          class: 'barra-uso',
          role: 'progressbar',
          'aria-valuenow': String(Math.min(100, uso.porcentaje)),
          'aria-valuemin': '0',
          'aria-valuemax': '100',
          'aria-label': `Utilización del cupo: ${uso.porcentaje} %, ${etiquetaUso}`,
        },
        h('div', {
          class: `barra-uso-relleno ${uso.color}`,
          style: { width: `${Math.min(100, uso.porcentaje)}%` },
        }),
      ),
      h(
        'p',
        { class: 'nota' },
        `${uso.porcentaje} % de uso (${etiquetaUso}). Corte el ${fechaLegible(fechas.corte)}. Paga antes del ${fechaLegible(fechas.limitePago)}.`,
      ),
      alertas.map((a) =>
        h('div', { class: `chip ${a.nivel === 'urgente' ? 'chip-urgente' : 'chip-aviso'}` }, a.mensaje),
      ),
      costo
        ? h(
            'p',
            { class: 'nota' },
            costo.liquidable
              ? `Pagando solo el mínimo: ${costo.meses} meses y ${formatear(costo.intereses)} en intereses, a ${(tasaMensual(t.tasaEA || 0) * 100).toFixed(2)} % mensual.`
              : 'Con el pago mínimo estimado, esta deuda no se terminaría de pagar.',
          )
        : null,
      diferidas.length
        ? h(
            'div',
            {},
            h('h3', {}, 'Compras a cuotas'),
            diferidas.map((c) => filaDiferida(c, t)),
            botonCausar(t),
          )
        : null,
      h('details', { class: 'detalle' }, h('summary', {}, 'Registrar pago'), formPago(t, saldo)),
      formExtracto(t),
      h(
        'button',
        {
          class: 'btn-ghost peligro',
          onclick: accion(async () => {
            // Cerrarla con deuda la sacaría del pasivo y el patrimonio subiría sin pagar nada.
            const debe = saldoTarjeta(t, movimientosHasta(ctx.datos().transactions, diaBogota()));
            if (debe > 0)
              throw new Error(
                `${t.alias} todavía debe ${formatear(debe)}. Registra el pago antes de cerrarla.`,
              );
            // Con saldo a favor, cerrarla escondería ese dinero: primero hay que recuperarlo.
            if (debe < 0)
              throw new Error(
                `${t.alias} tiene ${formatear(-debe)} a favor. Pide el reembolso y regístralo antes de cerrarla.`,
              );
            if (
              !(await ctx.preguntar(`¿Cerrar ${t.alias}? Deja de sumar al pasivo; su historial se conserva.`))
            )
              return;
            t.estado = 'cerrada';
            olvidarMedioDePago(ctx.datos(), { tarjetaId: t.id });
            await ctx.guardar();
            ctx.renderAll();
          }),
        },
        'Cerrar tarjeta',
      ),
    );
  }

  /** Propone causar intereses y avanzar cuotas según los cortes; idempotente. */
  function botonCausar(t) {
    const datos = ctx.datos();
    const propuestas = proponerCausacionTodas(
      { ...datos, comprasDiferidas: datos.comprasDiferidas.filter((c) => c.tarjetaId === t.id) },
      { hoy: diaBogota(), nuevoId: () => ctx.uid('t') },
    );
    if (!propuestas.length) return null;
    const total = propuestas.reduce(
      (s, p) => s + p.movimientos.reduce((a, m) => a + aEntero(m.amount), 0),
      0,
    );
    return h(
      'button',
      {
        class: 'btn-ghost btn-envolver',
        onclick: accion(async () => {
          const r = aplicarCausacion(datos, propuestas);
          await ctx.guardar();
          ctx.toast(`Cuotas al día: ${r.cuotas} cuota(s) y ${formatear(r.intereses)} de intereses causados`);
          ctx.renderAll();
        }),
      },
      ['Poner cuotas al día (', monto(total), ' de intereses)'],
    );
  }

  function filaDiferida(c, t) {
    const tx = ctx.datos().transactions;
    // "Saldo" es lo que esta compra suma a "Debes hoy": capital tras las cuotas pagadas más el
    // interés ya causado que aún no se paga.
    const e = estadoDiferida(c, tx);
    const mov = tx.find((x) => x.id === c.movimientoId);
    const { valorCuota, totalIntereses } = amortizacionDiferida(c);
    const av = t?.diaCorte
      ? avanceDiferida(c, t, { hoy: diaBogota(), fechaCompra: fechaDeCompra(c, tx) })
      : null;
    return h(
      'div',
      { class: 'fila-simple' },
      h(
        'div',
        {},
        h('b', {}, mov?.comercio || 'Compra'),
        h(
          'div',
          { class: 'nota' },
          `Cuota ${formatear(valorCuota)}, pagadas ${e.cuotasPagadas} de ${c.nCuotas}, facturadas ${e.cuotasCausadas}. Saldo ${formatear(e.saldoPendiente)}${e.interesPorPagar > 0 ? ` (incluye ${formatear(e.interesPorPagar)} de intereses causados)` : ''}. Intereses totales ${formatear(totalIntereses)}.`,
        ),
        av
          ? h(
              'div',
              { class: 'nota' },
              av.cuotaActual > 0
                ? `Cuota ${av.cuotaActual} de ${av.nCuotas} según cortes. Interés del periodo ${formatear(av.interesPeriodo)}. Capital pendiente ${formatear(av.saldoCapital)}.`
                : `Cuota 1 de ${av.nCuotas} se factura el ${fechaLegible(av.proximoCorte)}.`,
            )
          : null,
        cuotasAdelantadas(c, tx) > 0
          ? h(
              'div',
              { class: 'nota aviso' },
              `Hay ${cuotasAdelantadas(c, tx)} cuota(s) marcadas como pagadas que aún no se facturan. Si no las adelantaste, ajústalas: tu deuda se ve menor de lo que es.`,
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn-mini',
                  onclick: accion(async () => {
                    c.cuotasPagadas = e.cuotasCausadas;
                    await ctx.guardar();
                    ctx.renderAll();
                  }),
                },
                `Dejar ${e.cuotasCausadas} pagadas`,
              ),
            )
          : null,
      ),
      h(
        'button',
        {
          class: 'btn-ghost',
          onclick: accion(async () => {
            // Solo marca la cuota como pagada: la causación lleva su propio contador.
            const n = Number(c.nCuotas);
            if ((Number(c.cuotasPagadas) || 0) >= n) return;
            c.cuotasPagadas = (Number(c.cuotasPagadas) || 0) + 1;
            await ctx.guardar();
            ctx.renderAll();
          }),
        },
        '+1 cuota',
      ),
    );
  }

  /* ---------- Otras deudas ---------- */
  /**
   * Abono a un préstamo. De cada pago, una parte es interés (gasto del mes) y el resto baja la
   * deuda; por eso se guardan como dos movimientos. Se sugiere el interés de un mes.
   */
  function formAbonoDeuda(d, saldoHoy) {
    const datos = ctx.datos();
    if (!datos.accounts.length)
      return h('p', { class: 'nota' }, 'Crea una cuenta en Ahorro para registrar abonos.');
    const cuenta = selector(
      datos.accounts.map((a) => [a.id, a.name]),
      datos.accounts[0].id,
    );
    const valor = entradaMonto({ placeholder: formatear(d.pagoMinimo || 0) });
    const interes = entradaMonto({ value: String(Math.round(saldoHoy * tasaMensual(d.tasaEA || 0))) });
    const registrar = accion(async () => {
      const total = aEntero(valor.value);
      if (total <= 0) throw new Error('Escribe cuánto pagaste');
      const parteInteres = Math.min(Math.max(0, aEntero(interes.value)), total);
      const capital = total - parteInteres;
      if (capital > saldoHoy)
        throw new Error(
          `El abono a capital (${formatear(capital)}) supera lo que debes (${formatear(saldoHoy)})`,
        );
      const c = datos.accounts.find((a) => a.id === cuenta.value);
      const disponible = saldoCuenta(c, movimientosHasta(datos.transactions, diaBogota()));
      if (
        total > disponible &&
        !(await ctx.preguntar(`La cuenta tiene ${formatear(disponible)}, menos que el pago. ¿Continuar?`))
      )
        return;
      const base = {
        date: diaBogota(),
        accountId: c.id,
        deudaId: d.id,
        tarjetaId: null,
        comercio: '',
        note: '',
        origen: 'manual',
        estado: 'confirmado',
        fuentes: [],
        // Capital e interés son un solo débito en el banco: así el extracto los reconoce juntos.
        pagoId: ctx.uid('pg'),
      };
      if (parteInteres > 0)
        datos.transactions.push({
          ...base,
          id: ctx.uid('t'),
          type: 'interes',
          amount: parteInteres,
          category: 'Deudas',
        });
      if (capital > 0)
        datos.transactions.push({
          ...base,
          id: ctx.uid('t'),
          type: 'pago_deuda',
          amount: capital,
          category: '',
        });
      await ctx.guardar();
      ctx.toast(
        `Abono registrado: ${formatear(capital)} a capital y ${formatear(parteInteres)} de intereses`,
      );
      ctx.renderAll();
    });
    return h(
      'div',
      { class: 'formulario' },
      campo('Desde', cuenta),
      campo('Valor total que pagaste', valor),
      campo('De ese valor, intereses', interes),
      h(
        'p',
        { class: 'nota' },
        'Solo los intereses cuentan como gasto; el resto baja la deuda. El valor sugerido es el interés de un mes: ajústalo con tu extracto si es distinto.',
      ),
      h('button', { class: 'btn-accent', onclick: registrar }, 'Registrar abono'),
    );
  }

  function vistaDeudas() {
    const datos = ctx.datos();
    const nombre = h('input', { type: 'text', placeholder: 'Préstamo de libranza' });
    const tipo = selector(
      [
        ['prestamo', 'Préstamo'],
        ['libranza', 'Libranza'],
        ['consumo', 'Consumo'],
        ['informal', 'Informal'],
      ],
      'prestamo',
    );
    const saldo = entradaMonto({ placeholder: 'Saldo' });
    const tasa = h('input', {
      type: 'number',
      inputmode: 'decimal',
      min: '0',
      step: '0.01',
      placeholder: 'Tasa EA %',
    });
    const pago = entradaMonto({ placeholder: 'Pago mensual mínimo' });
    const agregar = accion(async () => {
      if (!nombre.value.trim() || aEntero(saldo.value) <= 0 || tasa.value === '')
        throw new Error('Completa nombre, saldo y tasa');
      if (!(Number(tasa.value) >= 0 && Number(tasa.value) <= 200))
        throw new Error('La tasa debe estar entre 0 % y 200 % EA');
      if (aEntero(pago.value) < 0) throw new Error('El pago mínimo no puede ser negativo');
      datos.deudas.push({
        id: ctx.uid('de'),
        desde: diaBogota(),
        nombre: nombre.value.trim(),
        tipo: tipo.value,
        saldo: aEntero(saldo.value),
        tasaEA: Number(tasa.value),
        pagoMinimo: aEntero(pago.value),
      });
      await ctx.guardar();
      ctx.renderAll();
    });
    return h(
      'div',
      {},
      encabezado('Otras deudas', 'pasivo'),
      h(
        'div',
        { class: 'card' },
        // Los préstamos con tabla de amortización también son pasivo: se listan aquí y se manejan en Amortizaciones.
        (datos.prestamos ?? [])
          .filter((p) => !p.eliminada)
          .map((p) => {
            const e = tablaAmortizacionPrestamo(p);
            return h(
              'div',
              { class: 'presupuesto' },
              h('div', { class: 'fila-simple' }, h('span', {}, p.nombre), monto(e.saldoActual)),
              h(
                'div',
                { class: 'nota' },
                `Préstamo con amortización: ${e.cuotasRestantes} de ${p.plazoMeses} cuotas por pagar. Se maneja en Amortizaciones.`,
              ),
            );
          }),
        datos.deudas.some((d) => !d.eliminada)
          ? datos.deudas
              .filter((d) => !d.eliminada)
              .map((d) => {
                const saldoHoy = saldoDeuda(d, movimientosHasta(datos.transactions, diaBogota()));
                const pagado = aEntero(d.saldo) - saldoHoy;
                return h(
                  'div',
                  { class: 'presupuesto' },
                  h(
                    'div',
                    { class: 'fila-simple' },
                    h(
                      'div',
                      {},
                      h('b', {}, d.nombre),
                      h(
                        'div',
                        { class: 'nota' },
                        `${d.tipo}, ${d.tasaEA} % EA, cuota ${formatear(d.pagoMinimo)}`,
                      ),
                    ),
                    monto(saldoHoy),
                    h(
                      'button',
                      {
                        class: 'quitar',
                        'aria-label': `Eliminar la deuda ${d.nombre}`,
                        onclick: accion(async () => {
                          // Con abonos registrados es una deuda real: borrarla subiría el patrimonio sin pagarla.
                          const conAbonos = datos.transactions.some((t) => t.deudaId === d.id);
                          if (saldoHoy > 0 && conAbonos)
                            throw new Error(
                              `${d.nombre} todavía debe ${formatear(saldoHoy)}. Registra el abono final antes de eliminarla.`,
                            );
                          if (
                            !(await ctx.preguntar(
                              `¿Eliminar la deuda ${d.nombre}?${saldoHoy > 0 ? ` Tu pasivo bajará ${formatear(saldoHoy)}.` : ''}`,
                            ))
                          )
                            return;
                          // Con abonos, la deuda fue real: se archiva para que los meses en que se debía
                          // sigan mostrando ese pasivo en Patrimonio.
                          if (conAbonos) d.eliminada = diaBogota();
                          else datos.deudas = datos.deudas.filter((x) => x.id !== d.id);
                          await ctx.guardar();
                          ctx.renderAll();
                        }),
                      },
                      icono('eliminar'),
                    ),
                  ),
                  pagado > 0
                    ? h(
                        'p',
                        { class: 'nota' },
                        saldoHoy > 0
                          ? `Has abonado ${formatear(pagado)} a capital de ${formatear(d.saldo)}.`
                          : 'Deuda saldada. Puedes eliminarla cuando quieras.',
                      )
                    : null,
                  saldoHoy > 0
                    ? h(
                        'details',
                        { class: 'detalle' },
                        h('summary', {}, `Registrar abono a ${d.nombre}`),
                        formAbonoDeuda(d, saldoHoy),
                      )
                    : null,
                );
              })
          : (datos.prestamos ?? []).filter((p) => !p.eliminada).length
            ? null
            : vacio('Sin otras deudas', 'Agrega préstamos o libranzas para verlos en tu pasivo.'),
        h(
          'details',
          { class: 'detalle' },
          h('summary', {}, 'Agregar deuda'),
          h(
            'div',
            { class: 'formulario' },
            campo('Nombre', nombre),
            campo('Tipo', tipo),
            campo('Saldo', saldo),
            campo('Tasa efectiva anual (%)', tasa),
            campo('Pago mínimo', pago),
            h('button', { class: 'btn-accent', onclick: agregar }, 'Guardar deuda'),
          ),
        ),
      ),
    );
  }

  /** Reúne tarjetas y deudas en el formato del simulador. */
  function deudasParaSimular() {
    const datos = ctx.datos();
    const tarjetas = datos.tarjetas
      .filter((t) => t.estado !== 'cerrada')
      .map((t) => {
        const saldo = saldoTarjeta(t, movimientosHasta(datos.transactions, diaBogota()));
        return {
          id: t.id,
          nombre: t.alias,
          saldo: Math.max(0, saldo),
          tasaEA: t.tasaEA || 0,
          pagoMinimo: saldo > 0 ? minimoTarjeta(t, datos, diaBogota()) : 0,
        };
      });
    return [
      ...tarjetas,
      // Otras deudas y préstamos de Amortización, la misma lista del patrimonio.
      ...deudasDelUsuario({ ...datos, transactions: movimientosHasta(datos.transactions, diaBogota()) }).map(
        (d) => ({ id: d.id, nombre: d.nombre, saldo: d.saldo, tasaEA: d.tasaEA, pagoMinimo: d.cuota }),
      ),
    ].filter((d) => d.saldo > 0);
  }

  function vistaSimulador() {
    const deudas = deudasParaSimular();
    if (!deudas.length) return null;
    const mes = diaBogota().slice(0, 7);
    const minimos = deudas.reduce((s, d) => s + d.pagoMinimo, 0);
    const entrada = entradaMonto({ placeholder: `Mínimos: ${formatear(minimos)}`, value: presupuestoSim });
    const resultado = h('div', {});
    const calcular = () => {
      presupuestoSim = entrada.value;
      const valor = aEntero(entrada.value) || minimos;
      const r = compararEstrategias(deudas, valor, mes);
      if (!r.avalancha.factible) {
        montar(resultado, h('div', { class: 'chip chip-aviso' }, r.avalancha.motivo));
        return;
      }
      const fila = (nombre, x) =>
        h(
          'tr',
          {},
          h('th', { scope: 'row' }, nombre),
          h('td', {}, x.fechaLibertad),
          h('td', {}, String(x.meses)),
          h('td', { class: 'monto' }, formatear(x.intereses)),
          h('td', { class: 'monto' }, x.interesesAhorrados == null ? 'n/d' : formatear(x.interesesAhorrados)),
        );
      montar(
        resultado,
        graficoLineas(
          [
            { nombre: 'Avalancha', valores: r.avalancha.serie, color: COLORES.avalancha },
            {
              nombre: 'Bola de nieve',
              valores: r.bola_de_nieve.serie,
              color: COLORES.bola_de_nieve,
              punteada: true,
            },
          ],
          `Deuda total, ${r.avalancha.meses} meses`,
        ),
        h(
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
                ['Estrategia', 'Libre en', 'Meses', 'Intereses', 'Ahorro vs. mínimos'].map((t) =>
                  h('th', { scope: 'col' }, t),
                ),
              ),
            ),
            h('tbody', {}, fila('Avalancha', r.avalancha), fila('Bola de nieve', r.bola_de_nieve)),
          ),
        ),
        r.soloMinimos.factible
          ? null
          : h('p', { class: 'nota' }, 'Pagando solo los mínimos, la deuda no se liquidaría.'),
      );
    };
    const vista = h(
      'div',
      {},
      encabezado('Simulador de deuda', 'estrategias'),
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'formulario' },
          campo('Presupuesto mensual para deudas', entrada),
          h('button', { class: 'btn-accent', onclick: calcular }, 'Simular'),
        ),
        resultado,
      ),
    );
    calcular();
    return vista;
  }

  /** Meses de `AAAA-MM` a `AAAA-MM`. */
  const mesesEntre = (a, b) =>
    (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

  function vistaFlujo() {
    const datos = ctx.datos();
    const hoy = diaBogota().slice(0, 7);
    // El mismo ingreso promedio que usa "Puedes gastar hoy" (meses cerrados con movimientos).
    const ingresoMensual = promediosMensuales(datos.transactions, hoy).ingreso;
    // Cobros fijos de la app y recurrentes detectados que no son ya un fijo (como en el flujo de caja de Inicio).
    const gastosFijos = (datos.gastosFijos ?? []).filter((f) => f.activo !== false && f.tipo !== 'income');
    const recurrentes = recurrentesSinFijo(datos, hoy);
    const deudasHoy = deudasDelUsuario({
      ...datos,
      transactions: movimientosHasta(datos.transactions, diaBogota()),
    }).filter((d) => d.cuota > 0 && (d.saldo > 0 || d.pagadoEn(hoy) > 0));
    // Una deuda con cuota también es un compromiso del mes, aunque sea lo único registrado.
    if (
      !ingresoMensual &&
      !recurrentes.length &&
      !gastosFijos.length &&
      !datos.comprasDiferidas.length &&
      !deudasHoy.length
    )
      return null;
    // Los mínimos de otras deudas son salidas fijas; los de tarjeta no se suman porque ya están en sus cuotas.
    const fijos = [
      ...gastosFijos.map((f) => ({ monto: aEntero(f.monto) })),
      ...recurrentes,
      // Cada deuda, solo hasta saldarse: el mes en curso va aparte (primerMes), de ahí el +1.
      ...deudasHoy.flatMap((d) => compromisosDeDeuda(d, hoy).recurrentes),
    ];
    // Este mes: el ingreso esperado y los fijos (cobrados + por venir), los mismos de "Puedes gastar
    // hoy" y del cierre estimado; cada fijo se cuenta una vez.
    const deudasMes = sumar(deudasHoy.map((d) => compromisosDeDeuda(d, hoy).esteMes));
    const primerMes = {
      ingresos: ingresoEsperadoDelMes(datos.transactions, hoy),
      recurrentes: cobrosFijosDelMes(datos, diaBogota()).total + deudasMes,
    };
    // Las cuotas que faltan se cuentan desde las ya facturadas (causadas), no desde "+1 cuota".
    const filas = flujoCaja({
      mesInicio: hoy,
      meses: 6,
      ingresoMensual,
      primerMes,
      recurrentes: fijos,
      diferidas: datos.comprasDiferidas.map((c) => {
        // Cada cuota se paga en la fecha límite del corte que la factura. Si el extracto anterior
        // aún no vence, su cuota (la última causada) es la de ese mes; si no, la próxima se
        // factura en el próximo corte y puede vencer el mes siguiente.
        const causadas = cuotasCausadasDe(c, datos.transactions);
        const tarjeta = datos.tarjetas.find((t) => t.id === c.tarjetaId);
        if (!tarjeta?.diaCorte) return { ...c, cuotasCausadas: causadas };
        const f = proximasFechas(tarjeta, diaBogota());
        const delAnterior = causadas > 0 && f.limitePago < limiteDePago(tarjeta, f.corte);
        const vence = delAnterior ? f.limitePago : limiteDePago(tarjeta, f.corte);
        return {
          ...c,
          cuotasCausadas: delAnterior ? causadas - 1 : causadas,
          desfase: Math.max(0, mesesEntre(hoy, vence.slice(0, 7))),
        };
      }),
    });
    return h(
      'div',
      {},
      encabezado('Compromisos por mes', '6 meses'),
      h(
        'div',
        { class: 'card' },
        h(
          'p',
          { class: 'nota' },
          'Este mes: ingreso esperado y fijos cobrados más los que faltan. Meses siguientes: ingreso promedio de los últimos 3 meses cerrados. Fijos: cobros fijos, recurrentes y mínimos de otras deudas. No incluye gastos variables ni pagos de tarjeta distintos a sus cuotas; el saldo día a día está en el flujo de caja de Inicio.',
        ),
        h(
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
                ['Mes', 'Ingresos', 'Cuotas', 'Fijos', 'Neto'].map((t) => h('th', { scope: 'col' }, t)),
              ),
            ),
            h(
              'tbody',
              {},
              filas.map((f) =>
                h(
                  'tr',
                  {},
                  h('th', { scope: 'row' }, f.mes),
                  [f.ingresos, f.cuotas, f.recurrentes, f.neto].map((v) =>
                    h('td', { class: 'monto' }, formatear(v)),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function vistaComparador() {
    const datos = ctx.datos();
    const cdts = datos.investments;
    const montoEl = entradaMonto({ placeholder: '1000000', value: '1000000' });
    const tasaT = h('input', {
      type: 'number',
      inputmode: 'decimal',
      step: '0.01',
      value: String(datos.tarjetas.find((t) => t.estado !== 'cerrada')?.tasaEA ?? 26.82),
    });
    const tasaC = h('input', {
      type: 'number',
      inputmode: 'decimal',
      step: '0.01',
      value: String(cdts[0]?.rate ?? 10),
    });
    const meses = h('input', { type: 'number', inputmode: 'numeric', min: '1', value: '12' });
    const salida = h('div', { role: 'status' });
    const calcular = () => {
      const r = pagarVsCdt({
        monto: aEntero(montoEl.value),
        tasaTarjetaEA: Number(tasaT.value),
        tasaCdtEA: Number(tasaC.value),
        meses: Number(meses.value) || 12,
      });
      montar(
        salida,
        h(
          'div',
          { class: 'panel-kpis' },
          h(
            'div',
            { class: 'kpi' },
            h('div', { class: 'kpi-valor monto' }, formatear(r.interesEvitado)),
            h('div', { class: 'kpi-etiqueta' }, 'Intereses que evitas pagando la tarjeta'),
          ),
          h(
            'div',
            { class: 'kpi' },
            h('div', { class: 'kpi-valor monto' }, formatear(r.rendimientoCdt)),
            h('div', { class: 'kpi-etiqueta' }, 'Rendimiento del CDT tras retención del 4 %'),
          ),
        ),
        h(
          'p',
          { class: 'nota' },
          `Diferencia: ${formatear(r.diferencia)}. Es un cálculo aproximado, sin otros factores como liquidez o emergencias.`,
        ),
      );
    };
    calcular();
    return h(
      'div',
      {},
      encabezado('Pagar tarjeta o invertir en CDT', 'comparador'),
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'formulario' },
          campo('Monto', montoEl),
          campo('Tasa de la tarjeta (% EA)', tasaT),
          campo('Tasa del CDT (% EA)', tasaC),
          campo('Plazo (meses)', meses),
          h('button', { class: 'btn-ghost', onclick: calcular }, 'Comparar'),
        ),
        salida,
      ),
    );
  }

  function render() {
    const datos = ctx.datos();
    const tarjetas = datos.tarjetas.filter((t) => t.estado !== 'cerrada');
    if (!subtab) subtab = (datos.prestamos ?? []).some((p) => !p.eliminada) ? 'amortizaciones' : 'tarjetas';
    const tabs = h(
      'div',
      { class: 'subtabs', role: 'tablist', 'aria-label': 'Secciones de deudas' },
      [
        ['amortizaciones', 'Amortizaciones'],
        ['tarjetas', 'Tarjetas'],
        ['estrategia', 'Estrategia'],
      ].map(([id, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'subtab',
            role: 'tab',
            'aria-selected': String(subtab === id),
            onclick: () => {
              subtab = id;
              render();
            },
          },
          label,
        ),
      ),
    );

    let contenido;
    if (subtab === 'amortizaciones') {
      contenido = amortizacionUI.render();
    } else if (subtab === 'estrategia') {
      contenido = h(
        'div',
        { class: 'formulario' },
        vistaDeudas(),
        vistaSimulador(),
        vistaFlujo(),
        h(
          'div',
          { class: 'card' },
          h(
            'details',
            { class: 'detalle' },
            h('summary', {}, 'Comparador: pagar deuda vs. CDT'),
            vistaComparador(),
          ),
        ),
      );
    } else {
      contenido = h(
        'div',
        { class: 'formulario' },
        encabezado('Tarjetas de crédito', 'pasivo'),
        h(
          'div',
          { class: 'card' },
          tarjetas.length
            ? tarjetas.map(tarjetaVisual)
            : vacio(
                'Sin tarjetas',
                'Agrégalas para ver tu deuda, las fechas de pago y las compras a cuotas.',
              ),
          h(
            'details',
            {
              class: 'detalle',
              open: formularioAbierto,
              ontoggle: (e) => {
                formularioAbierto = e.target.open;
              },
            },
            h('summary', {}, 'Agregar tarjeta'),
            nuevaTarjeta(),
          ),
        ),
      );
    }

    montar('vistaTarjetas', tabs, contenido);
  }

  return { render };
}
