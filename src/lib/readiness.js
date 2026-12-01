// Is a quotation item already finished in production? Matches the production item through the client's
// order line when both carry it (exact), else by item number, else — for products with no number — by
// description. `poItems`: production items { item_number, description, ready_at, client_order_line_id }.
const norm = (v) => String(v || "").trim().toLowerCase();

export function makeReadiness(poItems = []) {
  const byLine = new Map();
  poItems.forEach(p => { if (p.client_order_line_id) byLine.set(p.client_order_line_id, byLine.get(p.client_order_line_id) || !!p.ready_at); });
  const unlinked = poItems.filter(p => !p.client_order_line_id && p.ready_at);
  const readyNums = new Set(unlinked.map(p => norm(p.item_number)).filter(Boolean));
  const readyDescs = new Set(unlinked.filter(p => !norm(p.item_number)).map(p => norm(p.description)).filter(Boolean));
  return (it) => {
    if (it.client_order_line_id && byLine.has(it.client_order_line_id)) return byLine.get(it.client_order_line_id);
    const n = norm(it.item_number);
    if (n) return readyNums.has(n);
    const d = norm(it.description);
    return d ? readyDescs.has(d) : false;
  };
}

// Portal side: production items come from the orders RPC (no line id); `docs` restricts them to one document when the order was split.
export function readinessFromPOs(purchaseOrders = [], quoteNumber = null) {
  const items = purchaseOrders.flatMap(po => po.items || []).filter(i =>
    !(quoteNumber && Array.isArray(i.docs) && i.docs.length && !i.docs.some(d => d.quote_number === quoteNumber)));
  return makeReadiness(items);
}
