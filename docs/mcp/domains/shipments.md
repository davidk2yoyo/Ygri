# Envíos (toolset `shipments`)

**Qué es:** cada envío físico de un proyecto: mercancía (`kind: shipment`) o muestras (`kind: sample`). Tiene transportadora, número de guía y rastreo automático con 17Track.

## Campos clave
- `tracking_number`, `carrier`. Transportadoras usadas: DHL Express, FedEx, UPS, TNT, SF Express, ZTO Express, YTO Express, STO Express, Yunda Express, Deppon, JD Logistics, Cainiao, J&T Express, 4PX, YANWEN, YunExpress, China EMS, China Post, Maersk, COSCO, MSC, Other.
- `carrier_param`: los últimos 4 dígitos del teléfono del destinatario. Solo los piden ZTO, SF Express y JD para poder rastrear.
- `status`: `pending` (registrado, sin movimiento), `in_transit` (en tránsito), `customs` (en aduana), `delivered` (entregado), `exception` (problema: devuelto, perdido, fallo de entrega…).
- `status_detail`: último evento del transportador. `estimated_delivery`: fecha estimada, o fecha real si ya se entregó.
- `visible_to_client`: si el cliente lo ve en su portal (y solo lo ve si el proyecto también está visible).

## Flujos típicos
- **¿Qué va en camino?** `list_shipments` con `not_delivered: true`. Para un proyecto, `list_shipments` con el proyecto.
- **Estado actualizado:** `refresh_shipment_tracking`, para un envío o con `refresh_all: true`. Consulta 17Track y guarda el resultado. Solo existe si el servidor tiene la llave de 17Track.
- **Registrar un envío:** `create_shipment`. Queda OCULTO al cliente; publícalo con `set_shipment_client_visibility` (sensible).
- **Corregir datos:** `update_shipment` (para cambiar el número de guía usa `new_tracking_number`).
- **Eliminar:** `delete_shipment`, solo si el usuario lo pide explícitamente (sensible).

## Cuidado con
- No inventes transportadora, estado ni fechas. Deja vacío lo que no sabes.
- Un envío se identifica por `shipment_id` o por `tracking_number`. Si la guía está repetida en varios envíos, usa el id.
