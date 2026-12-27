# Correos (toolset `emails`)

**Qué es:** los correos del buzón de la empresa que un flujo de n8n lee cada 15 minutos. La IA resume cada hilo, detecta sentimiento, prioridad y acciones pendientes, y lo asocia a un cliente o proveedor (y a veces a un proyecto). Ygri NO envía correos: estas herramientas solo leen y organizan.

## Campos clave
- `type`: `client` o `supplier`. `direction`: si el correo es entrante o saliente.
- `summary`, `sentiment` (`positive` / `neutral` / `negative` / `urgent`), `key_topics`, `action_items` (lista de `{task, deadline, completed}`), `extracted_data` (datos que extrajo la IA).
- `priority`: `low`, `normal`, `high`, `urgent`. `needs_response`: si alguien debe contestar.
- `status`: `active` (abierto), `resolved` (atendido), `archived` (archivado).
- Vínculos: `client`, `supplier`, `project` (`track_id`).

## Flujos típicos
- **¿Qué correos esperan respuesta?** `list_email_threads` con `needs_response: true` (y `priority: "urgent"` para lo más crítico).
- **Correos de un cliente, proveedor o proyecto:** `list_email_threads` con ese filtro, o con `text` para buscar en el asunto, el resumen o el remitente.
- **Leer el texto real:** `get_email_thread`. Úsalo solo cuando el resumen no alcance.
- **Organizar:** `update_email_thread` sirve para:
  - vincular el hilo a un proyecto;
  - marcarlo `resolved` (esto apaga `needs_response`);
  - archivarlo;
  - cambiar la prioridad;
  - marcar una acción como hecha (`action_item_index`).
- **Convertir en trabajo:** si un correo pide algo, crea una tarea con las herramientas de `tasks`, citando el asunto del correo.

## Cuidado con
- No prometas que se envió un correo: no existe esa función. Redacta el texto y el usuario lo envía.
- Los hilos viejos pueden no tener proyecto: busca también por cliente o proveedor.
