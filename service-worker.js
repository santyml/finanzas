// Offline primero: la app completa queda en caché. Cambia VERSION en cada entrega.
const VERSION = '8.1.0';
const CACHE_NAME = `finanzas-tracker-${VERSION}`;
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './css/componentes.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './data/comercios.json',
  './fonts/manrope-latin.woff2',
  './js/app.js',
  './js/db.js',
  './js/tema.js',
  './js/domain/alertas.js',
  './js/domain/analisis.js',
  './js/domain/busqueda.js',
  './js/domain/categorias.js',
  './js/domain/causacion.js',
  './js/domain/cobertura.js',
  './js/domain/deudas.js',
  './js/domain/etiquetas.js',
  './js/domain/fechas.js',
  './js/domain/fijos.js',
  './js/domain/gastoHoy.js',
  './js/domain/laddering.js',
  './js/domain/money.js',
  './js/domain/movimientos.js',
  './js/domain/patrimonio.js',
  './js/domain/presupuesto.js',
  './js/domain/proyeccion.js',
  './js/domain/salud.js',
  './js/domain/tarjetas.js',
  './js/parsers/registry.js',
  './js/parsers/bancolombia/comun.js',
  './js/parsers/bancolombia/email.js',
  './js/parsers/bancolombia/texto.js',
  './js/parsers/bancolombia/patrones.json',
  './js/parsers/bancos/otros.js',
  './js/services/backup.js',
  './js/services/categorizacion.js',
  './js/services/conciliacion.js',
  './js/services/deduplicacion.js',
  './js/services/exportacion.js',
  './js/services/bancosExtracto.js',
  './js/services/importarCsv.js',
  './js/services/importarXlsx.js',
  './js/services/ingesta.js',
  './js/services/migraciones.js',
  './js/services/nube.js',
  './js/services/rapido.js',
  './js/services/registro.js',
  './js/services/reportes.js',
  './js/services/seguridad.js',
  './js/services/sync.js',
  './js/ui/amortizacion.js',
  './js/ui/analisis.js',
  './js/ui/busqueda.js',
  './js/ui/categoriaSelector.js',
  './js/ui/dom.js',
  './js/ui/iconos.js',
  './js/ui/ingesta.js',
  './js/ui/laddering.js',
  './js/ui/panel.js',
  './js/ui/patrimonio.js',
  './js/ui/principal.js',
  './js/ui/resumen.js',
  './js/ui/rapido.js',
  './js/ui/reglas.js',
  './js/ui/tarjetas.js',
  './js/ui/combobox.js',
  './js/ui/cobertura.js',
];

self.addEventListener('install', (event) => {
  // No hay skipWaiting aquí: la versión nueva espera a que el usuario acepte.
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('finanzas-tracker-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'ACTUALIZAR') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Las consultas al script llevan el token: nunca pasan por la caché.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(caches.match('./index.html').then((c) => c || fetch(request)));
    return;
  }
  event.respondWith(caches.match(request).then((c) => c || fetch(request)));
});
