# Producción

**Qué es.** La producción se sigue sobre los **ítems de las órdenes de compra**. Cada ítem tiene:
- `ready_at`: cuándo se marcó **listo** (vacío = pendiente).
- `expected_ready_date`: fecha estimada que dio el proveedor mientras está pendiente.
- `notes`: comentario interno de producción, **solo para el equipo**, nunca lo ve el cliente.

Un ítem está **atrasado** cuando no está listo y su fecha estimada ya pasó (zona America/Bogota).

**Lo que ve el cliente.** En el portal el cliente ve el avance de producción, qué productos están listos y el valor de lo listo en cada proforma/factura. También ve las **fotos de producción**. Por eso marcar listo es un dato real, no una suposición: solo márcalo cuando el proveedor o el equipo lo confirmen.

**Varias proformas en un proyecto.** Cuando un proyecto tiene 2 o más proformas/facturas (por ejemplo, tras dividir una factura), cada ítem de producción se asocia a su documento: por la línea del pedido del cliente si la tiene, o por la referencia (item_number). `get_production_status` con `quote_number` muestra solo la producción de ese documento y da conteos por documento.

**Recetas.**
- *¿Cómo va la producción de X?* `get_production_status` (project_name o quote_number).
- *¿Qué está atrasado? ¿A quién perseguir?* `list_late_production` (opcional supplier_name; `due_within_days: 7` para lo que vence esta semana; `include_without_date` para pendientes sin fecha).
- *El proveedor dice que todo lo de la PO-0012 está listo:* `mark_production_ready` con po_number (marca todos los pendientes). Para algunos: `item_ids`.
- *El proveedor da/cambia una fecha:* `set_expected_ready_date` (item_ids o po_number = todos los pendientes de esa OC).
- *Anotar algo interno:* `set_production_note`.
- *Foto de producción:* `add_production_photo` con una URL pública de la imagen. Requiere aprobación porque la ve el cliente.
- Si faltan productos en producción, usa `find_missing_in_purchase_orders` (toolset purchasing).

**Cuidado.** `mark_production_ready` con `ready: false` desmarca. Las OC canceladas no cuentan como producción.
