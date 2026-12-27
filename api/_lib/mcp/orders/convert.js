// Server twins of src/lib/orderToQuotation.js and src/lib/addOrderToProject.js (those import the
// browser Supabase client, so they can't run in a serverless function). Same tables, same rows,
// same client_order_events kinds and project activity — keep them in step with the originals.
// Differences: the acting user comes from ctx instead of the browser session, and
// addOrderToProject's recalculated total also applies the document's discount (the browser
// version passes only the commission, which drops a discount; QuotationForm applies both).
import { resolveOrCreateCatalogItem } from "../../../../src/lib/catalogItems.js";
import { documentTotal } from "../../../../src/lib/quotationTotals.js";
import { createProjectActivityServer } from "../../ai/projectActivityServer.js";

// What the client asked for (packaging, colour, marking, brand) becomes the item's chosen
// options on the quotation, so staff only has to price them. (= optionsFor in orderToQuotation.js)
export function optionsFor(l) {
  const out = [];
  if (l.packaging) out.push({ option_type: "packaging", label: l.packaging });
  if (l.color) out.push({ option_type: "color", label: l.color });
  if (l.marking === true) out.push({ option_type: "logo", label: l.brand ? `Marcación ${l.brand}` : "Marcación" });
  else if (l.brand) out.push({ option_type: "other", label: `Marca: ${l.brand}` });
  return out;
}

// One quotation_items row from one editable order line (lineFromDb shape). catalogId/supplierId resolved by the caller.
export function itemFromLine(l, { quotationId, catalogId, supplierId, sortOrder }) {
  return {
    ...(sortOrder != null ? { sort_order: sortOrder } : {}),
    quotation_id: quotationId, catalog_item_id: catalogId || null, item_number: l.supplier_ref || null,
    description: l.name || l.supplier_ref || l.client_ref || "",
    picture_url: l.photo_url || null, price: Number(l.price) || 0, quantity: Math.max(1, Math.round(Number(l.qty) || 1)),
    supplier_id: supplierId || null, client_ref: l.client_ref || null, client_order_line_id: l.id,
  };
}

// Supplier for a line: its own supplier_id, else the caller's supplier_map (free-text name → id),
// else an exact (case-insensitive) name match. Never a fuzzy guess — the UI makes staff confirm those.
export function supplierForLine(l, supplierMap = {}, suppliers = []) {
  if (l.supplier_id) return l.supplier_id;
  const name = (l.supplier || "").trim();
  if (!name) return null;
  if (supplierMap[name]) return supplierMap[name];
  const exact = suppliers.find((s) => (s.name || "").trim().toLowerCase() === name.toLowerCase());
  return exact?.id || null;
}

async function buildItemRows(supabase, lines, { quotationId, needsSupplier, supplierMap, suppliers, sortStart }) {
  const catalogCache = [];
  const rows = [];
  const unresolved = new Set();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const description = l.name || l.supplier_ref || l.client_ref || "";
    let catalogId = l.catalog_item_id || null;
    if (!catalogId && description.trim()) {
      const cat = await resolveOrCreateCatalogItem(supabase, { item_number: l.supplier_ref || null, description, picture_url: l.photo_url || null, default_price: null }, catalogCache);
      if (cat) {
        catalogId = cat.id;
        catalogCache.push(cat);
      }
    }
    let supplierId = null;
    if (needsSupplier) {
      supplierId = supplierForLine(l, supplierMap, suppliers);
      if (!supplierId && l.supplier?.trim()) unresolved.add(l.supplier.trim());
    }
    rows.push(itemFromLine(l, { quotationId, catalogId, supplierId, sortOrder: sortStart != null ? sortStart + i : i }));
  }
  return { rows, unresolved: [...unresolved] };
}

async function insertItemsWithOptions(supabase, rows, lines) {
  const { data: inserted, error } = await supabase.from("quotation_items").insert(rows).select("id, client_order_line_id");
  if (error) throw error;
  const optionRows = [];
  (inserted || []).forEach((row) => {
    const l = lines.find((x) => x.id === row.client_order_line_id);
    if (l) optionsFor(l).forEach((o, oi) => optionRows.push({ quotation_item_id: row.id, ...o, extra_price: 0, sort_order: oi }));
  });
  if (optionRows.length) {
    const { error: oErr } = await supabase.from("quotation_item_options").insert(optionRows);
    if (oErr) throw oErr;
  }
  return inserted || [];
}

// = createProjectAndQuotation: new project + draft quotation with one item per line, linked back to the order.
export async function createProjectAndQuotation(supabase, { order, lines, projectName, workflow, showToClient, actorName, userId, supplierMap, suppliers }) {
  if (order.track_id) throw new Error("This order already has a project.");

  const { data: trackId, error: tErr } = await supabase.rpc("create_track_rpc", {
    p_client_id: order.client_id, p_name: projectName.trim(), p_remarks: `From client order ${order.reference || ""}`.trim(),
    p_workflow: workflow, p_owner_id: userId,
  });
  if (tErr) throw tErr;
  if (showToClient) await supabase.rpc("admin_toggle_track_client_visibility", { p_track_id: trackId, p_visible: true });
  await supabase.from("client_orders").update({ track_id: trackId, updated_at: new Date().toISOString() }).eq("id", order.id);
  await supabase.from("client_order_events").insert({ order_id: order.id, actor_type: "staff", actor_name: actorName, kind: "project_created", note: projectName.trim() });

  // numbering comes from the set_quote_number trigger
  const { data: quote, error: qErr } = await supabase.from("quotations").insert({
    track_id: trackId, type: String(workflow).toLowerCase() === "service" ? "service" : "product", currency: "USD", document_type: "quotation",
    client_name: order.clients?.company_name || null, project_name: projectName.trim(), total_amount: 0,
    purpose: order.reference ? `Client order ${order.reference}` : null,
  }).select().single();
  if (qErr) throw qErr;

  const needsSupplier = String(workflow).toLowerCase() !== "service";
  const { rows, unresolved } = await buildItemRows(supabase, lines, { quotationId: quote.id, needsSupplier, supplierMap, suppliers, sortStart: 0 });
  if (rows.length) await insertItemsWithOptions(supabase, rows, lines);

  await supabase.from("client_order_lines").update({ match_status: "matched" }).in("id", lines.map((l) => l.id).filter(Boolean));
  await supabase.from("client_orders").update({ quotation_id: quote.id, status: "in_review", updated_at: new Date().toISOString() }).eq("id", order.id);
  await supabase.from("client_order_events").insert({ order_id: order.id, actor_type: "staff", actor_name: actorName, kind: "quotation_created", note: quote.quote_number });
  return { trackId, quotation: quote, unresolvedSuppliers: unresolved };
}

// = addOrderToProject (append only): lines go in as NEW items of a new proforma/invoice (born hidden)
// or appended after the existing items of a document of that project; the total is recalculated.
export async function addOrderToProject(supabase, { order, lines, trackId, mode, docType = "proforma", quotationId = null, label = "", supplierMap, suppliers, hideWhileEditing = false, actorName, userId }) {
  if (order.track_id) throw new Error("Este pedido ya está ligado a un proyecto. Desvincúlalo primero.");
  if (!lines?.length) throw new Error("Elige al menos una línea.");
  if (mode !== "new" && mode !== "existing") throw new Error("Elige dónde agregarlo.");

  const { data: track } = await supabase.from("tracks").select("id, name, client_id, workflow_template_id").eq("id", trackId).single();
  if (!track) throw new Error("No se encontró el proyecto.");
  if (track.client_id !== order.client_id) throw new Error("Ese proyecto es de otro cliente.");

  const { data: wf } = track.workflow_template_id ? await supabase.from("workflow_templates").select("name").eq("id", track.workflow_template_id).single() : { data: null };
  const isService = String(wf?.name || "").toLowerCase() === "service";

  let target;
  let created = null;
  let hidden = false;
  if (mode === "new") {
    const { data: client } = await supabase.from("clients").select("company_name").eq("id", track.client_id).maybeSingle();
    const { data: quote, error: qErr } = await supabase.from("quotations").insert({
      track_id: trackId, type: isService ? "service" : "product", currency: "USD", document_type: docType,
      client_name: client?.company_name || null, project_name: track.name, total_amount: 0,
      purpose: label.trim() || (order.reference ? `Adición ${order.reference}` : "Adición"), show_to_client: false,
    }).select().single();
    if (qErr) throw qErr;
    target = quote;
    created = quote;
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

  let unresolved = [];
  let total = 0;
  try {
    const { data: last } = await supabase.from("quotation_items").select("sort_order").eq("quotation_id", target.id).order("sort_order", { ascending: false }).limit(1);
    const sortStart = ((last && last[0] && last[0].sort_order) ?? -1) + 1;
    // Service projects don't use suppliers (the UI skips the supplier step for them).
    const built = await buildItemRows(supabase, lines, { quotationId: target.id, needsSupplier: !isService, supplierMap, suppliers, sortStart });
    unresolved = built.unresolved;
    await insertItemsWithOptions(supabase, built.rows, lines);
    await supabase.from("client_order_events").insert({
      order_id: order.id, actor_type: "staff", actor_name: actorName, kind: "quotation_synced", note: `${lines.length} new item(s)`,
    });

    const { data: items } = await supabase.from("quotation_items").select("*").eq("quotation_id", target.id);
    const ids = (items || []).map((i) => i.id);
    const { data: opts } = ids.length ? await supabase.from("quotation_item_options").select("*").in("quotation_item_id", ids) : { data: [] };
    const optionsByItem = {};
    (opts || []).forEach((o) => {
      (optionsByItem[o.quotation_item_id] ||= []).push(o);
    });
    total = documentTotal(items || [], optionsByItem, target.commission_pct, { discountType: target.discount_type || "percentage", discountValue: target.discount_value || 0 });
    const { error: tErr } = await supabase.from("quotations").update({ total_amount: total, updated_at: new Date().toISOString() }).eq("id", target.id);
    if (tErr) throw tErr;

    const { error: oErr } = await supabase.from("client_orders").update({
      track_id: trackId, quotation_id: target.id, status: "in_review", updated_at: new Date().toISOString(),
    }).eq("id", order.id);
    if (oErr) throw oErr;
  } catch (e) {
    if (created) await supabase.from("quotations").delete().eq("id", created.id);
    if (hidden) await supabase.from("quotations").update({ show_to_client: true }).eq("id", target.id);
    throw e;
  }

  const where = `${track.name} · ${target.quote_number || ""}${created ? " (documento nuevo)" : ""}`.trim();
  await supabase.from("client_order_events").insert({
    order_id: order.id, actor_type: "staff", actor_name: actorName, kind: "added_to_project", note: `${where} · +${lines.length} línea(s)`,
  });
  await createProjectActivityServer(supabase, trackId, "quotation_items_added", { quote_number: target.quote_number, items: lines.length, order: order.reference || null }, { quotationId: target.id, userId });
  return { quotation: target, created: !!created, added: lines.length, hidden, total, unresolvedSuppliers: unresolved };
}

// = sendQuotationToClient: the quotation + project become visible to the client, order → quoted.
export async function sendQuotationToClient(supabase, { order, note, actorName }) {
  if (!order.quotation_id || !order.track_id) throw new Error("Create the project and quotation first.");
  const { error: qErr } = await supabase.from("quotations").update({ show_to_client: true }).eq("id", order.quotation_id);
  if (qErr) throw qErr;
  const { error: tErr } = await supabase.rpc("admin_toggle_track_client_visibility", { p_track_id: order.track_id, p_visible: true });
  if (tErr) throw tErr;
  const { error: oErr } = await supabase.from("client_orders").update({ status: "quoted", updated_at: new Date().toISOString() }).eq("id", order.id);
  if (oErr) throw oErr;
  await supabase.from("client_order_events").insert({ order_id: order.id, actor_type: "staff", actor_name: actorName, kind: "quotation_sent", note: note?.trim() || null });
}
