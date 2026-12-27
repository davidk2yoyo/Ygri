// Production tracking (toolset "production"). Production = the items of the purchase orders:
// purchase_order_items.ready_at (ready, stamped when ticked), expected_ready_date (supplier's
// estimate while pending) and notes (staff-only comment, never shown to the client).
// Mirrors: src/components/ProjectProductionSection.jsx + ProductionBoard.jsx (checklist edits are a
// plain update of those three columns — nothing else is synced), src/lib/productionDocs.js
// (which proforma/invoice each production item belongs to, via the production_item_documents RPC).
// Readiness is what the client sees in the portal ("ready items", ready_value of each document).
import crypto from "node:crypto";
import { S, ToolError, must, clampLimit, todayInOrg, addDays, assertDate, resolveSupplier, resolveProject, isUuid } from "../helpers.js";
import { resolveSalesDocument, resolvePurchaseOrder, projectNames } from "../purchasing/common.js";
import { productionFlags, readinessSummary } from "../purchasing/logic.js";
import { loadProductionDocs } from "../../../../src/lib/productionDocs.js";
import { findProductionGaps } from "../../../../src/lib/productionSync.js";

const poRef = () => ({
  purchase_order_id: S.str("Purchase order id (uuid)"),
  po_number: S.str("Purchase order number, e.g. PO-0012"),
});

// Target items: explicit item_ids, or every (pending) item of one PO.
async function targetItems(supabase, args, { pendingOnly }) {
  if (args.item_ids?.length) {
    const bad = args.item_ids.filter((id) => !isUuid(id));
    if (bad.length) throw new ToolError(`item_ids must be purchase_order_items ids (from get_purchase_order / get_production_status): ${bad.join(", ")}`);
    const rows = must(await supabase.from("purchase_order_items").select("id, description, item_number, ready_at, purchase_order_id").in("id", args.item_ids), "load items") || [];
    const missing = args.item_ids.filter((id) => !rows.some((r) => r.id === id));
    if (missing.length) throw new ToolError(`Production items not found: ${missing.join(", ")}`);
    return rows;
  }
  if (args.purchase_order_id || args.po_number) {
    const po = await resolvePurchaseOrder(supabase, args, "id, po_number");
    let q = supabase.from("purchase_order_items").select("id, description, item_number, ready_at, purchase_order_id").eq("purchase_order_id", po.id);
    if (pendingOnly) q = q.is("ready_at", null);
    return must(await q, "load PO items") || [];
  }
  throw new ToolError("Say which items: item_ids, or a purchase order (purchase_order_id / po_number) for all its pending items.");
}

export const tools = [
  {
    name: "get_production_status",
    toolset: "production",
    access: "read",
    title: "Estado de producción",
    description:
      "Production status of a project (or of one proforma/invoice inside it): per supplier purchase order, every product with ready / expected ready date / late / internal note, plus totals (ready, pending, late, % ready) and per-document counts when the project has several proformas/invoices. Also reports how many document products are missing from purchase orders (see find_missing_in_purchase_orders). Pass a project, or a sales document (its project is used and items are limited to that document).",
    inputSchema: S.obj({
      ...S.project(),
      quotation_id: S.str("Limit to one proforma/invoice (id)"),
      quote_number: S.str("Limit to one proforma/invoice (number)"),
      include_cancelled: S.bool("Include cancelled purchase orders (default false)"),
    }),
    async handler(args, { supabase }) {
      const doc = args.quotation_id || args.quote_number ? await resolveSalesDocument(supabase, args) : null;
      const project = doc ? { id: doc.track_id } : await resolveProject(supabase, args);
      if (!project.id) throw new ToolError("That document has no project.");
      const names = await projectNames(supabase, [project.id]);
      const today = todayInOrg();

      let q = supabase
        .from("purchase_orders")
        .select("id, po_number, status, supplier_id, suppliers(name), purchase_order_items(id, item_number, description, quantity, ready_at, expected_ready_date, notes, sort_order), purchase_order_photos(id)")
        .eq("track_id", project.id)
        .order("created_at");
      if (!args.include_cancelled) q = q.neq("status", "cancelled");
      const pos = must(await q, "load production") || [];

      let docInfo = null;
      try { docInfo = await loadProductionDocs(supabase, project.id); } catch { docInfo = null; }
      const inDoc = (it) => !doc || !docInfo || (docInfo.byItem[it.id] || []).some((d) => d.id === doc.id);

      const allItems = [];
      const purchase_orders = pos
        .map((po) => {
          const items = (po.purchase_order_items || []).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)).filter(inDoc);
          allItems.push(...items);
          return {
            id: po.id,
            po_number: po.po_number,
            status: po.status,
            supplier: po.suppliers?.name || null,
            photos: (po.purchase_order_photos || []).length,
            summary: readinessSummary(items, today),
            items: items.map((it) => {
              const f = productionFlags(it, today);
              return {
                id: it.id,
                item_number: it.item_number,
                description: it.description,
                quantity: it.quantity,
                ready: f.ready,
                ready_at: it.ready_at,
                expected_ready_date: it.expected_ready_date,
                late: f.late,
                days_late: f.days_late || undefined,
                notes: it.notes || undefined,
                documents: docInfo ? (docInfo.byItem[it.id] || []).map((d) => d.quote_number) : undefined,
              };
            }),
          };
        })
        .filter((po) => !doc || po.items.length);

      let missing = null;
      try {
        const gaps = await findProductionGaps(supabase, project.id);
        missing = gaps.groups.reduce((n, g) => n + g.items.length, 0);
      } catch { missing = null; }

      let per_document;
      if (docInfo) {
        per_document = docInfo.docs.map((d) => {
          const its = pos.flatMap((po) => po.purchase_order_items || []).filter((it) => (docInfo.byItem[it.id] || []).some((x) => x.id === d.id));
          return { quote_number: d.quote_number, document_type: d.document_type, visible_to_client: d.show_to_client, ready: its.filter((i) => i.ready_at).length, total: its.length };
        });
      }

      return {
        project: { id: project.id, ...(names[project.id] || {}) },
        document: doc ? doc.quote_number : undefined,
        today,
        summary: readinessSummary(allItems, today),
        products_missing_from_purchase_orders: missing,
        per_document,
        purchase_orders,
      };
    },
  },
  {
    name: "list_late_production",
    toolset: "production",
    access: "read",
    title: "Producción atrasada",
    description:
      "Across all projects (or one supplier/project): production items not ready whose expected ready date has passed — the items to chase with suppliers. Optionally also items due within the next N days, and pending items with no expected date at all. Cancelled purchase orders are ignored. Each row has the item id (for set_expected_ready_date / mark_production_ready), PO number, supplier, project.",
    inputSchema: S.obj({
      ...S.supplier(),
      ...S.project(),
      due_within_days: S.int("Also include pending items expected within this many days from today", { minimum: 0, maximum: 120 }),
      include_without_date: S.bool("Also include pending items that have no expected ready date"),
      limit: S.limit(100, 500),
    }),
    async handler(args, { supabase }) {
      const today = todayInOrg();
      const until = args.due_within_days ? addDays(today, args.due_within_days) : null;
      let q = supabase
        .from("purchase_order_items")
        .select("id, item_number, description, quantity, expected_ready_date, notes, purchase_orders!inner(id, po_number, status, track_id, supplier_id, suppliers(name))")
        .is("ready_at", null)
        .neq("purchase_orders.status", "cancelled")
        .order("expected_ready_date", { ascending: true, nullsFirst: false })
        .limit(clampLimit(args.limit, 100, 500));
      if (args.supplier_id || args.supplier_name) q = q.eq("purchase_orders.supplier_id", (await resolveSupplier(supabase, args)).id);
      if (args.track_id || args.project_name) q = q.eq("purchase_orders.track_id", (await resolveProject(supabase, args)).id);
      const upper = until || today;
      if (args.include_without_date) q = q.or(`expected_ready_date.is.null,expected_ready_date.${until ? "lte" : "lt"}.${upper}`);
      else q = until ? q.lte("expected_ready_date", until) : q.lt("expected_ready_date", today);
      const rows = must(await q, "list late production") || [];
      const names = await projectNames(supabase, rows.map((r) => r.purchase_orders?.track_id));
      const shaped = rows.map((r) => {
        const f = productionFlags({ ...r, ready_at: null }, today);
        return {
          item_id: r.id,
          item_number: r.item_number,
          description: r.description,
          quantity: r.quantity,
          expected_ready_date: r.expected_ready_date,
          status: f.late ? "late" : r.expected_ready_date ? "due_soon" : "no_date",
          days_late: f.days_late || undefined,
          notes: r.notes || undefined,
          po_number: r.purchase_orders?.po_number,
          purchase_order_id: r.purchase_orders?.id,
          supplier: r.purchase_orders?.suppliers?.name || null,
          project: names[r.purchase_orders?.track_id]?.name || null,
          client: names[r.purchase_orders?.track_id]?.client || null,
        };
      });
      return {
        today,
        late: shaped.filter((s) => s.status === "late").length,
        due_soon: shaped.filter((s) => s.status === "due_soon").length,
        without_date: shaped.filter((s) => s.status === "no_date").length,
        items: shaped,
      };
    },
  },
  {
    name: "mark_production_ready",
    toolset: "production",
    access: "write",
    title: "Marcar producción como lista",
    description:
      "Tick production items as ready (stamps ready_at now) — or un-tick them with ready=false. Target specific item_ids, or every pending item of one purchase order (purchase_order_id / po_number). Ready items count for the client: they appear as ready in the portal and in the 'ready items' value of their proforma/invoice.",
    inputSchema: S.obj({
      item_ids: S.arr({ type: "string" }, "purchase_order_items ids"),
      ...poRef(),
      ready: S.bool("true (default) = mark ready now; false = mark not ready again"),
    }),
    summarize: (a) => `${a.ready === false ? "Desmarcar" : "Marcar como listos"} ${a.item_ids?.length ? `${a.item_ids.length} ítem(s)` : `los ítems pendientes de ${a.po_number || a.purchase_order_id}`}`,
    async handler(args, { supabase }) {
      const ready = args.ready !== false;
      const items = await targetItems(supabase, args, { pendingOnly: ready && !args.item_ids?.length });
      if (!items.length) return { ok: true, updated: 0, note: "No matching items (all already ready?)." };
      const ready_at = ready ? new Date().toISOString() : null;
      must(await supabase.from("purchase_order_items").update({ ready_at }).in("id", items.map((i) => i.id)), "update readiness");
      return { ok: true, updated: items.length, ready, items: items.map((i) => i.description || i.item_number) };
    },
  },
  {
    name: "set_expected_ready_date",
    toolset: "production",
    access: "write",
    title: "Fecha estimada de producción",
    description:
      "Set (or clear with an empty string) the supplier's expected ready date on production items: specific item_ids, or all pending items of one purchase order. Use after a supplier gives or changes a date; late items are those whose date has passed.",
    inputSchema: S.obj({
      item_ids: S.arr({ type: "string" }, "purchase_order_items ids"),
      ...poRef(),
      expected_ready_date: S.str("YYYY-MM-DD, or empty string to clear"),
    }, ["expected_ready_date"]),
    summarize: (a) => `Fecha estimada ${a.expected_ready_date || "(borrar)"} para ${a.item_ids?.length ? `${a.item_ids.length} ítem(s)` : a.po_number || a.purchase_order_id}`,
    async handler(args, { supabase }) {
      const date = assertDate(args.expected_ready_date, "expected_ready_date");
      const items = await targetItems(supabase, args, { pendingOnly: true });
      if (!items.length) return { ok: true, updated: 0, note: "No pending items to update." };
      must(await supabase.from("purchase_order_items").update({ expected_ready_date: date }).in("id", items.map((i) => i.id)), "update expected date");
      return { ok: true, updated: items.length, expected_ready_date: date };
    },
  },
  {
    name: "set_production_note",
    toolset: "production",
    access: "write",
    title: "Comentario de producción",
    description: "Write the internal production comment of one production item (staff only — never shown to the client). Replaces the current note; empty string clears it.",
    inputSchema: S.obj({ item_id: S.str("purchase_order_items id"), note: S.str("The note") }, ["item_id", "note"]),
    summarize: (a) => `Comentario de producción en ${a.item_id}`,
    async handler(args, { supabase }) {
      if (!isUuid(args.item_id)) throw new ToolError("item_id must be a purchase_order_items id.");
      const row = must(await supabase.from("purchase_order_items").update({ notes: args.note || null }).eq("id", args.item_id).select("id, description, notes").maybeSingle(), "update note");
      if (!row) throw new ToolError("Production item not found.");
      return { ok: true, item: row };
    },
  },
  {
    name: "add_production_photo",
    toolset: "production",
    access: "sensitive",
    title: "Agregar foto de producción",
    description:
      "Attach a production photo (from a public image URL) to a purchase order, as the Production tab does. The photo is stored in Ygri and is VISIBLE TO THE CLIENT in their portal, so only use real photos of their goods.",
    inputSchema: S.obj({ ...poRef(), photo_url: S.str("Public http(s) URL of the image"), caption: S.str("Optional caption"), reason: S.str("Why (shown in the approval queue)") }, ["photo_url"]),
    summarize: (a) => `Agregar foto de producción a ${a.po_number || a.purchase_order_id} (visible al cliente)`,
    async handler(args, { supabase, user }) {
      const po = await resolvePurchaseOrder(supabase, args, "id, po_number");
      if (!/^https?:\/\//i.test(args.photo_url || "")) throw new ToolError("photo_url must be an http(s) URL.");
      let res;
      try {
        res = await fetch(args.photo_url);
      } catch (e) {
        throw new ToolError(`Could not download the photo: ${e.message}`);
      }
      if (!res.ok) throw new ToolError(`Could not download the photo (HTTP ${res.status}).`);
      const type = (res.headers.get("content-type") || "").split(";")[0].trim();
      if (!type.startsWith("image/")) throw new ToolError(`That URL is not an image (content-type ${type || "unknown"}).`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 15 * 1024 * 1024) throw new ToolError("The photo is larger than 15 MB.");
      const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic" })[type] || "jpg";
      const path = `${po.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("purchase-order-photos").upload(path, buf, { contentType: type });
      if (upErr) throw new ToolError(`Upload failed: ${upErr.message}`);
      const { data: pub } = supabase.storage.from("purchase-order-photos").getPublicUrl(path);
      const row = must(await supabase.from("purchase_order_photos").insert({ purchase_order_id: po.id, photo_url: pub.publicUrl, caption: args.caption || null, uploaded_by: user.id }).select("id, photo_url, caption").single(), "save photo");
      return { ok: true, po_number: po.po_number, photo: row };
    },
  },
];
