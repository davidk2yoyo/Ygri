# Ventas: cotizaciones, proformas y facturas

## Qué son
- **Un solo tipo de documento** con tres etapas (`document_type`):
  1. `quotation` (cotización): oferta al cliente. Puede tener vigencia (`valid_until`), MOQ y precios por volumen.
  2. `proforma` (Proforma Invoice): lo que el cliente aprueba y sobre lo que paga el anticipo.
  3. `invoice` (Commercial Invoice): factura comercial final del embarque.
- **Convertir no crea otro documento**: `convert_sales_document` cambia la etapa en la misma fila. El id y el número no cambian. Al salir de cotización se pierden la vigencia, el MOQ y los precios por volumen.
- **Todo documento pertenece a un proyecto** (`track`). Los datos del cliente salen del proyecto.
- **Numeración automática** `AAAA-NN` (ej. `2026-14`), asignada por la base de datos. Nunca inventes un número.

## Campos
| Campo | Significado |
|---|---|
| `type` | `product` (mercancía, por defecto) o `service`. Incoterm, entrega, proveedor y costos solo aplican a `product`. |
| `currency` | Moneda del documento: USD, COP, EUR, CNY o HKD. Todos los precios de venta van en esta moneda. |
| `incoterm` + `incoterm_location` | Condición de entrega (FOB, CIF, EXW…) y lugar (ej. "FOB Ningbo"). |
| `delivery_time` | Texto libre, ej. "35 días después del anticipo". |
| `negotiation_term` | Condiciones de pago en texto, ej. "30% anticipo, 70% antes del embarque". |
| `deposit_pct` | % de anticipo. El anticipo = total × % y se muestra en el documento. |
| `commission_pct` | Comisión que se suma sobre el subtotal de los ítems. |
| `show_commission` | `true`: la comisión aparece como línea aparte para el cliente. `false`: va escondida dentro del total. |
| `discount_type` + `discount_value` | Descuento como % del subtotal o como monto fijo. |
| `notes` | Notas impresas: **el cliente las ve**. |
| `internal_notes` | Notas internas: el cliente nunca las ve. |
| `purpose` | Título interno corto del documento. |

**Ítems:**
| Campo | Significado |
|---|---|
| `price` | Precio unitario de venta al cliente. |
| `supplier_price` + `supplier_currency` | Costo unitario del proveedor y su moneda (interno). |
| `supplier_exchange_rate` | Unidades de la moneda del proveedor por 1 unidad de la moneda del documento (ej. 7,2 CNY por USD). Si el ítem no trae la suya, se usa la del documento. |
| `moq` | Cantidad mínima de pedido (solo cotizaciones). |
| `price_tiers` | Precios por volumen (solo cotizaciones): rango `min_qty`–`max_qty`, o `open_ended` para "desde X en adelante". |
| `options` | Extras (empaque, color…) con `extra_price`, que se suma al precio unitario. |
| `all_inclusive` | `true`: las opciones no suben el precio. |
| `client_ref` | La referencia que el cliente le da al producto. |

## Cómo se calcula el total
Ygri lo calcula. **Nunca envíes un total.**
```
línea    = (price + extras de opciones) × cantidad     (sin extras si all_inclusive)
subtotal = suma de las líneas
total    = subtotal + subtotal × comisión% − descuento
descuento = % del subtotal, o el monto fijo
```
Después de cada cambio, el total se recalcula desde los ítems guardados y se registra en la actividad del proyecto.

## Visibilidad para el cliente
- **Lo que creas tú nace oculto** (`show_to_client = false`).
- **Publicar** = `set_sales_document_visibility` (requiere aprobación). El cliente lo ve en su portal con total, pagos y saldo.
- El cliente **solo lo ve si el proyecto también está visible**. La herramienta avisa si no lo está.
- **Editar un documento que el cliente ya ve** (`update_sales_document`, `add_sales_document_items`, `update_sales_document_item`) pasa por **aprobación** con tokens de escritura: devuelve `pending_approval`. Con token total se ejecuta directo y la respuesta trae una advertencia: díselo al usuario.

## Recetas
**Cotizar**
1. `search_projects`: busca el proyecto (si no existe, créalo).
2. Confirma con el usuario los precios, cantidades y proveedor. Nunca inventes precios.
3. `create_sales_document` con todos los ítems.
4. `get_sales_document`: revisa el total y el margen.
5. Si el usuario lo pide, `set_sales_document_visibility` con `visible = true`.

**El cliente aprobó la cotización**
1. `convert_sales_document` con `to = proforma`.
2. Ajusta lo necesario: `update_sales_document` para anticipo y condiciones, `update_sales_document_item` para cantidades.
3. Publica la proforma.
4. Registra el anticipo cuando el usuario confirme que llegó: `register_client_payment`.

**Factura final**
- `convert_sales_document` con `to = invoice`.

**Cambiar una línea**
1. `get_sales_document`: obtén el `item_id`.
2. `update_sales_document_item`.
3. Para quitarla: `remove_sales_document_item` (requiere aprobación).

## Errores comunes
- **Un cambio de cantidad no se propaga.** Si cambias la cantidad de una línea que ya está en una orden de compra o en una lista de empaque, esos documentos **no** se actualizan; la respuesta lo advierte. Avísale al usuario.
- **No se puede borrar una línea vinculada** a una orden de compra, lista de empaque o pedido del cliente sin `unlink = true`.
- **Cambiar la moneda no convierte los precios.** Revísalos después.
- **Los pagos solo van en proformas y facturas**, no en cotizaciones.
- **Cada documento tiene un `public_url`** (`/q/<número>`) que se puede compartir con el cliente, aunque el documento esté oculto en el portal. Compártelo solo si el usuario lo pide.
- **Pasar de un pedido del cliente a una proforma** se hace con las herramientas de pedidos (toolset `orders`), no aquí.
