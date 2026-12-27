// Packing lists (toolset "packing"). One packing list per sales document (packing_lists.quotation_id
// is UNIQUE); pl_number (PL-0001, …) comes from the database trigger set_pl_number.
// mode "detailed": cartons/CBM/weights per item. mode "by_supplier": items grouped by supplier and
// cartons/CBM/weights typed once per supplier in packing_list_supplier_totals (not summed from items).
// Mirrors src/pages/PackingListEditorPage.jsx (create on open, "import items from quote", row format,
// CBM formula, supplier-totals unique key). show_to_client makes it visible in the client portal.
import { S, ToolError, must, clampLimit, resolveProject, resolveClient, isUuid } from "../helpers.js";
import { resolveSalesDocument, resolvePackingList, projectNames, docLabel } from "../purchasing/common.js";
import { packingRow, packingTotals, isMeaningfulPackingRow, supplierKey, PL_MODES } from "../purchasing/logic.js";

const plRef = () => ({
  packing_list_id: S.str("Packing list id (uuid)"),
  pl_number: S.str("Packing list number, e.g. PL-0007"),
  quotation_id: S.str("Or: the sales document id it belongs to"),
  quote_number: S.str("Or: the sales document number it belongs to"),
});

const itemSchema = (required = []) =>
  S.obj(
    {
      quotation_item_id: S.str("Document item id this row comes from (optional)"),
      item_number: S.str("Product reference"),
      description: S.str("Description"),
      color: S.str("Color"),
      qty: S.int("Units", { minimum: 0 }),
      carton_qty: S.int("Number of cartons", { minimum: 0 }),
      length_cm: S.num("Carton length (cm)"),
      width_cm: S.num("Carton width (cm)"),
      height_cm: S.num("Carton height (cm)"),
      cbm: S.num("Total CBM of the row; computed from L×W×H×cartons when omitted"),
      nw: S.num("Net weight (kg)"),
      gw: S.num("Gross weight (kg)"),
      supplier_id: S.str("Supplier id"),
      supplier_name: S.str("Supplier name when there is no supplier record"),
    },
    required
  );

// Rows as "Import items from quote" builds them: ref, description, first color option, qty, supplier.
async function rowsFromDocument(supabase, docId, onlyIds) {
  let q = supabase.from("quotation_items").select("id, item_number, description, quantity, supplier_id, suppliers(name)").eq("quotation_id", docId).order("sort_order");
  if (onlyIds?.length) q = q.in("id", onlyIds);
  const qItems = must(await q, "load document items") || [];
  const ids = qItems.map((i) => i.id);
  const colorBy = {};
  if (ids.length) {
    const opts = must(await supabase.from("quotation_item_options").select("quotation_item_id, label").eq("option_type", "color").in("quotation_item_id", ids), "load colors") || [];
    opts.forEach((o) => { if (!colorBy[o.quotation_item_id]) colorBy[o.quotation_item_id] = o.label; });
  }
  return qItems.map((qi) => ({
    quotation_item_id: qi.id,
    item_number: qi.item_number || "",
    description: qi.description || "",
    color: colorBy[qi.id] || "",
    qty: qi.quantity || null,
    supplier_id: qi.supplier_id || null,
    supplier_name: qi.suppliers?.name || "",
  }));
}

async function loadFull(supabase, pl) {
  const [items, totals, doc] = await Promise.all([
    supabase.from("packing_list_items").select("*, suppliers(name)").eq("packing_list_id", pl.id).order("sort_order").then((r) => must(r, "load items") || []),
    supabase.from("packing_list_supplier_totals").select("*").eq("packing_list_id", pl.id).order("sort_order").then((r) => must(r, "load supplier totals") || []),
    pl.quotation_id ? supabase.from("quotations").select("id, quote_number, document_type, track_id, client_name").eq("id", pl.quotation_id).maybeSingle().then((r) => must(r, "load document")) : null,
  ]);
  const names = doc?.track_id ? await projectNames(supabase, [doc.track_id]) : {};
  return {
    id: pl.id,
    pl_number: pl.pl_number,
    title: pl.title,
    mode: pl.mode,
    visible_to_client: !!pl.show_to_client,
    notes: pl.notes,
    sales_document: doc ? { id: doc.id, quote_number: doc.quote_number, document_type: doc.document_type } : null,
    project: doc?.track_id ? { id: doc.track_id, ...(names[doc.track_id] || {}) } : null,
    totals: packingTotals(items, totals, pl.mode),
    items: items.map((r) => ({
      id: r.id,
      quotation_item_id: r.quotation_item_id,
      item_number: r.item_number,
      description: r.description,
      color: r.color,
      qty: r.qty,
      carton_qty: r.carton_qty,
      dimensions_cm: r.length_cm || r.width_cm || r.height_cm ? [r.length_cm, r.width_cm, r.height_cm] : null,
      cbm: r.cbm,
      nw: r.nw,
      gw: r.gw,
      supplier: r.suppliers?.name || r.supplier_name_raw || null,
      supplier_id: r.supplier_id,
    })),
    supplier_totals: totals.map((t) => ({ id: t.id, supplier_id: t.supplier_id, supplier: t.supplier_name, carton_qty: t.carton_qty, cbm: t.cbm, nw: t.nw, gw: t.gw })),
  };
}

async function nextSort(supabase, plId) {
  const rows = must(await supabase.from("packing_list_items").select("sort_order").eq("packing_list_id", plId).order("sort_order", { ascending: false }).limit(1), "load rows") || [];
  return rows.length ? (rows[0].sort_order ?? -1) + 1 : 0;
}

export const tools = [
  {
    name: "list_packing_lists",
    toolset: "packing",
    access: "read",
    title: "Listar listas de empaque",
    description: "List packing lists, newest first, with their sales document, project, mode, client visibility and totals (cartons, units, CBM, weights). Filter by project or client.",
    inputSchema: S.obj({ ...S.project(), ...S.client(), limit: S.limit(30, 200) }),
    async handler(args, { supabase }) {
      let docIds = null;
      if (args.track_id || args.project_name || args.client_id || args.client_name) {
        let dq = supabase.from("quotations").select("id");
        if (args.track_id || args.project_name) dq = dq.eq("track_id", (await resolveProject(supabase, args)).id);
        if (args.client_id || args.client_name) {
          const client = await resolveClient(supabase, args);
          const tracks = must(await supabase.from("tracks").select("id").eq("client_id", client.id), "load client projects") || [];
          if (!tracks.length) return { count: 0, packing_lists: [] };
          dq = dq.in("track_id", tracks.map((t) => t.id));
        }
        docIds = (must(await dq, "load documents") || []).map((d) => d.id);
        if (!docIds.length) return { count: 0, packing_lists: [] };
      }
      let q = supabase
        .from("packing_lists")
        .select("id, pl_number, title, mode, show_to_client, quotation_id, created_at, quotations(quote_number, document_type, track_id), packing_list_items(qty, carton_qty, cbm, nw, gw), packing_list_supplier_totals(carton_qty, cbm, nw, gw)")
        .order("created_at", { ascending: false })
        .limit(clampLimit(args.limit, 30, 200));
      if (docIds) q = q.in("quotation_id", docIds);
      const rows = must(await q, "list packing lists") || [];
      const names = await projectNames(supabase, rows.map((r) => r.quotations?.track_id));
      return {
        count: rows.length,
        packing_lists: rows.map((r) => ({
          id: r.id,
          pl_number: r.pl_number,
          title: r.title,
          mode: r.mode,
          visible_to_client: !!r.show_to_client,
          sales_document: r.quotations ? `${docLabel(r.quotations.document_type)} ${r.quotations.quote_number}` : null,
          project: names[r.quotations?.track_id]?.name || null,
          client: names[r.quotations?.track_id]?.client || null,
          rows: (r.packing_list_items || []).length,
          totals: packingTotals(r.packing_list_items || [], r.packing_list_supplier_totals || [], r.mode),
          created_at: r.created_at,
        })),
      };
    },
  },
  {
    name: "get_packing_list",
    toolset: "packing",
    access: "read",
    title: "Ver lista de empaque",
    description: "Full packing list: header (number, title, mode, visibility, notes), sales document and project, every row (ref, description, color, units, cartons, carton dimensions, CBM, NW, GW, supplier), per-supplier totals (by_supplier mode) and grand totals. Find it by id, PL number, or its sales document.",
    inputSchema: S.obj(plRef()),
    async handler(args, { supabase }) {
      return loadFull(supabase, await resolvePackingList(supabase, args));
    },
  },
  {
    name: "create_packing_list",
    toolset: "packing",
    access: "write",
    title: "Crear lista de empaque",
    description:
      "Create the packing list of a sales document (normally the proforma or invoice being shipped). Only one per document — if it exists, it is returned instead. By default its rows are pre-filled from the document items (ref, description, color, units, supplier), like the editor's 'Import items from quote'; cartons, dimensions, CBM and weights still have to be filled from the supplier's packing info (update_packing_list_item / set_packing_list_supplier_totals). Starts hidden from the client.",
    inputSchema: S.obj({
      quotation_id: S.str("Sales document id"),
      quote_number: S.str("Sales document number"),
      mode: S.enum(PL_MODES, "detailed (default) = measures per item; by_supplier = one carton/CBM/weight figure per supplier"),
      import_items: S.bool("Pre-fill rows from the document items (default true)"),
      title: S.str("Title (default 'Packing List')"),
      notes: S.str("Notes"),
    }),
    summarize: (a) => `Crear lista de empaque para ${a.quote_number || a.quotation_id}`,
    async handler(args, { supabase }) {
      const doc = await resolveSalesDocument(supabase, args);
      const existing = must(await supabase.from("packing_lists").select("id").eq("quotation_id", doc.id).maybeSingle(), "check existing");
      if (existing) {
        const full = await loadFull(supabase, { ...(must(await supabase.from("packing_lists").select("*").eq("id", existing.id).single(), "load")) });
        return { created: false, note: `${doc.quote_number} already has packing list ${full.pl_number}.`, packing_list: full };
      }
      const header = { quotation_id: doc.id };
      if (args.mode) header.mode = args.mode;
      if (args.title) header.title = args.title;
      if (args.notes) header.notes = args.notes;
      const pl = must(await supabase.from("packing_lists").insert(header).select().single(), "create packing list");
      if (args.import_items !== false) {
        const rows = (await rowsFromDocument(supabase, doc.id)).filter(isMeaningfulPackingRow).map((r, i) => packingRow(r, { packing_list_id: pl.id, sort_order: i }));
        if (rows.length) must(await supabase.from("packing_list_items").insert(rows), "insert rows");
      }
      return { created: true, packing_list: await loadFull(supabase, pl) };
    },
  },
  {
    name: "update_packing_list",
    toolset: "packing",
    access: "write",
    title: "Editar lista de empaque",
    description: "Change a packing list's title, notes or mode (detailed / by_supplier). Client visibility is set_packing_list_visibility.",
    inputSchema: S.obj({ ...plRef(), title: S.str("New title"), notes: S.str("New notes (empty string clears)"), mode: S.enum(PL_MODES, "New mode") }),
    summarize: (a) => `Editar lista de empaque ${a.pl_number || a.packing_list_id || a.quote_number}`,
    async handler(args, { supabase }) {
      const pl = await resolvePackingList(supabase, args);
      const patch = {};
      if (args.title !== undefined) patch.title = args.title || "Packing List";
      if (args.notes !== undefined) patch.notes = args.notes || null;
      if (args.mode) patch.mode = args.mode;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      must(await supabase.from("packing_lists").update(patch).eq("id", pl.id), "update packing list");
      return { ok: true, pl_number: pl.pl_number, ...patch };
    },
  },
  {
    name: "set_packing_list_visibility",
    toolset: "packing",
    access: "sensitive",
    title: "Publicar u ocultar lista de empaque al cliente",
    description: "Publish (visible=true) or hide a packing list in the client portal. The client sees it only if its project is also visible to them.",
    inputSchema: S.obj({ ...plRef(), visible: S.bool("true = visible to the client"), reason: S.str("Why (shown in the approval queue)") }, ["visible"]),
    summarize: (a) => `${a.visible ? "Publicar al cliente" : "Ocultar al cliente"} la lista de empaque ${a.pl_number || a.packing_list_id || a.quote_number}`,
    async handler(args, { supabase }) {
      const pl = await resolvePackingList(supabase, args);
      must(await supabase.from("packing_lists").update({ show_to_client: !!args.visible }).eq("id", pl.id), "update visibility");
      let warning;
      if (args.visible && pl.quotation_id) {
        const doc = must(await supabase.from("quotations").select("track_id").eq("id", pl.quotation_id).maybeSingle(), "load document");
        if (doc?.track_id) {
          const t = must(await supabase.from("tracks").select("show_to_client").eq("id", doc.track_id).maybeSingle(), "load project");
          if (t && t.show_to_client === false) warning = "The project itself is hidden from the client, so they won't see this packing list until the project is shown too.";
        }
      }
      return { ok: true, pl_number: pl.pl_number, visible_to_client: !!args.visible, warning };
    },
  },
  {
    name: "add_packing_list_items",
    toolset: "packing",
    access: "write",
    title: "Agregar filas a lista de empaque",
    description: "Append rows to a packing list: explicit rows (with cartons, dimensions, weights…), and/or rows imported from its sales document (from_document_item_ids, or from_document_all=true for every item). CBM is computed from L×W×H×cartons when not given.",
    inputSchema: S.obj({
      ...plRef(),
      items: S.arr(itemSchema(), "Rows to add"),
      from_document_item_ids: S.arr({ type: "string" }, "Import these sales-document item ids"),
      from_document_all: S.bool("Import every item of the sales document"),
    }),
    summarize: (a) => `Agregar filas a la lista de empaque ${a.pl_number || a.packing_list_id || a.quote_number}`,
    async handler(args, { supabase }) {
      const pl = await resolvePackingList(supabase, args);
      let input = [...(args.items || [])];
      if (args.from_document_all || args.from_document_item_ids?.length) {
        if (!pl.quotation_id) throw new ToolError("This packing list has no sales document to import from.");
        input = input.concat(await rowsFromDocument(supabase, pl.quotation_id, args.from_document_all ? null : args.from_document_item_ids));
      }
      const valid = input.filter(isMeaningfulPackingRow);
      if (!valid.length) throw new ToolError("No rows to add: each row needs a reference, a description, units or cartons.");
      let sort = await nextSort(supabase, pl.id);
      const rows = valid.map((r) => packingRow(r, { packing_list_id: pl.id, sort_order: sort++ }));
      must(await supabase.from("packing_list_items").insert(rows), "insert rows");
      return { ok: true, pl_number: pl.pl_number, added: rows.length };
    },
  },
  {
    name: "update_packing_list_item",
    toolset: "packing",
    access: "write",
    title: "Editar fila de lista de empaque",
    description: "Change one packing-list row (units, cartons, carton dimensions, CBM, weights, color, description, supplier). Fields not sent stay as they are. If dimensions or cartons change and cbm is not sent, CBM is recomputed.",
    inputSchema: S.obj({ item_id: S.str("packing_list_items id (from get_packing_list)"), ...itemSchema().properties }, ["item_id"]),
    summarize: (a) => `Editar fila ${a.item_id} de lista de empaque`,
    async handler(args, { supabase }) {
      if (!isUuid(args.item_id)) throw new ToolError("item_id must be a packing_list_items id from get_packing_list.");
      const cur = must(await supabase.from("packing_list_items").select("*, suppliers(name)").eq("id", args.item_id).maybeSingle(), "load row");
      if (!cur) throw new ToolError("Packing list row not found.");
      const { item_id, ...changes } = args;
      const merged = { ...cur, supplier_name: cur.suppliers?.name || cur.supplier_name_raw || "", ...changes };
      if (changes.cbm === undefined && ["length_cm", "width_cm", "height_cm", "carton_qty"].some((k) => changes[k] !== undefined)) merged.cbm = null;
      const row = packingRow(merged, { packing_list_id: cur.packing_list_id, sort_order: cur.sort_order });
      const { packing_list_id, sort_order, ...patch } = row;
      const saved = must(await supabase.from("packing_list_items").update(patch).eq("id", item_id).select("id, item_number, description, qty, carton_qty, length_cm, width_cm, height_cm, cbm, nw, gw, color").single(), "update row");
      return { ok: true, item: saved };
    },
  },
  {
    name: "remove_packing_list_items",
    toolset: "packing",
    access: "sensitive",
    destructive: true,
    title: "Quitar filas de lista de empaque",
    description: "Delete rows from a packing list by their ids (from get_packing_list).",
    inputSchema: S.obj({ item_ids: S.arr({ type: "string" }, "packing_list_items ids"), reason: S.str("Why (shown in the approval queue)") }, ["item_ids"]),
    summarize: (a) => `Quitar ${a.item_ids?.length || 0} fila(s) de una lista de empaque`,
    async handler(args, { supabase }) {
      const ids = (args.item_ids || []).filter(isUuid);
      if (!ids.length) throw new ToolError("Pass item_ids from get_packing_list.");
      const rows = must(await supabase.from("packing_list_items").delete().in("id", ids).select("id"), "delete rows") || [];
      return { ok: true, removed: rows.length };
    },
  },
  {
    name: "set_packing_list_supplier_totals",
    toolset: "packing",
    access: "write",
    title: "Totales por proveedor (lista de empaque)",
    description:
      "For packing lists in by_supplier mode: set the consolidated figures one supplier gave for its whole shipment (cartons, CBM, net and gross weight). Replaces that supplier's figures only; other suppliers are untouched. Identify the supplier by supplier_id or by the supplier name exactly as it appears in the packing list.",
    inputSchema: S.obj({
      ...plRef(),
      supplier_id: S.str("Supplier id"),
      supplier_name: S.str("Supplier name (as shown in the packing list); required when there is no supplier record"),
      carton_qty: S.int("Cartons", { minimum: 0 }),
      cbm: S.num("Total CBM"),
      nw: S.num("Net weight (kg)"),
      gw: S.num("Gross weight (kg)"),
    }),
    summarize: (a) => `Totales de ${a.supplier_name || a.supplier_id} en lista de empaque ${a.pl_number || a.packing_list_id || a.quote_number}`,
    async handler(args, { supabase }) {
      const pl = await resolvePackingList(supabase, args);
      if (!args.supplier_id && !args.supplier_name) throw new ToolError("Pass supplier_id or supplier_name.");
      let supplierName = args.supplier_name || null;
      if (args.supplier_id) {
        if (!isUuid(args.supplier_id)) throw new ToolError("supplier_id must be a supplier uuid; use supplier_name for a free-text supplier.");
        const s = must(await supabase.from("suppliers").select("name").eq("id", args.supplier_id).maybeSingle(), "load supplier");
        if (!s) throw new ToolError("Supplier not found.");
        supplierName = s.name;
      }
      const key = supplierKey(args.supplier_id || null, supplierName);
      const all = must(await supabase.from("packing_list_supplier_totals").select("*").eq("packing_list_id", pl.id), "load totals") || [];
      const norm = (s) => String(s || "Sin proveedor").trim().toLowerCase();
      const prev = all.find((t) => (args.supplier_id ? t.supplier_id === args.supplier_id : !t.supplier_id && norm(t.supplier_name) === norm(supplierName)));
      const values = {};
      for (const k of ["carton_qty", "cbm", "nw", "gw"]) if (args[k] !== undefined) values[k] = args[k];
      if (!Object.keys(values).length) throw new ToolError("Pass at least one of carton_qty, cbm, nw, gw.");
      let row;
      if (prev) {
        row = must(await supabase.from("packing_list_supplier_totals").update({ ...values, updated_at: new Date().toISOString() }).eq("id", prev.id).select().single(), "update totals");
      } else {
        const sort = all.reduce((m, t) => Math.max(m, t.sort_order ?? -1), -1) + 1;
        row = must(await supabase.from("packing_list_supplier_totals").insert({ packing_list_id: pl.id, supplier_id: args.supplier_id || null, supplier_name: supplierName || "Sin proveedor", ...values, sort_order: sort }).select().single(), "insert totals");
      }
      return {
        ok: true,
        pl_number: pl.pl_number,
        supplier: row.supplier_name,
        key,
        totals: { carton_qty: row.carton_qty, cbm: row.cbm, nw: row.nw, gw: row.gw },
        warning: pl.mode !== "by_supplier" ? "This packing list is in 'detailed' mode, so these supplier figures are not used in its totals until the mode is set to by_supplier (update_packing_list)." : undefined,
      };
    },
  },
];
