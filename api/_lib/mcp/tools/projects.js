// Projects ("tracks"): search, list, full context, workflow stages, create/update, stage moves,
// cancel/reactivate, client visibility and the client's request brief.
// Every write mirrors the Ygri UI (ProjectsPage.jsx, StageDrawer.jsx, ClientRequestTab.jsx,
// src/lib/renameProject.js) or reuses the Copilot write tool that already does.
import { buildProjectContext, getStageList, getQuotations } from "../../ai/context/projectContext.js";
import { fuzzySearch } from "../../ai/textMatch.js";
import {
  S, ToolError, must, clampLimit, assertDate, resolveClient, resolveProject, resolveTeamMember, activity, runCopilotWrite,
} from "../helpers.js";

const TOOLSET = "projects";
const STATUSES = ["active", "completed", "cancelled"];
const CANCELLED_PREFIX = "[CANCELLED] ";

const normalize = (t) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Stage name for each current_stage_template_id.
async function stageNames(supabase, templateIds) {
  const ids = [...new Set(templateIds.filter(Boolean))];
  if (!ids.length) return {};
  const rows = must(await supabase.from("stage_templates").select("id, name").in("id", ids), "load stage names") || [];
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

// The project's stages, each with its track_stages row (status/dates) — ordered by the template.
async function projectStages(supabase, trackId) {
  const { stageTemplates, stages } = await getStageList(supabase, trackId);
  return stageTemplates.map((t) => {
    const s = stages.find((x) => x.stage_template_id === t.id);
    return {
      track_stage_id: s?.id || null,
      stage_template_id: t.id,
      name: t.name,
      order_index: t.order_index,
      sla_days: t.sla_days,
      status: s?.status || "not_started",
      started_at: s?.started_at || null,
      due_date: s?.due_date || null,
      completed_at: s?.completed_at || null,
    };
  });
}

function findStage(stages, name) {
  const exact = stages.filter((s) => normalize(s.name) === normalize(name));
  if (exact.length === 1) return exact[0];
  const matches = fuzzySearch(name, stages, { key: "name", limit: 5 });
  if (matches.length === 1) return matches[0];
  throw new ToolError(
    matches.length ? `"${name}" matches more than one stage of this project.` : `This project has no stage called "${name}".`,
    { stages: stages.map((s) => s.name) },
  );
}

export const tools = [
  {
    name: "search_projects",
    toolset: TOOLSET,
    access: "read",
    title: "Buscar proyectos",
    description: "Find projects by name or by client name (accent- and typo-tolerant). Returns up to `limit` projects with id (track_id), name, status, client and current stage. Use the returned id as track_id in every project-scoped tool. For counts use get_projects_overview; for filtered lists use list_projects.",
    inputSchema: S.obj({ query: S.str("Part of the project name and/or the client name"), include_cancelled: S.bool("Include cancelled projects (default false)"), limit: S.limit(10, 50) }, ["query"]),
    handler: async ({ query, include_cancelled, limit }, { supabase }) => {
      const rows = must(await supabase.from("tracks").select("id, name, status, client_id, current_stage_template_id, created_at, clients(company_name)").limit(3000), "search projects") || [];
      const pool = rows
        .filter((r) => include_cancelled || r.status !== "cancelled")
        .map((r) => ({ ...r, _s: `${r.name} ${r.clients?.company_name || ""}` }));
      const hits = fuzzySearch(query, pool, { key: "_s", limit: clampLimit(limit, 10, 50) });
      const names = await stageNames(supabase, hits.map((h) => h.current_stage_template_id));
      return {
        projects: hits.map((h) => ({ track_id: h.id, name: h.name, status: h.status, client_id: h.client_id, client: h.clients?.company_name || null, current_stage: names[h.current_stage_template_id] || null, created_at: h.created_at })),
      };
    },
  },
  {
    name: "list_projects",
    toolset: TOOLSET,
    access: "read",
    title: "Listar proyectos",
    description: "List projects with filters: status, client, current stage name, owner (team member), creation date range. Paginated (offset/limit) and returns the exact total matching. Each row has track_id, name, status, client, current stage, owner and progress %. Use for questions like 'which projects are in production?' or 'projects of client X'.",
    inputSchema: S.obj({
      status: S.enum(STATUSES, "Project status. Default: all except cancelled"),
      ...S.client(),
      stage_name: S.str("Only projects whose CURRENT stage has this name (see list_workflows for names)"),
      owner_name: S.str("Only projects owned by this team member (name or id)"),
      created_from: S.date("Created on or after (YYYY-MM-DD)"),
      created_to: S.date("Created on or before (YYYY-MM-DD)"),
      offset: S.int("Rows to skip, for paging (default 0)", { minimum: 0 }),
      limit: S.limit(25, 100),
    }),
    handler: async (args, { supabase }) => {
      let q = supabase
        .from("tracks")
        .select("id, name, status, client_id, owner_user_id, current_stage_template_id, show_to_client, created_at, clients(company_name), owner:owner_user_id(full_name)", { count: "exact" })
        .order("created_at", { ascending: false });
      if (args.status) q = q.eq("status", args.status);
      else q = q.neq("status", "cancelled");
      if (args.client_id || args.client_name) {
        const c = await resolveClient(supabase, args);
        q = q.eq("client_id", c.id);
      }
      if (args.owner_name) {
        const m = await resolveTeamMember(supabase, { name: args.owner_name, user_id: args.owner_name });
        q = q.eq("owner_user_id", m.id);
      }
      if (args.stage_name) {
        const tpl = must(await supabase.from("stage_templates").select("id, name"), "load stages") || [];
        const ids = tpl.filter((t) => normalize(t.name) === normalize(args.stage_name)).map((t) => t.id);
        const fuzzy = ids.length ? ids : fuzzySearch(args.stage_name, tpl, { key: "name", limit: 20 }).map((t) => t.id);
        if (!fuzzy.length) throw new ToolError(`No workflow stage called "${args.stage_name}". Use list_workflows to see stage names.`);
        q = q.in("current_stage_template_id", fuzzy);
      }
      if (args.created_from) q = q.gte("created_at", assertDate(args.created_from, "created_from"));
      if (args.created_to) q = q.lte("created_at", `${assertDate(args.created_to, "created_to")}T23:59:59`);
      const limit = clampLimit(args.limit, 25, 100);
      const offset = Math.max(0, parseInt(args.offset) || 0);
      const { data, error, count } = await q.range(offset, offset + limit - 1);
      if (error) throw new ToolError(`Database error (list projects): ${error.message}`);
      const rows = data || [];
      const names = await stageNames(supabase, rows.map((r) => r.current_stage_template_id));
      let progress = {};
      if (rows.length) {
        const { data: ov } = await supabase.from("v_tracks_overview").select("track_id, progress_pct").in("track_id", rows.map((r) => r.id));
        progress = Object.fromEntries((ov || []).map((o) => [o.track_id, o.progress_pct == null ? null : Number(o.progress_pct)]));
      }
      return {
        total: count ?? rows.length,
        offset,
        returned: rows.length,
        projects: rows.map((r) => ({
          track_id: r.id,
          name: r.name,
          status: r.status,
          client_id: r.client_id,
          client: r.clients?.company_name || null,
          current_stage: names[r.current_stage_template_id] || null,
          owner: r.owner?.full_name || null,
          progress_pct: progress[r.id] ?? null,
          visible_to_client: r.show_to_client === true,
          created_at: r.created_at,
        })),
      };
    },
  },
  {
    name: "get_projects_overview",
    toolset: TOOLSET,
    access: "read",
    title: "Resumen de proyectos",
    description: "Exact project counts: total, by status (active/completed/cancelled) and active projects by current stage. Use this — never your own counting of search results — for any 'how many projects' question.",
    inputSchema: S.obj({}),
    handler: async (_args, { supabase }) => {
      const rows = must(await supabase.from("tracks").select("id, status, current_stage_template_id"), "count projects") || [];
      const by_status = {};
      const stageCounts = {};
      for (const r of rows) {
        by_status[r.status || "unknown"] = (by_status[r.status || "unknown"] || 0) + 1;
        if (r.status === "active") stageCounts[r.current_stage_template_id || "none"] = (stageCounts[r.current_stage_template_id || "none"] || 0) + 1;
      }
      const names = await stageNames(supabase, Object.keys(stageCounts).filter((k) => k !== "none"));
      const active_by_stage = {};
      for (const [k, v] of Object.entries(stageCounts)) {
        const label = k === "none" ? "(no current stage)" : names[k] || k;
        active_by_stage[label] = (active_by_stage[label] || 0) + v;
      }
      return { total: rows.length, by_status, active_by_stage };
    },
  },
  {
    name: "get_project",
    toolset: TOOLSET,
    access: "read",
    title: "Ver proyecto",
    description: "Full context of one project in one call: identity, client, owner, pipeline (current/next stage, days in stage, SLA), tasks, milestones, quotation/payment/inspection/shipment facts, recent conversation, email status, the client's request brief, plus the lists of its sales documents (quotations/proformas/invoices with ids, numbers and totals), purchase orders and client orders. Prefer this for any general question about a project.",
    inputSchema: S.obj({ ...S.project() }),
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args);
      const ctx = await buildProjectContext(supabase, p.id);
      if (!ctx) throw new ToolError("Project not found or not accessible.");
      const [documents, pos, orders] = await Promise.all([
        getQuotations(supabase, p.id),
        supabase.from("purchase_orders").select("id, po_number, status, currency, supplier_id, quotation_id, created_at, suppliers(name)").eq("track_id", p.id).order("created_at", { ascending: false }),
        supabase.from("client_orders").select("id, reference, status, order_date, quotation_id, source, created_at").eq("track_id", p.id).order("created_at", { ascending: false }),
      ]);
      return {
        track_id: p.id,
        ...ctx,
        sales_documents: documents.map((d) => ({ id: d.id, number: d.quote_number, document_type: d.document_type, currency: d.currency, total_amount: d.total_amount, purpose: d.purpose, valid_until: d.valid_until, created_at: d.created_at })),
        purchase_orders: (pos.data || []).map((o) => ({ id: o.id, po_number: o.po_number, status: o.status, currency: o.currency, supplier_id: o.supplier_id, supplier: o.suppliers?.name || null, quotation_id: o.quotation_id, created_at: o.created_at })),
        client_orders: orders.data || [],
      };
    },
  },
  {
    name: "get_project_status",
    toolset: TOOLSET,
    access: "read",
    title: "Estado del proyecto",
    description: "Only the deterministic status facts of a project (stage, days in stage, SLA status, task counts, milestones, quotation/payment/inspection/shipment summary) without conversation or email detail. Cheaper than get_project. Every fact carries a reliability tag; say so when a fact is not reliable.",
    inputSchema: S.obj({ ...S.project() }),
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args);
      const ctx = await buildProjectContext(supabase, p.id);
      if (!ctx) throw new ToolError("Project not found or not accessible.");
      const { recent_conversation, email_threads, ...status } = ctx;
      return { track_id: p.id, ...status };
    },
  },
  {
    name: "get_pipeline",
    toolset: TOOLSET,
    access: "read",
    title: "Etapas del proyecto",
    description: "The project's workflow stages in order, each with status (not_started / in_progress / done / blocked), start, due and completion dates, and its track_stage_id. Use before jump_to_stage to see the stage names.",
    inputSchema: S.obj({ ...S.project() }),
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args, "id, name, status, current_stage_template_id");
      const stages = await projectStages(supabase, p.id);
      const current = stages.find((s) => s.stage_template_id === p.current_stage_template_id) || null;
      return { track_id: p.id, project: p.name, project_status: p.status, current_stage: current?.name || null, stages };
    },
  },
  {
    name: "list_workflows",
    toolset: TOOLSET,
    access: "read",
    title: "Flujos de trabajo",
    description: "The workflow templates (e.g. Service, Product) and their stages in order with SLA days. Use it to learn the stage names before filtering list_projects by stage or moving a project with jump_to_stage, and to choose the workflow when creating a project.",
    inputSchema: S.obj({}),
    handler: async (_args, { supabase }) => {
      const [wf, st] = await Promise.all([
        supabase.from("workflow_templates").select("id, name"),
        supabase.from("stage_templates").select("id, name, order_index, sla_days, required, workflow_template_id").order("order_index"),
      ]);
      if (wf.error) throw new ToolError(`Database error (workflows): ${wf.error.message}`);
      return {
        workflows: (wf.data || []).map((w) => ({
          id: w.id,
          name: w.name,
          stages: (st.data || []).filter((s) => s.workflow_template_id === w.id).map((s) => ({ name: s.name, order_index: s.order_index, sla_days: s.sla_days, required: s.required })),
        })),
      };
    },
  },
  {
    name: "create_project",
    toolset: TOOLSET,
    access: "write",
    title: "Crear proyecto",
    description: "Create a new project for a client — the same RPC as the 'New Project' form (create_track_rpc). Search for the client first (search_clients) and check the client doesn't already have this project (list_projects with the client). workflow: 'Product' (goods to import, 8 stages) or 'Service' (4 stages); see list_workflows. The new project starts hidden from the client portal — use set_project_client_visibility to show it. Returns track_id and its pipeline.",
    inputSchema: S.obj({
      ...S.client(),
      name: S.str("Project name"),
      workflow: S.enum(["Product", "Service"], "Workflow kind"),
      remarks: S.str("Internal notes (optional)"),
      owner_name: S.str("Team member who owns it (optional; defaults to the token's user)"),
    }, ["name", "workflow"]),
    summarize: (a) => `Crear proyecto "${a.name}" (${a.workflow}) para ${a.client_name || a.client_id}`,
    handler: async (args, ctx) => {
      const client = await resolveClient(ctx.supabase, args);
      const r = await runCopilotWrite("create_project", { client_id: client.id, name: args.name, workflow: args.workflow, remarks: args.remarks, owner_name: args.owner_name }, ctx);
      const stages = r.track_id ? await projectStages(ctx.supabase, r.track_id) : [];
      return { ...r, client: client.company_name, stages: stages.map((s) => ({ name: s.name, status: s.status })) };
    },
  },
  {
    name: "update_project",
    toolset: TOOLSET,
    access: "write",
    title: "Editar proyecto",
    description: "Rename a project and/or edit its internal remarks. A rename is also copied to the project's quotations/proformas/invoices (they keep a text copy of the project name), exactly like renaming from the project panel. Cancelled projects can't be edited — reactivate first (set_project_status).",
    inputSchema: S.obj({ ...S.project(), name: S.str("New project name"), remarks: S.str("Internal remarks; empty string clears them") }),
    summarize: (a) => `Editar proyecto ${a.project_name || a.track_id}${a.name ? ` → "${a.name}"` : ""}`,
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args, "id, name, status, remarks");
      if (p.status === "cancelled") throw new ToolError("This project is cancelled — reactivate it first with set_project_status.");
      const out = { track_id: p.id };
      if (typeof args.name === "string" && args.name.trim() && args.name.trim() !== p.name) {
        // Server twin of src/lib/renameProject.js
        const name = args.name.trim();
        must(await supabase.from("tracks").update({ name }).eq("id", p.id), "rename project");
        await supabase.from("quotations").update({ project_name: name }).eq("track_id", p.id); // best effort, as the UI
        out.name = name;
        out.previous_name = p.name;
      }
      if (args.remarks !== undefined) {
        const remarks = (args.remarks || "").trim() || null;
        must(await supabase.from("tracks").update({ remarks }).eq("id", p.id), "update remarks");
        out.remarks = remarks;
      }
      if (Object.keys(out).length === 1) throw new ToolError("Nothing to update: pass name and/or remarks.");
      return out;
    },
  },
  {
    name: "advance_stage",
    toolset: TOOLSET,
    access: "write",
    title: "Completar etapa y avanzar",
    description: "Complete the project's current stage and move to the next one — the 'Complete Stage' button (RPC complete_stage_and_advance). If it was the last stage, the whole project becomes completed. Check open tasks of the stage first (get_project) and tell the user if any remain.",
    inputSchema: S.obj({ ...S.project() }),
    summarize: (a) => `Avanzar etapa del proyecto ${a.project_name || a.track_id}`,
    handler: async (args, ctx) => {
      const p = await resolveProject(ctx.supabase, args);
      const r = await runCopilotWrite("advance_stage", { track_id: p.id }, ctx);
      const pipeline = await projectStages(ctx.supabase, p.id);
      const current = pipeline.find((s) => s.status === "in_progress");
      return { ...r, track_id: p.id, project: p.name, current_stage: current?.name || null };
    },
  },
  {
    name: "jump_to_stage",
    toolset: TOOLSET,
    access: "write",
    title: "Mover proyecto a una etapa",
    description: "Move a project straight to a named stage. Forward: every stage up to it is marked done (RPC jump_to_stage, as 'Jump to stage' in the stage panel). Backward: stages are reset the way dragging the card on the Projects board does (later stages back to not_started). For a single step forward prefer advance_stage. Stage names: get_pipeline.",
    inputSchema: S.obj({ ...S.project(), stage_name: S.str("Target stage name, e.g. 'Production'") }, ["stage_name"]),
    summarize: (a) => `Mover proyecto ${a.project_name || a.track_id} a la etapa "${a.stage_name}"`,
    handler: async (args, { supabase, user }) => {
      const p = await resolveProject(supabase, args, "id, name, status, current_stage_template_id");
      const stages = await projectStages(supabase, p.id);
      if (!stages.length) throw new ToolError("This project has no workflow stages.");
      const target = findStage(stages, args.stage_name);
      if (!target.track_stage_id) throw new ToolError(`The stage "${target.name}" has no row for this project yet — it can't be targeted.`);
      const current = stages.find((s) => s.stage_template_id === p.current_stage_template_id) || null;
      if (current && current.stage_template_id === target.stage_template_id) return { track_id: p.id, current_stage: target.name, note: "Already on that stage." };

      if (!current || target.order_index > current.order_index) {
        // StageDrawer.jsx handleJumpToStage
        must(await supabase.rpc("jump_to_stage", { p_target_track_stage_id: target.track_stage_id }), "jump to stage");
        await activity(supabase, p.id, "stage_completed", { stage: `Saltó a ${target.name}` }, { trackStageId: target.track_stage_id, userId: user.id });
        return { track_id: p.id, project: p.name, from_stage: current?.name || null, current_stage: target.name, direction: "forward" };
      }

      // Backward: server twin of ProjectsPage.jsx handleMoveProject (Kanban drag).
      const rows = must(await supabase.from("track_stages").select("id, status, started_at, completed_at, due_date, stage_template_id, stage_templates(name, sla_days, order_index)").eq("track_id", p.id), "load stages") || [];
      const nowIso = new Date().toISOString();
      const dueFromSla = (sla) => (sla != null ? new Date(Date.now() + sla * 86400000).toISOString().slice(0, 10) : null);
      for (const s of rows) {
        const oi = s.stage_templates?.order_index;
        const next = oi < target.order_index ? "done" : oi === target.order_index ? "in_progress" : "not_started";
        const patch = {};
        if (s.status !== next) patch.status = next;
        if (next === "done" && !s.completed_at) patch.completed_at = nowIso;
        if (next === "in_progress" && !s.started_at) patch.started_at = nowIso;
        if (next === "in_progress" && !s.due_date) patch.due_date = dueFromSla(s.stage_templates?.sla_days);
        if (Object.keys(patch).length) must(await supabase.from("track_stages").update(patch).eq("id", s.id), "update stage");
      }
      must(await supabase.from("tracks").update({ current_stage_template_id: target.stage_template_id }).eq("id", p.id), "set current stage");
      if (current?.name && current.name !== target.name) await activity(supabase, p.id, "stage_changed", { from: current.name, to: target.name }, { userId: user.id });
      return { track_id: p.id, project: p.name, from_stage: current?.name || null, current_stage: target.name, direction: "backward" };
    },
  },
  {
    name: "set_project_status",
    toolset: TOOLSET,
    access: "write",
    title: "Cancelar o reactivar proyecto",
    description: "Cancel a project (status 'cancelled', name gets the '[CANCELLED] ' prefix; data is kept) or reactivate a cancelled one (status 'active', prefix removed) — exactly like the Projects board. A project is 'completed' only by advancing past its last stage (advance_stage), not here. Confirm with the user before cancelling.",
    inputSchema: S.obj({ ...S.project(), status: S.enum(["cancelled", "active"], "cancelled = cancel the project; active = reactivate it") }, ["status"]),
    summarize: (a) => `${a.status === "cancelled" ? "Cancelar" : "Reactivar"} proyecto ${a.project_name || a.track_id}`,
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args, "id, name, status");
      if (args.status === "cancelled") {
        if (p.status === "cancelled") return { track_id: p.id, status: "cancelled", note: "Already cancelled." };
        const name = p.name.startsWith(CANCELLED_PREFIX) ? p.name : `${CANCELLED_PREFIX}${p.name}`;
        must(await supabase.from("tracks").update({ status: "cancelled", name }).eq("id", p.id), "cancel project");
        return { track_id: p.id, status: "cancelled", name };
      }
      if (p.status !== "cancelled") return { track_id: p.id, status: p.status, note: "Not cancelled — nothing to reactivate." };
      const name = p.name.replace(CANCELLED_PREFIX, "");
      must(await supabase.from("tracks").update({ status: "active", name }).eq("id", p.id), "reactivate project");
      return { track_id: p.id, status: "active", name };
    },
  },
  {
    name: "set_project_client_visibility",
    toolset: TOOLSET,
    access: "sensitive",
    title: "Mostrar/ocultar proyecto al cliente",
    description: "Show or hide a project in the client's portal (RPC admin_toggle_track_client_visibility, the eye toggle on the Projects board). When visible, the client sees the project as an order with its stage and the documents published to them. Documents and shipments have their own visibility.",
    inputSchema: S.obj({ ...S.project(), visible: S.bool("true = show in the client portal, false = hide") }, ["visible"]),
    summarize: (a) => `${a.visible ? "Mostrar" : "Ocultar"} el proyecto ${a.project_name || a.track_id} en el portal del cliente`,
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args);
      must(await supabase.rpc("admin_toggle_track_client_visibility", { p_track_id: p.id, p_visible: !!args.visible }), "change visibility");
      return { track_id: p.id, project: p.name, visible_to_client: !!args.visible };
    },
  },
  {
    name: "get_client_request",
    toolset: TOOLSET,
    access: "read",
    title: "Ver requerimiento del cliente",
    description: "What the client asked for in this project (the 'Client request' tab): raw text, links, AI summary (products, quantities, key requirements, budget/terms, open questions), team notes, and attached files with their extracted text (trimmed). Read it before quoting.",
    inputSchema: S.obj({ ...S.project() }),
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args);
      const req = must(await supabase.from("client_requests").select("*").eq("track_id", p.id).maybeSingle(), "load client request");
      if (!req) return { track_id: p.id, project: p.name, client_request: null, note: "No client request recorded for this project yet." };
      const files = must(await supabase.from("client_request_files").select("id, file_name, file_url, description, extraction_status, extracted_text, created_at").eq("client_request_id", req.id).order("created_at"), "load request files") || [];
      return {
        track_id: p.id,
        project: p.name,
        client_request: {
          id: req.id,
          raw_text: req.raw_text,
          links: req.links,
          product_summary: req.product_summary,
          quantity_summary: req.quantity_summary,
          key_requirements: req.key_requirements,
          budget_terms: req.budget_terms,
          open_questions: req.open_questions,
          summary_generated_at: req.summary_generated_at,
          team_notes: req.team_notes,
          updated_at: req.updated_at,
        },
        files: files.map((f) => ({ ...f, extracted_text: f.extracted_text ? (f.extracted_text.length > 3000 ? `${f.extracted_text.slice(0, 3000)}…` : f.extracted_text) : null })),
      };
    },
  },
  {
    name: "update_client_request",
    toolset: TOOLSET,
    access: "write",
    title: "Actualizar requerimiento del cliente",
    description: "Edit the project's client request: the client's raw text, reference links, and the internal team notes (creates the request record if the project has none, as the tab does). Only the fields you send change. Use it to record what a client asked for by email/WhatsApp.",
    inputSchema: S.obj({
      ...S.project(),
      raw_text: S.str("The client's request text (replaces the current text)"),
      links: S.arr({ type: "string" }, "Reference links (replaces the current list)"),
      team_notes: S.str("Internal notes for the team (replaces the current notes)"),
      append_team_note: S.str("Text to ADD at the end of the current team notes instead of replacing them"),
    }),
    summarize: (a) => `Actualizar requerimiento del cliente en ${a.project_name || a.track_id}`,
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args);
      let req = must(await supabase.from("client_requests").select("*").eq("track_id", p.id).maybeSingle(), "load client request");
      if (!req) req = must(await supabase.from("client_requests").insert({ track_id: p.id }).select().single(), "create client request");
      const patch = {};
      if (args.raw_text !== undefined) patch.raw_text = args.raw_text;
      if (args.links !== undefined) patch.links = args.links;
      if (args.team_notes !== undefined) patch.team_notes = args.team_notes;
      if (args.append_team_note) patch.team_notes = [patch.team_notes ?? req.team_notes, args.append_team_note].filter(Boolean).join("\n");
      if (!Object.keys(patch).length) throw new ToolError("Nothing to update: send raw_text, links, team_notes or append_team_note.");
      const row = must(await supabase.from("client_requests").update(patch).eq("id", req.id).select("id, raw_text, links, team_notes").single(), "update client request");
      return { track_id: p.id, project: p.name, client_request: row };
    },
  },
];
