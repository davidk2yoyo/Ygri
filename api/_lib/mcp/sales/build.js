// Pure payload builders for sales documents (quotations / proformas / invoices). No I/O, so
// scripts/test-mcp-sales.mjs can check them. Every rule here mirrors QuotationForm.handleSave
// (src/components/QuotationForm.jsx) — keep them in step if that form changes.
import { documentTotal, documentBreakdown } from "../../../../src/lib/quotationTotals.js";
import { ToolError } from "../helpers.js";

export const DOC_TYPES = ["quotation", "proforma", "invoice"];
export const DOC_LABELS = { quotation: "Quotation", proforma: "Proforma Invoice", invoice: "Commercial Invoice" };
export const CURRENCIES = ["USD", "COP", "EUR", "CNY", "HKD"]; // QuotationForm CURRENCIES
export const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"];

const f = (v) => (v === "" || v === null || v === undefined ? null : parseFloat(v));
const str = (v) => (typeof v === "string" ? v.trim() : v ?? null);

// Header fields as QuotationForm writes them. `prev` = the stored row when updating, so fields
// the caller did not send keep their value. Product-only fields are nulled for services, and
// valid_until only exists on quotations — same as the form.
export function buildHeader(input, prev = {}) {
  const pick = (k, d = null) => (input[k] !== undefined ? input[k] : prev[k] !== undefined ? prev[k] : d);
  const type = pick("type", "product");
  const documentType = pick("document_type", "quotation");
  if (!["product", "service"].includes(type)) throw new ToolError(`type must be "product" or "service" (got "${type}").`);
  if (!DOC_TYPES.includes(documentType)) throw new ToolError(`document_type must be one of ${DOC_TYPES.join(", ")}.`);
  const currency = pick("currency", "USD");
  if (!CURRENCIES.includes(currency)) throw new ToolError(`currency must be one of ${CURRENCIES.join(", ")}.`);
  const discountType = pick("discount_type", "percentage") || "percentage";
  if (!["percentage", "fixed"].includes(discountType)) throw new ToolError(`discount_type must be "percentage" or "fixed".`);
  const incoterm = pick("incoterm");
  if (incoterm && !INCOTERMS.includes(incoterm)) throw new ToolError(`incoterm must be one of ${INCOTERMS.join(", ")}.`);
  const depositPct = pick("deposit_pct");
  const product = type === "product";

  return {
    purpose: str(pick("purpose")) || null,
    type,
    currency,
    incoterm: product ? incoterm || null : null,
    incoterm_location: product ? str(pick("incoterm_location")) || null : null,
    delivery_time: product ? str(pick("delivery_time")) || null : null,
    negotiation_term: str(pick("negotiation_term")) || null,
    deposit_pct: depositPct !== null && depositPct !== undefined && depositPct !== "" ? f(depositPct) || 0 : null,
    notes: str(pick("notes")) || null,
    internal_notes: str(pick("internal_notes")) || null,
    commission_pct: f(pick("commission_pct")) || 0,
    show_commission: !!pick("show_commission", false),
    discount_type: discountType,
    discount_value: f(pick("discount_value")) || 0,
    document_type: documentType,
    valid_until: documentType === "quotation" ? pick("valid_until") || null : null,
    supplier_exchange_rate: product ? f(pick("supplier_exchange_rate")) || null : null,
  };
}

// One quotation_items row (without quotation_id / catalog_item_id / sort_order).
export function buildItemRow(it, header) {
  const product = header.type === "product";
  const description = str(it.description) || "";
  const itemNumber = str(it.item_number) || "";
  const price = f(it.price) || 0;
  if (!description && !itemNumber && !(price > 0)) throw new ToolError("Each item needs at least a description, an item_number or a price.");
  const qty = parseInt(it.quantity) || 1;
  if (qty < 1) throw new ToolError(`Quantity must be at least 1 (item "${description || itemNumber}").`);
  const supplierCurrency = product ? it.supplier_currency || null : null;
  if (supplierCurrency && !CURRENCIES.includes(supplierCurrency)) throw new ToolError(`supplier_currency must be one of ${CURRENCIES.join(", ")}.`);
  // Per-item rate wins; the document-level rate is only the fallback (QuotationForm.itemExchangeRate).
  const rate = f(it.supplier_exchange_rate) || header.supplier_exchange_rate || 0;
  return {
    item_number: itemNumber,
    description,
    picture_url: str(it.picture_url) || "",
    price,
    quantity: qty,
    supplier_id: product ? it.supplier_id || null : null,
    supplier_price: product ? f(it.supplier_price) || null : null,
    supplier_currency: supplierCurrency,
    supplier_exchange_rate: product && supplierCurrency && supplierCurrency !== header.currency ? rate || null : null,
    moq: header.document_type === "quotation" ? parseInt(it.moq) || null : null,
    all_inclusive: !!it.all_inclusive,
    client_ref: str(it.client_ref) || null,
    client_order_line_id: it.client_order_line_id || null,
  };
}

// Price tiers only exist on quotations. max_qty omitted = a single quantity (max = min);
// open_ended = "min_qty and more" (max null) — the form's isRange with an empty max.
export function buildTierRows(itemId, tiers, header) {
  if (header.document_type !== "quotation" || !tiers?.length) return [];
  return tiers
    .filter((t) => t.price !== "" && t.price != null)
    .map((t) => {
      const minQty = parseInt(t.min_qty) || 1;
      return {
        quotation_item_id: itemId,
        min_qty: minQty,
        max_qty: t.open_ended ? null : t.max_qty != null && t.max_qty !== "" ? parseInt(t.max_qty) : minQty,
        price: f(t.price) || 0,
        supplier_price: t.supplier_price !== "" && t.supplier_price != null ? f(t.supplier_price) : null,
        currency: header.currency,
        notes: t.notes || null,
      };
    });
}

export function buildOptionRows(itemId, options) {
  return (options || []).map((o, i) => {
    if (!o.label) throw new ToolError("Each option needs a label.");
    return {
      quotation_item_id: itemId,
      catalog_item_option_id: o.catalog_item_option_id || null,
      option_type: o.option_type || "other",
      label: o.label,
      extra_price: f(o.extra_price) || 0,
      sort_order: i,
    };
  });
}

// Total as stored in quotations.total_amount — the one shared formula.
export function totalFor(header, items, optionsByItem) {
  return documentTotal(items, optionsByItem, header.commission_pct, { discountType: header.discount_type, discountValue: header.discount_value });
}

export function breakdownFor(header, items, optionsByItem) {
  return documentBreakdown(items, optionsByItem, {
    commissionPct: header.commission_pct,
    discountType: header.discount_type || "percentage",
    discountValue: header.discount_value,
    depositPct: header.deposit_pct,
  });
}

export const groupBy = (rows, key) => (rows || []).reduce((acc, r) => ((acc[r[key]] = acc[r[key]] || []).push(r), acc), {});

// Payments are summed as stored, without currency conversion — exactly like
// QuotationPaymentsSection / PurchaseOrderPaymentsSection. Payments in another currency are
// flagged so the agent doesn't report a misleading balance.
export function balanceOf(total, payments, currency) {
  const paid = Math.round((payments || []).reduce((s, p) => s + (parseFloat(p.amount) || 0), 0) * 100) / 100;
  const balance = Math.round((Number(total || 0) - paid) * 100) / 100;
  const foreign = (payments || []).filter((p) => p.currency && p.currency !== currency);
  return {
    total: Number(total || 0),
    paid,
    balance,
    status: balance <= 0.004 ? (paid > 0 ? "paid" : "no_balance") : paid > 0 ? "partial" : "unpaid",
    ...(foreign.length ? { warning: `${foreign.length} payment(s) were recorded in a currency other than ${currency}; the UI sums them without conversion, so this balance may be wrong.` } : {}),
  };
}
