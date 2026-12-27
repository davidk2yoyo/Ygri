// Tests for the pure parts of the MCP sales/payments tools (api/_lib/mcp/sales/build.js).
// Run with: node scripts/test-mcp-sales.mjs
import assert from "node:assert/strict";
import { buildHeader, buildItemRow, buildTierRows, buildOptionRows, totalFor, breakdownFor, balanceOf } from "../api/_lib/mcp/sales/build.js";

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

test("buildHeader: defaults match a new QuotationForm", () => {
  const h = buildHeader({});
  assert.equal(h.type, "product");
  assert.equal(h.document_type, "quotation");
  assert.equal(h.currency, "USD");
  assert.equal(h.discount_type, "percentage");
  assert.equal(h.commission_pct, 0);
  assert.equal(h.deposit_pct, null);
  assert.equal(h.show_commission, false);
});

test("buildHeader: service documents drop product-only fields; valid_until only on quotations", () => {
  const h = buildHeader({ type: "service", incoterm: "FOB", delivery_time: "30d", supplier_exchange_rate: 7, document_type: "proforma", valid_until: "2027-01-01" });
  assert.equal(h.incoterm, null);
  assert.equal(h.delivery_time, null);
  assert.equal(h.supplier_exchange_rate, null);
  assert.equal(h.valid_until, null);
});

test("buildHeader: update keeps stored values for fields not sent", () => {
  const prev = { type: "product", currency: "EUR", incoterm: "CIF", commission_pct: 5, discount_type: "fixed", discount_value: 10, document_type: "proforma", deposit_pct: 30 };
  const h = buildHeader({ notes: "x" }, prev);
  assert.equal(h.currency, "EUR");
  assert.equal(h.incoterm, "CIF");
  assert.equal(h.commission_pct, 5);
  assert.equal(h.discount_type, "fixed");
  assert.equal(h.deposit_pct, 30);
  assert.equal(h.notes, "x");
});

test("buildHeader: rejects unknown currency / incoterm", () => {
  assert.throws(() => buildHeader({ currency: "GBP" }));
  assert.throws(() => buildHeader({ incoterm: "XYZ" }));
});

test("buildItemRow: per-item rate wins, doc rate is the fallback, only for foreign supplier currency", () => {
  const h = buildHeader({ currency: "USD", supplier_exchange_rate: 7.1 });
  assert.equal(buildItemRow({ description: "a", price: 1, supplier_currency: "CNY", supplier_exchange_rate: 7.3 }, h).supplier_exchange_rate, 7.3);
  assert.equal(buildItemRow({ description: "a", price: 1, supplier_currency: "CNY" }, h).supplier_exchange_rate, 7.1);
  assert.equal(buildItemRow({ description: "a", price: 1, supplier_currency: "USD", supplier_exchange_rate: 7.3 }, h).supplier_exchange_rate, null);
});

test("buildItemRow: moq only on quotations, supplier fields only on products", () => {
  const q = buildHeader({});
  const p = buildHeader({ document_type: "proforma" });
  const s = buildHeader({ type: "service" });
  assert.equal(buildItemRow({ description: "a", moq: 500 }, q).moq, 500);
  assert.equal(buildItemRow({ description: "a", moq: 500 }, p).moq, null);
  const row = buildItemRow({ description: "a", supplier_id: "x", supplier_price: 3 }, s);
  assert.equal(row.supplier_id, null);
  assert.equal(row.supplier_price, null);
});

test("buildItemRow: blank rows are rejected, quantity defaults to 1", () => {
  assert.throws(() => buildItemRow({}, buildHeader({})));
  assert.equal(buildItemRow({ description: "a" }, buildHeader({})).quantity, 1);
});

test("buildTierRows: single qty, range, open-ended; none outside quotations", () => {
  const h = buildHeader({});
  const rows = buildTierRows("i1", [{ min_qty: 100, price: 2 }, { min_qty: 200, max_qty: 499, price: 1.8 }, { min_qty: 500, open_ended: true, price: 1.5 }], h);
  assert.deepEqual(rows.map((r) => [r.min_qty, r.max_qty]), [[100, 100], [200, 499], [500, null]]);
  assert.equal(rows[0].currency, "USD");
  assert.equal(buildTierRows("i1", [{ min_qty: 1, price: 1 }], buildHeader({ document_type: "invoice" })).length, 0);
});

test("buildOptionRows: sort order and defaults", () => {
  const rows = buildOptionRows("i1", [{ label: "Box", extra_price: 0.5 }, { label: "Red", option_type: "color" }]);
  assert.equal(rows[0].option_type, "other");
  assert.equal(rows[1].sort_order, 1);
  assert.equal(rows[1].extra_price, 0);
});

test("totalFor: same formula as QuotationForm (options, all_inclusive, commission, % and fixed discount)", () => {
  const items = [
    { id: "a", price: 10, quantity: 3 },
    { id: "b", price: 5, quantity: 2, all_inclusive: true },
  ];
  const opts = { a: [{ extra_price: 2 }], b: [{ extra_price: 100 }] };
  // subtotal = (10+2)*3 + 5*2 = 46; +10% commission = 50.6; −5% discount of subtotal (2.3) = 48.3
  assert.equal(totalFor({ commission_pct: 10, discount_type: "percentage", discount_value: 5 }, items, opts), 48.3);
  // fixed discount 6 → 50.6 − 6 = 44.6
  assert.equal(totalFor({ commission_pct: 10, discount_type: "fixed", discount_value: 6 }, items, opts), 44.6);
});

test("breakdownFor: deposit is a % of the total", () => {
  const b = breakdownFor({ commission_pct: 0, discount_type: "percentage", discount_value: 0, deposit_pct: 30 }, [{ id: "a", price: 100, quantity: 10 }], {});
  assert.deepEqual(b, { subtotal: 1000, commission: 0, discount: 0, total: 1000, deposit: 300 });
});

test("balanceOf: statuses and foreign-currency warning", () => {
  assert.equal(balanceOf(100, [], "USD").status, "unpaid");
  assert.equal(balanceOf(100, [{ amount: 40, currency: "USD" }], "USD").status, "partial");
  assert.equal(balanceOf(100, [{ amount: 100, currency: "USD" }], "USD").status, "paid");
  const b = balanceOf(100, [{ amount: 40, currency: "COP" }], "USD");
  assert.equal(b.balance, 60);
  assert.ok(b.warning);
});

console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
