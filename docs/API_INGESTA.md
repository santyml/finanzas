# Contrato del endpoint de ingesta (versión 1)

Implementado por `integraciones/apps_script/Code.gs` y `integraciones/apps_script/mock/server.js`.

Base: `https://script.google.com/macros/s/<ID>/exec`. Siempre usar `fetch(url, { redirect: 'follow' })`.

**Autenticación:** Apps Script no lee cabeceras personalizadas, así que el token viaja **en el cuerpo JSON de un POST** (mínimo 32 caracteres, máximo 128; comparado en tiempo constante). Desde 5.2 la app nunca lo pone en la URL, donde quedaría en registros de servidores y proxies. Todas las acciones se envían como:

```
POST <base>   Content-Type: text/plain;charset=utf-8
{ "token": "T", "action": "ping" | "pending" | "ack" | "backup_save" | "backup_load" | "backup_info", ... }
```

`text/plain` evita el preflight de CORS, que Apps Script no responde. Las acciones de ingesta (`ping`, `pending`, `ack`) siguen aceptándose por `GET ?action=…&token=T` para apps anteriores a 5.2; si la app recibe `bad_request` a un POST con acción (script viejo), pasa a GET por el resto de la sesión. Las acciones de respaldo (`backup_save`, `backup_load`, `backup_info`) **solo se atienden por POST** y nunca por GET. Rota el token con `rotarToken()` si sospechas que se filtró.

## Probar conexión (extensión de esta implementación)
`{ "action": "ping" }` → `{ "ok": true, "version": 1, "serverTime": "…", "pendientes": 3 }`

## Consultar nuevos
`{ "action": "pending", "cursor": "C", "limit": 50 }` (`limit` entre 1 y 100)
```json
{ "ok": true, "version": 1, "serverTime": "2026-11-07T08:00:00-05:00", "cursor": "123",
  "items": [{ "rowId": "r_000123", "source": "gmail", "messageId": "opaque-id",
    "receivedAt": "2026-11-07T07:58:12-05:00", "senderTag": "bancolombia",
    "textoRelevante": "Máximo 600 caracteres, sin enlaces" }] }
```
Solo devuelve filas sin confirmar. El cursor es opaco (en Code.gs, el número del último `rowId` revisado, así que no se corre cuando se archivan filas). Una respuesta sin elementos significa que no hay más. `senderTag` identifica el banco detectado (`bancolombia`, `nequi`, `daviplata`, `davivienda`, `nu`, `lulobank`, `bancodebogota` u `otro`).

## Confirmar importados
`{ "action": "ack", "ids": "r_000123,r_000124" }` (también acepta una lista) → `{ "ok": true, "acked": 2 }`. Es idempotente. La app solo lo llama **después de guardar**.

## Respaldo cifrado en Drive (solo POST)
Desde v7.0.0 el endpoint permite guardar y recuperar un respaldo cifrado extremo a extremo en Google Drive. La app cifra la copia en el navegador (AES-256-GCM + PBKDF2-SHA256) antes de enviarla; el script nunca recibe la clave ni datos en claro.

- **Formato obligatorio (`payload`):** objeto JSON con `formato: "finanzas-cifrado-v1"`, los campos `sal`, `iv` y `datos` en base64 válido y, opcionalmente, `iteraciones` (entero). El script descarta cualquier campo adicional, rechaza texto plano con `bad_request` y limita el tamaño a **4 MB** (`MAX_RESPALDO`).
- **Almacenamiento en `Code.gs`:** guarda en el archivo privado `Finanzas-Tracker-Backup.enc.json` en Drive. Al actualizar, guarda una copia de la versión previa (`Finanzas-Tracker-Backup.prev.enc.json`) y envía a la papelera la copia previa anterior. Si `DriveApp` no está disponible, usa `PropertiesService` (`BACKUP_INLINE`) solo hasta 8 KB; si la copia supera ese límite sin Drive, responde `drive_unavailable`.

### Guardar respaldo (`backup_save`)
Petición:
```json
{ "token": "T", "action": "backup_save",
  "payload": { "formato": "finanzas-cifrado-v1", "iteraciones": 310000,
    "sal": "…", "iv": "…", "datos": "…" } }
```
Respuesta:
```json
{ "ok": true, "updatedAt": "2026-11-07T08:00:00.000Z", "bytes": 12345 }
```

### Descargar respaldo (`backup_load`)
Petición: `{ "token": "T", "action": "backup_load" }`

Respuesta si existe:
```json
{ "ok": true, "found": true, "updatedAt": "2026-11-07T08:00:00.000Z",
  "payload": { "formato": "finanzas-cifrado-v1", "iteraciones": 310000,
    "sal": "…", "iv": "…", "datos": "…" } }
```
Respuesta si no hay respaldo guardado:
```json
{ "ok": true, "found": false, "payload": null }
```

### Consultar estado del respaldo (`backup_info`)
Petición: `{ "token": "T", "action": "backup_info" }`

Respuesta si existe:
```json
{ "ok": true, "found": true, "updatedAt": "2026-11-07T08:00:00.000Z", "bytes": 12345 }
```
Respuesta si no hay respaldo guardado:
```json
{ "ok": true, "found": false, "updatedAt": null, "bytes": 0 }
```

## Sin entrada de mensajes
El endpoint no recibe mensajes externos: la única fuente de ingesta es Gmail, que el propio script lee con su disparador (o con las funciones de captura histórica en `Code.gs`). Un `POST` sin `action` responde `bad_request`.

## Archivo de filas viejas
La purga diaria (`purgarTexto`, 3 a. m.) borra el texto de lo importado con más de `DIAS_PURGA`
días (30) y **elimina** las filas importadas con más de `DIAS_ARCHIVO` días (90), para que la hoja
no crezca sin límite. Los `rowId` salen de la propiedad `ULTIMO_ROW` y nunca se repiten.

## Errores
`{ "ok": false, "error": "unauthorized" | "bad_request" | "rate_limited" | "drive_unavailable" | "internal" }`

- `unauthorized`: token ausente, mal formado (< 32 o > 128 caracteres) o incorrecto.
- `bad_request`: JSON inválido, acción desconocida, lista de `ack` vacía o > 100, o `payload` de respaldo sin formato `finanzas-cifrado-v1` / mayor a 4 MB.
- `rate_limited`: se superó el límite de 60 peticiones por minuto.
- `drive_unavailable`: devuelto por `backup_save` cuando el script no tiene acceso autorizado a Google Drive (por ejemplo, tras actualizar `Code.gs` sin volver a ejecutar `instalar()`) y el respaldo supera el almacenamiento auxiliar de 8 KB en ScriptProperties.
- `internal`: error inesperado del script (por ejemplo, falta `SHEET_ID`).

Apps Script responde HTTP 200 también en errores: hay que leer `ok`. Si llega HTML (inicio de sesión de Google o despliegue incorrecto), la app lo trata como error sin reintentos y lo explica.
