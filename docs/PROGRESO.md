# Bitácora

## Estado: v7.2.5 (esquema v4)

| Versión / Fase | Esquema | Resultado |
|---|---|---|
| v5.0.0 – v5.3.6 (Fases 1–8) | v2 | Código modular, dinero en enteros, migraciones con respaldo, ingesta de Bancolombia por Gmail, tarjetas/cuotas/deudas/CDT, presupuestos, salud financiera, PIN, copias cifradas y pruebas unitarias, de integración y humo |
| v6.0.0 – v6.0.1 | v3 | Rediseño completo, paleta verde bosque/crema y tema oscuro, Manrope e iconos propios sin fuentes externas, cierre estimado del mes, próximos pagos, patrimonio neto, abonos a deudas (capital/interés) y eliminación total de SMS |
| v7.0.0 | v4 | WebAuthn (Huella / Face ID / Windows Hello), seguridad reforzada (PBKDF2 310k, tiempo constante, espera progresiva, auto-bloqueo y protección de miniatura), entrada rápida en 1 línea + plantillas de 1 toque + cuadre de efectivo, gastos fijos programados, importador CSV, más bancos colombianos (Nequi, Daviplata, Davivienda, Nu, Lulo Bank) y respaldo cifrado extremo a extremo en Google Drive vía `Code.gs` |
| v7.1.0 | v4 | Pulido visual Impeccable, bandeja por lotes en Pendientes (Confirmar N listos / Descartar visibles / edición de monto), modales accesibles (Escape/foco), hardening de seguridad (`prepararRestauracion` conservando PIN/biometría/conexión, escapes en `app.js`, protección de fórmulas CSV/Sheets, `service-worker.js`), Deshacer sin perder movimientos posteriores, fijos en Próximos pagos y montos dictados en palabras |
| v7.2.0 | v4 | Importador CSV/XLSX avanzado (plantilla descargable, lectura nativa `.xlsx`, carga múltiple, cruce por referencias `REF`/`CUS`/`AUT`/`DCTO.` y ±2–3 días contra Gmail, selección fila por fila y enriquecimiento), Banco de Bogotá en parsers, clasificación cómoda de transferencias/QR (selector con "Otra categoría (escribir…)", campo "¿Qué fue?" y opción para no memorizar por persona), Cuadrar saldo actual + Cobertura anual, y captura histórica automática en Gmail en `Code.gs` (`importarHistorialAnioActual()`, `importarDesdeOctubre()`, `iniciarImportacionHistorica(desde, hasta)`, `estadoImportacionHistorica()`, `detenerImportacionHistorica()`, `actualizarConsultaTodosLosBancos()`) |
| v7.2.1 – v7.2.5 | v4 | Botón **Aceptar todos (N)** con cuenta por defecto + **Descargar movimientos CSV** + **Vaciar movimientos (empezar de 0)**; filtro **Todo** + selector de categoría en Historial; nueva pestaña **Análisis** (mes/todo, Gastos/Ingresos, barras por etiqueta y renombrado/unificación en lote); bloqueo de selección accidental en Android ("Tocar para buscar"); y unificación de **Cobros fijos y suscripciones** en filas desplegables `<details class="fila">` sin duplicados ni botones sueltos |

## Historial de la construcción base (v5.0.0, 2026-11-07)

| Fase | Resultado |
|---|---|
| 1. Fundamentos | Código modular, dinero en enteros, migraciones con respaldo, lint, pruebas, diagnóstico |
| 2. Modelo de datos | Esquema v2 con migración probada contra un export v4 |
| 3. Ingesta | Script desplegado, sincronización, parsers, deduplicación, conciliación, pegado manual |
| 4. Tarjetas y deudas | Tarjetas, cuotas, alertas, simulador, flujo de caja, comparador CDT |
| 5. Presupuesto y reportes | Presupuestos, recurrentes, panel, prompt solo con agregados, Power BI |
| 6. UX | Navegación inferior, offline, deshacer, estados vacíos, entrada rápida, guía inicial |
| 7. Seguridad | CSP, escape, validación, PIN, modo discreto, copias cifradas |
| 8. Pruebas y docs | Unitarias, integración, humo en navegador real; documentación completa |

### Decisiones iniciales
- La especificación dejaba el script fuera de alcance, pero el usuario pidió crearlo: se desplegó con `clasp`.
- Los montos de los correos reales usan coma de miles y a veces coma decimal. `interpretarMonto` acepta ambos.
- **Verificación con 25 correos reales:** 24 se reconocen; el otro es publicidad y se filtra. Esa prueba no confirmó nada en el servidor, no guardó textos y solo imprimió totales y plantillas enmascaradas.

### Delegaciones de la fase inicial
| Brief | Agente | Resultado | Correcciones |
|---|---|---|---|
| 01 Fixtures | opencode, DeepSeek 4.1 Flash | 114 casos utilizables | JSON truncado en un caso, recuperado por programa. Sus formatos no verificados son plausibles, no reales |
| 02 Comercios | agy, Gemini 4 Argon | 452 comercios | Revisión de muestra; sin cambios |
| 03 Revisión cruzada | agy, Gemini 4 Argon | 12 hallazgos reales, todos corregidos con pruebas | Ninguno era falso |
| 03 Revisión cruzada | opencode, DeepSeek 4.1 Flash | Sin salida: el proceso terminó vacío | Se relanzó con otro alcance (brief 06) |
| 04 Guía | agy, Gemini 3.8 Flash | Borrador | Reescrita en buena parte: afirmaba que los datos no pasan por terceros, usaba hora local con `Z`, sugería WhatsApp para el token y citaba menús inexistentes |
| 05 CSS | opencode, DeepSeek 4.1 Flash | Base de componentes | Tarjeta con proporción fija que recortaba contenido y filas mal distribuidas; corregidas |
| 06 Revisión de pantallas | opencode, DeepSeek 4.1 Flash | 17 hallazgos: 12 corregidos (doble toque, token malo que reemplazaba al bueno, validación de extractos, ciclo vigente, entre otros) | 1 ya estaba corregido; 3 sin cambio por ser falsos o correctos (`rate` sí es el campo del CDT, dividir ya valida, conservar la categoría previa es lo esperado); "+1 cuota" sin mover dinero queda como decisión documentada |

Los agentes solo imprimieron texto, sin acceso de escritura, y nunca recibieron tokens ni datos reales.

## Pendientes
Ver `docs/ROADMAP.md`, `docs/RESUMEN_FINAL.md` y `docs/PREGUNTAS_PENDIENTES.md`.
