# Hoja de ruta

## Qué sigue (Pendiente)
- [ ] **Validar la importación con extractos reales** de Nu, Davivienda, Falabella, Bancolombia TC y Nequi (hoy solo con archivos sintéticos).
- [ ] **Migrar las plantillas de `js/app.js` a `js/ui/dom.js`** por partes, cuando cada pantalla se toque por otra razón (`'unsafe-inline'` ya se eliminó en 5.1).
- [ ] **Backend FastAPI opcional**: empuje en tiempo real, sugerencia de categoría por IA y clave de IA fuera del cliente.

## Completado
- [x] **"Puedes gastar hoy" y una sola fuente por cifra** (v8.1.0): cifra principal de la portada (`js/domain/gastoHoy.js`), saldos cortados en hoy, Próximos pagos sobre el flujo de caja y pruebas de consistencia entre pantallas.
- [x] **Gestión visual de reglas aprendidas** (v8.1.0): ver, buscar, editar y borrar reglas `comercio → categoría` y de parser; al editar, ofrece recategorizar lo existente.
- [x] **Etiquetas múltiples por movimiento** (v8.1.0): campo opcional `etiquetas`, filtro en Historial, desglose en Análisis y CSV que las conserva.
- [x] **`.xlsx` y CSV de tarjetas y otros bancos** (v8.1.0): detección heurística de banco (`js/services/bancosExtracto.js`), sinónimos de encabezados, cuotas, `$ -`, fechas `12 dic 2026` y seriales de Excel.
- [x] **Causación automática de intereses y avance de cuotas** (v8.1.0): "Poner cuotas al día", idempotente, sincronizada al editar la compra.
- [x] **Simulador de escalera de CDT** (v8.1.0): `js/domain/laddering.js` y su UI en Ahorro.
- [x] **Cobros fijos y suscripciones unificados + UX móvil sin menús web** (v7.2.4 – v7.2.5): una sola tarjeta desplegable (`<details class="fila">`) sin duplicar fijos y detectados ni botones sueltos; sin selección accidental ("Tocar para buscar by Google").
- [x] **Pestaña dedicada de Análisis y filtros históricos** (v7.2.2 – v7.2.3): vista por mes o año completo, desglose por etiqueta con porcentajes y detalle de pagos, edición/unificación de etiquetas en lote, y filtro `Todo` + categoría en Historial.
- [x] **Importador Excel (`.xlsx`) y CSV avanzado + captura histórica en Gmail** (v7.2.0 – v7.2.1): lectura nativa de extractos Bancolombia `.xlsx`, plantilla CSV, carga múltiple, cruce sin duplicar por referencias (`REF`/`CUS`/`AUT`/`DCTO.`) y ±2–3 días, botón `Aceptar todos`, `Descargar movimientos CSV`, `Vaciar movimientos` y backfill automático en `Code.gs`.
- [x] **Clasificación cómoda, cuadre de saldo y cobertura anual** (v7.2.0): selector de categoría con `"Otra categoría (escribir…)"`, concepto editable, no memorizar por defecto en transferencias a personas, `Cuadrar saldo` y mapa de 12 meses.
- [x] **WebAuthn además del PIN** (v7.0.0): desbloqueo biométrico nativo (Huella dactilar, Face ID, Windows Hello) con verificación de usuario y reto criptográfico, junto a PBKDF2 310k, auto-bloqueo y protección de miniatura.
- [x] **Reconocer más bancos colombianos con el mismo registro de parsers** (v7.0.0 y v7.2.0): soporte para Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá, además de Bancolombia, tanto en los parsers de la app como en `Code.gs`.
