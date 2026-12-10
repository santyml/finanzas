# Estado de la integración v8.1

Rama: `integracion-v8.1`, creada desde `main` (v8.0.0) el 2026-12-09.
Estado: **sin publicar**. No se ha unido a `main` ni se ha hecho push.
Pruebas al cierre (2026-12-10, ronda 4): `npm run check` pasa con 557 de 557; `npm run test:smoke` da "Humo correcto". Versión subida a 8.1.0 (`package.json`, `service-worker.js`, `VERSION_APP`).

Este documento resume lo que hicieron los agentes en tres rondas, los hallazgos de sus revisiones y en qué estado quedó cada uno, para que no se pierda.

---

## 1. Qué se hizo

### Ronda 1: 13 mejoras (una rama por agente, todas unidas)

| Mejora | Dónde se ve | Notas |
|---|---|---|
| Reglas aprendidas editables | Ajustes › Reglas aprendidas | Ver, buscar, editar y eliminar reglas `comercio → categoría` y de lectura de mensajes |
| Etiquetas múltiples | Modal de edición, filtro en Historial, Análisis › Por etiqueta | Campo opcional `etiquetas`; sin migración |
| Extractos de otros bancos | Importar extractos | Nu (cuenta y tarjeta), Davivienda, Falabella (cuenta y CMR), Bancolombia TC y Nequi. **Solo probado con archivos sintéticos** |
| Intereses de compras a cuotas | Tarjetas › "Poner cuotas al día" | Genera los intereses de cada corte; no los duplica si se pulsa dos veces |
| Escalera de CDT | Ahorro | Plazos y tasas, retención, 4×1000, liquidez mes a mes y comparación con un solo CDT. No reinvierte |
| Flujo de caja a 90 días | Inicio | Gráfico, punto más bajo y aviso si quedarías en negativo |
| Patrimonio en el tiempo | Inicio, dentro de la tarjeta Patrimonio | Serie de 12 meses |
| Plan de metas | Ahorro | Aporte mensual necesario, fecha estimada y estado |
| Alertas inteligentes | Análisis | Gasto inusual, posible cobro doble, suscripción más cara y categoría a ritmo de pasarse; se pueden descartar |
| Búsqueda global | Lupa, Ctrl+K o `/` | Movimientos (montos como "45k", meses, etiquetas) y acciones |
| Presupuestos sugeridos, 50/30/20 y resumen del mes | Presupuestos; Reportes mensuales | El resumen se imprime o se guarda como PDF |
| Accesibilidad y rendimiento | Toda la app | Menú lateral modal, contraste AA, botones de 44 px, menos animaciones si el sistema lo pide, historial más rápido |
| Pulido visual | Toda la app | Tokens de espaciado, letra y duración; montos con signo; estados vacíos |

### Ronda 2: 10 cazadores de bugs y 6 arregladores

- **Restos de la fusión:** 4 llaves `}` perdidas en el CSS (las funciones nuevas no tenían estilo en pantallas táctiles), Análisis montado dos veces y el estado vacío de Inicio que nunca aparecía.
- **Modo discreto:** cifras visibles en 5 sitios.
- **Búsqueda:** se abría encima de modales, Escape cerraba también lo de abajo, y "2025" se leía como monto.
- **Presupuestos:** 50/30/20 sin ingresos, tasa de ahorro cruda ("-300 %") y presupuesto en 0.
- **Datos:** el CSV no traía etiquetas, el patrimonio contaba abonos futuros a metas y el filtro de etiqueta se borraba solo.
- **Importadores:** signo invertido dos veces, banco mal detectado por las filas de datos y montos `.xlsx` descartados.
- **Proyección:** intereses contados dos o tres veces, meses vacíos que inflaban el gasto diario y suscripciones de tarjeta contadas doble.

### Ronda 3: 5 revisores transversales y 5 grupos de arreglo

Los revisores miraron cómo encajan las funciones entre sí. Los hallazgos y su estado están en la sección 2.

---

## 2. Hallazgos de la revisión transversal y su estado

Leyenda: ✅ arreglado y con prueba · 🟡 arreglado a medias o con un supuesto · ⏳ pendiente

### Importación de punta a punta (grupo `fix-importacion-integral`)

| # | Hallazgo | Estado |
|---|---|---|
| I1 | La UI anulaba la detección de tarjeta: compras y pagos entraban con el signo al revés | ✅ Se preselecciona una tarjeta y la casilla solo cuenta si el usuario la toca |
| I2 | Un abono en el extracto de tarjeta se guardaba como ingreso | ✅ Queda como `pago_tarjeta`, pendiente de elegir la cuenta de origen |
| I3 | Las cuotas "k/N" del extracto no creaban la compra a cuotas | 🟡 Se crea con k−1 cuotas solo si la fila entra confirmada; si entra pendiente, arranca en 0 |
| I4 | Gmail después del extracto, o al vincular en Conciliación, perdía cuotas, hora, últimos 4 y referencia | ✅ `completarDesdeFuente` |
| I5 | Deduplicación asimétrica según el orden de llegada | ✅ `fechasCercanas` compartida (±1 día, ±3 con comercio parecido) |
| I6 | Movimiento dividido: se reimportaba y daba alerta de cobro doble | ✅ |
| I7 | Intereses generados por la app daban alerta de cobro doble | ✅ |
| I8 | Las reglas del usuario solo aplicaban con el nombre exacto | ✅ También con palabras completas dentro de la descripción; gana la más larga |
| I9 | El importador no lee columnas de etiquetas ni `es_cuota` (exportar y reimportar las pierde) | ✅ Lee `etiquetas`, `es_cuota` y `hora`; prueba de ida y vuelta |

### Intereses y tarjetas (grupo `fix-causacion-integral`)

| # | Hallazgo | Estado |
|---|---|---|
| C1 | "+1 cuota" y la causación compartían `cuotasPagadas`, y el saldo de la compra no cuadraba con "Debes hoy" | ✅ Nuevo `cuotasCausadas` |
| C2 | Borrar o descartar una compra dejaba sus intereses huérfanos | ✅ Se eliminan; deshacer los restaura |
| C3 | Editar la fecha o el monto no movía el plan | ✅ `sincronizarDiferidas` |
| C4 | Duplicar un movimiento copiaba los enlaces de causación | ✅ |
| C5 | El pago proyectado ignoraba las cuotas reales | ✅ `pagoEsperadoCiclo` / `pagosEsperadosTarjeta` en proyección, formulario de pago y Próximos pagos |
| C6 | Tarjeta sin tasa: `RangeError` | ✅ |
| C7 | Compras viejas con `cuotasPagadas` inflado por la versión anterior | 🟡 No se puede distinguir de lo que marcó el usuario |
| C8 | Si se edita el monto de una compra, los intereses ya causados conservan el valor anterior | ✅ Decidido: se recalculan con la tabla nueva (`sincronizarDiferidas`) |
| C9 | `flujoCaja` en `deudas.js` sigue usando `cuotasPagadas` | ✅ Usa `cuotasCausadas`; la sección pasa a llamarse "Compromisos por mes" |

### Cifras entre pantallas (grupo `fix-cifras-unicas`)

| # | Hallazgo | Estado |
|---|---|---|
| N1 | Patrimonio: 3 cifras distintas en la misma pantalla | ✅ Corte en hoy; `resumenPatrimonio` y `serieNetoMensual` como fuente única |
| N2 | Plan de metas distinto en Inicio y en Ahorro | ✅ `planesMetas` y `textoPlan` compartidos |
| N3 | "Disponible hoy" ≠ saldo inicial del flujo de caja | ✅ Ambos usan `liquidez()` (cuentas + bolsillos). **Cambio visible** |
| N4 | Un fijo pendiente de revisión desaparecía de la proyección | ✅ `estadoFijoEnMes` |
| N5 | Promedio de categoría distinto en Análisis y en la alerta | ✅ `promedioCategoria` |
| N6 | Tasa de ahorro cruda en reportes y diagnóstico; reportes desactualizados | ✅ `textoTasaAhorro`; se recalculan al mostrarlos |
| N7 | La barra "Ahorro" de 50/30/20 no coincidía con la tasa de ahorro | ✅ Renombrada a "Ahorro e inversión", con nota |
| N8 | Traslados pendientes o descartados inflaban bolsillos y metas | ✅ |
| N9 | Gasto variable diario con menos de 3 meses de historia | ✅ |
| N10 | `saldoMeta` y `liquidez()` no se cortan en hoy (un traslado futuro cuenta ahí y no en el patrimonio) | ✅ Corte en hoy en portada, Cuentas, Bolsillos, metas y salud; lo futuro entra al flujo de caja en su fecha |

### Interfaz (grupo `fix-interfaz`)

| # | Hallazgo | Estado |
|---|---|---|
| U1 | Presupuestos sugeridos, Reglas aprendidas y "Unificar categoría" perdían lo escrito en cada actualización de la pantalla | ✅ |
| U2 | Inicio: 11 bloques con repeticiones | ✅ Nuevo orden; plan de metas a Ahorro; cobertura anual a Importar |
| U3 | Choque de la clase `.proyeccion` | ✅ `.flujo-caja` |
| U4 | "Etiqueta" significaba categoría y etiqueta libre; secciones con 3 o 4 nombres | ✅ |
| U5 | El resumen a pantalla completa no se comportaba como modal | ✅ |
| U6 | La búsqueda no encontraba etiquetas y sumaba descartados | ✅ |
| U7 | Montos con signo armados a mano | ✅ `formatearConSigno` / `montoFlujo` |
| U8 | El CSS nuevo no usaba los tokens | ✅ |
| U9 | En Ahorro, el texto de "Plan de metas" se solapa en parte con el plan de cada meta en `renderGoals` | ✅ Se quitó la sección; su resumen va en el encabezado "Metas de ahorro" |

### Pruebas y datos (grupo `fix-pruebas` y revisor de datos)

| # | Hallazgo | Estado |
|---|---|---|
| P1 | `test:smoke` no cubría las funciones nuevas | ✅ 4 escenarios nuevos con fecha congelada |
| P2 | Compra a cuotas del smoke dependía de la fecha real | ✅ |
| P3 | 3 pruebas débiles (causación con datos malos, "dic 5000", tokens de contraste) | ✅ Reforzadas |
| P4 | Restaurar una copia no validaba los campos nuevos | ✅ `prepararRestauracion` |
| P5 | "Vaciar movimientos" no borraba las alertas descartadas | ✅ |
| P6 | Dos `mediana` con comportamientos distintos | ✅ Una sola en `money.js`, con opción de redondeo |
| P7 | Editar una regla aprendida no recategoriza lo existente y la UI no lo dice | ✅ Ofrece pasarlos (`movimientosDeRegla`) y el toast lo dice |
| P8 | `normalizarComercio` no es idempotente ("X SA SAS" → "X SA" → "X") | ✅ |
| P9 | `aria-label` del flujo de caja y algunos toasts muestran montos con el modo discreto activo | ✅ Smoke revisa etiquetas accesibles y títulos |
| P10 | El `<title>` del gráfico de patrimonio sigue visible si el modo discreto se activa con el gráfico ya en pantalla | ✅ Ajustes redibuja al cambiar el modo |

---

## 3. Ronda 4: una sola fuente por cifra y "¿cuánto puedo gastar hoy?"

- **Portada:** la cifra grande es "Puedes gastar hoy" (`cuantoPuedoGastar`, en `js/domain/gastoHoy.js`). Es el menor entre el plan del mes y la caja a 30 días, y nunca es negativa. Dice qué la limita y avisa si puede ser menor de lo real. El smoke verifica que aparece en menos de 10 s, en la primera pantalla y con el mismo valor del dominio.
- **Fuente única de eventos:** `eventosProyeccion` alimenta el flujo de caja, "Puedes gastar hoy" y "Próximos pagos" (`proximosCompromisos` ya no recalcula nada por su cuenta). Se sumaron:
  - los CDT que vencen;
  - los movimientos ya registrados con fecha futura;
  - el cobro recurrente de este mes que aún no llega.
- **Cambio visible:** un cobro recurrente cuyo día ya pasó y que no ha llegado este mes cuenta hoy en el flujo de caja (antes solo aparecía en Próximos pagos). Las suscripciones y fijos cargados a tarjeta ya no se listan aparte en Próximos pagos, porque van dentro del pago de la tarjeta.
- **Pruebas de consistencia** (`tests/unit/consistencia.test.js` y `tests/unit/gastoHoy.test.js`): la portada coincide con el saldo inicial del flujo de caja y con la caja de "Puedes gastar hoy"; cada próximo pago es un evento del flujo de caja; gastar el número cada día no deja la caja en negativo, y un poco más sí.

### Segunda pasada de coherencia

- **Lo fijo que falta del mes** tiene una sola cuenta, `cobrosFijosDelMes`, que comparten el plan de "Puedes gastar hoy" y el cierre estimado de "Este mes". Antes el cierre ignoraba los fijos de la app y el plan ignoraba los cargados a tarjeta.
- **Ingreso esperado del mes:** `ingresoEsperadoDelMes`, el mayor entre lo que ya entró y el promedio. Lo usan el plan y el cierre. Sin un mes completo de historia, "Puedes gastar hoy" lo avisa.
- **Recurrente que ya es un fijo:** un solo criterio, `recurrentesSinFijo`, para la lista de cobros fijos, el flujo de caja y "Compromisos por mes". Antes la lista comparaba en minúsculas y solo por nombre, y podía repetir el cobro.
- **Cobro fijo que llega por correo o extracto con otro monto:** reemplaza al fijo (`cobrosDelFijo`). No se reserva dos veces, no se genera otro pendiente y el pendiente viejo sale de "Por revisar" (`fijoYaCobrado`).
- **"Por revisar":** una sola cuenta (`contarPorRevisar`) para el botón, la insignia del menú y el aviso de confianza.
- **"Debes hoy"** de tarjetas y sus alertas se cortan en hoy (`movimientosHasta`), igual que Patrimonio.
- **Reporte local:** usa el promedio de 3 meses, el disponible de la portada y tu meta de ahorro, no el 10 % fijo.
- **Cifras repetidas en Inicio:** la portada ya no repite ingresos y gastos de "Este mes". Patrimonio muestra los totales solo si suman más de una línea, y ya no repite el uso de tarjetas de Salud financiera.

### Auditorías (dos agentes de solo lectura) y lo aplicado

Aplicado:
- **Cuadrar saldo y cuadrar efectivo** comparan contra el saldo de hoy. Antes, un gasto con fecha futura generaba un ajuste falso que inflaba el saldo inicial.
- **Saldos al día de hoy en todas partes** (`movimientosHasta`):
  - Salud financiera.
  - El pago esperado de tarjeta, que alimenta el flujo de caja, Próximos pagos y "Puedes gastar hoy".
  - "Otras deudas", el simulador y los compromisos.
  - El aviso de saldo al pagar.
  - Aportes a CDT y metas.
  - Un movimiento sin fecha cuenta.
- **Mínimo de tarjeta único** (`minimoTarjeta`): el mismo en el pago, el simulador y la carga de deuda.
- **Cierre estimado:** el ritmo sale de lo gastado hasta hoy, sin extrapolar lo programado.
- **Conciliación:**
  - Un cobro fijo o de plantilla ya confirmado es candidato cuando llega su correo.
  - Dos correos no pueden reclamar el mismo registro.
  - Un registro "sin cuenta" toma la cuenta o tarjeta del banco al vincularse.
- **Editar el monto de un movimiento del banco** conserva `montoIngerido`, para reconocer el mismo cobro en el extracto.
- **Borrar un fijo** descarta sus pendientes. **"Vaciar movimientos"** reinicia `ultimoMesGenerado`. Las tarjetas cerradas no causan intereses.
- **Nombres:**
  - "Cupo disponible" en las tarjetas.
  - "Balance" en el resumen del mes, igual que en "Este mes".
  - "Abonos a metas" en Patrimonio.
  - Gasto sin categoría: "Otros" en todas las pantallas (`categoriaDe`).

Pendiente (más grande, para la próxima cuota):
1. **Préstamos de Amortización** (`datos.prestamos`): son un sistema aparte de "Otras deudas" (`datos.deudas`) y no entran en Patrimonio ni en Carga de deuda. Hay que unificarlos.
2. **Deduplicación Gmail ↔ CSV asimétrica:** Gmail no usa `tiposEquivalentes` ni la misma tolerancia de comercio que el CSV. Un retiro importado primero por CSV y luego por correo se cuenta dos veces.
3. **Intereses de causación frente a los intereses del extracto, el correo o el CSV:** se suman los dos. Al registrar los intereses reales de un corte hay que descartar los estimados de ese corte.
4. **Borrar un bolsillo o una meta con saldo** hace desaparecer ese dinero del patrimonio. Hay que bloquearlo o devolver el saldo a la cuenta.
5. **Restaurar un respaldo** pierde los movimientos de Gmail sincronizados después de él (el servidor ya no los reenvía). Restaurar durante una sincronización también pierde datos.
6. **"Dividir"** copia `conciliarCon` y crea la diferida con el monto parcial.
7. **Export CSV / Power BI** sin `nota`, `referencia`, destino del traslado ni `deuda_id`. Además faltan las tablas de bolsillos, metas e inversiones.
8. **Sincronización:** un ítem inválido se pierde sin quedar para revisión.
9. **"Compromisos por mes":** la fila del mes actual usa el promedio y no `ingresoEsperadoDelMes`, y vuelve a contar los fijos ya pagados.
10. **Dos reportes del mismo mes** ("Reportes mensuales" y "Resumen del mes"); `aiHtml` y `stats` son código muerto.
11. **Filtros que reimplementan `cuenta()`** en Historial y Análisis, y sumas sin `aEntero`.

## 4. Qué sigue

1. **Probar la importación con extractos reales** de cada banco (Nu, Davivienda, Falabella, Bancolombia TC y Nequi). Hasta ahora solo se probó con archivos sintéticos en `tests/fixtures/bancos-sinteticos/`.
2. **Probar a mano en el navegador** con datos reales: "Puedes gastar hoy", imprimir el resumen del mes y el orden de Inicio.
3. **Publicar v8.1.0:** la versión y el `CHANGELOG` ya están. Falta unir `integracion-v8.1` a `main` y, cuando se decida, hacer push.
4. **Limpiar:** la carpeta `.claude/` tiene las copias de trabajo (worktrees) de los agentes y las ramas `worktree-agent-*` y `fix-*`. Borrarlas o agregar `.claude/` al `.gitignore`.
5. **Pendiente conocido:** C7 (🟡), compras viejas con `cuotasPagadas` inflado; no se puede distinguir de lo que marcó el usuario.

## 5. Ramas

- `integracion-v8.1`: todo lo anterior unido (esta rama).
- Ronda 1: `worktree-agent-*` (13 ramas, ya unidas).
- Ronda 2: `fix-discreto`, `fix-busqueda`, `fix-presupuestos`, `fix-datos`, `fix-proyeccion`, `fix-importadores` (ya unidas).
- Ronda 3: `fix-importacion-integral`, `fix-causacion-integral`, `fix-cifras-unicas`, `fix-interfaz`, `fix-pruebas` (ya unidas).
