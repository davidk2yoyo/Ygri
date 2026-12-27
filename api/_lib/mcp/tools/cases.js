// Customer attention (client_cases + client_case_messages): conversations with a client —
// technical queries, datasheets, design approvals, questions, comments — opened by the client in
// the portal or logged by staff (phone, WhatsApp, e-mail, meeting). Mirrors
// src/components/cases/CasesBoard.jsx and src/lib/cases.js.
// A case with visible_to_client = true and its non-internal messages are visible in the portal.
import { ToolError, S, must, isUuid, clampLimit, resolveClient, resolveProject } from "../helpers.js";

const KINDS = ["technical", "datasheet", "design", "question", "comment"];
const STATUSES = ["open", "answered", "closed"];
const CHANNELS = ["portal", "phone", "whatsapp", "email", "meeting"];
const APPROVALS = ["pending", "approved", "changes"];

// The UI signs staff messages with the user's full name (metadata) or the e-mail's local part.
const staffName = (ctx) => ctx.user.fullName || (ctx.user.email || "Ygri").split("@")[0];

const caseRef = { case_id: S.str("Case id (uuid)"), case_number: S.str("Case number, e.g. CON-0012") };

async function loadCase(supabase, { case_id, case_number }) {
  const sel = "*, clients(company_name), tracks(name)";
  let row;
  if (case_id && isUuid(case_id)) row = must(await supabase.from("client_cases").select(sel).eq("id", case_id).maybeSingle(), "load case");
  else {
    const n = (case_number || case_id || "").trim().toUpperCase();
    if (!n) throw new ToolError("Pass case_id or case_number (CON-…).");
    row = must(await supabase.from("client_cases").select(sel).eq("case_number", n).maybeSingle(), "load case");
  }
  if (!row) throw new ToolError(`Case not found (${case_id || case_number}). Use list_cases.`);
  return row;
}

const summary = (c) => ({
  id: c.id, case_number: c.case_number, client: c.clients?.company_name, client_id: c.client_id, kind: c.kind, subject: c.subject,
  channel: c.channel, status: c.status, approval: c.approval, visible_to_client: c.visible_to_client,
  project: c.tracks?.name || null, track_id: c.track_id, product: c.product_name ? `${c.product_name}${c.product_ref ? ` (${c.product_ref})` : ""}` : null,
  created_by: `${c.created_by_type}: ${c.created_by_name || ""}`.trim(), last_author_type: c.last_author_type, last_message_at: c.last_message_at,
  first_reply_at: c.first_reply_at, closed_at: c.closed_at, created_at: c.created_at,
});

async function postMessage(ctx, c, { body, attachments = [], internal, askApproval = false }) {
  const { supabase } = ctx;
  if (!body?.trim() && !attachments.length) throw new ToolError("The message is empty.");
  const name = staffName(ctx);
  const now = new Date().toISOString();
  must(await supabase.from("client_case_messages").insert({
    case_id: c.id, author_type: "staff", author_name: name, body: body?.trim() || null, attachments, is_internal: internal,
    kind: askApproval && !internal ? "approval_request" : "text",
  }), "post message");
  if (!internal) {
    const up = { status: "answered", last_author_type: "staff", last_message_at: now, closed_at: null };
    if (!c.first_reply_at && c.created_by_type === "client") up.first_reply_at = now;
    if (askApproval) up.approval = "pending";
    must(await supabase.from("client_cases").update(up).eq("id", c.id), "update case");
  }
  return { ok: true, case_number: c.case_number, internal, ...(askApproval && !internal ? { approval: "pending" } : {}) };
}

const attachmentsSchema = S.arr(S.obj({ url: S.str("Public URL of the file"), name: S.str("File name"), kind: S.enum(["image", "video", "file"], "Type") }, ["url"]), "Files already uploaded (e.g. with add_client_document's URL)");

export const tools = [
  {
    name: "list_cases",
    toolset: "cases",
    access: "read",
    title: "Listar consultas de clientes",
    description:
      "List customer-attention cases (technical queries, datasheet requests, design approvals, questions, comments), most recent activity first. status: open = waiting for OUR answer, answered = waiting for the client, closed. waiting_for_us = open cases whose last message is from the client. Filter by client, project, kind, approval. Returns case ids/numbers (CON-…) — then get_case.",
    inputSchema: S.obj({
      ...S.client(), ...S.project(),
      status: S.enum([...STATUSES, "active"], "active = open + answered"),
      kind: S.enum(KINDS, "Case kind"),
      approval: S.enum(APPROVALS, "Design approval state"),
      waiting_for_us: S.bool("Only cases where the client is waiting for our reply"),
      limit: S.limit(30, 300),
    }),
    async handler(args, { supabase }) {
      let q = supabase.from("client_cases").select("*, clients(company_name), tracks(name)").order("last_message_at", { ascending: false }).limit(clampLimit(args.limit, 30, 300));
      if (args.client_id || args.client_name) q = q.eq("client_id", (await resolveClient(supabase, args)).id);
      if (args.track_id || args.project_name) q = q.eq("track_id", (await resolveProject(supabase, args)).id);
      if (args.status === "active") q = q.in("status", ["open", "answered"]);
      else if (args.status) q = q.eq("status", args.status);
      if (args.kind) q = q.eq("kind", args.kind);
      if (args.approval) q = q.eq("approval", args.approval);
      if (args.waiting_for_us) q = q.eq("status", "open");
      const rows = must(await q, "list cases") || [];
      return { count: rows.length, cases: rows.map(summary) };
    },
  },
  {
    name: "get_case",
    toolset: "cases",
    access: "read",
    title: "Ver consulta",
    description: "One case with its full thread, including internal staff notes (is_internal: true — the client never sees those). Use before replying.",
    inputSchema: S.obj(caseRef),
    async handler(args, { supabase }) {
      const c = await loadCase(supabase, args);
      const msgs = must(await supabase.from("client_case_messages").select("id, author_type, author_name, kind, body, attachments, is_internal, created_at").eq("case_id", c.id).order("created_at"), "messages") || [];
      return { case: summary(c), messages: msgs };
    },
  },
  {
    name: "create_case",
    toolset: "cases",
    access: "write",
    title: "Registrar consulta / interacción",
    description:
      "Log a conversation with a client that happened outside the portal (phone, WhatsApp, e-mail, meeting) or open a new topic. By default it is INTERNAL (visible_to_client false) and closed as a record; set keep_open to track it as a pending item. To create one the client sees in the portal use visible_to_client true (that needs approval on write-scope tokens: use create_visible_case instead).",
    inputSchema: S.obj({
      ...S.client(), ...S.project(),
      kind: S.enum(KINDS, "technical | datasheet | design | question | comment (default question)"),
      channel: S.enum(CHANNELS, "Where it happened (default phone)"),
      subject: S.str("Short subject"),
      body: S.str("What was said / asked"),
      product_name: S.str("Product it is about (optional)"),
      product_ref: S.str("Product reference (optional)"),
      keep_open: S.bool("Keep it open as pending (default: closed record)"),
      attachments: attachmentsSchema,
    }, ["subject"]),
    async handler(args, ctx) {
      return createCase(args, ctx, false);
    },
  },
  {
    name: "create_visible_case",
    toolset: "cases",
    access: "sensitive",
    title: "Abrir consulta visible al cliente",
    description: "Open a case the client sees in their portal (e.g. ask them to approve a design: ask_approval true). The first message is visible to the client. Status becomes 'answered' (waiting for the client).",
    inputSchema: S.obj({
      ...S.client(), ...S.project(),
      kind: S.enum(KINDS, "Case kind (design for approvals)"),
      channel: S.enum(CHANNELS, "Default portal"),
      subject: S.str("Subject the client will see"),
      body: S.str("Message to the client"),
      product_name: S.str("Product (optional)"),
      product_ref: S.str("Product reference (optional)"),
      ask_approval: S.bool("Ask the client to approve (approval = pending)"),
      attachments: attachmentsSchema,
    }, ["subject", "body"]),
    summarize: (a) => `Abrir consulta visible a ${a.client_name || a.client_id}: "${a.subject}"`,
    async handler(args, ctx) {
      return createCase({ ...args, channel: args.channel || "portal" }, ctx, true);
    },
  },
  {
    name: "reply_case",
    toolset: "cases",
    access: "sensitive",
    title: "Responder consulta al cliente",
    description: "Reply to a case; the client sees the reply in the portal and the case becomes 'answered' (first_reply_at is recorded for client-opened cases). ask_approval true turns it into an approval request (approval = pending). For a note only staff should see, use add_case_internal_note.",
    inputSchema: S.obj({ ...caseRef, body: S.str("Reply to the client"), ask_approval: S.bool("Ask the client to approve"), attachments: attachmentsSchema }, ["body"]),
    summarize: (a) => `Responder ${a.case_number || a.case_id}: "${(a.body || "").slice(0, 80)}"`,
    async handler(args, ctx) {
      const c = await loadCase(ctx.supabase, args);
      if (!c.visible_to_client) throw new ToolError("This case is internal (not visible to the client), so a reply would not reach them. Use add_case_internal_note, or ask the user to make the case visible in Ygri.");
      return postMessage(ctx, c, { body: args.body, attachments: args.attachments || [], internal: false, askApproval: !!args.ask_approval });
    },
  },
  {
    name: "add_case_internal_note",
    toolset: "cases",
    access: "write",
    title: "Nota interna en consulta",
    description: "Add an internal staff note to a case (is_internal: true). The client never sees it and the case status does not change.",
    inputSchema: S.obj({ ...caseRef, body: S.str("Internal note"), attachments: attachmentsSchema }, ["body"]),
    async handler(args, ctx) {
      const c = await loadCase(ctx.supabase, args);
      return postMessage(ctx, c, { body: args.body, attachments: args.attachments || [], internal: true });
    },
  },
  {
    name: "update_case",
    toolset: "cases",
    access: "write",
    title: "Actualizar consulta",
    description: "Close or reopen a case, clear its approval flag, or fix its subject / linked project / product. close: status closed + closed_at; reopen: status open.",
    inputSchema: S.obj({
      ...caseRef,
      action: S.enum(["close", "reopen", "clear_approval"], "Status action (optional)"),
      subject: S.str("New subject"),
      ...S.project(),
      unlink_project: S.bool("Remove the project link"),
      product_name: S.str("Product name"),
      product_ref: S.str("Product reference"),
    }),
    async handler(args, ctx) {
      const { supabase } = ctx;
      const c = await loadCase(supabase, args);
      const patch = {};
      if (args.action === "close") Object.assign(patch, { status: "closed", closed_at: new Date().toISOString() });
      if (args.action === "reopen") Object.assign(patch, { status: "open", closed_at: null });
      if (args.action === "clear_approval") patch.approval = null;
      if (args.subject !== undefined) {
        if (!args.subject.trim()) throw new ToolError("The subject can't be empty.");
        patch.subject = args.subject.trim();
      }
      if (args.unlink_project) patch.track_id = null;
      else if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        if (p.client_id !== c.client_id) throw new ToolError("That project belongs to another client.");
        patch.track_id = p.id;
      }
      if (args.product_name !== undefined) patch.product_name = args.product_name?.trim() || null;
      if (args.product_ref !== undefined) patch.product_ref = args.product_ref?.trim() || null;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      must(await supabase.from("client_cases").update(patch).eq("id", c.id), "update case");
      return { ok: true, case_number: c.case_number, changed: Object.keys(patch) };
    },
  },
];

async function createCase(args, ctx, visible) {
  const { supabase } = ctx;
  const client = await resolveClient(supabase, args);
  if (!args.subject?.trim()) throw new ToolError("A subject is required.");
  let trackId = null;
  if (args.track_id || args.project_name) {
    const p = await resolveProject(supabase, args);
    if (p.client_id !== client.id) throw new ToolError("That project belongs to another client.");
    trackId = p.id;
  }
  const name = staffName(ctx);
  const now = new Date().toISOString();
  const closed = visible ? false : !args.keep_open;
  const row = must(await supabase.from("client_cases").insert({
    client_id: client.id, track_id: trackId, product_name: args.product_name?.trim() || null, product_ref: args.product_ref?.trim() || null,
    kind: args.kind || "question", subject: args.subject.trim(), channel: args.channel || "phone",
    status: closed ? "closed" : visible ? "answered" : "open", visible_to_client: visible,
    created_by_type: "staff", created_by_name: name, last_author_type: "staff", last_message_at: now, closed_at: closed ? now : null,
    ...(visible && args.ask_approval ? { approval: "pending" } : {}),
  }).select("id, case_number, status").single(), "create case");
  if (args.body?.trim() || args.attachments?.length) {
    must(await supabase.from("client_case_messages").insert({
      case_id: row.id, author_type: "staff", author_name: name, body: args.body?.trim() || null, attachments: args.attachments || [], is_internal: !visible,
      kind: visible && args.ask_approval ? "approval_request" : "text",
    }), "first message");
  }
  return { ok: true, case_id: row.id, case_number: row.case_number, status: row.status, visible_to_client: visible };
}
