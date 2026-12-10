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

Leyenda: ✅ arreglado y con prueba · 🟡 arreglado a medias o con un supuesto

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
| C7 | Compras viejas con `cuotasPagadas` inflado por la versión anterior | ✅ Tarjetas avisa cuando una compra tiene más cuotas marcadas como pagadas que las facturadas (`cuotasAdelantadas`) y ofrece dejar solo las facturadas; la decisión es del usuario |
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

Los once pendientes que quedaron de esta ronda se resolvieron en la ronda 5 (sección 4).

## 4. Ronda 5: pendientes cerrados y auditoría hasta cerrar

Cada arreglo tiene una prueba que falla con el código anterior. Las decisiones de producto ambiguas se tomaron por el lado más conservador con el dinero y están en `docs/DECISIONES.md`.

### Los once pendientes de la ronda 4
1. **Préstamos de Amortización unificados con Otras deudas** (`deudasDelUsuario`): entran en Patrimonio, Carga de deuda, el simulador, Compromisos y el flujo de caja con el mismo saldo. "+1 cuota" registra el interés (gasto) y el capital (`pago_deuda`) desde la cuenta elegida, o solo marca la cuota si el banco ya la registró (`pagarCuotaPrestamo`). Deudas y préstamos guardan su fecha de alta y las fechas de cada cuota, así la serie de patrimonio no cambia hacia atrás.
2. **Deduplicación simétrica** (`tiposCompatibles`): correo y extracto usan la misma regla en los dos sentidos. Un traslado y el débito del extracto son el mismo evento; una compra con tarjeta de crédito y un débito de cuenta nunca. Si el extracto llegó primero como débito y luego llega el correo del pago de tarjeta o del retiro, el movimiento toma el tipo preciso.
3. **Intereses estimados frente a cobrados** (`cubrirInteresesEstimados`): el interés real del banco cubre los estimados de su corte (±7 días); no se suman.
4. **Bolsillo, meta o CDT con saldo** no se borran (`saldoAntesDeEliminar`). Tampoco una cuenta con saldo y movimientos, una deuda con abonos y saldo, ni una tarjeta que todavía debe.
5. **Restaurar un respaldo** conserva lo sincronizado después de él: mensajes, movimientos, partes divididas, compras a cuotas con sus intereses y el cursor de sincronización. La confirmación se pide antes de preparar la copia.
6. **Dividir:** las partes nuevas no copian `conciliarCon`; la compra a cuotas conserva el total (`montoDeCompra`); vincular o descartar el original descarta sus partes pendientes.
7. **Exportar CSV / Power BI:** nota, referencia, cuenta destino, recurso, deuda, cuotas `k/N` y las tablas de bolsillos, metas e inversiones (ver `docs/EXPORT_POWERBI.md`). Reimportar ese CSV devuelve cada fila a su cuenta, tarjeta, bolsillo o deuda, y cada compra a cuotas a su plan.
8. **Sincronización:** un ítem inválido queda en "No reconocidos" para revisarlo.
9. **Compromisos por mes:** el mes en curso usa el ingreso esperado y los fijos cobrados y por venir; las cuotas caen en el mes en que vencen; una deuda deja de repetirse al saldarse.
10. **Un solo reporte por mes:** "Reportes mensuales" muestra el análisis local en vivo; se quitaron `aiHtml` y `stats`.
11. **Historial y Análisis usan `cuenta()`**, `TIPOS_GASTO` y `aEntero`.

Además: **C7** (aviso de cuotas adelantadas) y **Cobrar un CDT vencido** (`cobrarCdt`: el capital y los aportes vuelven a la cuenta como traslado y solo el rendimiento neto es ingreso).

### Auditorías
Se hicieron tres auditorías de solo lectura (pantallas y cifras, flujos de datos, funcionalidad de cada pestaña) con agentes de Claude, y una segunda opinión con modelos externos sobre una copia del código sin datos reales. Lo de impacto medio o alto que encontraron quedó arreglado con su prueba. Entre otras cosas:
- **Importación:**
  - Las filas de Excel sin las celdas vacías del final ya no se pierden.
  - "Abono" y "Retiro" en un extracto se leen por su signo.
  - Dos filas iguales con un solo registro previo importan una.
  - CSV en Windows-1252.
  - La cuota `k/N` se conserva al confirmar desde Pendientes.
- **Correos de otros bancos:**
  - Fechas `AAAA-MM-DD`.
  - Una cuota `3/12` no se lee como fecha.
  - El pie de seguridad no anula la alerta.
  - "Enseñar a la app" funciona con cualquier banco.
- **Tarjetas:**
  - Un pago con fecha futura no cubre el extracto todavía.
  - Un abono parcial baja lo que falta del mínimo.
  - Guardar el mismo extracto lo corrige en vez de duplicarlo.
  - El saldo a favor es un activo.
  - Corte y límite del formulario son del mismo ciclo.
- **Proyección:**
  - Ingreso fijo y nómina detectada se cuentan una vez.
  - Un traslado futuro a un bolsillo no es un pago.
  - Un cobro recurrente ya registrado a futuro no se duplica.
  - Una suscripción sin cobros en tres meses deja de proyectarse.
  - "Puedes gastar hoy" reparte la caja en 30 días.
- **Formularios:**
  - Editar un gasto permite elegir cuenta o tarjeta (nunca ambas).
  - Fijos y plantillas no cargan ingresos a tarjetas.
  - Las validaciones avisan qué falta.
  - "Aceptar todos" deja en Pendientes los pagos de tarjeta sin cuenta.
- **Inicio:** el titular habla del cierre estimado, la misma cifra que la proyección del mes.

### Segunda ronda de auditoría
Una nueva ronda con modelos externos, sobre una copia del código sin datos reales, encontró otros casos. Quedaron arreglados con su prueba:
- **Importación y correos:**
  - Dos extractos que se solapan reconocen cada uno el cargo ya registrado.
  - La misma referencia con otro monto es otro movimiento.
  - Un correo sobre un cargo del extracto que el usuario descartó sigue descartado.
  - Un lote que mezcla extractos de tarjeta y de cuenta se pide por separado.
  - Un XLSX con más hojas con datos avisa cuáles no se importan.
  - La vista previa deja ver y elegir todas las filas.
  - El CSV exportado lleva `traslado_id`, y al reimportarlo las dos partes del traslado siguen unidas.
- **Respaldos y almacenamiento:**
  - Restaurar rechaza un archivo que no es un respaldo.
  - Restaurar trae la cuenta o tarjeta de los movimientos sincronizados que conserva.
  - Un CDT cobrado vuelve a "por cobrar" si se borra su retiro.
  - Dos pestañas abiertas no se pisan.
  - Un doble toque mientras se guarda no registra dos veces.
- **Registro rápido, atajos y fijos:**
  - Los últimos 4 dígitos de una tarjeta no se leen como monto.
  - "Efectivo" sin cuenta de efectivo no baja el banco.
  - Un guardado fallido no deja el gasto duplicado.
  - Los atajos conservan las cuotas.
  - Un cobro fijo solo se da por pagado con un movimiento del mismo medio de pago.
  - Editar o reanudar un fijo genera su pendiente del mes.
- **Pendientes:**
  - "Aceptar todos" deja en Pendientes los traslados sin destino y las compras a crédito sin tarjeta.
  - Revisar un abono a deuda no lo convierte en gasto.
  - Dividir un ingreso lo divide en ingresos.
- **Tarjetas, deudas y metas:**
  - Cambiar un gasto de tarjeta mueve su plan de cuotas.
  - Un extracto sin pago mínimo no se guarda.
  - No se cierra una tarjeta con saldo a favor.
  - Un préstamo sin tasa no se toma como 0 %.
  - Cancelar la edición de un préstamo no lo sobrescribe.
  - Una meta sin "abonos manuales" sigue contando el dinero que ya se le abonó.
  - Renombrar una cuenta actualiza su alias.

### Tercera ronda de auditoría
La tercera ronda encontró casos de deduplicación, CDT, proyección y deudas. Quedaron arreglados con su prueba:
- **Deduplicación e importación:**
  - Dos tarjetas distintas nunca comparten un cargo.
  - El pago que muestra el extracto de la tarjeta se une con el débito que el banco registró en la cuenta.
  - La referencia exige un tipo compatible.
  - Un duplicado toma la cuenta o tarjeta del extracto.
  - El extracto de tarjeta reconoce intereses, cuota de manejo y avances, y el interés real cubre el estimado.
  - El CSV propio respeta las filas sin cuenta, deja pendientes los traslados sin destino y compara cada fila con su propio destino.
  - Las compras a cuotas terminadas se exportan como `N/N pagada`.
- **Conciliar y restaurar:**
  - "Es el mismo" toma el tipo que dice el banco.
  - Un fijo pendiente queda confirmado al unirlo con su correo.
  - Restaurar une el correo con el cargo del extracto que trae la copia y recupera el plan de cuotas.
- **CDT:**
  - El rendimiento va y viene con su cobro.
  - No se cobra con aportes posteriores.
  - Cobrado, ya no se edita.
  - Los aportes ya no aparecen negativos.
- **Proyección y tarjetas:**
  - Un pago de tarjeta programado cubre su vencimiento.
  - Cada ingreso fijo se empareja con una sola quincena.
  - El mínimo del extracto manda aunque su fecha límite difiera.
  - "Pagando solo el mínimo" arranca con el mínimo real.
  - "Compromisos por mes" no pide más de lo que se debe (`compromisosDeDeuda`).
- **Otros:**
  - "Puedes gastar hoy" limita también con bolsillos.
  - Presupuestos en pesos y a la fecha.
  - Metas con fecha vencida.
  - Deudas saldadas archivadas, sin cambiar el patrimonio histórico.
  - El registro rápido pregunta la tarjeta con "tc".
  - No se duplica en una tarjeta cerrada.
  - Dividir una parte apunta al movimiento original.
  - El script de Gmail reconoce el Banco de Bogotá.

### Cuarta ronda de auditoría
- **Importación:**
  - Un extracto de tarjeta exige una tarjeta de destino.
  - Se pueden completar movimientos ya registrados sin filas nuevas.
  - "Valor original" gana a "Valor cuota".
  - Un traslado a un bolsillo que no existe queda pendiente.
  - Varios CSV propios conservan el destino de cada fila.
  - Las fechas de Excel con hora no se redondean.
- **Correos y conciliación:**
  - La regla de cuenta única no aplica si la cuenta es de otro banco.
  - Una alerta pegada sin fecha otro día es otra compra.
  - El abono a deuda (capital + interés, `pagoId`) se reconoce en el débito del extracto.
  - Conciliar descarta también las partes confirmadas del correo dividido.
  - El pago de tarjeta toma la cuenta del débito.
  - Restaurar trae el plan de cuotas al unir con la copia.
- **Fijos:**
  - Un cobro real cubre un solo fijo.
  - Las partes de un fijo dividido no se esconden entre sí.
  - Confirmar en lote no cuenta a la vez el fijo y su cobro real.
- **Registro rápido:**
  - Los últimos 4 dígitos eligen la cuenta.
  - "Un millón doscientos mil" se lee completo.
  - Las cuotas sin tarjetas piden agregar la tarjeta.
- **Préstamos y guardado:**
  - Cancelar la edición rehace el formulario.
  - Un préstamo con cuotas pagadas se bloquea o se archiva como las otras deudas.
  - Un conflicto entre pestañas bloquea la pestaña vieja y todo error de guardado se muestra.
  - Al volver a la app se ven los fijos nuevos.

### Quinta ronda de auditoría
Desde esta ronda cada área la revisa siempre el mismo modelo: funcionalidad, Astra; pantallas y cifras, Neon; flujos de datos, un agente de Claude (DeepSeek no tenía cuota). Cada hallazgo se verificó en el código antes de clasificarlo.

| Clase | Verificados | Regresiones | Falsos positivos |
|---|---|---|---|
| ALTO | 4 | 1 | 0 |
| MEDIO | 17 | 0 | 0 |
| BAJO | 9 | 0 | 0 |

Además hubo 3 hallazgos repetidos entre modelos (contados una vez). La regresión: "Duplicar" heredaba el `pagoId` que una ronda anterior agregó a los abonos.

Lo arreglado (ALTO y MEDIO), cada uno con una prueba que falla antes:
- **Abonos y cuotas:**
  - "+1 cuota" de un préstamo agrupa capital e interés con `pagoId`.
  - "Duplicar" no hereda `pagoId` ni el cobro de un CDT.
  - Conciliar ofrece un abono con interés para el correo de su débito total.
- **Extractos:**
  - El débito de la cuenta se une al pago visto en el extracto de la tarjeta, en cualquier orden.
  - El abono del cobro de un CDT se reconoce como ya registrado.
  - Un extracto de tarjeta no entra a una cuenta aunque se elija en Destino.
- **Traslados y fijos:**
  - Un traslado a mano recibe el correo de la salida y el de la entrada.
  - Un fijo pagado con otro texto lo cubre el mismo monto en su medio, a 3 días o menos (decisión 25).
  - Editar un fijo actualiza su cobro pendiente.
- **Tarjetas:**
  - Sin deuda no quedan cuotas por pagar, y un abono parcial las topa.
  - Compromisos por mes usa el mismo calendario que Próximos pagos.
  - Una tasa vacía no rompe la Estrategia.
  - Si este límite no cobra nada, el mínimo es el siguiente pago esperado.
- **Deudas:**
  - La cuota de otras deudas no pasa de lo que falta.
  - La cuota vencida de este mes sigue por pagar en Próximos pagos y en el flujo.
- **Pantallas:**
  - El mes en curso va hasta hoy en Este mes, el anillo, En qué se va, 50/30/20 y Análisis (decisión 26).
  - El aviso de CDT de Inicio no muestra los cobrados.
  - El historial nombra los préstamos de Amortización.
  - La serie de patrimonio empieza en el primer movimiento que cuenta.
  - El monto de un movimiento de un CDT cobrado no se edita suelto.

### Bajos conocidos
Casos de borde, de texto o que exigen varias condiciones raras. Quedan anotados y sin arreglar:
- **Tarjetas:**
  - Una tarjeta ya cerrada con deuda de datos anteriores suma en Patrimonio pero no aparece en Deudas › Tarjetas, el simulador ni la carga de deuda. Hoy no se puede cerrar una tarjeta que debe.
  - Se puede cerrar una tarjeta en $0 que tiene una compra fechada en el futuro.
- **Cuentas, bolsillos e importación:**
  - Se puede eliminar una cuenta en $0 que es destino de un traslado programado a futuro.
  - Editar un bolsillo admite un saldo inicial negativo (crearlo no).
  - Un traslado a un bolsillo que no existe (CSV propio importado en otro dispositivo) se puede confirmar desde Por revisar sin elegir el bolsillo.
- **Guardado y formularios:**
  - Si guardar falla (almacenamiento lleno), el registro manual no se deshace y reintentar lo duplica. Registro rápido sí lo deshace.
  - Dos pestañas que guardan en el mismo milisegundo pueden pasar la comprobación de revisión a la vez.
  - Una sincronización de fondo que termina mientras se llena un formulario de varios campos lo redibuja al salir del campo; se pierde lo escrito, no dinero.
- **Textos y ajustes:**
  - Cuando la caja limita "Puedes gastar hoy", la explicación nombra las salidas pero no las entradas esperadas antes de la fecha crítica.
  - "Otras deudas" no tiene el tipo "Préstamo".
  - Hay dos caminos para cuadrar el efectivo.
  - No se puede generar el reporte de un mes pasado a mano.
  - Respaldo y restauración están en dos secciones de Ajustes.

### Sexta ronda de auditoría (en curso)
Flujos de datos (agente de Claude): 5 hallazgos verificados y arreglados, 2 ALTO (los dos regresiones de la ronda 5) y 3 MEDIO:
- El pago visto en el extracto de la tarjeta solo se une con un débito que dice ser pago de tarjeta.
- Editar un fijo no copia el monto en las partes de su pendiente dividido.
- Los cobros se reparten entre los fijos uno a uno, y la ventana de 3 días cruza de mes.
- El correo del abono de un CDT cobrado se ofrece en Conciliar.

Funcionalidad (Astra): sin resultado. ChatGPT llegó a su límite de uso; hay que repetirla.

Pantallas y cifras (Neon): 10 hallazgos.
- Arreglados: el tope de cuotas con un ciclo ya pagado (ALTO, regresión) y el mínimo del mes cuando el extracto ya está pagado (MEDIO).
- Faltan por arreglar:
  - Regresiones de la decisión 26 (ALTO): `resumenMes` y `agregados` en `js/services/reportes.js` y la nota de 50/30/20 (`js/ui/panel.js:698`) no cortan el mes en curso en hoy.
  - Regresión del tope de la ronda 5 (ALTO): una deuda saldada este mes desaparece de Compromisos por mes, porque su cuota queda en 0 (`compromisosDeDeuda` y `js/ui/tarjetas.js:862`). Debe sumar lo pagado en el mes.
  - MEDIO: en la última cuota de un préstamo, `compromisosDeDeuda` topa al saldo sin el interés. Con `origen === 'prestamo'` no debe topar.
  - MEDIO: `filaDiferida` (`js/ui/tarjetas.js:464`) muestra el capital pendiente según los cortes al lado del saldo según "+1 cuota". Se contradicen.
  - MEDIO: `ritmoCategorias` (`js/domain/alertas.js:233`) no excluye los cobros de fijos (`t.fijoId`) de la extrapolación diaria.
  - BAJO (anotar): "Ahorro promedio" en Salud muestra "-300 %" en vez de "Déficit".

### Validación con extractos reales
La importación se probó en local con los extractos reales del usuario. Esos archivos y lo que se deriva de ellos no están en el repositorio ni en `tests/fixtures`. Resultados:
- Cada archivo se lee sin errores, con el banco detectado y las fechas dentro del periodo.
- Los cargos cuadran con el resumen del banco al peso. Los abonos difieren solo en las fracciones de peso de las filas de intereses que se explican abajo.
- Reimportar no agrega filas.

El extracto trimestral de ahorros de Bancolombia trae filas de intereses de fracciones de peso. Al redondear a pesos enteros quedan en 0 y no se importan; es el comportamiento esperado. Las fallas encontradas se corrigieron con pruebas sobre archivos sintéticos que imitan el formato.

## 5. Qué sigue

1. **Probar la importación con extractos reales de otros bancos** (Nu, Davivienda, Falabella, Bancolombia TC, Nequi): por ahora solo hay archivos sintéticos de ellos en `tests/fixtures/bancos-sinteticos/`.
2. **Publicar v8.1.0:** falta unir `integracion-v8.1` a `main` y, cuando se decida, hacer push.
3. **Limpiar** la carpeta `.claude/` (copias de trabajo de los agentes) y las ramas `worktree-agent-*` y `fix-*`.

## 6. Ramas

- `integracion-v8.1`: todo lo anterior unido (esta rama).
- Ronda 1: `worktree-agent-*` (13 ramas, ya unidas).
- Ronda 2: `fix-discreto`, `fix-busqueda`, `fix-presupuestos`, `fix-datos`, `fix-proyeccion`, `fix-importadores` (ya unidas).
- Ronda 3: `fix-importacion-integral`, `fix-causacion-integral`, `fix-cifras-unicas`, `fix-interfaz`, `fix-pruebas` (ya unidas).
