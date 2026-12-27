# Catálogo de productos

El **catálogo** (`catalog_items`) es el maestro de productos de la empresa. Cada línea de cotización, proforma o factura se vincula a un producto del catálogo (`catalog_item_id`), y así queda el historial de precios por producto.

## Campos
- `item_number`: referencia, SKU o modelo. Es **única** entre los productos activos.
- `description`, `default_price` (precio sugerido al cliente) y `picture_url`.
- Productos fusionados: los duplicados viejos quedan inactivos, con `merged_into_id` apuntando al producto que sobrevive. `get_catalog_item` sigue ese enlace solo.

## Opciones
Extras que se pueden elegir en una línea: `option_type` es `packaging`, `box_type`, `color`, `logo` u `other`, y cada opción tiene un `extra_price` por unidad. En la línea, el precio unitario efectivo es precio + extras elegidos, salvo que la línea sea "all inclusive".

## Historial y precios
`get_catalog_item` devuelve:
- cada vez que el producto se cotizó o facturó: precio al cliente, precio del proveedor, moneda, número y tipo de documento, fecha;
- los proveedores que lo han suministrado, con su último precio, moneda y MOQ;
- la última escala de precios por cantidad.

## Flujos
- **Antes de cotizar un producto:** `search_catalog` → `get_catalog_item` → reutiliza el último precio y el proveedor.
- **Producto nuevo:** `create_catalog_item` (si ya existe uno con la misma referencia, devuelve ese con `already_existed=true` y no crea un duplicado).
- **Agregar una variante de empaque o color:** `add_catalog_option`.

## Cuidado
- No inventes precios: si no hay historial, pregunta al usuario.
- Editar un producto del catálogo no cambia las líneas de documentos ya existentes.
- `delete_catalog_option` es **sensible**. Las líneas que ya usaban esa opción conservan su copia.
