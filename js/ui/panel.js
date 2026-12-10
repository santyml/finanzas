/** Inicio (hoy, salud, patrimonio), presupuesto, exportes, seguridad, diagnóstico y guía inicial. */

import {
  h,
  s,
  montar,
  monto,
  montoFlujo,
  campo,
  entradaMonto,
  selector,
  vacio,
  irA,
  encabezado,
  seguro,
  desplazarA,
} from './dom.js';
import { icono } from './iconos.js';
import { aEntero, formatear, formatearConSigno } from '../domain/money.js';
import { diaBogota, ultimoDiaMes, plural, sumarMeses } from '../domain/fechas.js';
import { abrirResumenMes, nombreMes } from './resumen.js';
import { avanceConRitmo, sugerirPresupuestos, regla503020 } from '../domain/presupuesto.js';
import { indicadoresSalud, puntajeSalud, metaAhorro } from '../domain/salud.js';
import { cuantoPuedoGastar, contarPorRevisar } from '../domain/gastoHoy.js';
import { proximosCompromisos } from '../domain/analisis.js';
import { estadisticasMes, textoTasaAhorro, movimientosHasta } from '../domain/movimientos.js';
import { proyectarFlujoCaja, avisoProyeccion, fechaLarga } from '../domain/proyeccion.js';
import { resumenPatrimonio, planesMetas } from '../domain/patrimonio.js';
import { bloqueEvolucion, resumenMetas } from './patrimonio.js';
import { saldoTarjeta, alertasTarjeta, cicloVigente } from '../domain/tarjetas.js';
import { tablasPowerBi, archivosCsv } from '../services/exportacion.js';
import {
  hashPin,
  verificarPin,
  registrarIntentoFallido,
  limpiarIntentos,
  tiempoRestanteBloqueo,
  tieneBloqueoActivo,
  soportaBiometria,
  registrarBiometria,
  verificarBiometria,
  crearControlBloqueo,
} from '../services/seguridad.js';
import { subirRespaldoNube, descargarRespaldoNube } from '../services/nube.js';
import { prepararRestauracion } from '../services/backup.js';
import { tamanoDatos } from '../db.js';
import { migrar, VERSION_ACTUAL } from '../services/migraciones.js';
import { CATEGORIAS_GASTO } from '../domain/categorias.js';
import { crearSeccionReglas } from './reglas.js';

export const VERSION_APP = '8.1.0';
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// Colores de la composición del patrimonio (distintos entre sí también para daltonismo).
const COLOR_ACTIVO = {
  cuentas: '#199E70',
  bolsillos: '#3987E5',
  metas: '#C98500',
  inversiones: '#8A63D2',
  aFavorTarjetas: '#1A8FA6',
};

/** "en 3 días", "mañana", "hoy", "hace 2 días". */
function textoDias(dias) {
  if (dias == null) return 'este mes';
  if (dias === 0) return 'hoy';
  if (dias === 1) return 'mañana';
  if (dias === -1) return 'ayer';
  return dias > 0 ? `en ${dias} días` : `hace ${-dias} días`;
}

/** Anillo de avance (0 a 100) dibujado en SVG; el número va encima como texto normal. */
function anillo(porcentaje, tamano = 76, grosor = 8) {
  const radio = (tamano - grosor) / 2;
  const largo = 2 * Math.PI * radio;
  const centro = tamano / 2;
  const comun = { cx: centro, cy: centro, r: radio, fill: 'none', 'stroke-width': grosor };
  return s(
    'svg',
    { viewBox: `0 0 ${tamano} ${tamano}`, width: tamano, height: tamano, 'aria-hidden': 'true' },
    s('circle', { ...comun, class: 'pista' }),
    s('circle', {
      ...comun,
      class: 'avance',
      'stroke-linecap': 'round',
      'stroke-dasharray': largo.toFixed(1),
      'stroke-dashoffset': (largo * (1 - Math.max(0, Math.min(100, porcentaje)) / 100)).toFixed(1),
      transform: `rotate(-90 ${centro} ${centro})`,
    }),
  );
}

/** Saldo proyectado día a día: línea, raya en $0 si la cruza y punto en el día más bajo. */
function graficoProyeccion(dias, minimo) {
  const ancho = 300;
  const alto = 72;
  const valores = dias.map((d) => d.saldo);
  const piso = Math.min(0, ...valores);
  const techo = Math.max(0, ...valores);
  const rango = techo - piso || 1;
  const x = (i) => 4 + (i / Math.max(1, valores.length - 1)) * (ancho - 8);
  const y = (v) => 6 + (1 - (v - piso) / rango) * (alto - 12);
  const puntos = valores.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const iMin = dias.findIndex((d) => d.fecha === minimo.fecha);
  return s(
    'svg',
    {
      class: 'chispa flujo-caja-grafico',
      viewBox: `0 0 ${ancho} ${alto}`,
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': document.body.classList.contains('discreto')
        ? `Saldo proyectado a ${dias.length - 1} días; punto más bajo el ${fechaLarga(minimo.fecha)}`
        : `Saldo proyectado a ${dias.length - 1} días; mínimo ${formatear(minimo.saldo)} el ${fechaLarga(minimo.fecha)}`,
    },
    s('line', { class: 'cero', x1: 4, x2: ancho - 4, y1: y(0).toFixed(1), y2: y(0).toFixed(1) }),
    s('polyline', { class: 'linea', points: puntos, 'vector-effect': 'non-scaling-stroke' }),
    s('circle', {
      class: `punto${minimo.saldo < 0 ? ' negativo' : ''}`,
      cx: x(iMin).toFixed(1),
      cy: y(minimo.saldo).toFixed(1),
      r: 3.5,
    }),
  );
}

/** Tarjeta "Flujo de caja (90 días)" para Inicio: gráfico y aviso; null si no hay nada que proyectar. */
function tarjetaFlujoCaja(datos, dia) {
  const p = proyectarFlujoCaja(datos, dia, 90);
  if (!p.eventos.length && !p.gastoDiario) return null;
  const aviso = avisoProyeccion(p);
  return [
    encabezado('Flujo de caja', '90 días'),
    h(
      'div',
      { class: 'card flujo-caja' },
      graficoProyeccion(p.dias, p.minimo),
      h('div', { class: `chip ${aviso.nivel === 'urgente' ? 'chip-urgente' : 'chip-info'}` }, aviso.texto),
    ),
  ];
}

export function crearPanelUI(ctx, ingesta) {
  const accion = (fn) => seguro(fn, ctx.toast);
  const hoy = () => diaBogota();
  let biometriaDisponible = null;
  let controlBloqueo = null;
  let promesaBloqueo = null;
  let operacionNube = false;

  // Estado de Presupuesto que sobrevive a renderAll: montos editados en las sugerencias, el
  // formulario "Agregar presupuesto" abierto y lo que lleva escrito.
  const estadoPresupuesto = { sugeridos: new Map(), agregarAbierto: false, categoria: '', limite: '' };
  // Reglas aprendidas se arma una vez: así conserva su búsqueda y si está abierta.
  let reglas = null;
  /** Tras redibujar, devuelve el foco al primer elemento que exista (o a ninguno). */
  const enfocar = (...selectores) => {
    for (const sel of selectores) {
      const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
      if (el?.isConnected) return el.focus();
    }
  };

  soportaBiometria().then((ok) => {
    biometriaDisponible = ok;
    if (document.getElementById('vistaAjustes')?.childElementCount) renderAjustes();
  });

  /** Lo que importa hoy: estado vacío, cuánto puedes gastar, avisos y qué pagos vienen. */
  function renderHoy() {
    const datos = ctx.datos();
    const dia = hoy();
    const mes = dia.slice(0, 7);
    const gasto = cuantoPuedoGastar(datos, dia);
    const tarjetas = datos.tarjetas.filter((t) => t.estado !== 'cerrada');
    const urgentes = tarjetas
      .flatMap((t) =>
        alertasTarjeta(t, saldoTarjeta(t, movimientosHasta(datos.transactions, dia)), {
          hoy: dia,
          cicloActual: cicloVigente(datos.ciclos, t.id, dia),
        }),
      )
      .filter((a) => a.nivel !== 'info');
    const porRevisar = contarPorRevisar(datos);
    const compromisos = proximosCompromisos(datos, dia, 30).slice(0, 6);
    const avanceMes = Math.round((Number(dia.slice(8, 10)) / ultimoDiaMes(mes)) * 100);

    // La cifra va en la portada (lo primero que se ve); aquí, de dónde sale y qué tan confiable es.
    const heroNumero = document.getElementById('heroGastable');
    if (heroNumero) {
      heroNumero.textContent = gasto.porDia == null ? '—' : formatear(gasto.porDia);
      heroNumero.classList.toggle('negativo', gasto.porDia === 0);
      const confianza = document.getElementById('heroConfianza');
      confianza.hidden = gasto.porDia == null || gasto.confiable;
      confianza.textContent = gasto.confiable ? '' : 'Puede no ser exacto: mira los avisos en Hoy.';
    }

    const tarjetaHoy =
      gasto.porDia != null || urgentes.length || porRevisar
        ? h(
            'div',
            { class: 'card' },
            gasto.porDia != null
              ? h(
                  'div',
                  { class: 'ritmo' },
                  h(
                    'small',
                    {},
                    gasto.limitante === 'caja' ? 'Límite de hoy: tu caja' : 'Límite de hoy: tu plan del mes',
                  ),
                  h('p', { class: 'nota' }, gasto.explicacion),
                  h(
                    'div',
                    {
                      class: 'mes-avance',
                      role: 'progressbar',
                      'aria-valuemin': '0',
                      'aria-valuemax': '100',
                      'aria-valuenow': String(avanceMes),
                      'aria-label': `Ha pasado el ${avanceMes} % del mes`,
                    },
                    h('span', { style: { width: `${avanceMes}%` } }),
                  ),
                )
              : null,
            // "Por revisar" ya lo dice el botón de abajo.
            gasto.avisos
              .filter((a) => a.id !== 'revisar')
              .map((a) => h('div', { class: 'chip chip-aviso' }, a.texto)),
            urgentes.map((a) =>
              h('div', { class: `chip ${a.nivel === 'urgente' ? 'chip-urgente' : 'chip-aviso'}` }, a.mensaje),
            ),
            porRevisar
              ? h(
                  'button',
                  { class: 'btn-ghost boton-ancho margen-arriba-chico', onclick: irA('pendientes') },
                  `Revisar ${plural(porRevisar, 'movimiento', 'movimientos')}`,
                )
              : null,
          )
        : null;

    // Sin movimientos todavía, Inicio dice qué hacer en vez de mostrar cifras en cero.
    const sinMovimientos = !datos.transactions.length;
    const contenedor = montar(
      'vistaHoy',
      sinMovimientos
        ? h(
            'div',
            { class: 'card' },
            vacio(
              'Aún no hay movimientos',
              'Importa un extracto de tu banco o registra tu primer gasto con el botón +.',
              { texto: 'Importar extractos', alHacer: irA('importar') },
            ),
          )
        : null,
      tarjetaHoy ? [encabezado('Hoy'), tarjetaHoy] : null,
    );
    contenedor.hidden = !sinMovimientos && !tarjetaHoy;

    const proximos = montar(
      'vistaProximos',
      compromisos.length
        ? [
            encabezado('Próximos pagos', '30 días'),
            h(
              'div',
              { class: 'card' },
              compromisos.map((c) =>
                h(
                  'div',
                  { class: `compromiso${c.dias != null && c.dias < 0 ? ' vencido' : ''}` },
                  h(
                    'div',
                    { class: 'compromiso-fecha', 'aria-hidden': 'true' },
                    h('b', {}, c.fecha ? String(Number(c.fecha.slice(8, 10))) : '·'),
                    c.fecha ? MESES_CORTOS[Number(c.fecha.slice(5, 7)) - 1] : 'mes',
                  ),
                  h(
                    'div',
                    {},
                    h('div', { class: 'compromiso-titulo' }, c.titulo),
                    h('div', { class: 'compromiso-detalle' }, `${c.detalle} · ${textoDias(c.dias)}`),
                  ),
                  montoFlujo(c.entra ? c.monto : -c.monto),
                ),
              ),
            ),
          ]
        : null,
    );
    proximos.hidden = !compromisos.length;
    // "Este mes" en cero no dice nada: el estado vacío ya explica qué hacer.
    const esteMes = document.getElementById('seccionEsteMes');
    if (esteMes) esteMes.hidden = sinMovimientos;
  }

  /** Flujo de caja, patrimonio con su evolución, metas en una línea y salud financiera. */
  function renderPanel() {
    const datos = ctx.datos();
    const dia = hoy();
    const mes = dia.slice(0, 7);
    // Patrimonio a hoy (sin lo programado a futuro) y variación tomada de la misma serie del gráfico.
    const resumenPat = resumenPatrimonio(datos, dia, { maxMeses: 12 });
    const p = resumenPat.actual;
    const kpi = (valor, etiqueta, esMonto = true) =>
      h(
        'div',
        { class: 'kpi' },
        h('div', { class: `kpi-valor${esMonto ? ' monto' : ''}` }, valor),
        h('div', { class: 'kpi-etiqueta' }, etiqueta),
      );
    const salud = indicadoresSalud(datos, mes, dia);
    const nota = puntajeSalud(salud);
    // Los indicadores sin historia se resumen en una línea en vez de repetir el mismo aviso.
    const faltan = salud.filter((i) => i.estado === 'sin_datos').map((i) => i.titulo.toLowerCase());
    const etiquetaEstado = { ok: 'Bien', alerta: 'Atención', mal: 'Actúa', sin_datos: 'Sin datos' };
    const claseNota = { Sólida: 'solida', Estable: 'estable', Frágil: 'fragil' };

    const cambio = resumenPat.variacion;
    const partes = [
      ['cuentas', 'Cuentas y efectivo'],
      ['bolsillos', 'Bolsillos'],
      ['metas', 'Abonos a metas'],
      ['inversiones', 'CDT'],
      ['aFavorTarjetas', 'Saldo a favor en tarjetas'],
    ].filter(([k]) => p.desglose[k] !== 0);
    // La barra solo reparte lo positivo; la lista muestra todo lo que entra en el neto (un
    // sobregiro en cuentas también).
    const positivas = partes.filter(([k]) => p.desglose[k] > 0);
    const pasivo = (nombre, valor) =>
      valor > 0
        ? h('div', { class: 'desglose-fila pasivo' }, h('span', {}, nombre), montoFlujo(-valor))
        : null;
    const planes = planesMetas(datos, dia);
    const metas = resumenMetas(planes);
    const verMetas = () => {
      irA('ahorro')();
      setTimeout(() => desplazarA(document.getElementById('seccionMetas')), 30);
    };

    const pasivosConSaldo = [p.desglose.tarjetas, p.desglose.otrasDeudas].filter((x) => x > 0).length;
    const contenedor = montar(
      'vistaPanel',
      tarjetaFlujoCaja(datos, dia),
      encabezado('Patrimonio', 'tienes − debes'),
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'patrimonio-neto' },
          h('small', {}, 'Patrimonio neto'),
          h('b', { class: 'monto' }, formatear(p.neto)),
        ),
        cambio != null
          ? h(
              'div',
              { class: `patrimonio-cambio ${cambio > 0 ? 'sube' : cambio < 0 ? 'baja' : ''}` },
              `${formatearConSigno(cambio)} frente al cierre de ${MESES_CORTOS[Number(resumenPat.mesPrevio.slice(5, 7)) - 1]}`,
            )
          : null,
        positivas.length
          ? h(
              'div',
              { class: 'composicion', role: 'img', 'aria-label': 'Composición de tus activos' },
              positivas.map(([k]) =>
                h('span', {
                  style: {
                    background: COLOR_ACTIVO[k],
                    'flex-grow': String(p.desglose[k]),
                    'flex-basis': '0',
                  },
                }),
              ),
            )
          : null,
        partes.map(([k, nombre]) =>
          h(
            'div',
            { class: 'desglose-fila' },
            h('span', {}, h('span', { class: 'cat-dot', style: { background: COLOR_ACTIVO[k] } }), nombre),
            monto(p.desglose[k]),
          ),
        ),
        pasivo('Tarjetas de crédito', p.desglose.tarjetas),
        pasivo('Otras deudas', p.desglose.otrasDeudas),
        // Los totales solo dicen algo nuevo si suman más de una línea; el uso de tarjetas ya está
        // en Salud financiera, en esta misma pantalla.
        partes.length > 1 || pasivosConSaldo > 1
          ? h(
              'div',
              { class: 'panel-kpis' },
              partes.length > 1 ? kpi(formatear(p.activos), 'Activos') : null,
              pasivosConSaldo > 1 ? kpi(formatear(p.pasivos), 'Pasivos') : null,
            )
          : null,
        bloqueEvolucion(resumenPat.serie),
      ),
      metas
        ? [
            encabezado('Metas de ahorro'),
            h(
              'div',
              { class: 'card metas-resumen' },
              h('span', { class: `salud-estado salud-${metas.nivel}` }, metas.texto),
              h(
                'button',
                { type: 'button', class: 'enlace', onclick: verMetas },
                'Ver en Ahorro',
                h('span', { 'aria-hidden': 'true' }, ' →'),
              ),
            ),
          ]
        : null,
      encabezado('Salud financiera'),
      h(
        'div',
        { class: 'card' },
        nota
          ? h(
              'div',
              { class: 'salud-cabecera' },
              h(
                'div',
                { class: `salud-anillo ${claseNota[nota.etiqueta]}` },
                anillo(nota.puntaje),
                h('b', {}, String(nota.puntaje)),
              ),
              h(
                'div',
                { class: 'salud-resumen' },
                h('b', {}, nota.etiqueta),
                h(
                  'span',
                  { class: 'nota' },
                  `Puntaje de 0 a 100 con ${plural(nota.evaluados, 'indicador', 'indicadores')}. Abajo, qué mueve cada uno.`,
                ),
              ),
            )
          : null,
        faltan.length
          ? h(
              'p',
              { class: 'nota' },
              `Con al menos un mes completo de ingresos y gastos verás también: ${faltan.join(' y ')}.`,
            )
          : null,
        salud
          .filter((i) => i.estado !== 'sin_datos')
          .map((i) =>
            h(
              'div',
              { class: `salud-item salud-${i.estado}` },
              h(
                'div',
                { class: 'fila-simple' },
                h('b', {}, i.titulo),
                h('span', { class: 'salud-valor' }, i.valor),
                h('span', { class: `salud-estado salud-${i.estado}` }, etiquetaEstado[i.estado]),
              ),
              h('div', { class: 'nota' }, `Meta: ${i.meta}`),
              h('p', { class: 'salud-consejo' }, i.consejo),
            ),
          ),
      ),
    );
    // Sin movimientos, el estado vacío de arriba es lo único que importa en Inicio.
    contenedor.hidden = !datos.transactions.length;
    // El plan de cada meta se ve en su tarjeta de Ahorro; aquí solo el resumen va en su encabezado.
    const resumenAhorro = document.getElementById('metasResumen');
    if (resumenAhorro) resumenAhorro.textContent = resumenMetas(planes)?.texto ?? '';
  }

  function renderPresupuesto() {
    const datos = ctx.datos();
    const mes = hoy().slice(0, 7);
    const avance = avanceConRitmo(datos.presupuestos, datos.transactions, hoy());
    const conPresupuesto = new Set(datos.presupuestos.map((p) => p.categoria));
    const sugerencias = sugerirPresupuestos(datos.transactions, mes).filter(
      (x) => !conPresupuesto.has(x.categoria),
    );
    const guardarLimites = async (pares) => {
      const nuevas = new Set(pares.map(([c]) => c));
      datos.presupuestos = [
        ...datos.presupuestos.filter((x) => !nuevas.has(x.categoria)),
        ...pares.map(([c, l]) => ({ categoria: c, limite: l })),
      ];
      await ctx.guardar();
      ctx.renderAll();
    };
    // Cada sugerencia trae su campo editable: el usuario ajusta el monto antes de aceptarlo.
    const camposSugeridos = sugerencias.map((x) => ({
      x,
      input: entradaMonto({
        value: estadoPresupuesto.sugeridos.get(x.categoria) ?? String(x.sugerido),
        'aria-label': `Límite sugerido para ${x.categoria}`,
        oninput: (e) => estadoPresupuesto.sugeridos.set(x.categoria, e.target.value),
      }),
    }));
    const usarSugerencias = (lista) =>
      accion(async () => {
        const pares = lista
          .map(({ x, input }) => [x.categoria, aEntero(input.value)])
          .filter(([, l]) => l > 0);
        if (!pares.length) throw new Error('Escribe un límite mayor a 0');
        await guardarLimites(pares);
        for (const [c] of pares) estadoPresupuesto.sugeridos.delete(c);
        enfocar('#vistaPresupuesto .sugerencia-presupuesto input', '#vistaPresupuesto summary');
      });
    const ver503020 = !!datos.settings?.vista503020;
    const regla = ver503020 ? regla503020(datos.transactions, mes, undefined, diaBogota()) : null;
    const mesAnterior = sumarMeses(mes, -1);
    const categoria = h('input', {
      type: 'text',
      id: 'presupuestoCategoria',
      list: 'expenseCategoryList',
      placeholder: CATEGORIAS_GASTO[0],
      value: estadoPresupuesto.categoria,
      oninput: (e) => (estadoPresupuesto.categoria = e.target.value),
    });
    const limite = entradaMonto({
      placeholder: 'Límite mensual',
      value: estadoPresupuesto.limite,
      oninput: (e) => (estadoPresupuesto.limite = e.target.value),
    });
    const agregar = accion(async () => {
      const cat = categoria.value.trim();
      if (!cat || aEntero(limite.value) <= 0) throw new Error('Escribe categoría y límite');
      datos.presupuestos = [
        ...datos.presupuestos.filter((x) => x.categoria !== cat),
        { categoria: cat, limite: aEntero(limite.value) },
      ];
      await ctx.guardar();
      estadoPresupuesto.categoria = '';
      estadoPresupuesto.limite = '';
      ctx.renderAll();
      enfocar('#presupuestoCategoria');
    });
    const clase = { ok: 'verde', alerta: 'ambar', excedido: 'rojo' };
    const texto = { ok: '', alerta: 'Llegaste al 80 %. ', excedido: 'Superaste el límite. ' };
    montar(
      'vistaPresupuesto',
      encabezado('Presupuestos', 'mes actual'),
      h(
        'div',
        { class: 'card' },
        avance.length
          ? avance.map((a, i) =>
              h(
                'div',
                { class: 'presupuesto' },
                h(
                  'div',
                  { class: 'fila-simple' },
                  h('b', {}, a.categoria),
                  h(
                    'button',
                    {
                      class: 'quitar',
                      'aria-label': `Eliminar presupuesto de ${a.categoria}`,
                      onclick: accion(async () => {
                        datos.presupuestos = datos.presupuestos.filter((x) => x.categoria !== a.categoria);
                        await ctx.guardar();
                        ctx.renderAll();
                        const quedan = document.querySelectorAll('#vistaPresupuesto .quitar');
                        enfocar(quedan[Math.min(i, quedan.length - 1)], '#vistaPresupuesto summary');
                      }),
                    },
                    icono('eliminar'),
                  ),
                ),
                h(
                  'div',
                  {
                    class: 'barra-uso',
                    role: 'progressbar',
                    'aria-valuenow': String(Math.min(100, a.porcentaje)),
                    'aria-valuemin': '0',
                    'aria-valuemax': '100',
                    'aria-label': `${a.categoria}: ${a.porcentaje} %`,
                  },
                  h('div', {
                    class: `barra-uso-relleno ${clase[a.nivel]}`,
                    style: { width: `${Math.min(100, a.porcentaje)}%` },
                  }),
                ),
                // Monto debajo de la barra: en 320 px nombre, montos y botón no caben en una sola fila.
                h(
                  'p',
                  { class: 'nota presupuesto-cifras' },
                  h('span', { class: 'monto' }, `${formatear(a.gastado)} de ${formatear(a.limite)}`),
                  ` · ${texto[a.nivel]}${a.porcentaje} %`,
                ),
                a.ritmo.estado !== 'sin-ritmo'
                  ? h('p', { class: `nota presupuesto-ritmo ${a.ritmo.estado}` }, a.ritmo.texto)
                  : null,
              ),
            )
          : vacio('Sin presupuestos', 'Define un límite por categoría y la app te avisa al 80 % y al 100 %.'),
        h(
          'details',
          {
            class: 'detalle',
            open: estadoPresupuesto.agregarAbierto,
            ontoggle: (e) => (estadoPresupuesto.agregarAbierto = e.target.open),
          },
          h('summary', {}, 'Agregar presupuesto'),
          h(
            'div',
            { class: 'formulario' },
            campo('Categoría', categoria),
            campo('Límite mensual', limite),
            h('button', { class: 'btn-accent', onclick: agregar }, 'Guardar'),
          ),
        ),
      ),
      sugerencias.length
        ? h(
            'div',
            { class: 'card' },
            h('h3', {}, 'Presupuestos sugeridos'),
            h(
              'p',
              { class: 'nota' },
              `Según la mediana de tu gasto en los últimos ${plural(sugerencias[0].meses, 'mes', 'meses')}. Ajusta el monto antes de usarlo.`,
            ),
            camposSugeridos.map((par) =>
              h(
                'div',
                { class: 'fila-simple sugerencia-presupuesto' },
                h('span', {}, par.x.categoria),
                par.input,
                h('button', { type: 'button', class: 'btn-ghost', onclick: usarSugerencias([par]) }, 'Usar'),
              ),
            ),
            h(
              'button',
              { type: 'button', class: 'btn-accent ancho', onclick: usarSugerencias(camposSugeridos) },
              'Usar todas las sugerencias',
            ),
          )
        : null,
      h(
        'div',
        { class: 'card' },
        h(
          'label',
          { class: 'fila-simple' },
          h('span', {}, 'Ver regla 50/30/20'),
          h('input', {
            type: 'checkbox',
            id: 'ver503020',
            checked: ver503020,
            onchange: accion(async (e) => {
              datos.settings.vista503020 = e.target.checked;
              await ctx.guardar();
              ctx.renderAll();
              enfocar('#ver503020');
            }),
          }),
        ),
        regla
          ? regla.ingresos > 0
            ? regla.grupos
                .map((g) =>
                  h(
                    'div',
                    { class: 'presupuesto' },
                    h('b', {}, `${g.nombre} · ${g.porcentaje} % (meta ${g.objetivo} %)`),
                    h(
                      'div',
                      {
                        class: 'barra-uso',
                        role: 'progressbar',
                        'aria-valuenow': String(Math.max(0, Math.min(100, g.porcentaje))),
                        'aria-valuemin': '0',
                        'aria-valuemax': '100',
                        'aria-label': `${g.nombre}: ${g.porcentaje} %`,
                      },
                      h('div', {
                        class: `barra-uso-relleno ${g.cumple ? 'verde' : 'ambar'}`,
                        style: { width: `${Math.max(0, Math.min(100, g.porcentaje))}%` },
                      }),
                    ),
                    h(
                      'p',
                      { class: 'nota presupuesto-cifras' },
                      h('span', { class: 'monto' }, `${formatear(g.monto)} de ${formatear(g.ideal)} ideal`),
                    ),
                  ),
                )
                .concat(
                  h(
                    'p',
                    { class: 'nota' },
                    `«Ahorro e inversión» es lo que queda del ingreso e incluye lo enviado a Pensión y ahorro; por eso puede diferir de tu tasa de ahorro del mes (${textoTasaAhorro(estadisticasMes(movimientosHasta(datos.transactions, diaBogota()), mes))}).`,
                  ),
                )
            : h(
                'p',
                { class: 'nota' },
                'Sin ingresos: registra los ingresos del mes para comparar con la regla 50/30/20.',
              )
          : null,
      ),
    );
    montar(
      'resumenMesBotones',
      h(
        'button',
        { type: 'button', class: 'btn-ghost', onclick: () => abrirResumenMes(ctx.datos(), mes) },
        `Este mes (${nombreMes(mes)})`,
      ),
      h(
        'button',
        { type: 'button', class: 'btn-ghost', onclick: () => abrirResumenMes(ctx.datos(), mesAnterior) },
        `Mes anterior (${nombreMes(mesAnterior)})`,
      ),
    );
  }

  function renderAjustes() {
    const datos = ctx.datos();
    const s = datos.settings;
    const discreto = h('input', {
      type: 'checkbox',
      checked: !!s.discreto,
      onchange: accion(async (e) => {
        s.discreto = e.target.checked;
        document.body.classList.toggle('discreto', e.target.checked);
        await ctx.guardar();
        // Redibuja: títulos de gráficos y etiquetas accesibles dependen del modo.
        ctx.renderAll();
      }),
    });
    const pin = h('input', {
      type: 'password',
      inputmode: 'numeric',
      maxlength: '8',
      autocomplete: 'new-password',
      placeholder: '4 a 8 dígitos',
    });
    const guardarPin = accion(async () => {
      if (!/^\d{4,8}$/.test(pin.value)) throw new Error('El PIN debe tener de 4 a 8 dígitos');
      if (tieneBloqueoActivo(s)) {
        await exigirPin({ forzar: true, titulo: 'Verifica tu identidad para activar el PIN' });
      }
      const { hash, sal, iteraciones } = await hashPin(pin.value);
      Object.assign(s, { pinHash: hash, pinSal: sal, pinIteraciones: iteraciones });
      limpiarIntentos(s);
      await ctx.guardar();
      iniciarControlBloqueo();
      ctx.toast('PIN activado');
      ctx.renderAll();
    });
    const quitarPin = accion(async () => {
      if (!(await ctx.preguntar('Para eliminar el PIN primero debes verificar tu identidad. ¿Continuar?')))
        return;
      await exigirPin({ forzar: true, titulo: 'Verifica para eliminar el PIN' });
      delete s.pinHash;
      delete s.pinSal;
      delete s.pinIteraciones;
      limpiarIntentos(s);
      await ctx.guardar();
      iniciarControlBloqueo();
      ctx.toast('PIN eliminado');
      ctx.renderAll();
    });
    const activarBiometria = accion(async () => {
      if (!(await soportaBiometria()))
        throw new Error(
          'Tu navegador o dispositivo no tiene huella/Face ID disponible (requiere HTTPS o localhost)',
        );
      if (tieneBloqueoActivo(s)) {
        await exigirPin({ forzar: true, titulo: 'Verifica tu identidad para activar biometría' });
      }
      const cred = await registrarBiometria({ nombreUsuario: 'Finanzas personales' });
      s.biometria = cred;
      await ctx.guardar();
      iniciarControlBloqueo();
      ctx.toast('Huella / Face ID activado');
      ctx.renderAll();
    });
    const quitarBiometria = accion(async () => {
      if (!(await ctx.preguntar('¿Desactivar el desbloqueo con huella o Face ID?'))) return;
      await exigirPin({ forzar: true, titulo: 'Verifica para desactivar biometría' });
      delete s.biometria;
      await ctx.guardar();
      iniciarControlBloqueo();
      ctx.toast('Huella / Face ID desactivado');
      ctx.renderAll();
    });
    const autoMin = selector(
      [
        ['0', 'Desactivado'],
        ['1', 'Tras 1 minuto'],
        ['5', 'Tras 5 minutos'],
        ['15', 'Tras 15 minutos'],
      ],
      String(s.bloqueoAutoMin ?? 5),
      {
        onchange: accion(async (e) => {
          s.bloqueoAutoMin = Number(e.target.value);
          await ctx.guardar();
          iniciarControlBloqueo();
        }),
      },
    );
    const alOcultarVal = s.bloquearAlOcultar === false ? '-1' : String(s.segundosGraciaOculto ?? 15);
    const alOcultar = selector(
      [
        ['0', 'De inmediato'],
        ['15', 'Tras 15 segundos'],
        ['60', 'Tras 1 minuto'],
        ['-1', 'No bloquear'],
      ],
      alOcultarVal,
      {
        onchange: accion(async (e) => {
          const v = Number(e.target.value);
          s.bloquearAlOcultar = v >= 0;
          if (v >= 0) s.segundosGraciaOculto = v;
          await ctx.guardar();
          iniciarControlBloqueo();
        }),
      },
    );

    /* --- Respaldo cifrado en Google Drive --- */
    const claveNube = h('input', {
      type: 'password',
      autocomplete: 'new-password',
      placeholder: 'Clave de cifrado (mín. 8 caracteres, nunca se guarda)',
    });
    const conexionLista = Boolean(s.ingesta?.url && s.ingesta?.token);
    const subirNube = accion(async () => {
      if (operacionNube) return;
      operacionNube = true;
      try {
        const r = await subirRespaldoNube({
          url: s.ingesta.url,
          token: s.ingesta.token,
          datos: ctx.datos(),
          clave: claveNube.value,
        });
        s.nube = { ultimoRespaldo: r.updatedAt ?? new Date().toISOString() };
        await ctx.guardar();
        ctx.toast(`Copia cifrada subida (${Math.ceil(r.bytes / 1024)} KB)`);
        ctx.renderAll();
      } finally {
        operacionNube = false;
        claveNube.value = '';
      }
    });
    const bajarNube = accion(async () => {
      if (operacionNube) return;
      operacionNube = true;
      try {
        const r = await descargarRespaldoNube({
          url: s.ingesta.url,
          token: s.ingesta.token,
          clave: claveNube.value,
        });
        if (!r.encontrado) throw new Error('Aún no hay copia guardada en Google Drive');
        if (
          !(await ctx.preguntar(
            'Esto reemplazará los datos actuales de este dispositivo por la copia en Drive. ¿Continuar?',
          ))
        )
          return;
        const nuevos = prepararRestauracion(ctx.datos(), r.datos, migrar);
        nuevos.settings.nube = { ultimoRespaldo: r.updatedAt };
        await ctx.reemplazarDatos(nuevos);
        iniciarControlBloqueo();
        ctx.toast('Datos restaurados desde Google Drive');
      } finally {
        operacionNube = false;
        claveNube.value = '';
      }
    });

    const exportarCsv = accion(async () => {
      const archivos = archivosCsv(tablasPowerBi(datos, hoy()));
      for (const [nombre, contenido] of Object.entries(archivos))
        ctx.descargar(nombre, `﻿${contenido}`, 'text/csv;charset=utf-8');
      ctx.toast(`${Object.keys(archivos).length} archivos CSV descargados`);
    });
    const exportarMovimientosCsv = accion(async () => {
      const { movimientos } = tablasPowerBi(datos, hoy());
      if (!movimientos.length) throw new Error('No hay movimientos confirmados para exportar');
      const contenido = archivosCsv({ movimientos })['movimientos.csv'];
      ctx.descargar(`movimientos-${hoy()}.csv`, `\uFEFF${contenido}`, 'text/csv;charset=utf-8');
      ctx.toast(`${plural(movimientos.length, 'movimiento exportado', 'movimientos exportados')} en CSV`);
    });
    const vaciarMovimientos = accion(async () => {
      if (
        !(await ctx.preguntar(
          '¿Eliminar todos los movimientos, pendientes y reglas aprendidas para empezar de 0? Se conservan tus cuentas (en $0), tarjetas, URL del script, token y PIN.',
        ))
      )
        return;
      datos.transactions = [];
      datos.ingesta = [];
      datos.comprasDiferidas = [];
      datos.reglas = [];
      datos.reglasParser = [];
      // Sin movimientos, los extractos guardados quedarían "sin pagar" y avisarían cobros falsos.
      datos.ciclos = [];
      // Las alertas descartadas se refieren a movimientos que ya no existen.
      if (datos.settings) delete datos.settings.alertasDescartadas;
      for (const acc of datos.accounts) acc.startBalance = 0;
      // Sin esto, los fijos de este mes quedarían como "descartados" y no se volverían a generar.
      for (const f of datos.gastosFijos ?? []) f.ultimoMesGenerado = null;
      await ctx.guardar();
      ctx.renderAll();
      ctx.toast('Movimientos vaciados. Ya puedes empezar de 0.');
    });
    const exportarJson = () =>
      ctx.descargar(
        `finanzas-powerbi-${hoy()}.json`,
        JSON.stringify(tablasPowerBi(datos, hoy()), null, 2),
        'application/json',
      );
    const errores = datos.log
      .filter((l) => l.nivel === 'error')
      .slice(-5)
      .reverse();
    const uso = selector(
      [
        ['0', 'Sin guía'],
        ['1', 'Mostrar guía inicial'],
      ],
      s.onboardingOculto ? '0' : '1',
      {
        onchange: accion(async (e) => {
          s.onboardingOculto = e.target.value === '0';
          await ctx.guardar();
          ctx.renderAll();
        }),
      },
    );
    const tema = selector(
      [
        ['auto', 'Automático (como el celular)'],
        ['claro', 'Claro'],
        ['oscuro', 'Oscuro'],
      ],
      s.tema ?? 'auto',
      {
        onchange: accion(async (e) => {
          s.tema = e.target.value;
          await ctx.guardar();
          ctx.renderAll();
        }),
      },
    );
    const metaEl = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '5',
      max: '80',
      step: '1',
      value: String(metaAhorro(datos)),
      onchange: accion(async (e) => {
        const valor = Math.round(Number(e.target.value));
        if (!(valor >= 5 && valor <= 80)) {
          e.target.value = String(metaAhorro(datos));
          throw new Error('La meta de ahorro debe estar entre 5 % y 80 %');
        }
        s.metaAhorro = valor;
        await ctx.guardar();
        ctx.toast(`Meta de ahorro: ${valor} % del ingreso`);
        ctx.renderAll();
      }),
    });
    const tieneBio = Boolean(s.biometria?.credentialId);
    const tienePin = Boolean(s.pinHash);
    const estadoIngesta = s.ingesta?.activa ? 'Activa' : 'Apagada';
    const estadoDrive = !conexionLista
      ? 'Sin configurar'
      : s.nube?.ultimoRespaldo
        ? `Última copia ${s.nube.ultimoRespaldo.slice(0, 10)}`
        : 'Lista para subir';
    reglas ??= crearSeccionReglas(ctx, accion);
    reglas.actualizar();
    montar(
      'vistaAjustes',
      encabezado('Ajustes'),
      h(
        'div',
        { class: 'card formulario' },
        campo('Apariencia', tema),
        campo('Meta de ahorro (% del ingreso)', metaEl),
        h(
          'p',
          { class: 'nota' },
          'La meta de ahorro define cuánto puedes gastar hoy y cómo se califica tu tasa de ahorro. 20 % es la referencia más usada; súbela si quieres llegar antes a tus metas.',
        ),
      ),
      encabezado('Conexión y respaldo'),
      h(
        'div',
        { class: 'card formulario' },
        h(
          'details',
          { class: 'detalle', open: !s.ingesta?.activa },
          h('summary', {}, `Ingesta automática · ${estadoIngesta}`),
          h('div', { id: 'vistaAjustesIngesta', class: 'margen-arriba-chico' }),
        ),
        h(
          'details',
          { class: 'detalle separador-bloque' },
          h('summary', {}, `Respaldo cifrado en Drive · ${estadoDrive}`),
          h(
            'div',
            { class: 'formulario margen-arriba-chico' },
            h(
              'p',
              { class: 'nota' },
              conexionLista
                ? 'Cifra tus datos en el navegador (AES-256-GCM) antes de guardarlos en tu Google Drive privado.'
                : 'Configura arriba la ingesta automática para habilitar el respaldo cifrado en tu Google Drive.',
            ),
            conexionLista ? campo('Clave de cifrado', claveNube) : null,
            conexionLista
              ? h(
                  'div',
                  { class: 'btn-row' },
                  h(
                    'button',
                    { class: 'btn-accent flex-uno', onclick: subirNube, disabled: operacionNube },
                    'Subir a Drive',
                  ),
                  h(
                    'button',
                    { class: 'btn-ghost flex-uno', onclick: bajarNube, disabled: operacionNube },
                    'Restaurar de Drive',
                  ),
                )
              : null,
          ),
        ),
      ),
      encabezado('Seguridad'),
      h(
        'div',
        { class: 'card formulario' },
        tieneBio || tienePin
          ? h(
              'div',
              { class: 'estado-seguridad' },
              tieneBio
                ? h('span', { class: 'pildora-ok' }, icono('huella'), 'Huella / Face ID activo')
                : null,
              tienePin ? h('span', { class: 'pildora-ok' }, icono('candado'), 'PIN activo') : null,
            )
          : null,
        h('label', { class: 'campo-check' }, discreto, 'Modo discreto: ocultar montos'),
        tieneBio
          ? h(
              'button',
              { class: 'btn-ghost btn-biometria', onclick: quitarBiometria },
              icono('huella'),
              'Desactivar huella / Face ID',
            )
          : biometriaDisponible !== false
            ? h(
                'button',
                { class: 'btn-accent btn-biometria', onclick: activarBiometria },
                icono('huella'),
                'Activar huella o Face ID',
              )
            : h(
                'p',
                { class: 'nota' },
                'El lector de huellas o Face ID requiere abrir la app en HTTPS (como GitHub Pages) o localhost desde un dispositivo con biometría configurada.',
              ),
        tieneBio && !tienePin
          ? h(
              'p',
              { class: 'nota' },
              'Recomendado: activa también un PIN de respaldo por si cambias la biometría del celular.',
            )
          : null,
        tienePin
          ? h('button', { class: 'btn-ghost', onclick: quitarPin }, icono('eliminar'), 'Eliminar PIN')
          : h(
              'div',
              { class: 'formulario' },
              campo('PIN de bloqueo (respaldo)', pin),
              h('button', { class: 'btn-ghost', onclick: guardarPin }, 'Activar PIN'),
            ),
        tieneBloqueoActivo(s)
          ? h(
              'div',
              { class: 'formulario separador-bloque' },
              campo('Bloqueo por inactividad', autoMin),
              campo('Bloquear al cambiar de app', alOcultar),
              h(
                'button',
                { class: 'btn-ghost btn-biometria', onclick: () => bloquearAhora() },
                icono('candado'),
                'Bloquear ahora',
              ),
            )
          : null,
        h(
          'p',
          { class: 'nota' },
          'La biometría usa WebAuthn del sistema (tus huellas o rostro nunca salen del chip de seguridad del dispositivo). Tras 3 PIN fallidos se activa una espera progresiva.',
        ),
        campo('Guía inicial', uso),
      ),
      encabezado('Reglas aprendidas'),
      reglas.elemento,
      encabezado('Exportar'),
      h(
        'div',
        { class: 'card formulario' },
        h('button', { class: 'btn-accent', onclick: exportarMovimientosCsv }, 'Descargar movimientos CSV'),
        h('button', { class: 'btn-ghost', onclick: exportarCsv }, 'Descargar CSV (9 archivos)'),
        h('button', { class: 'btn-ghost', onclick: exportarJson }, 'Descargar JSON para Power BI'),
      ),
      encabezado('Diagnóstico', `v${VERSION_APP}`),
      h(
        'div',
        { class: 'card' },
        h(
          'details',
          { class: 'detalle' },
          h(
            'summary',
            {},
            `Estado técnico · ${plural(datos.transactions.length, 'movimiento', 'movimientos')}`,
          ),
          h(
            'div',
            { class: 'margen-arriba-chico' },
            h(
              'dl',
              { class: 'diagnostico' },
              h('dt', {}, 'Versión'),
              h('dd', {}, VERSION_APP),
              h('dt', {}, 'Esquema'),
              h('dd', {}, String(datos.schemaVersion ?? VERSION_ACTUAL)),
              h('dt', {}, 'Última sincronización'),
              h('dd', {}, s.sync?.ultima ?? 'nunca'),
              h('dt', {}, 'Tamaño de la base'),
              h('dd', {}, `${Math.ceil(tamanoDatos(datos) / 1024)} KB`),
              h('dt', {}, 'Movimientos'),
              h('dd', {}, String(datos.transactions.length)),
              h('dt', {}, 'Gastos fijos'),
              h('dd', {}, String(datos.gastosFijos?.length ?? 0)),
              h('dt', {}, 'Reglas aprendidas'),
              h('dd', {}, String(datos.reglas.length + datos.reglasParser.length)),
            ),
            h('h3', {}, 'Errores recientes'),
            errores.length
              ? h(
                  'ul',
                  { class: 'lista-errores' },
                  errores.map((e) => h('li', {}, `${e.fecha.slice(0, 16)}: ${e.mensaje}`)),
                )
              : h('p', { class: 'nota' }, 'Sin errores.'),
            h(
              'button',
              { class: 'btn-ghost peligro margen-arriba-chico', onclick: vaciarMovimientos },
              'Vaciar movimientos (empezar de 0)',
            ),
          ),
        ),
      ),
    );
    ingesta.renderAjustes();
  }

  function renderOnboarding() {
    const datos = ctx.datos();
    const pasos = [
      [datos.accounts.length > 0, 'Agrega tu cuenta y sus últimos 4 dígitos', 'ahorro'],
      [datos.tarjetas.length > 0, 'Agrega tus tarjetas de crédito', 'tarjetas'],
      [datos.settings.ingesta.activa, 'Conecta los correos de Bancolombia', 'mas'],
    ];
    if (datos.settings.onboardingOculto || pasos.every(([hecho]) => hecho)) {
      montar('vistaOnboarding');
      return;
    }
    montar(
      'vistaOnboarding',
      h(
        'div',
        { class: 'card onboarding' },
        h('h3', {}, 'Para empezar'),
        pasos.map(([hecho, texto, tab]) =>
          h(
            'button',
            {
              class: `btn-ghost ancho paso-onboarding${hecho ? ' hecho' : ''}`,
              onclick: () => document.dispatchEvent(new CustomEvent('ir-a', { detail: tab })),
            },
            h('span', { class: 'paso-icono' }, icono(hecho ? 'check' : 'circulo')),
            h('span', {}, texto),
          ),
        ),
        h(
          'button',
          {
            class: 'btn-ghost ancho',
            onclick: accion(async () => {
              datos.settings.onboardingOculto = true;
              await ctx.guardar();
              ctx.renderAll();
            }),
          },
          'Ocultar',
        ),
      ),
    );
  }

  /** Pide huella/Face ID o PIN antes de mostrar la app, si alguno está activo. */
  function exigirPin({ forzar = false, titulo = 'Finanzas' } = {}) {
    const settings = ctx.datos().settings;
    if (!tieneBloqueoActivo(settings)) return Promise.resolve();
    if (promesaBloqueo && !forzar) return promesaBloqueo;

    const p = new Promise((resolve, reject) => {
      const caja = document.getElementById('overlayPin');
      const tieneBio = Boolean(settings.biometria?.credentialId);
      const tienePin = Boolean(settings.pinHash);
      const mensaje = h('p', { role: 'alert', class: 'nota' });
      let relojEspera = null;
      let verificando = false;
      let resuelto = false;

      if (!forzar) ctx.marcarSesion?.(false);

      const cerrarPantalla = () => {
        clearInterval(relojEspera);
        caja.hidden = true;
        document.body.classList.remove('bloqueado');
      };

      const terminar = async () => {
        if (resuelto) return;
        resuelto = true;
        limpiarIntentos(settings);
        await ctx.guardar().catch(() => {});
        cerrarPantalla();
        if (!forzar) {
          promesaBloqueo = null;
          ctx.marcarSesion?.(true);
        }
        controlBloqueo?.reiniciar();
        resolve();
      };

      const cancelarForzado = () => {
        if (resuelto) return;
        resuelto = true;
        cerrarPantalla();
        reject(new Error('Verificación cancelada'));
      };

      const probarBiometria = async () => {
        if (verificando || resuelto) return;
        verificando = true;
        mensaje.textContent = 'Esperando huella o Face ID…';
        try {
          await verificarBiometria(settings.biometria);
          await terminar();
        } catch (err) {
          if (!resuelto) mensaje.textContent = err.message || 'No se pudo verificar con biometría';
        } finally {
          verificando = false;
        }
      };

      const btnBio = tieneBio
        ? h(
            'button',
            { type: 'button', class: 'btn-accent btn-biometria', onclick: probarBiometria },
            icono('huella'),
            'Usar huella o Face ID',
          )
        : null;

      const entrada = tienePin
        ? h('input', {
            type: 'password',
            inputmode: 'numeric',
            maxlength: '8',
            'aria-label': 'PIN',
            placeholder: 'PIN',
            autocomplete: 'off',
          })
        : null;
      const btnPin = tienePin
        ? h('button', { type: 'button', class: tieneBio ? 'btn-ghost' : 'btn-accent' }, 'Entrar con PIN')
        : null;

      const actualizarEspera = () => {
        if (!tienePin) return false;
        const ms = tiempoRestanteBloqueo(settings);
        if (ms > 0) {
          const seg = Math.ceil(ms / 1000);
          mensaje.textContent = `Demasiados intentos. Espera ${seg} s.`;
          btnPin.disabled = true;
          entrada.disabled = true;
          return true;
        }
        btnPin.disabled = false;
        entrada.disabled = false;
        return false;
      };

      const validarPin = async () => {
        if (verificando || resuelto || actualizarEspera()) return;
        verificando = true;
        try {
          const ok = await verificarPin(entrada.value, settings);
          if (ok) {
            await terminar();
            return;
          }
          const { intentos, esperaMs } = registrarIntentoFallido(settings);
          await ctx.guardar().catch(() => {});
          entrada.value = '';
          if (esperaMs > 0) {
            actualizarEspera();
            clearInterval(relojEspera);
            relojEspera = setInterval(() => {
              if (!actualizarEspera()) {
                mensaje.textContent = '';
                clearInterval(relojEspera);
              }
            }, 1000);
          } else {
            mensaje.textContent = `PIN incorrecto (${intentos}/3)`;
          }
        } finally {
          verificando = false;
        }
      };

      if (btnPin) btnPin.onclick = validarPin;
      if (entrada) {
        entrada.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            validarPin();
          }
        });
      }

      montar(
        caja,
        h(
          'div',
          { class: 'pin-caja' },
          h('div', { class: 'pin-icono' }, icono(tieneBio ? 'huella' : 'candado')),
          h('h2', {}, titulo),
          btnBio,
          tieneBio && tienePin ? h('div', { class: 'pin-divisor' }, 'o con PIN') : null,
          entrada,
          btnPin,
          forzar
            ? h('button', { type: 'button', class: 'btn-ghost', onclick: cancelarForzado }, 'Cancelar')
            : null,
          mensaje,
        ),
      );
      document.body.classList.add('bloqueado');
      caja.hidden = false;
      if (tienePin && actualizarEspera()) {
        relojEspera = setInterval(() => {
          if (!actualizarEspera()) {
            mensaje.textContent = '';
            clearInterval(relojEspera);
          }
        }, 1000);
      }
      if (tieneBio) probarBiometria();
      else entrada?.focus();
    });

    if (!forzar) {
      promesaBloqueo = p;
      p.finally(() => {
        if (promesaBloqueo === p) promesaBloqueo = null;
      });
    }
    return p;
  }

  /** Inicia o actualiza el bloqueo automático por inactividad y al cambiar de app. */
  function iniciarControlBloqueo() {
    controlBloqueo?.detener();
    controlBloqueo = null;
    const s = ctx.datos().settings;
    if (!tieneBloqueoActivo(s)) return;
    controlBloqueo = crearControlBloqueo({
      minutosInactividad: Number(s.bloqueoAutoMin ?? 5),
      segundosGraciaOculto: Number(s.segundosGraciaOculto ?? 15),
      bloquearAlOcultar: s.bloquearAlOcultar !== false,
      estaActivo: () => tieneBloqueoActivo(ctx.datos().settings) && !promesaBloqueo,
      alBloquear: () => {
        exigirPin();
      },
    });
  }

  const bloquearAhora = () => {
    if (tieneBloqueoActivo(ctx.datos().settings)) exigirPin();
  };

  return {
    renderHoy,
    renderPanel,
    renderPresupuesto,
    renderAjustes,
    renderOnboarding,
    exigirPin,
    iniciarControlBloqueo,
    bloquearAhora,
  };
}
