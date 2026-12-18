import React, { useCallback, useEffect, useRef, useState } from "react";
import { matchSupplierByName } from "../lib/suppliers";

const toBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const CURRENCIES = ["USD", "COP", "EUR", "CNY", "HKD"];

export default function AIQuotationImporter({ currency, suppliers = [], supabase, onSupplierCreated, onImport, onClose }) {
  const [step, setStep] = useState("pick"); // pick | loading | review | error
  const [dragOver, setDragOver] = useState(false);
  const [editItems, setEditItems] = useState([]);
  const [supplierInfo, setSupplierInfo] = useState(null);
  const [detectedCurrency, setDetectedCurrency] = useState(currency);
  const [exchangeRate, setExchangeRate] = useState(""); // optional: 1 {document currency} = X {supplier currency}, applied to every imported item
  const [errorMsg, setErrorMsg] = useState("");
  const [imagePreview, setImagePreview] = useState("");

  // Supplier resolution state
  const [resolvedSupplier, setResolvedSupplier] = useState(null); // matched DB supplier object
  const [supplierStatus, setSupplierStatus] = useState("idle"); // idle | matched | no_match | creating | created
  const [showSupplierSearch, setShowSupplierSearch] = useState(false);
  const [supplierSearchText, setSupplierSearchText] = useState("");
  const [createError, setCreateError] = useState("");

  const fileRef = useRef(null);

  const processFile = useCallback(async (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    setImagePreview(URL.createObjectURL(file));
    setStep("loading");
    try {
      const base64 = await toBase64(file);
      const res = await fetch("/api/ai-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: base64, mimeType: file.type, type: "quotation" }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `API error ${res.status}`);
      }
      const extracted = await res.json();
      const info = extracted.supplier || null;
      setSupplierInfo(info);
      setDetectedCurrency(extracted.currency || currency);
      setEditItems(
        (extracted.items || []).map((item, i) => ({
          id: i,
          checked: true,
          item_number: item.item_number || "",
          description: item.description || "",
          quantity: Number(item.quantity) || 1,
          unit_price: Number(item.unit_price) || 0,
          client_price: "",   // optional: what the client pays, in the document currency
        }))
      );
      // Auto-match supplier
      if (info?.name) {
        const match = matchSupplierByName(info.name, suppliers);
        if (match) {
          setResolvedSupplier(match);
          setSupplierStatus("matched");
        } else {
          setResolvedSupplier(null);
          setSupplierStatus("no_match");
        }
      } else {
        setSupplierStatus("idle");
      }
      setStep("review");
    } catch (e) {
      setErrorMsg(e.message);
      setStep("error");
    }
  }, [currency, suppliers]);

  // Global paste listener (Ctrl+V) — active only on pick step
  useEffect(() => {
    if (step !== "pick") return;
    const handlePaste = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) processFile(file);
          break;
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [step, processFile]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const updateItem = (id, field, val) =>
    setEditItems(prev => prev.map(it => it.id === id ? { ...it, [field]: val } : it));

  const toggleItem = (id) =>
    setEditItems(prev => prev.map(it => it.id === id ? { ...it, checked: !it.checked } : it));

  const allChecked = editItems.length > 0 && editItems.every(it => it.checked);
  const toggleAll = () => setEditItems(prev => prev.map(it => ({ ...it, checked: !allChecked })));
  const checkedCount = editItems.filter(it => it.checked).length;
  const isFx = detectedCurrency && detectedCurrency !== currency;

  // Create supplier in DB from AI-detected info
  const handleCreateSupplier = async () => {
    if (!supplierInfo?.name) return;
    setSupplierStatus("creating");
    setCreateError("");
    try {
      const payload = {
        name: supplierInfo.name,
        address: supplierInfo.address || "",
        email: supplierInfo.email || "",
        sales_person: supplierInfo.contact_person || "",
        wechat_or_whatsapp: supplierInfo.phone || "",
        website: "",
      };
      const { data, error } = await supabase.from("suppliers").insert(payload).select().single();
      if (error) throw error;
      setResolvedSupplier(data);
      setSupplierStatus("created");
      onSupplierCreated?.(data);
    } catch (e) {
      setCreateError(e.message);
      setSupplierStatus("no_match");
    }
  };

  // Filtered supplier list for override search
  const filteredSuppliers = suppliers.filter(s =>
    s.name.toLowerCase().includes(supplierSearchText.toLowerCase())
  );

  const updateSupplierField = (field, value) => setSupplierInfo(prev => ({ ...prev, [field]: value }));

  // Re-run matching once the user finishes correcting a name the AI got
  // wrong — a manual "Pick existing"/"Don't link"/"Create new" already
  // moved past auto-matching, so only re-match while still in that state.
  const handleNameBlur = () => {
    if (!supplierInfo?.name || !["matched", "no_match"].includes(supplierStatus)) return;
    const match = matchSupplierByName(supplierInfo.name, suppliers);
    setResolvedSupplier(match);
    setSupplierStatus(match ? "matched" : "no_match");
  };

  const handleImport = () => {
    const items = editItems
      .filter(it => it.checked)
      .map(it => ({
        tempId: Math.random().toString(36).slice(2),
        catalog_item_id: null,
        item_number: it.item_number,
        description: it.description,
        picture_url: "",
        price: it.client_price === "" || it.client_price == null ? "" : String(it.client_price),
        quantity: it.quantity,
        moq: "",
        supplier_id: resolvedSupplier?.id || null,
        supplier_price: it.unit_price.toString(),
        supplier_currency: isFx ? detectedCurrency : "",
        supplier_exchange_rate: isFx && parseFloat(exchangeRate) > 0 ? String(parseFloat(exchangeRate)) : "",
        pictureFile: null,
        picturePreview: "",
      }));
    onImport(items, supplierInfo);
  };

  return (
    <div className="fixed inset-0 z-[10000] bg-black/80 flex items-center justify-center p-4">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      <div className="bg-white dark:bg-darkblack-600 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-gray-100 dark:border-darkblack-400 shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-lg">🤖</span>
            <span className="font-bold text-darkblack-700 dark:text-white">AI Import</span>
            {step === "review" && (
              <span className="text-xs text-bgray-500 dark:text-bgray-400">— Review before importing</span>
            )}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-4">

          {/* ── Pick step ── */}
          {step === "pick" && (
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`
                relative flex flex-col items-center justify-center gap-5 py-12 px-6
                border-2 border-dashed rounded-2xl transition-all cursor-default
                ${dragOver
                  ? "border-primary bg-primary/5 scale-[1.01]"
                  : "border-bgray-200 dark:border-darkblack-400 hover:border-bgray-300 dark:hover:border-darkblack-300"
                }
              `}
            >
              <div className="flex flex-col items-center gap-2 text-center">
                <div className="w-14 h-14 rounded-2xl bg-bgray-50 dark:bg-darkblack-500 flex items-center justify-center text-2xl border border-bgray-100 dark:border-darkblack-400">
                  📋
                </div>
                <p className="text-base font-semibold text-darkblack-700 dark:text-white">
                  Paste your screenshot
                </p>
                <kbd className="px-2.5 py-1 bg-bgray-100 dark:bg-darkblack-500 text-bgray-600 dark:text-bgray-300 text-xs font-mono rounded-lg border border-bgray-200 dark:border-darkblack-400 shadow-sm">
                  Ctrl + V
                </kbd>
                <p className="text-xs text-bgray-400 dark:text-bgray-500 mt-1">
                  Works right after you take a screenshot — no need to save the file
                </p>
              </div>

              <div className="flex items-center gap-3 w-full max-w-xs">
                <div className="flex-1 h-px bg-bgray-200 dark:bg-darkblack-400" />
                <span className="text-xs text-bgray-400 dark:text-bgray-500">or</span>
                <div className="flex-1 h-px bg-bgray-200 dark:bg-darkblack-400" />
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  onClick={() => fileRef.current?.click()}
                  className="flex items-center gap-2 px-5 py-2.5 border border-bgray-200 dark:border-darkblack-400 rounded-xl text-sm font-medium text-bgray-600 dark:text-bgray-300 hover:border-primary hover:text-primary dark:hover:text-primary transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  Browse file
                </button>
                <p className="text-xs text-bgray-400 dark:text-bgray-500">or drag & drop here</p>
              </div>

              {dragOver && (
                <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-primary/5">
                  <p className="text-primary font-semibold text-sm">Drop to analyze</p>
                </div>
              )}
            </div>
          )}

          {/* ── Loading ── */}
          {step === "loading" && (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              {imagePreview && (
                <img
                  src={imagePreview}
                  alt="Uploaded quotation"
                  className="w-28 h-28 object-cover rounded-xl border border-gray-200 dark:border-darkblack-400 opacity-60"
                />
              )}
              <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
              <p className="text-sm text-bgray-600 dark:text-bgray-300 font-medium">Analyzing your quotation…</p>
              <p className="text-xs text-bgray-400">Usually takes 5–10 seconds</p>
            </div>
          )}

          {/* ── Error ── */}
          {step === "error" && (
            <div className="py-12 text-center">
              <p className="text-2xl mb-3">❌</p>
              <p className="text-sm font-semibold text-darkblack-700 dark:text-white mb-1">Could not analyze the image</p>
              <p className="text-xs text-bgray-500 dark:text-bgray-400 mb-5 max-w-sm mx-auto">{errorMsg}</p>
              <button
                onClick={() => setStep("pick")}
                className="px-4 py-2 bg-gray-100 dark:bg-darkblack-500 rounded-lg text-sm text-gray-700 dark:text-bgray-300 hover:bg-gray-200 dark:hover:bg-darkblack-400 transition"
              >
                Try again
              </button>
            </div>
          )}

          {/* ── Review ── */}
          {step === "review" && (
            <>
              {/* Image + supplier card */}
              <div className="flex gap-3">
                {imagePreview && (
                  <img
                    src={imagePreview}
                    alt="Scanned quotation"
                    className="w-20 h-20 object-cover rounded-xl border border-gray-200 dark:border-darkblack-400 shrink-0"
                  />
                )}
                {supplierInfo && (
                  // Gate on the object, not on .name being truthy — the name
                  // is now an editable input, and momentarily clearing it
                  // (e.g. select-all to retype a wrong AI-detected name)
                  // must not collapse this whole panel out from under the user.
                  <div className="flex-1 bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800/50 rounded-xl p-3 space-y-2">
                    <div>
                      <p className="text-[10px] font-semibold text-blue-500 uppercase tracking-wide mb-0.5">Supplier Detected — edit if the AI got it wrong</p>
                      <input
                        type="text"
                        value={supplierInfo.name || ""}
                        onChange={e => updateSupplierField("name", e.target.value)}
                        onBlur={handleNameBlur}
                        placeholder="Supplier name"
                        className="w-full font-semibold text-sm text-darkblack-700 dark:text-white leading-tight bg-transparent border-0 border-b border-dashed border-blue-200 dark:border-blue-800 focus:border-primary outline-none px-0 py-0.5 transition"
                      />
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1">
                        <span className="flex items-center gap-1 text-xs text-bgray-500 dark:text-bgray-400">
                          👤
                          <input type="text" value={supplierInfo.contact_person || ""} onChange={e => updateSupplierField("contact_person", e.target.value)} placeholder="Contact" className="w-24 bg-transparent border-0 border-b border-dashed border-transparent hover:border-blue-200 focus:border-primary outline-none" />
                        </span>
                        <span className="flex items-center gap-1 text-xs text-bgray-500 dark:text-bgray-400">
                          📞
                          <input type="text" value={supplierInfo.phone || ""} onChange={e => updateSupplierField("phone", e.target.value)} placeholder="Phone" className="w-28 bg-transparent border-0 border-b border-dashed border-transparent hover:border-blue-200 focus:border-primary outline-none" />
                        </span>
                        <span className="flex items-center gap-1 text-xs text-bgray-500 dark:text-bgray-400">
                          ✉️
                          <input type="text" value={supplierInfo.email || ""} onChange={e => updateSupplierField("email", e.target.value)} placeholder="Email" className="w-36 bg-transparent border-0 border-b border-dashed border-transparent hover:border-blue-200 focus:border-primary outline-none" />
                        </span>
                      </div>
                      <input
                        type="text"
                        value={supplierInfo.address || ""}
                        onChange={e => updateSupplierField("address", e.target.value)}
                        placeholder="Address"
                        className="w-full text-xs text-bgray-400 dark:text-bgray-500 leading-tight mt-0.5 bg-transparent border-0 border-b border-dashed border-transparent hover:border-blue-200 focus:border-primary outline-none"
                      />
                    </div>

                    {/* Supplier resolution widget */}
                    <div className="border-t border-blue-100 dark:border-blue-800/50 pt-2 space-y-2">

                      {/* Current resolution status */}
                      {supplierStatus === "creating" && (
                        <div className="flex items-center gap-2">
                          <div className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                          <span className="text-xs text-bgray-500">Creating supplier…</span>
                        </div>
                      )}
                      {supplierStatus === "created" && resolvedSupplier && (
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                          <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                            Created: <span className="text-darkblack-700 dark:text-white">{resolvedSupplier.name}</span>
                          </span>
                        </div>
                      )}
                      {supplierStatus === "matched" && resolvedSupplier && (
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-green-500 shrink-0" />
                          <span className="text-xs font-medium text-green-700 dark:text-green-400">
                            Linked: <span className="text-darkblack-700 dark:text-white">{resolvedSupplier.name}</span>
                          </span>
                        </div>
                      )}
                      {supplierStatus === "no_match" && (
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-bgray-300 shrink-0" />
                          <span className="text-xs text-bgray-500 dark:text-bgray-400">No supplier linked</span>
                        </div>
                      )}

                      {createError && (
                        <p className="text-xs text-red-500">{createError}</p>
                      )}

                      {/* Action buttons — always visible */}
                      {supplierStatus !== "creating" && (
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            onClick={handleCreateSupplier}
                            disabled={!supplierInfo?.name?.trim()}
                            className="flex items-center gap-1 px-2.5 py-1 bg-primary text-white text-xs font-semibold rounded-lg hover:bg-primary/90 transition disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            + Create new
                          </button>
                          <button
                            onClick={() => { setShowSupplierSearch(v => !v); setSupplierSearchText(""); }}
                            className="px-2.5 py-1 border border-bgray-200 dark:border-darkblack-400 text-xs text-bgray-600 dark:text-bgray-300 rounded-lg hover:border-primary hover:text-primary transition"
                          >
                            {showSupplierSearch ? "Cancel search" : "Pick existing"}
                          </button>
                          {resolvedSupplier && (
                            <button
                              onClick={() => { setResolvedSupplier(null); setSupplierStatus("no_match"); setShowSupplierSearch(false); }}
                              className="text-xs text-bgray-400 hover:text-red-500 underline underline-offset-2 transition"
                            >
                              Don't link
                            </button>
                          )}
                        </div>
                      )}

                      {/* Search dropdown */}
                      {showSupplierSearch && (
                        <div className="relative">
                          <input
                            type="text"
                            autoFocus
                            value={supplierSearchText}
                            onChange={e => setSupplierSearchText(e.target.value)}
                            placeholder="Search your suppliers…"
                            className="w-full px-2.5 py-1.5 border border-blue-200 dark:border-blue-700 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary placeholder-bgray-300"
                          />
                          {filteredSuppliers.length > 0 && (
                            <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-darkblack-500 border border-gray-200 dark:border-darkblack-400 rounded-lg shadow-lg z-10 max-h-36 overflow-y-auto">
                              {filteredSuppliers.map(s => (
                                <button
                                  key={s.id}
                                  onClick={() => {
                                    setResolvedSupplier(s);
                                    setSupplierStatus("matched");
                                    setShowSupplierSearch(false);
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs hover:bg-bgray-50 dark:hover:bg-darkblack-400 text-darkblack-700 dark:text-white border-b border-gray-100 dark:border-darkblack-400 last:border-0"
                                >
                                  {s.name}
                                </button>
                              ))}
                            </div>
                          )}
                          {filteredSuppliers.length === 0 && supplierSearchText && (
                            <p className="text-xs text-bgray-400 mt-1.5 px-1">No match found.</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Supplier price currency (editable) + optional exchange rate */}
              <div className="flex items-center gap-3 flex-wrap text-xs">
                <label className="flex items-center gap-2 text-bgray-600 dark:text-bgray-300">
                  Supplier price currency
                  <select value={detectedCurrency} onChange={e => setDetectedCurrency(e.target.value)}
                    className="px-2 py-1 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary">
                    {[...new Set([detectedCurrency, currency, ...CURRENCIES])].filter(Boolean).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                {isFx && (
                  <label className="flex items-center gap-2 text-bgray-600 dark:text-bgray-300" title="Optional. Leave empty to set it later in the document or per item.">
                    Exchange rate: 1 {currency} =
                    <input type="number" min="0" step="0.0001" value={exchangeRate} onChange={e => setExchangeRate(e.target.value)} onWheel={e => e.target.blur()} placeholder="optional"
                      className="w-24 px-2 py-1 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs text-right bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary placeholder-bgray-300" />
                    {detectedCurrency}
                  </label>
                )}
              </div>
              {isFx && (
                <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/50 rounded-xl px-4 py-3 flex gap-2.5">
                  <span className="text-amber-500 shrink-0">⚠️</span>
                  <div>
                    <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      Supplier prices are in <strong>{detectedCurrency}</strong> — your document is {currency}
                    </p>
                    <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5">
                      The client price below is in {currency}. {parseFloat(exchangeRate) > 0 ? "The exchange rate you entered is applied to every imported item." : "Enter the exchange rate above, or set it in the document header after importing."}
                    </p>
                  </div>
                </div>
              )}

              {/* Items table */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-semibold text-bgray-600 dark:text-bgray-300 uppercase tracking-wide">
                    {editItems.length} item{editItems.length !== 1 ? "s" : ""} found
                  </p>
                  <button onClick={toggleAll} className="text-xs text-primary hover:underline">
                    {allChecked ? "Deselect all" : "Select all"}
                  </button>
                </div>

                <div className="border border-gray-200 dark:border-darkblack-400 rounded-xl overflow-hidden">
                  <div className="grid grid-cols-[20px_90px_1fr_50px_90px_110px] gap-2 px-3 py-2 bg-gray-50 dark:bg-darkblack-500 text-[10px] font-semibold text-bgray-500 dark:text-bgray-400 uppercase tracking-wide">
                    <span />
                    <span>Item #</span>
                    <span>Description</span>
                    <span className="text-center">Qty</span>
                    <span className="text-right">Cost ({detectedCurrency})</span>
                    <span className="text-right" title="Optional: what the client pays, in the document currency">Client ({currency}) <span className="normal-case font-normal text-bgray-400">opt.</span></span>
                  </div>

                  {editItems.map((item) => (
                    <div
                      key={item.id}
                      className={`grid grid-cols-[20px_90px_1fr_50px_90px_110px] gap-2 px-3 py-2.5 border-t border-gray-100 dark:border-darkblack-400 items-start transition-opacity ${!item.checked ? "opacity-35" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={() => toggleItem(item.id)}
                        className="mt-2 w-3.5 h-3.5 rounded accent-primary cursor-pointer shrink-0"
                      />
                      <input
                        type="text"
                        value={item.item_number}
                        onChange={e => updateItem(item.id, "item_number", e.target.value)}
                        placeholder="SKU"
                        className="w-full px-2 py-1.5 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary placeholder-bgray-300"
                      />
                      <textarea
                        value={item.description}
                        onChange={e => updateItem(item.id, "description", e.target.value)}
                        rows={2}
                        className="w-full px-2 py-1.5 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary resize-none leading-relaxed"
                      />
                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={e => updateItem(item.id, "quantity", parseInt(e.target.value) || 1)}
                        onWheel={e => e.target.blur()}
                        className="w-full px-2 py-1.5 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary text-center"
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.unit_price}
                        onChange={e => updateItem(item.id, "unit_price", parseFloat(e.target.value) || 0)}
                        onWheel={e => e.target.blur()}
                        className="w-full px-2 py-1.5 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary text-right"
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.client_price}
                        onChange={e => updateItem(item.id, "client_price", e.target.value)}
                        onWheel={e => e.target.blur()}
                        placeholder="—"
                        title="Optional: leave empty to set the client price after importing"
                        className="w-full px-2 py-1.5 border border-gray-200 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-primary text-right placeholder-bgray-300"
                      />
                    </div>
                  ))}
                </div>

                <p className="text-xs text-bgray-400 dark:text-bgray-500 mt-2">
                  ℹ️ The first price is imported as <strong>Supplier Cost</strong>. The <strong>Client</strong> price is optional: fill it in now for the items you already know, or leave it empty and set it after importing.
                </p>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        {step === "review" && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 dark:border-darkblack-400 shrink-0">
            <p className="text-xs text-bgray-400 dark:text-bgray-500">
              {checkedCount} of {editItems.length} selected
              {resolvedSupplier && (
                <span className="ml-2 text-green-600 dark:text-green-400">· supplier linked</span>
              )}
            </p>
            <div className="flex items-center gap-3">
              <button
                onClick={onClose}
                className="px-4 py-2 text-sm text-bgray-600 dark:text-bgray-300 hover:text-darkblack-700 dark:hover:text-white transition"
              >
                Cancel
              </button>
              <button
                onClick={handleImport}
                disabled={checkedCount === 0}
                className="px-5 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1.5"
              >
                Import {checkedCount} item{checkedCount !== 1 ? "s" : ""}
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
