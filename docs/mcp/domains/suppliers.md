# Proveedores

Un **proveedor** es la fábrica o comercializadora (casi siempre en China) a la que compramos para nuestros clientes. Se le hacen **órdenes de compra** (`purchase_orders`) desde las proformas o facturas de un proyecto.

## Campos
- `name` (obligatorio), `sales_person` (contacto), `email`, `wechat_or_whatsapp`, `website`.
- `address`, `city`, `state` (provincia), `country`, `tags` (al actualizar se reemplaza la lista).

## Productos de un proveedor (dos fuentes)
- **quoted_products**: todo lo que se le ha cotizado o comprado en Ygri (líneas de cotización con ese proveedor), sin duplicados, con el último `supplier_price`, `supplier_currency` (USD, CNY…) y `moq`. Es la fuente más confiable de precios reales.
- **registered_products** (`supplier_products`): la lista de oferta del proveedor que el equipo registra. Se maneja con `save_supplier_product` y `delete_supplier_product`.
- **Escalas de precio** (`supplier_price_tiers`): precio por rango de cantidad (`min_qty`–`max_qty`, sin máximo = "y más").

## Hoja de vida (perfil visible en el portal del cliente)
Secciones: `proveedor`, `cumplimiento`, `empaques`, `etiquetado`, `garantias`, `produccion`, `calificacion` (1 a 5 por criterio), `factura` (`invoicing`: `factura`, `no_factura` o `ambos`) y `lista_precios` (solo la ven usuarios con permiso de precios).
- Cada sección tiene texto libre (`body`), datos estructurados (`data`) y archivos.
- `visible=true` hace que la vean **todos los clientes que trabajan con ese proveedor** (porque tienen una orden de compra o una línea de pedido con él). Una sección vacía no se puede publicar.
- `share_supplier_profile` la muestra además a un cliente concreto aunque todavía no le haya comprado.

## Flujos
- **"¿Quién nos vende X?":** `search_suppliers` con la palabra del producto → `get_supplier`.
- **Precio de referencia:** `list_supplier_products` (lo cotizado) o `get_catalog_item` (historial por producto).
- **Proveedor nuevo:** `search_suppliers` → `create_supplier`.
- **Calificar a un proveedor:** `update_supplier_profile_section` con `section="calificacion"` y `data={quality:4, delivery:3,…}`.
- **Publicar una sección a los clientes:** `set_supplier_profile_visibility` (sensible).

## Cuidado
- Los documentos del proveedor (certificados, cotizaciones en PDF) están en el toolset `documents`.
- Hacer visible o compartir una sección y borrar datos son acciones **sensibles** (aprobación).
- `delete_supplier` falla si hay órdenes de compra o líneas que lo usan.
