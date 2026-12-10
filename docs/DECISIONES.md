# Decisiones de producto

Decisiones tomadas sin consultar porque la respuesta no era obvia. En cada una se eligió la opción más conservadora con el dinero del usuario. Se pueden revertir.

## 2026-12-10 · Integración v8.1

1. **Borrar un bolsillo, una meta o un CDT con dinero está bloqueado.** La app pide retirar antes el saldo a una cuenta. Para el CDT se refiere a los abonos extra, porque su capital es declarado. Retirarlo es una acción explícita del usuario y queda registrada. Si en cambio la app devolviera el dinero sola al borrar, tendría que adivinar a qué cuenta.
2. **El interés real del banco reemplaza a los estimados del mismo corte.** El reemplazo aplica a los cobros que llegan por correo o extracto en una ventana de ±7 días del corte. Los estimados se conservan marcados con `cubiertoPor`, así que la app no pierde la historia de cuotas, y vuelven a contar si el cobro real se descarta.
3. **Préstamos de Amortización.** Su saldo sale de la tabla y de "+1 cuota", no de abonos registrados. Si quieres que bajen con pagos, regístralos en "Otras deudas".
4. **Duplicados entre tipos distintos.** Si el extracto muestra un débito y el correo un retiro o un pago de tarjeta, se fusionan solo cuando coinciden la cuenta, el monto exacto y la fecha con ±1 día de margen. El comercio no se exige, porque los textos del banco difieren.
5. **Tarjetas cerradas.** Una tarjeta que todavía debe no se puede cerrar. Si ya estaba cerrada con deuda (datos anteriores), su saldo sigue en el pasivo hasta que quede en cero.
6. **Cuentas y deudas con saldo.** Una cuenta con saldo y movimientos no se elimina: hay que trasladar el dinero antes. Una deuda con abonos registrados y saldo pendiente tampoco. Una deuda sin abonos (creada por error) sí se puede eliminar, y la app avisa cuánto baja el pasivo.
7. **Cobro de un CDT.** El capital y los aportes vuelven a la cuenta como traslado, no como ingreso. Solo el rendimiento neto cuenta como ingreso del mes.
8. **Ingreso fijo frente a la nómina detectada.** Si un ingreso fijo coincide con una nómina detectada (por nombre, o por día ±3 y monto ±20 %), se proyecta solo el fijo. El mes en que esa nómina ya llegó, el fijo no se vuelve a esperar.
9. **Eliminar en el historial un movimiento del banco** lo deja descartado, no lo borra. Así el extracto o el correo no lo vuelven a meter solos. Si la fila aparece en otro extracto, sale como "Lo descartaste" y se puede forzar.
10. **Duplicados al importar extractos.** Una fila con el mismo monto y la misma cuenta, a ±1 día de un movimiento existente, se marca como posible duplicado aunque el texto del comercio no se parezca. Ocurre lo mismo si el movimiento existente vino de otro extracto o del correo. Los nombres organizados o escritos a mano rara vez coinciden con el texto del banco: exigir parecido dejó pasar unos 135 duplicados reales al validar con los extractos del usuario. La fila marcada queda sin seleccionar en la vista previa, con el motivo a la vista, y se puede forzar.
11. **Registro rápido con cuotas y varias tarjetas.** "tv 1.2M 6 cuotas" sin nombrar la tarjeta, teniendo varias abiertas, no se registra: la app pregunta en cuál. Antes se cargaba a la cuenta sin plan de cuotas.
12. **Pagos de tarjeta en "Aceptar todos".** Un pago o avance de tarjeta sin cuenta de origen no se acepta en lote: queda en Pendientes para elegir la cuenta. Antes se convertía en gasto y la deuda subía en lugar de bajar.
13. **Registro rápido "en efectivo" sin cuenta de efectivo.** El gasto queda sin cuenta: suma al gasto del mes pero no baja ningún saldo. Antes se descontaba de la primera cuenta, que no fue de donde salió el dinero.
14. **Retiros y traslados en "Aceptar todos".** Un traslado sin cuenta de destino (o con origen igual al destino) queda en Pendientes. Antes se convertía en gasto e inflaba el gasto del mes. Una compra a crédito sin tarjeta identificada también queda pendiente.
15. **Restaurar.** Un archivo sin ningún campo de respaldo (por ejemplo `{}`) se rechaza: reemplazaría el libro por uno vacío.
16. **Metas sin "Abonos manuales".** Si la meta ya tiene dinero abonado, ese dinero sigue contando en su avance, como en el patrimonio. Desmarcar la opción no lo esconde: solo deja de pedir abonos propios.
17. **Dos pestañas abiertas.** Si otra pestaña guardó después de que esta cargó, esta no guarda encima: avisa que hay que recargar. Lo último hecho en la pestaña vieja se pierde, pero no borra lo que se guardó en la otra.
18. **"Es el mismo" en Conciliar.** Si el usuario une un gasto anotado a mano con el correo de un pago de tarjeta o de un retiro, manda lo que dice el banco: el gasto pasa a pago o traslado, la deuda baja o el efectivo sube, y deja de contar como gasto. Un cobro fijo que esperaba confirmación queda confirmado al unirlo con su correo.
19. **Pago visto en el extracto de la tarjeta.** Se une solo con un débito de la cuenta que también vino del banco. Si el débito se anotó a mano, la unión la decide el usuario en Conciliar.
20. **Eliminar una deuda o préstamo saldado.** Si tuvo abonos, se archiva en vez de borrarse: desaparece de las listas de hoy pero sigue en el pasivo de los meses en que se debía, así el patrimonio histórico no cambia. Una deuda sin abonos (creada por error) sí se borra.
21. **Cobrar un CDT.** No se cobra si tiene un aporte o retiro con fecha posterior al cobro. Ya cobrado, solo se le puede cambiar el nombre. Si se borra el retiro del cobro, el rendimiento también se anula; deshacer el borrado los devuelve.
22. **Extracto de tarjeta sin tarjeta elegida.** No se importa a una cuenta: se pide la tarjeta (o crearla). Cargado a la cuenta, bajaría un saldo con compras a crédito.
23. **Otra pestaña guardó.** La pestaña vieja deja de guardar hasta recargar, y lo avisa. Lo hecho en ella después del conflicto no se guarda.
24. **Un cobro real y varios fijos del mismo comercio.** El cobro cubre solo el fijo de monto más parecido; los demás siguen esperándose.
