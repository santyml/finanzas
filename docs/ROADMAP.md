# Hoja de ruta

## Qué sigue (Pendiente)
- [x] **Gestión visual de reglas aprendidas** (ver, editar o borrar reglas `comercio → categoría` y reglas de parser aprendidas desde la app).
- [ ] **Etiquetas o subcategorías múltiples** por movimiento (además de la categoría principal).
- [x] **Soporte `.xlsx` para tarjetas de crédito y otros bancos** además de Bancolombia ahorros/corriente (detectando columnas de extractos de Nu, Davivienda, Falabella, etc.). Detección heurística de banco (`js/services/bancosExtracto.js`), sinónimos de encabezados, cuotas, `$ -`, fechas `12 dic 2026`/serial Excel; signo invertido por defecto en tarjetas. Pendiente: validar con extractos reales de cada banco.
- [ ] **Gestión visual de reglas aprendidas** (ver, editar o borrar reglas `comercio → categoría` y reglas de parser aprendidas desde la app).
- [x] **Etiquetas o subcategorías múltiples** por movimiento (además de la categoría principal): campo opcional `etiquetas` (sin migración; los movimientos viejos siguen igual), edición en el detalle del movimiento, filtro por etiqueta en Historial y desglose en Análisis.
- [ ] **Soporte `.xlsx` para tarjetas de crédito y otros bancos** además de Bancolombia ahorros/corriente (detectando columnas de extractos de Nu, Davivienda, Falabella, etc.).
- [ ] **Causación automática de intereses y avance automático de cuotas con extractos**.
- [x] **Simulador de laddering de CDT**: `js/domain/laddering.js` + UI en Ahorro (`js/ui/laddering.js`).
- [ ] **Migrar las plantillas de `js/app.js` a `js/ui/dom.js`** por partes, cuando cada pantalla se toque por otra razón (`'unsafe-inline'` ya se eliminó en 5.1).
- [ ] **Backend FastAPI opcional**: empuje en tiempo real, sugerencia de categoría por IA y clave de IA fuera del cliente.

## Completado
- [x] **Cobros fijos y suscripciones unificados + UX móvil sin menús web** (v7.2.4 – v7.2.5): una sola tarjeta desplegable (`<details class="fila">`) sin duplicar fijos y detectados ni botones sueltos; sin selección accidental ("Tocar para buscar by Google").
- [x] **Pestaña dedicada de Análisis y filtros históricos** (v7.2.2 – v7.2.3): vista por mes o año completo, desglose por etiqueta con porcentajes y detalle de pagos, edición/unificación de etiquetas en lote, y filtro `Todo` + categoría en Historial.
- [x] **Importador Excel (`.xlsx`) y CSV avanzado + captura histórica en Gmail** (v7.2.0 – v7.2.1): lectura nativa de extractos Bancolombia `.xlsx`, plantilla CSV, carga múltiple, cruce sin duplicar por referencias (`REF`/`CUS`/`AUT`/`DCTO.`) y ±2–3 días, botón `Aceptar todos`, `Descargar movimientos CSV`, `Vaciar movimientos` y backfill automático en `Code.gs`.
- [x] **Clasificación cómoda, cuadre de saldo y cobertura anual** (v7.2.0): selector de categoría con `"Otra categoría (escribir…)"`, concepto editable, no memorizar por defecto en transferencias a personas, `Cuadrar saldo` y mapa de 12 meses.
- [x] **WebAuthn además del PIN** (v7.0.0): desbloqueo biométrico nativo (Huella dactilar, Face ID, Windows Hello) con verificación de usuario y reto criptográfico, junto a PBKDF2 310k, auto-bloqueo y protección de miniatura.
- [x] **Reconocer más bancos colombianos con el mismo registro de parsers** (v7.0.0 y v7.2.0): soporte para Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá, además de Bancolombia, tanto en los parsers de la app como en `Code.gs`.
