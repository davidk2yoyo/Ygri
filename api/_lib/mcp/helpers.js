import { fuzzySearch } from "../ai/textMatch.js";
import { createProjectActivityServer } from "../ai/projectActivityServer.js";

// Shared building blocks for every MCP tool module (api/_lib/mcp/tools/*.js).
// Conventions:
//   - A tool handler returns plain JSON-serializable data. On a user-fixable problem it throws
//     ToolError with a message the AGENT can act on (what was wrong + what to do next).
//   - Anything that accepts an entity accepts its id OR its name (resolve* below): agents
//     usually know names, not uuids. An ambiguous name is an error that lists the candidates.
//   - Writes reuse the exact same tables/RPCs/side effects the Ygri UI uses.

export const ORG_TIMEZONE = "America/Bogota";
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class ToolError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

export const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);

export function todayInOrg() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function assertDate(value, field) {
  if (value == null || value === "") return null;
  if (!DATE_RE.test(value)) throw new ToolError(`${field} must be a date in YYYY-MM-DD format (got "${value}").`);
  return value;
}

export const clampLimit = (n, def = 25, max = 100) => Math.max(1, Math.min(parseInt(n) || def, max));

// Unwraps a supabase-js result; throws a ToolError with context on error.
export function must({ data, error }, what = "query") {
  if (error) throw new ToolError(`Database error (${what}): ${error.message}`);
  return data;
}

// Only the fields the caller actually sent. undefined = leave as is; null = clear the value.
export function patchFrom(args, fields) {
  const patch = {};
  for (const f of fields) {
    if (args[f] === undefined) continue;
    patch[f] = typeof args[f] === "string" ? args[f].trim() : args[f];
  }
  return patch;
}

export const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
export const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Public base URL of the Ygri app, for links agents can share (public quotation pages, etc.).
export function appUrl(ctx, path = "") {
  const base = process.env.YGRI_APP_URL || ctx?.origin || "";
  return `${base.replace(/\/$/, "")}${path}`;
}

export const activity = createProjectActivityServer;

// ---------------------------------------------------------------- entity resolution

async function resolveByIdOrName(supabase, { table, nameColumn, id, name, select, label, extraSearch }) {
  if (id) {
    if (!isUuid(id)) {
      // An agent passing a name in the id field is the most common mistake — treat it as a name.
      name = name || id;
    } else {
      const row = must(await supabase.from(table).select(select).eq("id", id).maybeSingle(), `load ${label}`);
      if (!row) throw new ToolError(`No ${label} with id ${id}. Search first (e.g. search_${table}) and use an id from the results.`);
      return row;
    }
  }
  if (!name?.trim()) throw new ToolError(`A ${label} is required: pass its id or its name.`);
  const rows = must(await supabase.from(table).select(select).limit(2000), `search ${label}`);
  const candidates = extraSearch ? rows.map((r) => ({ ...r, _s: extraSearch(r) })) : rows;
  const matches = fuzzySearch(name, candidates, { key: extraSearch ? "_s" : nameColumn, limit: 6 });
  if (!matches.length) throw new ToolError(`No ${label} matches "${name}". Check the spelling or create it first.`);
  const exact = matches.filter((m) => normalize(m[nameColumn]) === normalize(name));
  if (exact.length === 1) return strip(exact[0]);
  if (matches.length === 1) return strip(matches[0]);
  throw new ToolError(`"${name}" matches more than one ${label}. Ask the user which one, or call again with its id.`, {
    candidates: matches.map((m) => ({ id: m.id, name: m[nameColumn] })),
  });
}

const normalize = (t) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const strip = (r) => {
  if (!r || !("_s" in r)) return r;
  const { _s, ...rest } = r;
  return rest;
};

export const resolveClient = (supabase, { client_id, client_name }, select = "id, company_name") =>
  resolveByIdOrName(supabase, { table: "clients", nameColumn: "company_name", id: client_id, name: client_name, select, label: "client" });

export const resolveSupplier = (supabase, { supplier_id, supplier_name }, select = "id, name") =>
  resolveByIdOrName(supabase, { table: "suppliers", nameColumn: "name", id: supplier_id, name: supplier_name, select, label: "supplier" });

// Projects are matched on "project name + client name" so "the Guía Cereza project" works.
export const resolveProject = (supabase, { track_id, project_name }, select = "id, name, status, client_id, clients(company_name)") =>
  resolveByIdOrName(supabase, {
    table: "tracks",
    nameColumn: "name",
    id: track_id,
    name: project_name,
    select: select.includes("clients(") ? select : `${select}, clients(company_name)`,
    label: "project",
    extraSearch: (r) => `${r.name} ${r.clients?.company_name || ""}`,
  });

// Team members (profiles). Returns null when nothing was asked for.
export async function resolveTeamMember(supabase, { user_id, name }) {
  if (!user_id && !name) return null;
  if (user_id && isUuid(user_id)) {
    const row = must(await supabase.from("profiles").select("id, full_name, role").eq("id", user_id).maybeSingle(), "load team member");
    if (!row) throw new ToolError(`No team member with id ${user_id}. Use list_team_members.`);
    return row;
  }
  const q = name || user_id;
  const rows = must(await supabase.from("profiles").select("id, full_name, role").neq("role", "inspector"), "list team");
  const matches = fuzzySearch(q, rows, { key: "full_name", limit: 5 });
  if (matches.length === 1) return matches[0];
  if (!matches.length) throw new ToolError(`No team member matches "${q}". Use list_team_members to see who exists.`);
  const exact = matches.filter((m) => normalize(m.full_name) === normalize(q));
  if (exact.length === 1) return exact[0];
  throw new ToolError(`"${q}" matches more than one team member.`, { candidates: matches.map((m) => ({ id: m.id, name: m.full_name })) });
}

// The current (in-progress) track_stages row of a project — tasks and stage moves hang off it.
export async function currentTrackStage(supabase, trackId) {
  const track = must(await supabase.from("tracks").select("id, current_stage_template_id, workflow_template_id").eq("id", trackId).maybeSingle(), "load project");
  if (!track) throw new ToolError("Project not found.");
  const stages = must(await supabase.from("track_stages").select("id, stage_template_id, status").eq("track_id", trackId), "load stages") || [];
  let stage = track.current_stage_template_id ? stages.find((s) => s.stage_template_id === track.current_stage_template_id) : null;
  if (!stage) stage = stages.find((s) => s.status === "in_progress") || null;
  return stage;
}

// Small JSON Schema builders so tool definitions stay readable.
export const S = {
  str: (description, extra = {}) => ({ type: "string", description, ...extra }),
  num: (description, extra = {}) => ({ type: "number", description, ...extra }),
  int: (description, extra = {}) => ({ type: "integer", description, ...extra }),
  bool: (description) => ({ type: "boolean", description }),
  date: (description = "Date, YYYY-MM-DD") => ({ type: "string", description, pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  enum: (values, description) => ({ type: "string", enum: values, description }),
  arr: (items, description) => ({ type: "array", items, description }),
  obj: (properties, required = [], description) => ({ type: "object", properties, required, additionalProperties: false, ...(description ? { description } : {}) }),
  // Standard "id or name" pairs.
  client: () => ({ client_id: { type: "string", description: "Client id (uuid)" }, client_name: { type: "string", description: "Client company name — used when client_id is not known" } }),
  supplier: () => ({ supplier_id: { type: "string", description: "Supplier id (uuid)" }, supplier_name: { type: "string", description: "Supplier name — used when supplier_id is not known" } }),
  project: () => ({ track_id: { type: "string", description: "Project id (uuid). Projects are 'tracks' in the database." }, project_name: { type: "string", description: "Project name (optionally with the client name) — used when track_id is not known" } }),
  limit: (def = 25, max = 100) => ({ type: "integer", description: `Max rows (default ${def}, max ${max})`, minimum: 1, maximum: max }),
};

// ---------------------------------------------------------------- reuse of Copilot write tools
// The Copilot (api/_lib/ai/tools/writeTools.js) already has validated writes for clients,
// suppliers, projects, tasks, shipments and stage moves. MCP tools call the same validate() +
// execute() pair so an agent's write is identical to a Copilot/UI one. Warnings are returned;
// validation errors become a ToolError.
import { WRITE_TOOLS as COPILOT_WRITE_TOOLS } from "../ai/tools/writeTools.js";

export async function runCopilotWrite(key, args, ctx) {
  const tool = COPILOT_WRITE_TOOLS.find((t) => t.key === key);
  if (!tool) throw new ToolError(`Internal: Copilot tool ${key} not found`);
  const cctx = { supabase: ctx.supabase, userId: ctx.user.id };
  const v = await tool.validate(args, cctx);
  if (!v.valid) throw new ToolError(v.errors.join(" "), v.warnings?.length ? { warnings: v.warnings } : undefined);
  const result = await tool.execute(v.resolvedArgs, cctx);
  return { ok: true, ...(result && typeof result === "object" ? result : { result }), ...(v.warnings?.length ? { warnings: v.warnings } : {}) };
}
