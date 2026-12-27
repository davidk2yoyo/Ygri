// Warranties (warranty_claims + warranty_claim_items + warranty_rules). Mirrors
// src/pages/WarrantiesPage.jsx, src/components/warranty/WarrantyRulesPanel.jsx and src/lib/warranty.js
// (pure — imported directly so the coverage verdict is the same one staff and the portal see).
// The portal shows the client: the claim, its status, supplier_review_date, items with
// supplier_answer and resolution, and the client's rules. It does NOT show staff_notes or
// supplier_question — those are internal.
import { ToolError, S, must, isUuid, clampLimit, resolveClient, resolveProject, todayInOrg, assertDate } from "../helpers.js";
import { evaluateItem, ruleLabel, CLAIM_STATUS, RESOLUTION_LABEL } from "../../../../src/lib/warranty.js";

const STATUSES = Object.keys(CLAIM_STATUS); // open, sent_supplier, answered, resolved, rejected
const RESOLUTIONS = Object.keys(RESOLUTION_LABEL); // replace, credit, repair, rejected
const RULE_KINDS = ["months", "hours", "defects"];
const actorOf = (ctx) => ctx.user.email || "staff"; // the UI stores the staff e-mail as created_by_name

const claimRef = { claim_id: S.str("Claim id (uuid)"), claim_number: S.str("Claim number, e.g. GAR-0007") };

async function loadClaim(supabase, { claim_id, claim_number }) {
  const sel = "*, clients(company_name), tracks(name), warranty_claim_items(*)";
  let row;
  if (claim_id && isUuid(claim_id)) row = must(await supabase.from("warranty_claims").select(sel).eq("id", claim_id).maybeSingle(), "load claim");
  else {
    const n = (claim_number || claim_id || "").trim().toUpperCase();
    if (!n) throw new ToolError("Pass claim_id or claim_number (GAR-…).");
    row = must(await supabase.from("warranty_claims").select(sel).eq("claim_number", n).maybeSingle(), "load claim");
  }
  if (!row) throw new ToolError(`Warranty claim not found (${claim_id || claim_number}). Use list_warranty_claims.`);
  return row;
}

const fmtDate = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d || null);

function itemOut(i, rules) {
  const v = evaluateItem(i, rules);
  return {
    id: i.id, product_name: i.product_name, brand: i.brand, supplier_name: i.supplier_name, supplier_order_ref: i.supplier_order_ref,
    supplier_model: i.supplier_model, client_model: i.client_model, problem: i.problem, qty: i.qty, received_at: i.received_at,
    complaint_date: i.complaint_date, media: i.media, supplier_question: i.supplier_question, supplier_answer: i.supplier_answer,
    resolution: i.resolution, coverage: { state: v.state, rule: v.rule ? ruleLabel(v.rule) : null, until: fmtDate(v.until), note: v.note },
  };
}

const itemFields = {
  product_name: S.str("Product"),
  brand: S.str("Brand"),
  supplier_name: S.str("Supplier name"),
  supplier_order_ref: S.str("Supplier order reference"),
  supplier_model: S.str("Supplier model/ref"),
  client_model: S.str("Client model/ref"),
  problem: S.str("Problem described"),
  qty: S.int("Units affected (default 1)"),
  received_at: S.date("When the client received the goods"),
  complaint_date: S.date("Complaint date (default today)"),
};

export const tools = [
  {
    name: "list_warranty_claims",
    toolset: "warranties",
    access: "read",
    title: "Listar reclamos de garantía",
    description:
      "List warranty claims (GAR-…), newest first. Statuses: open (received, to review), sent_supplier (asked the supplier), answered (supplier answered), resolved, rejected. status 'active' = open + sent_supplier + answered. Filter by client/project. Then get_warranty_claim.",
    inputSchema: S.obj({ ...S.client(), ...S.project(), status: S.enum([...STATUSES, "active"], "Status filter"), limit: S.limit(30, 200) }),
    async handler(args, { supabase }) {
      let q = supabase.from("warranty_claims").select("id, claim_number, status, client_id, track_id, created_by_type, created_by_name, supplier_review_date, created_at, updated_at, clients(company_name), tracks(name), warranty_claim_items(count)").order("created_at", { ascending: false }).limit(clampLimit(args.limit, 30, 200));
      if (args.client_id || args.client_name) q = q.eq("client_id", (await resolveClient(supabase, args)).id);
      if (args.track_id || args.project_name) q = q.eq("track_id", (await resolveProject(supabase, args)).id);
      if (args.status === "active") q = q.in("status", ["open", "sent_supplier", "answered"]);
      else if (args.status) q = q.eq("status", args.status);
      const rows = must(await q, "list claims") || [];
      return {
        count: rows.length,
        claims: rows.map((c) => ({ id: c.id, claim_number: c.claim_number, client: c.clients?.company_name, project: c.tracks?.name || null, status: c.status, status_label: CLAIM_STATUS[c.status]?.label, items: c.warranty_claim_items?.[0]?.count ?? null, created_by: `${c.created_by_type}: ${c.created_by_name || ""}`, supplier_review_date: c.supplier_review_date, created_at: c.created_at })),
      };
    },
  },
  {
    name: "get_warranty_claim",
    toolset: "warranties",
    access: "read",
    title: "Ver reclamo de garantía",
    description: "One warranty claim with its items (problem, dates, photos/videos in media, supplier question/answer, resolution) and, per item, the coverage verdict from the client's warranty rules (in = covered, out = expired, defects = factory defects only, unknown = no rule or missing reception date).",
    inputSchema: S.obj(claimRef),
    async handler(args, { supabase }) {
      const c = await loadClaim(supabase, args);
      const rules = must(await supabase.from("warranty_rules").select("*").eq("client_id", c.client_id).order("sort_order"), "rules") || [];
      const items = (c.warranty_claim_items || []).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      return {
        claim: { id: c.id, claim_number: c.claim_number, client: c.clients?.company_name, client_id: c.client_id, project: c.tracks?.name || null, track_id: c.track_id, status: c.status, status_label: CLAIM_STATUS[c.status]?.label, client_notes: c.client_notes, staff_notes: c.staff_notes, supplier_review_date: c.supplier_review_date, created_by: `${c.created_by_type}: ${c.created_by_name || ""}`, created_at: c.created_at },
        items: items.map((i) => itemOut(i, rules)),
        rules_count: rules.length,
      };
    },
  },
  {
    name: "create_warranty_claim",
    toolset: "warranties",
    access: "sensitive",
    title: "Crear reclamo de garantía",
    description: "Open a warranty claim on behalf of a client (created_by_type staff), optionally with items. The client sees it in their portal. Returns the GAR-… number.",
    inputSchema: S.obj({ ...S.client(), ...S.project(), items: S.arr(S.obj(itemFields), "Claimed products (optional; can be added later with update_warranty_claim)") }),
    summarize: (a) => `Crear reclamo de garantía para ${a.client_name || a.client_id} (${a.items?.length || 0} ítems)`,
    async handler(args, ctx) {
      const { supabase } = ctx;
      const client = await resolveClient(supabase, args);
      let trackId = null;
      if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        if (p.client_id !== client.id) throw new ToolError("That project belongs to another client.");
        trackId = p.id;
      }
      const claim = must(await supabase.from("warranty_claims").insert({ client_id: client.id, track_id: trackId, created_by_type: "staff", created_by_name: actorOf(ctx) }).select("id, claim_number").single(), "create claim");
      if (args.items?.length) must(await supabase.from("warranty_claim_items").insert(args.items.map((i, n) => itemRow(i, claim.id, n + 1))), "insert items");
      return { ok: true, claim_id: claim.id, claim_number: claim.claim_number, items: args.items?.length || 0 };
    },
  },
  {
    name: "update_warranty_internal",
    toolset: "warranties",
    access: "write",
    title: "Notas internas de garantía",
    description: "Internal-only changes the client does not see: the claim's staff_notes and, per item, the question we ask the supplier (supplier_question).",
    inputSchema: S.obj({ ...claimRef, staff_notes: S.str("Internal notes (replaces the current text)"), items: S.arr(S.obj({ item_id: S.str("Item id"), supplier_question: S.str("Question for the supplier") }, ["item_id"]), "Per-item supplier questions") }),
    async handler(args, { supabase }) {
      const c = await loadClaim(supabase, args);
      if (args.staff_notes !== undefined) must(await supabase.from("warranty_claims").update({ staff_notes: args.staff_notes || null, updated_at: new Date().toISOString() }).eq("id", c.id), "save notes");
      for (const it of args.items || []) {
        if (!c.warranty_claim_items.some((i) => i.id === it.item_id)) throw new ToolError(`Item ${it.item_id} is not in claim ${c.claim_number}.`);
        must(await supabase.from("warranty_claim_items").update({ supplier_question: it.supplier_question || null }).eq("id", it.item_id), "save question");
      }
      return { ok: true, claim_number: c.claim_number };
    },
  },
  {
    name: "update_warranty_claim",
    toolset: "warranties",
    access: "sensitive",
    title: "Actualizar reclamo de garantía",
    description:
      `Update a claim as staff does in Ygri: status (${STATUSES.join(", ")}), supplier_review_date, staff_notes, edit items (supplier_answer, resolution ${RESOLUTIONS.join("/")}, any item field), add items, remove items. The client sees status, review date, items, supplier answers and resolutions. Typical flow: open → sent_supplier (questions sent) → answered (record supplier_answer per item) → resolved/rejected (set resolution per item).`,
    inputSchema: S.obj({
      ...claimRef,
      status: S.enum(STATUSES, "New status"),
      supplier_review_date: S.date("Date the supplier will review / reviewed"),
      staff_notes: S.str("Internal notes"),
      items: S.arr(S.obj({ item_id: S.str("Item id"), ...itemFields, supplier_question: S.str("Question for the supplier (internal)"), supplier_answer: S.str("Supplier's answer (client sees it)"), resolution: S.enum(RESOLUTIONS, "replace | credit | repair | rejected") }, ["item_id"]), "Changes to existing items"),
      add_items: S.arr(S.obj(itemFields), "New items"),
      remove_item_ids: S.arr({ type: "string" }, "Items to delete"),
    }),
    summarize: (a) => `Actualizar garantía ${a.claim_number || a.claim_id}${a.status ? ` → ${a.status}` : ""}`,
    async handler(args, { supabase }) {
      const c = await loadClaim(supabase, args);
      assertDate(args.supplier_review_date, "supplier_review_date");
      const patch = { updated_at: new Date().toISOString() };
      if (args.status) patch.status = args.status;
      if (args.supplier_review_date !== undefined) patch.supplier_review_date = args.supplier_review_date || null;
      if (args.staff_notes !== undefined) patch.staff_notes = args.staff_notes || null;
      must(await supabase.from("warranty_claims").update(patch).eq("id", c.id), "update claim");
      const ids = new Set(c.warranty_claim_items.map((i) => i.id));
      for (const it of args.items || []) {
        if (!ids.has(it.item_id)) throw new ToolError(`Item ${it.item_id} is not in claim ${c.claim_number}.`);
        const { item_id, ...f } = it;
        for (const d of ["received_at", "complaint_date"]) assertDate(f[d], d);
        const up = {};
        for (const [k, v] of Object.entries(f)) up[k] = k === "qty" ? Math.max(1, parseInt(v, 10) || 1) : v === "" ? null : v;
        if (Object.keys(up).length) must(await supabase.from("warranty_claim_items").update(up).eq("id", item_id), "update item");
      }
      if (args.remove_item_ids?.length) must(await supabase.from("warranty_claim_items").delete().eq("claim_id", c.id).in("id", args.remove_item_ids), "remove items");
      if (args.add_items?.length) {
        const maxSort = Math.max(0, ...c.warranty_claim_items.map((i) => i.sort_order || 0));
        must(await supabase.from("warranty_claim_items").insert(args.add_items.map((i, n) => itemRow(i, c.id, maxSort + n + 1))), "add items");
      }
      return { ok: true, claim_number: c.claim_number, status: args.status || c.status };
    },
  },
  {
    name: "delete_warranty_claim",
    toolset: "warranties",
    access: "sensitive",
    destructive: true,
    title: "Borrar reclamo de garantía",
    description: "Delete a warranty claim and its items (cannot be undone).",
    inputSchema: S.obj(claimRef),
    summarize: (a) => `BORRAR reclamo ${a.claim_number || a.claim_id}`,
    async handler(args, { supabase }) {
      const c = await loadClaim(supabase, args);
      must(await supabase.from("warranty_claims").delete().eq("id", c.id), "delete claim");
      return { ok: true, deleted: c.claim_number };
    },
  },
  {
    name: "list_warranty_rules",
    toolset: "warranties",
    access: "read",
    title: "Reglas de garantía del cliente",
    description: "The warranty rules of one client (per brand and/or product keywords): months of coverage, report-within-hours, or factory-defects-only. The most specific rule wins (brand+product > product > brand > general). Use check_warranty_coverage to evaluate a product.",
    inputSchema: S.obj(S.client()),
    async handler(args, { supabase }) {
      const client = await resolveClient(supabase, args);
      const rules = must(await supabase.from("warranty_rules").select("id, brand, product_match, kind, months, report_hours, requires_label, notes, sort_order").eq("client_id", client.id).order("sort_order").order("created_at"), "rules") || [];
      return { client: client.company_name, count: rules.length, rules: rules.map((r) => ({ ...r, label: ruleLabel(r) })) };
    },
  },
  {
    name: "check_warranty_coverage",
    toolset: "warranties",
    access: "read",
    title: "¿Está en garantía?",
    description: "Evaluate whether a product a client reports is still under warranty, using that client's rules (same verdict the portal shows). Needs the brand and/or product name and the date the client received it.",
    inputSchema: S.obj({ ...S.client(), product_name: S.str("Product name"), brand: S.str("Brand"), received_at: S.date("Date received"), complaint_date: S.date("Complaint date (default today)") }),
    async handler(args, { supabase }) {
      const client = await resolveClient(supabase, args);
      const rules = must(await supabase.from("warranty_rules").select("*").eq("client_id", client.id), "rules") || [];
      const v = evaluateItem({ product_name: args.product_name, brand: args.brand, received_at: args.received_at, complaint_date: args.complaint_date || todayInOrg() }, rules);
      return { state: v.state, rule: v.rule ? { label: ruleLabel(v.rule), brand: v.rule.brand, product_match: v.rule.product_match, notes: v.rule.notes } : null, until: fmtDate(v.until), note: v.note };
    },
  },
  {
    name: "save_warranty_rule",
    toolset: "warranties",
    access: "sensitive",
    title: "Crear/editar regla de garantía",
    description: "Create (no rule_id) or edit a client's warranty rule. kind months → months required; hours → report_hours required; defects → factory defects only. product_match = comma-separated keywords. A rule with no brand and no product applies to everything. The client sees its rules in the portal.",
    inputSchema: S.obj({ ...S.client(), rule_id: S.str("Rule id to edit (omit to create)"), brand: S.str("Brand (optional)"), product_match: S.str("Comma-separated product keywords (optional)"), kind: S.enum(RULE_KINDS, "months | hours | defects"), months: S.int("Months of coverage (kind months)"), report_hours: S.int("Hours to report after reception (kind hours)"), requires_label: S.bool("The product label is required"), notes: S.str("Notes") }, ["kind"]),
    summarize: (a) => `${a.rule_id ? "Editar" : "Crear"} regla de garantía ${a.brand || ""} ${a.product_match || ""} (${a.kind}) para ${a.client_name || a.client_id}`,
    async handler(args, { supabase }) {
      const client = await resolveClient(supabase, args);
      if (args.kind === "months" && !(args.months > 0)) throw new ToolError("kind 'months' needs months > 0.");
      if (args.kind === "hours" && !(args.report_hours > 0)) throw new ToolError("kind 'hours' needs report_hours > 0.");
      const row = {
        client_id: client.id, brand: args.brand?.trim() || null, product_match: args.product_match?.trim() || null, kind: args.kind,
        months: args.kind === "months" ? Number(args.months) || 0 : null, report_hours: args.kind === "hours" ? Number(args.report_hours) || 0 : null,
        requires_label: !!args.requires_label, notes: args.notes?.trim() || null,
      };
      if (args.rule_id) {
        const r = must(await supabase.from("warranty_rules").update(row).eq("id", args.rule_id).eq("client_id", client.id).select("id"), "update rule");
        if (!r?.length) throw new ToolError("Rule not found for that client.");
        return { ok: true, rule_id: args.rule_id, label: ruleLabel(row) };
      }
      const { count } = await supabase.from("warranty_rules").select("id", { count: "exact", head: true }).eq("client_id", client.id);
      const created = must(await supabase.from("warranty_rules").insert({ ...row, sort_order: count || 0 }).select("id").single(), "create rule");
      return { ok: true, rule_id: created.id, label: ruleLabel(row), ...(row.brand || row.product_match ? {} : { warning: "This rule has no brand and no product: it applies to EVERYTHING of this client." }) };
    },
  },
  {
    name: "delete_warranty_rule",
    toolset: "warranties",
    access: "sensitive",
    destructive: true,
    title: "Borrar regla de garantía",
    description: "Delete one warranty rule of a client.",
    inputSchema: S.obj({ rule_id: S.str("Rule id (from list_warranty_rules)") }, ["rule_id"]),
    summarize: (a) => `BORRAR regla de garantía ${a.rule_id}`,
    async handler(args, { supabase }) {
      const r = must(await supabase.from("warranty_rules").delete().eq("id", args.rule_id).select("id"), "delete rule");
      if (!r?.length) throw new ToolError("Rule not found.");
      return { ok: true };
    },
  },
];

function itemRow(i, claimId, sortOrder) {
  for (const d of ["received_at", "complaint_date"]) assertDate(i[d], d);
  return {
    claim_id: claimId, sort_order: sortOrder, product_name: i.product_name || null, brand: i.brand || null, supplier_name: i.supplier_name || null,
    supplier_order_ref: i.supplier_order_ref || null, supplier_model: i.supplier_model || null, client_model: i.client_model || null,
    problem: i.problem || null, qty: Math.max(1, parseInt(i.qty, 10) || 1), received_at: i.received_at || null,
    complaint_date: i.complaint_date || todayInOrg(), media: [],
  };
}
