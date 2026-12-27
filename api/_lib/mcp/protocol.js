import { readDoc } from "./docs.js";
import { toolsFor, getTool, TOOLSETS } from "./registry.js";
import { runTool } from "./runTool.js";
import { ToolError } from "./helpers.js";

// MCP over "Streamable HTTP" in its stateless form: every POST carries one JSON-RPC message
// (or a batch) and gets a plain application/json answer. No sessions, no SSE stream — which is
// exactly what a Vercel serverless function can do, and what every MCP client accepts.

export const SERVER_INFO = { name: "ygri-crm", title: "Ygri CRM", version: "1.0.0" };
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `Ygri is the CRM of an import/trade company in Colombia (clients ⇄ Chinese/international suppliers).
Before anything else, read the guide once: call the tool ygri_guide (or read the resource ygri://guide).
Key rules: a project is a "track"; quotations, proformas and invoices are ONE table (document_type); search before you create; pass names when you don't know ids; dates are YYYY-MM-DD in America/Bogota; never invent prices, quantities or dates.
Some actions return status "pending_approval": they wait for the user's approval in Ygri — tell the user, don't retry.`;

const RESOURCES = [
  { uri: "ygri://guide", name: "agent-guide", title: "Guía de Ygri para agentes", description: "How the business and the CRM work, workflows step by step, and the rules an agent must follow.", mimeType: "text/markdown", file: "agent-guide.md" },
  { uri: "ygri://tools", name: "tools", title: "Catálogo de herramientas", description: "Every tool with its parameters, grouped by area.", mimeType: "text/markdown", file: "tools.md" },
];

const PROMPTS = [
  {
    name: "revision_diaria",
    title: "Revisión diaria",
    description: "Morning review: what's overdue, what's due, what clients and suppliers are waiting for.",
    arguments: [],
    text: () => "Run my daily Ygri review: call get_dashboard, then list overdue tasks, tasks due this week, client orders and customer cases waiting for us, emails that need an answer, production items late vs. their expected date, and client invoices with a pending balance. End with a short prioritized list of what I should do today. Propose tasks for anything without an owner, but ask before creating them.",
  },
  {
    name: "seguimiento_proyecto",
    title: "Seguimiento de un proyecto",
    description: "Full follow-up of one project: stage, tasks, documents, production, payments, shipment.",
    arguments: [{ name: "proyecto", description: "Project or client name", required: true }],
    text: (a) => `Give me a complete follow-up of the project "${a.proyecto}": find it (search_projects), then get_project, its documents (list_sales_documents), purchase orders and production status, payments/balance, packing list and shipments. Tell me what is blocking it and the next 3 concrete actions.`,
  },
  {
    name: "pedido_a_proforma",
    title: "Pedido del cliente → proforma",
    description: "Turn a client order into a proforma and purchase orders.",
    arguments: [{ name: "pedido", description: "Client order reference or client name", required: true }],
    text: (a) => `Process the client order "${a.pedido}": find it (list_client_orders / get_client_order), check every line has a supplier and a client price, then create (or append to) the proforma for its project, and prepare the purchase orders per supplier. Show me a summary before each write.`,
  },
];

const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id, code, message, data) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });

function toolListEntry(t) {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema || { type: "object", properties: {} },
    annotations: {
      title: t.title,
      readOnlyHint: t.access === "read",
      destructiveHint: !!t.destructive,
      idempotentHint: t.access === "read",
      openWorldHint: false,
    },
  };
}

function toolResult(data) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  const out = { content: [{ type: "text", text }] };
  if (data && typeof data === "object" && !Array.isArray(data)) out.structuredContent = data;
  return out;
}

// ctx = { supabase, user, token, origin, requestedToolsets }
export async function handleRpcMessage(msg, ctx) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(msg?.id, -32600, "Invalid Request");
  }
  const isNotification = msg.id === undefined || msg.id === null;
  const { method, params = {} } = msg;

  try {
    switch (method) {
      case "initialize": {
        const requested = params.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
        return rpcResult(msg.id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return isNotification ? null : rpcResult(msg.id, {});
      case "tools/list":
        return rpcResult(msg.id, { tools: toolsFor(ctx.token, ctx.requestedToolsets).map(toolListEntry) });
      case "tools/call": {
        const name = params.name;
        const visible = toolsFor(ctx.token, ctx.requestedToolsets).some((t) => t.name === name);
        const tool = visible ? getTool(name) : null;
        if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
        try {
          const data = await runTool(tool, params.arguments || {}, ctx);
          return rpcResult(msg.id, toolResult(data));
        } catch (e) {
          // Tool failures are results the model can read and recover from, not protocol errors.
          const body = e instanceof ToolError ? { error: e.message, ...(e.details ? { details: e.details } : {}) } : { error: `Unexpected error: ${e.message}` };
          if (!(e instanceof ToolError)) console.error(`[mcp] ${name}`, e);
          return rpcResult(msg.id, { ...toolResult(body), isError: true });
        }
      }
      case "resources/list":
        return rpcResult(msg.id, { resources: RESOURCES.map(({ file, ...r }) => r) });
      case "resources/templates/list":
        return rpcResult(msg.id, { resourceTemplates: [] });
      case "resources/read": {
        const r = RESOURCES.find((x) => x.uri === params.uri);
        if (!r) return rpcError(msg.id, -32002, `Resource not found: ${params.uri}`);
        const text = (await readDoc(r.file)) || "(document not found on the server)";
        return rpcResult(msg.id, { contents: [{ uri: r.uri, mimeType: r.mimeType, text }] });
      }
      case "prompts/list":
        return rpcResult(msg.id, { prompts: PROMPTS.map(({ text, ...p }) => p) });
      case "prompts/get": {
        const p = PROMPTS.find((x) => x.name === params.name);
        if (!p) return rpcError(msg.id, -32602, `Unknown prompt: ${params.name}`);
        return rpcResult(msg.id, { description: p.description, messages: [{ role: "user", content: { type: "text", text: p.text(params.arguments || {}) } }] });
      }
      case "logging/setLevel":
        return rpcResult(msg.id, {});
      default:
        if (method.startsWith("notifications/")) return null;
        return isNotification ? null : rpcError(msg.id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    console.error("[mcp]", method, e);
    return isNotification ? null : rpcError(msg.id, -32603, e.message || "Internal error");
  }
}

export async function handleRpcBody(body, ctx) {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpcMessage(m, ctx)))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleRpcMessage(body, ctx);
}

export { TOOLSETS };
