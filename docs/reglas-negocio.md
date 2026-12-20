# Reglas de negocio de EASYSTEM

## Ventas e historial

- Mantén el cobro habitual con los datos del cliente opcionales. Al abrir esos datos, «Cambiar precio» sigue disponible.
- Distingue precio del local, precio promotor y precio en divisas. Una venta puede combinar un precio del local de $7 y un precio promotor de $10 para un producto de catálogo de $5.
- «Guardar como precio de catálogo» persiste el precio del local para ventas futuras. El catálogo es compartido para el mismo producto, aunque el stock de cada local sea independiente. El precio promotor pertenece a la venta.
- Pueden guardar el precio de catálogo desde caja el administrador, el gerente y el supervisor José Antonio. La autorización para guardar en catálogo es independiente de la autorización para descontar en una venta.
- Al rol `utility` se le debe permitir vender por debajo del precio de catálogo sin pedir contraseña. [por confirmar] Falta verificar que ese permiso esté activo en producción.
- Los promotores registrados se pueden seleccionar en todos los locales.
- En Nueva venta, pon los iconos de escáner y foto dentro del buscador. Lee la foto en el teléfono y usa el mismo flujo que la cámara, tanto al agregar como al validar piezas.
- Al escanear una pieza de otro local, indica de qué local es. Para una venta normal se conserva el alcance del local activo.
- Conserva «No lee el código» al validar una pieza en Cobro. Retira «Seleccionar código» de Nueva venta. La venta sin etiqueta quedó descartada.
- Cada venta en espera muestra nombres y cantidades. Un solo ojo muestra todos sus códigos. Al retomarla se conservan las piezas reservadas.
- Historial abre en «Hoy». Semana, mes y otros rangos se consultan desde los filtros. Mantén «Ventas», «Cashea» y «Movimientos» como pestañas sin recargar la página.
- Busca ventas por nombre del producto o por QR de una pieza vendida. El QR abre la venta específica para tramitar un cambio o devolución.
- Muestra los nombres de los productos directamente en el desglose de la venta. Coloca el buscador a todo lo ancho, con «Filtrar ventas», el escáner y «Más acciones» debajo.
- Solo el administrador puede corregir los precios de ventas ya registradas desde Historial.

## Cashea

- Habilita Cashea en los locales de Cosmos. Barquicenter queda fuera por ahora. La opción «¡CASHEALO!» de Nueva venta usa amarillo pálido en reposo e intenso al activarse.
- Al retomar una venta en espera, permite activar Cashea en Cobro. Ubica solo el logo a la derecha del encabezado, con amarillo pálido en reposo y amarillo intenso con ✓ al activar.
- Aplica el mínimo de $25 al total final de la venta en pantalla y servidor. La inicial debe ser mayor que cero y menor que el total.
- Registra manualmente el número único de orden aprobada en Cashea, la inicial y sus medios de cobro habituales. El saldo financiado es el total menos la inicial.
- Muestra total, inicial y saldo financiado en Historial → Cashea. En Cuadre entra la inicial por su medio de cobro. El saldo financiado queda identificado para conciliación.
- Tramita los cambios y devoluciones en el portal de Cashea antes de registrar el ajuste en EASYSTEM y conserva la referencia de la orden.
- Una sola venta Cashea puede reunir piezas y productos por cantidad de locales afiliados con acceso vigente. La excepción de escaneo entre locales se limita a Nueva venta con Cashea activo.
- Para códigos por cantidad, busca el código exacto entre locales elegibles. Si solo uno tiene stock, úsalo. Si hay varios, pide el origen. Los siguientes escaneos de esa línea conservan el origen elegido.
- Descuenta el stock del local de origen al confirmar y devuélvelo a ese mismo local al revertir. La inicial se registra en la caja del local que cobró.

## Inventario y traslados

- Permite al administrador y al gerente restar stock de productos por cantidad. Registra el movimiento en el local activo.
- Un traslado pone la mercancía en stock del destino al confirmarse, sin un segundo escaneo de ingreso.
- Permite corregir el local de destino de un traslado equivocado y mantén coherentes las piezas y el stock. [por confirmar] Sigue pendiente verificar que la acción esté visible también en los traslados cerrados.
- Al imprimir el inventario, administrador y gerente ven nombre y cantidad. Los demás reciben el nombre para anotar el conteo físico.
- Mantén retirado el botón «Corregir piezas».
- En «Crear productos», aprovecha el espacio visible encima del teclado. El campo debe permitir desplazarse y revisar la lista mientras se escribe, sin exigir pulsar «Listo».

## Nómina

- Muestra la tasa BCV en bolívares por euro. Distingue una tasa confirmada de una referencia provisional o una tasa pendiente.
- Al marcar días trabajados, muestra en la tarjeta el importe exacto en bolívares a tasa euro y permite copiar ese monto.
- Muestra primero «Pago del sistema · Neiker Flores», por 25 USDT vía Binance cada sábado. Permite copiar la cuenta, la cédula y el teléfono por separado.

## Modo demo y LocalStorage

- Con `PUBLIC_USAR_API=true` usa el servidor. Con cualquier otro valor funciona el demo en LocalStorage, sin configuración externa.
- Mantén la carga de datos de las páginas en el cliente. Usa `inventoryService.ts` y `auth.ts` como entradas compartidas y conserva sus alternativas locales donde el flujo admita demo.
- Conserva las colas sin conexión de los flujos que las admiten. Eliminar el aviso visual de «Ventas disponibles sin conexión» no elimina la capacidad.

## API, D1 y R2

- Aplica roles, su alcance por local y la vigencia de la suscripción en el servidor antes de consultar o modificar datos.
- Confirma ventas y cambios de stock relacionados en lotes atómicos de D1. En Cashea valida el origen y la afiliación de los locales al descontar las cantidades.
- El stock se deriva de movimientos por local. Usa los movimientos y las validaciones existentes al vender, corregir, trasladar o devolver.
- Mantén las fotos de cuadre y nómina en R2 privado con los permisos de sus registros. La foto usada para leer un QR se procesa en el dispositivo y se descarta.
- Para cuidar el límite de filas leídas de D1, consulta por código, local o rango con índices y evita traer inventario o historial completo para resolver una búsqueda puntual.

## Otros módulos

- Actualiza automáticamente la tasa USD del BCV a las 6:00 a. m., hora de Caracas. Sábado y domingo usan la tasa del lunes siguiente. El administrador y el gerente pueden corregirla manualmente. [por confirmar] Falta comprobar el cumplimiento automático sostenido del horario y del fin de semana.
- «Reportes» es exclusivo de administrador y gerente. «Hoy», «Esta semana» y «Este mes» ocupan la primera fila. «Personalizado» y «Exportar PDF» van debajo.
- «Cuadre de caja» es un módulo aparte debajo de Reportes, disponible a todos los usuarios y locales dentro de su alcance. Las fotos y la referencia son opcionales. El monto esperado y el campo contado deben seguir visibles con el teclado.
- En Pendientes → Proveedores, registra nombre, deuda y fecha. Cada abono conserva su fecha y monto, y reduce el saldo pendiente.
- La campana separa «Deudas» y «Stock bajo». Avisa por deudas de proveedor con saldo de una semana o más y por forros con menos de 10 unidades, mostrando las unidades restantes.
- «Encargado Barquicenter» se asigna a Anny y Edimar y limita el acceso a los dos locales de accesorios de Barquicenter, arriba y abajo.
- «Vista por rol» es exclusiva del administrador. Aplica el rol y local seleccionados en interfaz y servidor, permite consultar y ver las acciones del rol y bloquea las escrituras. Una barra fija indica rol y local, y permite salir sin cerrar sesión.
- El color de acento es compartido por local y el modo claro u oscuro es personal. Aplica el acento a la barra, botones e iconos, distingue marrón de amarillo y usa el color correcto desde el primer render.

## Trampas y qué NO tocar

- No uses el código de barras de un producto por cantidad como si identificara una pieza individual. Cada tipo de código tiene su propia búsqueda y validación.
- No muevas stock al local de cobro para vender con Cashea ni cuentes el financiado como efectivo de caja.
- No conviertas una venta en espera perdiendo sus reservas ni muestres los códigos antes de abrir el ojo.
- No limites a 1000 el recuento o los totales del historial. La paginación del listado es independiente del resumen del rango.
- No conviertas el campo de referencia ni las fotos del cuadre en requisitos de cierre.
