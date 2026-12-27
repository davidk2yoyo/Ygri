// Framework-free tests for the Ygri MCP server: protocol, token scopes, the approval queue,
// tool-definition sanity and the shared total formula. No database: a fake supabase client
// records what would be written. Run with: node scripts/test-mcp.mjs
import assert from "node:assert/strict";
import { handleRpcMessage, handleRpcBody } from "../api/_lib/mcp/protocol.js";
import { ALL_TOOLS, toolsFor, TOOLSETS } from "../api/_lib/mcp/registry.js";
import { lineValue, documentTotal, documentBreakdown } from "../src/lib/quotationTotals.js";

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok  - ${name}`);
    passed++;
  } catch (e) {
    console.error(`FAIL - ${name}\n      ${e.message}`);
    failures.push(name);
    process.exitCode = 1;
  }
}

// Chainable fake of the supabase-js query builder. Every call is recorded; awaiting resolves to
// { data, error } from `responder(state)`.
function fakeSupabase(responder = () => ({ data: [], error: null })) {
  const log = [];
  const builder = (state) =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            const res = responder(state);
            log.push(state);
            return (ok, ko) => Promise.resolve(res).then(ok, ko);
          }
          return (...args) => builder({ ...state, calls: [...state.calls, [prop, args]] });
        },
      },
    );
  return {
    log,
    from: (table) => builder({ table, calls: [] }),
    rpc: (fn, args) => builder({ rpc: fn, args, calls: [] }),
  };
}

const ctxFor = (scope, supabase = fakeSupabase()) => ({
  supabase,
  user: { id: "00000000-0000-0000-0000-000000000001", fullName: "Test User", email: "t@example.com", role: "staff" },
  token: { id: "tok", name: "test", scope, toolsets: null },
  origin: "https://ygri.example",
});
const call = (ctx, name, args = {}, id = 1) => handleRpcMessage({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, ctx);

// ---------------------------------------------------------------- protocol
await test("initialize negotiates a supported protocol version and announces tools/resources/prompts", async () => {
  const r = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }, ctxFor("read"));
  assert.equal(r.result.protocolVersion, "2025-06-18");
  assert.ok(r.result.capabilities.tools && r.result.capabilities.resources && r.result.capabilities.prompts);
  assert.ok(r.result.instructions.includes("ygri_guide"));
});

await test("initialize with an unknown version answers with the latest supported one", async () => {
  const r = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, ctxFor("read"));
  assert.equal(r.result.protocolVersion, "2025-11-25");
});

await test("notifications get no response; unknown methods get -32601; ping works", async () => {
  assert.equal(await handleRpcMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ctxFor("read")), null);
  const r = await handleRpcMessage({ jsonrpc: "2.0", id: 7, method: "nope" }, ctxFor("read"));
  assert.equal(r.error.code, -32601);
  const p = await handleRpcMessage({ jsonrpc: "2.0", id: 8, method: "ping" }, ctxFor("read"));
  assert.deepEqual(p.result, {});
});

await test("batch bodies return one answer per request, none for notifications", async () => {
  const out = await handleRpcBody([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }], ctxFor("read"));
  assert.equal(out.length, 1);
});

await test("invalid JSON-RPC is rejected with -32600", async () => {
  const r = await handleRpcMessage({ id: 1, method: "ping" }, ctxFor("read"));
  assert.equal(r.error.code, -32600);
});

// ---------------------------------------------------------------- scopes
await test("read-scope tokens only list read tools", async () => {
  const r = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, ctxFor("read"));
  assert.ok(r.result.tools.length > 0);
  for (const t of r.result.tools) assert.equal(t.annotations.readOnlyHint, true, `${t.name} listed for a read token`);
});

await test("write-scope tokens list every tool", async () => {
  const r = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, ctxFor("write"));
  assert.equal(r.result.tools.length, ALL_TOOLS.length);
});

await test("toolsets restrict the list but always keep general", async () => {
  const list = toolsFor({ scope: "full", toolsets: ["tasks"] });
  assert.ok(list.every((t) => t.toolset === "tasks" || t.toolset === "general"));
  assert.ok(list.some((t) => t.name === "ygri_guide"));
  const both = toolsFor({ scope: "full", toolsets: ["tasks", "sales"] }, ["tasks"]);
  assert.ok(both.every((t) => t.toolset === "tasks" || t.toolset === "general"));
});

await test("a read token cannot call a write tool (not even listed → unknown tool)", async () => {
  const r = await call(ctxFor("read"), "create_task", { title: "x" });
  assert.equal(r.error.code, -32602);
});

await test("a sensitive tool with a write token is queued, not run", async () => {
  const sensitive = ALL_TOOLS.find((t) => t.access === "sensitive");
  assert.ok(sensitive, "there is at least one sensitive tool");
  let ran = false;
  const original = sensitive.handler;
  sensitive.handler = async () => {
    ran = true;
    return {};
  };
  const sb = fakeSupabase((s) => (s.table === "mcp_pending_actions" ? { data: { id: "appr-1", expires_at: "2030-01-01" }, error: null } : { data: [], error: null }));
  try {
    const r = await call(ctxFor("write", sb), sensitive.name, { reason: "because" });
    assert.equal(ran, false);
    assert.equal(r.result.structuredContent.status, "pending_approval");
    assert.equal(r.result.structuredContent.approval_id, "appr-1");
    const insert = sb.log.find((s) => s.table === "mcp_pending_actions");
    const [, [row]] = insert.calls.find(([op]) => op === "insert");
    assert.equal(row.tool, sensitive.name);
    assert.equal(row.reason, "because");
    assert.ok(!("reason" in row.arguments), "reason is not passed to the tool");
  } finally {
    sensitive.handler = original;
  }
});

await test("a sensitive tool with a full token runs directly and is audited", async () => {
  const sensitive = ALL_TOOLS.find((t) => t.access === "sensitive");
  const original = sensitive.handler;
  sensitive.handler = async () => ({ done: true });
  const sb = fakeSupabase();
  try {
    const r = await call(ctxFor("full", sb), sensitive.name, {});
    assert.equal(r.result.structuredContent.done, true);
    assert.ok(sb.log.some((s) => s.table === "ai_executions"), "write was logged to ai_executions");
  } finally {
    sensitive.handler = original;
  }
});

await test("a write tool whose needsApproval says yes is queued on a write token, runs on a full token", async () => {
  const tool = ALL_TOOLS.find((t) => t.access === "write");
  const original = { handler: tool.handler, needsApproval: tool.needsApproval };
  let ran = 0;
  tool.handler = async () => { ran++; return { done: true }; };
  tool.needsApproval = async () => true;
  const sb = fakeSupabase((s) => (s.table === "mcp_pending_actions" ? { data: { id: "appr-2", expires_at: "2030-01-01" }, error: null } : { data: [], error: null }));
  try {
    const queued = await call(ctxFor("write", sb), tool.name, {});
    assert.equal(queued.result.structuredContent.status, "pending_approval");
    assert.equal(ran, 0);
    const direct = await call(ctxFor("full", sb), tool.name, {});
    assert.equal(direct.result.structuredContent.done, true);
    assert.equal(ran, 1);
  } finally {
    tool.handler = original.handler;
    tool.needsApproval = original.needsApproval;
  }
});

await test("a ToolError comes back as an isError result the model can read", async () => {
  const r = await call(ctxFor("write"), "create_task", { title: "   " });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /title/);
});

// ---------------------------------------------------------------- tool definitions
await test("every tool definition is well-formed", async () => {
  for (const t of ALL_TOOLS) {
    assert.match(t.name, /^[a-z][a-z0-9_]{2,63}$/, `bad name ${t.name}`);
    assert.ok(TOOLSETS[t.toolset], `${t.name}: unknown toolset`);
    assert.ok(t.title && t.title.length < 80, `${t.name}: title`);
    assert.ok(t.description && t.description.length >= 30, `${t.name}: description too short`);
    assert.equal(typeof t.handler, "function", `${t.name}: handler`);
    const s = t.inputSchema;
    assert.equal(s?.type, "object", `${t.name}: inputSchema must be an object schema`);
    for (const r of s.required || []) assert.ok(s.properties?.[r], `${t.name}: required "${r}" missing from properties`);
    if (t.destructive) assert.notEqual(t.access, "read", `${t.name}: destructive but read`);
    JSON.stringify(s); // serializable
  }
});

await test("deleting tools are sensitive", async () => {
  for (const t of ALL_TOOLS.filter((x) => /^(delete|remove)_/.test(x.name))) {
    assert.equal(t.access, "sensitive", `${t.name} should be sensitive`);
  }
});

// ---------------------------------------------------------------- shared totals
await test("lineValue adds option extras unless all_inclusive", () => {
  assert.equal(lineValue({ price: 10, quantity: 3 }, [{ extra_price: 2 }]), 36);
  assert.equal(lineValue({ price: 10, quantity: 3, all_inclusive: true }, [{ extra_price: 2 }]), 30);
});

await test("documentTotal: commission then percentage discount on the subtotal", () => {
  const items = [{ id: "a", price: 100, quantity: 2 }, { id: "b", price: 50, quantity: 1 }];
  assert.equal(documentTotal(items, {}, 10, { discountType: "percentage", discountValue: 5 }), 262.5); // 250 + 25 − 12.5
  assert.equal(documentTotal(items, {}, 0, { discountType: "fixed", discountValue: 20 }), 230);
});

await test("documentBreakdown matches documentTotal and computes the deposit", () => {
  const items = [{ id: "a", price: 100, quantity: 2 }];
  const b = documentBreakdown(items, {}, { commissionPct: 10, discountType: "fixed", discountValue: 20, depositPct: 30 });
  assert.equal(b.total, documentTotal(items, {}, 10, { discountType: "fixed", discountValue: 20 }));
  assert.equal(b.deposit, 60);
});

console.log(`\n${passed} passed${failures.length ? `, ${failures.length} failed` : ""}`);
