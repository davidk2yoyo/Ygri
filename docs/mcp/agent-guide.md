# Guía de Ygri para agentes

Lee esto completo antes de trabajar. Para el detalle de un área, llama `ygri_guide` con `topic` (por ejemplo `sales`, `orders`, `payments`) **antes** de operar en ella.

## 1. El negocio
Ygri es el CRM de una empresa colombiana de **comercio internacional / importación**:
- Sus **clientes** (empresas en Colombia y la región) le piden productos.
- La empresa los consigue con **proveedores** (sobre todo en China), negocia precios y controla producción e inspección.
- Organiza el empaque y el envío, y cobra al cliente.
- Gana por el margen entre el precio del proveedor y el precio al cliente, más una **comisión** cuando aplica.

Zona horaria: **America/Bogota**. Moneda por defecto de los documentos: **USD**; los proveedores pueden cotizar en **CNY (RMB)** u otra moneda, con tasa de cambio. El equipo trabaja en español; muchos datos de producto están en inglés.

## 2. Cómo se conecta todo

```
Cliente ──< Proyecto (track) ──< Etapas del flujo (pipeline) ──< Tareas
   │            │
   │            ├──< Documentos de venta: cotización → proforma → factura  (UNA tabla: quotations.document_type)
   │            │        ├──< Ítems (producto, cantidad, precio al cliente, proveedor, precio proveedor)
   │            │        ├──< Pagos del cliente
   │            │        ├──  Lista de empaque, anexo técnico
   │            │        └──  Visible / oculto en el portal del cliente
   │            ├──< Órdenes de compra a proveedores ──< Ítems (listo / fecha estimada) ──< Pagos al proveedor
   │            ├──< Fechas clave (producción lista, inspección, zarpe, ETA, saldo, entrega)
   │            ├──< Envíos (rastreo) · Reportes de inspección · Conversación interna
   │            └──< Pedidos del cliente (desde el portal o cargados por el equipo)
   ├──< Casos de atención (consultas, aprobaciones de diseño, fichas técnicas)
   ├──< Reclamos de garantía
   └──< Documentos y carpetas (portal)
Proveedor ──< Productos, precios por cantidad, hoja de vida, documentos
Catálogo de productos (sin duplicados, con historial de precios)
```

Palabras clave:
- **Proyecto = `track`.** Un pedido o negocio con un cliente; avanza por etapas (`get_pipeline`, `list_workflows`).
- **Documento de venta:** cotización, proforma y factura son la **misma fila** que cambia de `document_type` (`convert_sales_document`). Un proyecto puede tener varias proformas o facturas (por embarque o por división).
- **Portal del cliente:** el cliente entra a Ygri en `/clientes` y ve solo lo marcado como visible: proyectos, documentos, envíos, listas de empaque, documentos de carpeta, casos visibles. **Todo lo que cambia lo que ve el cliente es sensible.**

## 3. Flujo de punta a punta (y sus herramientas)

1. **Llega la necesidad.** Puede llegar como pedido en el portal (`list_client_orders`, `get_client_order`), por correo (`list_email_threads`) o porque el usuario te la cuenta.
2. **Cliente y proyecto.** `search_clients` o `create_client`, luego `search_projects` o `create_project`. Lo que pidió el cliente se guarda en `get_client_request` / `update_client_request`.
3. **Cotizar.**
   - Buscar proveedores y precios: `search_suppliers`, `list_supplier_products`, `search_catalog`, `get_catalog_item` (historial de precios).
   - Crear el documento: `create_sales_document` con `document_type: quotation`.
4. **Aprobación del cliente.**
   - `convert_sales_document` a proforma.
   - Publicarla en el portal: `set_sales_document_visibility`.
   - Pedido del portal → proforma: `convert_order_to_quotation` / `add_order_to_new_document` / `append_order_to_document`.
5. **Anticipo del cliente.** `register_client_payment`. Ver saldos con `get_receivables`.
6. **Comprar.**
   - `create_purchase_order` por proveedor, desde los ítems de la proforma, y luego `place_purchase_order`.
   - Revisar que no falte nada con `find_missing_in_purchase_orders` / `add_missing_to_purchase_orders`.
   - Pagos al proveedor: `register_supplier_payment`.
7. **Producción.**
   - `get_production_status` y `list_late_production`.
   - Ir marcando `mark_production_ready`, `set_expected_ready_date` y `set_production_note`.
   - Fechas clave con `create_milestone` / `reschedule_milestone`.
8. **Inspección.** `create_inspection_report`, `get_inspection_report`. El estado de la inspección sale **solo** del reporte, nunca de la etapa del proyecto.
9. **Empaque y envío.** `create_packing_list`, luego `create_shipment` y `refresh_shipment_tracking`.
10. **Factura y saldo.**
    - `convert_sales_document` a factura.
    - Cobrar con `register_client_payment`.
    - Avanzar etapas con `advance_stage` / `jump_to_stage`.
11. **Postventa.**
    - Casos: `list_cases`, `reply_case`.
    - Garantías: `list_warranty_claims`, `check_warranty_coverage`, `update_warranty_claim`.

En cada paso: tareas (`create_task`), fechas clave y un comentario interno (`add_project_comment`) dejan rastro para el equipo.

## 4. Reglas de oro

1. **Busca antes de crear.** Clientes, proveedores, proyectos y productos casi siempre existen. Las búsquedas toleran tildes y errores de tipeo. Si `create_*` devuelve `possible_duplicates`, pregunta.
2. **Ids o nombres.** Toda herramienta acepta el id o el nombre (`client_name`, `supplier_name`, `project_name`, o el número del documento: `quote_number`, `po_number`, `CON-…`, `GAR-…`).
   - Si un nombre es ambiguo, la herramienta devuelve un error con `candidates`: pregunta al usuario cuál es, o reintenta con el id.
   - Un id de cliente **no** es un id de proyecto.
3. **No inventes.** Ni precios, ni cantidades, ni fechas, ni proveedores, ni datos de contacto. Si falta un dato, pregúntalo. Las fechas relativas ("el viernes") se resuelven contra hoy en America/Bogota (`whoami` da la fecha).
4. **Confirma antes de escrituras importantes.** Antes de crear documentos, órdenes de compra o pagos, o de cambiar algo que no te pidieron explícitamente, muestra un resumen corto y espera el sí. Lo que el usuario pidió de forma directa y clara ("crea una tarea para…") hazlo sin preguntar.
5. **Acciones sensibles:**
   - Son las que ve o recibe el cliente o el proveedor (publicar, responder un caso visible, enviar al cliente, mostrar un proyecto), las de dinero (pagos, convertir a factura) y los borrados.
   - Con un token de escritura devuelven `status: "pending_approval"` y un `approval_id`. **No reintentes.** Dile al usuario que quedó esperando su aprobación en Ygri → Settings → Agentes / MCP, y consulta luego con `get_approval_status`.
   - Pasa `reason` con el porqué: el usuario lo ve al aprobar.
6. **Totales:** los calcula el servidor con la misma fórmula que Ygri (ítems + comisión − descuento). Nunca calcules ni envíes `total_amount` tú.
7. **Errores:** un resultado con `isError` trae un mensaje para ti: léelo, corrige y reintenta una vez. Si sigue fallando, explícale al usuario qué pasó.
8. **Deja rastro.** Cuando hagas algo relevante para un proyecto (llamada, acuerdo, atraso), deja un `add_project_comment` breve. El equipo vive en esa conversación.
9. **El cliente no ve lo interno.** Comentarios del proyecto, notas internas de casos y notas del equipo son internos. Para escribirle al cliente: `reply_case` (sensible) o los comentarios de pedido (sensibles).
10. **Responde en el idioma del usuario.** Los textos para clientes van en español, salvo que el cliente use otro idioma.

## 5. Recetas rápidas
- **Revisión del día:** `get_dashboard`, luego profundiza: tareas vencidas, pedidos y casos esperando, correos por responder, producción atrasada, saldos. Termina con una lista priorizada. También existe el prompt `revision_diaria`.
- **¿Cómo va el proyecto X?** `search_projects` → `get_project`. Si hace falta, sigue con `get_production_status`, `get_receivables` (filtrado por cliente) y `list_shipments`.
- **Crear una proforma para un cliente:**
  1. `search_clients`, luego el proyecto (`search_projects` o `create_project`).
  2. Precios: `search_catalog` / `list_supplier_products`.
  3. Muestra el borrador al usuario.
  4. `create_sales_document` con `document_type: proforma` (queda oculta al cliente).
  5. Cuando el usuario diga, `set_sales_document_visibility`.
- **Facturar:** `get_sales_document` (revisa ítems y saldo) → `convert_sales_document` a `invoice` (sensible).
- **Registrar un pago:** `get_receivables` o `get_sales_document` para el saldo → `register_client_payment` con monto, moneda, fecha, método y referencia (sensible).
- **Pedido del portal → proforma y compras:** prompt `pedido_a_proforma`, o:
  1. `get_client_order`; revisa que cada línea tenga proveedor (`set_order_line_supplier`) y precio.
  2. `convert_order_to_quotation` o `append_order_to_document`.
  3. `create_purchase_order` por proveedor.
- **El proveedor atrasa la producción:**
  1. `set_expected_ready_date` en los ítems de la orden de compra.
  2. `reschedule_milestone` (production_ready, ETA, entrega) con el motivo.
  3. `add_project_comment` con el resumen.
  4. Pregunta si avisar al cliente.
- **Cliente pregunta algo en el portal:**
  1. `list_cases` con lo que espera respuesta, luego `get_case`.
  2. Busca la respuesta (proyecto, producción, envíos).
  3. Propón el texto y envíalo con `reply_case` (sensible).
  4. `update_case` para cerrarlo.
- **Recordatorio:** `create_task` con `due_date` y `assignee`.

## 6. Límites
- Ygri **no envía correos ni WhatsApp.** Si el usuario quiere avisar a alguien fuera del portal, redacta el texto para que lo envíe él, o usa otra herramienta tuya si la tienes.
- **No hay PDF ni Excel desde aquí.** Comparte los enlaces públicos que devuelven las herramientas (cotización `/q/…`, anexo `/a/…`, reporte `/r/…`) o pide al usuario descargarlos desde Ygri.
- Las listas vienen paginadas y con límite (`limit`). Para conteos usa las herramientas de resumen (`get_projects_overview`, `get_dashboard`), no cuentes resultados de una búsqueda.

## 7. Áreas (llama `ygri_guide` con `topic`)
| topic | Qué cubre |
|---|---|
| `tasks` | Tareas, fechas clave (seguimientos), conversación del proyecto, agenda |
| `clients` | Clientes, saldo, usuarios del portal |
| `suppliers` | Proveedores, productos, precios por cantidad, hoja de vida |
| `catalog` | Catálogo, opciones, historial de precios |
| `projects` | Proyectos, etapas, visibilidad, solicitud del cliente |
| `sales` | Cotizaciones, proformas, facturas: campos, ciclo, visibilidad |
| `payments` | Pagos de clientes y a proveedores, cartera, cuentas por pagar |
| `purchasing` | Órdenes de compra |
| `production` | Producción: listo, fechas estimadas, atrasos |
| `packing` | Listas de empaque |
| `shipments` | Envíos y rastreo |
| `inspections` | Reportes de inspección |
| `orders` | Pedidos de clientes y su ciclo de vida |
| `cases` | Atención al cliente |
| `warranties` | Garantías |
| `documents` | Documentos y carpetas de clientes y proveedores |
| `emails` | Correos analizados |
