# Compras: órdenes de compra a proveedores

**Qué es.** Una orden de compra (OC, `purchase_orders`, número `PO-0001`…) es lo que le pedimos a UN proveedor para UN proyecto. Normalmente sale de un documento de venta (cotización/proforma/factura) y copia sus productos de ese proveedor. Cada ítem de la OC es también la unidad de **producción** (ver producción).

**Precios.** Los ítems de la OC van al **precio del proveedor** (`supplier_price` del ítem del documento), en la moneda del proveedor. Nunca al precio de venta al cliente. Si un ítem no tenía precio de proveedor queda en 0: corrígelo con `update_purchase_order_item`.

**Estados.**
| status | significado |
|---|---|
| `draft` | borrador, aún no confirmada con el proveedor (estado inicial) |
| `placed` | colocada/confirmada con el proveedor, la producción arrancó |
| `completed` | todo recibido del proveedor |
| `cancelled` | cancelada (se conservan ítems, pagos y fotos) |

Ygri **no envía** la OC al proveedor por correo: `place_purchase_order` solo registra que ya se colocó.

**Recetas.**
- *Pedir al proveedor lo de una proforma:* `create_purchase_order` (quote_number, opcional supplier_name). Crea una OC por proveedor. Si ya existe una OC de ese documento y proveedor, NO la duplica, la devuelve en `already_existing`.
- *Confirmada con el proveedor:* `place_purchase_order` (requiere aprobación).
- *Revisar una OC:* `get_purchase_order` → ítems, totales, saldo pagado, fotos.
- *Productos de la proforma que no están en ninguna OC* (se agregaron después, o un proveedor nuevo): `find_missing_in_purchase_orders` → `add_missing_to_purchase_orders`. Sin esto no se pueden marcar listos ni salen como listos al cliente.
- *Cambiar cantidad/precio de un ítem:* `update_purchase_order_item`.
- *Agregar ítems:* `add_purchase_order_items` (desde el documento con `quotation_item_ids`, o libres).
- *Pagos al proveedor:* se registran con las herramientas de pagos (toolset payments); `get_purchase_order` solo los muestra.

**Cuidado.**
- Una OC sin proyecto no existe: el documento debe tener proyecto.
- `delete_purchase_order` solo borra borradores sin pagos; para lo demás usa `cancel_purchase_order`.
- Quitar un ítem (`remove_purchase_order_item`) borra también su estado de producción.
