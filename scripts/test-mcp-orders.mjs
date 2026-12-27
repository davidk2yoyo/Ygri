// Framework-free tests for the pure parts of the MCP orders/documents/warranties tools.
// Run with: node scripts/test-mcp-orders.mjs
import assert from "node:assert/strict";
import { optionsFor, itemFromLine, supplierForLine } from "../api/_lib/mcp/orders/convert.js";
import { guessType, storagePathFromUrl } from "../api/_lib/mcp/tools/documents.js";
import { documentTotal } from "../src/lib/quotationTotals.js";
import { lineFromDb, lineToDb } from "../src/lib/orderDiff.js";

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok  - ${name}`);
    passed++;
  } catch (e) {
    console.error(`FAIL - ${name}\n      ${e.message}`);
    process.exitCode = 1;
  }
}

test("optionsFor: packaging, colour, marking with brand", () => {
  assert.deepEqual(optionsFor({ packaging: "Caja", color: "Rojo", marking: true, brand: "ACME" }), [
    { option_type: "packaging", label: "Caja" },
    { option_type: "color", label: "Rojo" },
    { option_type: "logo", label: "Marcación ACME" },
  ]);
});

test("optionsFor: brand without marking becomes an 'other' option", () => {
  assert.deepEqual(optionsFor({ brand: "ACME", marking: false }), [{ option_type: "other", label: "Marca: ACME" }]);
});

test("itemFromLine: description fallback, qty rounding, link to the order line", () => {
  const row = itemFromLine({ id: "line-1", supplier_ref: "SR-9", client_ref: "C-1", qty: "2.6", price: "3.5", photo_url: "p.jpg" }, { quotationId: "q1", catalogId: "c1", supplierId: "s1", sortOrder: 4 });
  assert.equal(row.description, "SR-9");
  assert.equal(row.quantity, 3);
  assert.equal(row.price, 3.5);
  assert.equal(row.client_order_line_id, "line-1");
  assert.equal(row.sort_order, 4);
  assert.equal(row.item_number, "SR-9");
});

test("itemFromLine: quantity is at least 1", () => {
  assert.equal(itemFromLine({ id: "x", name: "A", qty: 0 }, { quotationId: "q" }).quantity, 1);
});

test("supplierForLine: own id, then map, then exact name only (no fuzzy guess)", () => {
  const suppliers = [{ id: "s-exact", name: "Shenzhen Toys Co" }];
  assert.equal(supplierForLine({ supplier_id: "s-own", supplier: "x" }, {}, suppliers), "s-own");
  assert.equal(supplierForLine({ supplier: "Toys SZ" }, { "Toys SZ": "s-map" }, suppliers), "s-map");
  assert.equal(supplierForLine({ supplier: " shenzhen toys co " }, {}, suppliers), "s-exact");
  assert.equal(supplierForLine({ supplier: "Shenzhen Toys" }, {}, suppliers), null);
});

test("order line DB round trip keeps client price and qty", () => {
  const ed = lineFromDb({ id: "l1", name: "Vibe", qty: 10, client_price: 2.5, supplier_name_raw: "ACME", marking: true });
  const row = lineToDb(ed, "o1", 0);
  assert.equal(row.client_price, 2.5);
  assert.equal(row.qty, 10);
  assert.equal(row.supplier_name_raw, "ACME");
  assert.equal(row.marking, true);
});

test("appended document total keeps the discount (fixed) and commission", () => {
  const items = [{ id: "a", price: 10, quantity: 2 }, { id: "b", price: 5, quantity: 1 }];
  assert.equal(documentTotal(items, {}, 10, { discountType: "fixed", discountValue: 3 }), 24.5); // 25 + 2.5 − 3
  assert.equal(documentTotal(items, {}, 0, { discountType: "percentage", discountValue: 10 }), 22.5);
});

test("guessType mirrors ClientDocumentsPage", () => {
  assert.equal(guessType("Packing List 01.pdf"), "packing_list");
  assert.equal(guessType("BL 123.pdf"), "bl");
  assert.equal(guessType("Factura 88.pdf"), "invoice");
  assert.equal(guessType("Cotizacion.xlsx"), "quotation");
  assert.equal(guessType("photo.jpg"), "other");
});

test("storagePathFromUrl parses public storage URLs", () => {
  assert.deepEqual(storagePathFromUrl("https://x.supabase.co/storage/v1/object/public/client-documents/abc/def%20g.pdf"), { bucket: "client-documents", path: "abc/def g.pdf" });
  assert.equal(storagePathFromUrl("https://example.com/file.pdf"), null);
});

const { evaluateItem } = await import("../src/lib/warranty.js");
test("warranty verdict: 12-month brand rule in and out of coverage", () => {
  const rules = [{ brand: "LELO", kind: "months", months: 12 }];
  assert.equal(evaluateItem({ brand: "lelo", received_at: "2026-01-10", complaint_date: "2026-06-01" }, rules).state, "in");
  assert.equal(evaluateItem({ brand: "LELO", received_at: "2025-01-10", complaint_date: "2026-06-01" }, rules).state, "out");
});

console.log(`\n${passed} passed`);
