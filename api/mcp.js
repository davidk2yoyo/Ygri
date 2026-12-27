import { authenticateMcp, AuthError } from "./_lib/mcp/auth.js";
import { handleRpcBody, SERVER_INFO } from "./_lib/mcp/protocol.js";

// Ygri MCP server — lets external agents (ChatGPT, Hermes, Claude, n8n, …) read and work the CRM.
//   URL:   https://<ygri-domain>/api/mcp            (optionally ?toolsets=tasks,clients)
//   Auth:  Authorization: Bearer ygri_…            (Ygri → Settings → Agents / MCP)
// Setup and the agent guide: docs/mcp/README.md and docs/mcp/agent-guide.md.

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, X-Ygri-Key");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, WWW-Authenticate");
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : null;
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();

  if (req.method === "GET") {
    // No server-initiated SSE stream in stateless mode; a browser visit gets a short hint instead.
    const wantsSse = (req.headers.accept || "").includes("text/event-stream");
    if (wantsSse) return res.status(405).setHeader("Allow", "POST").end();
    return res.status(200).json({ ...SERVER_INFO, transport: "streamable-http (stateless, POST only)", docs: "docs/mcp/README.md" });
  }
  if (req.method !== "POST") return res.status(405).setHeader("Allow", "POST, GET, OPTIONS").end();

  let body;
  try {
    body = await readBody(req);
  } catch {
    return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }

  let auth;
  try {
    auth = await authenticateMcp(req);
  } catch (e) {
    const status = e instanceof AuthError ? e.status : 500;
    if (status === 401) res.setHeader("WWW-Authenticate", 'Bearer realm="ygri", error="invalid_token"');
    const id = Array.isArray(body) ? null : body?.id ?? null;
    return res.status(status).json({ jsonrpc: "2.0", id, error: { code: status === 401 ? -32001 : -32603, message: e.message } });
  }

  const url = new URL(req.url || "/", "http://x");
  const toolsetsParam = req.query?.toolsets || url.searchParams.get("toolsets");
  const proto = req.headers["x-forwarded-proto"] || "https";
  const ctx = {
    ...auth,
    origin: req.headers.host ? `${proto}://${req.headers.host}` : "",
    requestedToolsets: toolsetsParam ? String(toolsetsParam).split(",").map((s) => s.trim()).filter(Boolean) : null,
  };

  const out = await handleRpcBody(body, ctx);
  if (out === null) return res.status(202).end(); // only notifications/responses were sent
  res.setHeader("Content-Type", "application/json");
  return res.status(200).send(JSON.stringify(out));
}
