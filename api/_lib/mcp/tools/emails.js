// Email threads analysed by the n8n "Email Intelligence" workflow (Gmail → AI summary → match to
// client/supplier → email_threads + email_messages). Ygri does NOT send email; agents can read
// threads, link them to a project/client/supplier and mark them handled (EmailThreadsPage.jsx,
// src/services/emailService.js).
import { S, ToolError, must, clampLimit, assertDate, resolveClient, resolveSupplier, resolveProject, isUuid } from "../helpers.js";

const TOOLSET = "emails";
const LIST_FIELDS = "id, type, subject, from_email, from_name, to_email, summary, sentiment, key_topics, action_items, status, needs_response, priority, message_count, last_received_at, direction, client_id, supplier_id, project_id, clients(company_name), suppliers(name), project:project_id(name)";

const shape = (t) => ({
  thread_id: t.id,
  type: t.type,
  subject: t.subject,
  from: t.from_name ? `${t.from_name} <${t.from_email}>` : t.from_email,
  to: t.to_email,
  direction: t.direction,
  summary: t.summary,
  sentiment: t.sentiment,
  priority: t.priority,
  needs_response: t.needs_response,
  status: t.status,
  key_topics: t.key_topics,
  action_items: t.action_items,
  message_count: t.message_count,
  last_received_at: t.last_received_at,
  client_id: t.client_id,
  client: t.clients?.company_name || null,
  supplier_id: t.supplier_id,
  supplier: t.suppliers?.name || null,
  track_id: t.project_id,
  project: t.project?.name || null,
});

const trim = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

export const tools = [
  {
    name: "list_email_threads",
    toolset: TOOLSET,
    access: "read",
    title: "Listar correos",
    description: "List analysed email threads, most recent first, with their AI summary, sentiment, priority, action items and whether they need a response. Filters: needs_response, priority (low/normal/high/urgent), status (active/resolved/archived), type (client/supplier), client, supplier, project, since date, or text in subject/summary/sender. Use needs_response=true to find emails waiting for an answer.",
    inputSchema: S.obj({
      needs_response: S.bool("Only threads that need a response"),
      priority: S.enum(["low", "normal", "high", "urgent"], "Only this priority"),
      status: S.enum(["active", "resolved", "archived"], "Only this status (default: all)"),
      type: S.enum(["client", "supplier"], "Client or supplier threads"),
      ...S.client(),
      ...S.supplier(),
      ...S.project(),
      since: S.date("Last message on or after this date (YYYY-MM-DD)"),
      text: S.str("Text to look for in subject, summary or sender email"),
      limit: S.limit(20, 100),
    }),
    handler: async (args, { supabase }) => {
      let q = supabase.from("email_threads").select(LIST_FIELDS).order("last_received_at", { ascending: false });
      if (args.needs_response !== undefined) q = q.eq("needs_response", !!args.needs_response);
      if (args.priority) q = q.eq("priority", args.priority);
      if (args.status) q = q.eq("status", args.status);
      if (args.type) q = q.eq("type", args.type);
      if (args.client_id || args.client_name) q = q.eq("client_id", (await resolveClient(supabase, args)).id);
      if (args.supplier_id || args.supplier_name) q = q.eq("supplier_id", (await resolveSupplier(supabase, args)).id);
      if (args.track_id || args.project_name) q = q.eq("project_id", (await resolveProject(supabase, args)).id);
      if (args.since) q = q.gte("last_received_at", assertDate(args.since, "since"));
      if (args.text) {
        const t = String(args.text).replace(/[,()%]/g, " ").trim();
        if (t) q = q.or(`subject.ilike.%${t}%,summary.ilike.%${t}%,from_email.ilike.%${t}%`);
      }
      const rows = must(await q.limit(clampLimit(args.limit, 20, 100)), "list email threads") || [];
      return { threads: rows.map(shape) };
    },
  },
  {
    name: "get_email_thread",
    toolset: TOOLSET,
    access: "read",
    title: "Ver hilo de correo",
    description: "One email thread with its analysis and its messages in order (sender, date, plain-text body trimmed to ~2000 characters each, attachment names). Read the summary first (list_email_threads) and open the thread only when you need the actual wording.",
    inputSchema: S.obj({ thread_id: S.str("Email thread id (from list_email_threads)"), max_messages: S.int("Most recent N messages (default 10, max 30)", { minimum: 1, maximum: 30 }) }, ["thread_id"]),
    handler: async ({ thread_id, max_messages }, { supabase }) => {
      if (!isUuid(thread_id)) throw new ToolError("thread_id must be the uuid from list_email_threads.");
      const t = must(await supabase.from("email_threads").select(`${LIST_FIELDS}, extracted_data`).eq("id", thread_id).maybeSingle(), "load thread");
      if (!t) throw new ToolError(`No email thread with id ${thread_id}.`);
      const n = clampLimit(max_messages, 10, 30);
      const msgs = must(await supabase.from("email_messages").select("id, from_email, from_name, to_email, subject, body_text, has_attachments, attachments, is_from_me, received_at").eq("thread_id", thread_id).order("received_at", { ascending: false }).limit(n), "load messages") || [];
      return {
        ...shape(t),
        extracted_data: t.extracted_data,
        messages: msgs.reverse().map((m) => ({
          from: m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email,
          to: m.to_email,
          from_us: m.is_from_me,
          received_at: m.received_at,
          subject: m.subject,
          body: trim(m.body_text, 2000),
          attachments: m.has_attachments ? (m.attachments || []).map((a) => a?.filename || a?.name || a).slice(0, 20) : [],
        })),
      };
    },
  },
  {
    name: "update_email_thread",
    toolset: TOOLSET,
    access: "write",
    title: "Actualizar hilo de correo",
    description: "Update an email thread: link it to a project (or unlink with unlink_project=true), set status (active / resolved / archived), needs_response, priority, or tick an action item done. Marking it resolved also sets needs_response=false (as 'Mark as resolved' does). This never sends an email.",
    inputSchema: S.obj({
      thread_id: S.str("Email thread id"),
      ...S.project(),
      unlink_project: S.bool("Remove the link to its project"),
      status: S.enum(["active", "resolved", "archived"], "New status"),
      needs_response: S.bool("Whether it still needs an answer"),
      priority: S.enum(["low", "normal", "high", "urgent"], "New priority"),
      action_item_index: S.int("0-based index of an action item to mark", { minimum: 0 }),
      action_item_completed: S.bool("Completed state for that action item (default true)"),
    }, ["thread_id"]),
    summarize: (a) => `Actualizar hilo de correo ${a.thread_id}`,
    handler: async (args, { supabase }) => {
      if (!isUuid(args.thread_id)) throw new ToolError("thread_id must be the uuid from list_email_threads.");
      const t = must(await supabase.from("email_threads").select("id, action_items").eq("id", args.thread_id).maybeSingle(), "load thread");
      if (!t) throw new ToolError(`No email thread with id ${args.thread_id}.`);
      const patch = {};
      if (args.unlink_project) patch.project_id = null;
      else if (args.track_id || args.project_name) patch.project_id = (await resolveProject(supabase, args)).id;
      if (args.status) patch.status = args.status;
      if (args.status === "resolved") patch.needs_response = false;
      if (args.needs_response !== undefined) patch.needs_response = !!args.needs_response;
      if (args.priority) patch.priority = args.priority;
      if (args.action_item_index !== undefined) {
        const items = Array.isArray(t.action_items) ? [...t.action_items] : [];
        if (!items[args.action_item_index]) throw new ToolError(`This thread has no action item #${args.action_item_index} (it has ${items.length}).`);
        items[args.action_item_index] = { ...items[args.action_item_index], completed: args.action_item_completed !== false };
        patch.action_items = items;
      }
      if (!Object.keys(patch).length) throw new ToolError("Nothing to update.");
      // Only the service-level writes stamp updated_at; the project link from the page doesn't.
      if (patch.status || patch.action_items || patch.needs_response !== undefined || patch.priority) patch.updated_at = new Date().toISOString();
      const row = must(await supabase.from("email_threads").update(patch).eq("id", t.id).select(LIST_FIELDS).single(), "update thread");
      return shape(row);
    },
  },
];
