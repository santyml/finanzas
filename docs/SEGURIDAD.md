# Seguridad y privacidad

Los datos viven en el dispositivo. La ingesta nace apagada y solo habla con `script.google.com` por HTTPS. Los mensajes del banco sí pasan por la cuenta de Google del usuario: su Gmail y una hoja privada. El respaldo opcional en Google Drive viaja **cifrado extremo a extremo** desde el navegador con AES-256-GCM.

| Amenaza | Mitigación | Riesgo restante |
|---|---|---|
| Token filtrado | ≥ 32 caracteres; viaja en el cuerpo de un POST, nunca en la URL; comparación en tiempo constante en `Code.gs`; enmascarado, fuera de exportes y registro; `rotarToken()` | Quien lo tenga lee los textos pendientes hasta rotarlo (no puede leer el respaldo en Drive sin tu clave de cifrado) |
| URL expuesta | Sin token solo responde `unauthorized`; límite de 60 peticiones por minuto | El límite es global: alguien podría bloquear temporalmente la sincronización |
| Mensaje malicioso | Validación de remitente y de esquema; los casos dudosos van a revisión; transferencias siempre se revisan | Un remitente falsificado con formato perfecto podría confirmarse solo. Se puede apagar la confirmación automática |
| XSS por comercio | `dom.js` usa nodos de texto; `escapeAttr` en plantillas; CSP estricta sin scripts ni estilos en línea; prueba de humo con carga HTML | Ninguno conocido |
| Acceso físico / miradas | **Biometría nativa WebAuthn (Huella dactilar, Face ID, Windows Hello)** con `userVerification: 'required'` y validación de reto y origen; PIN PBKDF2-SHA256 (310 000 iteraciones) con comparación en tiempo constante y espera progresiva tras 3 fallos (15 s → 30 s → 1 min → 5 min); auto-bloqueo por inactividad y al cambiar de app (`body.bloqueado` oculta el DOM para proteger la miniatura del sistema); verificación obligatoria antes de desactivar PIN o biometría; modo discreto | El PIN/biometría protege el acceso a la interfaz, no cifra la base IndexedDB local. La protección en reposo del dispositivo depende del cifrado y bloqueo del propio celular |
| Permisos de Google | El código solo busca, lee y etiqueta correos del banco y guarda un único archivo cifrado en Drive | El permiso de Gmail cubre la bandeja. Conviene una cuenta dedicada con reenvío |
| Copia de seguridad (local y Drive) | Sin token, URL, `pinHash`, `pinSal`, `biometria` ni intentos. Cifrado AES-256-GCM + PBKDF2-SHA256 (310 000 iteraciones, soporta copias grandes de varios MB). En Drive solo se aceptan paquetes `finanzas-cifrado-v1` (el script rechaza texto plano). HTML guardado se descarta al restaurar | En descarga local sin clave, el archivo JSON queda legible |

**Biometría (WebAuthn):** funciona en HTTPS (por ejemplo GitHub Pages) y `localhost`. Las huellas o datos faciales nunca salen del chip de seguridad del dispositivo (Secure Enclave / Android StrongBox / TPM); la app solo almacena el `credentialId` público y verifica cada reto aleatorio de 32 bytes.

**No se guarda:** número completo de tarjeta o cuenta, CVV, claves ni la contraseña de cifrado de copias. Solo últimos 4 dígitos y alias. Tras importar se guardan el hash y los campos extraídos; el texto solo si el usuario lo activa, o si no se reconoció (para enseñarlo), con borrado a los N días.

**La hoja de Google sí conserva textos** hasta `DIAS_PURGA` (30) después de importados, y las filas importadas se eliminan a los `DIAS_ARCHIVO` (90). Ahí se enmascaran los números de 8 o más dígitos, pero siguen los nombres.

**Reportes con IA:** el prompt solo lleva totales por categoría y agregados, sin comercios, nombres de metas ni de entidades. Hay una prueba automática.

**Credenciales locales del instalador:** `.local/ingesta.env` y `~/.clasprc.json` dan acceso al script. No se versionan.
