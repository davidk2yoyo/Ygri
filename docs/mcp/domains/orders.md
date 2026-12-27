# Pedidos de clientes (toolset `orders`)

**Qué es:** lo que un cliente quiere comprar. Llega de tres formas (`source`):
- `portal`: el cliente sube un archivo Excel en el portal.
- `portal_manual`: el cliente lo escribe en el portal.
- `staff`: lo registramos nosotros (correo, WhatsApp, teléfono) con `create_client_order`.

Cada pedido tiene **líneas**: producto, proveedor (como lo escribió el cliente y, si ya está enlazado, `supplier_id`), referencias, color, cantidad, precio objetivo del cliente, marca, marcación y empaque.

**El cliente ve en su portal** el pedido, sus líneas y TODO el historial (comentarios, cambios de estado, ediciones). Por eso comentar, cambiar el estado, editar líneas y enviar la cotización piden aprobación con tokens `write`.

## Estados
| Estado | Significa |
|---|---|
| `submitted` | Nuevo, enviado por el cliente. Nos toca revisarlo. |
| `in_review` | Lo estamos trabajando (pasa aquí al convertirlo en cotización o agregarlo a un proyecto). |
| `draft` | Borrador (los pedidos que registramos nosotros empiezan así). |
| `quoted` | Le enviamos la cotización; esperamos al cliente. |
| `changes_requested` | El cliente pidió cambios a la cotización. |
| `confirmed` | El cliente aceptó (lo hace él desde el portal). |
| `ordered` | Ya compramos a los proveedores. |
| `closed` | Terminado. |

`unseen_client_activity: true` significa que el cliente hizo algo que nadie del equipo ha abierto. `mark_client_order_seen` lo marca como visto.

## Recetas
**Revisar pedidos nuevos:** `list_client_orders` con `unseen_only: true` o `status: "submitted"` → `get_client_order` (mira `problems` y `lines_without_supplier`) → `mark_client_order_seen`.

**Pedido nuevo → cotización** (el pedido aún no tiene proyecto):
1. `get_client_order`. Para cada proveedor escrito por el cliente que no tenga `supplier_id`, búscalo con `search_suppliers` y enlázalo con `set_order_line_supplier` (o pásalo en `supplier_map`). Si no existe, pregunta al usuario antes de crearlo.
2. `convert_order_to_quotation`: crea el proyecto (oculto al cliente) y una cotización en borrador en USD, con un ítem por línea (precio del cliente; color, empaque y marcación como opciones).
3. Ajusta precios y moneda con las herramientas de ventas.
4. `send_order_quotation_to_client`: publica la cotización y el proyecto y deja el pedido en `quoted`.

**Adición a un proyecto que ya existe:**
- `add_order_to_new_document`: crea una proforma o factura NUEVA en ese proyecto, oculta al cliente.
- `append_order_to_document`: agrega las líneas al final de un documento existente. Si el cliente ya ve ese documento, pide aprobación, salvo que pases `hide_while_editing: true`.

Ambas solo AGREGAN: nunca borran ni cambian lo que ya hay. El total se recalcula con descuento y comisión.

**Responder al cliente sobre su pedido:** `comment_on_client_order` (visible al cliente).

## Cuidado
- Un pedido ya ligado a un proyecto no se puede convertir otra vez. Si hace falta rehacerlo, primero `unlink_client_order_project`, que no borra nada.
- Editar las líneas de un pedido ya convertido NO cambia el documento. Hay que actualizar el documento aparte.
- `update_client_order_lines` usa el mismo bloqueo por revisión que Ygri: si el cliente editó el pedido al mismo tiempo, falla. Recarga y repite.
- Nunca inventes proveedores. El enlace automático solo usa coincidencia exacta de nombre; los nombres sin resolver se devuelven como `warnings`.
