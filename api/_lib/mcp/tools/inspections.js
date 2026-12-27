// Supplier/factory inspection reports (InspectionReportsPage.jsx, InspectionReportEditorPage.jsx).
// Inspection status comes ONLY from inspection_reports.status — never from the project stage.
// Reports are written by people in the editor (blocks with photos, scores, conclusions); agents
// can read them and open an empty draft, nothing more.
import { S, ToolError, must, clampLimit, assertDate, resolveProject, appUrl, isUuid } from "../helpers.js";

const TOOLSET = "inspections";
const STATUSES = ["draft", "approved", "approved_with_observations", "rejected"];
const FIELDS = "id, report_number, title, status, supplier_name, inspector_name, visit_date, language, track_id, created_at";

async function loadReport(supabase, { report_id, report_number }) {
  if (report_id) {
    if (!isUuid(report_id)) throw new ToolError("report_id must be a uuid — use list_inspection_reports, or pass report_number.");
    const r = must(await supabase.from("inspection_reports").select(`${FIELDS}, tracks(name)`).eq("id", report_id).maybeSingle(), "load report");
    if (!r) throw new ToolError(`No inspection report with id ${report_id}.`);
    return r;
  }
  if (!report_number) throw new ToolError("Pass report_id or report_number.");
  const r = must(await supabase.from("inspection_reports").select(`${FIELDS}, tracks(name)`).eq("report_number", report_number.trim()).maybeSingle(), "load report");
  if (!r) throw new ToolError(`No inspection report numbered ${report_number}.`);
  return r;
}

const shape = (r, ctx) => ({
  report_id: r.id,
  report_number: r.report_number,
  title: r.title,
  status: r.status || "draft",
  supplier: r.supplier_name,
  inspector: r.inspector_name,
  visit_date: r.visit_date,
  language: r.language,
  track_id: r.track_id,
  project: r.tracks?.name ?? undefined,
  created_at: r.created_at,
  public_link: r.report_number ? appUrl(ctx, `/r/${encodeURIComponent(r.report_number)}`) : null,
});

export const tools = [
  {
    name: "list_inspection_reports",
    toolset: TOOLSET,
    access: "read",
    title: "Listar reportes de inspección",
    description: "List inspection reports (factory/product inspections), newest first, optionally for one project, by status (draft, approved, approved_with_observations, rejected) or supplier name. The status here is the ONLY source of truth for whether goods passed inspection — never infer it from the project stage.",
    inputSchema: S.obj({ ...S.project(), status: S.enum(STATUSES, "Only this status"), supplier_name: S.str("Part of the supplier name"), limit: S.limit(25, 100) }),
    handler: async (args, ctx) => {
      let q = ctx.supabase.from("inspection_reports").select(`${FIELDS}, tracks(name)`).order("created_at", { ascending: false });
      if (args.track_id || args.project_name) {
        const p = await resolveProject(ctx.supabase, args);
        q = q.eq("track_id", p.id);
      }
      if (args.status) q = q.eq("status", args.status);
      if (args.supplier_name) q = q.ilike("supplier_name", `%${args.supplier_name}%`);
      const rows = must(await q.limit(clampLimit(args.limit, 25, 100)), "list reports") || [];
      return { reports: rows.map((r) => shape(r, ctx)) };
    },
  },
  {
    name: "get_inspection_report",
    toolset: TOOLSET,
    access: "read",
    title: "Ver reporte de inspección",
    description: "One inspection report: status, supplier, inspector, visit date, the conclusion (summary, positives, risks, recommendations, recommended action), the scoring sections, the defects found, which other sections it has, and its public link (/r/<number>) that can be shared with the client.",
    inputSchema: S.obj({ report_id: S.str("Report id"), report_number: S.str("Report number — used when report_id is not known") }),
    handler: async (args, ctx) => {
      const r = await loadReport(ctx.supabase, args);
      const blocks = must(await ctx.supabase.from("report_blocks").select("type, content, sort_order").eq("report_id", r.id).order("sort_order"), "load report blocks") || [];
      const conclusion = blocks.find((b) => b.type === "conclusion")?.content || null;
      const scoring = blocks.filter((b) => b.type === "scoring").map((b) => b.content);
      const defects = blocks.filter((b) => b.type === "defects").flatMap((b) => (b.content?.items || []).map(({ photo_url, ...d }) => d));
      const sections = blocks.reduce((acc, b) => ({ ...acc, [b.type]: (acc[b.type] || 0) + 1 }), {});
      return { ...shape(r, ctx), conclusion, scoring, defects, sections };
    },
  },
  {
    name: "create_inspection_report",
    toolset: TOOLSET,
    access: "write",
    title: "Crear borrador de inspección",
    description: "Open a new, empty inspection report draft (as the 'New Report' button): title, supplier, inspector, visit date and optionally the project. The report number is assigned automatically. The inspector fills it in Ygri's editor afterwards; agents can't write its content or approve it.",
    inputSchema: S.obj({
      title: S.str("Report title, e.g. 'Pre-shipment inspection — LED panels'"),
      supplier_name: S.str("Supplier / factory name"),
      inspector_name: S.str("Inspector name"),
      visit_date: S.date("Visit date, YYYY-MM-DD"),
      ...S.project(),
    }, ["title"]),
    summarize: (a) => `Crear borrador de inspección "${a.title}"`,
    handler: async (args, ctx) => {
      const title = (args.title || "").trim();
      if (!title) throw new ToolError("title is required.");
      const payload = {
        title,
        supplier_name: args.supplier_name?.trim() || null,
        visit_date: assertDate(args.visit_date, "visit_date"),
        inspector_name: args.inspector_name?.trim() || null,
      };
      if (args.track_id || args.project_name) payload.track_id = (await resolveProject(ctx.supabase, args)).id;
      const row = must(await ctx.supabase.from("inspection_reports").insert(payload).select(FIELDS).single(), "create report");
      return shape(row, ctx);
    },
  },
];
