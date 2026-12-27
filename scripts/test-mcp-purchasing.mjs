// Pure-logic tests for the purchasing / production / packing MCP tools.
// Run with: node scripts/test-mcp-purchasing.mjs
import assert from "node:assert/strict";
import { poTotals, productionFlags, readinessSummary, cbmOf, supplierKey, packingRow, isMeaningfulPackingRow, packingTotals } from "../api/_lib/mcp/purchasing/logic.js";

let passed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok  - ${name}`); passed++; }
  catch (e) { console.error(`FAIL - ${name}\n      ${e.message}`); process.exitCode = 1; }
}

test("poTotals: Σ price × qty (qty defaults to 1), paid and balance", () => {
  const t = poTotals([{ price: "2.5", quantity: 10 }, { price: 3, quantity: null }], [{ amount: 10 }, { amount: "5.5" }]);
  assert.deepEqual(t, { total: 28, paid: 15.5, balance: 12.5 });
});

test("productionFlags: late only when pending and expected date before today", () => {
  assert.deepEqual(productionFlags({ ready_at: null, expected_ready_date: "2026-12-20" }, "2026-12-25"), { ready: false, late: true, days_late: 5, pending_without_date: false });
  assert.equal(productionFlags({ ready_at: "2026-12-01T00:00:00Z", expected_ready_date: "2026-11-01" }, "2026-12-25").late, false);
  assert.equal(productionFlags({ ready_at: null, expected_ready_date: "2026-12-25" }, "2026-12-25").late, false);
  assert.equal(productionFlags({ ready_at: null, expected_ready_date: null }, "2026-12-25").pending_without_date, true);
});

test("readinessSummary: counts, pct and expected date range", () => {
  const s = readinessSummary([
    { ready_at: "x" },
    { ready_at: null, expected_ready_date: "2026-12-30" },
    { ready_at: null, expected_ready_date: "2026-12-01" },
    { ready_at: null },
  ], "2026-12-25");
  assert.deepEqual(s, { total: 4, ready: 1, pending: 3, late: 1, pending_without_date: 1, next_expected_date: "2026-12-01", last_expected_date: "2026-12-30", pct_ready: 25 });
});

test("cbmOf: L×W×H×cartons / 1e6, null when nothing", () => {
  assert.equal(cbmOf({ length_cm: 50, width_cm: 40, height_cm: 30, carton_qty: 10 }), 0.6);
  assert.equal(cbmOf({ length_cm: 50 }), null);
});

test("supplierKey: id, else raw name, else Sin proveedor", () => {
  assert.equal(supplierKey("abc", "X"), "abc");
  assert.equal(supplierKey(null, "DUPU"), "raw:DUPU");
  assert.equal(supplierKey(null, ""), "raw:Sin proveedor");
});

test("packingRow: editor format, raw supplier name only without supplier_id, CBM computed", () => {
  const r = packingRow({ item_number: "A1", qty: "12", carton_qty: "2", length_cm: "50", width_cm: "40", height_cm: "30", supplier_name: "DUPU" }, { packing_list_id: "pl", sort_order: 3 });
  assert.equal(r.qty, 12);
  assert.equal(r.carton_qty, 2);
  assert.equal(r.cbm, 0.12);
  assert.equal(r.supplier_name_raw, "DUPU");
  assert.equal(r.sort_order, 3);
  const r2 = packingRow({ description: "x", supplier_id: "s1", supplier_name: "Name", cbm: 1.5 }, { packing_list_id: "pl", sort_order: 0 });
  assert.equal(r2.supplier_name_raw, null);
  assert.equal(r2.cbm, 1.5);
});

test("isMeaningfulPackingRow: needs ref, description, qty or cartons", () => {
  assert.equal(isMeaningfulPackingRow({ item_number: " " }), false);
  assert.equal(isMeaningfulPackingRow({ qty: 3 }), true);
  assert.equal(isMeaningfulPackingRow({ description: "Box" }), true);
});

test("packingTotals: detailed sums items; by_supplier uses supplier figures but item units", () => {
  const items = [{ qty: 10, carton_qty: 1, cbm: 0.1, nw: 5, gw: 6 }, { qty: 5, carton_qty: 2, cbm: 0.2, nw: 1, gw: 2 }];
  assert.deepEqual(packingTotals(items, [], "detailed"), { carton_qty: 3, qty: 15, cbm: 0.3, nw: 6, gw: 8 });
  assert.deepEqual(packingTotals(items, [{ carton_qty: 9, cbm: 1, nw: 50, gw: 60 }], "by_supplier"), { carton_qty: 9, cbm: 1, nw: 50, gw: 60, qty: 15 });
});

console.log(`\n${passed} passed`);
