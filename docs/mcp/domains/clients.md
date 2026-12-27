# Clientes

Un **cliente** es una empresa que nos compra (importa a través de nosotros). Cada cliente tiene **proyectos** (`tracks`); dentro de cada proyecto están sus cotizaciones, proformas y facturas, órdenes de compra, envíos, etc. Un `client_id` **nunca** sirve como `track_id`.

## Campos
- `company_name` (obligatorio), `contact_person`, `email`, `phone`.
- `address`, `city`, `state`, `country` (nombre en inglés, p. ej. "Colombia").
- `rut_nit`: NIT/RUT. Sale impreso en facturas y en la factura aduanera: si falta, esos documentos quedan incompletos.
- `website`, `logo_url`, `tags` (sector: "retail", "ferretería"…; al actualizar se reemplaza la lista completa).

## Cartera (saldo)
- Solo cuentan **proformas y facturas** (`document_type` proforma/invoice). Las cotizaciones no son cobrables.
- Saldo de un documento = `total_amount` − suma de pagos registrados (`quotation_payments`).
- Los totales se agrupan **por moneda**; nunca sumes USD con COP.
- `get_client_balance` (con `only_open=true` solo lo pendiente) o el bloque `receivables` de `get_client`.

## Portal del cliente (/clientes)
- Cada cliente puede tener varios usuarios con rol: `admin` y `comercial` (todo, con precios), `bodega` y `disenos` (sin precios), `finanzas` (precios, órdenes, envíos, documentos) y `custom` (permisos uno a uno).
- El permiso `prices` lo aplica la base de datos: sin él, el usuario no ve montos ni documentos comerciales.
- Cambiar la contraseña cierra las sesiones de ese usuario. Ygri no vuelve a mostrar la contraseña: dísela al usuario tú.

## Flujos
- **Cliente nuevo:** `search_clients` → si no existe, `create_client` (si devuelve `possible_duplicates`, avísale al usuario) → `create_project`.
- **"¿Cómo va el cliente X?":** `get_client` (proyectos, saldo, pedidos y consultas abiertas, garantías, correos).
- **Completar datos para facturar:** `get_client` → `update_client` con `rut_nit`/`address`.
- **Dar acceso al portal:** `list_client_portal_users` → `save_client_portal_user` (sensible: espera aprobación). Para bloquear sin borrar: `active=false`.

## Cuidado
- `delete_client` falla si el cliente tiene proyectos o documentos. Úsalo solo si el usuario lo pide expresamente.
- Crear o editar usuarios del portal y borrar clientes son acciones **sensibles**: pueden quedar en `pending_approval`.
