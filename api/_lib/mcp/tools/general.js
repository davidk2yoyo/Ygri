// General tools: the guide, who am I, the team, global search, the daily dashboard and the
// approval queue. Always available to every token (registry.toolsFor keeps "general").
import { fuzzySearch } from "../../ai/textMatch.js";
import { readDoc, listDomainDocs } from "../docs.js";
import { ToolError, S, must, todayInOrg, addDays, clampLimit } from "../helpers.js";

const TOPICS = ["general", "tasks", "clients", "suppliers", "catalog", "projects", "shipments", "inspections", "emails", "sales", "payments", "purchasing", "production", "packing", "orders", "warranties", "cases", "documents"];

async function safeCount(query) {
  const { count, error } = await query;
  return error ? null : count;
}

export const tools = [
  {
    name: "ygri_guide",
    toolset: "general",
    access: "read",
    title: "Guía de Ygri",
    description:
      "READ THIS FIRST in every new conversation. Returns the guide to the business and the CRM: entities, how they connect, the workflows (client order → proforma → purchase orders → production → packing list → shipment → invoice/payments), rules for agents, and the list of topics. Call again with topic=<area> (e.g. sales, orders, payments) for the detailed guide of one area before working in it.",
    inputSchema: S.obj({ topic: S.enum(TOPICS, "Area to read in detail. Omit for the main guide.") }),
    async handler({ topic }) {
      if (!topic || topic === "general") {
        const guide = await readDoc("agent-guide.md");
        return { guide: guide || "Guide not found on the server (docs/mcp/agent-guide.md).", topics: await listDomainDocs() };
      }
      const doc = await readDoc(`domains/${topic}.md`);
      if (!doc) throw new ToolError(`No detailed guide for "${topic}". Available: ${(await listDomainDocs()).join(", ")}`);
      return { topic, guide: doc };
    },
  },
  {
    name: "whoami",
    toolset: "general",
    access: "read",
    title: "Quién soy",
    description: "The Ygri user this connection acts as, the token's permissions (read / write / full), today's date in the company's timezone, and what 'sensitive' means for this token.",
    inputSchema: S.obj({}),
    async handler(_a, { user, token }) {
      return {
        user: { id: user.id, name: user.fullName, email: user.email, role: user.role },
        token: { name: token?.name, scope: token?.scope, toolsets: token?.toolsets || "all" },
        today: todayInOrg(),
        timezone: "America/Bogota",
        sensitive_actions:
          token?.scope === "full"
            ? "This token runs sensitive actions (client-visible changes, money, deletes) directly. Confirm with the user before them anyway."
            : token?.scope === "write"
              ? "Sensitive actions (client-visible changes, money, deletes) are queued for the user's approval in Ygri; they return status pending_approval."
              : "Read-only token: no changes allowed.",
      };
    },
  },
  {
    name: "list_team_members",
    toolset: "general",
    access: "read",
    title: "Equipo",
    description: "The company's team members (Ygri users, excluding external inspectors) with their ids — use the names to assign tasks or @mention people.",
    inputSchema: S.obj({}),
    async handler(_a, { supabase }) {
      const rows = must(await supabase.from("profiles").select("id, full_name, role").order("full_name"), "team") || [];
      return rows.filter((r) => r.role !== "inspector").map((r) => ({ id: r.id, name: r.full_name, role: r.role }));
    },
  },
  {
    name: "search",
    toolset: "general",
    access: "read",
    title: "Búsqueda global",
    description:
      "Search everything at once by text: clients, suppliers, projects, quotations/proformas/invoices (by number, client or project), purchase orders (PO number), client orders (reference), customer cases (CON-…), warranty claims (GAR-…) and catalog products. Accent- and typo-tolerant for names. Use it when you don't know what kind of thing the user is talking about.",
    inputSchema: S.obj({ query: S.str("Text to search"), limit_per_type: S.int("Max results per type (default 5)") }, ["query"]),
    async handler({ query, limit_per_type }, { supabase }) {
      const q = (query || "").trim();
      if (!q) throw new ToolError("query is required.");
      const n = clampLimit(limit_per_type, 5, 20);
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const [clients, suppliers, tracks, quotes, pos, orders, cases, claims, catalog] = await Promise.all([
        supabase.from("clients").select("id, company_name, city, country").limit(2000),
        supabase.from("suppliers").select("id, name, city, country").limit(2000),
        supabase.from("tracks").select("id, name, status, clients(company_name)").limit(2000),
        supabase.from("quotations").select("id, quote_number, document_type, client_name, project_name, total_amount, currency, track_id").or(`quote_number.ilike.${like},client_name.ilike.${like},project_name.ilike.${like}`).limit(n),
        supabase.from("purchase_orders").select("id, po_number, status, supplier_id, suppliers(name)").ilike("po_number", like).limit(n),
        supabase.from("client_orders").select("id, reference, status, clients(company_name)").ilike("reference", like).limit(n),
        supabase.from("client_cases").select("id, case_number, subject, status, clients(company_name)").or(`case_number.ilike.${like},subject.ilike.${like}`).limit(n),
        supabase.from("warranty_claims").select("id, claim_number, status, clients(company_name)").ilike("claim_number", like).limit(n),
        supabase.from("catalog_items").select("id, item_number, description").eq("is_active", true).is("merged_into_id", null).or(`item_number.ilike.${like},description.ilike.${like}`).limit(n),
      ]);
      const trackRows = (tracks.data || []).map((t) => ({ ...t, _s: `${t.name} ${t.clients?.company_name || ""}` }));
      return {
        clients: fuzzySearch(q, clients.data || [], { key: "company_name", limit: n }).map((c) => ({ id: c.id, name: c.company_name, location: [c.city, c.country].filter(Boolean).join(", ") })),
        suppliers: fuzzySearch(q, suppliers.data || [], { key: "name", limit: n }).map((s) => ({ id: s.id, name: s.name, location: [s.city, s.country].filter(Boolean).join(", ") })),
        projects: fuzzySearch(q, trackRows, { key: "_s", limit: n }).map((t) => ({ id: t.id, name: t.name, status: t.status, client: t.clients?.company_name })),
        sales_documents: (quotes.data || []).map((d) => ({ id: d.id, number: d.quote_number, type: d.document_type, client: d.client_name, project: d.project_name, total: d.total_amount, currency: d.currency, project_id: d.track_id })),
        purchase_orders: (pos.data || []).map((p) => ({ id: p.id, number: p.po_number, status: p.status, supplier: p.suppliers?.name })),
        client_orders: (orders.data || []).map((o) => ({ id: o.id, reference: o.reference, status: o.status, client: o.clients?.company_name })),
        cases: (cases.data || []).map((c) => ({ id: c.id, number: c.case_number, subject: c.subject, status: c.status, client: c.clients?.company_name })),
        warranty_claims: (claims.data || []).map((c) => ({ id: c.id, number: c.claim_number, status: c.status, client: c.clients?.company_name })),
        catalog: (catalog.data || []).map((c) => ({ id: c.id, item_number: c.item_number, description: c.description })),
      };
    },
  },
  {
    name: "get_dashboard",
    toolset: "general",
    access: "read",
    title: "Tablero del día",
    description:
      "Today's operational picture in one call: overdue and due-today tasks, key dates in the next 7 days, client orders and customer cases waiting for the team, emails needing an answer, late production, warranty claims open, unread @mentions and actions waiting for approval. Start a daily review or 'what should I do today?' with this, then drill down with the specific tools.",
    inputSchema: S.obj({ mine_only: S.bool("Only tasks assigned to the token owner") }),
    async handler({ mine_only }, { supabase, user }) {
      const today = todayInOrg();
      const in7 = addDays(today, 7);
      let tq = supabase.from("stage_todos").select("id, title, due_date, assignee_user_id, track_stage_id").eq("is_done", false).not("due_date", "is", null).lte("due_date", today).order("due_date");
      if (mine_only) tq = tq.eq("assignee_user_id", user.id);
      const [tasks, people, milestones, orders, cases, emails, late, claims, mentions, approvals, activeProjects] = await Promise.all([
        tq.limit(200),
        supabase.from("profiles").select("id, full_name"),
        supabase.from("project_milestones").select("id, type, label, date, track_id, tracks(name)").gte("date", today).lte("date", in7).order("date").limit(50),
        supabase.from("client_orders").select("id, reference, status, source, created_at, staff_seen_at, clients(company_name)").in("status", ["submitted", "in_review", "changes_requested"]).order("created_at").limit(50),
        supabase.from("client_cases").select("id, case_number, subject, kind, status, last_message_at, clients(company_name)").neq("status", "closed").eq("last_author_type", "client").order("last_message_at").limit(50),
        supabase.from("email_threads").select("id, subject, from_name, from_email, priority, last_received_at, client_id, supplier_id").eq("needs_response", true).eq("status", "active").order("last_received_at", { ascending: false }).limit(30),
        supabase.from("purchase_order_items").select("id, description, quantity, expected_ready_date, purchase_orders(po_number, track_id, suppliers(name))").is("ready_at", null).not("expected_ready_date", "is", null).lt("expected_ready_date", today).order("expected_ready_date").limit(50),
        supabase.from("warranty_claims").select("id, claim_number, status, created_at, clients(company_name)").in("status", ["open", "sent_supplier", "answered"]).order("created_at").limit(30),
        supabase.from("message_mentions").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null),
        supabase.from("mcp_pending_actions").select("id, summary, tool, created_at").eq("user_id", user.id).eq("status", "pending").order("created_at"),
        safeCount(supabase.from("tracks").select("id", { count: "exact", head: true }).eq("status", "active")),
      ]);
      const names = Object.fromEntries((people.data || []).map((p) => [p.id, p.full_name]));
      const t = tasks.data || [];
      const section = (res, map) => (res.error ? { error: res.error.message } : (res.data || []).map(map));
      return {
        today,
        active_projects: activeProjects,
        tasks_overdue: t.filter((x) => x.due_date < today).map((x) => ({ id: x.id, title: x.title, due_date: x.due_date, assignee: names[x.assignee_user_id] || null })),
        tasks_due_today: t.filter((x) => x.due_date === today).map((x) => ({ id: x.id, title: x.title, assignee: names[x.assignee_user_id] || null })),
        key_dates_next_7_days: section(milestones, (m) => ({ id: m.id, type: m.type, label: m.label, date: m.date, project: m.tracks?.name, project_id: m.track_id })),
        client_orders_waiting: section(orders, (o) => ({ id: o.id, reference: o.reference, status: o.status, client: o.clients?.company_name, since: o.created_at, seen_by_staff: !!o.staff_seen_at })),
        cases_waiting_for_us: section(cases, (c) => ({ id: c.id, number: c.case_number, subject: c.subject, kind: c.kind, client: c.clients?.company_name, last_message_at: c.last_message_at })),
        emails_needing_response: section(emails, (e) => ({ id: e.id, subject: e.subject, from: e.from_name || e.from_email, priority: e.priority, received: e.last_received_at })),
        production_late: section(late, (i) => ({ item_id: i.id, description: i.description, qty: i.quantity, expected_ready_date: i.expected_ready_date, po: i.purchase_orders?.po_number, supplier: i.purchase_orders?.suppliers?.name, project_id: i.purchase_orders?.track_id })),
        warranty_claims_open: section(claims, (c) => ({ id: c.id, number: c.claim_number, status: c.status, client: c.clients?.company_name, since: c.created_at })),
        unread_mentions: mentions.error ? null : mentions.count,
        pending_approvals: section(approvals, (p) => ({ approval_id: p.id, summary: p.summary, tool: p.tool, since: p.created_at })),
      };
    },
  },
  {
    name: "get_approval_status",
    toolset: "general",
    access: "read",
    title: "Estado de una aprobación",
    description: "Check an action that returned status pending_approval: pending, approved/executed (with its result), rejected, failed (with the error) or expired.",
    inputSchema: S.obj({ approval_id: S.str("The approval_id returned by the queued call") }, ["approval_id"]),
    async handler({ approval_id }, { supabase }) {
      const row = must(await supabase.from("mcp_pending_actions").select("id, tool, summary, status, result, error, created_at, decided_at, executed_at, expires_at").eq("id", approval_id).maybeSingle(), "approval");
      if (!row) throw new ToolError("No approval with that id for this user.");
      return row;
    },
  },
  {
    name: "list_pending_approvals",
    toolset: "general",
    access: "read",
    title: "Acciones esperando aprobación",
    description: "Actions this user's agents queued that still wait for approval in Ygri (or recently decided ones with status=all).",
    inputSchema: S.obj({ status: S.enum(["pending", "all"], "Default pending"), limit: S.limit(20, 100) }),
    async handler({ status, limit }, { supabase, user }) {
      let q = supabase.from("mcp_pending_actions").select("id, tool, summary, reason, status, error, created_at, decided_at, token_name").eq("user_id", user.id).order("created_at", { ascending: false });
      if ((status || "pending") === "pending") q = q.eq("status", "pending");
      return must(await q.limit(clampLimit(limit, 20, 100)), "approvals") || [];
    },
  },
];
