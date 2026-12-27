// Lookups shared by the purchasing, production and packing MCP tools.
import { ToolError, isUuid, must } from "../helpers.js";

const DOC_COLS = "id, quote_number, document_type, track_id, currency, client_name, project_name, purpose, show_to_client, created_at";

// A sales document (quotation / proforma / invoice) by id or by its number (e.g. "Q-0042").
export async function resolveSalesDocument(supabase, { quotation_id, quote_number }, { required = true } = {}) {
  if (quotation_id && !isUuid(quotation_id)) {
    quote_number = quote_number || quotation_id;
    quotation_id = null;
  }
  if (quotation_id) {
    const row = must(await supabase.from("quotations").select(DOC_COLS).eq("id", quotation_id).maybeSingle(), "load document");
    if (!row) throw new ToolError(`No quotation/proforma/invoice with id ${quotation_id}.`);
    return row;
  }
  if (quote_number?.trim()) {
    const rows = must(await supabase.from("quotations").select(DOC_COLS).ilike("quote_number", quote_number.trim()).limit(2), "find document");
    if (!rows?.length) throw new ToolError(`No quotation/proforma/invoice numbered "${quote_number}". Use list_sales_documents to find it.`);
    return rows[0];
  }
  if (required) throw new ToolError("A sales document is required: pass quotation_id or quote_number.");
  return null;
}

// A purchase order by id or by its number (e.g. "PO-0012").
export async function resolvePurchaseOrder(supabase, { purchase_order_id, po_number }, select = "*") {
  if (purchase_order_id && !isUuid(purchase_order_id)) {
    po_number = po_number || purchase_order_id;
    purchase_order_id = null;
  }
  let q = supabase.from("purchase_orders").select(select);
  if (purchase_order_id) q = q.eq("id", purchase_order_id);
  else if (po_number?.trim()) q = q.ilike("po_number", po_number.trim());
  else throw new ToolError("A purchase order is required: pass purchase_order_id or po_number.");
  const row = must(await q.maybeSingle(), "load purchase order");
  if (!row) throw new ToolError(`Purchase order ${purchase_order_id || po_number} not found. Use list_purchase_orders.`);
  return row;
}

// A packing list by id, by its number (e.g. "PL-0007"), or by its sales document (one per document).
export async function resolvePackingList(supabase, { packing_list_id, pl_number, quotation_id, quote_number }) {
  if (packing_list_id && !isUuid(packing_list_id)) {
    pl_number = pl_number || packing_list_id;
    packing_list_id = null;
  }
  let q = supabase.from("packing_lists").select("*");
  if (packing_list_id) q = q.eq("id", packing_list_id);
  else if (pl_number?.trim()) q = q.ilike("pl_number", pl_number.trim());
  else if (quotation_id || quote_number) {
    const doc = await resolveSalesDocument(supabase, { quotation_id, quote_number });
    q = q.eq("quotation_id", doc.id);
  } else throw new ToolError("A packing list is required: pass packing_list_id, pl_number, or the document (quotation_id / quote_number).");
  const row = must(await q.maybeSingle(), "load packing list");
  if (!row) throw new ToolError("Packing list not found. Create it with create_packing_list for its proforma/invoice.");
  return row;
}

// tracks has no FK from purchase_orders (track_id is a plain uuid), so project names are joined in code.
export async function projectNames(supabase, trackIds) {
  const ids = [...new Set((trackIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const rows = must(await supabase.from("tracks").select("id, name, clients(company_name)").in("id", ids), "load projects") || [];
  return Object.fromEntries(rows.map((t) => [t.id, { name: t.name, client: t.clients?.company_name || null }]));
}

export const docLabel = (t) => (t === "invoice" ? "Invoice" : t === "proforma" ? "Proforma" : "Quotation");
