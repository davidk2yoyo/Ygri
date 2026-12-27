// Tasks, follow-ups (key dates / milestones), project comments and the agenda.
// Mirrors: src/pages/TasksPage.jsx (tasks), src/StageDrawer.jsx KeyDatesSection +
// src/pages/CalendarPage.jsx (milestones, reschedule with history), and
// src/components/conversation/ConversationTab.jsx (comments + @mentions).
import {
  ToolError, S, must, clampLimit, todayInOrg, addDays, assertDate, isUuid,
  resolveProject, resolveSupplier, resolveTeamMember, currentTrackStage, activity,
} from "../helpers.js";

export const MILESTONE_TYPES = {
  production_ready: "Producción lista",
  inspection: "Inspección",
  shipping_departure: "Salida del envío (zarpe)",
  estimated_arrival: "Llegada estimada (ETA)",
  payment_balance: "Pago del saldo",
  client_delivery: "Entrega al cliente",
  custom: "Personalizado (usa label)",
};

const stripHtml = (html) =>
  (html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// "me" / "yo" / "unassigned" shortcuts for the assignee filter and field.
async function assigneeFrom(supabase, value, ctx) {
  if (value === undefined) return undefined;
  if (value === null || value === "" || value === "unassigned" || value === "nadie") return null;
  if (["me", "yo", "mí", "mi"].includes(String(value).toLowerCase())) return { id: ctx.user.id, full_name: ctx.user.fullName };
  return resolveTeamMember(supabase, isUuid(value) ? { user_id: value } : { name: value });
}

// Loads tasks with project/client/stage/people names the way TasksPage joins them.
async function loadTasks(supabase, { ids, onlyOpen, onlyDone } = {}) {
  let q = supabase.from("stage_todos").select("*").order("created_at", { ascending: false });
  if (ids) q = q.in("id", ids);
  if (onlyOpen) q = q.eq("is_done", false);
  if (onlyDone) q = q.eq("is_done", true);
  const todos = must(await q.limit(2000), "load tasks") || [];
  const stageIds = [...new Set(todos.map((t) => t.track_stage_id).filter(Boolean))];
  const [stagesRes, profilesRes] = await Promise.all([
    stageIds.length ? supabase.from("track_stages").select("id, track_id, stage_template_id").in("id", stageIds) : { data: [] },
    supabase.from("profiles").select("id, full_name"),
  ]);
  const stages = stagesRes.data || [];
  const trackIds = [...new Set(stages.map((s) => s.track_id).filter(Boolean))];
  const tplIds = [...new Set(stages.map((s) => s.stage_template_id).filter(Boolean))];
  const [tracksRes, tplRes] = await Promise.all([
    trackIds.length ? supabase.from("tracks").select("id, name, client_id, clients(company_name)").in("id", trackIds) : { data: [] },
    tplIds.length ? supabase.from("stage_templates").select("id, name").in("id", tplIds) : { data: [] },
  ]);
  const stageMap = Object.fromEntries(stages.map((s) => [s.id, s]));
  const trackMap = Object.fromEntries((tracksRes.data || []).map((t) => [t.id, t]));
  const tplMap = Object.fromEntries((tplRes.data || []).map((t) => [t.id, t]));
  const people = Object.fromEntries((profilesRes.data || []).map((p) => [p.id, p.full_name]));
  const today = todayInOrg();
  return todos.map((t) => {
    const stage = stageMap[t.track_stage_id] || {};
    const track = trackMap[stage.track_id] || null;
    return {
      id: t.id,
      title: t.title,
      is_done: !!t.is_done,
      due_date: t.due_date || null,
      overdue: !t.is_done && !!t.due_date && t.due_date < today,
      assignee_id: t.assignee_user_id || null,
      assignee: people[t.assignee_user_id] || null,
      created_by: people[t.created_by] || null,
      created_at: t.created_at,
      completed_at: t.completed_at || null,
      project_id: track?.id || null,
      project: track?.name || null,
      client_id: track?.client_id || null,
      client: track?.clients?.company_name || null,
      stage: tplMap[stage.stage_template_id]?.name || null,
      internal: !t.track_stage_id,
    };
  });
}

const milestoneOut = (m, names = {}) => ({
  id: m.id,
  type: m.type,
  type_label: MILESTONE_TYPES[m.type] || m.type,
  label: m.label || null,
  date: m.date,
  notes: m.notes || null,
  reminder_days: m.reminder_days ?? null,
  supplier_id: m.supplier_id || null,
  supplier: names.suppliers?.[m.supplier_id] || m.supplier?.name || null,
  project_id: m.track_id,
  project: names.tracks?.[m.track_id]?.name || null,
  client: names.tracks?.[m.track_id]?.clients?.company_name || null,
  days_until: Math.round((new Date(`${m.date}T00:00:00Z`) - new Date(`${todayInOrg()}T00:00:00Z`)) / 86400000),
});

async function milestoneNames(supabase, rows) {
  const trackIds = [...new Set(rows.map((m) => m.track_id).filter(Boolean))];
  const supplierIds = [...new Set(rows.map((m) => m.supplier_id).filter(Boolean))];
  const [t, s] = await Promise.all([
    trackIds.length ? supabase.from("tracks").select("id, name, clients(company_name)").in("id", trackIds) : { data: [] },
    supplierIds.length ? supabase.from("suppliers").select("id, name").in("id", supplierIds) : { data: [] },
  ]);
  return {
    tracks: Object.fromEntries((t.data || []).map((x) => [x.id, x])),
    suppliers: Object.fromEntries((s.data || []).map((x) => [x.id, x.name])),
  };
}

export const tools = [
  // ------------------------------------------------------------------ tasks
  {
    name: "list_tasks",
    toolset: "tasks",
    access: "read",
    title: "Listar tareas",
    description:
      "List tasks (to-dos) across the CRM or for one project, with project, client, stage, assignee and overdue flag. Defaults to open tasks. Use assignee='me' for the token owner's tasks, 'unassigned' for tasks without owner. Tasks with internal=true are team tasks not tied to a project.",
    inputSchema: S.obj({
      ...S.project(),
      status: S.enum(["open", "done", "all"], "Default open"),
      assignee: S.str("Team member name or id, 'me', or 'unassigned'"),
      overdue: S.bool("Only open tasks whose due date has passed"),
      due_from: S.date("Due on or after this date"),
      due_to: S.date("Due on or before this date"),
      internal_only: S.bool("Only internal tasks (no project)"),
      search: S.str("Text contained in the title"),
      limit: S.limit(50, 200),
    }),
    async handler(a, ctx) {
      const { supabase } = ctx;
      const status = a.status || "open";
      let rows = await loadTasks(supabase, { onlyOpen: status === "open", onlyDone: status === "done" });
      if (a.track_id || a.project_name) {
        const p = await resolveProject(supabase, a);
        rows = rows.filter((r) => r.project_id === p.id);
      }
      if (a.assignee !== undefined) {
        const who = await assigneeFrom(supabase, a.assignee, ctx);
        rows = rows.filter((r) => (who ? r.assignee_id === who.id : !r.assignee_id));
      }
      if (a.overdue) rows = rows.filter((r) => r.overdue);
      if (a.due_from) rows = rows.filter((r) => r.due_date && r.due_date >= assertDate(a.due_from, "due_from"));
      if (a.due_to) rows = rows.filter((r) => r.due_date && r.due_date <= assertDate(a.due_to, "due_to"));
      if (a.internal_only) rows = rows.filter((r) => r.internal);
      if (a.search) {
        const s = a.search.toLowerCase();
        rows = rows.filter((r) => (r.title || "").toLowerCase().includes(s));
      }
      rows.sort((x, y) => (x.due_date || "9999") < (y.due_date || "9999") ? -1 : (x.due_date || "9999") > (y.due_date || "9999") ? 1 : 0);
      const limit = clampLimit(a.limit, 50, 200);
      return { total: rows.length, overdue: rows.filter((r) => r.overdue).length, tasks: rows.slice(0, limit) };
    },
  },
  {
    name: "get_task",
    toolset: "tasks",
    access: "read",
    title: "Ver tarea",
    description: "Load one task by id with its project, client, stage and assignee.",
    inputSchema: S.obj({ task_id: S.str("Task id") }, ["task_id"]),
    async handler({ task_id }, { supabase }) {
      const [t] = await loadTasks(supabase, { ids: [task_id] });
      if (!t) throw new ToolError("Task not found. Use list_tasks to find it.");
      return t;
    },
  },
  {
    name: "create_task",
    toolset: "tasks",
    access: "write",
    title: "Crear tarea",
    description:
      "Create a task. With a project (track_id or project_name) it is attached to the project's CURRENT stage, exactly like the Tasks page; without a project it is an internal team task. Only set due_date when the user gave a date (resolve relative dates like 'next Friday' against today in America/Bogota). assignee: name, id or 'me'.",
    inputSchema: S.obj(
      {
        title: S.str("What has to be done — short and concrete"),
        ...S.project(),
        due_date: S.date("Due date YYYY-MM-DD (omit if the user gave none)"),
        assignee: S.str("Team member name or id, or 'me'. Omit to leave unassigned."),
      },
      ["title"],
    ),
    summarize: (a) => `Crear tarea "${a.title}"${a.project_name ? ` en ${a.project_name}` : ""}${a.due_date ? ` para ${a.due_date}` : ""}`,
    async handler(a, ctx) {
      const { supabase, user } = ctx;
      const title = (a.title || "").trim();
      if (!title) throw new ToolError("title is required.");
      const due = assertDate(a.due_date, "due_date");
      let project = null;
      let stage = null;
      if (a.track_id || a.project_name) {
        project = await resolveProject(supabase, a);
        stage = await currentTrackStage(supabase, project.id);
        if (!stage) throw new ToolError(`Project "${project.name}" has no current stage to attach the task to. Advance/jump the project to a stage first, or create it as an internal task (no project).`);
      }
      const who = await assigneeFrom(supabase, a.assignee, ctx);
      const rpcResult = must(
        await supabase.rpc("add_stage_todo", {
          p_track_stage_id: stage?.id || null,
          p_title: title,
          p_due: due,
          p_assignee: who?.id || null,
          p_user: user.id,
        }),
        "create task",
      );
      // Same trace the Copilot leaves: stage_todos are not part of the project feed by themselves.
      if (project) await activity(supabase, project.id, "ai_task_created", { title, due_date: due }, { trackStageId: stage.id, userId: user.id });
      // add_stage_todo's return shape isn't versioned in the repo: use it if it is the new id,
      // otherwise find the row just inserted by this user.
      let taskId = isUuid(rpcResult) ? rpcResult : isUuid(rpcResult?.id) ? rpcResult.id : null;
      if (!taskId) {
        const { data: created } = await supabase
          .from("stage_todos").select("id").eq("title", title).eq("created_by", user.id).order("created_at", { ascending: false }).limit(1);
        taskId = created?.[0]?.id || null;
      }
      return { ok: true, task_id: taskId, title, due_date: due, assignee: who?.full_name || null, project: project?.name || null, internal: !project };
    },
  },
  {
    name: "update_task",
    toolset: "tasks",
    access: "write",
    title: "Editar tarea",
    description: "Change a task's title, due date or assignee (same fields as the Tasks page edit form). Pass due_date null to clear it, assignee 'unassigned' to unassign. To complete a task use complete_task.",
    inputSchema: S.obj(
      {
        task_id: S.str("Task id"),
        title: S.str("New title"),
        due_date: { type: ["string", "null"], description: "YYYY-MM-DD, or null to clear" },
        assignee: S.str("Name, id, 'me' or 'unassigned'"),
      },
      ["task_id"],
    ),
    async handler(a, ctx) {
      const { supabase } = ctx;
      const patch = {};
      if (a.title !== undefined) {
        if (!a.title.trim()) throw new ToolError("title cannot be empty.");
        patch.title = a.title.trim();
      }
      if (a.due_date !== undefined) patch.due_date = assertDate(a.due_date, "due_date");
      if (a.assignee !== undefined) patch.assignee_user_id = (await assigneeFrom(supabase, a.assignee, ctx))?.id || null;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change: pass title, due_date and/or assignee.");
      const rows = must(await supabase.from("stage_todos").update(patch).eq("id", a.task_id).select("id"), "update task");
      if (!rows?.length) throw new ToolError("Task not found.");
      const [t] = await loadTasks(supabase, { ids: [a.task_id] });
      return { ok: true, task: t };
    },
  },
  {
    name: "complete_task",
    toolset: "tasks",
    access: "write",
    title: "Completar / reabrir tarea",
    description: "Mark a task as done (done=true, default) or reopen it (done=false). Uses the same RPC as the Tasks page checkbox.",
    inputSchema: S.obj({ task_id: S.str("Task id"), done: S.bool("true = done (default), false = reopen") }, ["task_id"]),
    async handler({ task_id, done = true }, { supabase }) {
      must(await supabase.rpc("update_stage_todo", { p_todo_id: task_id, p_done: !!done }), "update task");
      const [t] = await loadTasks(supabase, { ids: [task_id] });
      if (!t) throw new ToolError("Task not found.");
      return { ok: true, task: t };
    },
  },

  // ------------------------------------------------------------------ follow-ups (key dates)
  {
    name: "list_milestones",
    toolset: "tasks",
    access: "read",
    title: "Listar fechas clave (seguimientos)",
    description:
      "List key dates / follow-ups of projects (production ready, inspection, departure, ETA, balance payment, client delivery, custom), optionally for one project, a type or a date range. upcoming_days=N returns dates from today to today+N. days_until is negative for past dates. Milestones have no 'done' flag: a past date means it should have happened — confirm with the project.",
    inputSchema: S.obj({
      ...S.project(),
      type: S.enum(Object.keys(MILESTONE_TYPES), "Milestone type"),
      from: S.date("From date"),
      to: S.date("To date"),
      upcoming_days: S.int("From today to today + N days"),
      limit: S.limit(50, 200),
    }),
    async handler(a, { supabase }) {
      let q = supabase.from("project_milestones").select("*").order("date");
      if (a.track_id || a.project_name) q = q.eq("track_id", (await resolveProject(supabase, a)).id);
      if (a.type) q = q.eq("type", a.type);
      const from = a.upcoming_days != null ? todayInOrg() : assertDate(a.from, "from");
      const to = a.upcoming_days != null ? addDays(todayInOrg(), a.upcoming_days) : assertDate(a.to, "to");
      if (from) q = q.gte("date", from);
      if (to) q = q.lte("date", to);
      const rows = must(await q.limit(clampLimit(a.limit, 50, 200)), "list milestones") || [];
      const names = await milestoneNames(supabase, rows);
      return { total: rows.length, milestones: rows.map((m) => milestoneOut(m, names)) };
    },
  },
  {
    name: "create_milestone",
    toolset: "tasks",
    access: "write",
    title: "Agregar fecha clave",
    description:
      "Add a key date / follow-up to a project (e.g. production ready on a date, inspection, departure, ETA, balance payment, client delivery). type 'custom' needs a label. reminder_days makes Ygri remind the team N days before. supplier links it to a supplier (e.g. production ready for supplier X).",
    inputSchema: S.obj(
      {
        ...S.project(),
        type: S.enum(Object.keys(MILESTONE_TYPES), "Milestone type"),
        date: S.date("Date YYYY-MM-DD"),
        label: S.str("Label — required for type custom"),
        notes: S.str("Notes"),
        ...S.supplier(),
        reminder_days: S.int("Remind N days before (optional)"),
      },
      ["type", "date"],
    ),
    summarize: (a) => `Fecha clave ${MILESTONE_TYPES[a.type] || a.type} el ${a.date}${a.project_name ? ` en ${a.project_name}` : ""}`,
    async handler(a, { supabase }) {
      const project = await resolveProject(supabase, a);
      if (!MILESTONE_TYPES[a.type]) throw new ToolError(`type must be one of: ${Object.keys(MILESTONE_TYPES).join(", ")}`);
      if (a.type === "custom" && !a.label?.trim()) throw new ToolError("A custom milestone needs a label.");
      const supplier = a.supplier_id || a.supplier_name ? await resolveSupplier(supabase, a) : null;
      const row = must(
        await supabase
          .from("project_milestones")
          .insert({
            track_id: project.id,
            type: a.type,
            label: a.type === "custom" ? a.label.trim() : a.label?.trim() || null,
            date: assertDate(a.date, "date"),
            notes: a.notes?.trim() || null,
            supplier_id: supplier?.id || null,
            reminder_days: a.reminder_days != null ? parseInt(a.reminder_days) : null,
          })
          .select("*")
          .single(),
        "create milestone",
      );
      return { ok: true, milestone: milestoneOut(row, { tracks: { [project.id]: project }, suppliers: supplier ? { [supplier.id]: supplier.name } : {} }) };
    },
  },
  {
    name: "reschedule_milestone",
    toolset: "tasks",
    access: "write",
    title: "Reprogramar fecha clave",
    description: "Move a key date to a new date. A reason is required and the change is recorded in the milestone's date history (same as the Calendar page). Use this — not update_milestone — whenever the date changes.",
    inputSchema: S.obj({ milestone_id: S.str("Milestone id"), new_date: S.date("New date YYYY-MM-DD"), reason: S.str("Why it moved (e.g. 'supplier delayed production')") }, ["milestone_id", "new_date", "reason"]),
    summarize: (a) => `Reprogramar fecha clave al ${a.new_date}: ${a.reason}`,
    async handler(a, { supabase }) {
      const m = must(await supabase.from("project_milestones").select("*").eq("id", a.milestone_id).maybeSingle(), "load milestone");
      if (!m) throw new ToolError("Milestone not found. Use list_milestones.");
      const newDate = assertDate(a.new_date, "new_date");
      if (newDate === m.date) throw new ToolError("The date hasn't changed.");
      if (!a.reason?.trim()) throw new ToolError("A reason is required.");
      must(await supabase.from("milestone_date_history").insert({ milestone_id: m.id, previous_date: m.date, new_date: newDate, reason: a.reason.trim() }), "save history");
      const row = must(await supabase.from("project_milestones").update({ date: newDate, updated_at: new Date().toISOString() }).eq("id", m.id).select("*").single(), "reschedule");
      const names = await milestoneNames(supabase, [row]);
      return { ok: true, previous_date: m.date, milestone: milestoneOut(row, names) };
    },
  },
  {
    name: "update_milestone",
    toolset: "tasks",
    access: "write",
    title: "Editar fecha clave",
    description: "Edit a key date's label, notes, reminder or supplier. To change the DATE use reschedule_milestone (it keeps the history).",
    inputSchema: S.obj(
      {
        milestone_id: S.str("Milestone id"),
        label: { type: ["string", "null"], description: "Label" },
        notes: { type: ["string", "null"], description: "Notes" },
        reminder_days: { type: ["integer", "null"], description: "Remind N days before, null = no reminder" },
        ...S.supplier(),
      },
      ["milestone_id"],
    ),
    async handler(a, { supabase }) {
      const patch = {};
      if (a.label !== undefined) patch.label = a.label?.trim() || null;
      if (a.notes !== undefined) patch.notes = a.notes?.trim() || null;
      if (a.reminder_days !== undefined) patch.reminder_days = a.reminder_days;
      if (a.supplier_id || a.supplier_name) patch.supplier_id = (await resolveSupplier(supabase, a)).id;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      patch.updated_at = new Date().toISOString();
      const row = must(await supabase.from("project_milestones").update(patch).eq("id", a.milestone_id).select("*").maybeSingle(), "update milestone");
      if (!row) throw new ToolError("Milestone not found.");
      return { ok: true, milestone: milestoneOut(row, await milestoneNames(supabase, [row])) };
    },
  },
  {
    name: "get_milestone_history",
    toolset: "tasks",
    access: "read",
    title: "Historial de una fecha clave",
    description: "How many times a key date was moved, from what to what, and why — useful to see which suppliers keep delaying.",
    inputSchema: S.obj({ milestone_id: S.str("Milestone id") }, ["milestone_id"]),
    async handler({ milestone_id }, { supabase }) {
      const rows = must(await supabase.from("milestone_date_history").select("previous_date, new_date, reason, changed_at").eq("milestone_id", milestone_id).order("changed_at"), "history") || [];
      return { changes: rows.length, history: rows };
    },
  },
  {
    name: "delete_milestone",
    toolset: "tasks",
    access: "sensitive",
    destructive: true,
    title: "Eliminar fecha clave",
    description: "Delete a key date (and its history). Prefer reschedule_milestone when the date only moved.",
    inputSchema: S.obj({ milestone_id: S.str("Milestone id"), reason: S.str("Why (shown to the approver)") }, ["milestone_id"]),
    summarize: (a) => `Eliminar fecha clave ${a.milestone_id}`,
    async handler({ milestone_id }, { supabase }) {
      const rows = must(await supabase.from("project_milestones").delete().eq("id", milestone_id).select("id"), "delete milestone");
      if (!rows?.length) throw new ToolError("Milestone not found.");
      return { ok: true, deleted: milestone_id };
    },
  },

  // ------------------------------------------------------------------ project conversation
  {
    name: "list_project_activity",
    toolset: "tasks",
    access: "read",
    title: "Conversación y actividad del proyecto",
    description: "The project's conversation feed: team comments and system events (stage changes, documents created, tasks…), newest first, as plain text. Page back with before=<created_at of the oldest one you have>.",
    inputSchema: S.obj({ ...S.project(), only_comments: S.bool("Only human comments, no system events"), before: S.str("ISO timestamp — only older entries"), limit: S.limit(20, 100) }),
    async handler(a, { supabase }) {
      const p = await resolveProject(supabase, a);
      let q = supabase.from("project_messages").select("id, message_type, body, metadata, user_id, quotation_id, created_at, deleted_at").eq("track_id", p.id).is("deleted_at", null).order("created_at", { ascending: false });
      if (a.only_comments) q = q.eq("message_type", "message");
      if (a.before) q = q.lt("created_at", a.before);
      const rows = must(await q.limit(clampLimit(a.limit, 20, 100)), "load activity") || [];
      const people = Object.fromEntries((must(await supabase.from("profiles").select("id, full_name"), "people") || []).map((x) => [x.id, x.full_name]));
      return {
        project: { id: p.id, name: p.name },
        entries: rows.map((m) => ({
          id: m.id,
          at: m.created_at,
          kind: m.message_type === "system_event" ? "event" : "comment",
          author: people[m.user_id] || null,
          text: m.message_type === "system_event" ? m.metadata?.event : stripHtml(m.body),
          ...(m.message_type === "system_event" ? { details: m.metadata } : {}),
          ...(m.quotation_id ? { document_id: m.quotation_id } : {}),
        })),
      };
    },
  },
  {
    name: "add_project_comment",
    toolset: "tasks",
    access: "write",
    title: "Comentar en el proyecto",
    description:
      "Post a comment in a project's internal team conversation (clients do NOT see it). mention: team member names/ids to @mention — they get a notification in Ygri. Use it to leave follow-up notes, summaries of calls/emails, or to ask a colleague something.",
    inputSchema: S.obj(
      {
        ...S.project(),
        text: S.str("Comment text (plain text; new lines are kept)"),
        mention: S.arr({ type: "string" }, "Team members to @mention (names or ids)"),
        document_id: S.str("Optional: a quotation/proforma/invoice id to tag the comment to"),
      },
      ["text"],
    ),
    summarize: (a) => `Comentario en ${a.project_name || "el proyecto"}: ${String(a.text || "").slice(0, 80)}`,
    async handler(a, ctx) {
      const { supabase, user } = ctx;
      const p = await resolveProject(supabase, a);
      const text = (a.text || "").trim();
      if (!text) throw new ToolError("text cannot be empty.");
      const mentioned = [];
      for (const m of a.mention || []) mentioned.push(await resolveTeamMember(supabase, isUuid(m) ? { user_id: m } : { name: m }));
      // Same HTML the Tiptap composer produces: paragraphs + mention spans.
      const mentionHtml = mentioned.map((m) => `<span data-type="mention" data-id="${m.id}" data-label="${escapeHtml(m.full_name)}">@${escapeHtml(m.full_name)}</span>`).join(" ");
      const paragraphs = text.split(/\n+/).map((line) => `<p>${escapeHtml(line)}</p>`);
      if (mentionHtml) paragraphs[0] = paragraphs[0].replace(/^<p>/, `<p>${mentionHtml} `);
      const row = must(
        await supabase
          .from("project_messages")
          .insert({ track_id: p.id, quotation_id: a.document_id || null, user_id: user.id, message_type: "message", body: paragraphs.join(""), metadata: { source: "mcp", agent: ctx.token?.name || null } })
          .select("id, created_at")
          .single(),
        "post comment",
      );
      const ids = [...new Set(mentioned.map((m) => m.id))];
      if (ids.length) must(await supabase.from("message_mentions").insert(ids.map((uid) => ({ message_id: row.id, user_id: uid }))), "save mentions");
      return { ok: true, message_id: row.id, project: p.name, mentioned: mentioned.map((m) => m.full_name) };
    },
  },
  {
    name: "list_my_mentions",
    toolset: "tasks",
    access: "read",
    title: "Mis menciones",
    description: "Comments where the token owner was @mentioned, unread first — what colleagues are asking them.",
    inputSchema: S.obj({ unread_only: S.bool("Only unread (default true)"), limit: S.limit(20, 100) }),
    async handler(a, { supabase, user }) {
      let q = supabase.from("message_mentions").select("id, read_at, created_at, message_id, project_messages(track_id, body, user_id, tracks(name))").eq("user_id", user.id).order("created_at", { ascending: false });
      if (a.unread_only !== false) q = q.is("read_at", null);
      const rows = must(await q.limit(clampLimit(a.limit, 20, 100)), "mentions") || [];
      const people = Object.fromEntries((must(await supabase.from("profiles").select("id, full_name"), "people") || []).map((x) => [x.id, x.full_name]));
      return rows.map((r) => ({
        mention_id: r.id,
        at: r.created_at,
        read: !!r.read_at,
        project_id: r.project_messages?.track_id,
        project: r.project_messages?.tracks?.name,
        from: people[r.project_messages?.user_id] || null,
        text: stripHtml(r.project_messages?.body),
      }));
    },
  },

  // ------------------------------------------------------------------ agenda
  {
    name: "get_agenda",
    toolset: "tasks",
    access: "read",
    title: "Agenda",
    description: "Everything with a date in a window (default: today → 7 days ahead, plus anything overdue): open tasks, key dates/milestones and current stages whose due date falls in the window. Use it for 'what do we have this week?'.",
    inputSchema: S.obj({ from: S.date("Start (default today)"), to: S.date("End (default today + 7)"), assignee: S.str("Only tasks of this person ('me' allowed)"), include_overdue: S.bool("Include overdue open tasks (default true)") }),
    async handler(a, ctx) {
      const { supabase } = ctx;
      const today = todayInOrg();
      const from = assertDate(a.from, "from") || today;
      const to = assertDate(a.to, "to") || addDays(today, 7);
      let tasks = await loadTasks(supabase, { onlyOpen: true });
      if (a.assignee !== undefined) {
        const who = await assigneeFrom(supabase, a.assignee, ctx);
        tasks = tasks.filter((t) => (who ? t.assignee_id === who.id : !t.assignee_id));
      }
      const inWindow = tasks.filter((t) => t.due_date && t.due_date >= from && t.due_date <= to);
      const overdue = a.include_overdue === false ? [] : tasks.filter((t) => t.overdue && t.due_date < from);
      const ms = must(await supabase.from("project_milestones").select("*").gte("date", from).lte("date", to).order("date"), "milestones") || [];
      const names = await milestoneNames(supabase, ms);
      const stages = must(await supabase.from("track_stages").select("id, track_id, stage_template_id, due_date, status").eq("status", "in_progress").not("due_date", "is", null).lte("due_date", to), "stages") || [];
      const tplIds = [...new Set(stages.map((s) => s.stage_template_id))];
      const trIds = [...new Set(stages.map((s) => s.track_id))];
      const [tpl, tr] = await Promise.all([
        tplIds.length ? supabase.from("stage_templates").select("id, name").in("id", tplIds) : { data: [] },
        trIds.length ? supabase.from("tracks").select("id, name, status, clients(company_name)").in("id", trIds) : { data: [] },
      ]);
      const tplMap = Object.fromEntries((tpl.data || []).map((x) => [x.id, x.name]));
      const trMap = Object.fromEntries((tr.data || []).map((x) => [x.id, x]));
      return {
        window: { from, to, today },
        overdue_tasks: overdue,
        tasks: inWindow,
        milestones: ms.map((m) => milestoneOut(m, names)),
        stage_deadlines: stages
          .filter((s) => trMap[s.track_id]?.status === "active")
          .map((s) => ({ project_id: s.track_id, project: trMap[s.track_id]?.name, client: trMap[s.track_id]?.clients?.company_name, stage: tplMap[s.stage_template_id], due_date: s.due_date, late: s.due_date < today })),
      };
    },
  },
];
