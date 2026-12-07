import { createProjectActivity } from "./projectActivity";

// Move a proforma/invoice (with everything that hangs from it) into a NEW project, leaving the project's other
// invoices untouched. Hanging from the invoice, so it simply follows: items/options/tiers, client payments, packing
// list, technical annex. Moved explicitly because they also carry the project id: its documents, its tagged comments,
// the client order that points at it, and its production. Production (purchase orders) is per supplier AND project:
// a purchase order whose products all belong to this invoice moves whole (number, supplier payments and photos with it);
// one that also holds products of other invoices gets a NEW purchase order in the new project for the same supplier, and
// only this invoice's products move into it (their ready marks and dates travel). A product that is in two invoices (e.g. 600 in
// one, 400 in the other) is ONE production row: its quantity is split — what belongs to this invoice goes to the new purchase order
// (same ready mark and dates), the rest stays in the original row.

// ---- pure planning ------------------------------------------------------------------------------------------------

// poItems: [{ id, purchase_order_id, quantity }]; docsByItem: { poItemId: [quotationId, ...] } (from production_item_documents);
// qtyByItemDoc: { poItemId: { quotationId: units } } (units of that product in each invoice; optional)
export function planProductionMove({ poItems, docsByItem, qtyByItemDoc = {}, quotationId }) {
  const byPo = new Map();
  poItems.forEach(i => { (byPo.get(i.purchase_order_id) || byPo.set(i.purchase_order_id, []).get(i.purchase_order_id)).push(i); });
  const exclusive = (i) => { const d = docsByItem[i.id] || []; return d.length > 0 && d.every(x => x === quotationId); };
  const shared = (i) => { const d = docsByItem[i.id] || []; return d.includes(quotationId) && d.some(x => x !== quotationId); };

  const wholePOs = [], splitPOs = [];
  let movedItems = 0, partialItems = 0, sharedItems = 0;
  byPo.forEach((items, poId) => {
    const itemIds = items.filter(exclusive).map(i => i.id);
    const partials = [];
    items.filter(shared).forEach(i => {
      const mine = Number(qtyByItemDoc[i.id]?.[quotationId]) || 0;
      const have = Number(i.quantity) || 0;
      if (mine <= 0) { sharedItems++; return; }                    // no quantity information: leave it where it is
      if (have - mine <= 0) itemIds.push(i.id);                     // nothing would remain here: the whole row moves
      else partials.push({ itemId: i.id, qty: mine });
    });
    if (!itemIds.length && !partials.length) return;
    movedItems += itemIds.length + partials.length;
    partialItems += partials.length;
    if (!partials.length && itemIds.length === items.length) wholePOs.push(poId);
    else splitPOs.push({ poId, itemIds, partials });
  });
  return { wholePOs, splitPOs, movedItems, partialItems, sharedItems };
}

// ---- loading what the move touches (also used by the dialog's preview) --------------------------------------------

async function loadScope(supabase, quotationId) {
  const { data: q, error } = await supabase.from("quotations").select("*").eq("id", quotationId).single();
  if (error || !q) throw new Error(error?.message || "No se encontró el documento.");
  if (q.document_type !== "proforma" && q.document_type !== "invoice") throw new Error("Solo se pueden mover proformas y facturas.");
  if (!q.track_id) throw new Error("Este documento no pertenece a ningún proyecto.");

  const { data: track } = await supabase.from("tracks").select("*").eq("id", q.track_id).single();
  if (!track) throw new Error("No se encontró el proyecto del documento.");
  const { data: siblings } = await supabase.from("quotations").select("id").eq("track_id", q.track_id).in("document_type", ["proforma", "invoice"]);
  const otherInvoices = (siblings || []).filter(s => s.id !== q.id).length;

  const [docs, msgs, orders, pays, packing, annex, pos] = await Promise.all([
    supabase.from("client_documents").select("id").eq("quotation_id", q.id),
    supabase.from("project_messages").select("id").eq("quotation_id", q.id),
    supabase.from("client_orders").select("id").eq("quotation_id", q.id),
    supabase.from("quotation_payments").select("amount").eq("quotation_id", q.id),
    supabase.from("packing_lists").select("id").eq("quotation_id", q.id),
    supabase.from("technical_annexes").select("id").eq("quotation_id", q.id),
    supabase.from("purchase_orders").select("id").eq("track_id", q.track_id),
  ]);
  const poIds = (pos.data || []).map(p => p.id);
  const { data: poItems } = poIds.length ? await supabase.from("purchase_order_items").select("id, purchase_order_id, quantity").in("purchase_order_id", poIds) : { data: [] };
  const { data: docRows, error: dErr } = await supabase.rpc("production_item_documents", { p_track_id: q.track_id, p_only_visible: false });
  const docsByItem = {};
  const qtyByItemDoc = {};
  (docRows || []).forEach(r => { (docsByItem[r.po_item_id] ||= []).push(r.quotation_id); (qtyByItemDoc[r.po_item_id] ||= {})[r.quotation_id] = Number(r.qty) || 0; });

  const plan = planProductionMove({ poItems: poItems || [], docsByItem, qtyByItemDoc, quotationId: q.id });
  return {
    q, track, otherInvoices, plan, productionLinkMissing: !!dErr,
    documents: (docs.data || []).map(r => r.id), messages: (msgs.data || []).map(r => r.id), clientOrders: (orders.data || []).map(r => r.id),
    payments: { count: (pays.data || []).length, total: (pays.data || []).reduce((s, p) => s + (parseFloat(p.amount) || 0), 0) },
    hasPacking: (packing.data || []).length > 0, hasAnnex: (annex.data || []).length > 0,
  };
}

export async function previewMoveToProject(supabase, quotationId) {
  const s = await loadScope(supabase, quotationId);
  const { data: items } = await supabase.from("quotation_items").select("id").eq("quotation_id", quotationId);
  return {
    quotation: s.q, project: s.track, otherInvoices: s.otherInvoices, items: (items || []).length, payments: s.payments,
    hasPacking: s.hasPacking, hasAnnex: s.hasAnnex, documents: s.documents.length, messages: s.messages.length,
    isOrderQuotation: s.clientOrders.length > 0, production: s.plan, productionLinkMissing: s.productionLinkMissing,
  };
}

// ---- stages: put the new project on the same stage as the original (same logic the Kanban drag uses) ----------------

async function copyStages(supabase, fromTrack, toTrack) {
  const cols = "id, order_index, status, started_at, completed_at, due_date, stage_template_id";
  const [{ data: from }, { data: to }] = await Promise.all([
    supabase.from("track_stages").select(cols).eq("track_id", fromTrack.id),
    supabase.from("track_stages").select(cols).eq("track_id", toTrack.id),
  ]);
  if (!from?.length || !to?.length) return false;
  const byTemplate = Object.fromEntries(from.map(s => [s.stage_template_id, s]));
  await Promise.all(to.map(s => {
    const src = byTemplate[s.stage_template_id];
    if (!src) return null;
    return supabase.from("track_stages").update({ status: src.status, started_at: src.started_at, completed_at: src.completed_at, due_date: src.due_date }).eq("id", s.id);
  }).filter(Boolean));
  if (fromTrack.current_stage_template_id) {
    await supabase.from("tracks").update({ current_stage_template_id: fromTrack.current_stage_template_id }).eq("id", toTrack.id);
  }
  return true;
}

// ---- the move -----------------------------------------------------------------------------------------------------

export async function moveInvoiceToNewProject(supabase, { quotationId, projectName, copyStage = true, publish = false }) {
  const name = String(projectName || "").trim();
  if (!name) throw new Error("Escribe el nombre del proyecto nuevo.");
  const sc = await loadScope(supabase, quotationId);
  if (sc.productionLinkMissing) throw new Error("Falta ejecutar la migración 2026-11-30 (producción por factura) en Supabase.");
  if (sc.otherInvoices === 0) throw new Error("Esta es la única proforma/factura del proyecto: no hay nada que separar.");
  const { q, track } = sc;

  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error("User not authenticated");
  const { data: wf } = track.workflow_template_id ? await supabase.from("workflow_templates").select("name").eq("id", track.workflow_template_id).single() : { data: null };
  if (!wf?.name) throw new Error("No se pudo determinar el flujo de trabajo del proyecto.");

  const undo = [];
  try {
    // 1. the new project
    const { data: newId, error: tErr } = await supabase.rpc("create_track_rpc", {
      p_client_id: track.client_id, p_name: name, p_remarks: `Movido desde ${q.quote_number} (${track.name})`, p_workflow: wf.name, p_owner_id: user.id,
    });
    if (tErr) throw tErr;
    undo.push(() => supabase.from("tracks").delete().eq("id", newId));
    if (publish) await supabase.rpc("admin_toggle_track_client_visibility", { p_track_id: newId, p_visible: true });
    const { data: newTrack } = await supabase.from("tracks").select("*").eq("id", newId).single();
    let stagesCopied = false;
    if (copyStage) { try { stagesCopied = await copyStages(supabase, track, newTrack || { id: newId }); } catch { stagesCopied = false; } }

    // 2. the invoice (items, payments, packing list and annex hang from it and follow)
    const fromTrack = q.track_id;
    const { error: qErr } = await supabase.from("quotations").update({ track_id: newId, project_name: name, updated_at: new Date().toISOString() }).eq("id", q.id);
    if (qErr) throw qErr;
    undo.push(() => supabase.from("quotations").update({ track_id: fromTrack, project_name: q.project_name }).eq("id", q.id));

    // 3. things that carry the project id: documents, tagged comments, the client order pointing at this invoice
    if (sc.documents.length) {
      const { error } = await supabase.from("client_documents").update({ track_id: newId }).in("id", sc.documents);
      if (error) throw error;
      undo.push(() => supabase.from("client_documents").update({ track_id: fromTrack }).in("id", sc.documents));
    }
    if (sc.messages.length) {
      const { error } = await supabase.from("project_messages").update({ track_id: newId, track_stage_id: null }).in("id", sc.messages);
      if (error) throw error;
      undo.push(() => supabase.from("project_messages").update({ track_id: fromTrack }).in("id", sc.messages));
    }
    if (sc.clientOrders.length) {
      const { error } = await supabase.from("client_orders").update({ track_id: newId }).in("id", sc.clientOrders);
      if (error) throw error;
      undo.push(() => supabase.from("client_orders").update({ track_id: fromTrack }).in("id", sc.clientOrders));
    }

    // 4. production
    const { data: poRows } = await supabase.from("purchase_orders").select("*").in("id", [...sc.plan.wholePOs, ...sc.plan.splitPOs.map(p => p.poId)]);
    const poById = Object.fromEntries((poRows || []).map(p => [p.id, p]));
    for (const poId of sc.plan.wholePOs) {
      const prev = poById[poId];
      const { error } = await supabase.from("purchase_orders").update({ track_id: newId, quotation_id: q.id }).eq("id", poId);
      if (error) throw error;
      undo.push(() => supabase.from("purchase_orders").update({ track_id: fromTrack, quotation_id: prev?.quotation_id ?? null }).eq("id", poId));
    }
    for (const sp of sc.plan.splitPOs) {
      const prev = poById[sp.poId];
      const { data: created, error } = await supabase.from("purchase_orders").insert({
        track_id: newId, quotation_id: q.id, supplier_id: prev?.supplier_id ?? null, currency: prev?.currency || "USD", status: prev?.status || "draft",
        notes: prev?.notes ?? null,
      }).select().single();
      if (error) throw error;
      undo.push(() => supabase.from("purchase_orders").delete().eq("id", created.id));
      if (sp.itemIds.length) {
        const { error: mErr } = await supabase.from("purchase_order_items").update({ purchase_order_id: created.id }).in("id", sp.itemIds);
        if (mErr) throw mErr;
        undo.push(() => supabase.from("purchase_order_items").update({ purchase_order_id: sp.poId }).in("id", sp.itemIds));
      }
      // a product that is in both invoices: split its quantity between the original row and a new row in the new order
      for (const part of sp.partials) {
        const { data: orig, error: oErr } = await supabase.from("purchase_order_items").select("*").eq("id", part.itemId).single();
        if (oErr || !orig) throw oErr || new Error("No se encontró un producto de producción.");
        const copy = { ...orig };
        ["id", "created_at", "updated_at"].forEach(k => delete copy[k]);
        const { data: made, error: cErr } = await supabase.from("purchase_order_items").insert({ ...copy, purchase_order_id: created.id, quantity: part.qty }).select().single();
        if (cErr) throw cErr;
        undo.push(() => supabase.from("purchase_order_items").delete().eq("id", made.id));
        const { error: uErr } = await supabase.from("purchase_order_items").update({ quantity: (Number(orig.quantity) || 0) - part.qty }).eq("id", part.itemId);
        if (uErr) throw uErr;
        undo.push(() => supabase.from("purchase_order_items").update({ quantity: orig.quantity }).eq("id", part.itemId));
      }
    }

    // 5. a trace in both projects' conversation (best effort)
    createProjectActivity(fromTrack, "quotation_moved", { quote_number: q.quote_number, direction: "out", project: name });
    createProjectActivity(newId, "quotation_moved", { quote_number: q.quote_number, direction: "in", project: track.name }, { quotationId: q.id });

    return { projectId: newId, projectName: name, stagesCopied, production: sc.plan };
  } catch (e) {
    for (const u of undo.reverse()) { try { await u(); } catch { /* best effort */ } }
    throw e;
  }
}
