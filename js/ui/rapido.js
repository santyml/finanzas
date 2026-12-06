/** Entrada rápida en 1 línea, plantillas de 1 toque, cuadre de efectivo y gastos fijos programados. */

import { h, montar, monto, campo, entradaMonto, selector, vacio, encabezado, seguro } from './dom.js';
import { icono } from './iconos.js';
import { aEntero, formatear } from '../domain/money.js';
import { diaBogota } from '../domain/fechas.js';
import { saldoCuenta } from '../domain/movimientos.js';
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import {
  validarGastoFijo,
  generarPendientesFijos,
  proximosFijosDelMes,
  validarPlantilla,
  movimientoDesdePlantilla,
} from '../domain/fijos.js';
import { parsearEntradaRapida, calcularAjusteEfectivo } from '../services/rapido.js';
import { registrarDiferida } from '../services/ingesta.js';

export function crearRapidoUI(ctx, recursos) {
  const accion = (fn) => seguro(fn, ctx.toast);
  const hoy = () => diaBogota();
  let mostrarFormAtajo = false;
  let mostrarFormFijo = false;

  /** Genera pendientes de los gastos fijos cuyo día de cobro ya llegó este mes. */
  async function generarFijosSiToca() {
    const datos = ctx.datos();
    if (!datos.gastosFijos?.length) return 0;
    const { cantidad } = generarPendientesFijos(datos, hoy(), () => ctx.uid('m'));
    if (cantidad > 0) {
      await ctx.guardar();
      ctx.toast(`${cantidad} cobro${cantidad === 1 ? '' : 's'} fijo${cantidad === 1 ? '' : 's'} listo${cantidad === 1 ? '' : 's'} en Por revisar`);
    }
    return cantidad;
  }

  function opcionesMedios(datos) {
    return [
      ['', 'Sin medio asignado'],
      ...datos.accounts.map((a) => [`c:${a.id}`, a.name]),
      ...datos.tarjetas.filter((t) => t.estado !== 'cerrada').map((t) => [`t:${t.id}`, `Tarjeta ${t.alias}`]),
    ];
  }

  function nombreMedio(datos, accountId, tarjetaId) {
    if (tarjetaId) {
      const t = datos.tarjetas.find((x) => x.id === tarjetaId);
      return t ? `Tarjeta ${t.alias}` : 'Tarjeta';
    }
    if (accountId) {
      const c = datos.accounts.find((x) => x.id === accountId);
      return c ? c.name : '';
    }
    return '';
  }

  function renderRapido() {
    const datos = ctx.datos();
    const entrada = h('input', {
      type: 'text',
      id: 'entradaRapidaInput',
      'aria-label': 'Gasto o ingreso rápido en una línea',
      placeholder: 'Ej: 18500 almuerzo efectivo · 35k uber nequi · +450k venta',
      autocomplete: 'off',
    });
    const preview = h('div', { class: 'rapido-preview', hidden: true });
    let ultimoParse = null;

    const actualizarPreview = () => {
      const texto = entrada.value.trim();
      if (!texto) {
        ultimoParse = null;
        preview.hidden = true;
        preview.replaceChildren();
        return;
      }
      const r = parsearEntradaRapida(texto, ctx.datos(), {
        diccionario: recursos.comercios,
        hoy: hoy(),
      });
      ultimoParse = r.ok ? r : null;
      preview.hidden = false;
      if (!r.ok) {
        preview.replaceChildren(h('span', { class: 'nota' }, r.error));
        return;
      }
      const medio = nombreMedio(ctx.datos(), r.accountId, r.tarjetaId);
      const etiqueta = [
        r.comercio || r.categoriaSugerida,
        r.categoriaSugerida,
        medio,
        r.cuotas > 1 ? `${r.cuotas} cuotas` : '',
        r.date !== hoy() ? r.date : '',
      ]
        .filter(Boolean)
        .join(' · ');
      preview.replaceChildren(
        h('span', {}, etiqueta),
        h('b', { class: `monto ${r.type === 'income' ? 'income' : 'expense'}` }, `${r.type === 'income' ? '+' : '−'}${formatear(r.amount)}`),
      );
    };

    const guardarRapido = accion(async () => {
      actualizarPreview();
      if (!ultimoParse) throw new Error('Escribe al menos un monto, ej: 15000 almuerzo efectivo');
      const r = ultimoParse;
      const d = ctx.datos();
      const mov = {
        id: ctx.uid('m'),
        type: r.type,
        amount: r.amount,
        category: r.categoriaSugerida,
        comercio: r.comercio || r.categoriaSugerida,
        accountId: r.accountId,
        tarjetaId: r.tarjetaId,
        method: r.tarjetaId ? 'Crédito' : '',
        note: r.note || '',
        date: r.date,
        origen: 'manual',
        estado: 'confirmado',
        fuentes: [],
        esCuota: false,
      };
      d.transactions.push(mov);
      if (mov.tarjetaId && r.cuotas > 1) {
        registrarDiferida(d, mov, r.cuotas, () => ctx.uid('cd'));
      }
      await ctx.guardar();
      entrada.value = '';
      ultimoParse = null;
      ctx.toast(`${r.type === 'income' ? 'Ingreso' : 'Gasto'} de ${formatear(r.amount)} guardado`);
      ctx.renderAll();
    });

    entrada.addEventListener('input', actualizarPreview);
    entrada.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        guardarRapido();
      }
    });

    /* --- Plantillas de 1 toque --- */
    const plantillas = datos.plantillas ?? [];
    const usarPlantilla = (p) =>
      accion(async () => {
        const montoFinal = p.monto;
        if (!montoFinal) {
          entrada.value = `${p.nombre} `;
          entrada.focus();
          ctx.toast('Escribe el monto y pulsa Guardar');
          return;
        }
        const mov = movimientoDesdePlantilla(p, { id: ctx.uid('m'), fecha: hoy(), montoOverride: montoFinal });
        ctx.datos().transactions.push(mov);
        await ctx.guardar();
        ctx.toast(`${p.nombre}: ${formatear(mov.amount)} guardado`);
        ctx.renderAll();
      });

    const borrarPlantilla = (id) =>
      accion(async () => {
        const d = ctx.datos();
        d.plantillas = (d.plantillas ?? []).filter((p) => p.id !== id);
        await ctx.guardar();
        ctx.renderAll();
      });

    const formAtajo = () => {
      if (!mostrarFormAtajo) return null;
      const nombre = h('input', { type: 'text', placeholder: 'Ej: Almuerzo, Pasaje, Café' });
      const montoIn = entradaMonto('Monto (COP)');
      const tipo = selector(
        [
          ['expense', 'Gasto'],
          ['income', 'Ingreso'],
        ],
        'expense',
      );
      const cat = selector(
        CATEGORIAS_GASTO.map((c) => [c, c]),
        CATEGORIAS_GASTO[0],
      );
      tipo.onchange = () => {
        const lista = tipo.value === 'income' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
        cat.replaceChildren(...lista.map((c) => h('option', { value: c }, c)));
      };
      const medio = selector(opcionesMedios(datos), opcionesMedios(datos)[1]?.[0] ?? '');
      const guardar = accion(async () => {
        const v = medio.value;
        const nueva = validarPlantilla({
          id: ctx.uid('pl'),
          nombre: nombre.value,
          tipo: tipo.value,
          monto: aEntero(montoIn.value),
          categoria: cat.value,
          accountId: v.startsWith('c:') ? v.slice(2) : null,
          tarjetaId: v.startsWith('t:') ? v.slice(2) : null,
        });
        ctx.datos().plantillas ??= [];
        ctx.datos().plantillas.push(nueva);
        mostrarFormAtajo = false;
        await ctx.guardar();
        ctx.toast('Atajo guardado');
        ctx.renderAll();
      });
      return h(
        'div',
        { class: 'formulario separador-bloque' },
        campo('Nombre del atajo', nombre),
        campo('Tipo', tipo),
        campo('Monto habitual', montoIn),
        campo('Categoría', cat),
        campo('Cuenta o tarjeta', medio),
        h('button', { class: 'btn-accent', onclick: guardar }, 'Guardar atajo'),
      );
    };

    /* --- Cuadre de efectivo --- */
    const cuentaEfectivo = datos.accounts.find((a) => a.tipo === 'efectivo' || a.type === 'Efectivo');
    const bloqueEfectivo = () => {
      if (!cuentaEfectivo) return null;
      const actual = saldoCuenta(cuentaEfectivo, datos.transactions);
      const realIn = entradaMonto('¿Cuánto tienes en efectivo ahora?');
      const cuadrar = accion(async () => {
        if (realIn.value === '') throw new Error('Escribe cuánto efectivo tienes ahora');
        const res = calcularAjusteEfectivo(ctx.datos(), aEntero(realIn.value), {
          accountId: cuentaEfectivo.id,
          fecha: hoy(),
        });
        if (!res.necesario) {
          ctx.toast('Tu efectivo ya está cuadrado');
          return;
        }
        const texto =
          res.diferencia < 0
            ? `Faltan ${formatear(-res.diferencia)} respecto a la app. ¿Registrar ese gasto de ajuste?`
            : `Sobran ${formatear(res.diferencia)} respecto a la app. ¿Registrar ese ingreso de ajuste?`;
        if (!(await ctx.preguntar(texto))) return;
        ctx.datos().transactions.push({ id: ctx.uid('m'), ...res.movimiento });
        await ctx.guardar();
        ctx.toast('Efectivo cuadrado');
        ctx.renderAll();
      });
      return h(
        'div',
        { class: 'cuadre-fila' },
        h('span', { class: 'nota con-cifras' }, `${cuentaEfectivo.name}: ${formatear(actual)}`),
        realIn,
        h('button', { class: 'btn-ghost', onclick: cuadrar }, 'Cuadrar efectivo'),
      );
    };

    montar(
      'vistaRapido',
      encabezado('Registro rápido', 'sin correo · 1 línea'),
      h(
        'div',
        { class: 'card rapido-card' },
        h(
          'div',
          { class: 'rapido-fila' },
          entrada,
          h('button', { class: 'btn-accent', onclick: guardarRapido, 'aria-label': 'Guardar rápido' }, icono('rayo')),
        ),
        preview,
        plantillas.length
          ? h(
              'div',
              { class: 'atajos-grid' },
              plantillas.map((p) =>
                h(
                  'div',
                  { class: 'atajo-chip' },
                  h(
                    'span',
                    { role: 'button', tabindex: '0', onclick: () => usarPlantilla(p) },
                    `${p.nombre} `,
                    p.monto > 0 ? h('span', { class: 'atajo-monto monto' }, formatear(p.monto)) : null,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'atajo-chip-borrar',
                      'aria-label': `Eliminar atajo ${p.nombre}`,
                      onclick: () => borrarPlantilla(p.id),
                    },
                    '×',
                  ),
                ),
              ),
            )
          : null,
        h(
          'div',
          { class: 'extra-toggle-row' },
          h(
            'button',
            {
              type: 'button',
              class: 'enlace',
              onclick: () => {
                mostrarFormAtajo = !mostrarFormAtajo;
                renderRapido();
              },
            },
            mostrarFormAtajo ? '− cerrar atajo' : '+ agregar atajo de 1 toque',
          ),
        ),
        formAtajo(),
        bloqueEfectivo(),
      ),
    );
  }

  function renderFijos() {
    const datos = ctx.datos();
    const lista = datos.gastosFijos ?? [];
    const proximos = proximosFijosDelMes(datos, hoy());

    const formFijo = () => {
      if (!mostrarFormFijo) return null;
      const nombre = h('input', { type: 'text', placeholder: 'Ej: Arriendo, Internet, Plan celular' });
      const montoIn = entradaMonto('Monto habitual (COP)');
      const diaIn = h('input', {
        type: 'number',
        inputmode: 'numeric',
        min: '1',
        max: '31',
        value: '1',
        placeholder: 'Día del mes (1-31)',
      });
      const tipo = selector(
        [
          ['expense', 'Gasto fijo'],
          ['income', 'Ingreso fijo'],
        ],
        'expense',
      );
      const cat = selector(
        CATEGORIAS_GASTO.map((c) => [c, c]),
        'Servicios',
      );
      tipo.onchange = () => {
        const cats = tipo.value === 'income' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
        cat.replaceChildren(...cats.map((c) => h('option', { value: c }, c)));
      };
      const medio = selector(opcionesMedios(datos), opcionesMedios(datos)[1]?.[0] ?? '');
      const guardar = accion(async () => {
        const v = medio.value;
        const fijo = validarGastoFijo({
          id: ctx.uid('fj'),
          nombre: nombre.value,
          tipo: tipo.value,
          monto: aEntero(montoIn.value),
          categoria: cat.value,
          diaMes: Number(diaIn.value),
          accountId: v.startsWith('c:') ? v.slice(2) : null,
          tarjetaId: v.startsWith('t:') ? v.slice(2) : null,
        });
        ctx.datos().gastosFijos ??= [];
        ctx.datos().gastosFijos.push(fijo);
        generarPendientesFijos(ctx.datos(), hoy(), () => ctx.uid('m'));
        mostrarFormFijo = false;
        await ctx.guardar();
        ctx.toast('Gasto fijo programado');
        ctx.renderAll();
      });
      return h(
        'div',
        { class: 'formulario separador-bloque' },
        campo('Nombre', nombre),
        campo('Tipo', tipo),
        campo('Monto estimado', montoIn),
        campo('Día de cobro cada mes (1 a 31)', diaIn),
        campo('Categoría', cat),
        campo('Cuenta o tarjeta', medio),
        h('button', { class: 'btn-accent', onclick: guardar }, 'Guardar gasto fijo'),
      );
    };

    montar(
      'vistaFijos',
      encabezado('Gastos fijos programados', 'sin correo'),
      h(
        'div',
        { class: 'card' },
        h(
          'p',
          { class: 'nota' },
          'Cuando llega el día de cobro aparecen solos en Movimientos → Por revisar para confirmar con 1 toque (o ajustar el monto si varió).',
        ),
        lista.length
          ? lista.map((f) =>
              h(
                'div',
                { class: 'fijo-fila' },
                h(
                  'div',
                  { class: 'fijo-info' },
                  h('b', {}, f.nombre),
                  h(
                    'div',
                    { class: 'nota' },
                    `Día ${f.diaMes} · ${f.categoria}${nombreMedio(datos, f.accountId, f.tarjetaId) ? ` · ${nombreMedio(datos, f.accountId, f.tarjetaId)}` : ''}${f.activo === false ? ' · pausado' : ''}`,
                  ),
                ),
                h(
                  'div',
                  { class: 'fijo-acciones' },
                  monto(f.tipo === 'income' ? f.monto : -f.monto),
                  h(
                    'button',
                    {
                      class: 'btn-mini',
                      onclick: accion(async () => {
                        f.activo = f.activo === false;
                        await ctx.guardar();
                        ctx.renderAll();
                      }),
                    },
                    f.activo === false ? 'Activar' : 'Pausar',
                  ),
                  h(
                    'button',
                    {
                      class: 'btn-mini peligro',
                      onclick: accion(async () => {
                        if (!(await ctx.preguntar(`¿Eliminar el gasto fijo "${f.nombre}"?`))) return;
                        ctx.datos().gastosFijos = ctx.datos().gastosFijos.filter((x) => x.id !== f.id);
                        await ctx.guardar();
                        ctx.renderAll();
                      }),
                    },
                    'Eliminar',
                  ),
                ),
              ),
            )
          : vacio(
              'Sin gastos fijos programados',
              'Agrega arriendo, internet, suscripciones o pagos que no llegan por correo.',
            ),
        proximos.length
          ? h(
              'p',
              { class: 'nota con-cifras' },
              `Próximos este mes: ${proximos.map((p) => `${p.fijo.nombre} (${p.fechaCobro.slice(8)})`).join(', ')}.`,
            )
          : null,
        h(
          'div',
          { class: 'extra-toggle-row' },
          h(
            'button',
            {
              type: 'button',
              class: 'enlace',
              onclick: () => {
                mostrarFormFijo = !mostrarFormFijo;
                renderFijos();
              },
            },
            mostrarFormFijo ? '− cerrar formulario' : '+ programar gasto fijo',
          ),
        ),
        formFijo(),
      ),
    );
  }

  return { renderRapido, renderFijos, generarFijosSiToca };
}
