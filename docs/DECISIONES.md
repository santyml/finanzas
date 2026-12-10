# Decisiones de producto

Decisiones tomadas sin consultar porque la respuesta no era obvia. En cada una se eligió la opción más conservadora con el dinero del usuario. Se pueden revertir.

## 2026-12-10 · Integración v8.1

1. **Borrar un bolsillo, una meta o un CDT con dinero está bloqueado.** La app pide retirar antes el saldo a una cuenta. Para el CDT se refiere a los abonos extra, porque su capital es declarado. Retirarlo es una acción explícita del usuario y queda registrada. Si en cambio la app devolviera el dinero sola al borrar, tendría que adivinar a qué cuenta.
2. **El interés real del banco reemplaza a los estimados del mismo corte.** El reemplazo aplica a los cobros que llegan por correo o extracto en una ventana de ±7 días del corte. Los estimados se conservan marcados con `cubiertoPor`, así que la app no pierde la historia de cuotas, y vuelven a contar si el cobro real se descarta.
3. **Préstamos de Amortización.** Su saldo sale de la tabla y de "+1 cuota", no de abonos registrados. Si quieres que bajen con pagos, regístralos en "Otras deudas".
4. **Duplicados entre tipos distintos.** Si el extracto muestra un débito y el correo un retiro o un pago de tarjeta, se fusionan solo cuando coinciden la cuenta, el monto exacto y la fecha con ±1 día de margen. El comercio no se exige, porque los textos del banco difieren.
