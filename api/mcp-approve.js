import { authenticateRequest, sendError, HttpError } from "./_lib/ai/supabaseServer.js";
import { getTool } from "./_lib/mcp/registry.js";
import { runTool } from "./_lib/mcp/runTool.js";

// Approve or reject an action an agent queued through the MCP server (mcp_pending_actions).
// Called from Ygri (Settings → Agents / MCP) with the signed-in user's own session; approving
// runs the tool now, as that user, exactly as if the agent had a full-scope token.
//   POST { id, decision: "approve" | "reject" }
export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    const auth = await authenticateRequest(req);
    const { id, decision } = req.body || {};
    if (!id || !["approve", "reject"].includes(decision)) throw new HttpError(400, "Send { id, decision: 'approve' | 'reject' }");

    const { data: action, error } = await auth.supabase.from("mcp_pending_actions").select("*").eq("id", id).maybeSingle();
    if (error || !action) throw new HttpError(404, "Pending action not found");
    if (action.user_id !== auth.userId) throw new HttpError(403, "Only the owner of this action can decide on it");
    if (action.status !== "pending") throw new HttpError(409, `This action is already ${action.status}`);

    if (new Date(action.expires_at).getTime() < Date.now()) {
      await auth.supabase.from("mcp_pending_actions").update({ status: "expired" }).eq("id", id);
      throw new HttpError(410, "This action expired — ask the agent to request it again");
    }

    const now = new Date().toISOString();
    if (decision === "reject") {
      await auth.supabase.from("mcp_pending_actions").update({ status: "rejected", decided_at: now }).eq("id", id);
      return res.status(200).json({ id, status: "rejected" });
    }

    // Claim it first so a double click can't run it twice.
    const { data: claimed } = await auth.supabase
      .from("mcp_pending_actions")
      .update({ status: "approved", decided_at: now })
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (!claimed?.length) throw new HttpError(409, "This action was already decided");

    const tool = getTool(action.tool);
    if (!tool) {
      await auth.supabase.from("mcp_pending_actions").update({ status: "failed", error: "Unknown tool" }).eq("id", id);
      throw new HttpError(400, `Unknown tool ${action.tool}`);
    }

    const ctx = {
      supabase: auth.supabase,
      user: { id: auth.userId, email: auth.email, fullName: auth.fullName, role: auth.role },
      token: { id: action.token_id, name: action.token_name || "approval", scope: "full" },
      origin: req.headers.host ? `${req.headers["x-forwarded-proto"] || "https"}://${req.headers.host}` : "",
    };
    try {
      const result = await runTool(tool, action.arguments || {}, ctx, { approved: true });
      await auth.supabase.from("mcp_pending_actions").update({ status: "executed", executed_at: new Date().toISOString(), result }).eq("id", id);
      return res.status(200).json({ id, status: "executed", result });
    } catch (e) {
      await auth.supabase.from("mcp_pending_actions").update({ status: "failed", executed_at: new Date().toISOString(), error: e.message }).eq("id", id);
      return res.status(200).json({ id, status: "failed", error: e.message });
    }
  } catch (err) {
    sendError(res, err);
  }
}
