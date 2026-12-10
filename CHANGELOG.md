# Cambios

## 8.1.0
Las funciones nuevas de la v8.1 (ver `docs/ESTADO_v8.1.md`) y una sola fuente para cada cifra.

### Pendientes cerrados y auditoría (ronda 5)
- **Préstamos de Amortización** entran en Patrimonio, Carga de deuda, el simulador y el flujo de caja. "+1 cuota" registra el pago desde una cuenta: el interés es gasto y el capital baja la deuda.
- **Sin duplicados entre correo y extracto** en ningún orden. Un débito del extracto toma el tipo preciso (pago de tarjeta, retiro) cuando llega su correo.
- **Intereses:** el interés real del banco reemplaza al estimado de ese corte. Guardar dos veces el mismo extracto lo corrige, sin duplicar.
- **No se pierde dinero al borrar o cerrar:**
  - Bolsillos, metas, CDT y cuentas con saldo no se borran.
  - Una tarjeta que debe no se cierra.
  - Una deuda con abonos y saldo no se elimina.
  - En el historial, "eliminar" un movimiento del banco lo descarta.
- **Restaurar un respaldo** conserva lo sincronizado después (mensajes, movimientos, cuotas, cursor) y no revive lo descartado.
- **Cobrar un CDT vencido:** el capital vuelve a la cuenta y solo el rendimiento es ingreso.
- **Importar extractos:**
  - Filas de Excel sin celdas finales.
  - Archivos en Windows-1252.
  - "Abono" y "Retiro" se leen por su signo.
  - La cuota `k/N` se conserva.
  - Exportar y reimportar devuelve cada fila a su cuenta, tarjeta, bolsillo, deuda y plan de cuotas.
- **Correos de otros bancos:**
  - Fechas `AAAA-MM-DD`.
  - Las cuotas no se leen como fecha.
  - "Enseñar a la app" vale para cualquier banco.
- **Tarjetas:**
  - Un pago futuro no cubre el extracto aún.
  - Un abono parcial baja lo que falta del mínimo.
  - El saldo a favor suma al patrimonio.
- **Proyección y "Puedes gastar hoy":**
  - Ingreso fijo y nómina detectada se cuentan una vez.
  - Los traslados a bolsillos no son pagos.
  - Las suscripciones canceladas dejan de proyectarse.
  - La caja se reparte en 30 días.
  - En Compromisos por mes, las cuotas caen en su mes de pago.
- **Formularios:**
  - Editar un gasto permite elegir cuenta o tarjeta.
  - Unificar una categoría mueve también presupuesto, fijos y plantillas.
  - Las validaciones dicen qué falta.
  - "Revisar" abre Pendientes.
- **Inicio:** el titular habla del cierre estimado, igual que la proyección del mes.
- **Segunda ronda de auditoría:**
  - Extractos solapados no se importan dos veces.
  - Lotes mixtos de tarjeta y cuenta se piden por separado.
  - Aviso de hojas extra en XLSX.
  - `traslado_id` en el CSV.
  - Dos pestañas no se pisan.
  - Doble toque y guardado fallido no duplican.
  - El registro rápido no confunde los últimos 4 dígitos con el monto.
  - Los atajos conservan las cuotas.
  - Fijos por medio de pago.
  - Validaciones de extracto, tasas y cierre de tarjeta.
  - Restaurar trae las cuentas de lo sincronizado.
- **Tercera ronda de auditoría:**
  - Deduplicación por tarjeta y por tipo.
  - Intereses del extracto de tarjeta.
  - CDT con rendimiento ligado al cobro.
  - Pagos programados en la proyección.
  - Quincenas frente a fijos.
  - Compromisos de deudas sin pasar del saldo.
  - Deudas saldadas archivadas.
  - Restaurar sin duplicar contra el extracto.
- **Cuarta ronda de auditoría:**
  - Extractos de tarjeta solo a tarjetas.
  - Abonos a deuda reconocidos en el extracto.
  - Fijos uno a uno con su cobro.
  - Préstamos archivados.
  - Conflicto entre pestañas visible.
  - Dictado de montos compuestos.
- **Quinta ronda de auditoría:**
  - Cuotas de préstamo y abonos reconocidos en correo y extracto.
  - Traslados a mano con correo de cada lado.
  - Cobro de CDT reconocido en el extracto.
  - Fijos pagados con otro texto.
  - Tarjetas pagadas sin cuotas fantasma.
  - Compromisos por mes iguales a Próximos pagos.
  - Mes en curso hasta hoy en todas las pantallas.
  - Cuotas vencidas de deudas siguen por pagar.
- Decisiones de producto en `docs/DECISIONES.md`.

### Inicio responde "¿cuánto puedo gastar hoy?"
- **La portada muestra "Puedes gastar hoy"** como cifra principal; el disponible (cuentas, efectivo y bolsillos) queda debajo.
- **Una sola fuente, `cuantoPuedoGastar`** (`js/domain/gastoHoy.js`): el menor entre el **plan** (presupuestos o ingreso promedio menos la meta de ahorro, lo gastado y los cobros fijos y recurrentes que faltan este mes) y la **caja** (lo que puedes gastar cada día de los próximos 30 sin quedar en negativo, con los mismos eventos del flujo de caja). Nunca es negativo.
- **Avisa cuándo el número puede ser menor de lo real**: movimientos por revisar (la misma cuenta del botón "Revisar"), efectivo sin rastrear, más de 7 días sin registros o sin cuentas.

### Mismos números en todas las pantallas
- **Lo programado a futuro ya no cuenta hoy**: la portada, Cuentas, Bolsillos, metas y salud financiera se cortan en hoy; un movimiento con fecha futura entra al flujo de caja en su fecha (antes lo sumaba dos veces).
- **"Próximos pagos" sale del flujo de caja**: los mismos eventos y montos. El flujo de caja ahora incluye los CDT que vencen y el cobro recurrente de este mes que aún no llega; Próximos pagos ya no repite suscripciones o fijos cargados a una tarjeta (están en su pago).
- **Deudas: "Flujo de caja" pasa a llamarse "Compromisos por mes"**, con el mismo ingreso promedio que Inicio, los cobros fijos de la app y las cuotas contadas desde las facturadas.
- **Editar el monto o la fecha de una compra a cuotas** recalcula los intereses que ya se causaron.
- **"Puedes gastar hoy" y el cierre estimado de "Este mes"** usan el mismo ingreso esperado y los mismos cobros fijos pendientes (también los cargados a tarjeta).
- **"Por revisar"** cuenta lo mismo en el botón, la insignia y el aviso; **"Debes hoy"** de tarjetas se corta en hoy como el patrimonio; el reporte local usa tu meta de ahorro y el disponible de la portada.

### Datos sin pérdidas ni duplicados
- **Un cobro fijo que llega por correo o extracto** (aunque cambie el monto) reemplaza al fijo programado: no se cuenta dos veces ni queda un pendiente para confirmar.
- **Un recurrente que ya es un cobro fijo** no se repite en la lista de cobros fijos (mismo criterio que el flujo de caja).
- **Exportar e importar el CSV de movimientos** conserva etiquetas, la marca de cuota y la hora.
- **Normalizar un comercio dos veces da lo mismo** ("X SA SAS" → "X"): reglas y recurrentes cruzan siempre.
- **Editar una regla aprendida** ofrece pasar los movimientos que ya tenía a la categoría nueva.

### Sin secciones ni nombres repetidos
- La portada ya no repite ingresos y gastos de "Este mes"; Patrimonio no repite totales de una sola línea ni el uso de tarjetas de Salud financiera.
- Ahorro ya no repite el plan de cada meta en una sección aparte: el resumen va en el encabezado de "Metas de ahorro", el mismo nombre que en Inicio.
- Modo discreto: tampoco muestra montos en avisos, etiquetas accesibles ni títulos de gráficos, y se aplica al momento desde Ajustes.

## 7.2.5
Unificación de cobros fijos y suscripciones sin duplicados ni botones sueltos.
- **Sección única `Cobros fijos y suscripciones`** en **Más → Planear**: combina en una sola lista los cobros programados y los detectados automáticamente (sin duplicar los ya ajustados).
- **Filas desplegables coherentes**: cada cobro usa `<details class="fila">` (solo muestra título, día/categoría y monto; al tocar se despliegan **Editar**, **Pausar/Reanudar**, **Eliminar** o **Editar día y monto**).

## 7.2.4
Mejora táctil móvil y corrección rápida de suscripciones detectadas.
- **Sin menú web al tocar textos**: desactivada la selección accidental (`user-select: none`, `-webkit-touch-callout: none`) en etiquetas de la app para evitar "Tocar para buscar by Google", manteniendo selección en campos de entrada.
- **Ajuste directo de cobros recurrentes**: botón para corregir día de cobro y monto desde el historial detectado hacia **Gastos fijos programados**.

## 7.2.3
Nueva pestaña **Análisis** en la barra inferior.
- **Pestaña Análisis** (entre **Ahorro** y **Más**): desglose por mes o **Todo el historial**, conmutador Gastos/Ingresos, barras porcentuales por etiqueta y detalle de pagos al tocar cada categoría.
- **Edición / unificación de etiquetas en lote**: permite corregir nombres mal codificados o unificar categorías en todos los movimientos del historial de una sola vez.

## 7.2.2
Filtros avanzados en **Movs → Historial**.
- **Botón `Todo`** junto al selector de mes y **selector de categoría** en Historial para consultar acumulados históricos por comercio o categoría (p. ej. pagos totales a una entidad).

## 7.2.1
Gestión rápida de tandas grandes en Pendientes y exportación directa.
- **Botón `Aceptar todos (N)`** en **Movs → Pendientes** con selector de cuenta por defecto para confirmar cientos de mensajes pendientes en un toque sin memorizar reglas por persona.
- **Botón `Descargar movimientos CSV`** en **Más → Exportar** y **`Vaciar movimientos (empezar de 0)`** en **Más → Diagnóstico** (conservando cuentas, tarjetas, script, token y PIN).

## 7.2.0
Importador CSV avanzado, mejor clasificación de transferencias/QR, cuadre de saldos, cobertura anual y captura histórica en Gmail.

### Importador de extractos (Excel `.xlsx` y CSV) y bancos
- **Lectura nativa de extractos Excel (`.xlsx`)** sin dependencias externas (como los extractos trimestrales de Bancolombia con fechas `D/MM` resueltas por rango `DESDE`/`HASTA` y columna `DCTO.`).
- **Plantilla CSV descargable** con formato propio y **carga de múltiples extractos a la vez** (`.xlsx` o `.csv`, por ejemplo varios extractos trimestrales en una sola tanda).
- **Cruce inteligente sin duplicar** contra movimientos ya importados de Gmail: empareja por referencias (`REF`, `CUS`, `AUT`, `DCTO.`) y ventanas de compensación de ±2–3 días, enriquece las referencias del movimiento existente y permite seleccionar fila por fila qué importar.
- **Banco de Bogotá** agregado al registro de parsers y al filtro de remitentes de `Code.gs`.

### Clasificación, saldos y cobertura
- **Clasificación cómoda de transferencias y QR** (p. ej. Nequi a personas): selector desplegable de categorías con opción **"Otra categoría (escribir…)"**, campo **"¿Qué fue?"** para describir el movimiento y opción para no memorizar reglas por nombre de persona.
- **Cuadrar saldo actual** de cualquier cuenta: permite ajustar el saldo inicial sin distorsionar el mes actual o registrar un movimiento de ajuste explícito.
- **Cobertura anual**: muestra qué meses tienen datos, qué fuentes los alimentan y detecta huecos de fechas sin registros.

### Captura histórica automática en Gmail (`Code.gs`)
- Nuevas funciones en Apps Script para importar correos antiguos sin superar el límite de ejecución:
  - `importarHistorialAnioActual()`, `importarDesdeOctubre()` e `iniciarImportacionHistorica(desde, hasta)` (paginado por ventanas mensuales, escritura en lote y disparador automático cada 5 minutos).
  - `estadoImportacionHistorica()` y `detenerImportacionHistorica()` para consultar el progreso o cancelar el proceso.
  - `actualizarConsultaTodosLosBancos()` para actualizar `CONSULTA_GMAIL` en instalaciones existentes e incluir todos los bancos soportados.

## 7.1.0
Pulido visual, bandeja por lotes en Pendientes, modales accesibles y endurecimiento de seguridad.

### Diseño y usabilidad
- **Pulido visual (Impeccable)** conservando la paleta verde bosque, crema y modo oscuro, con mejor jerarquía, contraste y espaciado.
- **Bandeja por lotes en Pendientes**: botones **"Confirmar N listos"** y **"Descartar visibles"**, además de edición directa del monto antes de confirmar.
- **Modales accesibles**: cierre con tecla `Escape` y restauración/manejo correcto del foco.
- **Gastos fijos en Próximos pagos**: los compromisos fijos programados se muestran junto a tarjetas, deudas y CDT en los próximos 30 días.
- **Montos dictados en palabras** en la entrada rápida (p. ej. "veinte mil", "cincuenta mil").

### Seguridad y correcciones
- **`prepararRestauracion`**: restaurar una copia ahora conserva el PIN, la biometría configurada y la conexión de ingesta del dispositivo.
- **Hardening**: escapes reforzados en plantillas de `js/app.js`, protección contra inyección de fórmulas en exportes CSV y en Google Sheets (`literalHoja_` y formato texto plano), y lista de caché actualizada en `service-worker.js`.
- **Deshacer sin pérdida**: deshacer un borrado ya no sobrescribe movimientos registrados posteriormente.

## 7.0.0
Esquema v4: biometría nativa, seguridad reforzada, entrada rápida, gastos fijos, importador CSV, más bancos colombianos y respaldo cifrado en Google Drive.

### Seguridad y acceso
- **Biometría nativa (WebAuthn)**: desbloqueo con Huella dactilar, Face ID o Windows Hello con verificación de usuario y reto criptográfico.
- **PIN y bloqueo reforzados**: derivación PBKDF2-SHA256 con 310.000 iteraciones, comparación en tiempo constante, espera progresiva tras intentos fallidos, auto-bloqueo por inactividad y al cambiar de app con protección de miniatura del sistema (`body.bloqueado`).
- **Respaldo cifrado extremo a extremo en Google Drive** vía `Code.gs` (`backup_save`, `backup_load`, `backup_info`): cifrado AES-256-GCM en el navegador (`finanzas-cifrado-v1`); el script nunca ve la clave ni los datos en claro y conserva copia de la versión anterior.

### Registro, fijos e importación
- **Entrada rápida en 1 línea**, **plantillas de 1 toque** y herramienta de **cuadre de efectivo**.
- **Gastos fijos programados** con migración automática del esquema a versión 4.
- **Importador CSV** para cargar extractos bancarios directamente en la app.
- **Más bancos colombianos**: soporte en parsers y en `Code.gs` para **Nequi, Daviplata, Davivienda, Nu y Lulo Bank**, además de Bancolombia.

## 6.0.1
- **Icono nuevo** en los verdes de la app (el anterior era morado sobre negro). Incluye versión
  adaptable (`maskable`) para que Android lo recorte sin borde blanco. El celular puede tardar en
  cambiarlo; si no cambia, desinstala la app y vuelve a instalarla desde el navegador.
- **Portada más limpia**: se quitan la racha de días y el contador de metas.
- **Nombres completos al abrir una fila**: cuentas, bolsillos y movimientos con nombres largos ya no
  quedan cortados con "…" cuando la fila está abierta; los próximos pagos muestran el nombre entero.
- **Accesibilidad**: el texto secundario sobre el verde de la portada y de las tarjetas sube de
  contraste (4,3:1 → 4,9:1) y los interruptores de Ajustes tienen 48 px de alto para el dedo.
- Pruebas: `test:vivo` buscaba "Puedes gastar hoy" y el aviso de efectivo en el panel anterior.

## 6.0.0
Rediseño completo, análisis financiero nuevo y la ingesta queda solo por correo.

### Diseño
- **Identidad nueva**: verde como marca y como "dinero que entra"; el gasto normal va en el color del
  texto con su signo y el rojo queda solo para lo que pide actuar (déficit, límites, pagos vencidos).
- **Tema claro y oscuro**, automático según el celular o elegido en Más > Preferencias. Todos los
  pares de texto y fondo cumplen contraste AA en ambos.
- **Tipografía propia (Manrope) servida desde la app**: funciona sin conexión y la app ya no pide
  nada a Google Fonts. La CSP queda más estricta (`style-src` y `font-src` solo `'self'`).
- **Iconos de línea propios** en lugar de símbolos y emojis, que cambiaban de un celular a otro.
- **Inicio reordenado por utilidad**: disponible hoy → cuánto puedes gastar hoy → próximos pagos →
  el mes (con cierre estimado) → salud financiera con puntaje → patrimonio con su evolución.
- **Filas que se abren**: cuentas, bolsillos y movimientos muestran lo esencial y, al tocarlas, sus
  acciones. El historial se agrupa por día, con buscador y filtros (ingresos, gastos, traslados).
- **Escritorio**: desde 1000 px la barra inferior pasa a un riel lateral.
- Ojo en la portada para activar el modo discreto sin entrar a Ajustes.

### Finanzas
- **Cierre estimado del mes**: proyecta el gasto separando los cobros fijos que aún no llegan del
  gasto variable (al ritmo actual, mezclado con tu promedio en los primeros días), y dice cuánto
  ahorrarías frente a tu meta.
- **Cada categoría frente a su promedio** de los últimos meses, con su parte del gasto del mes.
- **Próximos pagos (30 días)**: mínimos de tarjetas, cobros recurrentes con su día habitual, cuotas
  de otras deudas y CDT que vencen.
- **Meta de ahorro configurable** (5 % a 80 %; 20 % por defecto): define "puedes gastar hoy", el
  anillo de la portada y la calificación de la tasa de ahorro.
- **Puntaje de salud financiera** de 0 a 100 a partir de los indicadores con datos.
- **Evolución del patrimonio neto** de los últimos 6 meses y composición de los activos.
- **Abonos a otras deudas**: cada pago se separa en capital (baja la deuda, no es gasto) e intereses
  (gasto del mes). Antes el saldo de un préstamo no bajaba nunca.
- **Traslados entre cuentas propias** desde Registrar (p. ej. banco → Nequi o efectivo): no cuentan
  como ingreso ni gasto.
- Ingresos y gastos de los últimos 6 meses lado a lado, en vez de una sola línea de balance.
- Eliminar una meta o un CDT ahora pide confirmación; al editar un movimiento se puede corregir el
  comercio.

### Eliminado
- **Toda la ingesta por SMS**: el parser, la entrada `POST` del script y del mock, la guía de
  MacroDroid/Tasker/Atajos y sus pruebas. Los correos de Gmail y el pegado manual siguen igual.
  La migración a esquema 3 convierte lo que hubiera entrado por SMS en importación manual.
- Atajos del manifiesto que apuntaban a anclas inexistentes.

### Para publicar
- El script de Apps Script publicado sigue aceptando la entrada vieja hasta que se actualice
  (`clasp push` + nueva versión de la implementación). La app funciona igual con ambos.

## 5.3.6
Verificación definitiva: 40 rondas (R1–R40) en dos pasadas completas limpias.

### Corregido
- **Modo discreto dejaba cifras a la vista**: saldo total del encabezado, ingresos y gastos del mes,
  "Puedes gastar hoy", consejos de salud financiera, avisos de tarjetas, botón "Mínimo $…", deudas,
  comparador, recurrentes y reportes. Ahora ninguna cifra de dinero queda legible en ninguna pestaña.
- **El bloqueo con PIN era translúcido** (72 % con desenfoque leve): con el celular bloqueado se
  podían adivinar cifras detrás. Ahora es opaco.

### Pruebas
- Humo: modo discreto sin cifras visibles en las 5 pestañas y bloqueo con PIN opaco (falla sin el arreglo).

### Verificado sin hallazgos (rondas nuevas R15–R40)
- Asociación con varias cuentas y dígitos de débito, nómina por tipo de cuenta, dígitos desconocidos
  a revisión; transferencias propias; deduplicación SMS/correo; presupuestos y recurrentes; flujo de
  caja; confirmación automática y umbral; rechazos; avances; cuota de manejo, intereses y 4x1000;
  compras a cuotas; idempotencia por mensaje.
- Edición de gastos con tarjeta; restauración del respaldo v4; errores de sincronización (token,
  servidor caído, sin conexión); lote de 250 mensajes con confirmaciones de máximo 100; insignia de
  pendientes; tableta y escritorio; "Para empezar" oculto; recordatorio diario; avisos de CDT a 5/15/30
  días; plan de metas; flujo de caja; copia sin secretos; pendientes fuera del gasto.

## 5.3.5
Tercera verificación iterativa (enseñar, conciliar, ahorro, seguridad y exportes).

### Corregido
- **"Enseñar a la app" tomaba la sigla PSE como comercio.** En "pago PSE por $X a ETB COLOMBIA" el
  movimiento quedaba con comercio "PSE" y la regla aprendida solo servía para ETB: el siguiente pago
  PSE a otro comercio no se reconocía. Ahora se elige el nombre que sigue a "a/en/para/de/con" y se
  descartan siglas (PSE, QR, ACH…); también nombres pegados como "DLO*Didi".
- **Duplicar un movimiento del banco heredaba su fuente.** La copia quedaba marcada como llegada por
  SMS/correo y el mensaje real de ese nuevo gasto no se conciliaba con ella: se contaba dos veces.
  Ahora la copia es un registro manual limpio y el mensaje se ofrece para conciliar.
- **Inyección de HTML** en el formulario y la tarjeta de metas (nombres de bolsillos y CDT sin escapar)
  y en atributos con ids de un respaldo importado. La CSP ya impedía ejecutar scripts; ahora tampoco
  entra marcado.
- **Exporte de Power BI sin cuenta destino**: los retiros (banco → efectivo) no permitían reconstruir el
  saldo del efectivo. Nueva columna `movimientos.cuenta_destino_id` y guía de saldos en
  `docs/EXPORT_POWERBI.md`.

### Pruebas
- Humo: duplicar crea copia manual que se concilia; nombres e ids con HTML se muestran como texto.
- Unidad: elección de comercio al enseñar; cuenta destino en el exporte.

### Verificado sin hallazgos
- Conciliación ("Es el mismo" deja un movimiento y descuenta una vez), dividir (y su error por exceso),
  bolsillos/metas/CDT con doble contabilidad, editar, borrar con deshacer, borrar un abono (ambos lados),
  sin IndexedDB (respaldo en localStorage), datos corruptos (aviso claro, nunca se sobrescriben),
  reporte mensual y prompt sin datos personales, CSV con BOM.

## 5.3.4
Segunda verificación iterativa completa (actualización del celular, tarjetas, fechas y accesibilidad).

### Corregido
- **Pagar la tarjeta de crédito se contaba como gasto.** Un mensaje "Pagaste $X a tu T.Cred / VISA /
  MASTERCARD … desde tu producto" coincidía con *pago de servicio* (confianza 0,95) y se confirmaba
  solo como gasto, contando dos veces lo ya gastado con la tarjeta. Ahora es *pago de tarjeta* y pasa
  por revisión; los servicios con nombres parecidos ("VISAJES…") siguen siendo servicios.
- **Ciclo de tarjeta no quedaba pagado** si el pago llegaba por mensaje del banco o si el extracto se
  registraba después del pago: pasada la fecha límite habría aparecido la alerta urgente "venció el
  pago sin cubrir el mínimo". El estado se recalcula en cada guardado y es reversible si se borra el pago.
- **Celular en otra zona horaria** (p. ej. de viaje en Punta Cana, o Android en UTC): cerca de la
  medianoche el inicio, el historial y el registro usaban otro día o mes que el panel. Toda la app usa
  ahora el día de Bogotá, como los mensajes del banco.
- **Contraste**: verde de ingresos (#14AD14) y rojo de gastos (#EB6E6E) pasan WCAG AA (≥ 4,5:1) sobre
  todos los fondos; antes quedaban en 4,49 y 4,15.
- **Cifras partidas en dos líneas** ("$3.200.0" / "00") en el resumen del mes, y "Usado/Disponible/
  Cupo" de la tarjeta a 320 px: una cifra de dinero nunca se parte; bajo 390 px las cifras de la
  tarjeta pasan a filas tipo extracto y el resumen reacomoda sus casillas.
- Presupuestos: el monto "$416.500 de $450.000" va debajo de la barra, siempre en una línea.
- Reportes: "Octubre de 2026" en vez de "Octubre De 2026".
- Campos sin nombre accesible: fecha del movimiento, mes del historial, cuenta y monto de abonos y la
  hora del recordatorio.

### Pruebas
- Humo: celular en Punta Cana y en UTC usa el día de Bogotá en todas las pantallas.
- Humo: ninguna cifra de dinero se recorta ni se parte en dos líneas (320/360/390 px).
- Unidad: ciclos recalculados en ambos sentidos; pagos de tarjeta nunca como servicio.

### Verificado sin hallazgos
- Actualización real del celular: 5.3.2 instalada con datos de antes de 5.2 → aviso "Hay una versión
  nueva" → actualizar → sin pérdida de datos, caché nueva y funcionando sin conexión.

## 5.3.3
Resultado de una verificación iterativa completa (pantallas, flujos, mensajes, cifras y rendimiento).

### Corregido
- **Cifras de dinero recortadas con "…"** en Patrimonio (p. ej. "$19.225.1…") en celulares de 320
  y 360 px: el tamaño se ajusta al ancho y, bajo 360 px, los indicadores pasan a una columna.
- **Resumen del mes desbordaba Inicio** (24 px a 390, 54 a 360 y 94 a 320) con montos de 7 dígitos.
- El paso "Agrega tu cuenta y sus últimos 4 dígitos" de *Para empezar* desbordaba a 320 px.
- En revisión, el comercio se ve en hasta dos líneas en vez de cortarse en una.
- Botones de editar, duplicar y borrar pasan de 32 a 40 px de alto (más fáciles de tocar), con
  relleno lateral mínimo para no quitarle espacio al comercio ni al nombre de la cuenta.
- En revisión, el campo Categoría se oculta para transferencias propias y pagos de tarjeta, que no
  son gasto (antes mostraba "Alimentación" de ejemplo en un retiro).
- Dos cifras distintas se llamaban "Tasa de ahorro": ahora son **"Ahorro del mes"** (rueda y
  panel) y **"Ahorro promedio (3 meses)"** (salud financiera).

### Pruebas
- Prueba de humo nueva con 6 meses de datos realistas en 320, 360 y 390 px: falla si algo
  desborda o si una cifra de dinero queda recortada (`tests/fixtures/datos-reales.mjs`).

### Verificado sin hallazgos
- Sincronización desde el navegador con el script nuevo (token nunca en la URL) y con el anterior;
  SMS + correo del mismo retiro = un solo movimiento.
- Revisión, aprendizaje de dígitos, edición de cuenta, modo discreto, exportes, respaldo cifrado
  de ida y vuelta, clave equivocada y PIN.
- 29 variantes de mensajes (formatos, rechazos, publicidad, claves dinámicas, mensajes personales)
  y el enmascarado de `Code.gs` antes del parser.
- Cada cifra en pantalla coincide con el cálculo del dominio; con 15.059 movimientos la app carga
  en 1,8 s y cambia de pestaña en menos de 0,3 s.

## 5.3.2
### Corregido
- Al confirmar a mano una compra con una tarjeta de crédito no registrada eligiendo una cuenta de
  ahorros, la cuenta "aprendía" los dígitos de la tarjeta de crédito como si fueran de la débito.
  Ahora solo se aprenden dígitos de mensajes de cuenta o débito (`tipoMensaje` en el movimiento).

## 5.3.1
### Corregido
- El aviso de "efectivo sin rastrear" no partía líneas y desbordaba la pantalla de Inicio 688 px
  hacia la derecha. Encontrado al verificar la 5.3.0 publicada.

### Nuevo
- `npm run test:vivo`: verificación de punta a punta contra la app publicada (o `VIVO_URL`), con
  los mensajes reales de Bancolombia, en un perfil temporal de Chrome.

## 5.3.0
### Nuevo
- **Salud financiera** en Inicio (`js/domain/salud.js`): fondo de emergencia (meses de gastos
  cubiertos por cuentas, efectivo y bolsillos), tasa de ahorro promedio, uso de tarjetas y carga
  de deuda (pagos mínimos frente al ingreso). Cada indicador trae su meta, un estado
  (Bien / Atención / Actúa) y qué hacer con cifras concretas. Usa promedios de los últimos 3
  meses cerrados para que un mes a medias no distorsione.
- **"Puedes gastar hoy"**: lo que queda de tus presupuestos (o, sin presupuestos, del 80 % de tu
  ingreso promedio) dividido entre los días que faltan del mes.

## 5.2.0
### Nuevo
- Retiros en cajero con el formato real de Bancolombia ("Retiraste $X en CAJERO de tu T.Deb **1234 el …"),
  que antes llegaba a "No reconocidos". Patrón `retiro_cajero_verificado`, confianza 0.95.
- Cada cuenta acepta los últimos 4 de la **tarjeta débito** además de los de la cuenta: compras y
  retiros traen los de la T.Deb, y transferencias y pagos los de la cuenta. Al confirmar a mano un
  mensaje con dígitos desconocidos, la cuenta los aprende.
- Aviso de **efectivo sin rastrear** en el panel: lo retirado en el mes frente a lo registrado como
  gasto en efectivo. Un retiro no es gasto, así que sin este aviso la tasa de ahorro se veía inflada.
- El CDT muestra rendimiento bruto, retención en la fuente (4 %) y el **neto** que llega a la cuenta.

### Corregido
- Compras con el formato "Compraste $X con tu tarjeta … en COMERCIO" guardaban "CON" como comercio,
  lo que dañaba la categorización. Las pruebas de fixtures ahora verifican el comercio.
- En revisión ya no se puede confirmar una transferencia sin cuenta de destino (el dinero salía de la
  cuenta sin llegar a ninguna parte) ni con origen igual al destino.
- La rueda de inicio decía "0 %" de ahorro mientras el panel decía "-420 %": ambas usan ahora el
  mismo texto, y un déficit mayor al 100 % se muestra como "Déficit".
- `db.js`: si IndexedDB fallaba y localStorage no, la siguiente carga leía la versión vieja.
- Subpestañas de revisión en cuadrícula 2×2 ("Importar" quedaba oculta en 390 px) y textos de
  formulario que se cortaban.
- `VERSION_APP` decía 5.0.1 con la app en 5.1.0.

### Cambiado
- Los parsers (`js/parsers/**`) entran en el umbral de cobertura de `npm run check`.
- **Token fuera de la URL:** `ping`, `pending` y `ack` viajan por POST con el token en el cuerpo
  (`text/plain`, sin preflight). Con un `Code.gs` anterior, la app detecta el `bad_request` y usa
  GET, así que sigue funcionando hasta que se actualice el script (ver `docs/GUIA_INGESTA.md`, 6b).
- **La hoja de ingesta ya no crece sin límite:** la purga diaria elimina las filas importadas con
  más de 90 días (`DIAS_ARCHIVO`). El cursor pasa a ser el número del último `rowId`, que coincide
  con el valor anterior y no se corre al archivar; los `rowId` salen de la propiedad `ULTIMO_ROW`.
- Pruebas de `Code.gs` con dobles de las APIs de Apps Script (`tests/integration/apps_script.test.js`).

## 5.1.0
### Nuevo
- Combobox táctil (`js/ui/combobox.js`) para categoría y comercio en iOS Safari, que no muestra
  sugerencias de `<datalist>`. Solo se activa en iOS; en el resto de navegadores sigue igual.
- Licencia MIT (`LICENSE`).

### Cambiado
- `style-src` de la CSP ya no incluye `'unsafe-inline'`: todos los estilos dinámicos pasan por
  CSSOM (`el.style.setProperty`) y los estilos fijos que antes iban como atributo `style=""` ahora
  son clases en `css/componentes.css`.
- README reordenado: la propuesta de valor y el espacio para capturas quedan antes de las
  instrucciones de instalación; las notas de la migración v4 → v5 se movieron al final.

### Corregido
- Se quitó del repositorio (público) el correo de una cuenta de prueba que había quedado
  documentado en `docs/RESUMEN_FINAL.md`.

## 5.0.1
### Cambiado
- Nueva paleta de color: violeta como acento de marca (antes verde lima), verde reservado para ingresos/estados positivos, rojo para gastos/peligro, ámbar para precaución. Los mensajes puramente informativos (antes azules) pasan al acento violeta en vez de compartir color con los ingresos.
- Los colores por categoría de gasto y el gráfico avalancha/bola de nieve ahora usan un conjunto fijo de tonos validados por contraste y daltonismo, en vez de un tono aleatorio por texto.
- Ícono de la app (`icons/icon-192.png`, `icons/icon-512.png`) regenerado en violeta para combinar con la nueva paleta; mismo motivo de barras ascendentes y resplandor neón.

## 5.0.0
### Nuevo
- Ingesta de Bancolombia por Gmail y SMS, con script de Apps Script, deduplicación, revisión, conciliación y pegado manual.
- Tarjetas de crédito, compras a cuotas, deudas, simulador avalancha y bola de nieve, flujo de caja y comparador con CDT.
- Panel de patrimonio, presupuesto por categoría, detección de recurrentes y exportación para Power BI.
- PIN, modo discreto, copias cifradas, diagnóstico y navegación inferior.

### Cambiado
- Montos en enteros (migración automática con respaldo previo).
- Código separado en módulos, con CSP y sin scripts en línea.
- El prompt de reportes solo incluye agregados.
- Actualización controlada de la app.

### Corregido
- Nombres sin escapar en varias pantallas.
- La importación de copias ahora valida el archivo y migra su formato.
- Errores de guardado que antes se perdían sin aviso.
