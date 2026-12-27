// Client orders (client_orders + client_order_lines + client_order_events): what a client asked
// to buy, uploaded in the portal or loaded by staff. Mirrors src/pages/ClientOrdersPage.jsx.
// The client sees its orders, their lines and the whole event log (comments, status changes,
// edits) in the portal — so anything that changes what they see or answers them is "sensitive".
import { ToolError, S, must, isUuid, clampLimit, resolveClient, resolveProject, resolveSupplier } from "../helpers.js";
import { lineFromDb, lineToDb, diffLines, lineProblems } from "../../../../src/lib/orderDiff.js";
import { createProjectAndQuotation, addOrderToProject, sendQuotationToClient } from "../orders/convert.js";

const STATUSES = ["submitted", "in_review", "draft", "quoted", "changes_requested", "confirmed", "ordered", "closed"];
const SOURCES = ["portal", "portal_manual", "staff"];
const actorOf = (ctx) => ctx.user.email || ctx.user.fullName || "Staff"; // the UI logs the staff member's e-mail

async function loadOrder(supabase, { order_id, reference }) {
  if (order_id && isUuid(order_id)) {
    const o = must(await supabase.from("client_orders").select("*, clients(company_name)").eq("id", order_id).maybeSingle(), "load order");
    if (!o) throw new ToolError(`No client order with id ${order_id}. Use list_client_orders.`);
    return o;
  }
  const ref = (reference || order_id || "").trim();
  if (!ref) throw new ToolError("Pass order_id or the order reference.");
  const rows = must(await supabase.from("client_orders").select("*, clients(company_name)").ilike("reference", ref).limit(5), "find order");
  if (rows.length === 1) return rows[0];
  if (!rows.length) throw new ToolError(`No client order with reference "${ref}". Use list_client_orders to find it.`);
  throw new ToolError(`More than one order has reference "${ref}". Call again with order_id.`, { candidates: rows.map((r) => ({ id: r.id, client: r.clients?.company_name, status: r.status, created_at: r.created_at })) });
}

async function loadLines(supabase, orderId) {
  const rows = must(await supabase.from("client_order_lines").select("*, suppliers(name)").eq("order_id", orderId).order("sort_order"), "load lines");
  return { rows, lines: rows.map(lineFromDb) };
}

const logEvent = (supabase, order, ctx, kind, extra = {}) =>
  supabase.from("client_order_events").insert({ order_id: order.id, actor_type: "staff", actor_name: actorOf(ctx), kind, note: null, ...extra });

const orderRef = { order_id: S.str("Client order id (uuid)"), reference: S.str("The order's reference, when order_id is not known") };

const lineSchema = S.obj({
  name: S.str("Product name"),
  supplier: S.str("Supplier name as written by the client (free text)"),
  supplier_id: S.str("Supplier id, if known"),
  supplier_ref: S.str("Supplier's product reference / model"),
  client_ref: S.str("Client's own reference"),
  color: S.str("Colour"),
  qty: S.num("Quantity"),
  price: S.num("Target/client price per unit"),
  brand: S.str("Brand"),
  marking: S.bool("Client wants its logo/marking on the product"),
  packaging: S.str("Packaging"),
  notes: S.str("Notes"),
  photo_url: S.str("Photo URL"),
  sheet_name: S.str("Group/sheet name (optional)"),
});

// supplier_map: { "<supplier name as typed on the lines>": "<supplier id or exact supplier name>" }
async function resolveSupplierMap(supabase, map) {
  const suppliers = must(await supabase.from("suppliers").select("id, name"), "list suppliers") || [];
  const out = {};
  for (const [typed, target] of Object.entries(map || {})) {
    if (!target) continue;
    if (isUuid(target)) out[typed.trim()] = target;
    else {
      const s = suppliers.find((x) => (x.name || "").trim().toLowerCase() === String(target).trim().toLowerCase());
      if (!s) throw new ToolError(`supplier_map: no supplier named "${target}". Use search_suppliers, or create it first.`);
      out[typed.trim()] = s.id;
    }
  }
  return { suppliers, supplierMap: out };
}

function pickLines(lines, lineIds) {
  if (!lineIds?.length) return lines.filter((l) => l.id);
  const set = new Set(lineIds);
  const chosen = lines.filter((l) => l.id && set.has(l.id));
  if (!chosen.length) throw new ToolError("None of line_ids belong to this order. Use get_client_order to see the line ids.");
  return chosen;
}

export const tools = [
  {
    name: "list_client_orders",
    toolset: "orders",
    access: "read",
    title: "Listar pedidos de clientes",
    description:
      "List client orders (purchase requests a client uploaded in the portal or staff loaded), newest first. Filter by client, status, source, project, or only those with client activity staff hasn't seen yet (unseen_only). Statuses: submitted (new from the client), in_review (we're working on it), draft, quoted (quotation sent, waiting for the client), changes_requested (client asked for changes), confirmed (client accepted), ordered (bought from suppliers), closed. Returns order ids — then call get_client_order.",
    inputSchema: S.obj({
      ...S.client(),
      ...S.project(),
      status: S.enum(STATUSES, "Only this status"),
      source: S.enum(SOURCES, "portal = client uploaded a file, portal_manual = client typed it in the portal, staff = loaded by our team"),
      unseen_only: S.bool("Only orders with client activity staff has not opened yet"),
      limit: S.limit(30, 200),
    }),
    async handler(args, { supabase }) {
      let q = supabase.from("client_orders").select("id, reference, status, source, created_at, updated_at, order_date, track_id, quotation_id, staff_seen_at, revision, source_file_name, clients(id, company_name), tracks(name), quotations(quote_number, document_type), client_order_lines(count)").order("created_at", { ascending: false }).limit(clampLimit(args.limit, 30, 200));
      if (args.client_id || args.client_name) q = q.eq("client_id", (await resolveClient(supabase, args)).id);
      if (args.track_id || args.project_name) q = q.eq("track_id", (await resolveProject(supabase, args)).id);
      if (args.status) q = q.eq("status", args.status);
      if (args.source) q = q.eq("source", args.source);
      const [rows, unread] = await Promise.all([q.then((r) => must(r, "list orders")), supabase.from("v_client_orders_unread").select("order_id").then((r) => must(r, "unread orders"))]);
      const unseen = new Set((unread || []).map((u) => u.order_id));
      const out = (rows || []).map((o) => ({
        id: o.id, reference: o.reference || o.source_file_name, client: o.clients?.company_name, client_id: o.clients?.id, status: o.status, source: o.source,
        lines: o.client_order_lines?.[0]?.count ?? null, project: o.tracks?.name || null, track_id: o.track_id,
        document: o.quotations ? `${o.quotations.quote_number} (${o.quotations.document_type})` : null, quotation_id: o.quotation_id,
        unseen_client_activity: unseen.has(o.id), created_at: o.created_at, updated_at: o.updated_at,
      }));
      return { count: out.length, orders: args.unseen_only ? out.filter((o) => o.unseen_client_activity) : out };
    },
  },
  {
    name: "get_client_order",
    toolset: "orders",
    access: "read",
    title: "Ver pedido de cliente",
    description:
      "One client order with every line (id, product, supplier as typed + matched supplier_id, refs, colour, qty, client price, brand/marking/packaging, match_status), its event log (who did what, client comments), linked project and document, and line problems (lines without a name/ref or without qty). Does NOT mark it as seen — call mark_client_order_seen after you've handled it.",
    inputSchema: S.obj({ ...orderRef, events_limit: S.limit(30, 200) }),
    async handler(args, { supabase }) {
      const order = await loadOrder(supabase, args);
      const [{ rows }, events, doc] = await Promise.all([
        loadLines(supabase, order.id),
        supabase.from("client_order_events").select("actor_type, actor_name, kind, note, changes, created_at").eq("order_id", order.id).order("created_at", { ascending: false }).limit(clampLimit(args.events_limit, 30, 200)).then((r) => must(r, "events")),
        order.quotation_id ? supabase.from("quotations").select("id, quote_number, document_type, total_amount, currency, show_to_client").eq("id", order.quotation_id).maybeSingle().then((r) => r.data) : null,
      ]);
      const { data: track } = order.track_id ? await supabase.from("tracks").select("id, name, status, show_to_client").eq("id", order.track_id).maybeSingle() : { data: null };
      const lines = rows.map((r) => {
        const l = lineFromDb(r);
        const p = lineProblems(l);
        return {
          id: r.id, sheet: r.sheet_name, name: r.name, supplier_typed: r.supplier_name_raw, supplier_id: r.supplier_id, supplier: r.suppliers?.name || null,
          supplier_ref: r.supplier_ref, client_ref: r.client_ref, color: r.color, qty: r.qty, client_price: r.client_price, brand: r.brand,
          marking: r.marking, packaging: r.packaging, notes: r.notes, photo_url: r.photo_url, match_status: r.match_status,
          quotation_item_id: r.quotation_item_id, ...(p.id || p.qty ? { problems: [p.id && "no name/ref", p.qty && "no quantity"].filter(Boolean) } : {}),
        };
      });
      const lastClient = events.find((e) => e.actor_type === "client");
      return {
        order: {
          id: order.id, reference: order.reference, client: order.clients?.company_name, client_id: order.client_id, status: order.status, source: order.source,
          revision: order.revision, order_date: order.order_date, notes: order.notes, source_file: order.source_file_url ? { name: order.source_file_name, url: order.source_file_url } : null,
          created_at: order.created_at, updated_at: order.updated_at, staff_seen_at: order.staff_seen_at,
        },
        project: track, document: doc,
        totals: { lines: lines.length, units: rows.reduce((n, r) => n + (Number(r.qty) || 0), 0), lines_without_supplier: rows.filter((r) => !r.supplier_id).length },
        last_client_action: lastClient || null,
        lines, events,
      };
    },
  },
  {
    name: "mark_client_order_seen",
    toolset: "orders",
    access: "write",
    title: "Marcar pedido como visto",
    description: "Mark a client order as seen by staff (clears its 'unseen client activity' flag), exactly like opening it in Ygri. Internal only.",
    inputSchema: S.obj(orderRef),
    async handler(args, { supabase }) {
      const order = await loadOrder(supabase, args);
      must(await supabase.from("client_orders").update({ staff_seen_at: new Date().toISOString() }).eq("id", order.id), "mark seen");
      return { ok: true, order_id: order.id };
    },
  },
  {
    name: "create_client_order",
    toolset: "orders",
    access: "write",
    title: "Registrar pedido de cliente",
    description:
      "Record an order a client sent us by e-mail/WhatsApp/phone (source 'staff', status draft) with its lines. Use this instead of re-typing it in the portal. Afterwards: match suppliers (set_order_line_supplier), then convert_order_to_quotation or add_order_to_new_document. The client will see the order in their portal.",
    inputSchema: S.obj({ ...S.client(), reference: S.str("Order reference (client's PO number or a short name)"), lines: S.arr(lineSchema, "Order lines"), comment: S.str("Optional note logged on the order") }, ["lines"]),
    summarize: (a) => `Registrar pedido ${a.reference || ""} (${a.lines?.length || 0} líneas) de ${a.client_name || a.client_id}`,
    async handler(args, ctx) {
      const { supabase } = ctx;
      const client = await resolveClient(supabase, args);
      if (!args.lines?.length) throw new ToolError("An order needs at least one line.");
      const bad = args.lines.map((l, i) => ({ i, p: lineProblems(l) })).filter((x) => x.p.id || x.p.qty);
      if (bad.length) throw new ToolError(`Lines ${bad.map((b) => b.i + 1).join(", ")} need a name or reference and a quantity > 0.`);
      const suppliers = must(await supabase.from("suppliers").select("id, name"), "list suppliers") || [];
      const order = must(await supabase.from("client_orders").insert({ client_id: client.id, reference: args.reference?.trim() || null }).select().single(), "create order");
      const rows = args.lines.map((l, i) => {
        const exact = !l.supplier_id && l.supplier ? suppliers.find((s) => s.name.trim().toLowerCase() === l.supplier.trim().toLowerCase()) : null;
        return lineToDb({ ...l, supplier_id: l.supplier_id || exact?.id || null }, order.id, i);
      });
      for (let i = 0; i < rows.length; i += 100) must(await supabase.from("client_order_lines").insert(rows.slice(i, i + 100)), "insert lines");
      await logEvent(supabase, order, ctx, "submitted", { note: args.comment?.trim() || null });
      return { ok: true, order_id: order.id, reference: order.reference, status: order.status, lines: rows.length, lines_without_supplier: rows.filter((r) => !r.supplier_id).length };
    },
  },
  {
    name: "set_order_line_supplier",
    toolset: "orders",
    access: "write",
    title: "Asignar proveedor a líneas del pedido",
    description:
      "Link order lines to a real supplier record (sets supplier_id only; the supplier name the client typed is kept). Pass line_ids, or supplier_typed to update every line of the order whose typed supplier equals that text. Do this before converting the order so items get the right supplier.",
    inputSchema: S.obj({ ...orderRef, ...S.supplier(), line_ids: S.arr({ type: "string" }, "Line ids from get_client_order"), supplier_typed: S.str("Update all lines whose typed supplier name is exactly this") }),
    async handler(args, ctx) {
      const { supabase } = ctx;
      const order = await loadOrder(supabase, args);
      const supplier = await resolveSupplier(supabase, args);
      const { rows } = await loadLines(supabase, order.id);
      let ids = args.line_ids || [];
      if (args.supplier_typed) ids = ids.concat(rows.filter((r) => (r.supplier_name_raw || "").trim().toLowerCase() === args.supplier_typed.trim().toLowerCase()).map((r) => r.id));
      ids = [...new Set(ids)].filter((id) => rows.some((r) => r.id === id));
      if (!ids.length) throw new ToolError("No matching lines in this order. Pass line_ids from get_client_order or an exact supplier_typed.");
      must(await supabase.from("client_order_lines").update({ supplier_id: supplier.id }).in("id", ids), "set supplier");
      return { ok: true, supplier: supplier.name, lines_updated: ids.length };
    },
  },
  {
    name: "update_client_order_lines",
    toolset: "orders",
    access: "sensitive",
    title: "Editar líneas del pedido",
    description:
      "Edit, add or remove lines of a client order, as staff does in Ygri ('the client will see it'). updates: [{line_id, ...fields}] (fields you send replace those values); add: new lines; remove_line_ids: lines to delete. Uses the same revision lock as the UI: if the client changed the order in between, it fails — reload with get_client_order and retry. Logs a 'lines_edited' event with the diff.",
    inputSchema: S.obj({
      ...orderRef,
      updates: S.arr(S.obj({ line_id: S.str("Line id"), ...lineSchema.properties }, ["line_id"]), "Changes to existing lines"),
      add: S.arr(lineSchema, "New lines"),
      remove_line_ids: S.arr({ type: "string" }, "Line ids to delete"),
      expected_revision: S.int("The order revision you read (optional; protects against overwriting the client's concurrent edit)"),
    }),
    summarize: (a) => `Editar pedido ${a.reference || a.order_id}: ${a.updates?.length || 0} cambios, ${a.add?.length || 0} nuevas, ${a.remove_line_ids?.length || 0} borradas`,
    async handler(args, ctx) {
      const { supabase } = ctx;
      const order = await loadOrder(supabase, args);
      const { lines: before } = await loadLines(supabase, order.id);
      const remove = new Set(args.remove_line_ids || []);
      const byId = new Map(before.map((l) => [l.id, l]));
      for (const u of args.updates || []) if (!byId.has(u.line_id)) throw new ToolError(`Line ${u.line_id} is not in this order.`);
      const after = before.filter((l) => !remove.has(l.id)).map((l) => {
        const u = (args.updates || []).find((x) => x.line_id === l.id);
        if (!u) return l;
        const { line_id, ...fields } = u;
        const next = { ...l, ...fields };
        if (fields.supplier !== undefined && fields.supplier_id === undefined && fields.supplier !== l.supplier) next.supplier_id = null; // re-matched below
        return next;
      }).concat((args.add || []).map((l) => ({ id: null, ...l })));
      const bad = after.filter((l) => { const p = lineProblems(l); return p.id || p.qty; });
      if (bad.length) throw new ToolError(`${bad.length} line(s) would have no name/reference or no quantity. Fix them and retry.`);

      const fromRevision = args.expected_revision ?? order.revision;
      const { data: bumped, error } = await supabase.from("client_orders").update({ revision: fromRevision + 1, updated_at: new Date().toISOString() }).eq("id", order.id).eq("revision", fromRevision).select("id");
      if (error) throw new ToolError(`Database error: ${error.message}`);
      if (!bumped?.length) throw new ToolError("The client changed this order in the meantime (revision conflict). Call get_client_order again and redo your changes.");

      const suppliers = must(await supabase.from("suppliers").select("id, name"), "list suppliers") || [];
      const removedIds = before.filter((l) => !after.some((a) => a.id === l.id)).map((l) => l.id);
      if (removedIds.length) must(await supabase.from("client_order_lines").delete().in("id", removedIds), "delete lines");
      for (let i = 0; i < after.length; i++) {
        const l = { ...after[i] };
        if (!l.supplier_id && l.supplier) l.supplier_id = suppliers.find((s) => s.name.trim().toLowerCase() === l.supplier.trim().toLowerCase())?.id || null;
        const row = lineToDb(l, order.id, i);
        must(l.id ? await supabase.from("client_order_lines").update(row).eq("id", l.id) : await supabase.from("client_order_lines").insert(row), "save line");
      }
      const changes = diffLines(before, after);
      await logEvent(supabase, order, ctx, "lines_edited", { changes });
      return { ok: true, revision: fromRevision + 1, added: changes.added.length, changed: changes.changed.length, removed: changes.removed.length, note: order.quotation_id ? "This order already has a document: its items were NOT changed. Update the document separately if needed." : undefined };
    },
  },
  {
    name: "comment_on_client_order",
    toolset: "orders",
    access: "sensitive",
    title: "Comentar en el pedido (visible al cliente)",
    description: "Post a comment on a client order's history. The client sees it in the portal — use it to answer or ask the client something about their order.",
    inputSchema: S.obj({ ...orderRef, comment: S.str("The message to the client") }, ["comment"]),
    summarize: (a) => `Comentario al cliente en pedido ${a.reference || a.order_id}: "${(a.comment || "").slice(0, 80)}"`,
    async handler(args, ctx) {
      const order = await loadOrder(ctx.supabase, args);
      if (!args.comment?.trim()) throw new ToolError("The comment is empty.");
      must(await logEvent(ctx.supabase, order, ctx, "comment", { note: args.comment.trim() }), "comment");
      await ctx.supabase.from("client_orders").update({ updated_at: new Date().toISOString() }).eq("id", order.id);
      return { ok: true };
    },
  },
  {
    name: "set_client_order_status",
    toolset: "orders",
    access: "sensitive",
    title: "Cambiar estado del pedido",
    description:
      `Change a client order's status (the client sees it). Values: ${STATUSES.join(", ")}. Usual flow: submitted → in_review → quoted (use send_order_quotation_to_client, which also publishes the document) → confirmed (client accepts in the portal) → ordered (purchase orders placed) → closed. Optional note is logged with it.`,
    inputSchema: S.obj({ ...orderRef, status: S.enum(STATUSES, "New status"), note: S.str("Optional note shown with the change") }, ["status"]),
    summarize: (a) => `Pedido ${a.reference || a.order_id} → ${a.status}`,
    async handler(args, ctx) {
      const order = await loadOrder(ctx.supabase, args);
      if (order.status === args.status) return { ok: true, unchanged: true, status: order.status };
      must(await ctx.supabase.from("client_orders").update({ status: args.status, updated_at: new Date().toISOString() }).eq("id", order.id), "set status");
      await logEvent(ctx.supabase, order, ctx, "status_changed", { changes: { from: order.status, to: args.status }, note: args.note?.trim() || null });
      return { ok: true, from: order.status, to: args.status };
    },
  },
  {
    name: "convert_order_to_quotation",
    toolset: "orders",
    access: "write",
    title: "Pedido → proyecto + cotización",
    description:
      "For an order with NO project yet: create a new project for the client and a draft quotation (USD) with one item per order line (client price as price, client refs, colour/packaging/marking as options; products resolved in the catalog). Lines get match_status 'matched', the order goes to in_review. The project stays hidden from the client and nothing is sent — review/price the quotation (sales tools), then send_order_quotation_to_client. Suppliers: each line's supplier_id, else supplier_map, else an exact name match; unresolved names are returned as warnings.",
    inputSchema: S.obj({
      ...orderRef,
      project_name: S.str("Name of the new project (default: the order reference or 'Pedido <client>')"),
      workflow: S.enum(["Product", "Service"], "Project workflow (default Product)"),
      supplier_map: { type: "object", additionalProperties: { type: "string" }, description: "Map 'supplier name as typed on the lines' → supplier id or exact supplier name" },
    }),
    async handler(args, ctx) {
      const { supabase } = ctx;
      const order = await loadOrder(supabase, args);
      if (order.track_id) throw new ToolError("This order already has a project. Use add_order_to_new_document / append_order_to_document only for orders without one, or edit the existing document.");
      const { lines } = await loadLines(supabase, order.id);
      if (!lines.length) throw new ToolError("The order has no lines.");
      const workflow = args.workflow || "Product";
      const { suppliers, supplierMap } = await resolveSupplierMap(supabase, args.supplier_map);
      const projectName = (args.project_name || order.reference || `Pedido ${order.clients?.company_name || ""}`).trim();
      const r = await createProjectAndQuotation(supabase, { order, lines, projectName, workflow, showToClient: false, actorName: actorOf(ctx), userId: ctx.user.id, supplierMap: workflow === "Service" ? {} : supplierMap, suppliers });
      return {
        ok: true, track_id: r.trackId, project_name: projectName, quotation_id: r.quotation.id, quote_number: r.quotation.quote_number, items: lines.length,
        next: "Price the items (sales tools), then send_order_quotation_to_client.",
        ...(r.unresolvedSuppliers.length ? { warnings: [`No supplier set for: ${r.unresolvedSuppliers.join(", ")}. Set them on the quotation items.`] } : {}),
      };
    },
  },
  {
    name: "add_order_to_new_document",
    toolset: "orders",
    access: "write",
    title: "Pedido → documento nuevo en proyecto existente",
    description:
      "Attach an order (typically an addition) to an EXISTING project of the same client by creating a NEW proforma or invoice there, born hidden from the client, with the chosen lines (all by default). Append-only, total recalculated. The order is linked to the project/document and goes to in_review.",
    inputSchema: S.obj({
      ...orderRef, ...S.project(),
      doc_type: S.enum(["proforma", "invoice"], "Type of the new document (default proforma)"),
      label: S.str("Purpose/label of the new document (default 'Adición <reference>')"),
      line_ids: S.arr({ type: "string" }, "Only these lines (default: all)"),
      supplier_map: { type: "object", additionalProperties: { type: "string" }, description: "Map 'supplier name as typed' → supplier id or exact name" },
    }),
    async handler(args, ctx) {
      const { supabase } = ctx;
      const order = await loadOrder(supabase, args);
      const project = await resolveProject(supabase, args);
      const { lines } = await loadLines(supabase, order.id);
      const { suppliers, supplierMap } = await resolveSupplierMap(supabase, args.supplier_map);
      try {
        const r = await addOrderToProject(supabase, { order, lines: pickLines(lines, args.line_ids), trackId: project.id, mode: "new", docType: args.doc_type || "proforma", label: args.label || "", supplierMap, suppliers, actorName: actorOf(ctx), userId: ctx.user.id });
        return { ok: true, quotation_id: r.quotation.id, quote_number: r.quotation.quote_number, document_type: r.quotation.document_type, added: r.added, total: r.total, hidden_from_client: true, ...(r.unresolvedSuppliers.length ? { warnings: [`No supplier set for: ${r.unresolvedSuppliers.join(", ")}`] } : {}) };
      } catch (e) {
        throw new ToolError(e.message);
      }
    },
  },
  {
    name: "append_order_to_document",
    toolset: "orders",
    access: "write",
    // Only needs approval when the client can already see the document and it is not hidden first.
    async needsApproval(args, { supabase }) {
      if (args.hide_while_editing) return false;
      if (!isUuid(args.quotation_id)) return true;
      const { data } = await supabase.from("quotations").select("show_to_client").eq("id", args.quotation_id).maybeSingle();
      return data?.show_to_client !== false;
    },
    title: "Agregar pedido a documento existente",
    description:
      "Append an order's lines (all by default) as NEW items at the end of an existing quotation/proforma/invoice of an existing project of the same client. Nothing already in the document is changed or removed; the total is recalculated. If the document is visible to the client they will see the new items, so on write-scope tokens the call waits for approval — pass hide_while_editing true to hide it first (then it runs directly).",
    inputSchema: S.obj({
      ...orderRef, ...S.project(),
      quotation_id: S.str("The document to append to (must belong to that project)"),
      line_ids: S.arr({ type: "string" }, "Only these lines (default: all)"),
      hide_while_editing: S.bool("Hide the document from the client (it stays hidden until published again)"),
      supplier_map: { type: "object", additionalProperties: { type: "string" }, description: "Map 'supplier name as typed' → supplier id or exact name" },
    }, ["quotation_id"]),
    summarize: (a) => `Agregar líneas del pedido ${a.reference || a.order_id} al documento ${a.quotation_id}`,
    async handler(args, ctx) {
      const { supabase } = ctx;
      const order = await loadOrder(supabase, args);
      const project = await resolveProject(supabase, args);
      const { lines } = await loadLines(supabase, order.id);
      const { suppliers, supplierMap } = await resolveSupplierMap(supabase, args.supplier_map);
      try {
        const r = await addOrderToProject(supabase, { order, lines: pickLines(lines, args.line_ids), trackId: project.id, mode: "existing", quotationId: args.quotation_id, supplierMap, suppliers, hideWhileEditing: !!args.hide_while_editing, actorName: actorOf(ctx), userId: ctx.user.id });
        return { ok: true, quotation_id: r.quotation.id, quote_number: r.quotation.quote_number, added: r.added, total: r.total, hidden_now: r.hidden, ...(r.unresolvedSuppliers.length ? { warnings: [`No supplier set for: ${r.unresolvedSuppliers.join(", ")}`] } : {}) };
      } catch (e) {
        throw new ToolError(e.message);
      }
    },
  },
  {
    name: "send_order_quotation_to_client",
    toolset: "orders",
    access: "sensitive",
    title: "Enviar cotización del pedido al cliente",
    description: "Publish the order's quotation and its project to the client portal and set the order to 'quoted' (the client can then accept or request changes there). Optional note is shown to the client.",
    inputSchema: S.obj({ ...orderRef, note: S.str("Optional message to the client") }),
    summarize: (a) => `Enviar cotización del pedido ${a.reference || a.order_id} al cliente`,
    async handler(args, ctx) {
      const order = await loadOrder(ctx.supabase, args);
      try {
        await sendQuotationToClient(ctx.supabase, { order, note: args.note, actorName: actorOf(ctx) });
      } catch (e) {
        throw new ToolError(e.message);
      }
      return { ok: true, status: "quoted" };
    },
  },
  {
    name: "unlink_client_order_project",
    toolset: "orders",
    access: "write",
    title: "Desvincular pedido del proyecto",
    description: "Disconnect an order from its project and document WITHOUT deleting either, so it can be converted again. Logs a 'project_unlinked' event.",
    inputSchema: S.obj(orderRef),
    async handler(args, ctx) {
      const order = await loadOrder(ctx.supabase, args);
      if (!order.track_id && !order.quotation_id) return { ok: true, unchanged: true };
      const { data: qe } = await ctx.supabase.from("client_order_events").select("note").eq("order_id", order.id).eq("kind", "quotation_created").order("created_at", { ascending: false }).limit(1);
      must(await ctx.supabase.from("client_orders").update({ track_id: null, quotation_id: null, updated_at: new Date().toISOString() }).eq("id", order.id), "unlink");
      await logEvent(ctx.supabase, order, ctx, "project_unlinked", { note: qe?.[0]?.note ? `Was linked to ${qe[0].note}` : null });
      return { ok: true };
    },
  },
  {
    name: "delete_client_order",
    toolset: "orders",
    access: "sensitive",
    destructive: true,
    title: "Borrar pedido",
    description: "Delete a client order with its lines and history (cannot be undone). The linked project and quotation are NOT deleted; the hidden copy of the client's file in their documents is.",
    inputSchema: S.obj(orderRef),
    summarize: (a) => `BORRAR pedido ${a.reference || a.order_id}`,
    async handler(args, { supabase }) {
      const order = await loadOrder(supabase, args);
      if (order.source_file_url) await supabase.from("client_documents").delete().eq("client_id", order.client_id).eq("document_type", "client_order").eq("file_url", order.source_file_url);
      must(await supabase.from("client_orders").delete().eq("id", order.id), "delete order");
      return { ok: true, deleted: order.reference || order.id };
    },
  },
];
