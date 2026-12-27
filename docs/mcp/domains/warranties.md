# Garantías (toolset `warranties`)

**Reclamo** (`GAR-0001`): un cliente reporta productos defectuosos. Cada **ítem** tiene:
- producto, marca, proveedor y referencias
- problema y unidades
- fecha de recepción y fecha del reclamo
- fotos o videos (`media`)
- pregunta al proveedor, respuesta del proveedor y resolución

**Reglas** (por cliente): cuánto cubre la garantía según marca y/o palabras clave del producto:
- `months`: N meses desde la recepción.
- `hours`: reportar dentro de N horas de recibido.
- `defects`: solo defectos de fábrica.

Gana la regla más específica: marca + producto > producto > marca > general.

## Estados del reclamo
| Estado | Significa |
|---|---|
| `open` | Recibido, por revisar. |
| `sent_supplier` | Enviado al proveedor. |
| `answered` | El proveedor respondió. |
| `resolved` | Resuelto. |
| `rejected` | Rechazado. |

Resolución por ítem: `replace` (reposición), `credit` (nota crédito), `repair` (reparación) o `rejected`.

## Quién ve qué
- **El cliente ve en el portal:** estado, fecha de revisión del proveedor, ítems, respuesta del proveedor, resolución y sus reglas. Por eso cambiarlos pide aprobación con tokens `write`.
- **Interno:** `staff_notes` y `supplier_question`. Se cambian con `update_warranty_internal`, sin aprobación.

## Recetas
**Revisar reclamos abiertos:** `list_warranty_claims` con `status: "active"` → `get_warranty_claim`. Cada ítem trae `coverage`: `in` (cubierto), `out` (vencido), `defects` o `unknown` (sin regla o sin fecha de recepción).

**Preguntar al proveedor:**
1. `update_warranty_internal` con las preguntas por ítem.
2. Envía la pregunta al proveedor por el canal que use el equipo.
3. `update_warranty_claim` con `status: "sent_supplier"`.

**Registrar la respuesta:** `update_warranty_claim` con `supplier_answer` por ítem y `status: "answered"`. Después, `resolution` por ítem y `status: "resolved"` (o `rejected`).

**¿Está en garantía?** `check_warranty_coverage` con marca, producto y fecha de recepción.

**Reglas:** `list_warranty_rules`, `save_warranty_rule`, `delete_warranty_rule`.

## Cuidado
- Sin fecha de recepción no se puede calcular el plazo: pídela.
- Una regla sin marca y sin producto aplica a TODO lo del cliente.
