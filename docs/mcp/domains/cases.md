# Atención al cliente (toolset `cases`)

**Qué es:** conversaciones con un cliente, cada una con número `CON-0001`. Tipos (`kind`):
- `technical`: consulta técnica.
- `datasheet`: ficha técnica.
- `design`: diseño o aprobación.
- `question`: pregunta.
- `comment`: comentario.

Pueden venir del portal (las abre el cliente) o las registramos nosotros. Canales: `portal`, `phone`, `whatsapp`, `email`, `meeting`.

## Estados
- `open`: **esperando NUESTRA respuesta**.
- `answered`: esperando al cliente.
- `closed`: cerrada.

**Aprobación** (`approval`) para diseños:
- `pending`: le pedimos aprobar.
- `approved`: aprobó.
- `changes`: pidió cambios.

## Quién ve qué
- Una consulta con `visible_to_client: true` aparece en el portal con sus mensajes **no internos**.
- Los mensajes con `is_internal: true` y las consultas internas nunca los ve el cliente.

## Recetas
**Qué está esperando respuesta:** `list_cases` con `waiting_for_us: true` → `get_case` → `reply_case`, que es visible y pasa la consulta a `answered`.

**Registrar una llamada o un WhatsApp:** `create_case` con `channel: "phone"` o `"whatsapp"`. Queda interna y cerrada como registro; usa `keep_open: true` si queda algo pendiente.

**Pedir aprobación de un diseño:**
- Nueva: `create_visible_case` con `kind: "design"`, `ask_approval: true` y los archivos en `attachments` (súbelos antes con `add_client_document` y usa su `file_url`).
- Ya existe la consulta: `reply_case` con `ask_approval: true`.

**Nota para el equipo:** `add_case_internal_note`.

**Cerrar o reabrir:** `update_case` con `action`.

## Cuidado
- `reply_case` falla en consultas internas, porque el cliente no la vería.
- Responder la primera vez registra `first_reply_at`, que mide cuánto esperó el cliente.
