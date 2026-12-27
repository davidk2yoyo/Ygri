# Pagos, cartera y cuentas por pagar

## Dos tipos de pago
- **Pagos de clientes** (`quotation_payments`): se registran en **proformas y facturas**, nunca en cotizaciones.
- **Pagos a proveedores** (`purchase_order_payments`): se registran en **órdenes de compra** (OC).

## Saldo
- **Saldo de un documento** = total − suma de sus pagos.
  - **Proforma o factura:** el total es el `total_amount` del documento (ya incluye comisión y descuento).
  - **Orden de compra:** el total es la suma de precio × cantidad de sus ítems. Las OC no tienen comisión ni descuento.
- **No hay conversión de moneda.** Los pagos se suman tal como se registraron. Si un pago está en otra moneda, la respuesta trae una `warning` porque ese saldo no es confiable. Avísale al usuario.
- **Estados:** `unpaid` (sin pagos), `partial` (pagado en parte), `paid` (pagado), `no_balance` (sin saldo ni pagos).
- **Totales:** `get_receivables` y `get_payables` totalizan por cliente o proveedor y **por moneda**. Nunca sumes monedas distintas.
- **Lo que se excluye:** la cartera excluye las cotizaciones. Las cuentas por pagar excluyen las OC canceladas.

## Reglas
- **Solo registra pagos que el usuario confirmó** que se recibieron o se hicieron. Pide monto, fecha, método y referencia.
- **Fecha:** si el usuario no da fecha, se usa hoy (hora de Bogotá).
- **Moneda:** si no se indica, se usa la del documento.
- **Aprobación:** registrar, corregir, mover y borrar pagos son acciones sensibles. Con un token `write`, quedan esperando la aprobación del usuario en Ygri.
- **Comprobantes:** solo se acepta un `receipt_url` ya subido; esta herramienta no sube archivos.

## Recetas
- **"¿Cuánto nos deben?"** → `get_receivables` (agrega `client_name` para un solo cliente).
- **"¿Cuánto le debemos a los proveedores?"** → `get_payables`.
- **"Llegó el anticipo de la proforma 2026-14"**
  1. `get_sales_document` con `quote_number = 2026-14`: revisa el total y el anticipo esperado (`breakdown.deposit`).
  2. `register_client_payment` con monto, fecha y referencia.
- **"Se registró el pago en la factura equivocada"** → `move_client_payment`. Solo funciona entre documentos del mismo proyecto, y se puede mover una parte.
- **"Pagamos 30% de la OC al proveedor"**
  1. Busca la OC (`list_purchase_orders` en el toolset `purchasing`) y revisa su total.
  2. Calcula el monto con el usuario.
  3. `register_supplier_payment`.
- **Historial de pagos:** `list_client_payments` y `list_supplier_payments`, con filtros por cliente o proveedor, proyecto, documento y fechas.
