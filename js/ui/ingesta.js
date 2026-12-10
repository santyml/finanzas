/** Pantallas de ingesta: pendientes, conciliación, no reconocidos, pegado manual y ajustes. */

import { contarPorRevisar } from '../domain/gastoHoy.js';
import { fijoYaCobrado } from '../domain/fijos.js';
import { h, montar, monto, campo, entradaMonto, selector, vacio, encabezado, seguro } from './dom.js';
import { crearSelectorCategoria } from './categoriaSelector.js';
import { icono } from './iconos.js';
import { aEntero } from '../domain/money.js';
import { TIPOS_GASTO } from '../domain/movimientos.js';
import { isoBogota, diaBogota } from '../domain/fechas.js';
import { bloqueCobertura } from './cobertura.js';
import {
  procesarMensaje,
  confirmar,
  cambiosParaLote,
  descartar,
  dividir,
  proponerRegla,
  purgarTextos,
  hashTexto,
  esTransferenciaPersona,
} from '../services/ingesta.js';
import { paresPorConciliar, vincular, mantenerSeparados } from '../services/conciliacion.js';
import { crearCliente, sincronizar, urlValida } from '../services/sync.js';
import { registrar } from '../services/registro.js';
import { crearRegistro } from '../parsers/registry.js';
import {
  analizarVariosCsv,
  importarFilasCsv,
  plantillaCsvMovimientos,
  sugerirTarjeta,
  decodificarTexto,
} from '../services/importarCsv.js';
import { esXlsx, otrasHojasConDatos, xlsxACsv } from '../services/importarXlsx.js';

export const TIPOS_PARSER = [
  ['compra_debito', 'Compra con débito'],
  ['compra_credito', 'Compra con tarjeta de crédito'],
  ['pago_servicio', 'Pago de servicio'],
  ['transferencia_enviada', 'Transferencia enviada'],
  ['transferencia_recibida', 'Transferencia recibida'],
  ['nomina', 'Nómina'],
  ['consignacion', 'Consignación'],
  ['retiro_cajero', 'Retiro en cajero'],
  ['pago_tarjeta', 'Pago de tarjeta'],
  ['cuota_manejo', 'Cuota de manejo'],
  ['intereses', 'Intereses'],
  ['comision', 'Comisión'],
  ['rechazo', 'Transacción rechazada'],
];

const NOMBRE_TIPO = {
  pago_deuda: 'Abono a deuda',
  transfer_in: 'Abono a bolsillo o meta',
  withdraw_out: 'Retiro de bolsillo o meta',
};

const CLASES = [
  ['expense', 'Gasto'],
  ['income', 'Ingreso'],
  ['transferencia', 'Transferencia a cuenta propia'],
  ['pago_tarjeta', 'Pago de tarjeta'],
  ['cuota_manejo', 'Cuota de manejo'],
  ['interes', 'Intereses'],
  ['avance', 'Avance'],
];
const NOMBRE_CLASE = Object.fromEntries(CLASES);
NOMBRE_CLASE.transferencia = 'Transferencia';

/** Tamaño máximo de un extracto: más que esto congelaría el navegador al leerlo y analizarlo. */
const MAX_CSV_BYTES = 15 * 1024 * 1024;

/** Plural natural: `pl(1, 'mensaje', 'mensajes')` → "1 mensaje". */
const pl = (n, s, p) => `${n} ${Math.abs(n) === 1 ? s : p}`;

/** De dónde salió un pendiente, en palabras del usuario. Se usa igual en el chip y en el filtro. */
export function etiquetaOrigen(t) {
  if (t.origen === 'fijo') return 'Gasto fijo';
  if (t.origen === 'gmail') return 'Correo';
  if (t.origen === 'plantilla') return 'Atajo';
  if (t.fuentes?.some((f) => f.fuente === 'csv')) return 'Extracto';
  if (t.origen === 'importacion') return 'Pegado';
  return 'A mano';
}

/**
 * Valida la edición de un pendiente antes de confirmarlo. Devuelve el mensaje de error o `''`.
 * Una transferencia necesita dos cuentas propias existentes y distintas (si no, se acreditaría el
 * destino sin debitar nada); el pago de tarjeta y el avance necesitan la tarjeta y la cuenta.
 */
export function validarEdicionPendiente(
  clase,
  medioVal,
  destinoVal,
  tarjetaVal,
  cuentas,
  tarjetas,
  monto = 1,
) {
  if (!(Number(monto) > 0)) return 'El monto debe ser mayor que cero';
  const esCuenta = (id) => !!id && cuentas.some((a) => a.id === id);
  // Una tarjeta cerrada ya no suma al pasivo: un cargo nuevo ahí no se vería en ningún saldo.
  const esTarjeta = (id) => !!id && tarjetas.some((c) => c.id === id && c.estado !== 'cerrada');
  const medio = String(medioVal ?? '');
  const medioTarjeta = medio.startsWith('tarjeta:') ? medio.slice(8) : '';
  if (clase === 'transferencia') {
    if (!esCuenta(medio)) return 'Elige la cuenta de origen de la transferencia';
    if (!esCuenta(destinoVal)) return 'Elige la cuenta de destino (para un retiro, tu cuenta de Efectivo)';
    if (destinoVal === medio) return 'El origen y el destino deben ser distintos';
    return '';
  }
  if (clase === 'pago_tarjeta' || clase === 'avance') {
    if (!esTarjeta(tarjetaVal)) return 'Elige la tarjeta';
    if (!esCuenta(medio))
      return clase === 'avance'
        ? 'Elige la cuenta que recibe el avance'
        : 'Elige la cuenta desde la que pagaste';
    return '';
  }
  if (medioTarjeta && clase === 'income') return 'Un ingreso entra a una cuenta, no a una tarjeta';
  if (medioTarjeta && !esTarjeta(medioTarjeta)) return 'La tarjeta elegida ya no existe o está cerrada';
  if (medio && !medioTarjeta && !esCuenta(medio)) return 'La cuenta elegida ya no existe';
  return '';
}

/** Valor del selector "Cuenta o tarjeta" que corresponde a un movimiento guardado. */
function medioDe(t) {
  if (['pago_tarjeta', 'avance'].includes(t.type)) return t.accountId ?? '';
  return t.tarjetaId ? `tarjeta:${t.tarjetaId}` : (t.accountId ?? '');
}

/**
 * Un pendiente está listo para confirmarse sin tocarlo si no espera conciliación, tiene monto,
 * está asociado a una cuenta o tarjeta y pasa la misma validación que la confirmación individual.
 */
export function esListoParaLote(t, datos) {
  if (t.conciliarCon || !(t.amount > 0)) return false;
  const medio = medioDe(t);
  if (!medio) return false;
  return !validarEdicionPendiente(
    t.type,
    medio,
    t.cuentaDestinoId ?? '',
    t.tarjetaId ?? '',
    datos.accounts,
    datos.tarjetas ?? [],
    t.amount,
  );
}

/** Separa un pegado en mensajes: por líneas en blanco o por cada cabecera de banco. */
export function separarMensajes(texto) {
  const limpio = String(texto).trim();
  const bancos = '(?:Bancolombia|Nequi|Daviplata|Davivienda|Lulo(?:\\s+Bank)?|Nu|Banco\\s+de\\s+Bogot[aá])';
  // Con prefijo del banco, cada aparición inicia un mensaje; así un correo con líneas en blanco sigue entero.
  const separador = new RegExp(`${bancos}\\s*(?::|le informa)`, 'i').test(limpio)
    ? new RegExp(`(?=${bancos}\\s*(?::|le informa))`, 'i')
    : /\n\s*\n/;
  return limpio
    .split(separador)
    .map((t) => t.trim())
    .filter((t) => t.length > 5);
}

export function crearIngestaUI(ctx, recursos, opciones = {}) {
  let registro = null;
  let sincronizando = false;
  let reloj = null;
  let subtab = 'pendientes';
  let ultimoResultado = '';
  let filtroOrigen = 'Todos';
  let botonSync = null;

  const avisar = ctx.toast;
  const accion = (fn) => seguro(fn, avisar);

  let claveRegistro = null;
  const reconstruirRegistro = () => {
    claveRegistro = JSON.stringify(ctx.datos().reglasParser ?? []);
    registro = crearRegistro(recursos.patrones, ctx.datos().reglasParser, (e) =>
      registrar(ctx.datos().log, 'error', e),
    );
  };
  // Las reglas de lectura cambian en Ajustes, al vaciar o al restaurar: el registro se rehace solo
  // cuando difieren de las que se compilaron.
  const registroVigente = () => {
    if (!registro || JSON.stringify(ctx.datos().reglasParser ?? []) !== claveRegistro) reconstruirRegistro();
    return registro;
  };
  const contexto = () => ({
    registro: registroVigente(),
    diccionario: recursos.comercios,
    nuevoId: () => ctx.uid('m'),
    ahora: () => isoBogota(),
  });
  const conf = () => ctx.datos().settings.ingesta;

  // Un fijo cuyo cobro real ya llegó no se ofrece: confirmarlo lo duplicaría.
  const pendientes = () =>
    ctx
      .datos()
      .transactions.filter((t) => t.estado === 'pendiente_revision' && !fijoYaCobrado(ctx.datos(), t));
  const noReconocidos = () => ctx.datos().ingesta.filter((i) => i.estado === 'no_reconocido');
  // La misma cuenta del aviso de "Puedes gastar hoy" y del botón de Inicio.
  const contarPendientes = () => contarPorRevisar(ctx.datos());

  /** Sincroniza si está configurado. Nunca lanza: el fallo queda visible y en el registro. */
  async function sincronizarAhora({ manual = false } = {}) {
    const datos = ctx.datos();
    const c = conf();
    if (sincronizando) {
      if (manual) avisar('Ya hay una sincronización en curso');
      return;
    }
    if (!c.activa || !c.url || !c.token) {
      if (manual) avisar('Configura la conexión en Más > Ajustes > Conexión y respaldo');
      return;
    }
    sincronizando = true;
    pintarBotonSync();
    try {
      const cliente = crearCliente({ url: c.url, token: c.token });
      const r = await sincronizar({
        cliente,
        datos,
        // Si se restauró una copia a mitad de la sincronización, estos datos ya no son los de la
        // app: no se guarda ni se confirma nada al servidor, y los mensajes llegan en la próxima.
        guardar: async () => {
          if (ctx.datos() !== datos)
            throw new Error('Los datos cambiaron durante la sincronización; se reintentará');
          await ctx.guardar();
        },
        contexto: contexto(),
        enLinea: () => navigator.onLine !== false,
      });
      if (r.estado === 'offline') {
        ultimoResultado = 'Sin conexión; se reintentará al volver.';
        if (manual) avisar(ultimoResultado);
        return;
      }
      const dias = c.diasTexto ?? 30;
      purgarTextos(datos, dias);
      ultimoResultado = r.nuevos
        ? `${pl(r.nuevos, 'mensaje nuevo', 'mensajes nuevos')}: ${pl(r.confirmados, 'confirmado', 'confirmados')}, ${r.pendientes} por revisar, ${r.noReconocidos} sin reconocer.`
        : 'Sin mensajes nuevos.';
      if (r.invalidos)
        registrar(
          datos.log,
          'error',
          `${pl(r.invalidos, 'mensaje inválido rechazado', 'mensajes inválidos rechazados')}`,
        );
      registrar(datos.log, 'info', `Sincronización: ${ultimoResultado}`);
      if (r.nuevos || manual) avisar(ultimoResultado);
      await ctx.guardar();
      refrescarSinInterrumpir();
    } catch (err) {
      ultimoResultado = err.message;
      registrar(datos.log, 'error', `Sincronización: ${err.codigo ?? ''} ${err.message}`);
      if (manual) avisar(err.message);
      // Si tampoco se puede guardar el registro, el error ya es visible y sigue en memoria.
      await ctx.guardar().catch((e) => console.warn('No se pudo guardar el registro', e));
      refrescarSinInterrumpir();
    } finally {
      sincronizando = false;
      pintarBotonSync();
    }
  }

  /** Refleja la sincronización en el botón sin remontar la vista (no borra borradores). */
  function pintarBotonSync() {
    if (!botonSync?.isConnected) return;
    botonSync.disabled = sincronizando;
    botonSync.textContent = sincronizando ? 'Sincronizando…' : 'Sincronizar ahora';
  }

  /** Con la ingesta apagada no hay un botón gris: se explica y se ofrece el camino para activarla. */
  function barraSincronizar() {
    if (!conf().activa) {
      botonSync = null;
      return h(
        'div',
        { class: 'btn-row' },
        h('p', { class: 'nota' }, 'La ingesta automática está apagada.'),
        h(
          'button',
          {
            class: 'enlace',
            onclick: () => document.dispatchEvent(new CustomEvent('ir-a', { detail: 'mas' })),
          },
          'Activar en Más',
        ),
      );
    }
    botonSync = h(
      'button',
      {
        class: 'btn-ghost ancho',
        onclick: () => sincronizarAhora({ manual: true }),
        disabled: sincronizando,
      },
      sincronizando ? 'Sincronizando…' : 'Sincronizar ahora',
    );
    return botonSync;
  }

  /** Una sincronización de fondo no debe borrar lo que el usuario está escribiendo. */
  function refrescarSinInterrumpir() {
    const activo = document.activeElement;
    if (!activo?.matches?.('input, textarea, select')) {
      ctx.renderAll();
      return;
    }
    activo.addEventListener('blur', () => setTimeout(() => ctx.renderAll(), 0), { once: true });
  }

  function programar() {
    clearInterval(reloj);
    const min = Number(conf().intervaloMin) || 0;
    if (min > 0) reloj = setInterval(() => sincronizarAhora(), min * 60000);
  }

  /* ---------- Vista principal con subpestañas ---------- */
  function render() {
    const total = pendientes().length;
    const pares = paresPorConciliar(ctx.datos().transactions).length;
    const nr = noReconocidos().length;
    const pestanas = [
      ['pendientes', `Pendientes (${total})`],
      ['analisis', 'Análisis'],
      ['conciliacion', `Conciliar (${pares})`],
      ['noreconocidos', `No reconocidos (${nr})`],
      ['importar', 'Importar'],
    ];
    const lista = h(
      'div',
      { class: 'subtabs', role: 'tablist' },
      pestanas.map(([id, t]) =>
        h(
          'button',
          {
            class: 'subtab',
            role: 'tab',
            'aria-selected': String(subtab === id),
            onclick: () => {
              subtab = id;
              render();
            },
          },
          t,
        ),
      ),
    );
    const vistas = {
      pendientes: vistaPendientes,
      analisis: () => h('div', { id: 'vistaAnalisis', class: 'margen-arriba-chico' }),
      conciliacion: vistaConciliacion,
      noreconocidos: vistaNoReconocidos,
      importar: vistaImportar,
    };
    montar(
      'vistaIngesta',
      encabezado('Por revisar', conf().activa ? 'ingesta activa' : 'ingesta apagada'),
      h('div', { class: 'card' }, barraSincronizar(), lista, vistas[subtab]()),
    );
    if (subtab === 'analisis') opciones.onAnalisis?.();
  }

  function vistaPendientes() {
    const lista = pendientes().sort((a, b) => b.date.localeCompare(a.date));
    if (!lista.length)
      return vacio(
        'Nada por revisar',
        'Los movimientos nuevos que necesiten tu visto bueno aparecerán aquí.',
      );
    const origenes = [...new Set(lista.map(etiquetaOrigen))];
    if (filtroOrigen !== 'Todos' && !origenes.includes(filtroOrigen)) filtroOrigen = 'Todos';
    const visibles =
      filtroOrigen === 'Todos' ? lista : lista.filter((t) => etiquetaOrigen(t) === filtroOrigen);
    return h(
      'div',
      {},
      lista.length >= 2 ? barraLote(visibles, origenes) : null,
      visibles.map((t) => filaPendiente(t, lista.length >= 2)),
    );
  }

  /** Acciones sobre la tanda visible (p. ej. los 71 mensajes de la primera sincronización). */
  function barraLote(visibles, origenes) {
    const datos = ctx.datos();
    const listos = visibles.filter((t) => esListoParaLote(t, datos));
    // Los mismos tipos que suman al gasto del mes (intereses y cuota de manejo también).
    const gastos = visibles.filter((t) => TIPOS_GASTO.has(t.type)).reduce((s, t) => s + aEntero(t.amount), 0);
    const ingresos = visibles.filter((t) => t.type === 'income').reduce((s, t) => s + aEntero(t.amount), 0);
    const opciones = [
      'Todos',
      ...['Correo', 'Gasto fijo', 'Extracto', 'Pegado', 'Atajo', 'A mano'].filter((o) =>
        origenes.includes(o),
      ),
    ];

    /** Copia de lo que tocan confirmar/descartar: si el guardado falla, saldos y cola quedan intactos. */
    const conRespaldo = async (fn) => {
      const claves = ['transactions', 'comprasDiferidas', 'reglas', 'accounts'];
      const copia = Object.fromEntries(claves.map((k) => [k, structuredClone(datos[k])]));
      try {
        const n = fn();
        await ctx.guardar();
        return n;
      } catch (err) {
        Object.assign(datos, copia);
        throw err;
      }
    };
    // Solo los IDs capturados al pulsar: un correo que llegue mientras se confirma no entra al lote.
    const vigentes = (ids) =>
      ids.filter((id) => datos.transactions.some((t) => t.id === id && t.estado === 'pendiente_revision'));

    const confirmarListos = accion(async () => {
      const ids = listos.map((t) => t.id);
      const quedan = visibles.length - ids.length;
      if (
        ids.length > 5 &&
        !(await ctx.preguntar(
          `¿Confirmar ${pl(ids.length, 'movimiento listo', 'movimientos listos')}?${quedan ? ` ${pl(quedan, 'queda', 'quedan')} por completar o conciliar.` : ''}`,
        ))
      )
        return;
      const n = await conRespaldo(() => {
        const actuales = vigentes(ids).filter((id) =>
          esListoParaLote(
            datos.transactions.find((t) => t.id === id),
            datos,
          ),
        );
        // Primero los cobros reales; el fijo previsto que uno de ellos ya cubre no se confirma.
        let hechos = 0;
        for (const id of ordenLote(datos, actuales)) {
          const t = datos.transactions.find((x) => x.id === id);
          if (!t || t.estado !== 'pendiente_revision' || fijoYaCobrado(datos, t)) continue;
          confirmar(datos, id, {}, contexto());
          hechos++;
        }
        return hechos;
      });
      ctx.renderAll();
      avisar(
        `${pl(n, 'movimiento confirmado', 'movimientos confirmados')}${quedan ? `; ${pl(quedan, 'queda', 'quedan')} por revisar` : ''}.`,
      );
    });

    const aceptarTodos = accion(async () => {
      const ids = visibles.map((t) => t.id);
      const defectoId = cuentaDefecto?.value || '';
      const nombreDefecto = datos.accounts.find((a) => a.id === defectoId)?.name;
      if (
        ids.length > 5 &&
        !(await ctx.preguntar(
          `¿Aceptar todos los ${pl(ids.length, 'pendiente visible', 'pendientes visibles')}?${nombreDefecto ? ` Los que no tengan cuenta usarán «${nombreDefecto}».` : ''} Después podrás descargarlos en CSV o clasificarlos.`,
        ))
      )
        return;
      let omitidos = 0;
      const n = await conRespaldo(() => {
        // Lo que espera conciliación ("¿es el mismo?") lo decide el usuario: aceptarlo en lote
        // contaría dos veces el gasto que ya registró a mano.
        const actuales = vigentes(ids).filter(
          (id) => !datos.transactions.find((t) => t.id === id)?.conciliarCon,
        );
        for (const id of ordenLote(datos, actuales)) {
          const mov = datos.transactions.find((t) => t.id === id);
          if (!mov) continue;
          // El fijo previsto que un cobro real del lote ya cubrió no se acepta (sería doble).
          if (mov.estado !== 'pendiente_revision' || fijoYaCobrado(datos, mov)) continue;
          if (esListoParaLote(mov, datos)) {
            confirmar(datos, id, {}, { ...contexto(), recordarRegla: false });
            continue;
          }
          const cambios = cambiosParaLote(mov, defectoId, datos.tarjetas ?? []);
          if (!cambios) {
            omitidos++;
            continue;
          }
          confirmar(datos, id, cambios, { ...contexto(), recordarRegla: false });
        }
        return actuales.filter((id) => datos.transactions.find((t) => t.id === id)?.estado === 'confirmado')
          .length;
      });
      ctx.renderAll();
      avisar(
        `${pl(n, 'movimiento aceptado', 'movimientos aceptados')}.${omitidos ? ` ${pl(omitidos, 'movimiento sigue', 'movimientos siguen')} en Pendientes: les falta la cuenta, la tarjeta o el destino.` : ''}`,
      );
    });

    const descartarVisibles = accion(async () => {
      const ids = visibles.map((t) => t.id);
      if (
        !(await ctx.preguntar(
          `¿Descartar ${pl(ids.length, 'pendiente', 'pendientes')}? No afectan tus saldos y el mensaje no volverá a aparecer.`,
        ))
      )
        return;
      const n = await conRespaldo(() => {
        const actuales = vigentes(ids);
        for (const id of actuales) {
          const mov = datos.transactions.find((t) => t.id === id);
          if (!mov.note) mov.note = 'Descartado en lote';
          descartar(datos, id);
        }
        return actuales.length;
      });
      ctx.renderAll();
      avisar(`${pl(n, 'pendiente descartado', 'pendientes descartados')}.`);
    });

    const faltan = visibles.length - listos.length;
    const cuentaDefecto =
      faltan > 0 && datos.accounts.length
        ? selector(
            [['', 'Sin cuenta'], ...datos.accounts.map((a) => [a.id, a.name])],
            datos.accounts[0]?.id ?? '',
          )
        : null;

    return h(
      'div',
      { class: 'lote-barra' },
      opciones.length > 2
        ? h(
            'div',
            { class: 'filtros', role: 'group', 'aria-label': 'Filtrar por origen' },
            opciones.map((o) =>
              h(
                'button',
                {
                  class: 'filtro',
                  'aria-pressed': String(filtroOrigen === o),
                  onclick: () => {
                    filtroOrigen = o;
                    render();
                  },
                },
                o,
              ),
            ),
          )
        : null,
      h(
        'p',
        { class: 'lote-resumen con-cifras' },
        `${pl(visibles.length, 'pendiente', 'pendientes')} · gastos `,
        monto(gastos),
        ' · ingresos ',
        monto(ingresos),
      ),
      listos.length
        ? h(
            'button',
            { class: 'btn-accent ancho', onclick: confirmarListos },
            `Confirmar ${pl(listos.length, 'listo', 'listos')}`,
          )
        : null,
      faltan > 0 && cuentaDefecto ? campo('Cuenta por defecto para los sin cuenta', cuentaDefecto) : null,
      faltan > 0
        ? h(
            'button',
            { class: listos.length ? 'btn-ghost ancho' : 'btn-accent ancho', onclick: aceptarTodos },
            `Aceptar todos (${visibles.length})`,
          )
        : null,
      h(
        'button',
        { class: 'btn-ghost ancho', onclick: descartarVisibles },
        `Descartar visibles (${visibles.length})`,
      ),
    );
  }

  function filaPendiente(t, enTanda = false) {
    const datos = ctx.datos();
    const categoriasUsadas = (tipo) => {
      const esIng = tipo === 'income';
      return [
        ...new Set(
          datos.transactions
            .filter((m) => m.category && (esIng ? m.type === 'income' : m.type !== 'income'))
            .map((m) => m.category),
        ),
      ];
    };
    let tipoCatActual = t.type === 'income' ? 'income' : 'expense';
    const catSelector = crearSelectorCategoria({
      tipo: tipoCatActual,
      valor: t.category ?? '',
      personalizadas: categoriasUsadas(tipoCatActual),
    });
    const comercioIn = h('input', {
      type: 'text',
      value: t.comercio ?? '',
      placeholder: 'Ej. Empanadas, Almuerzo, Arriendo',
    });
    const esPersona = esTransferenciaPersona(t);
    const recordarRegla = h('input', { type: 'checkbox', checked: !esPersona });
    const zonaRecordar = h(
      'label',
      { class: 'campo-check' },
      recordarRegla,
      esPersona
        ? 'Recordar esta categoría para este contacto (desactivado en transferencias a personas)'
        : 'Recordar esta categoría para este comercio',
    );
    // Un cobro fijo puede venir distinto este mes: el monto se ajusta antes de confirmar.
    const montoIn = entradaMonto({ value: String(t.amount), 'aria-label': 'Monto' });
    const medio = selector(
      [
        ['', 'Sin asociar'],
        ...datos.accounts.map((a) => [a.id, a.name]),
        ...datos.tarjetas
          .filter((c) => c.estado !== 'cerrada')
          .map((c) => [`tarjeta:${c.id}`, `Tarjeta ${c.alias}`]),
      ],
      medioDe(t),
    );
    // Un tipo que el editor no ofrece (abono a deuda, retiro de bolsillo) se conserva: si no, el
    // selector caería en "Gasto" y lo convertiría al confirmar.
    const clase = selector(
      CLASES.some(([v]) => v === t.type) ? CLASES : [...CLASES, [t.type, NOMBRE_TIPO[t.type] ?? t.type]],
      t.type,
    );
    const destino = selector(
      [['', 'Sin cuenta de destino'], ...datos.accounts.map((a) => [a.id, a.name])],
      t.cuentaDestinoId ?? '',
    );
    const tarjetaPago = selector(
      [
        ['', 'Elige la tarjeta'],
        ...datos.tarjetas.filter((c) => c.estado !== 'cerrada').map((c) => [c.id, c.alias]),
      ],
      t.tarjetaId ?? '',
    );
    const zonaDividir = h('div', { class: 'formulario', hidden: true });
    const zonaDestino = campo('Cuenta de destino', destino);
    const zonaTarjeta = campo('Tarjeta', tarjetaPago);
    const zonaCategoria = campo('Categoría', catSelector.elemento);
    const zonaMedio = campo('Cuenta o tarjeta', medio);
    // Los campos extra dependen del tipo elegido; se ocultan sin perder lo ya escrito.
    const ajustarCampos = () => {
      const conTarjeta = ['pago_tarjeta', 'avance'].includes(clase.value);
      const nuevoTipoCat = clase.value === 'income' ? 'income' : 'expense';
      if (nuevoTipoCat !== tipoCatActual) {
        tipoCatActual = nuevoTipoCat;
        catSelector.actualizarTipo(nuevoTipoCat, categoriasUsadas(nuevoTipoCat));
      }
      zonaDestino.hidden = clase.value !== 'transferencia';
      zonaTarjeta.hidden = !conTarjeta;
      // Mover dinero entre cuentas propias o pagar la tarjeta no es gasto: no lleva categoría.
      const sinCategoria = ['transferencia', 'pago_tarjeta'].includes(clase.value);
      zonaCategoria.hidden = sinCategoria;
      zonaRecordar.hidden = sinCategoria;
      zonaMedio.querySelector('.campo-etiqueta').textContent =
        clase.value === 'transferencia'
          ? 'Cuenta de origen'
          : conTarjeta
            ? 'Cuenta bancaria'
            : 'Cuenta o tarjeta';
    };
    clase.addEventListener('change', ajustarCampos);
    ajustarCampos();

    const confirmarMov = accion(async () => {
      const valorMedio = medio.value;
      const nuevoMonto = aEntero(montoIn.value);
      const error = validarEdicionPendiente(
        clase.value,
        valorMedio,
        destino.value,
        tarjetaPago.value,
        datos.accounts,
        datos.tarjetas,
        nuevoMonto,
      );
      if (error) throw new Error(error);
      const cambios = {
        // Un abono a deuda o un traslado no llevan categoría de gasto.
        category: NOMBRE_TIPO[clase.value] ? '' : catSelector.valor() || t.category,
        type: clase.value,
        comercio: comercioIn.value.trim() || t.comercio,
      };
      if (nuevoMonto > 0) {
        // El monto que informó el banco sigue sirviendo para reconocer el mismo cobro en el extracto.
        if (nuevoMonto !== t.amount && t.fuentes?.length) cambios.montoIngerido = t.montoIngerido ?? t.amount;
        cambios.amount = nuevoMonto;
      }
      if (['pago_tarjeta', 'avance'].includes(clase.value)) {
        cambios.tarjetaId = tarjetaPago.value;
        cambios.accountId = valorMedio;
      } else if (valorMedio.startsWith('tarjeta:')) {
        cambios.tarjetaId = valorMedio.slice(8);
        cambios.accountId = null;
      } else {
        cambios.tarjetaId = null;
        cambios.accountId = valorMedio || null;
      }
      cambios.cuentaDestinoId = clase.value === 'transferencia' ? destino.value : null;
      confirmar(datos, t.id, cambios, { ...contexto(), recordarRegla: recordarRegla.checked });
      await ctx.guardar();
      ctx.renderAll();
    });
    const descartarMov = (nota) =>
      accion(async () => {
        if (nota) t.note = nota;
        descartar(datos, t.id);
        await ctx.guardar();
        ctx.renderAll();
      });
    const abrirDividir = () => {
      zonaDividir.hidden = !zonaDividir.hidden;
      if (zonaDividir.hidden) return;
      const parte = entradaMonto({ placeholder: 'Monto de la segunda parte' });
      // La segunda parte es del mismo tipo que el movimiento (un ingreso se divide en ingresos).
      const cat2 = crearSelectorCategoria({
        tipo: tipoCatActual,
        valor: tipoCatActual === 'income' ? 'Otros ingresos' : 'Otros',
        personalizadas: categoriasUsadas(tipoCatActual),
        ariaLabel: 'Categoría de la segunda parte',
      });
      montar(
        zonaDividir,
        parte,
        cat2.elemento,
        h(
          'button',
          {
            class: 'btn-ghost',
            onclick: accion(async () => {
              const b = aEntero(parte.value);
              // El total es el monto que se ve en la fila (pudo corregirse antes de dividir).
              const total = aEntero(montoIn.value) > 0 ? aEntero(montoIn.value) : t.amount;
              if (!(b > 0 && b < total)) throw new Error('La segunda parte debe ser menor que el total');
              if (total !== t.amount) {
                // Igual que al confirmar: el monto del banco sigue sirviendo para reconocer el cobro.
                if (t.fuentes?.length) t.montoIngerido ??= t.amount;
                t.amount = total;
              }
              dividir(
                datos,
                t.id,
                [
                  { amount: total - b, category: catSelector.valor() || t.category },
                  {
                    amount: b,
                    category: cat2.valor() || (tipoCatActual === 'income' ? 'Otros ingresos' : 'Otros'),
                  },
                ],
                () => ctx.uid('m'),
              );
              await ctx.guardar();
              ctx.renderAll();
            }),
          },
          'Dividir',
        ),
      );
    };

    // Divulgación progresiva en tandas: lo que ya está completo se confirma con un toque; lo
    // incompleto (o un pendiente suelto) muestra el formulario abierto para ver y ajustar todo.
    const listo = enTanda && esListoParaLote(t, datos);
    const formulario = h(
      'div',
      { class: 'formulario', hidden: listo },
      campo('Tipo', clase),
      campo('Monto', montoIn),
      campo('Concepto / qué fue', comercioIn),
      zonaCategoria,
      zonaRecordar,
      zonaMedio,
      zonaDestino,
      zonaTarjeta,
    );
    const nombreCuenta = (id) => datos.accounts.find((a) => a.id === id)?.name;
    const nombreTarjeta = (id) => datos.tarjetas.find((c) => c.id === id)?.alias;
    const partesResumen = [NOMBRE_CLASE[t.type] ?? t.type];
    if (t.type === 'transferencia')
      partesResumen.push(`${nombreCuenta(t.accountId)} → ${nombreCuenta(t.cuentaDestinoId)}`);
    else if (['pago_tarjeta', 'avance'].includes(t.type))
      partesResumen.push(`Tarjeta ${nombreTarjeta(t.tarjetaId)}`, nombreCuenta(t.accountId));
    else
      partesResumen.push(
        t.category || 'Sin categoría',
        t.tarjetaId ? `Tarjeta ${nombreTarjeta(t.tarjetaId)}` : nombreCuenta(t.accountId),
      );
    const resumen = listo
      ? h(
          'div',
          { class: 'fp-resumen' },
          h('span', {}, partesResumen.filter(Boolean).join(' · ')),
          h(
            'button',
            {
              class: 'enlace',
              'aria-expanded': 'false',
              onclick: (e) => {
                formulario.hidden = !formulario.hidden;
                e.currentTarget.setAttribute('aria-expanded', String(!formulario.hidden));
                e.currentTarget.textContent = formulario.hidden ? 'Cambiar' : 'Ocultar';
              },
            },
            'Cambiar',
          ),
        )
      : null;

    return h(
      'article',
      { class: 'fila-pendiente' },
      h('div', { class: 'fp-monto' }, monto(t.amount), h('span', { class: 'chip' }, etiquetaOrigen(t))),
      h(
        'div',
        { class: 'fp-detalle' },
        `${t.comercio || 'Sin comercio'} · ${t.date}${t.hora ? ` ${t.hora}` : ''}${t.referenciaBanco ? ` · Ref ${t.referenciaBanco}` : ''}`,
      ),
      t.conciliarCon
        ? h('div', { class: 'chip chip-aviso' }, 'Puede estar ya registrado a mano: revisa Conciliar.')
        : null,
      resumen,
      formulario,
      zonaDividir,
      h(
        'div',
        { class: 'fp-acciones' },
        h('button', { class: 'btn-accent ancho', onclick: confirmarMov }, 'Confirmar'),
        h(
          'div',
          { class: 'fp-secundarias' },
          h('button', { class: 'btn-ghost', onclick: abrirDividir }, 'Dividir'),
          h('button', { class: 'btn-ghost', onclick: descartarMov('No es mío') }, 'No es mío'),
          h('button', { class: 'btn-ghost peligro', onclick: descartarMov() }, icono('cerrar'), 'Descartar'),
        ),
      ),
    );
  }

  function vistaConciliacion() {
    const pares = paresPorConciliar(ctx.datos().transactions);
    if (!pares.length)
      return vacio(
        'Sin coincidencias',
        'Si un mensaje coincide con algo que registraste a mano, podrás unirlos aquí.',
      );
    return h(
      'div',
      {},
      pares.map(({ ingerido, manual }) =>
        h(
          'article',
          { class: 'fila-pendiente' },
          h('div', { class: 'fp-monto' }, monto(ingerido.amount)),
          h(
            'div',
            { class: 'fp-detalle' },
            `Mensaje: ${ingerido.comercio || 'sin comercio'}, ${ingerido.date}`,
          ),
          h(
            'div',
            { class: 'fp-detalle' },
            `A mano: ${manual.category || 'sin categoría'}, ${manual.date}${manual.note ? `, ${manual.note}` : ''}`,
          ),
          h(
            'div',
            { class: 'fp-acciones' },
            h(
              'button',
              {
                class: 'btn-accent',
                onclick: accion(async () => {
                  vincular(ctx.datos(), ingerido.id, { nuevoId: () => ctx.uid('m') });
                  await ctx.guardar();
                  ctx.renderAll();
                }),
              },
              'Es el mismo',
            ),
            h(
              'button',
              {
                class: 'btn-ghost',
                onclick: accion(async () => {
                  mantenerSeparados(ctx.datos(), ingerido.id);
                  await ctx.guardar();
                  ctx.renderAll();
                }),
              },
              'Son distintos',
            ),
          ),
        ),
      ),
    );
  }

  function vistaNoReconocidos() {
    const lista = noReconocidos();
    if (!lista.length)
      return vacio(
        'Todo reconocido',
        'Si el banco cambia el formato de un mensaje, lo verás aquí para enseñárselo a la app.',
      );
    return h(
      'div',
      {},
      lista.map((item) => {
        const tipo = selector(TIPOS_PARSER, 'compra_debito');
        const ensenar = accion(async () => {
          const datos = ctx.datos();
          datos.reglasParser.push(proponerRegla(item.textoRelevante, tipo.value));
          reconstruirRegistro();
          const texto = item.textoRelevante;
          item.estado = 'error';
          const { resultado } = procesarMensaje(
            datos,
            { rowId: item.rowId, fuente: item.fuente, recibidoEn: item.recibidoEn, textoRelevante: texto },
            contexto(),
          );
          if (resultado === 'no_reconocido') {
            // Una regla que no reconoce su propio ejemplo no sirve: no se conserva.
            datos.reglasParser.pop();
            reconstruirRegistro();
            avisar('No pude crear una regla para este mensaje');
          } else {
            avisar('Regla aprendida');
          }
          await ctx.guardar();
          ctx.renderAll();
        });
        const ignorar = accion(async () => {
          item.estado = 'importado';
          delete item.textoRelevante;
          await ctx.guardar();
          ctx.renderAll();
        });
        return h(
          'article',
          { class: 'fila-pendiente' },
          h('p', { class: 'fp-detalle' }, item.textoRelevante ?? '(texto ya borrado)'),
          campo('¿Qué tipo de movimiento es?', tipo),
          h(
            'div',
            { class: 'fp-acciones' },
            h(
              'button',
              { class: 'btn-accent', onclick: ensenar, disabled: !item.textoRelevante },
              'Enseñar a la app',
            ),
            h('button', { class: 'btn-ghost', onclick: ignorar }, 'Ignorar'),
          ),
        );
      }),
    );
  }

  function vistaImportar() {
    const datos = ctx.datos();
    const caja = h('textarea', {
      rows: 4,
      'aria-label': 'Mensajes del banco',
      placeholder: 'Pega una o varias alertas (Bancolombia, Nequi, Daviplata, Davivienda, Nu, Lulo)',
    });
    const importar = accion(async () => {
      const mensajes = separarMensajes(caja.value);
      if (!mensajes.length) throw new Error('Pega al menos un mensaje');
      const conteo = {
        confirmado: 0,
        pendiente: 0,
        no_reconocido: 0,
        duplicado: 0,
        repetido: 0,
        descartado: 0,
        publicidad: 0,
      };
      const recibidoEn = isoBogota();
      for (const texto of mensajes) {
        const { resultado } = procesarMensaje(
          ctx.datos(),
          { rowId: idMensajePegado(texto, recibidoEn), fuente: 'manual', recibidoEn, textoRelevante: texto },
          contexto(),
        );
        conteo[resultado]++;
      }
      await ctx.guardar();
      caja.value = '';
      avisar(
        `${pl(mensajes.length, 'mensaje', 'mensajes')}: ${pl(conteo.confirmado, 'confirmado', 'confirmados')}, ${conteo.pendiente} por revisar, ${conteo.no_reconocido} sin reconocer, ${conteo.repetido + conteo.duplicado} ya existían.`,
      );
      ctx.renderAll();
    });

    /* --- Importador de extractos Excel (.xlsx) y CSV/TSV --- */
    const opcionesMedio = [
      ['', 'Sin cuenta asignada'],
      ...datos.accounts.map((a) => [`c:${a.id}`, a.name]),
      ...datos.tarjetas.filter((t) => t.estado !== 'cerrada').map((t) => [`t:${t.id}`, `Tarjeta ${t.alias}`]),
    ];
    const medioCsv = selector(opcionesMedio, opcionesMedio[1]?.[0] ?? '');
    const invertir = h('input', { type: 'checkbox' });
    const comoPendiente = h('input', { type: 'checkbox' });
    const archivoCsv = h('input', {
      type: 'file',
      multiple: true,
      accept:
        '.xlsx,.csv,.tsv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      class: 'archivo-oculto',
    });
    const zonaPreview = h('div', { class: 'formulario' });
    let analisisActual = null;
    let archivosCargados = [];
    // Mientras el usuario no toque la casilla, el signo lo decide el importador según el banco
    // detectado o el destino (tarjeta); la casilla solo refleja esa decisión.
    let invertirTocado = false;
    // El destino se sugiere una sola vez por carga de archivos; luego manda el usuario.
    let destinoSugerido = false;
    let destinoTocado = false;

    const leerDestino = () => {
      const v = medioCsv.value;
      return {
        accountId: v.startsWith('c:') ? v.slice(2) : null,
        tarjetaId: v.startsWith('t:') ? v.slice(2) : null,
      };
    };

    const pintarPreview = () => {
      zonaPreview.replaceChildren();
      if (!archivosCargados.length) return;
      const { accountId, tarjetaId } = leerDestino();
      try {
        analisisActual = analizarVariosCsv(archivosCargados, ctx.datos(), {
          accountId,
          tarjetaId,
          diccionario: recursos.comercios,
          invertirSigno: invertirTocado ? invertir.checked : undefined,
        });
      } catch (err) {
        analisisActual = null;
        zonaPreview.append(h('p', { class: 'nota', role: 'alert' }, err.message));
        return;
      }
      // Un extracto de tarjeta y uno de cuenta no comparten destino ni signo: juntos, uno de los dos
      // quedaría cargado al producto equivocado.
      if (mezclaTarjetaYCuenta(analisisActual.archivos)) {
        analisisActual = null;
        zonaPreview.append(
          h(
            'p',
            { class: 'nota', role: 'alert' },
            'Elegiste extractos de tarjeta y de cuenta a la vez. Impórtalos por separado, cada uno con su destino.',
          ),
        );
        return;
      }
      const bancoTarjeta = analisisActual.archivos.find((a) => a.banco?.tarjeta)?.banco ?? null;
      if (bancoTarjeta && !tarjetaId && !destinoSugerido && !destinoTocado) {
        destinoSugerido = true;
        const sugerida = sugerirTarjeta(ctx.datos().tarjetas, bancoTarjeta);
        if (sugerida) {
          // Un extracto de tarjeta importado a una cuenta entraría con los signos y saldos mal.
          medioCsv.value = `t:${sugerida.id}`;
          pintarPreview();
          return;
        }
      }
      // Un extracto de tarjeta solo entra a una tarjeta: cargado a la cuenta, la bajaría con compras a
      // crédito. También si el usuario eligió una cuenta en «Destino» (decisión 22).
      if (!extractoAdmiteDestino(analisisActual.archivos, { tarjetaId })) {
        analisisActual = null;
        zonaPreview.append(
          h(
            'p',
            { class: 'nota', role: 'alert' },
            (ctx.datos().tarjetas ?? []).some((t) => t.estado !== 'cerrada')
              ? 'Es un extracto de tarjeta de crédito: elige en «Destino» la tarjeta a la que pertenece.'
              : 'Es un extracto de tarjeta de crédito. Agrega la tarjeta en Deudas › Tarjetas y vuelve a importarlo.',
          ),
        );
        return;
      }
      // Sin tocar la casilla, refleja lo que decidió el importador para cada archivo.
      if (!invertirTocado)
        invertir.checked = analisisActual.archivos.some((a) => (a.banco ? a.banco.tarjeta : !!tarjetaId));
      const { nuevos, duplicados, omitidas, filas } = analisisActual;
      const bancosDetectados = [
        ...new Set(analisisActual.archivos.flatMap((a) => (a.banco ? [a.banco.nombre] : []))),
      ].join(', ');
      const contarSeleccionadas = () => filas.filter((f) => f.seleccionada !== false).length;
      const botonImportar = h(
        'button',
        {
          class: 'btn-accent',
          onclick: accion(async () => {
            const { accountId, tarjetaId } = leerDestino();
            const r = importarFilasCsv(analisisActual.filas, ctx.datos(), {
              accountId,
              tarjetaId,
              estado: comoPendiente.checked ? 'pendiente_revision' : 'confirmado',
              nuevoId: () => ctx.uid('m'),
            });
            await ctx.guardar();
            archivosCargados = [];
            analisisActual = null;
            avisar(
              `${pl(r.importados, 'movimiento importado', 'movimientos importados')}${r.omitidos ? `; ${pl(r.omitidos, 'omitido', 'omitidos')} por ya existir` : ''}.`,
            );
            ctx.renderAll();
          }),
        },
        '',
      );
      const actualizarBoton = () => {
        const n = contarSeleccionadas();
        // Aun sin filas nuevas, importar completa los ya registrados (cuotas, referencia, cuenta).
        const completar = filas.filter((f) => f.duplicado && f.seleccionada === false).length;
        botonImportar.disabled = n === 0 && completar === 0;
        botonImportar.textContent =
          n > 0
            ? `Importar ${pl(n, 'seleccionado', 'seleccionados')}`
            : completar > 0
              ? `Completar ${pl(completar, 'movimiento ya registrado', 'movimientos ya registrados')}`
              : 'Sin movimientos seleccionados';
      };
      actualizarBoton();

      const limiteVista = 60;
      const filaVista = (f) => {
        const check = h('input', {
          type: 'checkbox',
          class: 'csv-fila-check',
          checked: f.seleccionada !== false,
          'aria-label': `Incluir ${f.descripcion || 'movimiento'} del ${f.fecha}`,
          onchange: (ev) => {
            f.seleccionada = ev.target.checked;
            if (f.duplicado) f.forzar = ev.target.checked;
            actualizarBoton();
          },
        });
        return h(
          'div',
          { class: `csv-fila${f.duplicado ? ' csv-dup' : ''}` },
          check,
          h(
            'div',
            { class: 'csv-fila-info' },
            h('div', { class: 'csv-fila-titulo' }, f.descripcion || 'Sin descripción'),
            h(
              'div',
              { class: 'csv-fila-sub' },
              `${f.fecha} · ${f.category || 'Sin categoría'}${f.referencia ? ` · Ref ${f.referencia}` : ''}`,
              f.duplicado ? h('span', { class: 'csv-motivo' }, f.motivoDuplicado || 'Ya existe') : null,
            ),
          ),
          // Intereses y cuota de manejo también son cargos (salen con signo negativo).
          monto(TIPOS_GASTO.has(f.type) ? -f.amount : f.amount),
        );
      };
      zonaPreview.append(
        h(
          'div',
          { class: 'csv-resumen' },
          `${pl(archivosCargados.length, 'archivo', 'archivos')} · ${pl(nuevos, 'nuevo', 'nuevos')}, ${duplicados} ya existían${omitidas ? `, ${pl(omitidas, 'fila omitida', 'filas omitidas')}` : ''}.${bancosDetectados ? ` Detectado: ${bancosDetectados}.` : ''}`,
        ),
        filas.length ? h('div', { class: 'csv-lista' }, filas.slice(0, limiteVista).map(filaVista)) : null,
        filas.length > limiteVista
          ? h(
              'p',
              { class: 'nota' },
              `Mostrando ${limiteVista} de ${filas.length} filas. Al importar se incluirán todas las seleccionadas.`,
              ' ',
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn-mini',
                  // Para poder quitar también filas de más abajo antes de importar.
                  onclick: (ev) => {
                    zonaPreview
                      .querySelector('.csv-lista')
                      ?.append(...filas.slice(limiteVista).map(filaVista));
                    ev.target.closest('p')?.remove();
                  },
                },
                'Ver todas',
              ),
            )
          : null,
        filas.length ? botonImportar : null,
      );
    };

    medioCsv.onchange = () => {
      destinoTocado = true;
      pintarPreview();
    };
    invertir.onchange = () => {
      invertirTocado = true;
      pintarPreview();
    };
    archivoCsv.onchange = accion(async (e) => {
      const seleccionados = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (!seleccionados.length) return;
      const leidos = [];
      for (const f of seleccionados) {
        if (f.size > MAX_CSV_BYTES)
          throw new Error(`${f.name} pesa más de 15 MB. Exporta un rango de fechas más corto.`);
        const buffer = await f.arrayBuffer();
        const xlsx = f.name.toLowerCase().endsWith('.xlsx') || esXlsx(buffer);
        const texto = xlsx ? await xlsxACsv(buffer) : decodificarTexto(buffer);
        // Solo se importa la primera hoja: si otras tienen datos, se avisa para no perderlos sin saberlo.
        const otras = xlsx ? await otrasHojasConDatos(buffer) : [];
        if (otras.length)
          ctx.toast(
            `${f.name}: solo se importa la primera hoja; ${otras.length} hoja(s) más tienen datos. Guárdalas como archivos aparte.`,
          );
        leidos.push({ nombre: f.name, texto });
      }
      archivosCargados = leidos;
      destinoSugerido = false;
      pintarPreview();
    });

    return h(
      'div',
      { class: 'formulario' },
      h('h3', {}, 'Pegar alertas'),
      caja,
      h('button', { class: 'btn-accent', onclick: importar }, 'Importar mensajes'),
      h(
        'p',
        { class: 'nota' },
        'Funciona sin conexión. Soporta Bancolombia, Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá.',
      ),
      h('h3', { class: 'separador-bloque' }, 'Importar extractos (Excel o CSV)'),
      h(
        'p',
        { class: 'nota' },
        'Sube uno o varios extractos .xlsx de Bancolombia o archivos CSV (incluido el formato exportado por la app). Cruza referencias y fechas con tus correos para evitar duplicados.',
      ),
      campo('Cuenta o tarjeta del extracto', medioCsv),
      h(
        'label',
        { class: 'campo-check' },
        invertir,
        'Invertir signo (extractos de tarjeta con compras positivas)',
      ),
      h(
        'label',
        { class: 'campo-check' },
        comoPendiente,
        'Dejar en "Pendientes" para revisar antes de confirmar',
      ),
      archivoCsv,
      h(
        'div',
        { class: 'btn-row' },
        h(
          'button',
          { class: 'btn-accent', onclick: () => archivoCsv.click() },
          'Seleccionar extractos (.xlsx / .csv)',
        ),
        h(
          'button',
          {
            class: 'btn-ghost',
            onclick: () =>
              ctx.descargar(
                'plantilla-movimientos.csv',
                '\uFEFF' + plantillaCsvMovimientos(),
                'text/csv;charset=utf-8',
              ),
          },
          'Descargar plantilla CSV',
        ),
      ),
      zonaPreview,
      bloqueCobertura(datos, diaBogota()),
    );
  }

  /* ---------- Ajustes ---------- */
  function renderAjustes() {
    const contenedor = document.getElementById('vistaAjustesIngesta');
    if (!contenedor) return;
    const c = conf();
    const url = h('input', {
      type: 'url',
      value: c.url,
      placeholder: 'https://script.google.com/macros/s/…/exec',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const token = h('input', {
      type: 'password',
      value: '',
      placeholder: c.token
        ? 'Token guardado (escribe uno nuevo para cambiarlo)'
        : 'Token de al menos 32 caracteres',
      autocomplete: 'off',
    });
    const intervalo = selector(
      [
        ['0', 'Solo al abrir la app'],
        ['5', 'Cada 5 minutos'],
        ['15', 'Cada 15 minutos'],
        ['30', 'Cada 30 minutos'],
      ],
      String(c.intervaloMin ?? 0),
    );
    const auto = h('input', { type: 'checkbox', checked: c.autoConfirmar !== false });
    const umbral = selector(
      [
        ['0.9', 'Alta (90 %)'],
        ['0.95', 'Muy alta (95 %)'],
        ['0.8', 'Media (80 %)'],
      ],
      String(c.umbralAutoConfirmar ?? 0.9),
    );
    const conservar = h('input', { type: 'checkbox', checked: !!c.conservarTexto });
    const dias = h('input', {
      type: 'number',
      min: '1',
      max: '365',
      inputmode: 'numeric',
      value: String(c.diasTexto ?? 30),
    });
    const estado = h('p', { class: 'nota', role: 'status' }, resumenEstado());

    /** Valida el formulario sin tocar la configuración vigente. */
    const leer = () => {
      const u = url.value.trim();
      if (u && !urlValida(u)) throw new Error('La URL debe empezar por https://script.google.com/');
      const t = token.value.trim();
      if (t && t.length < 32) throw new Error('El token debe tener al menos 32 caracteres');
      return {
        url: u,
        token: t || c.token,
        autoConfirmar: auto.checked,
        umbralAutoConfirmar: Number(umbral.value),
        conservarTexto: conservar.checked,
        intervaloMin: Number(intervalo.value),
        diasTexto: Math.max(1, aEntero(dias.value) || 30),
      };
    };
    const guardarYActivar = accion(async () => {
      const nueva = leer();
      if (!nueva.url || !nueva.token) throw new Error('Falta la URL o el token');
      // Solo se reemplaza lo vigente si la prueba pasa: un token malo no rompe el que funciona.
      const r = await crearCliente({ url: nueva.url, token: nueva.token, reintentos: 1 }).probar();
      Object.assign(c, nueva, { activa: true });
      await ctx.guardar();
      programar();
      avisar(`Conectado. ${pl(r.pendientes ?? 0, 'mensaje', 'mensajes')} en espera.`);
      await sincronizarAhora();
      ctx.renderAll();
    });
    const soloGuardar = accion(async () => {
      const nueva = leer();
      Object.assign(c, nueva);
      if (!c.url || !c.token) c.activa = false;
      await ctx.guardar();
      programar();
      avisar('Ajustes guardados');
      ctx.renderAll();
    });
    const borrar = accion(async () => {
      if (!(await ctx.preguntar('¿Eliminar el token y apagar la ingesta? Tus movimientos se conservan.')))
        return;
      Object.assign(c, { token: '', activa: false });
      await ctx.guardar();
      programar();
      ctx.renderAll();
    });
    montar(
      contenedor,
      h(
        'div',
        { class: 'formulario' },
        estado,
        campo('URL del script', url),
        campo('Token', token),
        campo('Frecuencia con la app abierta', intervalo),
        h('label', { class: 'campo-check' }, auto, 'Confirmar solo lo que tenga confianza alta'),
        campo('Nivel de confianza', umbral),
        h('label', { class: 'campo-check' }, conservar, 'Guardar el texto de los mensajes'),
        campo('Eliminar textos después de (días)', dias),
        h('button', { class: 'btn-accent', onclick: guardarYActivar }, 'Probar conexión y activar'),
        h(
          'div',
          { class: 'btn-row' },
          h('button', { class: 'btn-ghost', onclick: soloGuardar }, 'Guardar'),
          h('button', { class: 'btn-ghost', onclick: borrar }, icono('eliminar'), 'Eliminar token'),
        ),
      ),
    );
  }

  function resumenEstado() {
    const c = conf();
    const s = ctx.datos().settings.sync;
    if (!c.activa) return 'Apagada. Tus datos no salen ni entran del dispositivo.';
    const ultima = s?.ultima ? `${s.ultima.slice(0, 10)} ${s.ultima.slice(11, 16)}` : 'nunca';
    return `Activa. Última sincronización: ${ultima}. Por revisar: ${contarPendientes()}. ${ultimoResultado}`;
  }

  /* ---------- Arranque ---------- */
  function iniciar() {
    reconstruirRegistro();
    programar();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') sincronizarAhora();
    });
    window.addEventListener('online', () => sincronizarAhora());
    sincronizarAhora();
  }

  function abrirSubtab(id) {
    if (['pendientes', 'analisis', 'conciliacion', 'noreconocidos', 'importar'].includes(id)) subtab = id;
    render();
  }

  return { render, renderAjustes, iniciar, contarPendientes, abrirSubtab };
}

/** ¿Hay en el lote extractos de tarjeta junto con extractos de cuenta (o sin banco reconocido)? */
export function mezclaTarjetaYCuenta(archivos) {
  const tarjeta = archivos.filter((a) => a.banco?.tarjeta).length;
  return tarjeta > 0 && tarjeta < archivos.length;
}

/** En un lote, los movimientos reales van antes que los cobros fijos previstos. */
export function ordenLote(datos, ids) {
  const esFijo = (id) => datos.transactions.find((t) => t.id === id)?.origen === 'fijo';
  return [...ids.filter((id) => !esFijo(id)), ...ids.filter(esFijo)];
}

/**
 * Identidad de un mensaje pegado. Sin fecha en el texto, su fecha es la del día en que se pega:
 * la misma alerta pegada otro día es otra compra, no un repetido.
 */
export function idMensajePegado(texto, recibidoEn) {
  const conFecha = /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b|\b\d{4}-\d{2}-\d{2}\b/.test(texto);
  return conFecha
    ? `manual_${hashTexto(texto)}`
    : `manual_${hashTexto(texto)}_${String(recibidoEn).slice(0, 10)}`;
}

/** ¿Los extractos pueden entrar al destino elegido? Uno de tarjeta solo entra a una tarjeta. */
export function extractoAdmiteDestino(archivos, { tarjetaId }) {
  return !!tarjetaId || !(archivos ?? []).some((a) => a.banco?.tarjeta);
}
