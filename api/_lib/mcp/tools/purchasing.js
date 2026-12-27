// Purchase orders to suppliers (toolset "purchasing").
// Mirrors: src/pages/PurchaseOrderNewPage.jsx (create), src/pages/PurchaseOrderDetailPage.jsx (edit),
// src/pages/PurchaseOrdersPage.jsx (list totals), src/lib/productionSync.js (missing products).
// po_number is assigned by the database trigger set_po_number (PO-0001, …) — never sent from here.
import { S, ToolError, must, clampLimit, todayInOrg, resolveSupplier, resolveProject, isUuid, assertDate } from "../helpers.js";
import { resolveSalesDocument, resolvePurchaseOrder, projectNames, docLabel } from "../purchasing/common.js";
import { poTotals, readinessSummary, productionFlags, PO_STATUSES, PO_STATUS_LABELS } from "../purchasing/logic.js";
import { findProductionGaps, applyProductionSync, insertPurchaseOrderItems } from "../../../../src/lib/productionSync.js";

const poRef = () => ({
  purchase_order_id: S.str("Purchase order id (uuid)"),
  po_number: S.str("Purchase order number, e.g. PO-0012 — used when purchase_order_id is not known"),
});
const docRef = () => ({
  quotation_id: S.str("Sales document id (quotation/proforma/invoice uuid)"),
  quote_number: S.str("Sales document number, e.g. the proforma's quote_number — used when quotation_id is not known"),
});

const PO_ITEM_COLS = "id, quotation_item_id, client_order_line_id, item_number, description, picture_url, quantity, price, sort_order, ready_at, expected_ready_date, notes";

function shapeItem(it, today) {
  const f = productionFlags(it, today);
  return {
    id: it.id,
    item_number: it.item_number,
    description: it.description,
    quantity: it.quantity,
    price: Number(it.price) || 0,
    line_total: Math.round((Number(it.price) || 0) * (parseInt(it.quantity) || 1) * 100) / 100,
    ready: f.ready,
    ready_at: it.ready_at,
    expected_ready_date: it.expected_ready_date,
    late: f.late,
    notes: it.notes || null,
    quotation_item_id: it.quotation_item_id,
    client_order_line_id: it.client_order_line_id || null,
    picture_url: it.picture_url || null,
  };
}

async function loadPurchaseOrderFull(supabase, po) {
  const today = todayInOrg();
  const [items, payments, photos, supplier, doc, names] = await Promise.all([
    supabase.from("purchase_order_items").select(PO_ITEM_COLS).eq("purchase_order_id", po.id).order("sort_order").then((r) => must(r, "load PO items") || []),
    supabase.from("purchase_order_payments").select("id, amount, currency, payment_date, method, reference").eq("purchase_order_id", po.id).order("payment_date").then((r) => must(r, "load PO payments") || []),
    supabase.from("purchase_order_photos").select("id, photo_url, caption, created_at").eq("purchase_order_id", po.id).order("created_at").then((r) => must(r, "load PO photos") || []),
    po.supplier_id ? supabase.from("suppliers").select("id, name, email, sales_person, wechat_or_whatsapp").eq("id", po.supplier_id).maybeSingle().then((r) => must(r, "load supplier")) : null,
    po.quotation_id ? supabase.from("quotations").select("id, quote_number, document_type").eq("id", po.quotation_id).maybeSingle().then((r) => must(r, "load document")) : null,
    projectNames(supabase, [po.track_id]),
  ]);
  const totals = poTotals(items, payments);
  return {
    id: po.id,
    po_number: po.po_number,
    status: po.status,
    status_label: PO_STATUS_LABELS[po.status] || po.status,
    currency: po.currency,
    notes: po.notes,
    created_at: po.created_at,
    supplier: supplier || null,
    project: po.track_id ? { id: po.track_id, ...(names[po.track_id] || {}) } : null,
    sales_document: doc ? { id: doc.id, quote_number: doc.quote_number, document_type: doc.document_type } : null,
    totals,
    readiness: readinessSummary(items, today),
    items: items.map((it) => shapeItem(it, today)),
    payments,
    photos,
  };
}

export const tools = [
  {
    name: "list_purchase_orders",
    toolset: "purchasing",
    access: "read",
    title: "Listar órdenes de compra",
    description:
      "List purchase orders (POs) to suppliers, newest first, with total, paid, balance and production readiness (ready/total items). Filter by supplier, project, sales document or status (draft = not yet placed, placed = placed with the supplier, completed, cancelled). Returns each PO's id and po_number — use get_purchase_order for items.",
    inputSchema: S.obj({
      ...S.supplier(),
      ...S.project(),
      ...docRef(),
      status: S.enum(PO_STATUSES, "Only POs in this status"),
      open_only: S.bool("Only draft or placed POs (not completed/cancelled)"),
      limit: S.limit(30, 200),
    }),
    async handler(args, { supabase }) {
      let q = supabase
        .from("purchase_orders")
        .select("id, po_number, status, currency, track_id, quotation_id, supplier_id, notes, created_at, suppliers(name), quotations(quote_number, document_type), purchase_order_items(id, quantity, price, ready_at, expected_ready_date), purchase_order_payments(amount)")
        .order("created_at", { ascending: false })
        .limit(clampLimit(args.limit, 30, 200));
      if (args.supplier_id || args.supplier_name) q = q.eq("supplier_id", (await resolveSupplier(supabase, args)).id);
      if (args.track_id || args.project_name) q = q.eq("track_id", (await resolveProject(supabase, args)).id);
      if (args.quotation_id || args.quote_number) q = q.eq("quotation_id", (await resolveSalesDocument(supabase, args)).id);
      if (args.status) q = q.eq("status", args.status);
      else if (args.open_only) q = q.in("status", ["draft", "placed"]);
      const rows = must(await q, "list purchase orders") || [];
      const names = await projectNames(supabase, rows.map((r) => r.track_id));
      const today = todayInOrg();
      return {
        count: rows.length,
        purchase_orders: rows.map((po) => {
          const items = po.purchase_order_items || [];
          const t = poTotals(items, po.purchase_order_payments || []);
          const rd = readinessSummary(items, today);
          return {
            id: po.id,
            po_number: po.po_number,
            status: po.status,
            supplier: po.suppliers?.name || null,
            supplier_id: po.supplier_id,
            project: names[po.track_id]?.name || null,
            client: names[po.track_id]?.client || null,
            track_id: po.track_id,
            sales_document: po.quotations?.quote_number || null,
            currency: po.currency,
            items: items.length,
            total: t.total,
            paid: t.paid,
            balance: t.balance,
            ready: `${rd.ready}/${rd.total}`,
            late_items: rd.late,
            created_at: po.created_at,
          };
        }),
      };
    },
  },
  {
    name: "get_purchase_order",
    toolset: "purchasing",
    access: "read",
    title: "Ver orden de compra",
    description:
      "Full purchase order: supplier (with contact), project, source sales document, every item (qty, supplier price, line total, ready / expected ready date / late, internal production note), totals (total, paid, balance), supplier payments and production photos. Item ids returned here are what update_purchase_order_item and the production tools take.",
    inputSchema: S.obj(poRef()),
    async handler(args, { supabase }) {
      const po = await resolvePurchaseOrder(supabase, args);
      return loadPurchaseOrderFull(supabase, po);
    },
  },
  {
    name: "create_purchase_order",
    toolset: "purchasing",
    access: "write",
    title: "Crear orden de compra",
    description:
      "Create purchase order(s) from a sales document (quotation/proforma/invoice), exactly like Ygri's 'New Purchase Order' screen: items are copied from the document's items that have a supplier, priced at the SUPPLIER price (quotation_items.supplier_price, not the client price), in the supplier's currency. One PO is created per supplier. Pass supplier_id/supplier_name to order only that supplier's items, and/or quotation_item_ids to order only some items. If a PO for the same document and supplier already exists, it is NOT duplicated — it is returned under already_existing (use add_purchase_order_items or add_missing_to_purchase_orders to extend it). New POs start as status draft. Next: get_purchase_order, then place_purchase_order once confirmed with the supplier.",
    inputSchema: S.obj({
      ...docRef(),
      ...S.supplier(),
      quotation_item_ids: S.arr({ type: "string" }, "Only these document item ids (from get_sales_document). Omit for all items of the chosen supplier(s)."),
      allow_duplicate: S.bool("Create a new PO even if one already exists for this document and supplier (default false)"),
    }),
    summarize: (a) => `Crear orden de compra desde ${a.quote_number || a.quotation_id}${a.supplier_name ? ` para ${a.supplier_name}` : ""}`,
    async handler(args, { supabase }) {
      const doc = await resolveSalesDocument(supabase, args);
      if (!doc.track_id) throw new ToolError("This document has no project; a purchase order needs one.");
      const supplier = args.supplier_id || args.supplier_name ? await resolveSupplier(supabase, args) : null;

      const qItems = must(await supabase.from("quotation_items").select("*").eq("quotation_id", doc.id).order("sort_order"), "load document items") || [];
      let picked = qItems.filter((it) => it.supplier_id);
      if (supplier) picked = picked.filter((it) => it.supplier_id === supplier.id);
      if (args.quotation_item_ids?.length) {
        const want = new Set(args.quotation_item_ids);
        const unknown = args.quotation_item_ids.filter((id) => !qItems.some((it) => it.id === id));
        if (unknown.length) throw new ToolError(`These item ids are not in ${doc.quote_number}: ${unknown.join(", ")}`);
        const noSupplier = qItems.filter((it) => want.has(it.id) && !it.supplier_id);
        if (noSupplier.length) throw new ToolError(`These items have no supplier assigned in ${doc.quote_number}; set it on the document first: ${noSupplier.map((i) => i.description || i.item_number).join("; ")}`);
        picked = picked.filter((it) => want.has(it.id));
      }
      if (!picked.length) {
        throw new ToolError(supplier ? `${doc.quote_number} has no items for supplier ${supplier.name}.` : `${doc.quote_number} has no items with a supplier assigned.`);
      }

      const bySupplier = new Map();
      for (const it of picked) {
        if (!bySupplier.has(it.supplier_id)) bySupplier.set(it.supplier_id, []);
        bySupplier.get(it.supplier_id).push(it);
      }
      const supIds = [...bySupplier.keys()];
      const supRows = must(await supabase.from("suppliers").select("id, name").in("id", supIds), "load suppliers") || [];
      const supName = Object.fromEntries(supRows.map((s) => [s.id, s.name]));
      const existing = must(await supabase.from("purchase_orders").select("id, po_number, supplier_id, status").eq("quotation_id", doc.id).in("supplier_id", supIds), "check existing POs") || [];

      const created = [];
      const already = [];
      for (const [supplierId, groupItems] of bySupplier) {
        const prev = existing.find((p) => p.supplier_id === supplierId);
        if (prev && !args.allow_duplicate) {
          already.push({ id: prev.id, po_number: prev.po_number, status: prev.status, supplier: supName[supplierId] || null });
          continue;
        }
        const currency = groupItems[0]?.supplier_currency || doc.currency || "USD";
        const po = must(await supabase.from("purchase_orders").insert({ track_id: doc.track_id, quotation_id: doc.id, supplier_id: supplierId, currency }).select().single(), "create purchase order");
        const rows = groupItems.map((it, idx) => ({
          purchase_order_id: po.id,
          quotation_item_id: it.id,
          item_number: it.item_number,
          description: it.description,
          picture_url: it.picture_url,
          quantity: it.quantity,
          price: parseFloat(it.supplier_price) || 0,
          sort_order: idx,
          client_order_line_id: it.client_order_line_id || null,
        }));
        try {
          await insertPurchaseOrderItems(supabase, rows);
        } catch (e) {
          throw new ToolError(`PO ${po.po_number} was created but its items failed: ${e.message}. Open it with get_purchase_order.`);
        }
        const totals = poTotals(rows);
        created.push({
          id: po.id,
          po_number: po.po_number,
          supplier: supName[supplierId] || null,
          currency,
          items: rows.length,
          total: totals.total,
          items_without_supplier_price: groupItems.filter((it) => !(parseFloat(it.supplier_price) > 0)).map((it) => it.description || it.item_number),
        });
      }
      return {
        sales_document: `${docLabel(doc.document_type)} ${doc.quote_number}`,
        created,
        already_existing: already,
        note: created.some((c) => c.items_without_supplier_price.length) ? "Some items had no supplier price and were added at 0 — fix them with update_purchase_order_item." : undefined,
      };
    },
  },
  {
    name: "update_purchase_order",
    toolset: "purchasing",
    access: "write",
    title: "Editar orden de compra",
    description:
      "Change a purchase order's internal notes (delivery time, negotiated terms, remarks) and/or move it to status draft or completed (completed = everything received from the supplier). To mark it placed with the supplier use place_purchase_order; to cancel use cancel_purchase_order.",
    inputSchema: S.obj({ ...poRef(), notes: S.str("New notes (replaces the current notes; empty string clears them)"), status: S.enum(["draft", "completed"], "New status") }),
    summarize: (a) => `Editar orden ${a.po_number || a.purchase_order_id}`,
    async handler(args, { supabase }) {
      const po = await resolvePurchaseOrder(supabase, args);
      const patch = {};
      if (args.notes !== undefined) patch.notes = args.notes === "" ? null : args.notes;
      if (args.status) patch.status = args.status;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change: pass notes and/or status.");
      const row = must(await supabase.from("purchase_orders").update(patch).eq("id", po.id).select("id, po_number, status, notes").single(), "update purchase order");
      return { ok: true, purchase_order: row };
    },
  },
  {
    name: "place_purchase_order",
    toolset: "purchasing",
    access: "sensitive",
    title: "Marcar orden como colocada con el proveedor",
    description:
      "Mark a purchase order as placed with the supplier (status 'placed'): it means the order was confirmed/sent to the supplier and production starts. Use only once the user confirms the order went to the supplier. Ygri does not email the supplier itself.",
    inputSchema: S.obj({ ...poRef(), notes: S.str("Optional notes to set at the same time (replaces current notes)"), reason: S.str("Why (shown to the user in the approval queue)") }),
    summarize: (a) => `Marcar ${a.po_number || a.purchase_order_id} como colocada con el proveedor`,
    async handler(args, { supabase }) {
      const po = await resolvePurchaseOrder(supabase, args);
      if (po.status === "cancelled") throw new ToolError(`${po.po_number} is cancelled; it can't be placed.`);
      const patch = { status: "placed" };
      if (args.notes !== undefined) patch.notes = args.notes || null;
      const row = must(await supabase.from("purchase_orders").update(patch).eq("id", po.id).select("id, po_number, status").single(), "place purchase order");
      return { ok: true, purchase_order: row, previous_status: po.status };
    },
  },
  {
    name: "cancel_purchase_order",
    toolset: "purchasing",
    access: "sensitive",
    title: "Cancelar orden de compra",
    description: "Cancel a purchase order (status 'cancelled'). Items, payments and photos are kept. Its items then no longer count as production in progress.",
    inputSchema: S.obj({ ...poRef(), reason: S.str("Why it is cancelled (shown in the approval queue)") }),
    summarize: (a) => `Cancelar orden ${a.po_number || a.purchase_order_id}`,
    async handler(args, { supabase }) {
      const po = await resolvePurchaseOrder(supabase, args);
      const row = must(await supabase.from("purchase_orders").update({ status: "cancelled" }).eq("id", po.id).select("id, po_number, status").single(), "cancel purchase order");
      return { ok: true, purchase_order: row, previous_status: po.status };
    },
  },
  {
    name: "delete_purchase_order",
    toolset: "purchasing",
    access: "sensitive",
    destructive: true,
    title: "Eliminar orden de compra",
    description:
      "Permanently delete a purchase order and its items and photos. Refused when the PO has supplier payments or is not a draft — cancel it instead (cancel_purchase_order). Prefer cancelling.",
    inputSchema: S.obj({ ...poRef(), reason: S.str("Why (shown in the approval queue)") }),
    summarize: (a) => `ELIMINAR orden ${a.po_number || a.purchase_order_id}`,
    async handler(args, { supabase }) {
      const po = await resolvePurchaseOrder(supabase, args);
      if (po.status !== "draft") throw new ToolError(`${po.po_number} is ${po.status}; only drafts can be deleted. Use cancel_purchase_order.`);
      const pays = must(await supabase.from("purchase_order_payments").select("id").eq("purchase_order_id", po.id), "check payments") || [];
      if (pays.length) throw new ToolError(`${po.po_number} has ${pays.length} supplier payment(s); it can't be deleted. Use cancel_purchase_order.`);
      must(await supabase.from("purchase_orders").delete().eq("id", po.id), "delete purchase order");
      return { ok: true, deleted: po.po_number };
    },
  },
  {
    name: "add_purchase_order_items",
    toolset: "purchasing",
    access: "write",
    title: "Agregar ítems a una orden de compra",
    description:
      "Add items to an existing purchase order. Either from its sales document (quotation_item_ids — copied at the supplier price, keeping the links so production readiness reaches the client documents), or free items (item_number/description/quantity/price in the PO currency). Prefer add_missing_to_purchase_orders when the goal is 'everything on the proforma must be in production'.",
    inputSchema: S.obj({
      ...poRef(),
      quotation_item_ids: S.arr({ type: "string" }, "Sales-document item ids to copy into the PO"),
      items: S.arr(
        S.obj({ item_number: S.str("Product reference"), description: S.str("Description"), quantity: S.int("Quantity", { minimum: 1 }), price: S.num("Unit price at the supplier, in the PO currency") }, ["description", "quantity"]),
        "Free items not taken from a document"
      ),
    }),
    summarize: (a) => `Agregar ${(a.quotation_item_ids?.length || 0) + (a.items?.length || 0)} ítem(s) a ${a.po_number || a.purchase_order_id}`,
    async handler(args, { supabase }) {
      const po = await resolvePurchaseOrder(supabase, args);
      if (!args.quotation_item_ids?.length && !args.items?.length) throw new ToolError("Pass quotation_item_ids and/or items.");
      const existing = must(await supabase.from("purchase_order_items").select("id, sort_order, quotation_item_id").eq("purchase_order_id", po.id), "load PO items") || [];
      let next = existing.reduce((m, i) => Math.max(m, i.sort_order ?? -1), -1) + 1;
      const rows = [];
      const skipped = [];
      if (args.quotation_item_ids?.length) {
        const qItems = must(await supabase.from("quotation_items").select("*").in("id", args.quotation_item_ids), "load document items") || [];
        for (const id of args.quotation_item_ids) {
          const it = qItems.find((q) => q.id === id);
          if (!it) { skipped.push({ id, reason: "not found" }); continue; }
          if (existing.some((e) => e.quotation_item_id === id)) { skipped.push({ id, reason: "already in this PO" }); continue; }
          if (it.supplier_id && po.supplier_id && it.supplier_id !== po.supplier_id) { skipped.push({ id, reason: "belongs to another supplier" }); continue; }
          rows.push({ purchase_order_id: po.id, quotation_item_id: it.id, item_number: it.item_number, description: it.description, picture_url: it.picture_url, quantity: it.quantity, price: parseFloat(it.supplier_price) || 0, sort_order: next++, client_order_line_id: it.client_order_line_id || null });
        }
      }
      for (const it of args.items || []) {
        rows.push({ purchase_order_id: po.id, quotation_item_id: null, item_number: it.item_number || null, description: it.description, picture_url: null, quantity: parseInt(it.quantity) || 1, price: Number(it.price) || 0, sort_order: next++ });
      }
      if (!rows.length) return { ok: false, added: 0, skipped };
      await insertPurchaseOrderItems(supabase, rows);
      return { ok: true, po_number: po.po_number, added: rows.length, skipped };
    },
  },
  {
    name: "update_purchase_order_item",
    toolset: "purchasing",
    access: "write",
    title: "Editar ítem de orden de compra",
    description:
      "Change one purchase-order item: quantity, supplier unit price, internal production note, expected ready date, or ready state (ready=true stamps it ready now; ready=false clears it). For bulk production updates use mark_production_ready / set_expected_ready_date.",
    inputSchema: S.obj({
      item_id: S.str("purchase_order_items id (from get_purchase_order)"),
      quantity: S.int("New quantity", { minimum: 1 }),
      price: S.num("New supplier unit price (PO currency)"),
      notes: S.str("Internal production note (staff only; empty string clears)"),
      expected_ready_date: S.str("Expected ready date YYYY-MM-DD (empty string clears it)"),
      ready: S.bool("true = ready now, false = not ready"),
    }, ["item_id"]),
    summarize: (a) => `Editar ítem de orden de compra ${a.item_id}`,
    async handler(args, { supabase }) {
      if (!isUuid(args.item_id)) throw new ToolError("item_id must be a purchase_order_items id from get_purchase_order.");
      const patch = {};
      if (args.quantity !== undefined) patch.quantity = parseInt(args.quantity) || 1;
      if (args.price !== undefined) patch.price = Number(args.price) || 0;
      if (args.notes !== undefined) patch.notes = args.notes || null;
      if (args.expected_ready_date !== undefined) patch.expected_ready_date = assertDate(args.expected_ready_date, "expected_ready_date");
      if (args.ready !== undefined) patch.ready_at = args.ready ? new Date().toISOString() : null;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      const row = must(await supabase.from("purchase_order_items").update(patch).eq("id", args.item_id).select(PO_ITEM_COLS).maybeSingle(), "update PO item");
      if (!row) throw new ToolError("Purchase order item not found.");
      return { ok: true, item: shapeItem(row, todayInOrg()) };
    },
  },
  {
    name: "remove_purchase_order_item",
    toolset: "purchasing",
    access: "sensitive",
    destructive: true,
    title: "Quitar ítem de orden de compra",
    description: "Delete one item from a purchase order (its production status is lost). Use when a product is no longer ordered from this supplier.",
    inputSchema: S.obj({ item_id: S.str("purchase_order_items id (from get_purchase_order)"), reason: S.str("Why (shown in the approval queue)") }, ["item_id"]),
    summarize: (a) => `Quitar ítem ${a.item_id} de una orden de compra`,
    async handler(args, { supabase }) {
      if (!isUuid(args.item_id)) throw new ToolError("item_id must be a purchase_order_items id.");
      const row = must(await supabase.from("purchase_order_items").select("id, description, item_number, purchase_order_id").eq("id", args.item_id).maybeSingle(), "load PO item");
      if (!row) throw new ToolError("Purchase order item not found.");
      must(await supabase.from("purchase_order_items").delete().eq("id", args.item_id), "delete PO item");
      return { ok: true, removed: row.description || row.item_number };
    },
  },
  {
    name: "find_missing_in_purchase_orders",
    toolset: "purchasing",
    access: "read",
    title: "Productos sin orden de compra",
    description:
      "For a project, list the products on its proformas/invoices (or its latest quotation when there is no proforma yet) that are NOT in any purchase order — so they can't be tracked in production or marked ready. Grouped by supplier, saying whether that supplier already has a PO in the project. Same check as the project's Production tab. Fix with add_missing_to_purchase_orders.",
    inputSchema: S.obj(S.project()),
    async handler(args, { supabase }) {
      const project = await resolveProject(supabase, args);
      const gaps = await findProductionGaps(supabase, project.id);
      return {
        project: project.name,
        based_on_document: gaps.quotation?.id || null,
        missing_count: gaps.groups.reduce((n, g) => n + g.items.length, 0),
        groups: gaps.groups.map((g) => ({
          supplier_id: g.supplier_id,
          supplier: g.supplier_name,
          existing_po: g.po ? g.po.id : null,
          items: g.items.map((i) => ({ quotation_item_id: i.id, item_number: i.item_number, description: i.description, quantity: i.quantity, supplier_price: i.supplier_price ?? null })),
        })),
      };
    },
  },
  {
    name: "add_missing_to_purchase_orders",
    toolset: "purchasing",
    access: "write",
    title: "Agregar faltantes a producción",
    description:
      "Close the gap found by find_missing_in_purchase_orders for a project: each missing product is added to its supplier's existing PO in the project, and a new draft PO is created for suppliers that have none. Exactly the 'Agregar a producción' button of the Production tab. Returns what was added.",
    inputSchema: S.obj(S.project()),
    summarize: (a) => `Agregar productos faltantes a las órdenes de compra de ${a.project_name || a.track_id}`,
    async handler(args, { supabase }) {
      const project = await resolveProject(supabase, args);
      const gaps = await findProductionGaps(supabase, project.id);
      const missing = gaps.groups.reduce((n, g) => n + g.items.length, 0);
      if (!missing) return { ok: true, added: 0, note: "Nothing missing: every product is already in a purchase order." };
      await applyProductionSync(supabase, project.id, gaps);
      return {
        ok: true,
        added: missing,
        by_supplier: gaps.groups.map((g) => ({ supplier: g.supplier_name, items: g.items.length, new_po: !g.po })),
        next: "New POs start as draft — review them with list_purchase_orders.",
      };
    },
  },
];
