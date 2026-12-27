// Client payments (quotation_payments, on proformas/invoices) and supplier payments
// (purchase_order_payments, on purchase orders). Mirrors QuotationPaymentsSection.jsx,
// PurchaseOrderPaymentsSection.jsx and src/lib/paymentMove.js: amounts are stored as entered,
// balances are total − Σ payments without currency conversion, no activity events are logged.
import { ToolError, must, S, clampLimit, assertDate, todayInOrg, resolveClient, resolveSupplier, resolveProject, isUuid, round2 } from "../helpers.js";
import { balanceOf, groupBy, CURRENCIES } from "../sales/build.js";
import { loadDoc } from "../sales/store.js";

const docRef = () => ({
  quotation_id: S.str("Proforma/invoice id (uuid)"),
  quote_number: S.str("Proforma/invoice number, e.g. \"2026-14\""),
});
const poRef = () => ({
  purchase_order_id: S.str("Purchase order id (uuid)"),
  po_number: S.str("Purchase order number — used when purchase_order_id is not known"),
});
const paymentFields = {
  amount: S.num("Amount paid (> 0)"),
  currency: S.enum(CURRENCIES, "Currency of the payment (default: the document's currency). Balances do NOT convert currencies."),
  payment_date: S.date("Date paid (default today, America/Bogota)"),
  method: S.str("Method, e.g. transfer, cash, card"),
  reference: S.str("Bank / transaction reference"),
  notes: S.str("Notes"),
  receipt_url: S.str("URL of the receipt file, if already uploaded"),
  receipt_file_name: S.str("File name of the receipt"),
};

async function loadPo(supabase, { purchase_order_id, po_number }) {
  const key = purchase_order_id || po_number;
  if (!key) throw new ToolError("Pass purchase_order_id or po_number.");
  const q = supabase.from("purchase_orders").select("id, po_number, status, currency, track_id, supplier_id, quotation_id, suppliers(name)");
  const po = must(await (isUuid(key) ? q.eq("id", key) : q.eq("po_number", String(key).trim())).maybeSingle(), "load purchase order");
  if (!po) throw new ToolError(`No purchase order "${key}".`);
  return po;
}

async function poTotal(supabase, poId) {
  const items = must(await supabase.from("purchase_order_items").select("price, quantity").eq("purchase_order_id", poId), "PO items") || [];
  // PurchaseOrderDetailPage / PurchaseOrdersPage: Σ price × qty (no commission or discount on POs).
  return round2(items.reduce((s, it) => s + (parseFloat(it.price) || 0) * (parseInt(it.quantity) || 1), 0));
}

function paymentRow(a, defaultCurrency) {
  const amount = parseFloat(a.amount);
  if (!(amount > 0)) throw new ToolError("amount must be greater than 0.");
  return {
    amount,
    currency: a.currency || defaultCurrency || "USD",
    payment_date: assertDate(a.payment_date, "payment_date") || todayInOrg(),
    method: a.method || null,
    reference: a.reference || null,
    notes: a.notes || null,
    receipt_url: a.receipt_url || null,
    receipt_file_name: a.receipt_file_name || null,
  };
}

// quotations.track_id / purchase_orders.track_id carry no foreign key, so no PostgREST embed.
async function tracksById(supabase, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  const rows = must(await supabase.from("tracks").select("id, name, client_id, clients(company_name)").in("id", uniq), "projects") || [];
  return Object.fromEntries(rows.map((t) => [t.id, t]));
}

const money = (v, c) => `${c || ""} ${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();

export const tools = [
  {
    name: "list_client_payments",
    toolset: "payments",
    access: "read",
    title: "Pagos de clientes",
    description: "Client payments received on proformas/invoices. Filter by document, client, project or date range. Returns each payment with its document number. For what is still owed use get_receivables.",
    inputSchema: S.obj({ ...docRef(), ...S.client(), ...S.project(), date_from: S.date("Paid on or after"), date_to: S.date("Paid on or before"), limit: S.limit(50, 200) }),
    async handler(a, { supabase }) {
      let docIds = null;
      if (a.quotation_id || a.quote_number) docIds = [(await loadDoc(supabase, a)).id];
      else if (a.track_id || a.project_name || a.client_id || a.client_name) {
        let tq = supabase.from("tracks").select("id");
        if (a.track_id || a.project_name) tq = tq.eq("id", (await resolveProject(supabase, a)).id);
        else tq = tq.eq("client_id", (await resolveClient(supabase, a)).id);
        const tracks = must(await tq, "projects") || [];
        const docs = tracks.length ? must(await supabase.from("quotations").select("id").in("track_id", tracks.map((t) => t.id)), "documents") || [] : [];
        docIds = docs.map((d) => d.id);
        if (!docIds.length) return { count: 0, payments: [] };
      }
      let q = supabase.from("quotation_payments").select("id, quotation_id, amount, currency, payment_date, method, reference, notes, receipt_url, quotations(quote_number, document_type, client_name, project_name)").order("payment_date", { ascending: false });
      if (docIds) q = q.in("quotation_id", docIds);
      if (assertDate(a.date_from, "date_from")) q = q.gte("payment_date", a.date_from);
      if (assertDate(a.date_to, "date_to")) q = q.lte("payment_date", a.date_to);
      const rows = must(await q.limit(clampLimit(a.limit, 50, 200)), "list payments") || [];
      return {
        count: rows.length,
        payments: rows.map(({ quotations: d, ...p }) => ({ ...p, amount: Number(p.amount), quote_number: d?.quote_number, document_type: d?.document_type, client: d?.client_name, project: d?.project_name })),
      };
    },
  },

  {
    name: "register_client_payment",
    toolset: "payments",
    access: "sensitive",
    title: "Registrar pago de cliente",
    description: "Record a payment received from the client on a proforma or invoice (not on a quotation). Only record payments the user confirmed were actually received. Returns the new payment and the updated balance.",
    inputSchema: S.obj({ ...docRef(), ...paymentFields, reason: S.str("Why / source of the information (shown to the approver)") }, ["amount"]),
    summarize: (a) => `Registrar pago de cliente de ${money(a.amount, a.currency)} en ${a.quote_number || a.quotation_id}${a.payment_date ? ` (${a.payment_date})` : ""}${a.reference ? ` ref ${a.reference}` : ""}`,
    async handler(a, { supabase }) {
      const doc = await loadDoc(supabase, a);
      if (!["proforma", "invoice"].includes(doc.document_type)) throw new ToolError(`${doc.quote_number} is a quotation — payments are registered on proformas or invoices. Convert it first (convert_sales_document) if the client is paying it.`);
      const row = paymentRow(a, doc.currency);
      const created = must(await supabase.from("quotation_payments").insert({ quotation_id: doc.id, ...row }).select().single(), "register payment");
      const all = must(await supabase.from("quotation_payments").select("amount, currency").eq("quotation_id", doc.id), "payments") || [];
      return { ok: true, payment: created, quote_number: doc.quote_number, ...balanceOf(doc.total_amount, all, doc.currency) };
    },
  },

  {
    name: "update_client_payment",
    toolset: "payments",
    access: "sensitive",
    title: "Corregir pago de cliente",
    description: "Correct a recorded client payment (amount, date, method, reference, notes). Get the payment id from list_client_payments or get_sales_document.",
    inputSchema: S.obj({ payment_id: S.str("quotation_payments.id"), amount: paymentFields.amount, payment_date: paymentFields.payment_date, method: paymentFields.method, reference: paymentFields.reference, notes: paymentFields.notes, reason: S.str("Why (shown to the approver)") }, ["payment_id"]),
    summarize: (a) => `Corregir pago ${a.payment_id}: ${Object.keys(a).filter((k) => !["payment_id", "reason"].includes(k)).map((k) => `${k}=${a[k]}`).join(", ")}`,
    async handler(a, { supabase }) {
      const p = must(await supabase.from("quotation_payments").select("*").eq("id", a.payment_id).maybeSingle(), "load payment");
      if (!p) throw new ToolError(`No client payment with id ${a.payment_id}.`);
      const patch = {};
      if (a.amount !== undefined) {
        if (!(parseFloat(a.amount) > 0)) throw new ToolError("amount must be greater than 0.");
        patch.amount = parseFloat(a.amount);
      }
      if (a.payment_date !== undefined) patch.payment_date = assertDate(a.payment_date, "payment_date");
      for (const k of ["method", "reference", "notes"]) if (a[k] !== undefined) patch[k] = a[k] || null;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      const updated = must(await supabase.from("quotation_payments").update(patch).eq("id", p.id).select().single(), "update payment");
      const doc = await loadDoc(supabase, { quotation_id: p.quotation_id });
      const all = must(await supabase.from("quotation_payments").select("amount, currency").eq("quotation_id", doc.id), "payments") || [];
      return { ok: true, payment: updated, quote_number: doc.quote_number, ...balanceOf(doc.total_amount, all, doc.currency) };
    },
  },

  {
    name: "move_client_payment",
    toolset: "payments",
    access: "sensitive",
    title: "Mover pago a otra factura",
    description: "Move all or part of a client payment to another proforma/invoice of the SAME project (e.g. after a split). A partial move keeps the remainder on the original document. Date, method, reference and receipt travel with it.",
    inputSchema: S.obj({ payment_id: S.str("quotation_payments.id"), to_quotation_id: S.str("Target proforma/invoice id"), to_quote_number: S.str("Target proforma/invoice number"), amount: S.num("Amount to move (default: the whole payment)"), reason: S.str("Why (shown to the approver)") }, ["payment_id"]),
    summarize: (a) => `Mover ${a.amount ? money(a.amount) : "todo el pago"} del pago ${a.payment_id} a ${a.to_quote_number || a.to_quotation_id}`,
    async handler(a, { supabase }) {
      const payment = must(await supabase.from("quotation_payments").select("*").eq("id", a.payment_id).maybeSingle(), "load payment");
      if (!payment) throw new ToolError(`No client payment with id ${a.payment_id}.`);
      const source = await loadDoc(supabase, { quotation_id: payment.quotation_id });
      const target = await loadDoc(supabase, { quotation_id: a.to_quotation_id, quote_number: a.to_quote_number });
      if (target.id === source.id) throw new ToolError("The payment is already on that document.");
      if (target.track_id !== source.track_id) throw new ToolError("Payments can only move between documents of the same project.");
      if (!["proforma", "invoice"].includes(target.document_type)) throw new ToolError(`${target.quote_number} is a quotation; move the payment to a proforma or invoice.`);
      // Same rules and steps as src/lib/paymentMove.js.
      const total = round2(payment.amount);
      const amt = round2(a.amount ?? payment.amount);
      if (!(amt > 0)) throw new ToolError("amount must be greater than 0.");
      if (amt > total + 0.001) throw new ToolError(`The amount can't exceed the payment (${total}).`);
      if (amt >= total - 0.001) {
        must(await supabase.from("quotation_payments").update({ quotation_id: target.id }).eq("id", payment.id), "move payment");
      } else {
        const copy = { ...payment };
        ["id", "created_at"].forEach((k) => delete copy[k]);
        const moved = must(await supabase.from("quotation_payments").insert({ ...copy, quotation_id: target.id, amount: amt }).select().single(), "move part of payment");
        const { error } = await supabase.from("quotation_payments").update({ amount: round2(total - amt) }).eq("id", payment.id);
        if (error) {
          await supabase.from("quotation_payments").delete().eq("id", moved.id);
          throw new ToolError(`Could not move the payment: ${error.message}`);
        }
      }
      const [sp, tp] = await Promise.all([
        supabase.from("quotation_payments").select("amount, currency").eq("quotation_id", source.id),
        supabase.from("quotation_payments").select("amount, currency").eq("quotation_id", target.id),
      ]);
      return { ok: true, moved: amt, from: { quote_number: source.quote_number, ...balanceOf(source.total_amount, sp.data, source.currency) }, to: { quote_number: target.quote_number, ...balanceOf(target.total_amount, tp.data, target.currency) } };
    },
  },

  {
    name: "delete_client_payment",
    toolset: "payments",
    access: "sensitive",
    destructive: true,
    title: "Eliminar pago de cliente",
    description: "Delete a recorded client payment (e.g. registered by mistake). Prefer update_client_payment for corrections.",
    inputSchema: S.obj({ payment_id: S.str("quotation_payments.id"), reason: S.str("Why (shown to the approver)") }, ["payment_id"]),
    summarize: (a) => `Eliminar pago de cliente ${a.payment_id}${a.reason ? ` — ${a.reason}` : ""}`,
    async handler(a, { supabase }) {
      const p = must(await supabase.from("quotation_payments").select("id, quotation_id, amount, currency, payment_date").eq("id", a.payment_id).maybeSingle(), "load payment");
      if (!p) throw new ToolError(`No client payment with id ${a.payment_id}.`);
      must(await supabase.from("quotation_payments").delete().eq("id", p.id), "delete payment");
      const doc = await loadDoc(supabase, { quotation_id: p.quotation_id });
      const all = must(await supabase.from("quotation_payments").select("amount, currency").eq("quotation_id", doc.id), "payments") || [];
      return { ok: true, deleted: { amount: Number(p.amount), currency: p.currency, payment_date: p.payment_date }, quote_number: doc.quote_number, ...balanceOf(doc.total_amount, all, doc.currency) };
    },
  },

  {
    name: "list_supplier_payments",
    toolset: "payments",
    access: "read",
    title: "Pagos a proveedores",
    description: "Payments made to suppliers on purchase orders. Filter by purchase order, supplier, project or date range. For what is still owed use get_payables.",
    inputSchema: S.obj({ ...poRef(), ...S.supplier(), ...S.project(), date_from: S.date("Paid on or after"), date_to: S.date("Paid on or before"), limit: S.limit(50, 200) }),
    async handler(a, { supabase }) {
      let poIds = null;
      if (a.purchase_order_id || a.po_number) poIds = [(await loadPo(supabase, a)).id];
      else if (a.supplier_id || a.supplier_name || a.track_id || a.project_name) {
        let pq = supabase.from("purchase_orders").select("id");
        if (a.supplier_id || a.supplier_name) pq = pq.eq("supplier_id", (await resolveSupplier(supabase, a)).id);
        if (a.track_id || a.project_name) pq = pq.eq("track_id", (await resolveProject(supabase, a)).id);
        poIds = (must(await pq, "purchase orders") || []).map((p) => p.id);
        if (!poIds.length) return { count: 0, payments: [] };
      }
      let q = supabase.from("purchase_order_payments").select("id, purchase_order_id, amount, currency, payment_date, method, reference, notes, receipt_url, purchase_orders(po_number, suppliers(name))").order("payment_date", { ascending: false });
      if (poIds) q = q.in("purchase_order_id", poIds);
      if (assertDate(a.date_from, "date_from")) q = q.gte("payment_date", a.date_from);
      if (assertDate(a.date_to, "date_to")) q = q.lte("payment_date", a.date_to);
      const rows = must(await q.limit(clampLimit(a.limit, 50, 200)), "list payments") || [];
      return { count: rows.length, payments: rows.map(({ purchase_orders: po, ...p }) => ({ ...p, amount: Number(p.amount), po_number: po?.po_number, supplier: po?.suppliers?.name || null })) };
    },
  },

  {
    name: "register_supplier_payment",
    toolset: "payments",
    access: "sensitive",
    title: "Registrar pago a proveedor",
    description: "Record a payment made to a supplier on a purchase order. Only record payments the user confirmed were made. Returns the updated PO balance.",
    inputSchema: S.obj({ ...poRef(), ...paymentFields, reason: S.str("Why / source (shown to the approver)") }, ["amount"]),
    summarize: (a) => `Registrar pago a proveedor de ${money(a.amount, a.currency)} en OC ${a.po_number || a.purchase_order_id}${a.payment_date ? ` (${a.payment_date})` : ""}`,
    async handler(a, { supabase }) {
      const po = await loadPo(supabase, a);
      if (po.status === "cancelled") throw new ToolError(`Purchase order ${po.po_number} is cancelled.`);
      const row = paymentRow(a, po.currency);
      const created = must(await supabase.from("purchase_order_payments").insert({ purchase_order_id: po.id, ...row }).select().single(), "register payment");
      const all = must(await supabase.from("purchase_order_payments").select("amount, currency").eq("purchase_order_id", po.id), "payments") || [];
      return { ok: true, payment: created, po_number: po.po_number, supplier: po.suppliers?.name || null, ...balanceOf(await poTotal(supabase, po.id), all, po.currency) };
    },
  },

  {
    name: "delete_supplier_payment",
    toolset: "payments",
    access: "sensitive",
    destructive: true,
    title: "Eliminar pago a proveedor",
    description: "Delete a recorded supplier payment (e.g. registered by mistake).",
    inputSchema: S.obj({ payment_id: S.str("purchase_order_payments.id"), reason: S.str("Why (shown to the approver)") }, ["payment_id"]),
    summarize: (a) => `Eliminar pago a proveedor ${a.payment_id}${a.reason ? ` — ${a.reason}` : ""}`,
    async handler(a, { supabase }) {
      const p = must(await supabase.from("purchase_order_payments").select("id, purchase_order_id, amount, currency, payment_date").eq("id", a.payment_id).maybeSingle(), "load payment");
      if (!p) throw new ToolError(`No supplier payment with id ${a.payment_id}.`);
      must(await supabase.from("purchase_order_payments").delete().eq("id", p.id), "delete payment");
      const po = await loadPo(supabase, { purchase_order_id: p.purchase_order_id });
      const all = must(await supabase.from("purchase_order_payments").select("amount, currency").eq("purchase_order_id", po.id), "payments") || [];
      return { ok: true, deleted: { amount: Number(p.amount), currency: p.currency, payment_date: p.payment_date }, po_number: po.po_number, ...balanceOf(await poTotal(supabase, po.id), all, po.currency) };
    },
  },

  {
    name: "get_receivables",
    toolset: "payments",
    access: "read",
    title: "Cartera (cuentas por cobrar)",
    description: "What clients still owe: every proforma and invoice with total, paid and balance, plus totals per client and currency. Quotations never count. Optionally one client. Amounts are per currency (never added across currencies).",
    inputSchema: S.obj({ ...S.client(), include_paid: S.bool("Also list documents with no balance left"), include_hidden: S.bool("Also count documents hidden from the client (default true)") }),
    async handler(a, { supabase }) {
      let q = supabase.from("quotations").select("id, quote_number, document_type, currency, total_amount, client_name, project_name, track_id, show_to_client, created_at").in("document_type", ["proforma", "invoice"]);
      if (a.client_id || a.client_name) {
        const client = await resolveClient(supabase, a);
        const tracks = must(await supabase.from("tracks").select("id").eq("client_id", client.id), "client projects") || [];
        if (!tracks.length) return { documents: [], by_client: [] };
        q = q.in("track_id", tracks.map((t) => t.id));
      }
      if (a.include_hidden === false) q = q.neq("show_to_client", false);
      const docs = must(await q.limit(2000), "documents") || [];
      const pays = docs.length ? must(await supabase.from("quotation_payments").select("quotation_id, amount, currency").in("quotation_id", docs.map((d) => d.id)), "payments") || [] : [];
      const byDoc = groupBy(pays, "quotation_id");
      const tracks = await tracksById(supabase, docs.map((d) => d.track_id));
      const rows = docs
        .map((d) => ({ quote_number: d.quote_number, id: d.id, document_type: d.document_type, client: tracks[d.track_id]?.clients?.company_name || d.client_name, client_id: tracks[d.track_id]?.client_id || null, project: d.project_name, currency: d.currency, show_to_client: d.show_to_client !== false, created_at: d.created_at, ...balanceOf(d.total_amount, byDoc[d.id], d.currency) }))
        .filter((r) => a.include_paid || r.balance > 0.004)
        .sort((x, y) => y.balance - x.balance);
      const agg = {};
      for (const r of rows) {
        const k = `${r.client_id || r.client}|${r.currency}`;
        agg[k] = agg[k] || { client: r.client, client_id: r.client_id, currency: r.currency, total: 0, paid: 0, balance: 0, documents: 0 };
        agg[k].total = round2(agg[k].total + r.total);
        agg[k].paid = round2(agg[k].paid + r.paid);
        agg[k].balance = round2(agg[k].balance + r.balance);
        agg[k].documents++;
      }
      const totals = {};
      for (const r of rows) totals[r.currency] = round2((totals[r.currency] || 0) + r.balance);
      return { balance_by_currency: totals, by_client: Object.values(agg).sort((x, y) => y.balance - x.balance), documents: rows };
    },
  },

  {
    name: "get_payables",
    toolset: "payments",
    access: "read",
    title: "Cuentas por pagar a proveedores",
    description: "What we still owe suppliers: every purchase order (except cancelled) with total (Σ price × qty), paid and balance, plus totals per supplier and currency. Optionally one supplier or project.",
    inputSchema: S.obj({ ...S.supplier(), ...S.project(), include_paid: S.bool("Also list purchase orders with no balance left") }),
    async handler(a, { supabase }) {
      let q = supabase.from("purchase_orders").select("id, po_number, status, currency, track_id, supplier_id, created_at, suppliers(name), purchase_order_items(price, quantity), purchase_order_payments(amount, currency)").neq("status", "cancelled");
      if (a.supplier_id || a.supplier_name) q = q.eq("supplier_id", (await resolveSupplier(supabase, a)).id);
      if (a.track_id || a.project_name) q = q.eq("track_id", (await resolveProject(supabase, a)).id);
      const pos = must(await q.limit(2000), "purchase orders") || [];
      const tracks = await tracksById(supabase, pos.map((p) => p.track_id));
      const rows = pos
        .map((po) => {
          const total = round2((po.purchase_order_items || []).reduce((s, it) => s + (parseFloat(it.price) || 0) * (parseInt(it.quantity) || 1), 0));
          return { po_number: po.po_number, id: po.id, status: po.status, supplier: po.suppliers?.name || null, supplier_id: po.supplier_id, project: tracks[po.track_id]?.name || null, currency: po.currency, created_at: po.created_at, ...balanceOf(total, po.purchase_order_payments, po.currency) };
        })
        .filter((r) => a.include_paid || r.balance > 0.004)
        .sort((x, y) => y.balance - x.balance);
      const agg = {};
      for (const r of rows) {
        const k = `${r.supplier_id}|${r.currency}`;
        agg[k] = agg[k] || { supplier: r.supplier, supplier_id: r.supplier_id, currency: r.currency, total: 0, paid: 0, balance: 0, purchase_orders: 0 };
        agg[k].total = round2(agg[k].total + r.total);
        agg[k].paid = round2(agg[k].paid + r.paid);
        agg[k].balance = round2(agg[k].balance + r.balance);
        agg[k].purchase_orders++;
      }
      const totals = {};
      for (const r of rows) totals[r.currency] = round2((totals[r.currency] || 0) + r.balance);
      return { balance_by_currency: totals, by_supplier: Object.values(agg).sort((x, y) => y.balance - x.balance), purchase_orders: rows };
    },
  },
];
