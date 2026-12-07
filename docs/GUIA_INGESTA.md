# Guía: conectar los correos del banco

## 1. Qué hace esto
Cada correo de alerta bancaria (Bancolombia, Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá) se convierte en un movimiento dentro de la app. Tu cuenta de Google guarda el mensaje en una hoja privada, y la app lo pide cuando la abres. Si además activas el respaldo en la nube, el mismo script guarda una copia cifrada extremo a extremo en tu Google Drive. Los mensajes pasan por tu Google y por tu celular, y por ningún otro servicio. La app solo lee correos: no usa mensajes de texto.

## 2. Poner la URL y el token en la app
1. En el computador donde se instaló, abre `finanzas/.local/ingesta.env`. Ahí están `INGESTA_URL` e `INGESTA_TOKEN`.
2. Pásalos al celular por un medio privado, como un gestor de contraseñas. El token es una clave: evita enviarlo por chats o correo. Si se filtró, cámbialo (paso 4).
3. En la app, entra a **Más > Ingesta automática**. Pega la URL y el token, sin espacios al inicio ni al final.
4. Pulsa **Probar conexión y activar**. Debe decir "Conectado".
5. En **Ahorro**, edita tus cuentas y escribe sus **últimos 4 dígitos** (y los de la tarjeta débito si aplica). Sin eso, los movimientos quedan por revisar si tienes varias cuentas.

## 3. Si los correos llegan a otro Gmail
El script solo lee el Gmail donde se instaló. Para traer los de otra cuenta, en la cuenta que los recibe:
1. Abre Gmail en un computador: **⚙ > Ver todos los ajustes > Reenvío y correo POP/IMAP**, y agrega la dirección de destino. Confírmala con el código que llega.
2. Crea un filtro con el remitente de las alertas de tu banco (cópialo de uno de los correos) y marca **Reenviar a** esa dirección.

El script verifica que el remitente coincida con alguno de los bancos soportados (`REMITENTE_VALIDO`, personalizable con la propiedad `REMITENTE_REGEX` en `Code.gs`). Si reenviar cambia el remitente, los correos se ignorarían: revisa que lleguen a "Por revisar".

## 4. Cambiar el token
1. Entra a [script.google.com](https://script.google.com) y abre *Finanzas Tracker - Ingesta*.
2. Ejecuta `rotarToken`. El registro de abajo muestra el token nuevo.
3. Actualízalo en la app. El anterior deja de funcionar de inmediato.

## 5. Actualizar el script
Desde la 5.2 el token viaja dentro de la petición y no en la URL, y las filas viejas de la hoja se archivan solas. Desde la 6.0 el script ya no recibe mensajes enviados desde el celular: solo lee Gmail. Desde la 7.0 soporta más bancos colombianos y respaldo cifrado en Google Drive, y desde la 7.2 añade Banco de Bogotá y la captura histórica por fechas. Para dejarlo al día:
1. Abre el proyecto de Apps Script y reemplaza el contenido de `Code.gs` por el del repositorio (`integraciones/apps_script/Code.gs`).
2. **Implementar → Gestionar implementaciones → ✎ (editar) → Versión: Nueva versión → Implementar.**
   Editar la implementación existente conserva la misma URL; crear una nueva cambiaría la URL.
3. Si actualizas desde una versión anterior a 7.0 y vas a usar el **respaldo en Google Drive**, ejecuta `instalar()` una vez desde el editor para aceptar el permiso nuevo de Drive (no duplica la hoja ni cambia el token).
4. **Activar todos los bancos en una instalación existente:** por seguridad, actualizar `Code.gs` conserva la consulta anterior guardada en la propiedad `CONSULTA_GMAIL` (que en instalaciones previas solo buscaba Bancolombia). Para incluir Bancolombia, Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá, selecciona **`actualizarConsultaTodosLosBancos`** en la barra superior del editor de Apps Script y pulsa **Ejecutar** una sola vez.

## 6. Importar correos antiguos (todo el año o desde una fecha)
La captura habitual (`capturarGmail`) solo revisa los últimos 7 días. Para traer correos históricos sin golpear el límite de tiempo de Apps Script, `Code.gs` incluye un importador automático paginado por ventanas mensuales que escribe en lote, evita duplicados por `messageId` y se reanuda solo cada 5 minutos hasta terminar.

1. Abre tu proyecto en [script.google.com](https://script.google.com) (con `Code.gs` actualizado a 7.2.0 o superior).
2. Si tu instalación es antigua, ejecuta antes **`actualizarConsultaTodosLosBancos`** (paso 5.4) para que la búsqueda cubra todos tus bancos.
3. En el menú desplegable de funciones del editor, elige la que corresponda y pulsa **Ejecutar**:
   - **`importarHistorialAnioActual`**: importa los correos bancarios desde el 1 de enero del año actual hasta hoy.
   - **`importarDesdeOctubre`**: importa desde el 1 de octubre hasta hoy.
   - **Rango personalizado**: llama a `iniciarImportacionHistorica(desde, hasta)` con fechas `YYYY-MM-DD` (por ejemplo, creando una línea temporal o ejecutando `iniciarImportacionHistorica('2026-01-01', '2026-06-30')`).
4. El script procesa la primera ventana mensual de inmediato y programa un disparador temporal cada 5 minutos para las siguientes ventanas. Cuando termina el rango completo, elimina ese disparador automáticamente.
5. Para ver cómo va o detenerlo antes de que acabe:
   - Ejecuta **`estadoImportacionHistorica`** para ver en el registro de ejecución qué ventana está procesando y cuántos correos lleva agregados.
   - Ejecuta **`detenerImportacionHistorica`** si quieres cancelar la captura histórica y eliminar el disparador temporal.
6. Abre la app y pulsa **Sincronizar** en **Más > Ingesta automática**. La app descarga los mensajes en lotes de hasta 100 por consulta hasta quedar al día; si luego subes extractos CSV de las mismas fechas, el importador CSV cruza referencias y fechas para no duplicar.

## 7. Problemas comunes
- **"Token incorrecto":** se copió mal o se rotó.
- **"El script respondió una página":** esa no es la URL del despliegue. Debe terminar en `/exec` y el despliegue debe permitir acceso a "Cualquier usuario".
- **No llegan los correos de otros bancos:** actualiza `Code.gs` y ejecuta `actualizarConsultaTodosLosBancos()` (paso 5.4).
- **No llegan los correos:** el script normal revisa cada 10 minutos y solo mensajes de los últimos 7 días con remitente del banco. Revisa también que estén en esa cuenta y no en Spam. Para correos más antiguos usa el paso 6.
- **Error `drive_unavailable` al respaldar en la nube:** el script todavía no tiene permiso autorizado sobre Google Drive. Ejecuta `instalar()` desde el editor de Apps Script y acepta el permiso (paso 5.3).
- **Mensaje en "No reconocidos":** el banco usó un formato nuevo. Elige el tipo y pulsa **Enseñar a la app**.
- **Movimiento sin cuenta:** escribe los últimos 4 dígitos de la cuenta o tarjeta.

## 8. Qué permisos pide Google
- **Gmail:** Google lo muestra como acceso completo (leer, enviar y borrar), porque su servicio no ofrece un permiso menor que permita etiquetar. El código solo busca correos del banco, los lee y les pone la etiqueta `FINANZAS_PROCESADO`. Puedes revisarlo en el editor. Si quieres limitar el riesgo, usa una cuenta dedicada con reenvío.
- **Hojas de cálculo:** guarda los mensajes en una hoja privada.
- **Google Drive:** guarda tu copia de seguridad cifrada extremo a extremo (`Finanzas-Tracker-Backup.enc.json`) y una copia de la versión anterior (`Finanzas-Tracker-Backup.prev.enc.json`). El archivo llega ya cifrado con AES-256-GCM desde el navegador: ni el script ni Google Drive pueden leer tus datos sin tu clave.
- **Ejecución automática:** permite revisar el correo y avanzar las importaciones históricas sin que tengas que hacer nada.

Para retirar todo: en `myaccount.google.com/permissions`, quita el acceso y borra el proyecto en script.google.com.
