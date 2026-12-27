# Documentos y archivos (toolset `documents`)

## Documentos del cliente
Archivos guardados para un cliente: BL, certificados, listas de empaque, proformas y facturas en PDF, el archivo original de su pedido. Pueden estar ligados a:
- un proyecto
- un envío (`shipment_id`)
- un documento de venta (`quotation_id`)
- una carpeta

El cliente los ve en el portal **solo si** `show_to_client: true`. Con `audience: "commercial"`, solo los ven los usuarios del cliente que pueden ver precios.

Tipos: `packing_list`, `invoice`, `proforma`, `quotation`, `bl`, `certificate`, `client_order`, `other`.

## Documentos del proveedor
Catálogos, cotizaciones, contratos, certificados y fichas de producto. Estados: `pending`, `approved`, `rejected`, `expired`. Son internos, porque los proveedores no tienen portal.

## Archivos del proyecto
Adjuntos de la conversación interna del proyecto. Se listan con `list_project_files` y se descargan con `get_document_link` y `kind: "project_file"`.

## Recetas
**Guardar un documento que llegó por correo:**
1. `add_client_document` con `file_name` y `content_base64` o `source_url` (máximo 10 MB). Liga `track_id`, `shipment_id` o `quotation_id` y la carpeta si aplica.
2. Queda **oculto** al cliente. Si el usuario quiere que lo vea, usa `set_client_document_visibility` con `visible: true`.

**Compartir un archivo:** `get_document_link`. Devuelve un enlace firmado temporal cuando se puede.

**Ordenar:**
- `list_client_folders` y `create_client_folder`.
- `update_client_document` para renombrar o mover. Para quitar un enlace, pasa `null` en ese campo.

**Proveedor:** `list_supplier_documents`, `add_supplier_document`, `update_supplier_document` (por ejemplo, para aprobar una cotización del proveedor).

## Cuidado
- Mostrar, ocultar y borrar documentos del cliente pide aprobación con tokens `write`. Borrar no se puede deshacer.
- Archivos de más de 10 MB: súbelos desde Ygri.
