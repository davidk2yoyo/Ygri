# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Ygri CRM: an import/trade CRM (projects → quotations/proformas/invoices → purchase orders → production → shipments, plus clients, suppliers, inspections, warranties). React 18 + Vite SPA, Supabase backend (Postgres + Auth + Storage + RLS), deployed on Vercel with serverless functions in `api/`. Plain JavaScript (JSX), no TypeScript (except one layout util). The UI and much user-facing text and error messages are in Spanish; `src/i18n.js` holds en/es strings but most pages use hard-coded Spanish.

The README's "Project Structure" section is outdated. Trust the code.

## Commands

```bash
npm run dev       # Vite dev server on http://localhost:5173
npm run build     # production build (the only compile check: there is no linter or typecheck)
npm run test:ai   # node scripts/test-ai-core.mjs: framework-free asserts for the Copilot's pure functions
npm run test:mcp  # node scripts/test-mcp.mjs: MCP protocol, token scopes, approval queue, tool-definition sanity
node scripts/test-mcp-sales.mjs        # (also -purchasing, -orders) pure logic of individual MCP areas
node scripts/gen-mcp-docs.mjs          # regenerate docs/mcp/tools.md after changing MCP tools
```

There is no test runner. The `scripts/test-*.mjs` files use `node:assert` with a tiny `test()` helper; nothing runs against the real database. Add cases there for new pure logic in `api/_lib/ai/` or `api/_lib/mcp/`.

`.env` (see `.env.example`): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `OPENAI_API_KEY`, `DIFY_*`. Serverless functions also read `SUPABASE_SERVICE_ROLE_KEY` (inspector account admin; MCP session fallback), `TRACK17_API_KEY`, and for the MCP server `SUPABASE_JWT_SECRET` (preferred way to act as the token's user) and `YGRI_APP_URL` (public links).

### `/api` in local dev

`npm run dev` only serves **`/api/ai-scan`**, through a middleware in `vite.config.js` that *duplicates* the prompts in `api/ai-scan.js`. The dev copy has only a subset of the prompt types (the production file also has `conclusions`, `digest`, `diagram`, `table`). When you change a scan prompt, update both files. Every other `/api/*` endpoint (Copilot, 17track, inspectors, portal quotations AI) exists only on Vercel, or with `vercel dev`.

## Architecture

### Three apps in one SPA (`src/main.jsx`)
- **Staff CRM**: routes under `ProtectedRoute` + `Layout` (`/dashboard`, `/projects`, `/clients`, `/purchase-orders`, …). Pages live in `src/pages/`.
- **Client portal**: `/clientes/*`, under `ClientPortalProvider` / `ClientProtectedRoute` / `ClientLayout`. Code is in `src/portal/` (sections are named in Spanish). Per-user module permissions are in `src/portal/permissions.js`. "See prices" and commercial-only documents are enforced server-side (RLS/RPCs), not just hidden in the UI.
- **Inspector portal**: `/inspector/*`. It reuses the inspection report pages with props (`editPath`, `hidePortada`).
- **Public share links** (no auth): `/q/:quoteNumber`, `/a/:annexNumber`, `/r/:reportNumber`.

`src/App.jsx` and `src/Login.jsx` are legacy and are not mounted anywhere.

### Data access
- The browser talks to Supabase directly via `src/supabaseClient.js` (anon key + user session; RLS does the authorization). That file wraps `fetch` so that 429/5xx responses on token refresh don't log the user out. Keep this.
- Multi-table business operations are plain async functions in `src/lib/` that take or import the supabase client and run several queries and RPCs (e.g. `moveInvoiceToProject.js`, `splitInvoice.js`, `addOrderToProject.js`, `productionSync.js`, `paymentMove.js`). Put new cross-entity operations there, not in components.
- Core domain vocabulary: a **project** is a `tracks` row that moves through workflow stage templates (`current_stage_template_id`, RPC `complete_stage_and_advance`). A single `quotations` table holds quotations, proformas and invoices, told apart by `document_type`. Purchase orders, production, packing lists, payments, annexes and documents hang off quotations and tracks.
- Values that are derived and stored, such as quotation `total_amount` (with discount, commission and deposit) and ready-item value, must be computed the same way everywhere. Recent fixes were for paths that disagreed. Search for every place a value is computed before changing it.
- Exports (Excel through `exceljs`, PDFs through `@react-pdf`, DOCX) live in `src/lib/*Excel.js`, `src/components/*PDF.jsx` and `src/utils/buildDocx.js`. Staff and the portal share them.
- `src/lib/versionGuard.js` handles stale lazy-chunk errors after a deploy (it offers a reload).

### Database migrations
`supabase-migrations/YYYY-MM-DD_<name>.sql`, run **manually** in the Supabase SQL editor; nothing applies them automatically. They must be additive and idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE`, `WHERE NOT EXISTS`). New tables also need explicit grants. A dedicated grants migration exists because tables without grants broke in the past. After adding a migration, tell the user that it has to be run by hand. `.mcp.json` configures a **read-only** Supabase MCP, which you can use to inspect the schema.

### Ygri Copilot (AI): read `docs/ai-copilot.md` before touching it
`api/ai-orchestrator.js` + `api/ai-action-execute.js` + `api/_lib/ai/**` + `src/components/ai/**`. The invariant: the model may read and propose, but **it never executes WRITE tools during orchestration**. A WRITE call becomes an `ai_action_plans` row. Only `ai-action-execute` runs `execute()`, after the user confirms, by reloading the plan from the database and re-running `validate()` against current data. Server code uses the caller's JWT via `authenticateRequest()` (`api/_lib/ai/supabaseServer.js`) and never uses service_role. A WRITE tool's `execute()` must reuse the same RPC/insert the manual UI uses. Each tool also needs an `ai_tools` row (the database can only enable or disable a tool, never reclassify it). Inspection status comes only from `inspection_reports.status`, never from the pipeline stage.

### MCP server for external agents: read `docs/mcp/README.md`
`api/mcp.js` (stateless Streamable HTTP, hand-rolled JSON-RPC in `api/_lib/mcp/protocol.js`) exposes ~150 tools to ChatGPT/Hermes/Claude/n8n. Tokens (`mcp_tokens`, created in Settings → Agents / MCP, `src/components/McpConnectionsPanel.jsx`) resolve through the `mcp_resolve_token` RPC to a **user-scoped** Supabase client (`auth.js`), never service_role. Tools live in `api/_lib/mcp/tools/<toolset>.js`; the contract is at the top of `registry.js`. `access`: `read` / `write` / `sensitive` — sensitive (client-visible, money, deletes) and write tools whose `needsApproval()` returns true are queued in `mcp_pending_actions` on write-scope tokens and run by `api/mcp-approve.js` once the user approves. Every write is logged to `ai_executions` with `model = 'mcp'`. Rules for new tools: accept ids or names (`resolve*` in `helpers.js`), throw `ToolError` with an agent-actionable message, mirror the UI's exact tables/RPCs/activity events, and compute document totals only with `src/lib/quotationTotals.js` (shared with the UI). `src/lib` files that import `../supabaseClient` can't run in node: write a server twin and say which file it mirrors. Agent-facing docs: `docs/mcp/agent-guide.md` + `docs/mcp/domains/*.md` (served by the `ygri_guide` tool; bundled via `vercel.json` `includeFiles`).

### External integrations
`integrations/` holds n8n workflows (email intelligence, daily report, Telegram), a Flowise chatflow and 17track carrier data. These are exported JSON configs, not code the app runs.
