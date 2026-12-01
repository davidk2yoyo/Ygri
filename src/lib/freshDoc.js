import { makeReadiness } from "./readiness";

// Exports must print what is saved NOW, not what the screen loaded earlier: the quotation stores the client's
// name as text (stale after a rename), so the client is resolved through the project's client id instead.
export async function fetchFreshDocContext(supabase, quotationId) {
  const { data: quotation } = await supabase.from("quotations").select("*").eq("id", quotationId).single();
  if (!quotation) return null;
  let track = null, client = null;
  if (quotation.track_id) {
    const { data: t } = await supabase.from("tracks").select("id, name, client_id").eq("id", quotation.track_id).maybeSingle();
    track = t || null;
    if (t?.client_id) {
      const { data: c } = await supabase.from("clients").select("*").eq("id", t.client_id).maybeSingle();
      client = c || null;
    }
  }
  // no client through the project (or it was deleted): fall back to the name written on the document
  if (!client && quotation.client_name) {
    const safe = String(quotation.client_name).replace(/[\\%_]/g, m => "\\" + m);
    const { data: c } = await supabase.from("clients").select("*").ilike("company_name", safe).limit(1).maybeSingle();
    client = c || null;
  }
  return {
    quotation,
    clientName: client?.company_name || quotation.client_name || null,
    clientDetails: client,
    projectName: track?.name || quotation.project_name || null,
  };
}

// The document's items as saved, with chosen options and quantity price tiers.
export async function fetchFreshQuotationItems(supabase, quotationId) {
  const { data: rows } = await supabase.from("quotation_items").select("*").eq("quotation_id", quotationId).order("sort_order");
  const items = rows || [];
  const ids = items.map(i => i.id);
  if (!ids.length) return items;
  const [{ data: opts }, { data: tiers }] = await Promise.all([
    supabase.from("quotation_item_options").select("*").in("quotation_item_id", ids).order("sort_order"),
    supabase.from("quotation_item_price_tiers").select("*").in("quotation_item_id", ids).order("min_qty"),
  ]);
  const o = {}, t = {};
  (opts || []).forEach(x => { (o[x.quotation_item_id] ||= []).push(x); });
  (tiers || []).forEach(x => { (t[x.quotation_item_id] ||= []).push(x); });
  return items.map(i => ({ ...i, selectedOptions: o[i.id] || [], priceTiers: t[i.id] || [] }));
}

export async function fetchFreshPayments(supabase, quotationId) {
  const { data } = await supabase.from("quotation_payments").select("*").eq("quotation_id", quotationId).order("payment_date");
  return data || [];
}

// Readiness of this document's items, from the production items as they are now (after a split: only this document's).
export async function fetchReadiness(supabase, quotation) {
  if (!quotation?.track_id) return null;
  const { data: pos } = await supabase.from("purchase_orders").select("id").eq("track_id", quotation.track_id);
  const poIds = (pos || []).map(p => p.id);
  if (!poIds.length) return makeReadiness([]);
  const cols = (c) => supabase.from("purchase_order_items").select(c).in("purchase_order_id", poIds);
  let { data: poi, error } = await cols("id, item_number, description, ready_at, client_order_line_id");
  if (error) ({ data: poi } = await cols("id, item_number, description, ready_at"));
  let list = poi || [];
  if (quotation.id) {
    const { data: docs, error: dErr } = await supabase.rpc("production_item_documents", { p_track_id: quotation.track_id, p_only_visible: false });
    if (!dErr && docs && new Set(docs.map(d => d.quotation_id)).size > 1) {
      const mine = new Set(docs.filter(d => d.quotation_id === quotation.id).map(d => d.po_item_id));
      list = list.filter(p => mine.has(p.id));
    }
  }
  return makeReadiness(list);
}

// Does the client's record have what a consignee block needs? (so a silent empty block never ships)
export const clientHasContactData = (c) => !!(c && (c.address || c.rut_nit || c.city || c.phone || c.email));
