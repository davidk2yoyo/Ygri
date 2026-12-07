import { syncQuotationFromOrder } from "./orderToQuotation";
import { documentTotal } from "./splitInvoice";
import { createProjectActivity } from "./projectActivity";

// Staff: attach a client order (typically an addition the client uploaded) to a project that already exists.
// The order's lines go in as NEW items — either in a brand-new proforma/invoice of that project (born hidden from the
// client) or appended to an existing one. APPEND ONLY: nothing already in the document is deleted or changed
// (no removals, no quantity updates); the new items come after the existing ones and the document total is recalculated.
// Each new item keeps its link to the order line, so the client sees the offer next to what they asked for.
export async function addOrderToProject(supabase, { order, lines, trackId, mode, docType = "proforma", quotationId = null, label = "", supplierMap, hideWhileEditing = false, actorName }) {
  if (order.track_id) throw new Error("Este pedido ya está ligado a un proyecto. Desvincúlalo primero.");
  if (!lines?.length) throw new Error("Elige al menos una línea.");
  if (mode !== "new" && mode !== "existing") throw new Error("Elige dónde agregarlo.");

  const { data: track } = await supabase.from("tracks").select("id, name, client_id, workflow_template_id").eq("id", trackId).single();
  if (!track) throw new Error("No se encontró el proyecto.");
  if (track.client_id !== order.client_id) throw new Error("Ese proyecto es de otro cliente.");

  let target, created = null, hidden = false;
  if (mode === "new") {
    const { data: wf } = track.workflow_template_id ? await supabase.from("workflow_templates").select("name").eq("id", track.workflow_template_id).single() : { data: null };
    const { data: client } = await supabase.from("clients").select("company_name").eq("id", track.client_id).maybeSingle();
    const { data: quote, error: qErr } = await supabase.from("quotations").insert({
      track_id: trackId, type: String(wf?.name || "").toLowerCase() === "service" ? "service" : "product", currency: "USD", document_type: docType,
      client_name: client?.company_name || null, project_name: track.name, total_amount: 0,
      purpose: label.trim() || (order.reference ? `Adición ${order.reference}` : "Adición"), show_to_client: false,
    }).select().single();
    if (qErr) throw qErr;
    target = quote; created = quote;
  } else {
    const { data: ex } = quotationId ? await supabase.from("quotations").select("*").eq("id", quotationId).single() : { data: null };
    if (!ex) throw new Error("No se encontró el documento.");
    if (ex.track_id !== trackId) throw new Error("Ese documento no es de ese proyecto.");
    target = ex;
    if (hideWhileEditing && ex.show_to_client) {
      const { error } = await supabase.from("quotations").update({ show_to_client: false }).eq("id", ex.id);
      if (error) throw error;
      hidden = true;
    }
  }

  try {
    // new items go after the ones that are already there
    const { data: last } = await supabase.from("quotation_items").select("sort_order").eq("quotation_id", target.id).order("sort_order", { ascending: false }).limit(1);
    const sortStart = ((last && last[0] && last[0].sort_order) ?? -1) + 1;
    await syncQuotationFromOrder(supabase, {
      quotationId: target.id, order, newLines: lines, qtyChanges: [], removedIds: [], supplierMap, actorName, sortStart,
    });

    // total = all items (the existing ones untouched) + the new ones
    const { data: items } = await supabase.from("quotation_items").select("*").eq("quotation_id", target.id);
    const ids = (items || []).map(i => i.id);
    const { data: opts } = ids.length ? await supabase.from("quotation_item_options").select("*").in("quotation_item_id", ids) : { data: [] };
    const optionsByItem = {};
    (opts || []).forEach(o => { (optionsByItem[o.quotation_item_id] ||= []).push(o); });
    const total = documentTotal(items || [], optionsByItem, target.commission_pct);
    const { error: tErr } = await supabase.from("quotations").update({ total_amount: total, updated_at: new Date().toISOString() }).eq("id", target.id);
    if (tErr) throw tErr;

    const { error: oErr } = await supabase.from("client_orders").update({
      track_id: trackId, quotation_id: target.id, status: "in_review", updated_at: new Date().toISOString(),
    }).eq("id", order.id);
    if (oErr) throw oErr;
  } catch (e) {
    // a document created just for this is removed again; an existing one is never deleted (its items were only added to)
    if (created) await supabase.from("quotations").delete().eq("id", created.id);
    if (hidden) await supabase.from("quotations").update({ show_to_client: true }).eq("id", target.id);
    throw e;
  }

  const where = `${track.name} · ${target.quote_number || ""}${created ? " (documento nuevo)" : ""}`.trim();
  await supabase.from("client_order_events").insert({
    order_id: order.id, actor_type: "staff", actor_name: actorName, kind: "added_to_project", note: `${where} · +${lines.length} línea(s)`,
  });
  createProjectActivity(trackId, "quotation_items_added", { quote_number: target.quote_number, items: lines.length, order: order.reference || null }, { quotationId: target.id });
  return { quotation: target, created: !!created, added: lines.length, hidden };
}
