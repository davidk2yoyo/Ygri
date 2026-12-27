# Catálogo de herramientas de Ygri MCP

La herramienta `refresh_shipment_tracking` solo aparece si el servidor tiene `TRACK17_API_KEY`.

Generado desde `api/_lib/mcp/registry.js` con `node scripts/gen-mcp-docs.mjs` — no editar a mano.
171 herramientas. `*` = parámetro obligatorio. Las **sensibles** esperan aprobación con tokens de escritura.

## general — Guía, búsqueda global, equipo, tablero del día y aprobaciones

### `ygri_guide` — Guía de Ygri
lectura

READ THIS FIRST in every new conversation. Returns the guide to the business and the CRM: entities, how they connect, the workflows (client order → proforma → purchase orders → production → packing list → shipment → invoice/payments), rules for agents, and the list of topics. Call again with topic=<area> (e.g. sales, orders, payments) for the detailed guide of one area before working in it.

Parámetros: `topic` (general \| tasks \| clients \| suppliers \| catalog \| projects \| shipments \| inspections \| emails \| sales \| payments \| purchasing \| production \| packing \| orders \| warranties \| cases \| documents)

### `whoami` — Quién soy
lectura

The Ygri user this connection acts as, the token's permissions (read / write / full), today's date in the company's timezone, and what 'sensitive' means for this token.

Parámetros: —

### `list_team_members` — Equipo
lectura

The company's team members (Ygri users, excluding external inspectors) with their ids — use the names to assign tasks or @mention people.

Parámetros: —

### `search` — Búsqueda global
lectura

Search everything at once by text: clients, suppliers, projects, quotations/proformas/invoices (by number, client or project), purchase orders (PO number), client orders (reference), customer cases (CON-…), warranty claims (GAR-…) and catalog products. Accent- and typo-tolerant for names. Use it when you don't know what kind of thing the user is talking about.

Parámetros: `query`* (string), `limit_per_type` (integer)

### `get_dashboard` — Tablero del día
lectura

Today's operational picture in one call: overdue and due-today tasks, key dates in the next 7 days, client orders and customer cases waiting for the team, emails needing an answer, late production, warranty claims open, unread @mentions and actions waiting for approval. Start a daily review or 'what should I do today?' with this, then drill down with the specific tools.

Parámetros: `mine_only` (boolean)

### `get_approval_status` — Estado de una aprobación
lectura

Check an action that returned status pending_approval: pending, approved/executed (with its result), rejected, failed (with the error) or expired.

Parámetros: `approval_id`* (string)

### `list_pending_approvals` — Acciones esperando aprobación
lectura

Actions this user's agents queued that still wait for approval in Ygri (or recently decided ones with status=all).

Parámetros: `status` (pending \| all), `limit` (integer)

## tasks — Tareas, seguimientos (hitos/fechas), comentarios del proyecto y agenda

### `list_tasks` — Listar tareas
lectura

List tasks (to-dos) across the CRM or for one project, with project, client, stage, assignee and overdue flag. Defaults to open tasks. Use assignee='me' for the token owner's tasks, 'unassigned' for tasks without owner. Tasks with internal=true are team tasks not tied to a project.

Parámetros: `track_id` (string), `project_name` (string), `status` (open \| done \| all), `assignee` (string), `overdue` (boolean), `due_from` (string), `due_to` (string), `internal_only` (boolean), `search` (string), `limit` (integer)

### `get_task` — Ver tarea
lectura

Load one task by id with its project, client, stage and assignee.

Parámetros: `task_id`* (string)

### `create_task` — Crear tarea
escritura

Create a task. With a project (track_id or project_name) it is attached to the project's CURRENT stage, exactly like the Tasks page; without a project it is an internal team task. Only set due_date when the user gave a date (resolve relative dates like 'next Friday' against today in America/Bogota). assignee: name, id or 'me'.

Parámetros: `title`* (string), `track_id` (string), `project_name` (string), `due_date` (string), `assignee` (string)

### `update_task` — Editar tarea
escritura

Change a task's title, due date or assignee (same fields as the Tasks page edit form). Pass due_date null to clear it, assignee 'unassigned' to unassign. To complete a task use complete_task.

Parámetros: `task_id`* (string), `title` (string), `due_date` (string/null), `assignee` (string)

### `complete_task` — Completar / reabrir tarea
escritura

Mark a task as done (done=true, default) or reopen it (done=false). Uses the same RPC as the Tasks page checkbox.

Parámetros: `task_id`* (string), `done` (boolean)

### `list_milestones` — Listar fechas clave (seguimientos)
lectura

List key dates / follow-ups of projects (production ready, inspection, departure, ETA, balance payment, client delivery, custom), optionally for one project, a type or a date range. upcoming_days=N returns dates from today to today+N. days_until is negative for past dates. Milestones have no 'done' flag: a past date means it should have happened — confirm with the project.

Parámetros: `track_id` (string), `project_name` (string), `type` (production_ready \| inspection \| shipping_departure \| estimated_arrival \| payment_balance \| client_delivery \| custom), `from` (string), `to` (string), `upcoming_days` (integer), `limit` (integer)

### `create_milestone` — Agregar fecha clave
escritura

Add a key date / follow-up to a project (e.g. production ready on a date, inspection, departure, ETA, balance payment, client delivery). type 'custom' needs a label. reminder_days makes Ygri remind the team N days before. supplier links it to a supplier (e.g. production ready for supplier X).

Parámetros: `track_id` (string), `project_name` (string), `type`* (production_ready \| inspection \| shipping_departure \| estimated_arrival \| payment_balance \| client_delivery \| custom), `date`* (string), `label` (string), `notes` (string), `supplier_id` (string), `supplier_name` (string), `reminder_days` (integer)

### `reschedule_milestone` — Reprogramar fecha clave
escritura

Move a key date to a new date. A reason is required and the change is recorded in the milestone's date history (same as the Calendar page). Use this — not update_milestone — whenever the date changes.

Parámetros: `milestone_id`* (string), `new_date`* (string), `reason`* (string)

### `update_milestone` — Editar fecha clave
escritura

Edit a key date's label, notes, reminder or supplier. To change the DATE use reschedule_milestone (it keeps the history).

Parámetros: `milestone_id`* (string), `label` (string/null), `notes` (string/null), `reminder_days` (integer/null), `supplier_id` (string), `supplier_name` (string)

### `get_milestone_history` — Historial de una fecha clave
lectura

How many times a key date was moved, from what to what, and why — useful to see which suppliers keep delaying.

Parámetros: `milestone_id`* (string)

### `delete_milestone` — Eliminar fecha clave
**sensible** (aprobación), borra datos

Delete a key date (and its history). Prefer reschedule_milestone when the date only moved.

Parámetros: `milestone_id`* (string), `reason` (string)

### `list_project_activity` — Conversación y actividad del proyecto
lectura

The project's conversation feed: team comments and system events (stage changes, documents created, tasks…), newest first, as plain text. Page back with before=<created_at of the oldest one you have>.

Parámetros: `track_id` (string), `project_name` (string), `only_comments` (boolean), `before` (string), `limit` (integer)

### `add_project_comment` — Comentar en el proyecto
escritura

Post a comment in a project's internal team conversation (clients do NOT see it). mention: team member names/ids to @mention — they get a notification in Ygri. Use it to leave follow-up notes, summaries of calls/emails, or to ask a colleague something.

Parámetros: `track_id` (string), `project_name` (string), `text`* (string), `mention` (array), `document_id` (string)

### `list_my_mentions` — Mis menciones
lectura

Comments where the token owner was @mentioned, unread first — what colleagues are asking them.

Parámetros: `unread_only` (boolean), `limit` (integer)

### `get_agenda` — Agenda
lectura

Everything with a date in a window (default: today → 7 days ahead, plus anything overdue): open tasks, key dates/milestones and current stages whose due date falls in the window. Use it for 'what do we have this week?'.

Parámetros: `from` (string), `to` (string), `assignee` (string), `include_overdue` (boolean)

## clients — Clientes: fichas, contactos, saldo y usuarios del portal

### `search_clients` — Buscar clientes
lectura

Find clients by company name (accent- and typo-tolerant), contact person, email, city, country, tax id (NIT) or tag. Returns client ids — a client id is NOT a project id (projects are 'tracks'). Call get_client next for projects, documents and balance. Always search before create_client.

Parámetros: `query`* (string), `limit` (integer)

### `list_clients` — Listar clientes
lectura

List clients alphabetically, optionally filtered by country, city or tag, with paging (offset). Use search_clients to find a specific one by name.

Parámetros: `country` (string), `city` (string), `tag` (string), `limit` (integer), `offset` (integer)

### `get_client` — Ficha del cliente
lectura

Full client sheet: all fields, projects (track ids + status), proformas/invoices with total/paid/balance, balance per currency, open client orders, open customer cases, open warranty claims, portal users and recent email threads. Pass client_id or client_name.

Parámetros: `client_id` (string), `client_name` (string)

### `get_client_balance` — Saldo del cliente (cartera)
lectura

What a client owes: every proforma and invoice of the client's projects with total, paid (sum of registered payments) and balance, plus totals per currency. Quotations are not receivable and are excluded. Pass only_open=true to list just documents with a pending balance.

Parámetros: `client_id` (string), `client_name` (string), `only_open` (boolean)

### `create_client` — Crear cliente
escritura

Create a new client (company). Call search_clients first: if a likely duplicate exists the client is still created but the result lists possible_duplicates — tell the user. Returns client_id; create a project for it with create_project.

Parámetros: `company_name`* (string), `contact_person` (string), `email` (string), `phone` (string), `address` (string), `city` (string), `state` (string), `country` (string), `rut_nit` (string), `website` (string), `logo_url` (string), `tags` (array)

### `update_client` — Actualizar cliente
escritura

Update a client's fields. Send only the fields that change; send null to clear a field. tags replaces the whole list (read it first with get_client to add one). Returns the changed fields before/after.

Parámetros: `client_id` (string), `client_name` (string), `company_name` (string), `contact_person` (string), `email` (string), `phone` (string), `address` (string), `city` (string), `state` (string), `country` (string), `rut_nit` (string), `website` (string), `logo_url` (string), `tags` (array)

### `delete_client` — Eliminar cliente
**sensible** (aprobación), borra datos

Permanently delete a client, as the Delete button in Clients does. Fails if the client still has projects or other linked records. Only when the user explicitly asks; there is no undo.

Parámetros: `client_id` (string), `client_name` (string)

### `list_client_portal_users` — Usuarios del portal del cliente
lectura

The client's portal logins (/clientes): email, name, role, permissions, active flag and last login. Roles: admin, comercial, bodega, disenos, finanzas, custom.

Parámetros: `client_id` (string), `client_name` (string)

### `save_client_portal_user` — Crear/editar usuario del portal
**sensible** (aprobación)

Create (omit portal_user_id) or edit a client's portal login. The role sets the permissions preset (admin/comercial: everything incl. prices; bodega, disenos: no prices; finanzas: prices, orders, shipments, documents). Use role 'custom' with permissions to pick modules one by one; keys: prices, ordenes, envios, pedidos, documentos, reportes, consultas, proveedores, garantias, asistente, cotizaciones_ia. A password (min 8 chars) is required on create; on edit only send it to change it (that logs the user out). Tell the user the password you set — Ygri never shows it again.

Parámetros: `client_id` (string), `client_name` (string), `portal_user_id` (string), `email`* (string), `password` (string), `name` (string), `role` (admin \| comercial \| bodega \| disenos \| finanzas \| custom), `permissions` (object), `active` (boolean)

### `delete_client_portal_user` — Eliminar usuario del portal
**sensible** (aprobación), borra datos

Delete a client's portal login permanently. To only block access, use save_client_portal_user with active=false instead.

Parámetros: `client_id` (string), `client_name` (string), `portal_user_id`* (string)

## suppliers — Proveedores: fichas, productos, hoja de vida y documentos

### `search_suppliers` — Buscar proveedores
lectura

Find suppliers by name (accent/typo tolerant), contact, email, city/country, tag, or by a product they have quoted (e.g. 'safety glasses' finds suppliers whose quotation items match). Returns supplier ids; call get_supplier next. Always search before create_supplier.

Parámetros: `query`* (string), `limit` (integer)

### `list_suppliers` — Listar proveedores
lectura

List suppliers alphabetically, optionally filtered by country, city or tag, with paging (offset).

Parámetros: `country` (string), `city` (string), `tag` (string), `limit` (integer), `offset` (integer)

### `get_supplier` — Ficha del proveedor
lectura

Full supplier sheet: contact fields, products quoted from them (last supplier price/currency/MOQ), registered products, price tiers, purchase orders (number, status, project), clients that work with them, profile (hoja de vida) section summary and recent email threads. Pass supplier_id or supplier_name.

Parámetros: `supplier_id` (string), `supplier_name` (string), `products_limit` (integer)

### `create_supplier` — Crear proveedor
escritura

Create a supplier. Call search_suppliers first; if a likely duplicate exists it is still created but possible_duplicates is returned — tell the user. Returns supplier_id.

Parámetros: `name`* (string), `sales_person` (string), `email` (string), `wechat_or_whatsapp` (string), `website` (string), `address` (string), `city` (string), `state` (string), `country` (string), `tags` (array)

### `update_supplier` — Actualizar proveedor
escritura

Update a supplier's contact fields. Send only what changes; null clears a field; tags replaces the whole list.

Parámetros: `supplier_id` (string), `supplier_name` (string), `name` (string), `sales_person` (string), `email` (string), `wechat_or_whatsapp` (string), `website` (string), `address` (string), `city` (string), `state` (string), `country` (string), `tags` (array)

### `delete_supplier` — Eliminar proveedor
**sensible** (aprobación), borra datos

Permanently delete a supplier (as the Delete button in Suppliers). Fails if purchase orders or other records still reference it. Only when the user explicitly asks.

Parámetros: `supplier_id` (string), `supplier_name` (string)

### `list_supplier_products` — Productos de un proveedor
lectura

What a supplier sells: (1) quoted_products — every product ever quoted from them in Ygri (deduplicated, with the latest supplier price, currency, MOQ and how many times quoted), and (2) registered_products — the supplier's own product list (supplier_products, editable with save_supplier_product). Optional text filter.

Parámetros: `supplier_id` (string), `supplier_name` (string), `query` (string)

### `save_supplier_product` — Guardar producto del proveedor
escritura

Create (omit product_id) or update a product in the supplier's own product list (supplier_products): name, description, specifications, price, currency, unit, MOQ, tags, image. This is the supplier's offer, not the client catalog (see create_catalog_item).

Parámetros: `supplier_id` (string), `supplier_name` (string), `product_id` (string), `name` (string), `description` (string), `specifications` (string), `price` (number), `currency` (string), `unit` (string), `min_order_qty` (number), `tags` (array), `image_url` (string)

### `delete_supplier_product` — Eliminar producto del proveedor
**sensible** (aprobación), borra datos

Delete one product from a supplier's own product list (supplier_products). Does not touch quotations or the catalog.

Parámetros: `product_id`* (string)

### `list_supplier_price_tiers` — Escalas de precio del proveedor
lectura

The supplier's quantity price tiers (description, min/max qty, price, currency, notes), as in the supplier's Price Tiers tab.

Parámetros: `supplier_id` (string), `supplier_name` (string)

### `save_supplier_price_tier` — Guardar escala de precio del proveedor
escritura

Create (omit tier_id) or update a supplier price tier. description and price are required on create; min_qty defaults to 1; max_qty empty = no upper limit.

Parámetros: `supplier_id` (string), `supplier_name` (string), `tier_id` (string), `description` (string), `min_qty` (integer), `max_qty` (integer), `price` (number), `currency` (string), `notes` (string)

### `delete_supplier_price_tier` — Eliminar escala de precio
**sensible** (aprobación), borra datos

Delete one supplier price tier.

Parámetros: `tier_id`* (string)

### `get_supplier_profile` — Hoja de vida del proveedor
lectura

The supplier's profile ('hoja de vida') shown to clients in the portal: each section (proveedor, cumplimiento, empaques, etiquetado, garantias, produccion, calificacion, factura, lista_precios) with its free text, structured data, files, whether it is visible to clients, plus which clients see it (automatic audience = clients with a PO or order line with this supplier; extra_shares = clients it was shared with explicitly). Pass include_field_definitions=true to get the structured field keys you can fill with update_supplier_profile_section.

Parámetros: `supplier_id` (string), `supplier_name` (string), `section` (proveedor \| cumplimiento \| empaques \| etiquetado \| garantias \| produccion \| calificacion \| factura \| lista_precios), `include_field_definitions` (boolean)

### `update_supplier_profile_section` — Editar sección de la hoja de vida
escritura

Fill or edit one section of a supplier's profile. body = free 'Details' text; data = structured values merged into the existing ones (keys from get_supplier_profile include_field_definitions; calificacion uses 1–5 per criterion: quality, delivery, communication, compliance, price, packaging, aftersales, flexibility; factura uses {invoicing:'factura'|'no_factura'|'ambos'}). Does NOT change visibility — use set_supplier_profile_visibility for that.

Parámetros: `supplier_id` (string), `supplier_name` (string), `section`* (proveedor \| cumplimiento \| empaques \| etiquetado \| garantias \| produccion \| calificacion \| factura \| lista_precios), `body` (string), `data` (object), `replace_data` (boolean)

### `set_supplier_profile_visibility` — Mostrar/ocultar sección a los clientes
**sensible** (aprobación)

Turn a profile section's 'visible to this supplier's clients' switch on or off. When on, every client that works with the supplier (purchase order or order line) sees it in their portal. An empty section cannot be published. lista_precios is only shown to portal users with price permission.

Parámetros: `supplier_id` (string), `supplier_name` (string), `section`* (proveedor \| cumplimiento \| empaques \| etiquetado \| garantias \| produccion \| calificacion \| factura \| lista_precios), `visible`* (boolean)

### `share_supplier_profile` — Compartir hoja de vida con un cliente
**sensible** (aprobación)

Show chosen profile sections of a supplier to one specific client even if that client has never ordered from them (supplier_profile_shares). sections replaces the client's current list; an empty list removes the share.

Parámetros: `supplier_id` (string), `supplier_name` (string), `client_id` (string), `client_name` (string), `sections`* (array)

## catalog — Catálogo de productos, opciones e historial de precios

### `search_catalog` — Buscar en el catálogo
lectura

Search the product catalog (active items only) by item number / SKU or description (accent and typo tolerant). Returns catalog_item_id, item number, description, default price and how many quotation lines used it. Call get_catalog_item for options, price history and suppliers.

Parámetros: `query`* (string), `limit` (integer)

### `get_catalog_item` — Detalle de producto del catálogo
lectura

One catalog product: fields, options (packaging/box/color/logo extras with extra price), price history (client price, supplier price, currency, document number/type and date of each time it was quoted or invoiced), the suppliers that supplied it with their latest supplier price/currency/MOQ, and the latest quantity price tiers. Use this before quoting a product to reuse past prices. Pass catalog_item_id or item_number.

Parámetros: `catalog_item_id` (string), `item_number` (string), `history_limit` (integer)

### `create_catalog_item` — Crear producto en el catálogo
escritura

Add a product to the catalog, deduplicated exactly like a quotation save: if an active item with the same item number exists (or, without item number, the same description) the existing one is returned instead of creating a duplicate (already_existed=true). Returns catalog_item_id to use on quotation lines.

Parámetros: `item_number` (string), `description`* (string), `default_price` (number), `picture_url` (string)

### `update_catalog_item` — Actualizar producto del catálogo
escritura

Edit a catalog product's item number, description, default price or picture. Changing the item number fails if another active product already uses it (item numbers are unique). Does not change existing quotation lines.

Parámetros: `catalog_item_id`* (string), `item_number` (string), `description` (string), `default_price` (number), `picture_url` (string)

### `add_catalog_option` — Agregar opción a un producto
escritura

Add a selectable option to a catalog product (option_type packaging, box_type, color, logo or other) with an extra unit price (0 if none). Quotation lines can then pick it; its extra price is added to the line unless the line is all-inclusive.

Parámetros: `catalog_item_id`* (string), `option_type`* (packaging \| box_type \| color \| logo \| other), `label`* (string), `extra_price` (number)

### `delete_catalog_option` — Eliminar opción de un producto
**sensible** (aprobación), borra datos

Remove an option from a catalog product. Quotation lines that already used it keep their copy of the option.

Parámetros: `option_id`* (string)

## projects — Proyectos (tracks), etapas del flujo y visibilidad al cliente

### `search_projects` — Buscar proyectos
lectura

Find projects by name or by client name (accent- and typo-tolerant). Returns up to `limit` projects with id (track_id), name, status, client and current stage. Use the returned id as track_id in every project-scoped tool. For counts use get_projects_overview; for filtered lists use list_projects.

Parámetros: `query`* (string), `include_cancelled` (boolean), `limit` (integer)

### `list_projects` — Listar proyectos
lectura

List projects with filters: status, client, current stage name, owner (team member), creation date range. Paginated (offset/limit) and returns the exact total matching. Each row has track_id, name, status, client, current stage, owner and progress %. Use for questions like 'which projects are in production?' or 'projects of client X'.

Parámetros: `status` (active \| completed \| cancelled), `client_id` (string), `client_name` (string), `stage_name` (string), `owner_name` (string), `created_from` (string), `created_to` (string), `offset` (integer), `limit` (integer)

### `get_projects_overview` — Resumen de proyectos
lectura

Exact project counts: total, by status (active/completed/cancelled) and active projects by current stage. Use this — never your own counting of search results — for any 'how many projects' question.

Parámetros: —

### `get_project` — Ver proyecto
lectura

Full context of one project in one call: identity, client, owner, pipeline (current/next stage, days in stage, SLA), tasks, milestones, quotation/payment/inspection/shipment facts, recent conversation, email status, the client's request brief, plus the lists of its sales documents (quotations/proformas/invoices with ids, numbers and totals), purchase orders and client orders. Prefer this for any general question about a project.

Parámetros: `track_id` (string), `project_name` (string)

### `get_project_status` — Estado del proyecto
lectura

Only the deterministic status facts of a project (stage, days in stage, SLA status, task counts, milestones, quotation/payment/inspection/shipment summary) without conversation or email detail. Cheaper than get_project. Every fact carries a reliability tag; say so when a fact is not reliable.

Parámetros: `track_id` (string), `project_name` (string)

### `get_pipeline` — Etapas del proyecto
lectura

The project's workflow stages in order, each with status (not_started / in_progress / done / blocked), start, due and completion dates, and its track_stage_id. Use before jump_to_stage to see the stage names.

Parámetros: `track_id` (string), `project_name` (string)

### `list_workflows` — Flujos de trabajo
lectura

The workflow templates (e.g. Service, Product) and their stages in order with SLA days. Use it to learn the stage names before filtering list_projects by stage or moving a project with jump_to_stage, and to choose the workflow when creating a project.

Parámetros: —

### `create_project` — Crear proyecto
escritura

Create a new project for a client — the same RPC as the 'New Project' form (create_track_rpc). Search for the client first (search_clients) and check the client doesn't already have this project (list_projects with the client). workflow: 'Product' (goods to import, 8 stages) or 'Service' (4 stages); see list_workflows. The new project starts hidden from the client portal — use set_project_client_visibility to show it. Returns track_id and its pipeline.

Parámetros: `client_id` (string), `client_name` (string), `name`* (string), `workflow`* (Product \| Service), `remarks` (string), `owner_name` (string)

### `update_project` — Editar proyecto
escritura

Rename a project and/or edit its internal remarks. A rename is also copied to the project's quotations/proformas/invoices (they keep a text copy of the project name), exactly like renaming from the project panel. Cancelled projects can't be edited — reactivate first (set_project_status).

Parámetros: `track_id` (string), `project_name` (string), `name` (string), `remarks` (string)

### `advance_stage` — Completar etapa y avanzar
escritura

Complete the project's current stage and move to the next one — the 'Complete Stage' button (RPC complete_stage_and_advance). If it was the last stage, the whole project becomes completed. Check open tasks of the stage first (get_project) and tell the user if any remain.

Parámetros: `track_id` (string), `project_name` (string)

### `jump_to_stage` — Mover proyecto a una etapa
escritura

Move a project straight to a named stage. Forward: every stage up to it is marked done (RPC jump_to_stage, as 'Jump to stage' in the stage panel). Backward: stages are reset the way dragging the card on the Projects board does (later stages back to not_started). For a single step forward prefer advance_stage. Stage names: get_pipeline.

Parámetros: `track_id` (string), `project_name` (string), `stage_name`* (string)

### `set_project_status` — Cancelar o reactivar proyecto
escritura

Cancel a project (status 'cancelled', name gets the '[CANCELLED] ' prefix; data is kept) or reactivate a cancelled one (status 'active', prefix removed) — exactly like the Projects board. A project is 'completed' only by advancing past its last stage (advance_stage), not here. Confirm with the user before cancelling.

Parámetros: `track_id` (string), `project_name` (string), `status`* (cancelled \| active)

### `set_project_client_visibility` — Mostrar/ocultar proyecto al cliente
**sensible** (aprobación)

Show or hide a project in the client's portal (RPC admin_toggle_track_client_visibility, the eye toggle on the Projects board). When visible, the client sees the project as an order with its stage and the documents published to them. Documents and shipments have their own visibility.

Parámetros: `track_id` (string), `project_name` (string), `visible`* (boolean)

### `get_client_request` — Ver requerimiento del cliente
lectura

What the client asked for in this project (the 'Client request' tab): raw text, links, AI summary (products, quantities, key requirements, budget/terms, open questions), team notes, and attached files with their extracted text (trimmed). Read it before quoting.

Parámetros: `track_id` (string), `project_name` (string)

### `update_client_request` — Actualizar requerimiento del cliente
escritura

Edit the project's client request: the client's raw text, reference links, and the internal team notes (creates the request record if the project has none, as the tab does). Only the fields you send change. Use it to record what a client asked for by email/WhatsApp.

Parámetros: `track_id` (string), `project_name` (string), `raw_text` (string), `links` (array), `team_notes` (string), `append_team_note` (string)

## shipments — Envíos y rastreo

### `list_shipments` — Listar envíos
lectura

List shipments and samples, newest first — all of them, or for one project, filtered by status (pending, in_transit, customs, delivered, exception) or kind (shipment / sample). Use not_delivered=true for everything still on the way. Returns shipment_id, project, carrier, tracking number, status, latest detail and ETA.

Parámetros: `track_id` (string), `project_name` (string), `status` (pending \| in_transit \| customs \| delivered \| exception), `not_delivered` (boolean), `kind` (shipment \| sample), `limit` (integer)

### `get_shipment` — Ver envío
lectura

One shipment by id or tracking number: project, carrier, status, latest tracking detail, origin/destination, ETA and whether the client sees it. Call refresh_shipment_tracking first if the user wants the latest carrier status.

Parámetros: `shipment_id` (string), `tracking_number` (string)

### `create_shipment` — Registrar envío
escritura

Register a shipment or sample for a project, as the 'New Shipment' form does, and register the tracking number with 17Track. It is created HIDDEN from the client portal; publish it with set_shipment_client_visibility. Leave unknown fields empty — never guess carrier, dates or status. ZTO / SF Express / JD need the last 4 digits of the recipient phone in carrier_param for tracking.

Parámetros: `track_id` (string), `project_name` (string), `tracking_number`* (string), `carrier` (string), `carrier_param` (string), `kind` (shipment \| sample), `description` (string), `status` (pending \| in_transit \| customs \| delivered \| exception), `status_detail` (string), `origin` (string), `destination` (string), `estimated_delivery` (string)

### `update_shipment` — Editar envío
escritura

Edit a shipment's fields (tracking number, carrier, kind, description, status, detail, origin, destination, ETA). Only the fields you send change. Client visibility is changed with set_shipment_client_visibility.

Parámetros: `shipment_id` (string), `tracking_number` (string), `new_tracking_number` (string), `carrier` (string), `carrier_param` (string), `kind` (shipment \| sample), `description` (string), `status` (pending \| in_transit \| customs \| delivered \| exception), `status_detail` (string), `origin` (string), `destination` (string), `estimated_delivery` (string)

### `set_shipment_client_visibility` — Mostrar/ocultar envío al cliente
**sensible** (aprobación)

Show or hide a shipment in the client portal (the 'Visible to the client' checkbox). The client sees it only if the project is visible too.

Parámetros: `shipment_id` (string), `tracking_number` (string), `visible`* (boolean)

### `delete_shipment` — Eliminar envío
**sensible** (aprobación), borra datos

Delete a shipment record permanently (as the trash button). Only when the user explicitly asks.

Parámetros: `shipment_id` (string), `tracking_number` (string)

### `refresh_shipment_tracking` — Actualizar rastreo
escritura

Ask 17Track for the carrier's latest status of a shipment and save it (status, latest event detail, ETA or delivery date, origin/destination when empty) — the 'Refresh tracking' button. Use refresh_all=true to refresh every shipment that is not delivered yet (max 40).

Parámetros: `shipment_id` (string), `tracking_number` (string), `refresh_all` (boolean)

## inspections — Reportes de inspección

### `list_inspection_reports` — Listar reportes de inspección
lectura

List inspection reports (factory/product inspections), newest first, optionally for one project, by status (draft, approved, approved_with_observations, rejected) or supplier name. The status here is the ONLY source of truth for whether goods passed inspection — never infer it from the project stage.

Parámetros: `track_id` (string), `project_name` (string), `status` (draft \| approved \| approved_with_observations \| rejected), `supplier_name` (string), `limit` (integer)

### `get_inspection_report` — Ver reporte de inspección
lectura

One inspection report: status, supplier, inspector, visit date, the conclusion (summary, positives, risks, recommendations, recommended action), the scoring sections, the defects found, which other sections it has, and its public link (/r/<number>) that can be shared with the client.

Parámetros: `report_id` (string), `report_number` (string)

### `create_inspection_report` — Crear borrador de inspección
escritura

Open a new, empty inspection report draft (as the 'New Report' button): title, supplier, inspector, visit date and optionally the project. The report number is assigned automatically. The inspector fills it in Ygri's editor afterwards; agents can't write its content or approve it.

Parámetros: `title`* (string), `supplier_name` (string), `inspector_name` (string), `visit_date` (string), `track_id` (string), `project_name` (string)

## emails — Hilos de correo analizados (entrada desde n8n)

### `list_email_threads` — Listar correos
lectura

List analysed email threads, most recent first, with their AI summary, sentiment, priority, action items and whether they need a response. Filters: needs_response, priority (low/normal/high/urgent), status (active/resolved/archived), type (client/supplier), client, supplier, project, since date, or text in subject/summary/sender. Use needs_response=true to find emails waiting for an answer.

Parámetros: `needs_response` (boolean), `priority` (low \| normal \| high \| urgent), `status` (active \| resolved \| archived), `type` (client \| supplier), `client_id` (string), `client_name` (string), `supplier_id` (string), `supplier_name` (string), `track_id` (string), `project_name` (string), `since` (string), `text` (string), `limit` (integer)

### `get_email_thread` — Ver hilo de correo
lectura

One email thread with its analysis and its messages in order (sender, date, plain-text body trimmed to ~2000 characters each, attachment names). Read the summary first (list_email_threads) and open the thread only when you need the actual wording.

Parámetros: `thread_id`* (string), `max_messages` (integer)

### `update_email_thread` — Actualizar hilo de correo
escritura

Update an email thread: link it to a project (or unlink with unlink_project=true), set status (active / resolved / archived), needs_response, priority, or tick an action item done. Marking it resolved also sets needs_response=false (as 'Mark as resolved' does). This never sends an email.

Parámetros: `thread_id`* (string), `track_id` (string), `project_name` (string), `unlink_project` (boolean), `status` (active \| resolved \| archived), `needs_response` (boolean), `priority` (low \| normal \| high \| urgent), `action_item_index` (integer), `action_item_completed` (boolean)

## sales — Cotizaciones, proformas y facturas

### `list_sales_documents` — Listar cotizaciones / proformas / facturas
lectura

List quotations, proformas and commercial invoices (all live in one table, told apart by document_type). Filter by type, client, project, visibility to the client, creation date, text, or only documents with a pending balance. Proformas and invoices include paid and balance. Returns ids and quote_numbers to use with get_sales_document.

Parámetros: `document_type` (quotation \| proforma \| invoice), `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `show_to_client` (boolean), `created_from` (string), `created_to` (string), `search` (string), `only_with_balance` (boolean), `limit` (integer)

### `get_sales_document` — Ver cotización / proforma / factura
lectura

Full detail of one quotation, proforma or invoice: header, every item (with supplier cost, options and price tiers), the total breakdown (subtotal, commission, discount, total, deposit), payments and balance (proformas/invoices), cost and margin, linked purchase orders, packing list and technical annex, split parent/children, and the public link the client can open.

Parámetros: `quotation_id` (string), `quote_number` (string)

### `create_sales_document` — Crear cotización / proforma / factura
escritura

Create a quotation (default), proforma or invoice for a project, with all its items in one call. The number (YYYY-NN) is assigned automatically. Items are matched to the product catalog (or added to it). The total is computed by Ygri — never pass a total. Created HIDDEN from the client (show_to_client=false) unless publish=true; publishing later is set_sales_document_visibility. Never invent prices or quantities: ask the user. Returns the new id and quote_number.

Parámetros: `track_id` (string), `project_name` (string), `document_type` (quotation \| proforma \| invoice), `type` (product \| service), `currency` (USD \| COP \| EUR \| CNY \| HKD), `purpose` (string), `incoterm` (EXW \| FCA \| FAS \| FOB \| CFR \| CIF \| CPT \| CIP \| DAP \| DPU \| DDP), `incoterm_location` (string), `delivery_time` (string), `negotiation_term` (string), `deposit_pct` (number), `notes` (string), `internal_notes` (string), `commission_pct` (number), `show_commission` (boolean), `discount_type` (percentage \| fixed), `discount_value` (number), `valid_until` (string), `supplier_exchange_rate` (number), `items`* (array), `publish` (boolean)

### `update_sales_document` — Editar encabezado del documento
escritura

Change header fields of a quotation/proforma/invoice (currency, incoterm, terms, deposit, commission, discount, notes, validity…). Only the fields you send change. The total is recomputed. To change the document type use convert_sales_document; to publish use set_sales_document_visibility; for lines use the *_sales_document_item(s) tools.

Parámetros: `quotation_id` (string), `quote_number` (string), `type` (product \| service), `currency` (USD \| COP \| EUR \| CNY \| HKD), `purpose` (string), `incoterm` (EXW \| FCA \| FAS \| FOB \| CFR \| CIF \| CPT \| CIP \| DAP \| DPU \| DDP), `incoterm_location` (string), `delivery_time` (string), `negotiation_term` (string), `deposit_pct` (number), `notes` (string), `internal_notes` (string), `commission_pct` (number), `show_commission` (boolean), `discount_type` (percentage \| fixed), `discount_value` (number), `valid_until` (string), `supplier_exchange_rate` (number)

### `add_sales_document_items` — Agregar ítems al documento
escritura

Append lines to an existing quotation/proforma/invoice (existing lines are untouched). Items are matched to the catalog. The total is recomputed and returned.

Parámetros: `quotation_id` (string), `quote_number` (string), `items`* (array)

### `update_sales_document_item` — Editar un ítem del documento
escritura

Change one line of a document (quantity, price, description, supplier, cost, options, price tiers…). Get the item id from get_sales_document. Only the fields you send change; sending options or price_tiers replaces that list. The total is recomputed. Links to purchase orders / packing lists are kept (their own quantities are NOT changed — say so to the user if quantity changed).

Parámetros: `item_id`* (string), `description` (string), `item_number` (string), `quantity` (integer), `price` (number), `catalog_item_id` (string), `picture_url` (string), `supplier_id` (string), `supplier_name` (string), `supplier_price` (number), `supplier_currency` (USD \| COP \| EUR \| CNY \| HKD), `supplier_exchange_rate` (number), `moq` (integer), `all_inclusive` (boolean), `client_ref` (string), `client_order_line_id` (string), `price_tiers` (array), `options` (array)

### `remove_sales_document_item` — Quitar un ítem del documento
**sensible** (aprobación), borra datos

Delete one line from a document. If the line is used by a purchase order, packing list or client order line, it refuses unless unlink=true (those rows stay but lose their link). The total is recomputed. Get the item id from get_sales_document.

Parámetros: `item_id`* (string), `unlink` (boolean), `reason` (string)

### `convert_sales_document` — Convertir documento (cotización → proforma → factura)
**sensible** (aprobación)

Promote a document in place: quotation → proforma → commercial invoice (same id and number, like the 'Promote' button). Going back is allowed but unusual. Converting away from a quotation drops what only quotations have: validity date, MOQ and volume price tiers. Payments can be registered on proformas and invoices.

Parámetros: `quotation_id` (string), `quote_number` (string), `to`* (quotation \| proforma \| invoice), `reason` (string)

### `set_sales_document_visibility` — Publicar u ocultar documento al cliente
**sensible** (aprobación)

Publish a quotation/proforma/invoice to the client's portal (they see it with its total, payments and balance) or hide it again. The client only sees it if the project itself is also visible to them — the result warns when it isn't.

Parámetros: `quotation_id` (string), `quote_number` (string), `visible`* (boolean), `reason` (string)

## payments — Pagos de clientes y a proveedores, cartera y cuentas por pagar

### `list_client_payments` — Pagos de clientes
lectura

Client payments received on proformas/invoices. Filter by document, client, project or date range. Returns each payment with its document number. For what is still owed use get_receivables.

Parámetros: `quotation_id` (string), `quote_number` (string), `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `date_from` (string), `date_to` (string), `limit` (integer)

### `register_client_payment` — Registrar pago de cliente
**sensible** (aprobación)

Record a payment received from the client on a proforma or invoice (not on a quotation). Only record payments the user confirmed were actually received. Returns the new payment and the updated balance.

Parámetros: `quotation_id` (string), `quote_number` (string), `amount`* (number), `currency` (USD \| COP \| EUR \| CNY \| HKD), `payment_date` (string), `method` (string), `reference` (string), `notes` (string), `receipt_url` (string), `receipt_file_name` (string), `reason` (string)

### `update_client_payment` — Corregir pago de cliente
**sensible** (aprobación)

Correct a recorded client payment (amount, date, method, reference, notes). Get the payment id from list_client_payments or get_sales_document.

Parámetros: `payment_id`* (string), `amount` (number), `payment_date` (string), `method` (string), `reference` (string), `notes` (string), `reason` (string)

### `move_client_payment` — Mover pago a otra factura
**sensible** (aprobación)

Move all or part of a client payment to another proforma/invoice of the SAME project (e.g. after a split). A partial move keeps the remainder on the original document. Date, method, reference and receipt travel with it.

Parámetros: `payment_id`* (string), `to_quotation_id` (string), `to_quote_number` (string), `amount` (number), `reason` (string)

### `delete_client_payment` — Eliminar pago de cliente
**sensible** (aprobación), borra datos

Delete a recorded client payment (e.g. registered by mistake). Prefer update_client_payment for corrections.

Parámetros: `payment_id`* (string), `reason` (string)

### `list_supplier_payments` — Pagos a proveedores
lectura

Payments made to suppliers on purchase orders. Filter by purchase order, supplier, project or date range. For what is still owed use get_payables.

Parámetros: `purchase_order_id` (string), `po_number` (string), `supplier_id` (string), `supplier_name` (string), `track_id` (string), `project_name` (string), `date_from` (string), `date_to` (string), `limit` (integer)

### `register_supplier_payment` — Registrar pago a proveedor
**sensible** (aprobación)

Record a payment made to a supplier on a purchase order. Only record payments the user confirmed were made. Returns the updated PO balance.

Parámetros: `purchase_order_id` (string), `po_number` (string), `amount`* (number), `currency` (USD \| COP \| EUR \| CNY \| HKD), `payment_date` (string), `method` (string), `reference` (string), `notes` (string), `receipt_url` (string), `receipt_file_name` (string), `reason` (string)

### `delete_supplier_payment` — Eliminar pago a proveedor
**sensible** (aprobación), borra datos

Delete a recorded supplier payment (e.g. registered by mistake).

Parámetros: `payment_id`* (string), `reason` (string)

### `get_receivables` — Cartera (cuentas por cobrar)
lectura

What clients still owe: every proforma and invoice with total, paid and balance, plus totals per client and currency. Quotations never count. Optionally one client. Amounts are per currency (never added across currencies).

Parámetros: `client_id` (string), `client_name` (string), `include_paid` (boolean), `include_hidden` (boolean)

### `get_payables` — Cuentas por pagar a proveedores
lectura

What we still owe suppliers: every purchase order (except cancelled) with total (Σ price × qty), paid and balance, plus totals per supplier and currency. Optionally one supplier or project.

Parámetros: `supplier_id` (string), `supplier_name` (string), `track_id` (string), `project_name` (string), `include_paid` (boolean)

## purchasing — Órdenes de compra a proveedores

### `list_purchase_orders` — Listar órdenes de compra
lectura

List purchase orders (POs) to suppliers, newest first, with total, paid, balance and production readiness (ready/total items). Filter by supplier, project, sales document or status (draft = not yet placed, placed = placed with the supplier, completed, cancelled). Returns each PO's id and po_number — use get_purchase_order for items.

Parámetros: `supplier_id` (string), `supplier_name` (string), `track_id` (string), `project_name` (string), `quotation_id` (string), `quote_number` (string), `status` (draft \| placed \| completed \| cancelled), `open_only` (boolean), `limit` (integer)

### `get_purchase_order` — Ver orden de compra
lectura

Full purchase order: supplier (with contact), project, source sales document, every item (qty, supplier price, line total, ready / expected ready date / late, internal production note), totals (total, paid, balance), supplier payments and production photos. Item ids returned here are what update_purchase_order_item and the production tools take.

Parámetros: `purchase_order_id` (string), `po_number` (string)

### `create_purchase_order` — Crear orden de compra
escritura

Create purchase order(s) from a sales document (quotation/proforma/invoice), exactly like Ygri's 'New Purchase Order' screen: items are copied from the document's items that have a supplier, priced at the SUPPLIER price (quotation_items.supplier_price, not the client price), in the supplier's currency. One PO is created per supplier. Pass supplier_id/supplier_name to order only that supplier's items, and/or quotation_item_ids to order only some items. If a PO for the same document and supplier already exists, it is NOT duplicated — it is returned under already_existing (use add_purchase_order_items or add_missing_to_purchase_orders to extend it). New POs start as status draft. Next: get_purchase_order, then place_purchase_order once confirmed with the supplier.

Parámetros: `quotation_id` (string), `quote_number` (string), `supplier_id` (string), `supplier_name` (string), `quotation_item_ids` (array), `allow_duplicate` (boolean)

### `update_purchase_order` — Editar orden de compra
escritura

Change a purchase order's internal notes (delivery time, negotiated terms, remarks) and/or move it to status draft or completed (completed = everything received from the supplier). To mark it placed with the supplier use place_purchase_order; to cancel use cancel_purchase_order.

Parámetros: `purchase_order_id` (string), `po_number` (string), `notes` (string), `status` (draft \| completed)

### `place_purchase_order` — Marcar orden como colocada con el proveedor
**sensible** (aprobación)

Mark a purchase order as placed with the supplier (status 'placed'): it means the order was confirmed/sent to the supplier and production starts. Use only once the user confirms the order went to the supplier. Ygri does not email the supplier itself.

Parámetros: `purchase_order_id` (string), `po_number` (string), `notes` (string), `reason` (string)

### `cancel_purchase_order` — Cancelar orden de compra
**sensible** (aprobación)

Cancel a purchase order (status 'cancelled'). Items, payments and photos are kept. Its items then no longer count as production in progress.

Parámetros: `purchase_order_id` (string), `po_number` (string), `reason` (string)

### `delete_purchase_order` — Eliminar orden de compra
**sensible** (aprobación), borra datos

Permanently delete a purchase order and its items and photos. Refused when the PO has supplier payments or is not a draft — cancel it instead (cancel_purchase_order). Prefer cancelling.

Parámetros: `purchase_order_id` (string), `po_number` (string), `reason` (string)

### `add_purchase_order_items` — Agregar ítems a una orden de compra
escritura

Add items to an existing purchase order. Either from its sales document (quotation_item_ids — copied at the supplier price, keeping the links so production readiness reaches the client documents), or free items (item_number/description/quantity/price in the PO currency). Prefer add_missing_to_purchase_orders when the goal is 'everything on the proforma must be in production'.

Parámetros: `purchase_order_id` (string), `po_number` (string), `quotation_item_ids` (array), `items` (array)

### `update_purchase_order_item` — Editar ítem de orden de compra
escritura

Change one purchase-order item: quantity, supplier unit price, internal production note, expected ready date, or ready state (ready=true stamps it ready now; ready=false clears it). For bulk production updates use mark_production_ready / set_expected_ready_date.

Parámetros: `item_id`* (string), `quantity` (integer), `price` (number), `notes` (string), `expected_ready_date` (string), `ready` (boolean)

### `remove_purchase_order_item` — Quitar ítem de orden de compra
**sensible** (aprobación), borra datos

Delete one item from a purchase order (its production status is lost). Use when a product is no longer ordered from this supplier.

Parámetros: `item_id`* (string), `reason` (string)

### `find_missing_in_purchase_orders` — Productos sin orden de compra
lectura

For a project, list the products on its proformas/invoices (or its latest quotation when there is no proforma yet) that are NOT in any purchase order — so they can't be tracked in production or marked ready. Grouped by supplier, saying whether that supplier already has a PO in the project. Same check as the project's Production tab. Fix with add_missing_to_purchase_orders.

Parámetros: `track_id` (string), `project_name` (string)

### `add_missing_to_purchase_orders` — Agregar faltantes a producción
escritura

Close the gap found by find_missing_in_purchase_orders for a project: each missing product is added to its supplier's existing PO in the project, and a new draft PO is created for suppliers that have none. Exactly the 'Agregar a producción' button of the Production tab. Returns what was added.

Parámetros: `track_id` (string), `project_name` (string)

## production — Producción: ítems listos, fechas estimadas, faltantes

### `get_production_status` — Estado de producción
lectura

Production status of a project (or of one proforma/invoice inside it): per supplier purchase order, every product with ready / expected ready date / late / internal note, plus totals (ready, pending, late, % ready) and per-document counts when the project has several proformas/invoices. Also reports how many document products are missing from purchase orders (see find_missing_in_purchase_orders). Pass a project, or a sales document (its project is used and items are limited to that document).

Parámetros: `track_id` (string), `project_name` (string), `quotation_id` (string), `quote_number` (string), `include_cancelled` (boolean)

### `list_late_production` — Producción atrasada
lectura

Across all projects (or one supplier/project): production items not ready whose expected ready date has passed — the items to chase with suppliers. Optionally also items due within the next N days, and pending items with no expected date at all. Cancelled purchase orders are ignored. Each row has the item id (for set_expected_ready_date / mark_production_ready), PO number, supplier, project.

Parámetros: `supplier_id` (string), `supplier_name` (string), `track_id` (string), `project_name` (string), `due_within_days` (integer), `include_without_date` (boolean), `limit` (integer)

### `mark_production_ready` — Marcar producción como lista
escritura

Tick production items as ready (stamps ready_at now) — or un-tick them with ready=false. Target specific item_ids, or every pending item of one purchase order (purchase_order_id / po_number). Ready items count for the client: they appear as ready in the portal and in the 'ready items' value of their proforma/invoice.

Parámetros: `item_ids` (array), `purchase_order_id` (string), `po_number` (string), `ready` (boolean)

### `set_expected_ready_date` — Fecha estimada de producción
escritura

Set (or clear with an empty string) the supplier's expected ready date on production items: specific item_ids, or all pending items of one purchase order. Use after a supplier gives or changes a date; late items are those whose date has passed.

Parámetros: `item_ids` (array), `purchase_order_id` (string), `po_number` (string), `expected_ready_date`* (string)

### `set_production_note` — Comentario de producción
escritura

Write the internal production comment of one production item (staff only — never shown to the client). Replaces the current note; empty string clears it.

Parámetros: `item_id`* (string), `note`* (string)

### `add_production_photo` — Agregar foto de producción
**sensible** (aprobación)

Attach a production photo (from a public image URL) to a purchase order, as the Production tab does. The photo is stored in Ygri and is VISIBLE TO THE CLIENT in their portal, so only use real photos of their goods.

Parámetros: `purchase_order_id` (string), `po_number` (string), `photo_url`* (string), `caption` (string), `reason` (string)

## packing — Listas de empaque

### `list_packing_lists` — Listar listas de empaque
lectura

List packing lists, newest first, with their sales document, project, mode, client visibility and totals (cartons, units, CBM, weights). Filter by project or client.

Parámetros: `track_id` (string), `project_name` (string), `client_id` (string), `client_name` (string), `limit` (integer)

### `get_packing_list` — Ver lista de empaque
lectura

Full packing list: header (number, title, mode, visibility, notes), sales document and project, every row (ref, description, color, units, cartons, carton dimensions, CBM, NW, GW, supplier), per-supplier totals (by_supplier mode) and grand totals. Find it by id, PL number, or its sales document.

Parámetros: `packing_list_id` (string), `pl_number` (string), `quotation_id` (string), `quote_number` (string)

### `create_packing_list` — Crear lista de empaque
escritura

Create the packing list of a sales document (normally the proforma or invoice being shipped). Only one per document — if it exists, it is returned instead. By default its rows are pre-filled from the document items (ref, description, color, units, supplier), like the editor's 'Import items from quote'; cartons, dimensions, CBM and weights still have to be filled from the supplier's packing info (update_packing_list_item / set_packing_list_supplier_totals). Starts hidden from the client.

Parámetros: `quotation_id` (string), `quote_number` (string), `mode` (detailed \| by_supplier), `import_items` (boolean), `title` (string), `notes` (string)

### `update_packing_list` — Editar lista de empaque
escritura

Change a packing list's title, notes or mode (detailed / by_supplier). Client visibility is set_packing_list_visibility.

Parámetros: `packing_list_id` (string), `pl_number` (string), `quotation_id` (string), `quote_number` (string), `title` (string), `notes` (string), `mode` (detailed \| by_supplier)

### `set_packing_list_visibility` — Publicar u ocultar lista de empaque al cliente
**sensible** (aprobación)

Publish (visible=true) or hide a packing list in the client portal. The client sees it only if its project is also visible to them.

Parámetros: `packing_list_id` (string), `pl_number` (string), `quotation_id` (string), `quote_number` (string), `visible`* (boolean), `reason` (string)

### `add_packing_list_items` — Agregar filas a lista de empaque
escritura

Append rows to a packing list: explicit rows (with cartons, dimensions, weights…), and/or rows imported from its sales document (from_document_item_ids, or from_document_all=true for every item). CBM is computed from L×W×H×cartons when not given.

Parámetros: `packing_list_id` (string), `pl_number` (string), `quotation_id` (string), `quote_number` (string), `items` (array), `from_document_item_ids` (array), `from_document_all` (boolean)

### `update_packing_list_item` — Editar fila de lista de empaque
escritura

Change one packing-list row (units, cartons, carton dimensions, CBM, weights, color, description, supplier). Fields not sent stay as they are. If dimensions or cartons change and cbm is not sent, CBM is recomputed.

Parámetros: `item_id`* (string), `quotation_item_id` (string), `item_number` (string), `description` (string), `color` (string), `qty` (integer), `carton_qty` (integer), `length_cm` (number), `width_cm` (number), `height_cm` (number), `cbm` (number), `nw` (number), `gw` (number), `supplier_id` (string), `supplier_name` (string)

### `remove_packing_list_items` — Quitar filas de lista de empaque
**sensible** (aprobación), borra datos

Delete rows from a packing list by their ids (from get_packing_list).

Parámetros: `item_ids`* (array), `reason` (string)

### `set_packing_list_supplier_totals` — Totales por proveedor (lista de empaque)
escritura

For packing lists in by_supplier mode: set the consolidated figures one supplier gave for its whole shipment (cartons, CBM, net and gross weight). Replaces that supplier's figures only; other suppliers are untouched. Identify the supplier by supplier_id or by the supplier name exactly as it appears in the packing list.

Parámetros: `packing_list_id` (string), `pl_number` (string), `quotation_id` (string), `quote_number` (string), `supplier_id` (string), `supplier_name` (string), `carton_qty` (integer), `cbm` (number), `nw` (number), `gw` (number)

## orders — Pedidos de clientes (portal y cargados por el equipo)

### `list_client_orders` — Listar pedidos de clientes
lectura

List client orders (purchase requests a client uploaded in the portal or staff loaded), newest first. Filter by client, status, source, project, or only those with client activity staff hasn't seen yet (unseen_only). Statuses: submitted (new from the client), in_review (we're working on it), draft, quoted (quotation sent, waiting for the client), changes_requested (client asked for changes), confirmed (client accepted), ordered (bought from suppliers), closed. Returns order ids — then call get_client_order.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `status` (submitted \| in_review \| draft \| quoted \| changes_requested \| confirmed \| ordered \| closed), `source` (portal \| portal_manual \| staff), `unseen_only` (boolean), `limit` (integer)

### `get_client_order` — Ver pedido de cliente
lectura

One client order with every line (id, product, supplier as typed + matched supplier_id, refs, colour, qty, client price, brand/marking/packaging, match_status), its event log (who did what, client comments), linked project and document, and line problems (lines without a name/ref or without qty). Does NOT mark it as seen — call mark_client_order_seen after you've handled it.

Parámetros: `order_id` (string), `reference` (string), `events_limit` (integer)

### `mark_client_order_seen` — Marcar pedido como visto
escritura

Mark a client order as seen by staff (clears its 'unseen client activity' flag), exactly like opening it in Ygri. Internal only.

Parámetros: `order_id` (string), `reference` (string)

### `create_client_order` — Registrar pedido de cliente
escritura

Record an order a client sent us by e-mail/WhatsApp/phone (source 'staff', status draft) with its lines. Use this instead of re-typing it in the portal. Afterwards: match suppliers (set_order_line_supplier), then convert_order_to_quotation or add_order_to_new_document. The client will see the order in their portal.

Parámetros: `client_id` (string), `client_name` (string), `reference` (string), `lines`* (array), `comment` (string)

### `set_order_line_supplier` — Asignar proveedor a líneas del pedido
escritura

Link order lines to a real supplier record (sets supplier_id only; the supplier name the client typed is kept). Pass line_ids, or supplier_typed to update every line of the order whose typed supplier equals that text. Do this before converting the order so items get the right supplier.

Parámetros: `order_id` (string), `reference` (string), `supplier_id` (string), `supplier_name` (string), `line_ids` (array), `supplier_typed` (string)

### `update_client_order_lines` — Editar líneas del pedido
**sensible** (aprobación)

Edit, add or remove lines of a client order, as staff does in Ygri ('the client will see it'). updates: [{line_id, ...fields}] (fields you send replace those values); add: new lines; remove_line_ids: lines to delete. Uses the same revision lock as the UI: if the client changed the order in between, it fails — reload with get_client_order and retry. Logs a 'lines_edited' event with the diff.

Parámetros: `order_id` (string), `reference` (string), `updates` (array), `add` (array), `remove_line_ids` (array), `expected_revision` (integer)

### `comment_on_client_order` — Comentar en el pedido (visible al cliente)
**sensible** (aprobación)

Post a comment on a client order's history. The client sees it in the portal — use it to answer or ask the client something about their order.

Parámetros: `order_id` (string), `reference` (string), `comment`* (string)

### `set_client_order_status` — Cambiar estado del pedido
**sensible** (aprobación)

Change a client order's status (the client sees it). Values: submitted, in_review, draft, quoted, changes_requested, confirmed, ordered, closed. Usual flow: submitted → in_review → quoted (use send_order_quotation_to_client, which also publishes the document) → confirmed (client accepts in the portal) → ordered (purchase orders placed) → closed. Optional note is logged with it.

Parámetros: `order_id` (string), `reference` (string), `status`* (submitted \| in_review \| draft \| quoted \| changes_requested \| confirmed \| ordered \| closed), `note` (string)

### `convert_order_to_quotation` — Pedido → proyecto + cotización
escritura

For an order with NO project yet: create a new project for the client and a draft quotation (USD) with one item per order line (client price as price, client refs, colour/packaging/marking as options; products resolved in the catalog). Lines get match_status 'matched', the order goes to in_review. The project stays hidden from the client and nothing is sent — review/price the quotation (sales tools), then send_order_quotation_to_client. Suppliers: each line's supplier_id, else supplier_map, else an exact name match; unresolved names are returned as warnings.

Parámetros: `order_id` (string), `reference` (string), `project_name` (string), `workflow` (Product \| Service), `supplier_map` (object)

### `add_order_to_new_document` — Pedido → documento nuevo en proyecto existente
escritura

Attach an order (typically an addition) to an EXISTING project of the same client by creating a NEW proforma or invoice there, born hidden from the client, with the chosen lines (all by default). Append-only, total recalculated. The order is linked to the project/document and goes to in_review.

Parámetros: `order_id` (string), `reference` (string), `track_id` (string), `project_name` (string), `doc_type` (proforma \| invoice), `label` (string), `line_ids` (array), `supplier_map` (object)

### `append_order_to_document` — Agregar pedido a documento existente
escritura

Append an order's lines (all by default) as NEW items at the end of an existing quotation/proforma/invoice of an existing project of the same client. Nothing already in the document is changed or removed; the total is recalculated. If the document is visible to the client they will see the new items, so on write-scope tokens the call waits for approval — pass hide_while_editing true to hide it first (then it runs directly).

Parámetros: `order_id` (string), `reference` (string), `track_id` (string), `project_name` (string), `quotation_id`* (string), `line_ids` (array), `hide_while_editing` (boolean), `supplier_map` (object)

### `send_order_quotation_to_client` — Enviar cotización del pedido al cliente
**sensible** (aprobación)

Publish the order's quotation and its project to the client portal and set the order to 'quoted' (the client can then accept or request changes there). Optional note is shown to the client.

Parámetros: `order_id` (string), `reference` (string), `note` (string)

### `unlink_client_order_project` — Desvincular pedido del proyecto
escritura

Disconnect an order from its project and document WITHOUT deleting either, so it can be converted again. Logs a 'project_unlinked' event.

Parámetros: `order_id` (string), `reference` (string)

### `delete_client_order` — Borrar pedido
**sensible** (aprobación), borra datos

Delete a client order with its lines and history (cannot be undone). The linked project and quotation are NOT deleted; the hidden copy of the client's file in their documents is.

Parámetros: `order_id` (string), `reference` (string)

## warranties — Garantías: reclamos y reglas

### `list_warranty_claims` — Listar reclamos de garantía
lectura

List warranty claims (GAR-…), newest first. Statuses: open (received, to review), sent_supplier (asked the supplier), answered (supplier answered), resolved, rejected. status 'active' = open + sent_supplier + answered. Filter by client/project. Then get_warranty_claim.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `status` (open \| sent_supplier \| answered \| resolved \| rejected \| active), `limit` (integer)

### `get_warranty_claim` — Ver reclamo de garantía
lectura

One warranty claim with its items (problem, dates, photos/videos in media, supplier question/answer, resolution) and, per item, the coverage verdict from the client's warranty rules (in = covered, out = expired, defects = factory defects only, unknown = no rule or missing reception date).

Parámetros: `claim_id` (string), `claim_number` (string)

### `create_warranty_claim` — Crear reclamo de garantía
**sensible** (aprobación)

Open a warranty claim on behalf of a client (created_by_type staff), optionally with items. The client sees it in their portal. Returns the GAR-… number.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `items` (array)

### `update_warranty_internal` — Notas internas de garantía
escritura

Internal-only changes the client does not see: the claim's staff_notes and, per item, the question we ask the supplier (supplier_question).

Parámetros: `claim_id` (string), `claim_number` (string), `staff_notes` (string), `items` (array)

### `update_warranty_claim` — Actualizar reclamo de garantía
**sensible** (aprobación)

Update a claim as staff does in Ygri: status (open, sent_supplier, answered, resolved, rejected), supplier_review_date, staff_notes, edit items (supplier_answer, resolution replace/credit/repair/rejected, any item field), add items, remove items. The client sees status, review date, items, supplier answers and resolutions. Typical flow: open → sent_supplier (questions sent) → answered (record supplier_answer per item) → resolved/rejected (set resolution per item).

Parámetros: `claim_id` (string), `claim_number` (string), `status` (open \| sent_supplier \| answered \| resolved \| rejected), `supplier_review_date` (string), `staff_notes` (string), `items` (array), `add_items` (array), `remove_item_ids` (array)

### `delete_warranty_claim` — Borrar reclamo de garantía
**sensible** (aprobación), borra datos

Delete a warranty claim and its items (cannot be undone).

Parámetros: `claim_id` (string), `claim_number` (string)

### `list_warranty_rules` — Reglas de garantía del cliente
lectura

The warranty rules of one client (per brand and/or product keywords): months of coverage, report-within-hours, or factory-defects-only. The most specific rule wins (brand+product > product > brand > general). Use check_warranty_coverage to evaluate a product.

Parámetros: `client_id` (string), `client_name` (string)

### `check_warranty_coverage` — ¿Está en garantía?
lectura

Evaluate whether a product a client reports is still under warranty, using that client's rules (same verdict the portal shows). Needs the brand and/or product name and the date the client received it.

Parámetros: `client_id` (string), `client_name` (string), `product_name` (string), `brand` (string), `received_at` (string), `complaint_date` (string)

### `save_warranty_rule` — Crear/editar regla de garantía
**sensible** (aprobación)

Create (no rule_id) or edit a client's warranty rule. kind months → months required; hours → report_hours required; defects → factory defects only. product_match = comma-separated keywords. A rule with no brand and no product applies to everything. The client sees its rules in the portal.

Parámetros: `client_id` (string), `client_name` (string), `rule_id` (string), `brand` (string), `product_match` (string), `kind`* (months \| hours \| defects), `months` (integer), `report_hours` (integer), `requires_label` (boolean), `notes` (string)

### `delete_warranty_rule` — Borrar regla de garantía
**sensible** (aprobación), borra datos

Delete one warranty rule of a client.

Parámetros: `rule_id`* (string)

## cases — Atención al cliente: consultas, aprobaciones, fichas técnicas

### `list_cases` — Listar consultas de clientes
lectura

List customer-attention cases (technical queries, datasheet requests, design approvals, questions, comments), most recent activity first. status: open = waiting for OUR answer, answered = waiting for the client, closed. waiting_for_us = open cases whose last message is from the client. Filter by client, project, kind, approval. Returns case ids/numbers (CON-…) — then get_case.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `status` (open \| answered \| closed \| active), `kind` (technical \| datasheet \| design \| question \| comment), `approval` (pending \| approved \| changes), `waiting_for_us` (boolean), `limit` (integer)

### `get_case` — Ver consulta
lectura

One case with its full thread, including internal staff notes (is_internal: true — the client never sees those). Use before replying.

Parámetros: `case_id` (string), `case_number` (string)

### `create_case` — Registrar consulta / interacción
escritura

Log a conversation with a client that happened outside the portal (phone, WhatsApp, e-mail, meeting) or open a new topic. By default it is INTERNAL (visible_to_client false) and closed as a record; set keep_open to track it as a pending item. To create one the client sees in the portal use visible_to_client true (that needs approval on write-scope tokens: use create_visible_case instead).

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `kind` (technical \| datasheet \| design \| question \| comment), `channel` (portal \| phone \| whatsapp \| email \| meeting), `subject`* (string), `body` (string), `product_name` (string), `product_ref` (string), `keep_open` (boolean), `attachments` (array)

### `create_visible_case` — Abrir consulta visible al cliente
**sensible** (aprobación)

Open a case the client sees in their portal (e.g. ask them to approve a design: ask_approval true). The first message is visible to the client. Status becomes 'answered' (waiting for the client).

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `kind` (technical \| datasheet \| design \| question \| comment), `channel` (portal \| phone \| whatsapp \| email \| meeting), `subject`* (string), `body`* (string), `product_name` (string), `product_ref` (string), `ask_approval` (boolean), `attachments` (array)

### `reply_case` — Responder consulta al cliente
**sensible** (aprobación)

Reply to a case; the client sees the reply in the portal and the case becomes 'answered' (first_reply_at is recorded for client-opened cases). ask_approval true turns it into an approval request (approval = pending). For a note only staff should see, use add_case_internal_note.

Parámetros: `case_id` (string), `case_number` (string), `body`* (string), `ask_approval` (boolean), `attachments` (array)

### `add_case_internal_note` — Nota interna en consulta
escritura

Add an internal staff note to a case (is_internal: true). The client never sees it and the case status does not change.

Parámetros: `case_id` (string), `case_number` (string), `body`* (string), `attachments` (array)

### `update_case` — Actualizar consulta
escritura

Close or reopen a case, clear its approval flag, or fix its subject / linked project / product. close: status closed + closed_at; reopen: status open.

Parámetros: `case_id` (string), `case_number` (string), `action` (close \| reopen \| clear_approval), `subject` (string), `track_id` (string), `project_name` (string), `unlink_project` (boolean), `product_name` (string), `product_ref` (string)

## documents — Documentos y archivos de clientes y proveedores

### `list_client_documents` — Listar documentos del cliente
lectura

List a client's documents (BL, certificates, packing lists, invoices, the client's own order files, …), newest first, with show_to_client (whether the client sees it in the portal). Filter by project, shipment, sales document (quotation_id), folder, type. Pass a project alone to list that project's documents. Use get_document_link to get a download link.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `shipment_id` (string), `quotation_id` (string), `folder_id` (string), `folder_name` (string), `document_type` (packing_list \| invoice \| proforma \| quotation \| bl \| certificate \| client_order \| other), `visible_only` (boolean), `uploaded_by_client` (boolean), `limit` (integer)

### `list_client_folders` — Carpetas de documentos del cliente
lectura

A client's document folders (tree via parent_id), each with show_to_client and linked project, plus how many documents are in each.

Parámetros: `client_id` (string), `client_name` (string)

### `get_document_link` — Enlace de descarga de un documento
lectura

A download link for a client document, supplier document or project file: a signed temporary URL when possible, otherwise the stored public URL. Share it only with whoever should have the file.

Parámetros: `document_id`* (string), `kind` (client \| supplier \| project_file), `expires_in_seconds` (integer)

### `add_client_document` — Subir documento del cliente
escritura

Store a file in a client's documents (e.g. a BL, certificate, invoice PDF the supplier sent), optionally linked to a project, shipment, sales document and folder. The file comes as content_base64 or source_url (max 10 MB). It is created HIDDEN from the client (show_to_client false) — publish it with set_client_document_visibility. Type is guessed from the file name unless given.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `file_name`* (string), `content_base64` (string), `source_url` (string), `name` (string), `document_type` (packing_list \| invoice \| proforma \| quotation \| bl \| certificate \| client_order \| other), `shipment_id` (string), `quotation_id` (string), `folder_id` (string), `folder_name` (string), `reference_number` (string), `notes` (string)

### `set_client_document_visibility` — Mostrar/ocultar documento al cliente
**sensible** (aprobación)

Show or hide one or more client documents in the client portal, and optionally set the audience inside the client company: 'all' (everyone with access to Documents) or 'commercial' (only users allowed to see prices).

Parámetros: `document_ids`* (array), `visible` (boolean), `audience` (all \| commercial)

### `update_client_document` — Editar / mover documento del cliente
escritura

Rename a client document, change its type, reference, notes, or move it to another folder / project / shipment / sales document. Pass null in a link field (folder_id, track_id, shipment_id, quotation_id) to clear it. Visibility is changed with set_client_document_visibility.

Parámetros: `document_id`* (string), `name` (string), `document_type` (packing_list \| invoice \| proforma \| quotation \| bl \| certificate \| client_order \| other), `reference_number` (string), `notes` (string), `folder_id` (string/null), `folder_name` (string), `track_id` (string/null), `project_name` (string), `shipment_id` (string/null), `quotation_id` (string/null)

### `delete_client_document` — Borrar documento del cliente
**sensible** (aprobación), borra datos

Delete client documents and their stored files (cannot be undone).

Parámetros: `document_ids`* (array)

### `create_client_folder` — Crear carpeta de documentos
escritura

Create a document folder for a client (optionally inside another folder and linked to a project). Created hidden from the client.

Parámetros: `client_id` (string), `client_name` (string), `track_id` (string), `project_name` (string), `name`* (string), `parent_folder_id` (string)

### `list_supplier_documents` — Documentos del proveedor
lectura

A supplier's documents (catalogs, quotations, contracts, certificates, product sheets) with status (pending/approved/rejected/expired), validity date, amount and linked quotation. Internal — suppliers have no portal.

Parámetros: `supplier_id` (string), `supplier_name` (string), `document_type` (catalog \| quotation \| contract \| certificate \| product_sheet \| other), `status` (pending \| approved \| rejected \| expired), `limit` (integer)

### `add_supplier_document` — Subir documento del proveedor
escritura

Store a supplier document (catalog, quotation, contract, certificate, product sheet) from content_base64 or source_url (max 10 MB), with optional validity date, amount, reference and linked quotation. Status defaults to pending.

Parámetros: `supplier_id` (string), `supplier_name` (string), `file_name`* (string), `content_base64` (string), `source_url` (string), `name` (string), `document_type` (catalog \| quotation \| contract \| certificate \| product_sheet \| other), `status` (pending \| approved \| rejected \| expired), `quotation_id` (string), `validity_date` (string), `amount` (number), `reference_number` (string), `notes` (string)

### `update_supplier_document` — Editar documento del proveedor
escritura

Change a supplier document's name, type, status (pending/approved/rejected/expired), validity date, amount, reference, notes or linked quotation.

Parámetros: `document_id`* (string), `name` (string), `document_type` (catalog \| quotation \| contract \| certificate \| product_sheet \| other), `status` (pending \| approved \| rejected \| expired), `validity_date` (string), `amount` (number), `reference_number` (string), `notes` (string), `quotation_id` (string)

### `list_project_files` — Archivos del proyecto (conversación)
lectura

Files attached to messages in a project's internal conversation (photos, PDFs the team shared), newest first. Use get_document_link with kind project_file to download one.

Parámetros: `track_id` (string), `project_name` (string), `limit` (integer)

