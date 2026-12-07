# Hoja de ruta

## Pendiente
- [ ] Backend FastAPI opcional: empuje en tiempo real y clave de IA fuera del cliente.
- [ ] Migrar las plantillas de `js/app.js` a `js/ui/dom.js` por partes, cuando cada pantalla se toque por otra razón (`'unsafe-inline'` ya se eliminó en 5.1).
- [ ] Simulador de laddering de CDT (la especificación lo daba por existente, pero no estaba).
- [ ] Sugerencia de categoría por IA, una vez exista un backend.
- [ ] Causación automática de intereses y avance automático de cuotas con extractos.

## Completado
- [x] **WebAuthn además del PIN** (v7.0.0): desbloqueo biométrico nativo (Huella dactilar, Face ID, Windows Hello) con verificación de usuario y reto criptográfico, junto a PBKDF2 310k, auto-bloqueo y protección de miniatura. El cifrado de la base local sigue descartado por ahora (ver `docs/SEGURIDAD.md`): solo tendría sentido con una frase de paso larga, no con el PIN.
- [x] **Reconocer más bancos colombianos con el mismo registro de parsers** (v7.0.0 y v7.2.0): soporte para Nequi, Daviplata, Davivienda, Nu, Lulo Bank y Banco de Bogotá, además de Bancolombia, tanto en los parsers de la app como en `Code.gs`.
