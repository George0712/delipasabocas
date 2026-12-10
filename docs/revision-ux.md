# Revisión de experiencia de compra — DelisAna

Recorrido hecho como cliente en tamaño iPhone (375 px): inicio, carrito, entrega y pago, con la campaña de Navidad vigente y Fin de año anunciándose. Datos de prueba en local.

Meta: que el cliente compre **rápido, fácil y sin tanta cosa**.

---

## Prioridad alta: frenan o hacen perder la compra

### 1. Pago desde el mismo celular
- El cliente casi siempre compra desde el celular, y **no puede escanear un QR que está en su propia pantalla**. Hoy el QR ocupa casi toda la pantalla de pago.
- No hay botón **«Copiar»** ni para el número de Nequi ni para la cuenta de Bancolombia. El cliente tiene que memorizarlos o hacer una captura.
- **Propuesta:**
  - Poner arriba el número o la cuenta con un botón «Copiar» y, al lado, «Copiar valor ($ 18.000)».
  - Dejar el QR plegado, con el texto «Pagar desde otro celular (QR)».

### 2. «¿Ya pagaste?» aparece antes de «Realizar pedido»
- La pantalla invita a ir a WhatsApp a mandar el comprobante **antes** de registrar el pedido. Si el cliente se va a WhatsApp y no vuelve, el pedido nunca se crea.
- **Propuesta:** quitar ese bloque de la pantalla de pago y dejar el envío del comprobante solo en la confirmación, que ya lo tiene. La pantalla de pago debe llevar a un solo botón: «Realizar pedido».

### 3. El costo del domicilio se conoce tarde
- En el carrito dice «Domicilio: Según tu dirección», y en entrega «Más domicilio según tu dirección». El cliente no sabe cuánto va a pagar hasta escribir la dirección.
- **Propuesta:** decirlo desde el principio, en el carrito y en la cabecera. Por ejemplo: «Domicilio gratis en Malambo · fuera de Malambo desde $ X». Los costos ocultos son la primera causa de abandono.

### 4. La anticipación se descubre en el último paso
- «Agendamos pedidos a partir de mañana» solo aparece al elegir el día de entrega. Quien quiere su pedido para hoy llena todo el formulario antes de enterarse.
- **Propuesta:** una línea visible en el inicio, debajo de la portada o en la barra: «Pide con un día de anticipación · entregamos de 7 a. m. a 8 p. m.».

### 5. Los productos de siempre quedan muy abajo
- En un iPhone, la primera bandeja normal aparece a unos **2.000 px** de scroll. Antes hay que pasar la portada, la sección de Navidad y el anuncio de Fin de año con su «Avísame».
- El cliente que entra por sus empanadas de siempre tiene que pasar tres bloques de campaña.
- **Propuesta:**
  - Mover el anuncio de «Próximamente» al final, después del catálogo normal, o reducirlo a una sola línea.
  - Las tarjetas «Fiestas» y «Desayunos» funcionan bien como atajos; se podrían poner justo debajo de la barra.

### 6. Dirección completa
- Ya está en curso en su propia sesión: el campo de dirección y el autocompletado.

---

## Prioridad media: fricción en el formulario y el carrito

### 7. Día y hora: un toque de más
- Al elegir el día, la hoja se cierra y queda el aviso rojo «Elige el día y la hora». Hay que tocar otra vez para abrir la hora.
- **Propuesta:** al elegir el día, abrir la hora de inmediato.
- Hay 27 horarios. Podrían ser franjas, por ejemplo «7–9 a. m.», «9–11 a. m.», etc. Son más fáciles de elegir y más realistas para el domicilio.
- Con el día también se podrían ofrecer atajos «Mañana» y «Pasado mañana» antes del calendario.

### 8. «Vaciar» borra todo sin preguntar
- Un solo toque en «Vaciar», arriba a la derecha de la hoja del pedido, elimina el carrito completo, sin confirmación ni opción de deshacer.
- **Propuesta:** un aviso abajo, «Pedido vaciado · Deshacer», durante unos 5 segundos.

### 9. El ícono de la barra del carrito parece una papelera
- En la barra oscura «Ver tu pedido», la bolsa con tapa, en tamaño pequeño, se lee como un bote de basura. Da miedo tocarla.
- **Propuesta:** una bolsa con asas más clara, o el número de productos en un círculo en lugar del ícono.
- El resumen se corta: «1 producto · 25 unida…».

### 10. «Congelados o fritos» se decide en el carrito
- La tarjeta dice «Congelados o fritos», pero la elección solo aparece dentro de la hoja del pedido, como un interruptor: «Entregar fritos, listos para servir · $ 10.000 adicionales».
- **Propuesta:** dos opciones claras en lugar del interruptor: **Congelados** | **Fritos +$ 10.000**. Es más fácil saber qué se eligió.

### 11. Botón de WhatsApp flotante en entrega y pago
- En los pasos de entrega y pago, el botón flotante tapa parte de los campos y del bloque del cupón. Además, distrae en el paso donde más importa terminar.
- **Propuesta:** en entrega y pago, cambiarlo por un enlace discreto, «¿Dudas? Escríbenos», en la cabecera o debajo del botón principal.

---

## Prioridad baja: pulido y accesibilidad

12. **Botones sin nombre para lectores de pantalla.** Los selectores de «Día de entrega», «Hora aproximada» y «¿Tienes un cupón?» se anuncian solo como «botón». Falta `aria-label`.
13. **Mensaje de WhatsApp con error de concordancia.** Dice «tengo 1 producto seleccionado**s**». Ver `whatsapp-messages.ts`, línea 7.
14. **Confirmación.** Agregar «Copiar número de pedido» y repetir el número o la cuenta para pagar, por si el cliente todavía no ha pagado.
15. **Total en la pantalla de pago.** Mostrar el desglose (productos + domicilio) además del total, para que coincida con lo que vio antes.

---

## Lo que ya funciona bien (no tocar)

- La barra fija «Ver tu pedido» con el total siempre a la vista.
- Los mensajes de error del formulario: claros y en el lugar correcto.
- Los pasos «Pedido → Entrega → Pago» arriba, que muestran cuánto falta.
- Los campos con autocompletado del navegador (nombre, celular y dirección) y el teclado numérico en el celular.
- El cálculo del domicilio en vivo, una vez escrita la dirección («Domicilio en Malambo · Gratis»).

---

## Orden sugerido para atacar

1. Pago: copiar número y valor, QR plegado y quitar «¿Ya pagaste?» de antes del pedido. Es el mayor impacto con el menor esfuerzo.
2. Avisos de domicilio y anticipación en el inicio y el carrito.
3. Mover el anuncio «Próximamente» después del catálogo.
4. Día → hora automático, y opción de deshacer al vaciar el carrito.
5. Pulido: ícono del carrito, congelados/fritos, WhatsApp en el pago y accesibilidad.
