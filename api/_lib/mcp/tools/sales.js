// Sales documents: quotations, proformas and commercial invoices. They are ONE table
// (quotations) told apart by document_type, and a document is promoted in place
// (quotation → proforma → invoice keeps the same row, id and quote_number).
// Every write mirrors QuotationForm (src/components/QuotationForm.jsx); totals always come
// from src/lib/quotationTotals.js and are recomputed from the stored items.
import { ToolError, must, S, clampLimit, assertDate, resolveClient, resolveProject, resolveSupplier, activity, appUrl, round2 } from "../helpers.js";
import { buildHeader, breakdownFor, balanceOf, buildItemRow, buildTierRows, buildOptionRows, DOC_TYPES, CURRENCIES, INCOTERMS, groupBy } from "../sales/build.js";
import { loadDoc, loadItems, visibility, recomputeAndStoreTotal, insertItems, itemReferences, docLabel, compactDoc } from "../sales/store.js";

const docRef = () => ({
  quotation_id: S.str("Document id (uuid)"),
  quote_number: S.str("Document number, e.g. \"2026-14\" — used when quotation_id is not known"),
});

const tierSchema = S.obj(
  {
    min_qty: S.int("From this quantity"),
    max_qty: S.int("Up to this quantity. Omit for a single quantity (max = min)."),
    open_ended: S.bool("true = 'min_qty and more' (no upper limit)"),
    price: S.num("Unit price to the client at this quantity, in the document currency"),
    supplier_price: S.num("Supplier unit cost at this quantity (internal)"),
    notes: S.str("Note shown with the tier"),
  },
  ["min_qty", "price"],
  "Volume price tier (quotations only)"
);

const optionSchema = S.obj(
  {
    label: S.str("Option text, e.g. 'Gift box'"),
    option_type: S.str("Kind of option, e.g. packaging, color, accessory (default 'other')"),
    extra_price: S.num("Extra unit price added to the item price (ignored when the item is all_inclusive)"),
    catalog_item_option_id: S.str("Id of the catalog option it comes from, if any"),
  },
  ["label"]
);

const itemProps = {
  description: S.str("Product description as the client should see it"),
  item_number: S.str("Product code / SKU / model"),
  quantity: S.int("Quantity (default 1)"),
  price: S.num("Unit price to the CLIENT, in the document currency"),
  catalog_item_id: S.str("Catalog product id. If omitted, the item is matched to (or added to) the catalog by item_number, else description."),
  picture_url: S.str("Public image URL"),
  supplier_id: S.str("Supplier id (product documents only)"),
  supplier_name: S.str("Supplier name — used when supplier_id is not known"),
  supplier_price: S.num("Supplier unit COST (internal, never shown to the client)"),
  supplier_currency: S.enum(CURRENCIES, "Currency of supplier_price, if different from the document currency"),
  supplier_exchange_rate: S.num("Supplier-currency units per 1 document-currency unit (e.g. 7.2 CNY per USD). Falls back to the document's rate."),
  moq: S.int("Minimum order quantity (quotations only)"),
  all_inclusive: S.bool("true = options don't add to the price"),
  client_ref: S.str("The client's own reference for this product"),
  client_order_line_id: S.str("Client order line this item comes from (client_order_lines.id), if any"),
  price_tiers: S.arr(tierSchema, "Volume price tiers (quotations only)"),
  options: S.arr(optionSchema, "Chosen options (packaging, colors…)"),
};
const itemSchema = S.obj(itemProps, [], "One line of the document");

const headerProps = {
  type: S.enum(["product", "service"], "product (goods; default) or service"),
  currency: S.enum(CURRENCIES, "Document currency (default USD)"),
  purpose: S.str("Short internal title / what this document is for"),
  incoterm: S.enum(INCOTERMS, "Incoterm (product documents)"),
  incoterm_location: S.str("Incoterm place, e.g. 'Shanghai port'"),
  delivery_time: S.str("Delivery time text, e.g. '35 days after deposit'"),
  negotiation_term: S.str("Payment terms text, e.g. '30% deposit, 70% before shipment'"),
  deposit_pct: S.num("Deposit percentage the client pays up front"),
  notes: S.str("Notes printed on the document (client sees them)"),
  internal_notes: S.str("Internal notes (never shown to the client)"),
  commission_pct: S.num("Commission % added on top of the item subtotal"),
  show_commission: S.bool("true = the commission is shown as a separate line to the client; false = it's hidden inside the total"),
  discount_type: S.enum(["percentage", "fixed"], "How discount_value is read"),
  discount_value: S.num("Discount: a % of the subtotal, or a fixed amount in the document currency"),
  valid_until: S.date("Quotation valid until (quotations only)"),
  supplier_exchange_rate: S.num("Default supplier-currency units per 1 document-currency unit, for items quoted in another currency"),
};

function itemOut(it, optionsByItem, tiersByItem, suppliersById) {
  return {
    id: it.id,
    item_number: it.item_number || null,
    description: it.description,
    quantity: it.quantity,
    price: Number(it.price || 0),
    line_total: round2((Number(it.price || 0) + (it.all_inclusive ? 0 : (optionsByItem[it.id] || []).reduce((s, o) => s + Number(o.extra_price || 0), 0))) * (it.quantity || 1)),
    supplier: it.supplier_id ? { id: it.supplier_id, name: suppliersById[it.supplier_id] || null } : null,
    supplier_price: it.supplier_price ?? null,
    supplier_currency: it.supplier_currency || null,
    supplier_exchange_rate: it.supplier_exchange_rate ?? null,
    moq: it.moq ?? null,
    all_inclusive: !!it.all_inclusive,
    client_ref: it.client_ref || null,
    catalog_item_id: it.catalog_item_id || null,
    client_order_line_id: it.client_order_line_id || null,
    picture_url: it.picture_url || null,
    options: (optionsByItem[it.id] || []).map((o) => ({ label: o.label, option_type: o.option_type, extra_price: Number(o.extra_price || 0) })),
    price_tiers: (tiersByItem[it.id] || []).map((t) => ({ min_qty: t.min_qty, max_qty: t.max_qty, price: Number(t.price), supplier_price: t.supplier_price ?? null, notes: t.notes || null })),
  };
}

async function supplierNames(supabase, items) {
  const ids = [...new Set(items.map((i) => i.supplier_id).filter(Boolean))];
  if (!ids.length) return {};
  const rows = must(await supabase.from("suppliers").select("id, name").in("id", ids), "load suppliers") || [];
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

const hasPayments = (t) => t === "proforma" || t === "invoice";

async function warnIfVisible(supabase, doc) {
  const { visibleToClient } = await visibility(supabase, doc);
  return visibleToClient ? [`${doc.quote_number} is visible to the client in their portal — they will see this change.`] : [];
}


// Editing a document the client can already see in the portal goes through approval on
// write-scope tokens (runTool → needsApproval). Lookup failures fall through to the handler,
// which reports them properly.
async function visibleDocNeedsApproval(supabase, ref) {
  try {
    const doc = await loadDoc(supabase, ref);
    return (await visibility(supabase, doc)).visibleToClient;
  } catch {
    return false;
  }
}

export const tools = [
  {
    name: "list_sales_documents",
    toolset: "sales",
    access: "read",
    title: "Listar cotizaciones / proformas / facturas",
    description: "List quotations, proformas and commercial invoices (all live in one table, told apart by document_type). Filter by type, client, project, visibility to the client, creation date, text, or only documents with a pending balance. Proformas and invoices include paid and balance. Returns ids and quote_numbers to use with get_sales_document.",
    inputSchema: S.obj({
      document_type: S.enum(DOC_TYPES, "Only this kind of document"),
      ...S.client(),
      ...S.project(),
      show_to_client: S.bool("true = only published to the client; false = only hidden"),
      created_from: S.date("Created on or after"),
      created_to: S.date("Created on or before"),
      search: S.str("Text in quote number, purpose, client or project name"),
      only_with_balance: S.bool("Only proformas/invoices that still have something to collect"),
      limit: S.limit(25, 100),
    }),
    async handler(a, { supabase }) {
      let q = supabase.from("quotations").select("id, quote_number, document_type, purpose, type, currency, total_amount, client_name, project_name, track_id, show_to_client, created_at, valid_until, split_from_id").order("created_at", { ascending: false });
      if (a.document_type) q = q.eq("document_type", a.document_type);
      if (a.track_id || a.project_name) q = q.eq("track_id", (await resolveProject(supabase, a)).id);
      if (a.client_id || a.client_name) {
        const client = await resolveClient(supabase, a);
        const tracks = must(await supabase.from("tracks").select("id").eq("client_id", client.id), "client projects") || [];
        if (!tracks.length) return { documents: [], note: `${client.company_name} has no projects.` };
        q = q.in("track_id", tracks.map((t) => t.id));
      }
      if (a.show_to_client === true) q = q.neq("show_to_client", false);
      if (a.show_to_client === false) q = q.eq("show_to_client", false);
      if (assertDate(a.created_from, "created_from")) q = q.gte("created_at", `${a.created_from}T00:00:00`);
      if (assertDate(a.created_to, "created_to")) q = q.lte("created_at", `${a.created_to}T23:59:59`);
      if (a.only_with_balance) q = q.in("document_type", ["proforma", "invoice"]);
      let rows = must(await q.limit(a.search || a.only_with_balance ? 1000 : clampLimit(a.limit)), "list documents") || [];
      if (a.search) {
        const s = a.search.toLowerCase();
        rows = rows.filter((r) => [r.quote_number, r.purpose, r.client_name, r.project_name].some((v) => (v || "").toLowerCase().includes(s)));
      }
      const payIds = rows.filter((r) => hasPayments(r.document_type)).map((r) => r.id);
      const pays = payIds.length ? must(await supabase.from("quotation_payments").select("quotation_id, amount, currency").in("quotation_id", payIds), "payments") || [] : [];
      const byDoc = groupBy(pays, "quotation_id");
      let out = rows.map((r) => {
        const extra = hasPayments(r.document_type) ? (({ paid, balance, status }) => ({ paid, balance, payment_status: status }))(balanceOf(r.total_amount, byDoc[r.id], r.currency)) : r.valid_until ? { valid_until: r.valid_until } : {};
        return compactDoc(r, { ...extra, ...(r.split_from_id ? { split_from_id: r.split_from_id } : {}) });
      });
      if (a.only_with_balance) out = out.filter((d) => d.balance > 0.004);
      return { count: out.length, documents: out.slice(0, clampLimit(a.limit)) };
    },
  },

  {
    name: "get_sales_document",
    toolset: "sales",
    access: "read",
    title: "Ver cotización / proforma / factura",
    description: "Full detail of one quotation, proforma or invoice: header, every item (with supplier cost, options and price tiers), the total breakdown (subtotal, commission, discount, total, deposit), payments and balance (proformas/invoices), cost and margin, linked purchase orders, packing list and technical annex, split parent/children, and the public link the client can open.",
    inputSchema: S.obj(docRef()),
    async handler(a, ctx) {
      const { supabase } = ctx;
      const doc = await loadDoc(supabase, a);
      const [{ items, optionsByItem, tiersByItem }, { track, visibleToClient }] = await Promise.all([loadItems(supabase, doc.id), visibility(supabase, doc)]);
      const suppliersById = await supplierNames(supabase, items);
      const [payments, pos, pls, annex, children, parent] = await Promise.all([
        hasPayments(doc.document_type) ? supabase.from("quotation_payments").select("id, amount, currency, payment_date, method, reference, notes, receipt_url").eq("quotation_id", doc.id).order("payment_date") : Promise.resolve({ data: [] }),
        supabase.from("purchase_orders").select("id, po_number, status, currency, supplier_id, suppliers(name)").eq("quotation_id", doc.id),
        supabase.from("packing_lists").select("id, pl_number, mode, show_to_client").eq("quotation_id", doc.id),
        supabase.from("technical_annexes").select("id, annex_number, title").eq("quotation_id", doc.id),
        supabase.from("quotations").select("id, quote_number, document_type, total_amount, show_to_client").eq("split_from_id", doc.id),
        doc.split_from_id ? supabase.from("quotations").select("id, quote_number, document_type").eq("id", doc.split_from_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);

      // Cost in the document currency, with each item's own exchange rate (QuotationForm.totalCostAmount).
      let cost = 0;
      if (doc.type === "product") {
        for (const it of items) {
          const sp = Number(it.supplier_price) || 0;
          if (!sp) continue;
          const fx = it.supplier_currency && it.supplier_currency !== doc.currency;
          const rate = Number(it.supplier_exchange_rate) || Number(doc.supplier_exchange_rate) || 0;
          cost += (fx && rate > 0 ? sp / rate : sp) * (it.quantity || 1);
        }
      }
      const breakdown = breakdownFor(doc, items, optionsByItem);

      return {
        document: {
          ...compactDoc(doc),
          label: docLabel(doc.document_type || "quotation"),
          incoterm: doc.incoterm, incoterm_location: doc.incoterm_location, delivery_time: doc.delivery_time,
          negotiation_term: doc.negotiation_term, deposit_pct: doc.deposit_pct, valid_until: doc.valid_until,
          commission_pct: doc.commission_pct, show_commission: doc.show_commission, discount_type: doc.discount_type, discount_value: doc.discount_value,
          supplier_exchange_rate: doc.supplier_exchange_rate, notes: doc.notes, internal_notes: doc.internal_notes,
          client_id: track?.client_id || null, project_visible_to_client: track?.show_to_client === true, visible_to_client_now: visibleToClient,
        },
        breakdown,
        stored_total_matches: Math.abs(breakdown.total - Number(doc.total_amount || 0)) <= 0.01,
        cost_and_margin: doc.type === "product" ? { cost: round2(cost), margin: round2(breakdown.subtotal - cost), margin_pct: breakdown.subtotal > 0 ? round2(((breakdown.subtotal - cost) / breakdown.subtotal) * 100) : null, note: "Cost uses supplier_price converted with each item's exchange rate; margin is on the item subtotal (before commission/discount)." } : null,
        items: items.map((it) => itemOut(it, optionsByItem, tiersByItem, suppliersById)),
        payments: hasPayments(doc.document_type) ? { list: payments.data || [], ...balanceOf(doc.total_amount, payments.data, doc.currency) } : null,
        purchase_orders: (pos.data || []).map((p) => ({ id: p.id, po_number: p.po_number, status: p.status, supplier: p.suppliers?.name || null })),
        packing_lists: pls.data || [],
        technical_annexes: annex.data || [],
        split_from: parent.data || null,
        split_into: children.data || [],
        public_url: doc.quote_number ? appUrl(ctx, `/q/${encodeURIComponent(doc.quote_number)}`) : null,
      };
    },
  },

  {
    name: "create_sales_document",
    toolset: "sales",
    access: "write",
    title: "Crear cotización / proforma / factura",
    description: "Create a quotation (default), proforma or invoice for a project, with all its items in one call. The number (YYYY-NN) is assigned automatically. Items are matched to the product catalog (or added to it). The total is computed by Ygri — never pass a total. Created HIDDEN from the client (show_to_client=false) unless publish=true; publishing later is set_sales_document_visibility. Never invent prices or quantities: ask the user. Returns the new id and quote_number.",
    inputSchema: S.obj(
      {
        ...S.project(),
        document_type: S.enum(DOC_TYPES, "quotation (default), proforma or invoice"),
        ...headerProps,
        items: S.arr(itemSchema, "The lines (at least one)"),
        publish: S.bool("true = visible to the client immediately (requires the user to have asked for it)"),
      },
      ["items"]
    ),
    summarize: (a) => `Crear ${a.document_type || "quotation"} para ${a.project_name || a.track_id} con ${a.items?.length || 0} ítems`,
    async handler(a, { supabase, user }) {
      if (!a.items?.length) throw new ToolError("Add at least one item.");
      const track = await resolveProject(supabase, a, "id, name, client_id, show_to_client, clients(company_name)");
      const header = buildHeader(a);
      const payload = { ...header, track_id: track.id, client_name: track.clients?.company_name || null, project_name: track.name || null, total_amount: 0, show_to_client: !!a.publish };
      const doc = must(await supabase.from("quotations").insert(payload).select("*").single(), "create document");
      try {
        await insertItems(supabase, doc, a.items, 0);
      } catch (e) {
        // Don't leave an empty document behind when an item is invalid.
        await supabase.from("quotations").delete().eq("id", doc.id);
        throw e;
      }
      const { items, optionsByItem } = await loadItems(supabase, doc.id);
      const breakdown = breakdownFor(doc, items, optionsByItem);
      must(await supabase.from("quotations").update({ total_amount: breakdown.total }).eq("id", doc.id), "save total");
      await activity(supabase, track.id, "quotation_created", { quote_number: doc.quote_number, currency: doc.currency, total: breakdown.total }, { quotationId: doc.id, userId: user.id });
      const warnings = [];
      if (a.publish && track.show_to_client !== true) warnings.push("The project itself is hidden from the client — they won't see this document until the project is shown too.");
      return { ok: true, id: doc.id, quote_number: doc.quote_number, document_type: doc.document_type, currency: doc.currency, item_count: items.length, breakdown, show_to_client: !!a.publish, ...(warnings.length ? { warnings } : {}) };
    },
  },

  {
    name: "update_sales_document",
    toolset: "sales",
    access: "write",
    needsApproval: (a, { supabase }) => visibleDocNeedsApproval(supabase, { quotation_id: a.quotation_id, quote_number: a.quote_number }),
    title: "Editar encabezado del documento",
    description: "Change header fields of a quotation/proforma/invoice (currency, incoterm, terms, deposit, commission, discount, notes, validity…). Only the fields you send change. The total is recomputed. To change the document type use convert_sales_document; to publish use set_sales_document_visibility; for lines use the *_sales_document_item(s) tools.",
    inputSchema: S.obj({ ...docRef(), ...headerProps }),
    summarize: (a) => `Editar encabezado de ${a.quote_number || a.quotation_id}: ${Object.keys(a).filter((k) => !["quote_number", "quotation_id"].includes(k)).join(", ")}`,
    async handler(a, { supabase, user }) {
      const doc = await loadDoc(supabase, a);
      const { quotation_id, quote_number, ...fields } = a;
      if (!Object.keys(fields).length) throw new ToolError("Nothing to change: send at least one header field.");
      const header = buildHeader(fields, doc);
      header.document_type = doc.document_type || "quotation";
      if (header.document_type !== "quotation") header.valid_until = null;
      must(await supabase.from("quotations").update(header).eq("id", doc.id), "update document");
      // Currency change: item-level exchange rates only apply when the supplier currency differs.
      if (fields.currency && fields.currency !== doc.currency) {
        const { items } = await loadItems(supabase, doc.id);
        for (const it of items) {
          const keepRate = it.supplier_currency && it.supplier_currency !== header.currency;
          if (!keepRate && it.supplier_exchange_rate != null) await supabase.from("quotation_items").update({ supplier_exchange_rate: null }).eq("id", it.id);
        }
      }
      const { total, previous_total } = await recomputeAndStoreTotal(supabase, { ...doc, ...header }, user.id);
      const warnings = await warnIfVisible(supabase, doc);
      if (fields.currency && fields.currency !== doc.currency) warnings.push(`Currency changed from ${doc.currency} to ${fields.currency}, but item prices were NOT converted — check them.`);
      return { ok: true, quote_number: doc.quote_number, total, previous_total, ...(warnings.length ? { warnings } : {}) };
    },
  },

  {
    name: "add_sales_document_items",
    toolset: "sales",
    access: "write",
    needsApproval: (a, { supabase }) => visibleDocNeedsApproval(supabase, { quotation_id: a.quotation_id, quote_number: a.quote_number }),
    title: "Agregar ítems al documento",
    description: "Append lines to an existing quotation/proforma/invoice (existing lines are untouched). Items are matched to the catalog. The total is recomputed and returned.",
    inputSchema: S.obj({ ...docRef(), items: S.arr(itemSchema, "Lines to add") }, ["items"]),
    summarize: (a) => `Agregar ${a.items?.length || 0} ítems a ${a.quote_number || a.quotation_id}`,
    async handler(a, { supabase, user }) {
      if (!a.items?.length) throw new ToolError("Send at least one item.");
      const doc = await loadDoc(supabase, a);
      const { items } = await loadItems(supabase, doc.id);
      const start = items.reduce((m, i) => Math.max(m, (i.sort_order ?? 0) + 1), items.length);
      const inserted = await insertItems(supabase, doc, a.items, start);
      const { total, previous_total } = await recomputeAndStoreTotal(supabase, doc, user.id);
      const warnings = await warnIfVisible(supabase, doc);
      return { ok: true, quote_number: doc.quote_number, added: inserted.map((r) => ({ id: r.id, description: r.description, quantity: r.quantity, price: Number(r.price) })), total, previous_total, ...(warnings.length ? { warnings } : {}) };
    },
  },

  {
    name: "update_sales_document_item",
    toolset: "sales",
    access: "write",
    async needsApproval(a, { supabase }) {
      const { data: item } = await supabase.from("quotation_items").select("quotation_id").eq("id", a.item_id).maybeSingle();
      return item ? visibleDocNeedsApproval(supabase, { quotation_id: item.quotation_id }) : false;
    },
    title: "Editar un ítem del documento",
    description: "Change one line of a document (quantity, price, description, supplier, cost, options, price tiers…). Get the item id from get_sales_document. Only the fields you send change; sending options or price_tiers replaces that list. The total is recomputed. Links to purchase orders / packing lists are kept (their own quantities are NOT changed — say so to the user if quantity changed).",
    inputSchema: S.obj({ item_id: S.str("quotation_items.id from get_sales_document"), ...itemProps }, ["item_id"]),
    summarize: (a) => `Editar ítem ${a.item_id}: ${Object.keys(a).filter((k) => k !== "item_id").join(", ")}`,
    // "Editar ítem RF76-RD Bell (P-2026-14): price 3.15 → 3.30, supplier → Shenzhen Toys"
    async describe(a, { supabase }) {
      const { data: item } = await supabase.from("quotation_items").select("*, quotations(quote_number)").eq("id", a.item_id).maybeSingle();
      if (!item) return null;
      const fields = Object.keys(a).filter((k) => k !== "item_id");
      const supplierIds = [item.supplier_id, a.supplier_id].filter(Boolean);
      const names = {};
      if (fields.includes("supplier_id") && supplierIds.length) {
        const { data: sups } = await supabase.from("suppliers").select("id, name").in("id", supplierIds);
        for (const s of sups || []) names[s.id] = s.name;
      }
      const show = (k, v) => {
        if (v === null || v === undefined || v === "") return "—";
        if (k === "supplier_id") return names[v] || v;
        if (Array.isArray(v)) return `${v.length}`;
        if (typeof v === "object") return "…";
        const t = String(v);
        return t.length > 40 ? `${t.slice(0, 40)}…` : t;
      };
      const changes = fields.map((k) => {
        const label = k === "supplier_id" ? "proveedor" : k;
        if (k === "options" || k === "price_tiers") return `${label} (${Array.isArray(a[k]) ? a[k].length : 0})`;
        const before = show(k, item[k]);
        const after = show(k, a[k]);
        return before === after ? `${label} ${after} (sin cambio)` : `${label} ${before} → ${after}`;
      });
      const name = [item.item_number, item.description].filter(Boolean).join(" ").slice(0, 60) || a.item_id;
      const doc = item.quotations?.quote_number ? ` (${item.quotations.quote_number})` : "";
      return `Editar ítem ${name}${doc}: ${changes.join(", ")}`;
    },
    async handler(a, { supabase, user }) {
      const item = must(await supabase.from("quotation_items").select("*").eq("id", a.item_id).maybeSingle(), "load item");
      if (!item) throw new ToolError(`No document item with id ${a.item_id}. Use get_sales_document to see item ids.`);
      const doc = await loadDoc(supabase, { quotation_id: item.quotation_id });
      const { item_id, price_tiers, options, ...fields } = a;
      let supplierId = item.supplier_id;
      if (fields.supplier_id !== undefined || fields.supplier_name !== undefined) {
        supplierId = fields.supplier_id === null && !fields.supplier_name ? null : (await resolveSupplier(supabase, { supplier_id: fields.supplier_id, supplier_name: fields.supplier_name })).id;
      }
      const merged = { ...item, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), supplier_id: supplierId };
      const row = buildItemRow(merged, doc);
      // The whole normalized row is rewritten from (stored item + changes), so the same rules
      // as a form save apply (e.g. MOQ only on quotations, rate only for foreign supplier currency).
      const patch = { ...row };
      if (fields.catalog_item_id !== undefined) patch.catalog_item_id = fields.catalog_item_id || null;
      must(await supabase.from("quotation_items").update(patch).eq("id", item.id), "update item");
      const changed = Object.keys(fields).filter((k) => fields[k] !== undefined);
      if (options !== undefined) {
        must(await supabase.from("quotation_item_options").delete().eq("quotation_item_id", item.id), "replace options");
        const rows = buildOptionRows(item.id, options);
        if (rows.length) must(await supabase.from("quotation_item_options").insert(rows), "insert options");
      }
      if (price_tiers !== undefined) {
        if (doc.document_type !== "quotation" && price_tiers?.length) throw new ToolError("Price tiers only exist on quotations.");
        must(await supabase.from("quotation_item_price_tiers").delete().eq("quotation_item_id", item.id), "replace tiers");
        const rows = buildTierRows(item.id, price_tiers, doc);
        if (rows.length) must(await supabase.from("quotation_item_price_tiers").insert(rows), "insert tiers");
      }
      const { total, previous_total } = await recomputeAndStoreTotal(supabase, doc, user.id);
      const warnings = await warnIfVisible(supabase, doc);
      if (fields.quantity !== undefined && Number(fields.quantity) !== Number(item.quantity)) {
        const refs = await itemReferences(supabase, item.id);
        if (refs.purchase_orders.length || refs.packing_lists.length) warnings.push(`Quantity changed; linked purchase orders (${refs.purchase_orders.join(", ") || "none"}) and packing lists (${refs.packing_lists.join(", ") || "none"}) were not updated.`);
      }
      return { ok: true, quote_number: doc.quote_number, item_id: item.id, changed: changed.concat(options !== undefined ? ["options"] : [], price_tiers !== undefined ? ["price_tiers"] : []), total, previous_total, ...(warnings.length ? { warnings } : {}) };
    },
  },

  {
    name: "remove_sales_document_item",
    toolset: "sales",
    access: "sensitive",
    destructive: true,
    title: "Quitar un ítem del documento",
    description: "Delete one line from a document. If the line is used by a purchase order, packing list or client order line, it refuses unless unlink=true (those rows stay but lose their link). The total is recomputed. Get the item id from get_sales_document.",
    inputSchema: S.obj({ item_id: S.str("quotation_items.id"), unlink: S.bool("Confirm deleting even though other documents reference this line"), reason: S.str("Why (shown to the approver)") }, ["item_id"]),
    summarize: (a) => `Eliminar ítem ${a.item_id} de un documento${a.unlink ? " (desvinculando OC/lista de empaque)" : ""}`,
    async handler(a, { supabase, user }) {
      const item = must(await supabase.from("quotation_items").select("id, quotation_id, description, item_number, quantity").eq("id", a.item_id).maybeSingle(), "load item");
      if (!item) throw new ToolError(`No document item with id ${a.item_id}.`);
      const doc = await loadDoc(supabase, { quotation_id: item.quotation_id });
      const refs = await itemReferences(supabase, item.id);
      const referenced = refs.purchase_orders.length || refs.packing_lists.length || refs.client_order_lines;
      if (referenced && !a.unlink) throw new ToolError(`This line is used by purchase orders [${refs.purchase_orders.join(", ")}], packing lists [${refs.packing_lists.join(", ")}] and ${refs.client_order_lines} client order line(s). Ask the user; call again with unlink=true to delete anyway.`, { references: refs });
      const { count } = await supabase.from("quotation_items").select("id", { count: "exact", head: true }).eq("quotation_id", doc.id);
      if ((count || 0) <= 1) throw new ToolError("That is the document's only line — a document needs at least one item.");
      must(await supabase.from("quotation_items").delete().eq("id", item.id), "delete item");
      const { total, previous_total } = await recomputeAndStoreTotal(supabase, doc, user.id);
      return { ok: true, quote_number: doc.quote_number, removed: { description: item.description, item_number: item.item_number, quantity: item.quantity }, unlinked: referenced ? refs : null, total, previous_total };
    },
  },

  {
    name: "convert_sales_document",
    toolset: "sales",
    access: "sensitive",
    title: "Convertir documento (cotización → proforma → factura)",
    description: "Promote a document in place: quotation → proforma → commercial invoice (same id and number, like the 'Promote' button). Going back is allowed but unusual. Converting away from a quotation drops what only quotations have: validity date, MOQ and volume price tiers. Payments can be registered on proformas and invoices.",
    inputSchema: S.obj({ ...docRef(), to: S.enum(DOC_TYPES, "Target document type"), reason: S.str("Why (shown to the approver)") }, ["to"]),
    summarize: (a) => `Convertir ${a.quote_number || a.quotation_id} a ${docLabel(a.to)}`,
    async handler(a, { supabase, user }) {
      const doc = await loadDoc(supabase, a);
      const from = doc.document_type || "quotation";
      if (from === a.to) throw new ToolError(`${doc.quote_number} is already a ${docLabel(a.to)}.`);
      const patch = { document_type: a.to };
      if (a.to !== "quotation") {
        patch.valid_until = null;
        const { items } = await loadItems(supabase, doc.id);
        const ids = items.map((i) => i.id);
        if (ids.length) {
          must(await supabase.from("quotation_items").update({ moq: null }).eq("quotation_id", doc.id), "clear MOQ");
          must(await supabase.from("quotation_item_price_tiers").delete().in("quotation_item_id", ids), "clear price tiers");
        }
      }
      must(await supabase.from("quotations").update(patch).eq("id", doc.id), "convert document");
      await activity(supabase, doc.track_id, "quotation_promoted", { quote_number: doc.quote_number, from: docLabel(from), to: docLabel(a.to) }, { quotationId: doc.id, userId: user.id });
      const { total } = await recomputeAndStoreTotal(supabase, { ...doc, ...patch }, user.id);
      return { ok: true, quote_number: doc.quote_number, from, to: a.to, total, ...(doc.show_to_client !== false ? { note: "This document is published to the client; they now see it as a " + docLabel(a.to) + "." } : {}) };
    },
  },

  {
    name: "set_sales_document_visibility",
    toolset: "sales",
    access: "sensitive",
    title: "Publicar u ocultar documento al cliente",
    description: "Publish a quotation/proforma/invoice to the client's portal (they see it with its total, payments and balance) or hide it again. The client only sees it if the project itself is also visible to them — the result warns when it isn't.",
    inputSchema: S.obj({ ...docRef(), visible: S.bool("true = publish to the client, false = hide"), reason: S.str("Why (shown to the approver)") }, ["visible"]),
    summarize: (a) => `${a.visible ? "Publicar al cliente" : "Ocultar del cliente"} el documento ${a.quote_number || a.quotation_id}`,
    async handler(a, { supabase }) {
      const doc = await loadDoc(supabase, a);
      must(await supabase.from("quotations").update({ show_to_client: !!a.visible }).eq("id", doc.id), "change visibility");
      const { track } = await visibility(supabase, doc);
      const warnings = a.visible && track?.show_to_client === false ? ["The project itself is hidden from the client — they won't see this document until the project is shown too."] : [];
      return { ok: true, quote_number: doc.quote_number, show_to_client: !!a.visible, ...(warnings.length ? { warnings } : {}) };
    },
  },
];
