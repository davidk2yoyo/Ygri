// Pure helpers for the purchasing / production / packing MCP tools (no I/O — unit-tested in
// scripts/test-mcp-purchasing.mjs). Formulas mirror the Ygri UI:
//   PO total          = Σ price × (quantity || 1)              (PurchaseOrdersPage / PurchaseOrderDetailPage)
//   packing list CBM  = L × W × H (cm) × cartons / 1,000,000   (PackingListEditorPage recalcCbm)
//   supplier group key = supplier_id, else "raw:<name>"        (PackingListEditorPage supplierKey)

const n = (v) => (v === "" || v == null ? 0 : parseFloat(v) || 0);
const r2 = (v) => Math.round(v * 100) / 100;

export const PO_STATUSES = ["draft", "placed", "completed", "cancelled"];
export const PO_STATUS_LABELS = { draft: "Borrador", placed: "Colocada con el proveedor", completed: "Completada", cancelled: "Cancelada" };
export const PL_MODES = ["detailed", "by_supplier"];

export function poTotals(items = [], payments = []) {
  const total = r2(items.reduce((s, it) => s + n(it.price) * (parseInt(it.quantity) || 1), 0));
  const paid = r2(payments.reduce((s, p) => s + n(p.amount), 0));
  return { total, paid, balance: r2(total - paid) };
}

// today: YYYY-MM-DD in the org timezone. An item is late when it is not ready and its expected
// ready date is before today.
export function productionFlags(item, today) {
  const ready = !!item.ready_at;
  const late = !ready && !!item.expected_ready_date && item.expected_ready_date < today;
  const days_late = late ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${item.expected_ready_date}T00:00:00Z`)) / 86400000) : 0;
  return { ready, late, days_late, pending_without_date: !ready && !item.expected_ready_date };
}

export function readinessSummary(items = [], today) {
  let ready = 0, late = 0, noDate = 0;
  const pendingDates = new Set();
  for (const it of items) {
    const f = productionFlags(it, today);
    if (f.ready) ready++;
    else {
      if (f.late) late++;
      if (f.pending_without_date) noDate++;
      if (it.expected_ready_date) pendingDates.add(it.expected_ready_date);
    }
  }
  const dates = [...pendingDates].sort();
  return {
    total: items.length,
    ready,
    pending: items.length - ready,
    late,
    pending_without_date: noDate,
    next_expected_date: dates[0] || null,
    last_expected_date: dates[dates.length - 1] || null,
    pct_ready: items.length ? Math.round((100 * ready) / items.length) : 0,
  };
}

export function cbmOf({ length_cm, width_cm, height_cm, carton_qty }) {
  const v = (n(length_cm) * n(width_cm) * n(height_cm) * n(carton_qty)) / 1000000;
  return v > 0 ? Math.round(v * 10000) / 10000 : null;
}

export const supplierKey = (supplier_id, supplier_name) => supplier_id || `raw:${supplier_name || "Sin proveedor"}`;

const intOrNull = (v) => (v === "" || v == null ? null : parseInt(v) || null);
const floatOrNull = (v) => (v === "" || v == null ? null : parseFloat(v) || null);

// One packing_list_items row as PackingListEditorPage.handleSave writes it. CBM is computed from
// the carton dimensions when not given (the editor's "recalc" button does the same).
export function packingRow(input, { packing_list_id, sort_order }) {
  const row = {
    packing_list_id,
    quotation_item_id: input.quotation_item_id || null,
    item_number: input.item_number || null,
    description: input.description || null,
    color: input.color || null,
    carton_qty: intOrNull(input.carton_qty),
    qty: intOrNull(input.qty),
    length_cm: floatOrNull(input.length_cm),
    width_cm: floatOrNull(input.width_cm),
    height_cm: floatOrNull(input.height_cm),
    cbm: floatOrNull(input.cbm),
    nw: floatOrNull(input.nw),
    gw: floatOrNull(input.gw),
    supplier_id: input.supplier_id || null,
    supplier_name_raw: input.supplier_id ? null : input.supplier_name || null,
    sort_order,
  };
  if (row.cbm == null) row.cbm = cbmOf(row);
  return row;
}

// Same validity rule as the editor: a row needs a ref, a description, a qty or cartons.
export const isMeaningfulPackingRow = (r) => !!(r.item_number?.trim?.() || r.description?.trim?.() || n(r.qty) > 0 || n(r.carton_qty) > 0);

export function packingTotals(items = [], supplierTotals = [], mode = "detailed") {
  const sum = (list, keys) => Object.fromEntries(keys.map((k) => [k, Math.round(list.reduce((s, r) => s + n(r[k]), 0) * 10000) / 10000]));
  const fromItems = sum(items, ["carton_qty", "qty", "cbm", "nw", "gw"]);
  if (mode !== "by_supplier") return fromItems;
  // By supplier: cartons/CBM/weights are the per-supplier figures typed in, not summed from items.
  return { ...sum(supplierTotals, ["carton_qty", "cbm", "nw", "gw"]), qty: fromItems.qty };
}
