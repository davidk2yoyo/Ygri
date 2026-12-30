import { ToolError } from "./helpers.js";

// Runs one tool call with the token's permissions:
//   read-scope token  → only read tools
//   write-scope token → read + write run directly; sensitive tools (and write tools whose
//                       needsApproval(args, ctx) says so) are queued for approval
//   full-scope token  → everything runs directly
// Writes are logged to ai_executions (model = "mcp") so they show in AI Management → Executions.

export async function runTool(tool, args, ctx, { approved = false } = {}) {
  const scope = ctx.token?.scope || "read";
  if (tool.access !== "read" && scope === "read") {
    throw new ToolError(`This token is read-only, so "${tool.name}" is not allowed. Ask the user for a token with write scope.`);
  }

  if (scope !== "full" && !approved) {
    // A write tool can ask for approval case by case (e.g. editing a document the client can
    // already see) through needsApproval(args, ctx) → true.
    const needs = tool.access === "sensitive" || (tool.access === "write" && tool.needsApproval && (await tool.needsApproval(args || {}, ctx)));
    if (needs) return queueForApproval(tool, args, ctx);
  }

  const started = Date.now();
  let result;
  let error = null;
  try {
    result = await tool.handler(args || {}, ctx);
    return result;
  } catch (e) {
    error = e;
    throw e;
  } finally {
    if (tool.access !== "read") await audit(tool, args, ctx, { result, error, latency: Date.now() - started, approved });
  }
}

async function queueForApproval(tool, args, ctx) {
  const { reason, ...rest } = args || {};
  let summary = tool.title;
  try {
    // describe(args, ctx) may look things up (names, current values) so the approver sees
    // what changes; summarize(args) is the synchronous fallback.
    if (tool.summarize) summary = tool.summarize(rest) || summary;
  } catch {
    // a summary is a nicety — never fail the call over it
  }
  try {
    if (tool.describe) summary = (await tool.describe(rest, ctx)) || summary;
  } catch {
    // keep the summarize() line
  }
  const { data, error } = await ctx.supabase
    .from("mcp_pending_actions")
    .insert({ user_id: ctx.user.id, token_id: ctx.token?.id || null, token_name: ctx.token?.name || null, tool: tool.name, arguments: rest, summary, reason: reason || null })
    .select("id, expires_at")
    .single();
  if (error) throw new ToolError(`Could not queue "${tool.name}" for approval: ${error.message}`);
  return {
    status: "pending_approval",
    approval_id: data.id,
    summary,
    message: `"${summary}" needs the user's approval before it runs. It is waiting in Ygri → Settings → Agents / MCP. Tell the user, and check later with get_approval_status (approval_id ${data.id}). Do NOT retry the same call.`,
    expires_at: data.expires_at,
  };
}

async function audit(tool, args, ctx, { result, error, latency, approved }) {
  try {
    const short = (v) => {
      const s = typeof v === "string" ? v : JSON.stringify(v ?? null);
      return s.length > 4000 ? `${s.slice(0, 4000)}…` : s;
    };
    await ctx.supabase.from("ai_executions").insert({
      user_id: ctx.user.id,
      model: "mcp",
      prompt_key: "mcp",
      context_providers_used: [`mcp:${ctx.token?.name || "token"}`],
      tools_called: [{ tool: tool.name, type: tool.access, arguments: args || {}, approved_via_queue: approved }],
      result: error ? null : short(result),
      error: error ? short(error.message) : null,
      latency_ms: latency,
    });
  } catch {
    // auditing is best-effort; never fail the user's action because of it
  }
}
