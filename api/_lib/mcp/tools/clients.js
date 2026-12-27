import { fuzzySearch } from "../../ai/textMatch.js";
import { ToolError, must, patchFrom, clampLimit, resolveClient, round2, S } from "../helpers.js";
import { ROLES, ALL_KEYS, normalizePerms } from "../../../../src/portal/permissions.js";

// Clients (toolset "clients"). Writes mirror src/pages/ClientsPage.jsx (raw insert/update on
// `clients`, no RPC); portal users go through the same admin_* RPCs as
// src/components/PortalUsersPanel.jsx; the balance rule mirrors the client portal
// (client_portal_get_orders, 2026-11-06_supabase-client-balance.sql) and InvoicesPage:
// only proformas and invoices are receivable; balance = total_amount − Σ quotation_payments.

// Every column ClientsPage edits (EMPTY_CLIENT) + state (2026-06-22 location migration).
const CLIENT_FIELDS = ["company_name", "contact_person", "email", "phone", "address", "city", "state", "country", "rut_nit", "website", "logo_url", "tags"];

const clientFieldSchema = {
  company_name: S.str("Company name (required on create)"),
  contact_person: S.str("Main contact person"),
  email: S.str("Email"),
  phone: S.str("Phone / WhatsApp"),
  address: S.str("Street address"),
  city: S.str("City"),
  state: S.str("State / department"),
  country: S.str("Country (English name, e.g. Colombia)"),
  rut_nit: S.str("Tax id (NIT / RUT) — printed on invoices and customs documents"),
  website: S.str("Website"),
  logo_url: S.str("Public URL of the client's logo image"),
  tags: S.arr({ type: "string" }, "Industry tags, e.g. ['retail','ferretería']. Replaces the whole list."),
};

const compactClient = (c) => ({
  id: c.id,
  company_name: c.company_name,
  contact_person: c.contact_person || null,
  email: c.email || null,
  phone: c.phone || null,
  location: [c.city, c.state, c.country].filter(Boolean).join(", ") || null,
  rut_nit: c.rut_nit || null,
  tags: c.tags || [],
});

// Receivables per client, grouped by currency. Mirrors the portal's paid_total rule.
async function computeBalance(supabase, clientId) {
  const tracks = must(await supabase.from("tracks").select("id, name").eq("client_id", clientId), "load projects") || [];
  if (!tracks.length) return { by_currency: [], documents: [] };
  const trackName = Object.fromEntries(tracks.map((t) => [t.id, t.name]));
  const docs = must(
    await supabase
      .from("quotations")
      .select("id, quote_number, document_type, currency, total_amount, show_to_client, track_id, created_at")
      .in("track_id", tracks.map((t) => t.id))
      .in("document_type", ["proforma", "invoice"])
      .order("created_at", { ascending: false }),
    "load documents"
  ) || [];
  const ids = docs.map((d) => d.id);
  const payments = ids.length ? must(await supabase.from("quotation_payments").select("quotation_id, amount").in("quotation_id", ids), "load payments") || [] : [];
  const paidBy = {};
  for (const p of payments) paidBy[p.quotation_id] = (paidBy[p.quotation_id] || 0) + (Number(p.amount) || 0);

  const documents = docs.map((d) => {
    const total = Number(d.total_amount) || 0;
    const paid = paidBy[d.id] || 0;
    return {
      quotation_id: d.id,
      number: d.quote_number,
      document_type: d.document_type,
      project: trackName[d.track_id] || null,
      track_id: d.track_id,
      currency: d.currency,
      total: round2(total),
      paid: round2(paid),
      balance: round2(total - paid),
      visible_to_client: d.show_to_client !== false,
    };
  });
  const sums = {};
  for (const d of documents) {
    const s = (sums[d.currency] ||= { currency: d.currency, invoiced: 0, paid: 0, balance: 0, open_documents: 0 });
    s.invoiced += d.total;
    s.paid += d.paid;
    s.balance += d.balance;
    if (d.balance > 0.004) s.open_documents += 1;
  }
  const by_currency = Object.values(sums).map((s) => ({ ...s, invoiced: round2(s.invoiced), paid: round2(s.paid), balance: round2(s.balance) }));
  return { by_currency, documents };
}

async function findDuplicates(supabase, name) {
  if (!name) return [];
  const rows = must(await supabase.from("clients").select("id, company_name").limit(2000), "search duplicates") || [];
  return fuzzySearch(name, rows, { key: "company_name", limit: 5 }).map((c) => ({ id: c.id, company_name: c.company_name }));
}

export const tools = [
  {
    name: "search_clients",
    toolset: "clients",
    access: "read",
    title: "Buscar clientes",
    description:
      "Find clients by company name (accent- and typo-tolerant), contact person, email, city, country, tax id (NIT) or tag. Returns client ids — a client id is NOT a project id (projects are 'tracks'). Call get_client next for projects, documents and balance. Always search before create_client.",
    inputSchema: S.obj({ query: S.str("Name, contact, email, city, NIT or tag"), limit: S.limit(10, 50) }, ["query"]),
    handler: async ({ query, limit }, { supabase }) => {
      const rows = must(await supabase.from("clients").select("id, company_name, contact_person, email, phone, city, state, country, rut_nit, tags").limit(2000), "search clients") || [];
      const cap = clampLimit(limit, 10, 50);
      const byName = fuzzySearch(query, rows, { key: "company_name", limit: cap });
      const q = query.toLowerCase().trim();
      const byOther = rows.filter((c) =>
        [c.contact_person, c.email, c.city, c.country, c.rut_nit, c.phone].some((f) => f?.toLowerCase().includes(q)) ||
        (c.tags || []).some((t) => t.toLowerCase().includes(q))
      );
      const seen = new Set();
      const results = [...byName, ...byOther].filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).slice(0, cap);
      return { count: results.length, clients: results.map(compactClient) };
    },
  },
  {
    name: "list_clients",
    toolset: "clients",
    access: "read",
    title: "Listar clientes",
    description: "List clients alphabetically, optionally filtered by country, city or tag, with paging (offset). Use search_clients to find a specific one by name.",
    inputSchema: S.obj({ country: S.str("Exact country"), city: S.str("City (partial)"), tag: S.str("Tag the client must have"), limit: S.limit(50, 200), offset: S.int("Rows to skip (paging)", { minimum: 0 }) }),
    handler: async ({ country, city, tag, limit, offset = 0 }, { supabase }) => {
      const cap = clampLimit(limit, 50, 200);
      let q = supabase.from("clients").select("id, company_name, contact_person, email, phone, city, state, country, rut_nit, tags", { count: "exact" }).order("company_name");
      if (country) q = q.ilike("country", country);
      if (city) q = q.ilike("city", `%${city}%`);
      if (tag) q = q.contains("tags", [tag]);
      const { data, error, count } = await q.range(offset, offset + cap - 1);
      if (error) throw new ToolError(`Database error (list clients): ${error.message}`);
      return { total: count ?? null, offset, returned: data.length, clients: data.map(compactClient) };
    },
  },
  {
    name: "get_client",
    toolset: "clients",
    access: "read",
    title: "Ficha del cliente",
    description:
      "Full client sheet: all fields, projects (track ids + status), proformas/invoices with total/paid/balance, balance per currency, open client orders, open customer cases, open warranty claims, portal users and recent email threads. Pass client_id or client_name.",
    inputSchema: S.obj({ ...S.client() }),
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args, "*");
      const [tracks, quotations, orders, cases, claims, emails, portalUsers, balance] = await Promise.all([
        supabase.from("tracks").select("id, name, status, show_to_client, created_at").eq("client_id", c.id).order("created_at", { ascending: false }),
        supabase.from("quotations").select("id, quote_number, document_type, currency, total_amount, created_at, track_id, tracks!inner(client_id)").eq("tracks.client_id", c.id).eq("document_type", "quotation").order("created_at", { ascending: false }).limit(10),
        supabase.from("client_orders").select("id, reference, status, source, order_date, track_id, created_at").eq("client_id", c.id).neq("status", "closed").order("created_at", { ascending: false }).limit(20),
        supabase.from("client_cases").select("id, case_number, kind, subject, status, last_author_type, last_message_at").eq("client_id", c.id).neq("status", "closed").order("last_message_at", { ascending: false }).limit(20),
        supabase.from("warranty_claims").select("id, claim_number, status, created_at").eq("client_id", c.id).not("status", "in", "(resolved,rejected)").order("created_at", { ascending: false }).limit(20),
        supabase.from("email_threads").select("id, subject, needs_response, priority, last_received_at").eq("client_id", c.id).order("last_received_at", { ascending: false }).limit(5),
        supabase.rpc("admin_list_client_portal_users", { p_client_id: c.id }),
        computeBalance(supabase, c.id),
      ]);
      return {
        client: {
          id: c.id,
          company_name: c.company_name,
          contact_person: c.contact_person || null,
          email: c.email || null,
          phone: c.phone || null,
          address: c.address || null,
          city: c.city || null,
          state: c.state || null,
          country: c.country || null,
          rut_nit: c.rut_nit || null,
          website: c.website || null,
          logo_url: c.logo_url || null,
          tags: c.tags || [],
          last_email_at: c.last_email_at || null,
        },
        projects: (tracks.data || []).map((t) => ({ track_id: t.id, name: t.name, status: t.status, visible_to_client: !!t.show_to_client })),
        recent_quotations: (quotations.data || []).map((q) => ({ quotation_id: q.id, number: q.quote_number, currency: q.currency, total: round2(q.total_amount), track_id: q.track_id, created_at: q.created_at })),
        receivables: balance,
        open_orders: orders.data || [],
        open_cases: cases.data || [],
        open_warranty_claims: claims.data || [],
        portal_users: (portalUsers.data || []).map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: u.active, last_login: u.last_login })),
        recent_email_threads: emails.data || [],
      };
    },
  },
  {
    name: "get_client_balance",
    toolset: "clients",
    access: "read",
    title: "Saldo del cliente (cartera)",
    description:
      "What a client owes: every proforma and invoice of the client's projects with total, paid (sum of registered payments) and balance, plus totals per currency. Quotations are not receivable and are excluded. Pass only_open=true to list just documents with a pending balance.",
    inputSchema: S.obj({ ...S.client(), only_open: S.bool("Only documents with balance > 0") }),
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args);
      const b = await computeBalance(supabase, c.id);
      return { client_id: c.id, company_name: c.company_name, by_currency: b.by_currency, documents: args.only_open ? b.documents.filter((d) => d.balance > 0.004) : b.documents };
    },
  },
  {
    name: "create_client",
    toolset: "clients",
    access: "write",
    title: "Crear cliente",
    description:
      "Create a new client (company). Call search_clients first: if a likely duplicate exists the client is still created but the result lists possible_duplicates — tell the user. Returns client_id; create a project for it with create_project.",
    inputSchema: S.obj(clientFieldSchema, ["company_name"]),
    summarize: (a) => `Crear cliente ${a.company_name}`,
    handler: async (args, { supabase }) => {
      const company = (args.company_name || "").trim();
      if (!company) throw new ToolError("company_name is required.");
      const duplicates = await findDuplicates(supabase, company);
      const payload = { ...patchFrom(args, CLIENT_FIELDS), company_name: company };
      const data = must(await supabase.from("clients").insert(payload).select("id, company_name").single(), "create client");
      return { client_id: data.id, company_name: data.company_name, ...(duplicates.length ? { possible_duplicates: duplicates } : {}) };
    },
  },
  {
    name: "update_client",
    toolset: "clients",
    access: "write",
    title: "Actualizar cliente",
    description:
      "Update a client's fields. Send only the fields that change; send null to clear a field. tags replaces the whole list (read it first with get_client to add one). Returns the changed fields before/after.",
    inputSchema: S.obj({ ...S.client(), ...clientFieldSchema }),
    summarize: (a) => `Actualizar cliente ${a.client_name || a.client_id}`,
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args, "*");
      const patch = patchFrom(args, CLIENT_FIELDS);
      if (patch.company_name === "" || patch.company_name === null) throw new ToolError("company_name cannot be empty.");
      if (!Object.keys(patch).length) throw new ToolError("No fields to update were provided.");
      must(await supabase.from("clients").update(patch).eq("id", c.id).select("id").single(), "update client");
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, c[k] ?? null]));
      return { client_id: c.id, company_name: patch.company_name || c.company_name, before, after: patch };
    },
  },
  {
    name: "delete_client",
    toolset: "clients",
    access: "sensitive",
    destructive: true,
    title: "Eliminar cliente",
    description:
      "Permanently delete a client, as the Delete button in Clients does. Fails if the client still has projects or other linked records. Only when the user explicitly asks; there is no undo.",
    inputSchema: S.obj({ ...S.client() }),
    summarize: (a) => `Eliminar cliente ${a.client_name || a.client_id}`,
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args);
      const { error } = await supabase.from("clients").delete().eq("id", c.id);
      if (error) throw new ToolError(`Could not delete ${c.company_name}: ${error.message}. It probably still has projects or documents linked.`);
      return { deleted: true, client_id: c.id, company_name: c.company_name };
    },
  },
  {
    name: "list_client_portal_users",
    toolset: "clients",
    access: "read",
    title: "Usuarios del portal del cliente",
    description: "The client's portal logins (/clientes): email, name, role, permissions, active flag and last login. Roles: admin, comercial, bodega, disenos, finanzas, custom.",
    inputSchema: S.obj({ ...S.client() }),
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args);
      const rows = must(await supabase.rpc("admin_list_client_portal_users", { p_client_id: c.id }), "list portal users") || [];
      return {
        client_id: c.id,
        company_name: c.company_name,
        roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, v.desc])),
        users: rows.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, permissions: u.permissions, active: u.active, last_login: u.last_login })),
      };
    },
  },
  {
    name: "save_client_portal_user",
    toolset: "clients",
    access: "sensitive",
    title: "Crear/editar usuario del portal",
    description:
      `Create (omit portal_user_id) or edit a client's portal login. The role sets the permissions preset (admin/comercial: everything incl. prices; bodega, disenos: no prices; finanzas: prices, orders, shipments, documents). Use role 'custom' with permissions to pick modules one by one; keys: ${ALL_KEYS.join(", ")}. A password (min 8 chars) is required on create; on edit only send it to change it (that logs the user out). Tell the user the password you set — Ygri never shows it again.`,
    inputSchema: S.obj(
      {
        ...S.client(),
        portal_user_id: S.str("Existing portal user id to edit; omit to create"),
        email: S.str("Login email (required)"),
        password: S.str("Password, min 8 characters (required on create)"),
        name: S.str("Person's name, e.g. 'Juan Pérez (bodega)'"),
        role: S.enum(Object.keys(ROLES), "Permission preset (default admin on create)"),
        permissions: { type: "object", description: "Only with role custom: { key: true|false }", additionalProperties: { type: "boolean" } },
        active: S.bool("false blocks the login without deleting it"),
      },
      ["email"]
    ),
    summarize: (a) => `${a.portal_user_id ? "Editar" : "Crear"} usuario del portal ${a.email} (${a.client_name || a.client_id})`,
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args);
      let existing = null;
      if (args.portal_user_id) {
        const rows = must(await supabase.rpc("admin_list_client_portal_users", { p_client_id: c.id }), "list portal users") || [];
        existing = rows.find((u) => u.id === args.portal_user_id);
        if (!existing) throw new ToolError("That portal user does not belong to this client. Use list_client_portal_users.");
      } else if (!args.password || args.password.length < 8) {
        throw new ToolError("A password of at least 8 characters is required to create a portal user.");
      }
      const role = args.role || existing?.role || "admin";
      const perms = role === "custom" ? normalizePerms(args.permissions || existing?.permissions || ROLES.custom.perms) : normalizePerms(ROLES[role].perms);
      const id = must(
        await supabase.rpc("admin_save_client_portal_user", {
          p_client_id: c.id,
          p_user_id: existing?.id || null,
          p_email: args.email.trim(),
          p_password: args.password || null,
          p_name: args.name !== undefined ? (args.name || "").trim() || null : existing?.name || null,
          p_role: role,
          p_permissions: perms,
          p_active: args.active !== undefined ? !!args.active : existing ? existing.active : true,
        }),
        "save portal user"
      );
      return { portal_user_id: id, client: c.company_name, email: args.email.trim().toLowerCase(), role, permissions: perms, created: !existing };
    },
  },
  {
    name: "delete_client_portal_user",
    toolset: "clients",
    access: "sensitive",
    destructive: true,
    title: "Eliminar usuario del portal",
    description: "Delete a client's portal login permanently. To only block access, use save_client_portal_user with active=false instead.",
    inputSchema: S.obj({ ...S.client(), portal_user_id: S.str("Portal user id (from list_client_portal_users)") }, ["portal_user_id"]),
    summarize: (a) => `Eliminar usuario del portal ${a.portal_user_id}`,
    handler: async (args, { supabase }) => {
      const c = await resolveClient(supabase, args);
      const rows = must(await supabase.rpc("admin_list_client_portal_users", { p_client_id: c.id }), "list portal users") || [];
      const u = rows.find((r) => r.id === args.portal_user_id);
      if (!u) throw new ToolError("That portal user does not belong to this client. Use list_client_portal_users.");
      must(await supabase.rpc("admin_delete_client_portal_user", { p_user_id: u.id }), "delete portal user");
      return { deleted: true, email: u.email, client: c.company_name };
    },
  },
];
