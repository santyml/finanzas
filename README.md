# Finanzas Tracker

PWA de finanzas personales para Colombia (v7.2.5, esquema v4). Los datos viven en tu dispositivo: sin backend propio, sin servidor externo y con respaldo cifrado extremo a extremo opcional en tu propio Google Drive.

## Qué hace

- Cuentas, bolsillos, metas de ahorro y CDT, con saldos que se recalculan solos a partir del historial de movimientos (nada se guarda como número suelto), **cuadre de saldo actual** de cualquier cuenta (ajustando saldo inicial o creando ajuste) y **cobertura anual** (meses con datos, fuentes y detección de huecos).
- **Ingesta automática de bancos colombianos** por correos de Gmail (**Bancolombia, Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá**): reconoce alertas, categoriza, concilia y admite **captura histórica** por fechas desde `Code.gs`. Incluye bandeja por lotes en Pendientes (Confirmar N listos / Descartar visibles / edición de monto) y clasificación cómoda de transferencias/QR (selector con "Otra categoría (escribir…)", campo "¿Qué fue?" y opción para no memorizar por nombre de persona).
- **Importador de extractos (Excel `.xlsx` y CSV)**: lectura nativa sin dependencias de extractos `.xlsx` (como los trimestrales de Bancolombia) y archivos CSV, plantilla CSV descargable con formato propio, carga de múltiples extractos a la vez, cruce inteligente por referencias (`REF`/`CUS`/`AUT`/`DCTO.`) y fechas de compensación (±2–3 días) contra Gmail sin duplicar, selección fila por fila y enriquecimiento de referencias.
- **Entrada rápida y gastos fijos**: registro en 1 línea (con soporte para montos dictados en palabras), plantillas de 1 toque, cuadre de efectivo y gastos fijos programados integrados en Próximos pagos.
- **Tarjetas y deudas**: cupos, ciclos de corte y pago, amortización de cuota fija real (sistema francés), y simulador avalancha/bola de nieve para decidir cómo pagar más rápido.
- **Comparador con CDT**: qué conviene más, pagar la tarjeta o invertir, con la retención de impuestos ya incluida en la cuenta.
- **Salud financiera y gasto diario**: puntaje de 0 a 100, fondo de emergencia, tasa de ahorro, uso de tarjetas y carga de deuda con meta y qué hacer, más cuánto puedes gastar hoy sin pasarte del mes.
- **Análisis dedicado y cobros fijos unificados**: pestaña **Análisis** (por mes o todo el historial, desglose por etiqueta y edición/unificación en lote), filtro `Todo` + categoría en Historial, y sección única **Cobros fijos y suscripciones** en filas desplegables sin duplicados.
- **Alertas inteligentes locales** (pestaña Análisis, sin red ni IA): gastos inusuales por categoría (mediana/MAD de 6 meses), posibles cobros duplicados (mismo comercio y monto en ≤3 días), suscripciones que subieron de precio y categorías que van a superar su promedio al ritmo del mes. Cada alerta trae una acción sugerida y se puede descartar (queda guardado en `settings.alertasDescartadas`). Lógica pura en `js/domain/alertas.js`.
- **Tema claro y oscuro**, paleta verde bosque/crema pulida, tipografía e iconos propios y modales accesibles (Escape/foco): no pide nada a servidores externos.
- Reportes mensuales con análisis local (sin IA, sin conexión) y exportación lista para Power BI.
- **Seguridad desde el diseño**: biometría nativa **WebAuthn** (Huella / Face ID / Windows Hello), PIN PBKDF2-SHA256 (310 000 iteraciones, tiempo constante y espera progresiva), auto-bloqueo con protección de miniatura, modo discreto, CSP estricta, copias JSON cifradas y **respaldo cifrado extremo a extremo en Google Drive** (AES-256-GCM vía `Code.gs`). Ver [Seguridad](docs/SEGURIDAD.md).

## Capturas

<!-- Pendiente: corre `npm start`, abre http://localhost:8787/ y toma una captura de cada pestaña
     (Inicio, Tarjetas, Ahorro, Movimientos). Guárdalas en una carpeta `capturas/` y enlázalas aquí:
     ![Panel](capturas/panel.png) ![Tarjetas](capturas/tarjetas.png) -->

## Ejecutar
```bash
npm install
npm start        # App y mock del script en http://localhost:8787/
npm run check    # Lint, pruebas y cobertura (≥ 85 % en domain y services)
npm run test:smoke   # Navegador real (ajusta CHROMIUM si hace falta), incluye 320/360/390 px
npm run test:vivo    # Verificación de punta a punta contra el sitio publicado
```
Para producción sirve la carpeta en HTTPS (GitHub Pages sirve tal cual).

**Al publicar una versión**, cambia `VERSION` en `service-worker.js` y agrega cualquier archivo nuevo a `APP_SHELL`.

## Documentación
- [Conectar la ingesta y captura histórica](docs/GUIA_INGESTA.md)
- [Contrato del endpoint (ingesta y respaldo Drive)](docs/API_INGESTA.md)
- [Arquitectura](docs/ARQUITECTURA_ACTUAL.md) y [decisiones](docs/DECISIONES.md)
- [Seguridad](docs/SEGURIDAD.md)
- [Power BI](docs/EXPORT_POWERBI.md)
- [Hoja de ruta](docs/ROADMAP.md), [progreso](docs/PROGRESO.md) y [cambios](CHANGELOG.md)

Los formatos de mensajes de Bancolombia se editan en `js/parsers/bancolombia/patrones.json`, sin tocar código; los demás bancos colombianos viven en `js/parsers/bancos/otros.js`.

## Estructura

```
finanzas/
├── index.html, manifest.json, service-worker.js
├── css/                    tokens y base (styles.css) y componentes (componentes.css)
├── fonts/                  tipografía Manrope servida por la app
├── js/
│   ├── app.js              pantallas principales (cuentas, ahorro, historial, reportes, cuadre/cobertura)
│   ├── db.js               IndexedDB con respaldo en localStorage
│   ├── tema.js             tema claro/oscuro automático o manual
│   ├── domain/             reglas puras: montos, fechas, fijos, cobertura, movimientos, tarjetas, deudas, presupuesto, salud, análisis
│   ├── parsers/            registry, bancolombia/ (patrones.json) y bancos/otros.js (Nequi, Daviplata, Davivienda, Nu, Lulo, Bogotá)
│   ├── services/           ingesta, sync, deduplicacion, categorizacion, conciliacion, importarCsv, importarXlsx, rapido, nube, backup, seguridad, migraciones, exportacion, reportes
│   └── ui/                 pantallas (inicio, panel, tarjetas, revisión/ingesta, entrada rápida, categoriaSelector, combobox) e iconos
├── data/comercios.json     diccionario comercio → categoría
├── integraciones/apps_script/  script de Gmail + Drive (Code.gs) y su mock local
├── tests/                  unitarias, integración y humo en navegador
└── docs/                   arquitectura, contrato, guía, seguridad, decisiones, progreso, hoja de ruta
```

### Asociar mensajes a tus cuentas
En cada cuenta registra **dos** juegos de dígitos: los últimos 4 de la cuenta (aparecen en
transferencias, pagos QR y recargas) y los de la **tarjeta débito** (aparecen como `T.Deb **1234`
en compras y retiros). Para que un retiro en cajero se registre solo, crea además una cuenta de
tipo **Efectivo**: el retiro mueve el dinero del banco a efectivo y no cuenta como gasto.

## Publicar en GitHub Pages

1. Crea un repositorio en GitHub (o usa el que ya tienes).
2. Sube **todos** los archivos de esta carpeta a la raíz del repositorio,
   **conservando la carpeta `icons/`** (no subas los PNG sueltos en la raíz).
3. Ve a **Settings → Pages**.
4. En **Build and deployment**, selecciona **Deploy from a branch**.
5. Selecciona la rama `main` y la carpeta `/ (root)`.
6. Guarda y espera el despliegue (puede tardar 1-2 minutos).
7. Abre la URL HTTPS que te entregue GitHub Pages.

Las rutas del `manifest.json` y del `service-worker.js` son relativas (`./`),
así que funcionan igual si tu sitio queda en `usuario.github.io` o en
`usuario.github.io/nombre-repo/` — no hace falta cambiar nada según el nombre
del repositorio.

## Instalación en el celular

- **Android (Chrome/Edge):** abre la URL, el navegador debería ofrecer
  "Instalar app" automáticamente, o puedes buscarlo en el menú ⋮.
- **iPhone/iPad (Safari):** botón compartir → "Añadir a pantalla de inicio".

## Actualizaciones futuras

Al publicar cambios, sube `VERSION` en `service-worker.js` (y agrega a `APP_SHELL` cualquier
archivo nuevo). Si no lo haces, el celular seguirá mostrando la versión guardada en caché.

## Sobre tus datos

Los datos se guardan **solo en tu dispositivo/navegador** (IndexedDB + respaldo en localStorage). No se envían a ningún servidor de terceros. Si cambias de celular, de navegador o borras datos de navegación, puedes restaurarlos usando una copia JSON local (cifrada o sin cifrar) o el **respaldo cifrado extremo a extremo en Google Drive** (opcional, vía tu propio Apps Script).

---

## Notas de una migración anterior (v4 → v5)

Esta sección documenta decisiones y correcciones de cuando el proyecto pasó de un
único `index.html` monolítico a la estructura modular actual. Se conserva como
referencia histórica; el estado y las decisiones vigentes están en
[Arquitectura](docs/ARQUITECTURA_ACTUAL.md), [Decisiones](docs/DECISIONES.md) y
[Cambios](CHANGELOG.md).

### Refactor v4 — lo nuevo

- **Abonos/retiros con doble contabilidad**: al abonar a un bolsillo, meta o
  CDT ahora eliges obligatoriamente una cuenta de origen. Cada abono/retiro
  se guarda como dos movimientos enlazados por un `transferencia_id`, así que
  el saldo de la cuenta y el del recurso siempre cuadran. Si la cuenta de
  origen no alcanza a cubrir el abono, aparece una advertencia antes de
  confirmar.
- **Todo editable, todo recalculable**: los saldos de cuentas, bolsillos,
  metas y CDT ya no se guardan como números sueltos — se calculan sumando
  sus movimientos. Por eso cualquier movimiento del historial (ingreso,
  gasto, abono o retiro) se puede editar, duplicar o eliminar, y los saldos
  se recalculan solos.
- **Categorías libres**: los campos de categoría ahora son de texto libre
  con sugerencias (autocompletado) basadas en lo que ya has escrito antes,
  en vez de una lista cerrada.
- **Paleta y accesibilidad**: nueva paleta de bajo contraste para lecturas
  largas, botones y campos con altura mínima de 48px para el pulgar, y las
  barras de gastos por categoría ahora tienen un color distinto por
  categoría (generado automáticamente a partir del texto).
- **Alertas de CDT escalonadas**: aviso a 30, 15 y 5 días antes del
  vencimiento, con más urgencia entre más cerca esté la fecha.

### Qué se corrigió en esta versión

1. **Ícono "G" genérico** → el `manifest.json` apuntaba a `./icons/icon-192.png` y
   `./icons/icon-512.png`, pero esos archivos nunca se subieron al repositorio como
   archivos reales (solo existían como imagen incrustada dentro de `index.html`
   para el favicon). El navegador no encontraba los íconos del manifest y
   generaba uno automático con la inicial del nombre.
   → Ahora la carpeta `icons/` con los PNG reales viene incluida. Solo tienes
   que subir la estructura completa tal cual está aquí.

2. **No guardaba los datos al reabrir la app** → la app usaba `window.storage`,
   que es un mecanismo exclusivo del entorno donde se construyó (no existe en un
   sitio publicado en GitHub Pages ni en ningún navegador normal).
   → Ahora usa **IndexedDB** como almacenamiento principal (persistente en el
   dispositivo) con **localStorage** como respaldo automático si IndexedDB no
   está disponible (por ejemplo, en modo incógnito). Tus registros ahora sí
   sobreviven al cerrar y reabrir la app.

3. **Reportes con IA** → la app intenta pedir el análisis mensual a la API de
   Anthropic directamente desde el navegador. Eso funciona dentro del entorno
   de Claude, pero **no funcionará en GitHub Pages** porque no hay una clave de
   API configurada ahí. Para que la sección de reportes no quede vacía, si esa
   llamada falla la app genera automáticamente un **análisis local básico**
   (reglas simples, sin IA) con tu tasa de ahorro, categoría de mayor gasto y
   recomendaciones. Si más adelante quieres que el análisis con IA real
   funcione en la web publicada, se necesita un pequeño backend propio que
   guarde la clave de API (nunca debe ir la clave dentro del HTML público).
