# Listas de empaque

**Qué es.** La lista de empaque (`packing_lists`, número `PL-0001`…) detalla cómo viene embalada la mercancía de un documento de venta: unidades, cartones, medidas, CBM y pesos. Hay **una sola por documento** (normalmente la proforma o factura que se despacha).

**Modos.**
- `detailed` (por defecto): cartones, medidas, CBM y pesos **por ítem**; los totales son la suma de las filas.
- `by_supplier`: los ítems se agrupan por proveedor y cartones/CBM/pesos se escriben **una vez por proveedor** (`set_packing_list_supplier_totals`), porque los proveedores suelen dar una cifra consolidada. En este modo los totales usan esas cifras, no la suma de filas (las unidades sí se suman de las filas).

**CBM.** Si no se da, se calcula: largo × ancho × alto (cm) × cartones / 1.000.000.

**Visibilidad.** Nace **oculta** al cliente. `set_packing_list_visibility` la publica en el portal (requiere aprobación). El cliente solo la ve si el proyecto también le es visible.

**Recetas.**
- *Hacer la lista de empaque de la proforma P-…:* `create_packing_list` (quote_number). Por defecto trae las filas del documento (referencia, descripción, color, unidades, proveedor). Luego completa cartones/medidas/pesos con `update_packing_list_item`, o en modo por proveedor con `set_packing_list_supplier_totals`.
- *El proveedor mandó su packing con cifras totales:* `update_packing_list` (mode `by_supplier`) → `set_packing_list_supplier_totals` por cada proveedor.
- *Ver totales y filas:* `get_packing_list` (pl_number o quote_number).
- *Agregar filas:* `add_packing_list_items` (libres, o desde el documento).
- *Quitar filas:* `remove_packing_list_items` (requiere aprobación).

**Cuidado.** Si `create_packing_list` encuentra una existente, la devuelve en vez de crear otra. Nunca inventes medidas ni pesos: vienen del proveedor.
