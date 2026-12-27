// Database side of sales documents, shared by the sales and payments tools. Mirrors
// QuotationForm.handleSave / toggleClientVisibility (src/components/QuotationForm.jsx).
import { resolveOrCreateCatalogItem } from "../../../../src/lib/catalogItems.js";
import { ToolError, must, isUuid, resolveSupplier, activity, round2 } from "../helpers.js";
import { buildItemRow, buildTierRows, buildOptionRows, totalFor, groupBy, DOC_LABELS } from "./build.js";

export const DOC_SELECT = "*";

// A document by id or by quote_number (e.g. "2026-14").
export async function loadDoc(supabase, { quotation_id, quote_number }) {
  const key = quotation_id || quote_number;
  if (!key) throw new ToolError("Pass the document's quotation_id or its quote_number (e.g. \"2026-14\").");
  const q = supabase.from("quotations").select(DOC_SELECT);
  const doc = must(await (isUuid(key) ? q.eq("id", key) : q.eq("quote_number", String(key).trim())).maybeSingle(), "load document");
  if (!doc) throw new ToolError(`No quotation/proforma/invoice "${key}". Use list_sales_documents to find it.`);
  return doc;
}

export async function loadItems(supabase, quotationId) {
  const items = must(await supabase.from("quotation_items").select("*").eq("quotation_id", quotationId).order("sort_order"), "load items") || [];
  const ids = items.map((i) => i.id);
  let options = [];
  let tiers = [];
  if (ids.length) {
    options = must(await supabase.from("quotation_item_options").select("*").in("quotation_item_id", ids).order("sort_order"), "load options") || [];
    tiers = must(await supabase.from("quotation_item_price_tiers").select("*").in("quotation_item_id", ids).order("min_qty"), "load tiers") || [];
  }
  return { items, optionsByItem: groupBy(options, "quotation_item_id"), tiersByItem: groupBy(tiers, "quotation_item_id") };
}

// Is the client actually seeing this document? Both the document and its project must be visible.
export async function visibility(supabase, doc) {
  const track = must(await supabase.from("tracks").select("id, name, show_to_client, client_id, clients(company_name)").eq("id", doc.track_id).maybeSingle(), "load project");
  return { track, visibleToClient: doc.show_to_client !== false && track?.show_to_client === true };
}

// Recomputes total_amount from the stored items (never from what the caller claims) and saves
// it; logs quotation_updated when it changed, like the form does.
export async function recomputeAndStoreTotal(supabase, doc, userId) {
  const { items, optionsByItem } = await loadItems(supabase, doc.id);
  const total = totalFor(doc, items, optionsByItem);
  const previous = Number(doc.total_amount || 0);
  if (Math.abs(previous - total) > 0.004) {
    must(await supabase.from("quotations").update({ total_amount: total }).eq("id", doc.id), "save total");
    if (doc.track_id) {
      await activity(supabase, doc.track_id, "quotation_updated", { quote_number: doc.quote_number, currency: doc.currency, from_total: previous, to_total: total }, { quotationId: doc.id, userId });
    }
  }
  return { total, previous_total: previous, item_count: items.length };
}

// Inserts items (with catalog dedup, supplier resolution, tiers and options) after the existing
// ones. `header` is the stored document row.
export async function insertItems(supabase, header, inputItems, startSort = 0) {
  if (!inputItems?.length) return [];
  const prepared = [];
  for (let i = 0; i < inputItems.length; i++) {
    const it = inputItems[i];
    let supplierId = null;
    if (header.type === "product" && (it.supplier_id || it.supplier_name)) {
      supplierId = (await resolveSupplier(supabase, { supplier_id: it.supplier_id, supplier_name: it.supplier_name })).id;
    }
    const row = buildItemRow({ ...it, supplier_id: supplierId }, header);

    // Same choke point as the form: reuse a catalog product (by item_number, or by description
    // when there's no item_number) before ever creating a new one.
    let catalogId = it.catalog_item_id || null;
    if (catalogId) {
      const cat = must(await supabase.from("catalog_items").select("id, picture_url").eq("id", catalogId).maybeSingle(), "load catalog item");
      if (!cat) throw new ToolError(`No catalog item with id ${catalogId}.`);
      if (row.picture_url && !cat.picture_url) await supabase.from("catalog_items").update({ picture_url: row.picture_url }).eq("id", catalogId);
      if (!row.picture_url && cat.picture_url) row.picture_url = cat.picture_url;
    } else if (row.description) {
      const cat = await resolveOrCreateCatalogItem(supabase, { item_number: row.item_number, description: row.description, picture_url: row.picture_url, default_price: row.price || null });
      catalogId = cat?.id || null;
      if (cat && row.picture_url && !cat.picture_url) await supabase.from("catalog_items").update({ picture_url: row.picture_url }).eq("id", cat.id);
      if (cat && !row.picture_url && cat.picture_url) row.picture_url = cat.picture_url;
    }
    prepared.push({ ...row, quotation_id: header.id, catalog_item_id: catalogId, sort_order: startSort + i });
  }

  const inserted = must(await supabase.from("quotation_items").insert(prepared).select("id, sort_order, description, item_number, quantity, price"), "insert items") || [];
  const tierRows = [];
  const optionRows = [];
  for (const row of inserted) {
    const src = inputItems[row.sort_order - startSort];
    tierRows.push(...buildTierRows(row.id, src?.price_tiers, header));
    optionRows.push(...buildOptionRows(row.id, src?.options));
  }
  if (tierRows.length) must(await supabase.from("quotation_item_price_tiers").insert(tierRows), "insert price tiers");
  if (optionRows.length) must(await supabase.from("quotation_item_options").insert(optionRows), "insert options");
  return inserted;
}

// Where a quotation item is used elsewhere — deleting it unlinks those rows (FKs are SET NULL).
export async function itemReferences(supabase, itemId) {
  const [po, pl, col] = await Promise.all([
    supabase.from("purchase_order_items").select("id, purchase_order_id, purchase_orders(po_number)").eq("quotation_item_id", itemId),
    supabase.from("packing_list_items").select("id, packing_list_id, packing_lists(pl_number)").eq("quotation_item_id", itemId),
    supabase.from("client_order_lines").select("id, order_id").eq("quotation_item_id", itemId),
  ]);
  return {
    purchase_orders: [...new Set((po.data || []).map((r) => r.purchase_orders?.po_number).filter(Boolean))],
    packing_lists: [...new Set((pl.data || []).map((r) => r.packing_lists?.pl_number).filter(Boolean))],
    client_order_lines: (col.data || []).length,
  };
}

export const docLabel = (k) => DOC_LABELS[k] || k;

export function compactDoc(d, extra = {}) {
  return {
    id: d.id,
    quote_number: d.quote_number,
    document_type: d.document_type || "quotation",
    purpose: d.purpose || null,
    type: d.type,
    currency: d.currency,
    total_amount: round2(d.total_amount),
    client: d.client_name || null,
    project: d.project_name || null,
    track_id: d.track_id,
    show_to_client: d.show_to_client !== false,
    created_at: d.created_at,
    ...extra,
  };
}
