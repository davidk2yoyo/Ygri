import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { sileo } from "sileo";
import QuotationForm from "./components/QuotationForm";
import TrackDocumentsTab from "./components/TrackDocumentsTab";
import ShipmentDocumentsSection from "./components/ShipmentDocumentsSection";
import { renameProject } from "./lib/renameProject";
import ClientRequestTab from "./components/ClientRequestTab";
import ConversationTab from "./components/conversation/ConversationTab";
import ProjectShipmentsSection from "./components/ProjectShipmentsSection";
import ProjectProductionSection from "./components/ProjectProductionSection";
import { createProjectActivity } from "./lib/projectActivity";

// ─── Key Dates Section ────────────────────────────────────────────────────────
const MILESTONE_CONFIG = {
  production_ready:   { label: "Production Ready",  emoji: "🏭", color: "orange" },
  inspection:         { label: "Inspection",         emoji: "🔍", color: "blue"   },
  shipping_departure: { label: "Departure",          emoji: "🚢", color: "teal"   },
  estimated_arrival:  { label: "ETA / Arrival",      emoji: "📦", color: "purple" },
  payment_balance:    { label: "Balance Payment",    emoji: "💰", color: "green"  },
  client_delivery:    { label: "Client Delivery",    emoji: "✅", color: "emerald"},
  custom:             { label: "Custom",             emoji: "📌", color: "slate"  },
};

const MILESTONE_COLORS = {
  orange:  "bg-orange-100 text-orange-700",
  blue:    "bg-blue-100 text-blue-700",
  teal:    "bg-teal-100 text-teal-700",
  purple:  "bg-purple-100 text-purple-700",
  green:   "bg-green-100 text-green-700",
  emerald: "bg-emerald-100 text-emerald-700",
  slate:   "bg-slate-100 text-slate-600",
};

function KeyDatesSection({ trackId }) {
  const [milestones, setMilestones] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ type: "inspection", date: "", label: "", supplier_id: "", reminder_days: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!trackId) return;
    load();
    supabase.from("suppliers").select("id, name").order("name")
      .then(({ data }) => setSuppliers(data || []));
  }, [trackId]);

  const load = async () => {
    const { data } = await supabase
      .from("project_milestones")
      .select("id, type, label, date, notes, supplier_id, supplier:suppliers(name)")
      .eq("track_id", trackId)
      .order("date");
    setMilestones(data || []);
  };

  const handleAdd = async () => {
    if (!form.date) { sileo.warning({ title: "Please pick a date" }); return; }
    setSaving(true);
    try {
      const { error } = await supabase.from("project_milestones").insert({
        track_id: trackId,
        type: form.type,
        label: form.type === "custom" ? form.label.trim() || null : null,
        date: form.date,
        supplier_id: form.supplier_id || null,
        reminder_days: form.reminder_days !== "" ? parseInt(form.reminder_days) : null,
      });
      if (error) throw error;
      sileo.success({ title: "Key date added" });
      setForm({ type: "inspection", date: "", label: "", supplier_id: "", reminder_days: "" });
      setShowForm(false);
      load();
    } catch (e) {
      sileo.error({ title: "Failed to add date", description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    const { error } = await supabase.from("project_milestones").delete().eq("id", id);
    if (error) { sileo.error({ title: "Delete failed", description: error.message }); return; }
    sileo.success({ title: "Date removed" });
    setMilestones(p => p.filter(m => m.id !== id));
  };

  const inputCls = "w-full px-2.5 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400";

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h4 className="font-medium text-darkblack-700 dark:text-white">
          Key Dates ({milestones.length})
        </h4>
        <button
          onClick={() => setShowForm(v => !v)}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-primary/10 text-primary hover:bg-primary/20 transition"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4"/>
          </svg>
          Add
        </button>
      </div>

      {/* Existing milestones */}
      {milestones.length > 0 && (
        <div className="space-y-1.5 mb-3">
          {milestones.map(m => {
            const cfg = MILESTONE_CONFIG[m.type] || MILESTONE_CONFIG.custom;
            const colors = MILESTONE_COLORS[cfg.color];
            return (
              <div key={m.id} className="group">
                <div className="flex items-center gap-2">
                  <span className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium flex-1 min-w-0 ${colors}`}>
                    <span className="flex-shrink-0">{cfg.emoji}</span>
                    <span className="truncate">{m.label || cfg.label}</span>
                  </span>
                  <span className="text-xs text-bgray-500 dark:text-bgray-400 flex-shrink-0 tabular-nums">
                    {m.date}
                  </span>
                  <button
                    onClick={() => handleDelete(m.id)}
                    className="opacity-0 group-hover:opacity-100 transition p-0.5 text-bgray-400 hover:text-red-500"
                    title="Remove"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/>
                    </svg>
                  </button>
                </div>
                {m.supplier?.name && (
                  <div className="mt-0.5 ml-1 flex items-center gap-1 text-[11px] text-bgray-500 dark:text-bgray-400">
                    <svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"/>
                    </svg>
                    {m.supplier.name}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {milestones.length === 0 && !showForm && (
        <p className="text-xs text-bgray-400 dark:text-bgray-500 italic mb-2">No key dates yet.</p>
      )}

      {/* Inline add form */}
      {showForm && (
        <div className="p-3 bg-bgray-50 dark:bg-darkblack-500 rounded-xl border border-bgray-200 dark:border-darkblack-400 space-y-2.5">
          {/* Type grid */}
          <div className="grid grid-cols-2 gap-1.5">
            {Object.entries(MILESTONE_CONFIG).map(([key, cfg]) => {
              const colors = MILESTONE_COLORS[cfg.color];
              const active = form.type === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setForm(p => ({ ...p, type: key }))}
                  className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs border transition text-left ${
                    active
                      ? `${colors} border-current font-semibold`
                      : "border-bgray-200 dark:border-darkblack-400 text-bgray-500 dark:text-bgray-400 hover:bg-white dark:hover:bg-darkblack-400"
                  }`}
                >
                  <span>{cfg.emoji}</span>
                  <span className="truncate">{cfg.label}</span>
                </button>
              );
            })}
          </div>

          {form.type === "custom" && (
            <input
              type="text"
              value={form.label}
              onChange={e => setForm(p => ({ ...p, label: e.target.value }))}
              placeholder="Custom label…"
              className={inputCls}
            />
          )}

          <input
            type="date"
            value={form.date}
            onChange={e => setForm(p => ({ ...p, date: e.target.value }))}
            className={inputCls}
          />

          {/* Supplier (optional) */}
          <div>
            <label className="block text-[11px] font-semibold text-bgray-500 dark:text-bgray-400 uppercase tracking-wide mb-1">
              Supplier (optional)
            </label>
            <select
              value={form.supplier_id}
              onChange={e => setForm(p => ({ ...p, supplier_id: e.target.value }))}
              className={inputCls}
            >
              <option value="">No supplier</option>
              {suppliers.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          {/* Reminder */}
          <div>
            <label className="block text-[11px] font-semibold text-bgray-500 dark:text-bgray-400 uppercase tracking-wide mb-1">
              Reminder
            </label>
            <select
              value={form.reminder_days}
              onChange={e => setForm(p => ({ ...p, reminder_days: e.target.value }))}
              className={inputCls}
            >
              <option value="">No reminder</option>
              <option value="0">Same day</option>
              <option value="1">1 day before</option>
              <option value="3">3 days before</option>
              <option value="7">7 days before</option>
              <option value="14">14 days before</option>
              <option value="30">30 days before</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowForm(false)}
              className="flex-1 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-xs text-bgray-500 dark:text-bgray-400 hover:bg-bgray-100 dark:hover:bg-darkblack-400 transition"
            >
              Cancel
            </button>
            <button
              onClick={handleAdd}
              disabled={!form.date || saving}
              className="flex-1 py-1.5 bg-primary text-white rounded-lg text-xs font-semibold hover:bg-primary/90 disabled:opacity-50 transition"
            >
              {saving ? "Saving…" : "Save Date"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Report Tab ───────────────────────────────────────────────────────────────
const STATUS_COLORS = {
  draft:                    "bg-gray-100 text-gray-600",
  approved:                 "bg-green-100 text-green-700",
  approved_with_observations: "bg-yellow-100 text-yellow-700",
  rejected:                 "bg-red-100 text-red-700",
};

function ReportTab({ trackId, projectName, clientName, onClose }) {
  const navigate = useNavigate();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!trackId) return;
    let cancelled = false;
    setLoading(true);
    supabase
      .from("inspection_reports")
      .select("id, report_number, title, status, visit_date, created_at")
      .eq("track_id", trackId)
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        if (!cancelled) { setReports(data || []); setLoading(false); }
      });
    return () => { cancelled = true; };
  }, [trackId]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      // 1. Insert report linked to this track
      const { data: rpt, error: rptErr } = await supabase
        .from("inspection_reports")
        .insert({
          title: `${projectName || "Inspection"} — Report`,
          track_id: trackId,
        })
        .select()
        .single();
      if (rptErr) throw rptErr;

      // 2. Insert a cover block pre-filled with project + client
      await supabase.from("report_blocks").insert({
        report_id: rpt.id,
        type: "cover",
        sort_order: 0,
        content: {
          project_name: projectName || "",
          client_name:  clientName  || "",
          inspector_name: "", visit_date: "", supplier_id: null,
          supplier_name: "", supplier_address: "", po_number: "",
          country: "", report_type: "", attached_docs: [],
        },
      });

      // 3. Navigate to editor (close drawer first)
      onClose();
      navigate(`/reports/${rpt.id}/edit`, { state: { from: "drawer" } });
    } catch (e) {
      console.error(e);
    } finally {
      setCreating(false);
    }
  };

  const openReport = (rpt) => {
    onClose();
    navigate(`/reports/${rpt.id}/edit`, { state: { from: "drawer" } });
  };

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-bgray-500 dark:text-bgray-400">
          {loading ? "Loading…" : `${reports.length} report${reports.length !== 1 ? "s" : ""} linked to this project`}
        </p>
        <button
          onClick={handleCreate}
          disabled={creating}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-white rounded-lg text-xs font-semibold hover:bg-primary/90 transition disabled:opacity-60"
        >
          {creating ? (
            <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
          ) : (
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
          )}
          {creating ? "Creating…" : "New Report"}
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-8">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : reports.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <div className="w-12 h-12 rounded-full bg-bgray-100 dark:bg-darkblack-500 flex items-center justify-center">
            <svg className="w-6 h-6 text-bgray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <div>
            <p className="text-sm font-medium text-darkblack-700 dark:text-white">No inspection reports yet</p>
            <p className="text-xs text-bgray-400 mt-0.5">Click "New Report" to create one linked to this project</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {reports.map(rpt => (
            <button
              key={rpt.id}
              onClick={() => openReport(rpt)}
              className="w-full text-left flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-bgray-200 dark:border-darkblack-400 hover:border-primary hover:bg-primary/5 transition group"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-darkblack-700 dark:text-white truncate">
                  {rpt.title || rpt.report_number}
                </p>
                <p className="text-xs text-bgray-400 mt-0.5">
                  {rpt.report_number}
                  {rpt.visit_date ? ` · ${rpt.visit_date}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {rpt.status && (
                  <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wide ${STATUS_COLORS[rpt.status] || "bg-gray-100 text-gray-600"}`}>
                    {rpt.status.replace(/_/g, " ")}
                  </span>
                )}
                <svg className="w-4 h-4 text-bgray-300 group-hover:text-primary transition" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function StageDrawer({ stageId, onClose, onUpdate, onRenamed, projectName, clientName, trackId, initialTab, initialTabToken, inline = false, attachedEmails = [], loadingEmails = false }) {
  const [stageDetail, setStageDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  
  // Form states
  const [todoDraft, setTodoDraft] = useState("");
  const [newTodoDueDate, setNewTodoDueDate] = useState("");
  const [newTodoAssignee, setNewTodoAssignee] = useState("");
  const [profiles, setProfiles] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [fileUpload, setFileUpload] = useState(null);
  const [fileLabel, setFileLabel] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [previewFile, setPreviewFile] = useState(null);

  // Quotation tab state
  const [activeTab, setActiveTab] = useState("details"); // "details" | "quotation"

  // Deep-linked from a notification (e.g. "you were mentioned") — jump to a
  // specific tab once per link, without overriding normal manual tab clicks
  useEffect(() => {
    if (initialTab && initialTabToken) setActiveTab(initialTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTabToken]);
  const [quotations, setQuotations] = useState([]);
  const [selectedQuotationId, setSelectedQuotationId] = useState("unset"); // "unset" = not yet loaded, null = new, uuid = existing
  const [quotationAmount, setQuotationAmount] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const saveProjectName = async () => {
    if (!renaming || savingName) return;
    const next = nameDraft.trim();
    if (!next || next === projectName) { setRenaming(false); return; }
    setSavingName(true);
    try {
      await renameProject(supabase, trackId, next);
      setRenaming(false);
      onUpdate?.(); onRenamed?.(next);
    } catch (e) { window.alert("No se pudo cambiar el nombre: " + (e.message || e)); }
    finally { setSavingName(false); }
  };
  const [quotationCurrency, setQuotationCurrency] = useState("USD");

  // Load current user + profiles
  useEffect(() => {
    const init = async () => {
      const { data: { session: _s } } = await supabase.auth.getSession(); const user = _s?.user;
      setCurrentUser(user);
      const { data } = await supabase.from("profiles").select("id, full_name").order("full_name");
      setProfiles(data || []);
    };
    init();
  }, []);

  // Load stage details
  useEffect(() => {
    if (!stageId) return;
    
    const loadStageDetail = async () => {
      try {
        setLoading(true);
        const { data, error } = await supabase.rpc("get_stage_detail", { 
          p_track_stage_id: stageId 
        });
        if (error) throw error;
        console.log('Stage detail data:', data); // Debug log to see available data
        setStageDetail(data);
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    };
    
    loadStageDetail();
  }, [stageId]);

  // Load all quotations for this track
  const loadQuotations = useCallback(async () => {
    if (!trackId) return;
    let { data, error: qErr } = await supabase
      .from("quotations")
      .select("id, quote_number, document_type, total_amount, currency, purpose, created_at, show_to_client, split_from_id")
      .eq("track_id", trackId)
      .order("created_at", { ascending: true });
    if (qErr) {
      // migration 2026-11-28 (split link) not applied yet
      ({ data } = await supabase.from("quotations")
        .select("id, quote_number, document_type, total_amount, currency, purpose, created_at, show_to_client")
        .eq("track_id", trackId).order("created_at", { ascending: true }));
    }
    const list = data || [];
    setQuotations(list);
    // Active = highest doc type (invoice > proforma > quotation), fallback to most recent
    const priority = { invoice: 3, proforma: 2, quotation: 1 };
    const active = list.slice().sort((a, b) =>
      (priority[b.document_type] || 0) - (priority[a.document_type] || 0)
    )[0];
    if (active) {
      // after a split the order is spread over several documents: show the whole order, not just the first one
      const group = new Set([active.id]);
      let grew = true;
      while (grew) {
        grew = false;
        list.forEach(q => {
          const linked = (q.split_from_id && group.has(q.split_from_id)) || list.some(o => group.has(o.id) && o.split_from_id === q.id);
          if (linked && !group.has(q.id) && q.document_type === active.document_type) { group.add(q.id); grew = true; }
        });
      }
      const parts = list.filter(q => group.has(q.id) && (q.currency || "USD") === (active.currency || "USD"));
      setQuotationAmount(parts.reduce((sum, q) => sum + Number(q.total_amount || 0), 0));
      setQuotationCurrency(active.currency || "USD");
    }
    // Auto-select most recent on first load only (when no selection has been made yet)
    // Use a ref-based flag so clicking New doesn't get overridden by the refresh after save
    setSelectedQuotationId(prev => {
      if (prev === "unset" && list.length > 0) return list[list.length - 1].id;
      if (prev === "unset") return null;
      return prev;
    });
  }, [trackId]);

  useEffect(() => {
    setSelectedQuotationId("unset");
    loadQuotations();
  }, [loadQuotations]);

  // Helper functions for files
  const isImageFile = (filePath) => {
    const ext = filePath.split(".").pop().toLowerCase();
    return ["jpg", "jpeg", "png", "gif", "webp", "svg"].includes(ext);
  };

  const getFileUrl = (filePath) => {
    const { data } = supabase.storage
      .from("crm-files")
      .getPublicUrl(filePath);
    return data.publicUrl;
  };

  // File upload handler
  const handleFileUpload = async () => {
    if (!fileUpload || !currentUser) return;

    try {
      setUploadingFile(true);
      
      // Generate unique file name
      const fileExt = fileUpload.name.split(".").pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
      const filePath = `stage-files/${stageId}/${fileName}`;

      // Upload to Supabase Storage
      const { error: uploadError } = await supabase.storage
        .from("crm-files")
        .upload(filePath, fileUpload);

      if (uploadError) throw uploadError;

      // Insert file record into database using RPC function
      const { error: dbError } = await supabase.rpc("add_stage_file", {
        p_track_stage_id: stageId,
        p_file_path: filePath,
        p_label: fileLabel.trim() || fileUpload.name,
        p_user: currentUser.id
      });

      if (dbError) throw dbError;

      // Reset form and reload data
      setFileUpload(null);
      setFileLabel("");
      const { data } = await supabase.rpc("get_stage_detail", {
        p_track_stage_id: stageId
      });
      setStageDetail(data);
      sileo.success({ title: "File uploaded" });
    } catch (err) {
      sileo.error({ title: "Upload failed", description: err.message });
      setError(err.message || "Failed to upload file");
    } finally {
      setUploadingFile(false);
    }
  };

  // File download handler
  const handleDownloadFile = async (file) => {
    try {
      const { data, error } = await supabase.storage
        .from("crm-files")
        .download(file.file_path);

      if (error) throw error;

      // Create download link
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.label || file.file_path.split("/").pop();
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError("Failed to download file");
    }
  };

  // File preview handler
  const handlePreviewFile = (file) => {
    setPreviewFile(file);
  };


  // Add todo
  const handleAddTodo = async (e) => {
    e.preventDefault();
    if (!todoDraft.trim() || busy) return;
    
    try {
      setBusy(true);
      
      // Get current user
      const { data: { session: _s } } = await supabase.auth.getSession(); const user = _s?.user;
      if (!user) throw new Error("User not authenticated");
      
      await supabase.rpc("add_stage_todo", {
        p_track_stage_id: stageId,
        p_title: todoDraft.trim(),
        p_due: newTodoDueDate || null,
        p_assignee: newTodoAssignee || null,
        p_user: user.id
      });

      // Reload stage detail
      const { data } = await supabase.rpc("get_stage_detail", {
        p_track_stage_id: stageId
      });
      setStageDetail(data);
      setTodoDraft("");
      setNewTodoDueDate("");
      setNewTodoAssignee("");
      sileo.success({ title: "Task added" });
      onUpdate?.();
    } catch (e) {
      sileo.error({ title: "Failed to add task", description: e.message });
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Toggle todo completion
  const handleToggleTodo = async (todoId, currentDone) => {
    try {
      setBusy(true);
      await supabase.rpc("update_stage_todo", {
        p_todo_id: todoId,
        p_done: !currentDone
      });

      const { data } = await supabase.rpc("get_stage_detail", {
        p_track_stage_id: stageId
      });
      setStageDetail(data);
      if (!currentDone) sileo.success({ title: "Task completed" });
    } catch (e) {
      sileo.error({ title: "Failed to update task", description: e.message });
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Complete stage and advance
  const handleCompleteStage = async () => {
    try {
      setBusy(true);
      const completedStageName = stageDetail?.stage?.name;
      await supabase.rpc("complete_stage_and_advance", {
        p_track_stage_id: stageId
      });
      if (trackId && completedStageName) {
        createProjectActivity(trackId, "stage_completed", { stage: completedStageName }, { trackStageId: stageId });
      }
      sileo.success({ title: "Stage completed", description: "Moving to next stage" });
      onUpdate?.();
      onClose?.();
    } catch (e) {
      sileo.error({ title: "Failed to complete stage", description: e.message });
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Jump straight to this (future) stage, marking every stage in between as done
  const handleJumpToStage = async () => {
    const targetName = stageDetail?.stage?.name;
    if (!window.confirm(`Esto marcará como completas todas las etapas anteriores hasta "${targetName}". ¿Continuar?`)) {
      return;
    }
    try {
      setBusy(true);
      await supabase.rpc("jump_to_stage", {
        p_target_track_stage_id: stageId
      });
      if (trackId && targetName) {
        createProjectActivity(trackId, "stage_completed", { stage: `Saltó a ${targetName}` }, { trackStageId: stageId });
      }
      sileo.success({ title: "Etapa actualizada", description: `Ahora en: ${targetName}` });
      onUpdate?.();
      onClose?.();
    } catch (e) {
      sileo.error({ title: "No se pudo saltar de etapa", description: e.message });
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!stageId) return null;

  const outerCls = inline
    ? "font-urbanist"
    : "fixed inset-0 bg-black/50 flex items-center justify-end z-50 font-urbanist";
  const panelCls = inline
    ? "bg-white dark:bg-darkblack-600 rounded-xl border border-bgray-200 dark:border-darkblack-400 flex flex-col"
    : "w-[1200px] max-w-[95vw] h-full bg-white dark:bg-darkblack-600 shadow-xl flex flex-col border-l border-bgray-200 dark:border-darkblack-400";

  return (
    <div className={outerCls}>
      <div className={panelCls}>
        {/* Header */}
        <div className="border-b border-bgray-200 dark:border-darkblack-400">
          <div className="flex items-center justify-between px-6 pt-5 pb-3">
            <div>
              <h2 className="text-lg font-semibold text-darkblack-700 dark:text-white">
                Stage Details
                {clientName && ` · ${clientName}`}
                {projectName && " · "}
                {projectName && (renaming ? (
                  <input
                    autoFocus value={nameDraft} onChange={e => setNameDraft(e.target.value)} disabled={savingName}
                    onKeyDown={e => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") setRenaming(false); }}
                    onBlur={saveProjectName}
                    className="inline-block w-72 max-w-full border-b-2 border-primary bg-transparent focus:outline-none text-lg font-semibold"
                  />
                ) : (
                  <>
                    {projectName}
                    {trackId && (
                      <button onClick={() => { setNameDraft(projectName); setRenaming(true); }} title="Rename project"
                        className="ml-2 align-middle p-1 rounded text-bgray-400 hover:text-primary hover:bg-bgray-100 transition">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                      </button>
                    )}
                  </>
                ))}
              </h2>
              {/* Order value badge — shown when quotation exists */}
              {quotationAmount != null && (
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-amber-50 border border-amber-200 text-amber-700 rounded-full text-xs font-semibold">
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Order: {quotationCurrency} {Number(quotationAmount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                  </span>
                  <button
                    onClick={() => setActiveTab("quotation")}
                    className="text-xs text-primary hover:underline"
                  >
                    View / Edit
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-bgray-100 dark:hover:bg-darkblack-500 rounded-lg text-bgray-600 dark:text-bgray-300 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Tabs — show Quotation tab on all stages */}
          {stageDetail && trackId && (
            <div className="flex gap-0 px-6">
              {[
                { key: "details",      label: "Stage Details", icon: null },
                { key: "conversation", label: "Conversation", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /> },
                { key: "request",      label: "Request", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /> },
                { key: "quotation",    label: "Quotation", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" /> },
                { key: "production",   label: "Production", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2M5 21H3m16 0h-2M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h0a1 1 0 011 1v5" /> },
                { key: "report",       label: "Report", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /> },
                { key: "documents",    label: "Documents", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" /> },
                { key: "shipments",    label: "Shipments", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" /> },
                { key: "emails",       label: "Emails", icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /> },
              ].map(tab => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                    activeTab === tab.key
                      ? "border-primary text-primary"
                      : "border-transparent text-bgray-500 dark:text-bgray-400 hover:text-darkblack-700 dark:hover:text-white"
                  }`}
                >
                  {tab.icon && <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">{tab.icon}</svg>}
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Content */}
        <div className={inline ? "max-h-[70vh] overflow-y-auto scrollbar-thin" : "flex-1 overflow-y-auto scrollbar-thin"}>
          {loading && (
            <div className="flex items-center justify-center py-8">
              <div className="spinner h-6 w-6 mr-3"></div>
              <span className="text-bgray-600 dark:text-bgray-300">Loading stage details...</span>
            </div>
          )}
          
          {error && (
            <div className="p-4 bg-error-50 border border-error-200 rounded-lg text-error-300 text-sm m-6">
              {error}
            </div>
          )}

          {/* Quotation Tab */}
          {stageDetail && activeTab === "quotation" && trackId && (
            <div className="flex flex-col h-full">
              {/* Quotation list header */}
              <div className="flex items-center justify-between px-5 py-3 border-b border-bgray-100 dark:border-darkblack-400 bg-bgray-50 dark:bg-darkblack-500 flex-shrink-0">
                <div className="flex items-center gap-2 overflow-x-auto scrollbar-thin pb-0.5">
                  {quotations.map((q) => {
                    const docLabel = q.document_type === "invoice" ? "Invoice" : q.document_type === "proforma" ? "Proforma" : "Quote";
                    const isSelected = selectedQuotationId === q.id;
                    return (
                      <button
                        key={q.id}
                        onClick={() => setSelectedQuotationId(q.id)}
                        className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                          isSelected
                            ? "bg-white dark:bg-darkblack-600 border-blue-400 text-blue-700 dark:text-blue-400 shadow-sm"
                            : "border-bgray-200 dark:border-darkblack-400 text-bgray-600 dark:text-bgray-300 hover:border-bgray-400"
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                          q.document_type === "invoice" ? "bg-emerald-500" :
                          q.document_type === "proforma" ? "bg-blue-500" : "bg-amber-400"
                        }`} />
                        <span>{docLabel} {q.quote_number}</span>
                        {q.purpose && <span className="text-bgray-400 dark:text-bgray-500">· {q.purpose}</span>}
                        {q.show_to_client === false && <span className="text-[10px] font-semibold text-amber-600">· hidden</span>}
                      </button>
                    );
                  })}
                  <button
                    onClick={() => setSelectedQuotationId(null)}
                    className={`flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                      (selectedQuotationId === null) && quotations.length > 0
                        ? "bg-white dark:bg-darkblack-600 border-blue-400 text-blue-700 shadow-sm"
                        : "border-dashed border-bgray-300 dark:border-darkblack-400 text-bgray-500 hover:border-primary hover:text-primary"
                    }`}
                  >
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4"/>
                    </svg>
                    New
                  </button>
                </div>
              </div>

              {/* Form */}
              <div className="flex-1 overflow-y-auto p-6">
                <QuotationForm
                  key={selectedQuotationId === "unset" ? "loading" : (selectedQuotationId ?? "new")}
                  trackId={trackId}
                  clientName={clientName}
                  projectName={projectName}
                  quotationId={selectedQuotationId === "unset" ? undefined : selectedQuotationId}
                  onSplit={(q) => { loadQuotations(); setSelectedQuotationId(q.id); }}
                  onMoved={() => { setSelectedQuotationId("unset"); loadQuotations(); }}
                  onSaved={(amount, currency) => {
                    setQuotationAmount(amount);
                    setQuotationCurrency(currency);
                    loadQuotations();
                  }}
                  onClose={() => setActiveTab("details")}
                />
              </div>
            </div>
          )}

          {/* Conversation Tab */}
          {stageDetail && activeTab === "conversation" && trackId && (
            <ConversationTab trackId={trackId} projectName={projectName} clientName={clientName} />
          )}

          {/* Client Request Tab */}
          {stageDetail && activeTab === "request" && trackId && (
            <ClientRequestTab trackId={trackId} clientName={clientName} projectName={projectName} />
          )}

          {/* Documents Tab */}
          {stageDetail && activeTab === "documents" && trackId && (
            <>
              <ShipmentDocumentsSection trackId={trackId} />
              <TrackDocumentsTab trackId={trackId} />
            </>
          )}

          {/* Report Tab */}
          {stageDetail && activeTab === "report" && trackId && (
            <ReportTab
              trackId={trackId}
              projectName={projectName}
              clientName={clientName}
              onClose={onClose}
            />
          )}

          {/* Shipments Tab */}
          {stageDetail && activeTab === "shipments" && trackId && (
            <div className="p-6">
              <ProjectShipmentsSection trackId={trackId} />
            </div>
          )}

          {/* Production Tab */}
          {stageDetail && activeTab === "production" && trackId && (
            <ProjectProductionSection trackId={trackId} />
          )}

          {/* Emails Tab */}
          {stageDetail && activeTab === "emails" && trackId && (
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold text-darkblack-700 dark:text-white">Attached Email Threads</h3>
                <span className="text-xs text-bgray-500 dark:text-bgray-400 bg-bgray-100 dark:bg-darkblack-500 px-3 py-1 rounded-full">
                  {attachedEmails.length} {attachedEmails.length === 1 ? "email" : "emails"}
                </span>
              </div>

              {loadingEmails ? (
                <div className="flex items-center justify-center py-8">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600 mr-2"></div>
                  <span className="text-sm text-bgray-600 dark:text-bgray-300">Loading emails...</span>
                </div>
              ) : attachedEmails.length === 0 ? (
                <div className="text-center py-8">
                  <svg className="w-12 h-12 mx-auto mb-2 text-bgray-400 dark:text-bgray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                  <p className="text-sm text-bgray-500 dark:text-bgray-400">No emails attached to this project yet</p>
                  <p className="text-xs text-bgray-400 dark:text-bgray-500 mt-1">Go to Email Timeline to attach emails</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {attachedEmails.map((email) => (
                    <div
                      key={email.id}
                      className="p-4 border border-bgray-200 dark:border-darkblack-400 rounded-lg hover:shadow-sm transition-shadow bg-white dark:bg-darkblack-600"
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-2">
                            <h4 className="font-medium text-darkblack-700 dark:text-white truncate">{email.subject}</h4>
                            {email.priority === "urgent" && (
                              <span className="px-2 py-0.5 bg-red-100 text-red-700 text-xs font-medium rounded-full">URGENT</span>
                            )}
                            {email.priority === "high" && (
                              <span className="px-2 py-0.5 bg-orange-100 text-orange-700 text-xs font-medium rounded-full">HIGH</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-xs text-bgray-600 dark:text-bgray-300 mb-2">
                            <span className="flex items-center gap-1">
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                              </svg>
                              {email.from_name || email.from_email}
                            </span>
                            <span className="text-bgray-400">•</span>
                            <span className="flex items-center gap-1">
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                              </svg>
                              {new Date(email.last_received_at).toLocaleDateString()}
                            </span>
                            <span className="text-bgray-400">•</span>
                            <span className="flex items-center gap-1">
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
                              </svg>
                              {email.message_count} message{email.message_count > 1 ? "s" : ""}
                            </span>
                          </div>
                          {email.last_message && (
                            <p className="text-sm text-bgray-600 dark:text-bgray-300 line-clamp-2">{email.last_message}</p>
                          )}
                        </div>
                        <div className="ml-4">
                          <span className={`inline-block px-2 py-1 text-xs font-medium rounded-full ${
                            email.type === "client"
                              ? "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300"
                              : "bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300"
                          }`}>
                            {email.type === "client" ? "Client" : "Supplier"}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {stageDetail && activeTab === "details" && (
            <div className="grid grid-cols-2 gap-6 p-6 h-full">
              {/* Left Column */}
              <div className="space-y-6">
                {/* Stage Info */}
                <div className="bg-bgray-50 dark:bg-darkblack-500 rounded-lg p-4">
                  <h3 className="text-xl font-semibold text-darkblack-700 dark:text-white mb-2">
                    {stageDetail.stage?.name}
                  </h3>
                  
                  
                  <div className="text-sm text-gray-600">
                    <p>Status: <span className="capitalize">{stageDetail.stage?.status?.replace("_", " ")}</span></p>
                    <p>Due: {stageDetail.stage?.due_date || "—"}</p>
                    {stageDetail.stage?.assignee_name && (
                      <p>Assigned to: {stageDetail.stage.assignee_name}</p>
                    )}
                  </div>
                </div>
                
                {/* Complete Stage Button */}
                <div>
                  {stageDetail.stage?.status === "in_progress" && (
                    <button
                      onClick={handleCompleteStage}
                      disabled={busy}
                      className="w-full py-2 bg-green-600 text-white rounded-lg font-medium disabled:opacity-50 hover:bg-green-700 transition"
                    >
                      {busy ? "Completing..." : "Complete & Advance to Next Stage"}
                    </button>
                  )}
                  {stageDetail.stage?.status === "not_started" && (
                    <button
                      onClick={handleJumpToStage}
                      disabled={busy}
                      className="w-full py-2 bg-blue-600 text-white rounded-lg font-medium disabled:opacity-50 hover:bg-blue-700 transition"
                    >
                      {busy ? "Actualizando..." : `⏩ Saltar hasta aquí`}
                    </button>
                  )}
                </div>

                {/* Todos Section */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-medium">Todos ({stageDetail.todos?.length || 0})</h4>
                  </div>
                  
                  {/* Todo list */}
                  <div className="space-y-2 mb-4 max-h-64 overflow-y-auto">
                    {stageDetail.todos?.map((todo) => {
                      const assigneeProfile = profiles.find(p => p.id === todo.assignee_user_id);
                      const creatorProfile = profiles.find(p => p.id === todo.created_by);
                      return (
                        <div key={todo.id} className="flex items-start gap-3 p-3 bg-white dark:bg-darkblack-500 rounded-lg border border-bgray-200 dark:border-darkblack-400">
                          <input
                            type="checkbox"
                            checked={todo.is_done}
                            onChange={() => handleToggleTodo(todo.id, todo.is_done)}
                            className="mt-0.5 rounded border-bgray-300 text-primary focus:ring-primary"
                            disabled={busy}
                          />
                          <div className="flex-1 min-w-0">
                            <p className={`text-sm ${todo.is_done ? "line-through text-gray-500" : "text-darkblack-700 dark:text-white"}`}>
                              {todo.title}
                            </p>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1">
                              {todo.due_date && (
                                <p className="text-xs text-gray-500">Due: {todo.due_date}</p>
                              )}
                              {assigneeProfile && (
                                <p className="text-xs text-violet-600 dark:text-violet-400">
                                  Assigned to: {assigneeProfile.full_name}
                                </p>
                              )}
                              {creatorProfile && (
                                <p className="text-xs text-gray-400">
                                  By: {creatorProfile.full_name}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Add todo form */}
                  <form onSubmit={handleAddTodo} className="space-y-2">
                    <input
                      type="text"
                      value={todoDraft}
                      onChange={(e) => setTodoDraft(e.target.value)}
                      placeholder="Add a todo..."
                      disabled={busy}
                      className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white placeholder-bgray-500"
                    />
                    <div className="flex gap-2">
                      <input
                        type="date"
                        value={newTodoDueDate}
                        onChange={(e) => setNewTodoDueDate(e.target.value)}
                        disabled={busy}
                        className="flex-1 px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                      />
                      <select
                        value={newTodoAssignee}
                        onChange={(e) => setNewTodoAssignee(e.target.value)}
                        disabled={busy}
                        className="flex-1 px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                      >
                        <option value="">Assign to...</option>
                        {profiles.map(p => (
                          <option key={p.id} value={p.id}>{p.full_name}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="submit"
                      disabled={!todoDraft.trim() || busy}
                      className="w-full px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
                    >
                      {busy ? "Adding..." : "Add"}
                    </button>
                  </form>
                </div>

                {/* Key Dates Section */}
                {trackId && (
                  <div className="pt-2 border-t border-bgray-100 dark:border-darkblack-500">
                    <KeyDatesSection trackId={trackId} />
                  </div>
                )}

              </div>

              {/* Right Column */}
              <div className="space-y-6">
                {/* Files Section */}
                <div>
                  <h4 className="font-medium mb-3">Files ({stageDetail.files?.length || 0})</h4>
                  
                  {/* File Upload Form */}
                  <div className="mb-4 p-3 border-2 border-dashed border-gray-300 rounded-lg">
                    <input
                      type="file"
                      onChange={(e) => setFileUpload(e.target.files[0])}
                      disabled={uploadingFile}
                      className="block w-full text-sm text-gray-500 mb-2 file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 disabled:opacity-50"
                      accept="*/*"
                    />
                    {fileUpload && (
                      <div className="mt-2">
                        <input
                          type="text"
                          value={fileLabel}
                          onChange={(e) => setFileLabel(e.target.value)}
                          placeholder="File label (optional)"
                          disabled={uploadingFile}
                          className="w-full px-3 py-2 text-sm border border-gray-300 rounded mb-2 disabled:bg-gray-50"
                        />
                        <div className="flex gap-2">
                          <button
                            onClick={handleFileUpload}
                            disabled={uploadingFile || !fileUpload}
                            className="px-4 py-2 bg-green-600 text-white rounded text-sm hover:bg-green-700 disabled:opacity-50 flex items-center"
                          >
                            {uploadingFile && (
                              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                            )}
                            {uploadingFile ? "Uploading..." : "Upload File"}
                          </button>
                          <button
                            onClick={() => {
                              setFileUpload(null);
                              setFileLabel("");
                            }}
                            disabled={uploadingFile}
                            className="px-4 py-2 bg-gray-500 text-white rounded text-sm hover:bg-gray-600 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Files List */}
                  {stageDetail.files?.length > 0 && (
                    <div className="space-y-2">
                      {stageDetail.files.map((file) => (
                        <div key={file.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                          <div className="flex-1">
                            <p className="text-sm font-medium">{file.label || file.file_path.split("/").pop()}</p>
                            <p className="text-xs text-gray-500">
                              Uploaded by {file.uploaded_by_name || "Unknown"} on {new Date(file.uploaded_at).toLocaleDateString()}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            {isImageFile(file.file_path) && (
                              <button
                                onClick={() => handlePreviewFile(file)}
                                className="text-blue-600 text-sm hover:underline"
                              >
                                Preview
                              </button>
                            )}
                            <button
                              onClick={() => handleDownloadFile(file)}
                              className="text-green-600 text-sm hover:underline"
                            >
                              Download
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Enhanced File Preview Modal */}
      {previewFile && (
        <div 
          className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50" 
          onClick={() => setPreviewFile(null)}
        >
          <div 
            className="max-w-5xl max-h-5xl w-full mx-4 bg-white dark:bg-darkblack-600 rounded-lg shadow-xl" 
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex justify-between items-center p-4 border-b border-bgray-200 dark:border-darkblack-400">
              <h3 className="font-semibold text-lg text-darkblack-700 dark:text-white">
                {previewFile.label || previewFile.file_path.split("/").pop()}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleDownloadFile(previewFile)}
                  className="px-3 py-1 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 transition-colors flex items-center gap-1"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  Download
                </button>
                <button
                  onClick={() => setPreviewFile(null)}
                  className="p-2 hover:bg-bgray-100 dark:hover:bg-darkblack-500 rounded transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="p-4 max-h-[70vh] overflow-auto">
              {isImageFile(previewFile.file_path) ? (
                <img
                  src={getFileUrl(previewFile.file_path)}
                  alt={previewFile.label || "Preview"}
                  className="max-w-full h-auto rounded-lg mx-auto"
                />
              ) : previewFile.file_path.endsWith('.pdf') ? (
                <div className="text-center py-8">
                  <svg className="w-16 h-16 text-bgray-400 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  <p className="text-bgray-600 dark:text-bgray-300 mb-4">PDF Document</p>
                  <a
                    href={getFileUrl(previewFile.file_path)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                    Open in new tab
                  </a>
                </div>
              ) : (
                <div className="text-center py-8">
                  <svg className="w-16 h-16 text-bgray-400 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  <p className="text-bgray-600 dark:text-bgray-300 mb-4">
                    File Type: {previewFile.file_path.split('.').pop()?.toUpperCase() || 'Unknown'}
                  </p>
                  <p className="text-sm text-bgray-500 dark:text-bgray-400 mb-4">
                    This file type cannot be previewed. You can download it to view the contents.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}