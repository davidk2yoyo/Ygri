# Proyectos (toolset `projects`)

**Qué es:** un proyecto es una negociación o pedido de un cliente que avanza por etapas. En la base de datos se llama **track** (`track_id`). Un cliente puede tener varios proyectos. Todo cuelga de un proyecto: cotizaciones, proformas, facturas, órdenes de compra, producción, envíos, tareas y comentarios.

## Campos clave
- `name`, `client` (cliente), `owner` (responsable del equipo), `remarks` (notas internas).
- `status`: `active` (en curso), `completed` (pasó su última etapa), `cancelled` (cancelado; el nombre lleva el prefijo `[CANCELLED] `).
- `current_stage`: etapa actual. Cada etapa tiene un estado: `not_started`, `in_progress`, `done` o `blocked`. También tiene fecha de inicio y fecha límite (por SLA).
- `visible_to_client`: si el cliente ve el proyecto en su portal (como un pedido).

## Flujos (los nombres de etapa en la base están en inglés)
- **Product** (importación de mercancía, 8 etapas): Lead or Inquiry → Quotation → Samples approval → Deposit payment → Production → Goods inspection → Balance payment → Shipment.
- **Service** (4 etapas): Lead or Inquiry → Quotation → Service delivery → Payment.

En el portal el cliente ve los nombres en español (Consulta inicial, Cotización, Aprobación de muestras, Pago de anticipo, Producción, Inspección de mercancía, Pago final, Envío). Usa `list_workflows` para confirmar los nombres y los SLA reales.

## Herramientas y flujos típicos
- **Encontrar un proyecto:** `search_projects` (por nombre del proyecto o del cliente) y después `get_project` para tener todo el contexto en una sola llamada.
- **Preguntas de conteo** ("¿cuántos proyectos hay en producción?"): `get_projects_overview`. Para ver la lista, `list_projects` con `stage_name: "Production"`.
- **Proyecto nuevo:**
  1. `search_clients` (o crear el cliente).
  2. `list_projects` con el cliente, para no duplicar.
  3. `create_project` (workflow `Product` o `Service`).
  4. Si el cliente debe verlo: `set_project_client_visibility` (sensible, pide aprobación).
- **Avanzar:** para un solo paso, `advance_stage` (es el botón "Completar etapa"; si era la última etapa, el proyecto queda `completed`). Para saltar varias etapas o devolverse, `jump_to_stage` con el nombre de la etapa (los nombres salen de `get_pipeline`).
- **Requerimiento del cliente:** `get_client_request` muestra lo que pidió el cliente: texto, links, resumen IA y archivos con su texto extraído. `update_client_request` guarda lo que pidió por correo o WhatsApp, o agrega notas del equipo (`append_team_note`).
- **Renombrar o editar notas:** `update_project`. El nombre nuevo también se copia a sus cotizaciones y facturas.
- **Cancelar o reactivar:** `set_project_status`. Confirma con el usuario antes de cancelar.

## Cuidado con
- `client_id` NO es `track_id`. Un cliente no es un proyecto.
- Antes de avanzar de etapa, revisa las tareas abiertas de la etapa (`get_project`) y avísale al usuario si quedan pendientes.
- El estado de inspección no se deduce de la etapa: usa las herramientas de inspecciones.
- No hay forma de "completar" un proyecto directamente: queda `completed` al avanzar más allá de su última etapa.
- Tareas, hitos y comentarios del proyecto están en el toolset `tasks`.
