/** Entrada rápida en 1 línea, plantillas de 1 toque, cuadre de efectivo y gastos fijos programados. */

import { h, montar, campo, entradaMonto, selector, vacio, encabezado, seguro, desplazarA } from './dom.js';
import { icono } from './iconos.js';
import { aEntero, formatear, formatearConSigno } from '../domain/money.js';
import { diaBogota } from '../domain/fechas.js';
import { saldoCuenta, movimientosHasta } from '../domain/movimientos.js';
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import { recurrentesSinFijo } from '../domain/proyeccion.js';
import {
  validarGastoFijo,
  generarPendientesFijos,
  actualizarPendienteDelFijo,
  proximosFijosDelMes,
  validarPlantilla,
  movimientoDesdePlantilla,
} from '../domain/fijos.js';
import { parsearEntradaRapida, calcularAjusteEfectivo } from '../services/rapido.js';
import { registrarDiferida } from '../services/ingesta.js';

export function crearRapidoUI(ctx, recursos) {
  const accion = (fn) => seguro(fn, ctx.toast);
  const hoy = () => diaBogota();
  let mostrarFormFijo = false;
  let editandoFijoId = null;
  let borradorFijo = null;

  // Desde "Recurrentes" (detectados solos) se puede convertir uno en gasto fijo editable.
  document.addEventListener('programar-fijo', (e) => {
    borradorFijo = e.detail ?? null;
    editandoFijoId = null;
    mostrarFormFijo = true;
    renderFijos();
    desplazarA(document.getElementById('vistaFijos'));
  });

  /** Genera pendientes de los gastos fijos cuyo día de cobro ya llegó este mes. */
  async function generarFijosSiToca() {
    const datos = ctx.datos();
    if (!datos.gastosFijos?.length) return 0;
    const { cantidad } = generarPendientesFijos(datos, hoy(), () => ctx.uid('m'));
    if (cantidad > 0) {
      await ctx.guardar();
      ctx.toast(
        `${cantidad} cobro${cantidad === 1 ? '' : 's'} fijo${cantidad === 1 ? '' : 's'} listo${cantidad === 1 ? '' : 's'} en Por revisar`,
      );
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

  function camposClasificacion(datos, inicial, categoriaDefault) {
    const tipo = selector(
      [
        ['expense', 'Gasto'],
        ['income', 'Ingreso'],
      ],
      inicial?.tipo ?? 'expense',
    );
    const cat = selector([]);
    const cargarCategorias = (actual) => {
      const lista = tipo.value === 'income' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
      const opciones = actual && !lista.includes(actual) ? [...lista, actual] : lista;
      cat.replaceChildren(...opciones.map((c) => h('option', { value: c, selected: c === actual }, c)));
    };
    cargarCategorias(inicial?.categoria ?? categoriaDefault);
    tipo.onchange = () => cargarCategorias();
    const opciones = opcionesMedios(datos);
    let seleccionado = opciones[1]?.[0] ?? '';
    if (inicial) {
      seleccionado = inicial.tarjetaId
        ? `t:${inicial.tarjetaId}`
        : inicial.accountId
          ? `c:${inicial.accountId}`
          : '';
      if (!opciones.some(([v]) => v === seleccionado)) {
        opciones.push([
          seleccionado,
          nombreMedio(datos, inicial.accountId, inicial.tarjetaId) || 'Medio anterior',
        ]);
      }
    }
    return { tipo, cat, medio: selector(opciones, seleccionado) };
  }

  function renderRapido() {
    const datos = ctx.datos();
    const entrada = h('input', {
      type: 'text',
      id: 'entradaRapidaInput',
      'aria-label': 'Gasto o ingreso rápido en una línea',
      placeholder: '18.500 almuerzo efectivo',
      autocomplete: 'off',
    });
    const preview = h('div', { class: 'rapido-preview', hidden: true });
    const panelAtajo = h('div');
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
        medio ? (r.cuentaDetectada ? medio : `Sugerida: ${medio}`) : 'Sin cuenta (solo estadísticas)',
        r.cuotas > 1 ? `${r.cuotas} cuotas` : '',
        r.date !== hoy() ? r.date : '',
      ]
        .filter(Boolean)
        .join(' · ');
      preview.replaceChildren(
        h('span', {}, etiqueta),
        h(
          'b',
          { class: `monto ${r.type === 'income' ? 'income' : 'expense'}` },
          formatearConSigno(r.type === 'income' ? r.amount : -r.amount),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn-mini',
            onclick: () =>
              abrirFormAtajo({
                nombre: r.comercio || r.categoriaSugerida,
                monto: r.amount,
                tipo: r.type,
                categoria: r.categoriaSugerida,
                accountId: r.accountId,
                tarjetaId: r.tarjetaId,
                cuotas: r.cuotas > 1 ? r.cuotas : null,
              }),
          },
          'Guardar atajo',
        ),
      );
    };

    const guardarRapido = accion(async (desdeTeclado = false) => {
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
        esCuota: r.cuotas > 1,
        cuotaInfo: r.cuotas > 1 ? { nCuotas: r.cuotas } : null,
      };
      const diferidasAntes = d.comprasDiferidas?.length ?? 0;
      d.transactions.push(mov);
      if (mov.tarjetaId && r.cuotas > 1) {
        registrarDiferida(d, mov, () => ctx.uid('cd'));
      }
      try {
        await ctx.guardar();
      } catch (err) {
        // Si no se guardó, el gasto sale de la memoria: reintentar no debe registrarlo dos veces.
        d.transactions = d.transactions.filter((t) => t.id !== mov.id);
        if (d.comprasDiferidas) d.comprasDiferidas.length = diferidasAntes;
        throw err;
      }
      entrada.value = '';
      ultimoParse = null;
      ctx.toast(`${r.type === 'income' ? 'Ingreso' : 'Gasto'} de ${formatear(r.amount)} guardado`);
      ctx.renderAll();
      if (desdeTeclado) document.getElementById('entradaRapidaInput')?.focus();
    });

    entrada.addEventListener('input', actualizarPreview);
    entrada.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        guardarRapido(true);
      }
    });

    /* --- Plantillas de 1 toque --- */
    const plantillas = datos.plantillas ?? [];
    const usarPlantilla = (p) =>
      accion(async () => {
        async function registrar(montoFinal) {
          const mov = movimientoDesdePlantilla(p, {
            id: ctx.uid('m'),
            fecha: hoy(),
            montoOverride: montoFinal,
          });
          const d = ctx.datos();
          const diferidasAntes = d.comprasDiferidas?.length ?? 0;
          d.transactions.push(mov);
          if (mov.esCuota && mov.tarjetaId) registrarDiferida(d, mov, () => ctx.uid('cd'));
          try {
            await ctx.guardar();
          } catch (err) {
            d.transactions = d.transactions.filter((t) => t.id !== mov.id);
            if (d.comprasDiferidas) d.comprasDiferidas.length = diferidasAntes;
            throw err;
          }
          ctx.toast(`${p.nombre}: ${formatear(mov.amount)} guardado`);
          ctx.renderAll();
        }
        if (p.monto) return registrar(p.monto);
        const importe = entradaMonto({ placeholder: 'Monto (COP)' });
        panelAtajo.replaceChildren(
          campo(`Monto para ${p.nombre}`, importe),
          h(
            'button',
            {
              type: 'button',
              class: 'btn-accent',
              onclick: accion(() => registrar(importe.value)),
            },
            'Guardar',
          ),
        );
        importe.focus();
      });

    const borrarPlantilla = (id) =>
      accion(async () => {
        const d = ctx.datos();
        d.plantillas = (d.plantillas ?? []).filter((p) => p.id !== id);
        await ctx.guardar();
        ctx.renderAll();
      });

    function abrirFormAtajo(inicial) {
      const nombre = h('input', {
        type: 'text',
        placeholder: 'Ej: Almuerzo, Pasaje, Café',
        value: inicial?.nombre,
      });
      const montoIn = entradaMonto({ placeholder: 'Monto (COP)', value: inicial?.monto });
      const { tipo, cat, medio } = camposClasificacion(datos, inicial, CATEGORIAS_GASTO[0]);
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
          cuotas: inicial?.cuotas ?? null,
        });
        ctx.datos().plantillas ??= [];
        ctx.datos().plantillas.push(nueva);
        await ctx.guardar();
        ctx.toast('Atajo guardado');
        ctx.renderAll();
      });
      panelAtajo.replaceChildren(
        h(
          'div',
          { class: 'formulario separador-bloque' },
          campo('Nombre del atajo', nombre),
          campo('Tipo', tipo),
          campo('Monto habitual', montoIn),
          campo('Categoría', cat),
          campo('Cuenta o tarjeta', medio),
          h('button', { class: 'btn-accent', onclick: guardar }, 'Guardar atajo'),
          h(
            'button',
            { type: 'button', class: 'btn-ghost', onclick: () => panelAtajo.replaceChildren() },
            'Cancelar',
          ),
        ),
      );
      nombre.focus();
    }

    /* --- Cuadre de efectivo --- */
    const cuentaEfectivo = datos.accounts.find((a) => a.tipo === 'efectivo' || a.type === 'Efectivo');
    const bloqueEfectivo = () => {
      if (!cuentaEfectivo) return null;
      const actual = saldoCuenta(cuentaEfectivo, movimientosHasta(datos.transactions, hoy()));
      const realIn = entradaMonto({ placeholder: 'Monto (COP)' });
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
        'details',
        { class: 'detalle' },
        h(
          'summary',
          {},
          h('span', {}, 'Cuadrar efectivo · ', h('span', { class: 'con-cifras' }, formatear(actual))),
        ),
        h(
          'div',
          { class: 'cuadre-fila' },
          campo('¿Cuánto tienes en efectivo ahora?', realIn),
          h('button', { class: 'btn-ghost', onclick: cuadrar }, 'Cuadrar'),
        ),
      );
    };

    const filaAtajos = h('div', { class: 'atajos-grid' });
    function mostrarChips(editando) {
      filaAtajos.replaceChildren(
        ...plantillas.map((p) =>
          h(
            'button',
            {
              type: 'button',
              class: 'atajo-chip',
              onclick: editando ? borrarPlantilla(p.id) : usarPlantilla(p),
              'aria-label': editando ? `Eliminar atajo ${p.nombre}` : null,
            },
            p.nombre,
            editando
              ? icono('cerrar')
              : p.monto > 0
                ? h('span', { class: 'atajo-monto monto' }, formatear(p.monto))
                : null,
          ),
        ),
        h(
          'button',
          { type: 'button', class: 'atajo-chip atajo-chip--nuevo', onclick: () => abrirFormAtajo() },
          icono('sumar'),
          'Nuevo',
        ),
      );
    }
    mostrarChips(false);
    let editandoAtajos = false;
    const editar = h(
      'button',
      {
        type: 'button',
        class: 'enlace',
        onclick: () => {
          editandoAtajos = !editandoAtajos;
          editar.textContent = editandoAtajos ? 'Listo' : 'Editar';
          mostrarChips(editandoAtajos);
        },
      },
      'Editar',
    );
    montar(
      'vistaRapido',
      encabezado('Entrada rápida'),
      h(
        'div',
        { class: 'card rapido-card' },
        h(
          'div',
          { class: 'rapido-fila' },
          entrada,
          h(
            'button',
            { class: 'btn-accent', onclick: () => guardarRapido(), 'aria-label': 'Guardar rápido' },
            icono('enviar'),
          ),
        ),
        preview,
        h('div', { class: 'atajos-cabecera' }, 'Atajos', plantillas.length ? editar : null),
        filaAtajos,
        panelAtajo,
        bloqueEfectivo(),
      ),
    );
  }

  function renderFijos() {
    const datos = ctx.datos();
    const lista = datos.gastosFijos ?? [];
    const mes = hoy().slice(0, 7);
    const proximos = proximosFijosDelMes(datos, hoy());
    // El mismo criterio del flujo de caja: un recurrente que ya es un fijo (por nombre o comercio) no se repite.
    const detectados = recurrentesSinFijo(datos, mes);

    const formFijo = () => {
      if (!mostrarFormFijo) return null;
      const actual = lista.find((f) => f.id === editandoFijoId);
      const base = actual ?? borradorFijo;
      const nombre = h('input', {
        type: 'text',
        placeholder: 'Ej: Arriendo, Internet, Plan celular',
        value: base?.nombre,
      });
      const montoIn = entradaMonto({ placeholder: 'Monto habitual (COP)', value: base?.monto });
      const diaIn = h('input', {
        type: 'number',
        inputmode: 'numeric',
        min: '1',
        max: '31',
        value: base?.diaMes ?? '1',
        placeholder: 'Día del mes (1-31)',
      });
      const { tipo, cat, medio } = camposClasificacion(datos, base, 'Servicios');
      const guardar = accion(async () => {
        const v = medio.value;
        const fijo = validarGastoFijo({
          ...actual,
          id: actual?.id ?? ctx.uid('fj'),
          nombre: nombre.value,
          tipo: tipo.value,
          monto: aEntero(montoIn.value),
          categoria: cat.value,
          diaMes: Number(diaIn.value),
          accountId: v.startsWith('c:') ? v.slice(2) : null,
          tarjetaId: v.startsWith('t:') ? v.slice(2) : null,
        });
        // El cobro de este mes que aún espera confirmación sigue al fijo editado.
        if (actual) {
          Object.assign(actual, fijo);
          actualizarPendienteDelFijo(ctx.datos(), actual, hoy().slice(0, 7));
        } else {
          ctx.datos().gastosFijos ??= [];
          ctx.datos().gastosFijos.push(fijo);
        }
        // Si su día ya pasó este mes, el cobro queda por confirmar (no desaparece de la caja).
        generarPendientesFijos(ctx.datos(), hoy(), () => ctx.uid('m'));
        editandoFijoId = null;
        mostrarFormFijo = false;
        borradorFijo = null;
        await ctx.guardar();
        ctx.toast(actual ? 'Gasto fijo actualizado' : 'Gasto fijo programado');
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

    const inicial = (s) => (String(s || '').match(/[A-Za-zÁÉÍÓÚÑáéíóúñ0-9]/) ?? ['·'])[0].toUpperCase();
    const filaFijo = (f) => {
      const medioTxt = nombreMedio(datos, f.accountId, f.tarjetaId);
      const meta = [f.activo === false ? 'En pausa' : `Día ${f.diaMes}`, f.categoria, medioTxt]
        .filter(Boolean)
        .join(' · ');
      const esIngreso = f.tipo === 'income';
      return h(
        'details',
        { class: f.activo === false ? 'fila pausado' : 'fila' },
        h(
          'summary',
          {},
          h('span', { class: `avatar${esIngreso ? ' ingreso' : ''}` }, inicial(f.nombre)),
          h(
            'span',
            { class: 'info' },
            h('span', { class: 'cat-name' }, f.nombre),
            h('span', { class: 'meta' }, meta),
          ),
          h(
            'span',
            { class: `amt monto ${esIngreso ? 'income' : 'expense'}` },
            formatearConSigno(esIngreso ? f.monto : -f.monto),
          ),
        ),
        h(
          'div',
          { class: 'fila-cuerpo' },
          h('div', { class: 'fila-detalle con-cifras' }, `${formatear(f.monto * 12)} al año · programado`),
          h(
            'div',
            { class: 'fila-acciones' },
            h(
              'button',
              {
                class: 'btn-mini',
                onclick: () => {
                  editandoFijoId = f.id;
                  borradorFijo = null;
                  mostrarFormFijo = true;
                  renderFijos();
                },
              },
              icono('editar'),
              'Editar',
            ),
            h(
              'button',
              {
                class: 'btn-mini',
                onclick: accion(async () => {
                  f.activo = f.activo === false;
                  if (f.activo) generarPendientesFijos(ctx.datos(), hoy(), () => ctx.uid('m'));
                  await ctx.guardar();
                  ctx.renderAll();
                }),
              },
              icono(f.activo === false ? 'reanudar' : 'pausa'),
              f.activo === false ? 'Reanudar' : 'Pausar',
            ),
            h(
              'button',
              {
                class: 'btn-mini peligro',
                onclick: accion(async () => {
                  if (!(await ctx.preguntar(`¿Eliminar el cobro fijo "${f.nombre}"?`))) return;
                  const datos = ctx.datos();
                  datos.gastosFijos = datos.gastosFijos.filter((x) => x.id !== f.id);
                  // Sus pendientes sin confirmar se descartan: si quedaran, "Aceptar todos" los duplicaría.
                  for (const t of datos.transactions)
                    if (t.fijoId === f.id && t.estado === 'pendiente_revision') t.estado = 'descartado';
                  if (editandoFijoId === f.id) {
                    editandoFijoId = null;
                    mostrarFormFijo = false;
                  }
                  await ctx.guardar();
                  ctx.renderAll();
                }),
              },
              icono('eliminar'),
              'Eliminar',
            ),
          ),
        ),
      );
    };

    const filaDetectado = (r) =>
      h(
        'details',
        { class: 'fila' },
        h(
          'summary',
          {},
          h('span', { class: 'avatar' }, inicial(r.comercio)),
          h(
            'span',
            { class: 'info' },
            h('span', { class: 'cat-name' }, r.comercio),
            h('span', { class: 'meta' }, `Detectado · hacia el día ${r.dia}`),
          ),
          h('span', { class: 'amt monto expense' }, `−${formatear(r.monto)}`),
        ),
        h(
          'div',
          { class: 'fila-cuerpo' },
          h(
            'div',
            { class: 'fila-detalle con-cifras' },
            `Detectado en tus movimientos (~${formatear(r.costoAnual)} al año). Puedes ajustar su día o monto.`,
          ),
          h(
            'div',
            { class: 'fila-acciones' },
            h(
              'button',
              {
                class: 'btn-mini',
                onclick: () => {
                  borradorFijo = {
                    nombre: r.comercio,
                    monto: r.monto,
                    diaMes: r.dia,
                    tipo: 'expense',
                    categoria: r.categoria ?? 'Servicios',
                  };
                  editandoFijoId = null;
                  mostrarFormFijo = true;
                  renderFijos();
                },
              },
              icono('editar'),
              'Editar día y monto',
            ),
          ),
        ),
      );

    const totalMensual =
      lista.filter((f) => f.activo !== false && f.tipo !== 'income').reduce((s, f) => s + f.monto, 0) +
      detectados.reduce((s, r) => s + r.monto, 0);

    montar(
      'vistaFijos',
      encabezado('Cobros fijos y suscripciones'),
      h(
        'div',
        { class: 'card' },
        h('p', { class: 'nota' }, 'Toca cualquiera para editar su día o monto, pausarlo o eliminarlo.'),
        lista.length || detectados.length
          ? h('div', {}, ...lista.map(filaFijo), ...detectados.map(filaDetectado))
          : vacio(
              'Sin cobros fijos aún',
              'Aparecen solos tras 3 meses seguidos o puedes programar arriendo, internet y suscripciones.',
            ),
        totalMensual > 0
          ? h(
              'p',
              { class: 'nota con-cifras' },
              `Total estimado: ${formatear(totalMensual)} al mes (${formatear(totalMensual * 12)} al año).`,
            )
          : null,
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
                editandoFijoId = null;
                borradorFijo = null;
                renderFijos();
              },
            },
            mostrarFormFijo ? '− cerrar formulario' : '+ programar cobro fijo',
          ),
        ),
        formFijo(),
      ),
    );
  }

  return { renderRapido, renderFijos, generarFijosSiToca };
}
