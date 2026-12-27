// The one formula for a quotation/proforma/invoice total — pure (no imports), so the
// browser (QuotationForm, splitInvoice, …) and the serverless functions (api/_lib/mcp)
// compute total_amount exactly the same way.
//
//   line     = (price + chosen-option extras) × qty      (extras ignored when all_inclusive)
//   subtotal = Σ line
//   total    = subtotal + subtotal × commission% − discount
//   discount = discount_type "fixed" ? discount_value : subtotal × discount_value%

const num = (v) => parseFloat(v) || 0;

export function lineValue(item, options = []) {
  const extra = item.all_inclusive ? 0 : options.reduce((s, o) => s + num(o.extra_price), 0);
  return (num(item.price) + extra) * (parseInt(item.quantity) || 1);
}

// A percentage discount prorates naturally off whichever subtotal is passed in (same as
// commission already does). A FIXED discount doesn't prorate across a split — it's kept
// whole on the remaining ("kept") document rather than being split or duplicated, since
// the discount was negotiated against the original invoice as a whole.
export function documentTotal(items, optionsByItem, commissionPct, { discountType = "percentage", discountValue = 0, applyFixedDiscount = true } = {}) {
  const sub = items.reduce((s, it) => s + lineValue(it, optionsByItem[it.id] || []), 0);
  const withCommission = sub * (1 + num(commissionPct) / 100);
  const discAmt = discountType === "fixed"
    ? (applyFixedDiscount ? num(discountValue) : 0)
    : sub * (num(discountValue) / 100);
  return Math.round((withCommission - discAmt) * 100) / 100;
}

// Full breakdown for one document, for anything that needs to show or store more than the total.
export function documentBreakdown(items, optionsByItem, { commissionPct = 0, discountType = "percentage", discountValue = 0, depositPct = null } = {}) {
  const subtotal = items.reduce((s, it) => s + lineValue(it, optionsByItem[it.id] || []), 0);
  const commission = subtotal * num(commissionPct) / 100;
  const discount = discountType === "fixed" ? num(discountValue) : subtotal * num(discountValue) / 100;
  const total = Math.round((subtotal + commission - discount) * 100) / 100;
  const deposit = depositPct != null && depositPct !== "" ? Math.round(total * num(depositPct)) / 100 : null;
  return { subtotal: Math.round(subtotal * 100) / 100, commission: Math.round(commission * 100) / 100, discount: Math.round(discount * 100) / 100, total, deposit };
}
