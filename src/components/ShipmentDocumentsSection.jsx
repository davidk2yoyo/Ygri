import React, { useCallback, useEffect, useRef, useState } from "react";
import { sileo } from "sileo";
import { supabase } from "../supabaseClient";
import { CLIENT_DOCUMENT_TYPES as TYPES } from "./DocumentCard";

// Project → Documents: the files of each shipment ("embarque" = each proforma/invoice of the project), uploaded
// by staff for the client to see (BL, nationalisation certificates…). They are the client's regular documents
// (client_documents) linked to the project and to that proforma/invoice, so they reach the portal, its
// "new document" notice and the Documents library with no extra plumbing. Files not tied to a proforma/invoice
// go under "General".
const MAX_BYTES = 50 * 1024 * 1024;
const inputCls = "px-2 py-1 border border-bgray-300 dark:border-darkblack-400 rounded-md text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary";
const fmtSize = (b) => (!b ? "" : b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const fmtDay = (d) => d ? new Date(d).toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric" }) : "";

export const guessDocType = (name) => {
  const n = String(name || "").toLowerCase();
  if (/packing/.test(n)) return "packing_list";
  if (/proforma/.test(n)) return "proforma";
  if (/invoice|factura/.test(n)) return "invoice";
  if (/\bbl\b|bill.?of.?lading|b\/l|\bawb\b|conocimiento/.test(n)) return "bl";
  if (/cert|origen|fumig|nacionaliz|inspecc/.test(n)) return "certificate";
  return "other";
};

function Block({ title, subtitle, docs, others, busy, visibleDefault, setVisibleDefault, onUpload, onPatch, onDelete, onMove }) {
  const [drag, setDrag] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const fileRef = useRef(null);
  const pick = (list) => { const files = Array.from(list || []); if (files.length) onUpload(files); };
  return (
    <div className={`border rounded-xl overflow-hidden bg-white dark:bg-darkblack-600 ${drag ? "border-primary ring-2 ring-primary/20" : "border-bgray-200 dark:border-darkblack-400"}`}
      onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files); }}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-bgray-50 dark:bg-darkblack-500 flex-wrap">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-darkblack-700 dark:text-white truncate">{title}</p>
          {subtitle && <p className="text-xs text-bgray-500 truncate">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <label className="flex items-center gap-1.5 text-xs text-bgray-600 dark:text-bgray-300 cursor-pointer select-none" title="Los archivos que subas ahora quedan visibles para el cliente">
            <input type="checkbox" checked={visibleDefault} onChange={e => setVisibleDefault(e.target.checked)} /> Visibles al cliente al subir
          </label>
          <input ref={fileRef} type="file" multiple className="hidden" onChange={e => { pick(e.target.files); e.target.value = ""; }} />
          <button onClick={() => fileRef.current?.click()} disabled={busy} className="px-3 py-1.5 bg-primary text-white rounded-lg text-xs font-semibold hover:bg-primary/90 disabled:opacity-60">
            {busy ? "Subiendo…" : "+ Subir archivos"}
          </button>
        </div>
      </div>
      {docs.length === 0 ? (
        <p className="px-4 py-5 text-xs text-bgray-400 text-center">Sin archivos todavía. Arrastra aquí tus PDF o Excel, o usa “Subir archivos”.</p>
      ) : (
        <ul className="divide-y divide-bgray-100 dark:divide-darkblack-400">
          {docs.map(d => {
            const t = TYPES[d.document_type] || TYPES.other;
            return (
              <li key={d.id} className="flex items-center gap-3 px-4 py-2.5 flex-wrap">
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${t.color}`}>{t.label}</span>
                <div className="min-w-0 flex-1">
                  {renaming === d.id ? (
                    <input autoFocus defaultValue={d.name} className={`${inputCls} w-full`}
                      onBlur={e => { setRenaming(null); const v = e.target.value.trim(); if (v && v !== d.name) onPatch(d, { name: v }, "edited"); }}
                      onKeyDown={e => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") setRenaming(null); }} />
                  ) : (
                    <a href={d.file_url} target="_blank" rel="noreferrer" className="text-sm text-darkblack-700 dark:text-white hover:text-primary truncate block" title={d.file_name}>{d.name}</a>
                  )}
                  <p className="text-[11px] text-bgray-400">{[d.file_name, fmtSize(d.file_size), fmtDay(d.created_at), d.uploaded_by_name].filter(Boolean).join(" · ")}</p>
                </div>
                <select value={d.document_type} onChange={e => onPatch(d, { document_type: e.target.value }, "edited")} className={inputCls} title="Tipo">
                  {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
                <select value="" onChange={e => e.target.value && onMove(d, e.target.value === "none" ? null : e.target.value)} className={`${inputCls} w-24`} title="Mover a otro embarque">
                  <option value="">Mover…</option>
                  {others.map(o => <option key={o.id || "none"} value={o.id || "none"}>{o.label}</option>)}
                </select>
                <button onClick={() => onPatch(d, { show_to_client: !d.show_to_client }, d.show_to_client ? "hidden" : "shown")}
                  className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition ${d.show_to_client ? "bg-green-50 text-green-700 border-green-200 hover:bg-green-100" : "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"}`}
                  title={d.show_to_client ? "El cliente lo ve: clic para ocultarlo" : "Oculto al cliente: clic para mostrarlo"}>
                  {d.show_to_client ? "Visible" : "Oculto"}
                </button>
                <button onClick={() => setRenaming(d.id)} className="text-xs text-bgray-500 hover:text-primary" title="Renombrar">✎</button>
                <button onClick={() => onDelete(d)} className="text-bgray-400 hover:text-red-500" title="Eliminar">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function ShipmentDocumentsSection({ trackId }) {
  const [clientId, setClientId] = useState(null);
  const [quotes, setQuotes] = useState([]);
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState(null);
  const [visibleDefault, setVisibleDefault] = useState(true);
  const actor = useRef("Staff");

  const load = useCallback(async () => {
    setError("");
    const { data: t } = await supabase.from("tracks").select("client_id").eq("id", trackId).maybeSingle();
    setClientId(t?.client_id || null);
    const [{ data: q }, { data: d, error: e }] = await Promise.all([
      supabase.from("quotations").select("id, quote_number, document_type, purpose, created_at").eq("track_id", trackId).in("document_type", ["proforma", "invoice"]).order("created_at"),
      supabase.from("client_documents").select("*").eq("track_id", trackId).order("created_at", { ascending: false }),
    ]);
    if (e) setError(e.message);
    setQuotes(q || []); setDocs(d || []); setLoading(false);
  }, [trackId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { supabase.auth.getUser().then(({ data }) => { actor.current = data?.user?.email || "Staff"; }); }, []);

  const log = (rows) => clientId && supabase.from("client_document_events").insert(
    (Array.isArray(rows) ? rows : [rows]).map(r => ({ client_id: clientId, actor_type: "staff", actor_name: actor.current, ...r })));

  async function upload(quotationId, files) {
    if (!clientId) { sileo.error({ title: "Este proyecto no tiene cliente asignado" }); return; }
    setBusyKey(quotationId || "general");
    let ok = 0;
    for (const file of files) {
      try {
        if (file.size > MAX_BYTES) throw new Error("supera 50 MB");
        const ext = (file.name.split(".").pop() || "bin").toLowerCase();
        const path = `${clientId}/${crypto.randomUUID()}.${ext}`;
        const up = await supabase.storage.from("client-documents").upload(path, file);
        if (up.error) throw up.error;
        const url = supabase.storage.from("client-documents").getPublicUrl(path).data.publicUrl;
        const base = file.name.replace(/\.[^.]+$/, "");
        const { data, error: e } = await supabase.from("client_documents").insert({
          client_id: clientId, track_id: trackId, quotation_id: quotationId || null, name: base, document_type: guessDocType(file.name),
          file_url: url, file_name: file.name, file_size: file.size, show_to_client: visibleDefault,
          uploaded_by_type: "staff", uploaded_by_name: actor.current,
        }).select().single();
        if (e) throw e;
        await log({ document_id: data.id, subject: base, kind: "uploaded", details: { file_name: file.name } });
        ok++;
      } catch (e) { sileo.error({ title: `${file.name}: ${e.message}` }); }
    }
    setBusyKey(null);
    if (ok) sileo.success({ title: `${ok} archivo(s) subido(s)`, description: visibleDefault ? "El cliente ya los ve" : "Quedaron ocultos al cliente" });
    load();
  }

  async function patch(d, fields, kind) {
    setDocs(prev => prev.map(x => x.id === d.id ? { ...x, ...fields } : x));
    const { error: e } = await supabase.from("client_documents").update(fields).eq("id", d.id);
    if (e) { sileo.error({ title: e.message }); load(); return; }
    await log({ document_id: d.id, subject: fields.name || d.name, kind });
  }

  async function move(d, quotationId) {
    await patch(d, { quotation_id: quotationId }, "moved");
    sileo.success({ title: "Archivo movido" });
  }

  async function remove(d) {
    if (!window.confirm(`¿Eliminar "${d.name}"? No se puede deshacer.`)) return;
    const path = d.file_url?.split("/client-documents/")[1];
    const { error: e } = await supabase.from("client_documents").delete().eq("id", d.id);
    if (e) { sileo.error({ title: e.message }); return; }
    if (path) supabase.storage.from("client-documents").remove([path]).then(() => {});
    await log({ subject: d.name, kind: "deleted" });
    setDocs(prev => prev.filter(x => x.id !== d.id));
  }

  if (loading) return <div className="p-6 text-sm text-bgray-400">Cargando…</div>;

  const knownIds = new Set(quotes.map(q => q.id));
  const general = docs.filter(d => !d.quotation_id || !knownIds.has(d.quotation_id));
  const label = (q) => `${q.document_type === "invoice" ? "Factura" : "Proforma"} ${q.quote_number}${q.purpose ? ` · ${q.purpose}` : ""}`;
  const targets = [...quotes.map(q => ({ id: q.id, label: label(q) })), { id: null, label: "General" }];

  return (
    <div className="p-6 pb-0 space-y-3">
      <div>
        <h3 className="text-lg font-semibold text-darkblack-700 dark:text-white">Documentos por embarque</h3>
        <p className="text-xs text-bgray-500 mt-0.5">Cada proforma/factura es un embarque. Sube aquí el BL, los certificados y lo que el cliente deba ver de ese envío; le aparece en su portal con aviso de documento nuevo.</p>
      </div>
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm">{error}</div>}
      {quotes.map(q => (
        <Block key={q.id} title={label(q)} subtitle={`${docs.filter(d => d.quotation_id === q.id).length} archivo(s)`}
          docs={docs.filter(d => d.quotation_id === q.id)} others={targets.filter(t => t.id !== q.id)}
          busy={busyKey === q.id} visibleDefault={visibleDefault} setVisibleDefault={setVisibleDefault}
          onUpload={files => upload(q.id, files)} onPatch={patch} onDelete={remove} onMove={move} />
      ))}
      <Block title="General del pedido" subtitle={`${general.length} archivo(s) · lo que no es de un embarque en particular`}
        docs={general} others={targets.filter(t => t.id !== null)}
        busy={busyKey === "general"} visibleDefault={visibleDefault} setVisibleDefault={setVisibleDefault}
        onUpload={files => upload(null, files)} onPatch={patch} onDelete={remove} onMove={move} />
    </div>
  );
}
