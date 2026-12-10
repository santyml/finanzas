/** Une las pantallas nuevas con la app: navegación, recursos, versión nueva y entrada rápida. */

import { h, montar, snackbar, desplazarA, enfocables, atraparTab } from './dom.js';
import { icono } from './iconos.js';
import { crearIngestaUI } from './ingesta.js';
import { crearTarjetasUI } from './tarjetas.js';
import { crearPanelUI } from './panel.js';
import { crearRapidoUI } from './rapido.js';
import { crearAnalisisUI } from './analisis.js';
import { crearLadderingUI } from './laddering.js';
import { crearBusquedaUI } from './busqueda.js';
import { tieneBloqueoActivo } from '../services/seguridad.js';

const PESTANAS_IZQ = [
  ['inicio', 'Inicio', 'inicio'],
  ['movimientos', 'Movs', 'movimientos'],
];
const PESTANAS_DER = [
  ['tarjetas', 'Deudas', 'tarjeta'],
  ['ahorro', 'Cuentas', 'ahorro'],
];

/**
 * Aplica el tema ('auto' sigue al sistema) y guarda una copia que js/tema.js lee antes de pintar.
 * El color de la barra del sistema acompaña al fondo de la pantalla.
 */
export function aplicarTema(tema = 'auto') {
  const raiz = document.documentElement;
  if (tema === 'claro') raiz.setAttribute('data-theme', 'light');
  else if (tema === 'oscuro') raiz.setAttribute('data-theme', 'dark');
  else raiz.removeAttribute('data-theme');
  try {
    localStorage.setItem('finanzas-tema', tema);
  } catch {
    // Sin localStorage el tema se aplica igual al cargar los datos.
  }
  const fondo = window.getComputedStyle(raiz).getPropertyValue('--bg').trim();
  if (fondo) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', fondo);
}

/** Carga patrones y diccionario; sin ellos, la app sigue funcionando sin reconocer mensajes. */
async function cargarRecursos(ctx) {
  const leer = async (ruta, respaldo) => {
    try {
      const r = await fetch(ruta);
      if (!r.ok) throw new Error(`${ruta}: ${r.status}`);
      return await r.json();
    } catch (err) {
      ctx.datos().log.push({
        nivel: 'error',
        mensaje: `No se pudo cargar ${ruta}: ${err.message}`,
        fecha: new Date().toISOString(),
      });
      return respaldo;
    }
  };
  const [patrones, comercios] = await Promise.all([
    leer('./js/parsers/bancolombia/patrones.json', { patrones: [] }),
    leer('./data/comercios.json', {}),
  ]);
  return { patrones, comercios };
}

function crearNavegacion(alCambiar, alRegistrar) {
  let actual = 'inicio';
  const botones = new Map();
  const marca = h(
    'div',
    { class: 'riel-marca' },
    h('img', { src: './icons/icon-192.png', alt: '', width: '32', height: '32' }),
    h('span', {}, 'Finanzas'),
  );
  const btnRegistrar = h(
    'button',
    { type: 'button', class: 'btn-accent riel-registrar', onclick: () => alRegistrar?.() },
    icono('sumar'),
    h('span', {}, 'Registrar'),
  );
  const crearBotonNav = ([id, texto, nombreIcono]) => {
    const badge = h('span', { class: 'nav-badge', hidden: true });
    const boton = h(
      'button',
      { class: 'nav-btn', 'aria-label': texto, onclick: () => ir(id) },
      icono(nombreIcono),
      h('span', {}, texto),
      badge,
    );
    botones.set(id, { boton, badge });
    return boton;
  };
  const btnCentral = h(
    'button',
    {
      type: 'button',
      id: 'fabRegistrar',
      class: 'nav-btn nav-btn-add',
      'aria-label': 'Registrar movimiento',
      onclick: () => alRegistrar?.(),
    },
    icono('sumar'),
  );
  const btnMenuRiel = h(
    'button',
    {
      type: 'button',
      class: 'nav-btn riel-mas',
      'aria-label': 'Ajustes y planeación',
      onclick: () => ir('mas'),
    },
    icono('mas'),
    h('span', {}, 'Ajustes'),
  );
  botones.set('mas', { boton: btnMenuRiel, badge: null });
  const nav = montar(
    'navInferior',
    marca,
    btnRegistrar,
    PESTANAS_IZQ.map(crearBotonNav),
    btnCentral,
    PESTANAS_DER.map(crearBotonNav),
    btnMenuRiel,
  );
  function aplicar() {
    document.querySelectorAll('[data-tab]').forEach((el) => {
      el.classList.toggle('oculto-tab', el.dataset.tab !== actual);
    });
    for (const [id, { boton }] of botones) {
      if (id === actual) boton.setAttribute('aria-current', 'page');
      else boton.removeAttribute('aria-current');
    }
  }
  function ir(id) {
    actual = id;
    aplicar();
    window.scrollTo(0, 0);
    alCambiar?.(id);
  }
  aplicar();
  return {
    ir,
    nav,
    marcarInsignia: (id, n) => {
      const { badge, boton } = botones.get(id);
      const texto = [...PESTANAS_IZQ, ...PESTANAS_DER].find(([p]) => p === id)[1];
      badge.hidden = !n;
      badge.textContent = n > 99 ? '99+' : String(n);
      boton.setAttribute('aria-label', n ? `${texto}: ${n} por revisar` : texto);
    },
  };
}

/** Service Worker con actualización controlada por el usuario. */
function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const avisar = (registro) => {
    const banner = document.getElementById('bannerVersion');
    montar(
      banner,
      h('span', {}, 'Hay una versión nueva. '),
      h(
        'button',
        { class: 'btn-ghost', onclick: () => registro.waiting?.postMessage('ACTUALIZAR') },
        'Actualizar',
      ),
    );
    banner.classList.add('show');
  };
  navigator.serviceWorker
    .register('./service-worker.js', { scope: './' })
    .then((registro) => {
      if (registro.waiting) avisar(registro);
      registro.addEventListener('updatefound', () => {
        const nuevo = registro.installing;
        nuevo?.addEventListener('statechange', () => {
          if (nuevo.state === 'installed' && navigator.serviceWorker.controller) avisar(registro);
        });
      });
    })
    .catch((err) => console.warn('No se pudo registrar el Service Worker:', err));
  // La primera instalación también cambia el controlador, pero ahí no hay nada que recargar.
  const habiaControlador = !!navigator.serviceWorker.controller;
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (recargando || !habiaControlador) return;
    recargando = true;
    location.reload();
  });
}

/**
 * @param {{render:Function, alEliminar:Function}} interfaz ganchos que usa la app original
 * @param {object} ctx acceso a datos y utilidades de la app
 */
export async function iniciarInterfaz(interfaz, ctx) {
  const recursos = await cargarRecursos(ctx);
  const analisis = crearAnalisisUI(ctx);
  const ingesta = crearIngestaUI(ctx, recursos, { onAnalisis: () => analisis.render() });
  const tarjetas = crearTarjetasUI(ctx);
  const panel = crearPanelUI(ctx, ingesta);
  const rapido = crearRapidoUI(ctx, recursos);
  const laddering = crearLadderingUI();
  const abrirRegistro = () => {
    nav.ir('movimientos');
    document.getElementById('seccionRegistrar')?.scrollIntoView();
    document.getElementById('txAmount')?.focus();
  };
  const nav = crearNavegacion(null, abrirRegistro);
  crearBusquedaUI(ctx, { ir: (id) => nav.ir(id), abrirRegistro, ingesta });

  interfaz.alEliminar = (mensaje, deshacer) => snackbar(mensaje, 'Deshacer', deshacer);
  interfaz.render = () => {
    const datos = ctx.datos();
    document.body.classList.toggle('discreto', !!datos.settings.discreto);
    aplicarTema(datos.settings.tema);
    const ojo = document.getElementById('discretoBtn');
    ojo.replaceChildren(icono(datos.settings.discreto ? 'ojoCerrado' : 'ojo'));
    ojo.setAttribute('aria-pressed', String(!!datos.settings.discreto));
    ojo.setAttribute('aria-label', datos.settings.discreto ? 'Mostrar cifras' : 'Ocultar cifras');
    const candado = document.getElementById('bloquearBtn');
    if (candado) {
      const activo = tieneBloqueoActivo(datos.settings);
      candado.hidden = !activo;
      if (activo) candado.replaceChildren(icono('candado'));
    }
    rapido.renderRapido();
    rapido.renderFijos();
    panel.renderHoy();
    panel.renderPanel();
    panel.renderOnboarding();
    ingesta.render();
    tarjetas.render();
    analisis.render();
    laddering.render();
    panel.renderPresupuesto();
    panel.renderAjustes();
    nav.marcarInsignia('movimientos', ingesta.contarPendientes());
    const comercios = [
      ...new Set(
        datos.transactions
          .slice(-200)
          .map((t) => t.comercio)
          .filter(Boolean),
      ),
    ];
    montar(
      'listaComercios',
      comercios.map((c) => h('option', { value: c })),
    );
  };

  document.addEventListener('ir-a', (e) => {
    if (['importar', 'analisis', 'pendientes'].includes(e.detail)) {
      nav.ir('movimientos');
      ingesta.abrirSubtab?.(e.detail);
      return;
    }
    nav.ir(e.detail);
  });

  const menuBtn = document.getElementById('menuBtn');
  const menuDrawer = document.getElementById('menuDrawer');
  const menuBackdrop = document.getElementById('menuBackdrop');
  // Menú lateral modal: foco atrapado mientras está abierto, Escape lo cierra y el foco vuelve
  // al control que lo abrió (o a la sección elegida).
  let focoPrevio = null;
  const menuAbierto = () => !!menuDrawer && !menuDrawer.hidden;
  const cerrarMenu = ({ devolverFoco = true } = {}) => {
    if (!menuAbierto()) return;
    menuDrawer.hidden = true;
    if (menuBackdrop) menuBackdrop.hidden = true;
    menuBtn?.setAttribute('aria-expanded', 'false');
    menuBtn?.setAttribute('aria-label', 'Abrir menú');
    document.body.classList.remove('con-modal');
    if (devolverFoco) (focoPrevio?.isConnected ? focoPrevio : menuBtn)?.focus();
    focoPrevio = null;
  };
  const abrirMenu = () => {
    if (!menuDrawer || menuAbierto()) return;
    focoPrevio = typeof document.activeElement?.focus === 'function' ? document.activeElement : menuBtn;
    menuDrawer.hidden = false;
    if (menuBackdrop) menuBackdrop.hidden = false;
    menuBtn?.setAttribute('aria-expanded', 'true');
    menuBtn?.setAttribute('aria-label', 'Cerrar menú');
    document.body.classList.add('con-modal');
    (menuDrawer.querySelector('.menu-drawer-item') ?? enfocables(menuDrawer)[0])?.focus();
  };
  menuBtn?.replaceChildren(icono('mas'));
  menuBtn?.addEventListener('click', () => (menuAbierto() ? cerrarMenu() : abrirMenu()));
  document.getElementById('menuCloseBtn')?.replaceChildren(icono('cerrar'));
  document.getElementById('menuCloseBtn')?.addEventListener('click', () => cerrarMenu());
  menuBackdrop?.addEventListener('click', () => cerrarMenu());
  menuDrawer?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-menu-ir]');
    if (!item) return;
    const destino = item.dataset.menuIr;
    const seccion = item.dataset.menuSeccion;
    if (destino === 'importar' || destino === 'analisis') {
      cerrarMenu();
      nav.ir('movimientos');
      ingesta.abrirSubtab?.(destino);
      return;
    }
    cerrarMenu({ devolverFoco: !seccion });
    nav.ir(destino);
    if (seccion)
      setTimeout(() => {
        const el = document.getElementById(seccion);
        if (!el) return menuBtn?.focus();
        desplazarA(el);
        // El foco acompaña al lector de pantalla hasta la sección elegida.
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
        el.focus({ preventScroll: true });
      }, 30);
  });
  document.addEventListener('keydown', (e) => {
    if (!menuAbierto()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cerrarMenu();
      return;
    }
    atraparTab(e, menuDrawer);
  });
  document.getElementById('editModalCloseBtn')?.replaceChildren(icono('cerrar'));
  document.getElementById('bloquearBtn')?.addEventListener('click', () => panel.bloquearAhora());
  document.getElementById('masIndice')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-ir-seccion]');
    if (!btn) return;
    document
      .querySelectorAll('#masIndice button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    desplazarA(document.getElementById(btn.dataset.irSeccion));
  });
  // En segundo plano ocultamos montos si hay bloqueo activo para proteger la miniatura del sistema.
  document.addEventListener('visibilitychange', () => {
    const s = ctx.datos().settings;
    if (document.hidden) {
      if (tieneBloqueoActivo(s) && s.bloquearAlOcultar !== false) document.body.classList.add('bloqueado');
      return;
    }
    if (document.getElementById('overlayPin')?.hidden) {
      document.body.classList.remove('bloqueado');
      // Si al volver aparecieron cobros fijos por revisar, se redibuja (insignia, Inicio, Pendientes).
      rapido
        .generarFijosSiToca()
        .then((n) => n > 0 && ctx.renderAll())
        .catch(() => {});
    }
  });
  // El ojo de la portada alterna el modo discreto sin entrar a Ajustes.
  document.getElementById('discretoBtn').addEventListener('click', async () => {
    const datos = ctx.datos();
    datos.settings.discreto = !datos.settings.discreto;
    try {
      await ctx.guardar();
    } catch (err) {
      ctx.toast(err.message);
    }
    ctx.renderAll();
  });

  await panel.exigirPin();
  panel.iniciarControlBloqueo();
  await rapido.generarFijosSiToca();
  registrarServiceWorker();
  ingesta.iniciar();

  // Accesos directos de la PWA (manifest.json -> shortcuts).
  const accionUrl = new URLSearchParams(window.location.search).get('accion');
  if (accionUrl === 'rapido') {
    nav.ir('inicio');
    setTimeout(() => document.getElementById('entradaRapidaInput')?.focus(), 50);
  } else if (accionUrl === 'revisar') {
    nav.ir('movimientos');
  }
}
