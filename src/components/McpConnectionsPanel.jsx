import React, { useEffect, useState, useCallback } from "react";
import { sileo } from "sileo";
import { supabase } from "../supabaseClient";

// Settings → Agents / MCP. Personal access tokens for external agents (ChatGPT, Hermes, Claude,
// n8n…) that connect to /api/mcp, and the queue of sensitive actions those agents asked to run.
// Only the token's SHA-256 hash is stored (mcp_tokens); the token itself is shown once.

const SCOPES = [
  { key: "read", label: "Solo lectura", help: "Consulta todo, no cambia nada." },
  { key: "write", label: "Escritura con aprobación", help: "Crea y edita; lo que ve el cliente, el dinero y los borrados esperan tu aprobación aquí." },
  { key: "full", label: "Total", help: "Todo se ejecuta directo, incluidas las acciones sensibles. Úsalo solo con agentes de confianza." },
];

// Same keys as api/_lib/mcp/registry.js TOOLSETS ("general" is always included).
const TOOLSETS = [
  ["tasks", "Tareas y seguimientos"], ["clients", "Clientes"], ["suppliers", "Proveedores"], ["catalog", "Catálogo"],
  ["projects", "Proyectos"], ["shipments", "Envíos"], ["inspections", "Inspecciones"], ["emails", "Correos"],
  ["sales", "Cotizaciones / facturas"], ["payments", "Pagos"], ["purchasing", "Órdenes de compra"], ["production", "Producción"],
  ["packing", "Listas de empaque"], ["orders", "Pedidos de clientes"], ["warranties", "Garantías"], ["cases", "Atención al cliente"],
  ["documents", "Documentos"],
];

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const fmt = (d) => (d ? new Date(d).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" }) : "—");

const card = "bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden";
const input = "w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";

export default function McpConnectionsPanel() {
  const [tokens, setTokens] = useState([]);
  const [pending, setPending] = useState([]);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", scope: "write", allToolsets: true, toolsets: [], expiresDays: "" });
  const [newToken, setNewToken] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState(null); // { decision, done, total } while a bulk run is going

  const endpoint = `${window.location.origin}/api/mcp`;

  const load = useCallback(async () => {
    setLoading(true);
    const [t, p, r] = await Promise.all([
      supabase.from("mcp_tokens").select("id, name, token_prefix, scope, toolsets, last_used_at, expires_at, revoked_at, created_at").order("created_at", { ascending: false }),
      supabase.from("mcp_pending_actions").select("*").eq("status", "pending").order("created_at"),
      supabase.from("mcp_pending_actions").select("id, tool, summary, status, error, decided_at, token_name").neq("status", "pending").order("decided_at", { ascending: false, nullsFirst: false }).limit(30),
    ]);
    if (t.error) sileo.error({ title: "No se pudieron cargar los tokens", description: `${t.error.message}. ¿Ya se corrió la migración 2026-12-25_supabase-mcp.sql?` });
    setTokens(t.data || []);
    setPending(p.data || []);
    // keep only selections that are still pending
    setSelected((prev) => new Set([...prev].filter((id) => (p.data || []).some((a) => a.id === id))));
    setRecent(r.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const createToken = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const raw = `ygri_${b64url(crypto.getRandomValues(new Uint8Array(30)))}`;
      const row = {
        user_id: session.user.id,
        name: form.name.trim(),
        token_hash: await sha256Hex(raw),
        token_prefix: raw.slice(0, 12),
        scope: form.scope,
        toolsets: form.allToolsets || !form.toolsets.length ? null : form.toolsets,
        expires_at: form.expiresDays ? new Date(Date.now() + parseInt(form.expiresDays) * 86400000).toISOString() : null,
      };
      const { error } = await supabase.from("mcp_tokens").insert(row);
      if (error) throw error;
      setNewToken({ name: row.name, value: raw });
      setShowForm(false);
      setForm({ name: "", scope: "write", allToolsets: true, toolsets: [], expiresDays: "" });
      load();
    } catch (err) {
      sileo.error({ title: "No se pudo crear el token", description: err.message });
    }
  };

  const revoke = async (t) => {
    if (!window.confirm(`¿Revocar el token "${t.name}"? El agente que lo usa dejará de tener acceso de inmediato.`)) return;
    const { error } = await supabase.from("mcp_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", t.id);
    if (error) sileo.error({ title: "Error", description: error.message });
    else { sileo.success({ title: "Token revocado" }); load(); }
  };

  // One call to /api/mcp-approve. Returns { status, error } or throws.
  const sendDecision = async (id, decision) => {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch("/api/mcp-approve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ id, decision }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  };

  // Approve / reject several actions one by one, in the order the agent asked for them
  // (a later change can depend on an earlier one). One failure doesn't stop the rest.
  const decideMany = async (decision) => {
    const list = pending.filter((a) => selected.has(a.id));
    if (!list.length) return;
    const verb = decision === "approve" ? "Aprobar y ejecutar" : "Rechazar";
    if (!window.confirm(`¿${verb} ${list.length} acción${list.length !== 1 ? "es" : ""}?`)) return;
    let executed = 0, rejected = 0;
    const failed = [];
    setBulk({ decision, done: 0, total: list.length });
    for (let i = 0; i < list.length; i++) {
      try {
        const data = await sendDecision(list[i].id, decision);
        if (data.status === "executed") executed++;
        else if (data.status === "failed") failed.push(`${list[i].summary || list[i].tool}: ${data.error}`);
        else rejected++;
      } catch (err) {
        failed.push(`${list[i].summary || list[i].tool}: ${err.message}`);
      }
      setBulk({ decision, done: i + 1, total: list.length });
    }
    setBulk(null);
    setSelected(new Set());
    if (failed.length) {
      sileo.error({ title: `${failed.length} no se pudieron ejecutar`, description: failed.slice(0, 3).join(" · ") + (failed.length > 3 ? " · …(ver 'Decididas recientemente')" : "") });
    }
    if (executed) sileo.success({ title: `${executed} aprobada${executed !== 1 ? "s" : ""} y ejecutada${executed !== 1 ? "s" : ""}` });
    if (rejected) sileo.success({ title: `${rejected} rechazada${rejected !== 1 ? "s" : ""}` });
    load();
  };

  const toggleSelected = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allSelected = pending.length > 0 && pending.every((a) => selected.has(a.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(pending.map((a) => a.id)));

  const decide = async (action, decision) => {
    setBusyId(action.id);
    try {
      const data = await sendDecision(action.id, decision);
      if (data.status === "executed") sileo.success({ title: "Aprobada y ejecutada", description: action.summary });
      else if (data.status === "failed") sileo.error({ title: "Se aprobó pero falló", description: data.error });
      else sileo.success({ title: "Rechazada" });
      load();
    } catch (err) {
      sileo.error({ title: "Error", description: err.message });
    } finally {
      setBusyId(null);
    }
  };

  const copy = (text) => navigator.clipboard?.writeText(text).then(() => sileo.success({ title: "Copiado" }));

  return (
    <div className="space-y-6">
      {/* Pending approvals */}
      <div className={card}>
        <div className="p-6 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Acciones de agentes esperando aprobación</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Lo que un agente pidió hacer y que ve el cliente, mueve dinero o borra datos. Nada se ejecuta hasta que lo apruebes.</p>
        </div>
        {loading ? (
          <div className="p-6 text-center text-gray-500 text-sm">Cargando…</div>
        ) : pending.length === 0 ? (
          <div className="p-6 text-center text-gray-500 text-sm">No hay acciones pendientes.</div>
        ) : (
          <>
          <div className="px-4 py-3 flex flex-wrap items-center gap-3 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700">
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer select-none">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={!!bulk} className="w-4 h-4 accent-blue-600" />
              Seleccionar todas ({pending.length})
            </label>
            {bulk ? (
              <span className="text-sm text-gray-600 dark:text-gray-400 ml-auto">
                {bulk.decision === "approve" ? "Aprobando" : "Rechazando"} {bulk.done}/{bulk.total}… no cierres esta página
              </span>
            ) : selected.size > 0 && (
              <div className="flex gap-2 ml-auto">
                <button onClick={() => decideMany("approve")} className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-medium">Aprobar seleccionadas ({selected.size})</button>
                <button onClick={() => decideMany("reject")} className="px-3 py-1.5 text-red-600 border border-red-200 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg text-xs font-medium">Rechazar seleccionadas ({selected.size})</button>
              </div>
            )}
          </div>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {pending.map((a) => (
              <li key={a.id} className="p-4 flex flex-col md:flex-row md:items-start gap-3">
                <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleSelected(a.id)} disabled={!!bulk} className="w-4 h-4 mt-1 accent-blue-600 shrink-0" aria-label="Seleccionar" />
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-900 dark:text-white">{a.summary || a.tool}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{a.tool} · {a.token_name || "agente"} · {fmt(a.created_at)}</p>
                  {a.reason && <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">Motivo: {a.reason}</p>}
                  <details className="mt-1">
                    <summary className="text-xs text-blue-600 cursor-pointer">Ver datos exactos</summary>
                    <pre className="text-xs bg-gray-50 dark:bg-gray-900 p-2 rounded mt-1 overflow-x-auto">{JSON.stringify(a.arguments, null, 2)}</pre>
                  </details>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button disabled={busyId === a.id || !!bulk} onClick={() => decide(a, "approve")} className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-medium disabled:opacity-50">Aprobar</button>
                  <button disabled={busyId === a.id || !!bulk} onClick={() => decide(a, "reject")} className="px-3 py-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg text-xs font-medium disabled:opacity-50">Rechazar</button>
                </div>
              </li>
            ))}
          </ul>
          </>
        )}
        {recent.length > 0 && (
          <details className="px-6 py-3 border-t border-gray-200 dark:border-gray-700">
            <summary className="text-xs text-gray-500 cursor-pointer">Decididas recientemente</summary>
            <ul className="mt-2 space-y-1">
              {recent.map((r) => (
                <li key={r.id} className="text-xs text-gray-600 dark:text-gray-400">
                  <span className={r.status === "executed" ? "text-green-600" : r.status === "failed" ? "text-red-600" : "text-gray-500"}>{r.status}</span> · {r.summary || r.tool} · {fmt(r.decided_at)}{r.error ? ` · ${r.error}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {/* Tokens */}
      <div className={card}>
        <div className="p-6 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Agentes / MCP</h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
              Conecta ChatGPT, Hermes, Claude u otro agente a Ygri. Cada token actúa como tú, con tus permisos.
            </p>
          </div>
          <button onClick={() => { setShowForm(!showForm); setNewToken(null); }} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium shrink-0">
            {showForm ? "Cancelar" : "+ Nuevo token"}
          </button>
        </div>

        <div className="px-6 py-4 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700 text-sm">
          <p className="text-gray-700 dark:text-gray-300">
            Dirección del servidor MCP:{" "}
            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">{endpoint}</code>{" "}
            <button onClick={() => copy(endpoint)} className="text-blue-600 text-xs ml-1">copiar</button>
          </p>
          <p className="text-gray-500 dark:text-gray-400 text-xs mt-1">
            Envía el token en el encabezado <code>Authorization: Bearer ygri_…</code>. Si tu agente no permite encabezados (p. ej. ChatGPT sin OAuth), usa <code>{endpoint}?key=ygri_…</code>; en ese caso trata la URL completa como una contraseña.
          </p>
        </div>

        {newToken && (
          <div className="p-6 bg-green-50 dark:bg-green-900/20 border-b border-gray-200 dark:border-gray-700">
            <p className="text-sm font-medium text-green-800 dark:text-green-300">Token “{newToken.name}” creado. Cópialo ahora: no se vuelve a mostrar.</p>
            <div className="flex gap-2 mt-2">
              <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-gray-800 border border-green-200 dark:border-green-800 text-xs break-all">{newToken.value}</code>
              <button onClick={() => copy(newToken.value)} className="px-3 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-medium">Copiar</button>
            </div>
          </div>
        )}

        {showForm && (
          <form onSubmit={createToken} className="p-6 bg-blue-50 dark:bg-blue-900/20 border-b border-gray-200 dark:border-gray-700 space-y-4">
            <div className="max-w-sm">
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Nombre (para reconocerlo)</label>
              <input className={input} placeholder="ChatGPT de David, Hermes, n8n…" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Permisos</label>
              <div className="grid md:grid-cols-3 gap-2">
                {SCOPES.map((s) => (
                  <label key={s.key} className={`p-3 rounded-lg border cursor-pointer text-sm ${form.scope === s.key ? "border-blue-500 bg-white dark:bg-gray-800" : "border-gray-200 dark:border-gray-600"}`}>
                    <input type="radio" name="scope" className="mr-2" checked={form.scope === s.key} onChange={() => setForm({ ...form, scope: s.key })} />
                    <span className="font-medium text-gray-900 dark:text-white">{s.label}</span>
                    <span className="block text-xs text-gray-500 mt-1">{s.help}</span>
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="checkbox" checked={form.allToolsets} onChange={(e) => setForm({ ...form, allToolsets: e.target.checked })} />
                Acceso a todas las áreas
              </label>
              {!form.allToolsets && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-1 mt-2">
                  {TOOLSETS.map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
                      <input
                        type="checkbox"
                        checked={form.toolsets.includes(k)}
                        onChange={(e) => setForm({ ...form, toolsets: e.target.checked ? [...form.toolsets, k] : form.toolsets.filter((x) => x !== k) })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="max-w-xs">
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Vence en (días, vacío = no vence)</label>
              <input type="number" min="1" className={input} value={form.expiresDays} onChange={(e) => setForm({ ...form, expiresDays: e.target.value })} />
            </div>
            <button type="submit" className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium">Crear token</button>
          </form>
        )}

        <div className="overflow-x-auto">
          {tokens.length === 0 && !loading ? (
            <div className="p-6 text-center text-gray-500 text-sm">Aún no hay tokens.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700/50 border-b border-gray-200 dark:border-gray-700">
                <tr>
                  <th className="px-6 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Nombre</th>
                  <th className="px-6 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Permisos</th>
                  <th className="px-6 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Último uso</th>
                  <th className="px-6 py-3 text-right font-medium text-gray-600 dark:text-gray-400"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {tokens.map((t) => {
                  const expired = t.expires_at && new Date(t.expires_at) < new Date();
                  return (
                    <tr key={t.id} className={t.revoked_at || expired ? "opacity-50" : ""}>
                      <td className="px-6 py-3">
                        <p className="font-medium text-gray-900 dark:text-white">{t.name}</p>
                        <p className="text-xs text-gray-500"><code>{t.token_prefix}…</code> · creado {fmt(t.created_at)}</p>
                      </td>
                      <td className="px-6 py-3 text-gray-700 dark:text-gray-300">
                        {SCOPES.find((s) => s.key === t.scope)?.label || t.scope}
                        <p className="text-xs text-gray-500">{t.toolsets?.length ? t.toolsets.join(", ") : "todas las áreas"}</p>
                      </td>
                      <td className="px-6 py-3 text-gray-600 dark:text-gray-400 text-xs">
                        {fmt(t.last_used_at)}
                        {t.revoked_at && <p className="text-red-600">revocado</p>}
                        {!t.revoked_at && expired && <p className="text-red-600">vencido</p>}
                        {!t.revoked_at && !expired && t.expires_at && <p>vence {fmt(t.expires_at)}</p>}
                      </td>
                      <td className="px-6 py-3 text-right">
                        {!t.revoked_at && (
                          <button onClick={() => revoke(t)} className="px-3 py-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg text-xs font-medium">Revocar</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
