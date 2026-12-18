import React, { useRef, useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { supabase } from "../supabaseClient";
import { BANK_DETAILS } from "../lib/companyInfo";
import { exportQuotationExcel, fetchStaffQuotationExtras } from "../lib/quotationExcel";
import { exportCustomsInvoiceExcel, fetchCustomsExtras } from "../lib/customsInvoiceExcel";
import { fetchFreshDocContext, fetchFreshQuotationItems, fetchFreshPayments, fetchReadiness, clientHasContactData } from "../lib/freshDoc";

const formatDateLong = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  return `${months[parseInt(m, 10) - 1]} ${parseInt(d, 10)}, ${y}`;
};

const COMPANY_INFO = {
  name: "INTERASIA SAS (HONGKONG) TRADE COMPANY LIMITED",
  phone: "+86 (21) 52997308",
  mobile: "+86-18616329307",
  website: "www.interasia.com.co",
};

const DOC_META = {
  quotation: { title: "QUOTATION",          refLabel: "Quote Number",    amountLabel: "Total Amount",  titleEs: "Cotización"        },
  proforma:  { title: "PROFORMA INVOICE",   refLabel: "Proforma Number", amountLabel: "Amount Due",    titleEs: "Factura Proforma"  },
  invoice:   { title: "COMMERCIAL INVOICE", refLabel: "Invoice Number",  amountLabel: "Amount Due",    titleEs: "Factura Comercial" },
};

function buildWhatsAppMessage(lang, { docMeta, quoteNumber, clientName, projectName, currency, grandTotal, deliveryTime, incoterm, validUntil, shareUrl, annexUrl, formatMoney }) {
  const total = `${currency} ${formatMoney(grandTotal)}`;
  const validLine = validUntil ? formatDateLong(validUntil) : null;

  const en = [
    `Hello *${clientName || "there"}* 👋`,
    ``,
    `Please find your *${docMeta.title} #${quoteNumber}*.`,
    ``,
    `📦 *Total: ${total}*`,
    deliveryTime ? `📅 Delivery: ${deliveryTime}` : null,
    incoterm     ? `📋 Incoterm: ${incoterm}`      : null,
    validLine    ? `⏳ Valid until: ${validLine}`   : null,
    ``,
    `You can view the full document anytime here:`,
    shareUrl,
    annexUrl ? `` : null,
    annexUrl ? `📋 *Technical Specifications:*` : null,
    annexUrl ? annexUrl : null,
    ``,
    `Thank you for your business!`,
    `_Interasia SAS (HK) Trade Company_`,
  ].filter(l => l !== null).join("\n");

  const es = [
    `Hola *${clientName || ""}* 👋`,
    ``,
    `Le compartimos su *${docMeta.titleEs} #${quoteNumber}*.`,
    ``,
    `📦 *Total: ${total}*`,
    deliveryTime ? `📅 Entrega: ${deliveryTime}` : null,
    incoterm     ? `📋 Incoterm: ${incoterm}`     : null,
    validLine    ? `⏳ Válido hasta: ${validLine}` : null,
    ``,
    `Puede ver el documento completo en cualquier momento aquí:`,
    shareUrl,
    annexUrl ? `` : null,
    annexUrl ? `📋 *Especificaciones Técnicas:*` : null,
    annexUrl ? annexUrl : null,
    ``,
    `¡Gracias por su confianza!`,
    `_Interasia SAS (HK) Trade Company_`,
  ].filter(l => l !== null).join("\n");

  if (lang === "en") return en;
  if (lang === "es") return es;
  return `${en}\n\n---\n\n${es}`;
}

function WhatsAppModal({ onClose, quotation, clientName, projectName, grandTotal, formatMoney }) {
  const [lang, setLang] = useState("en");
  const [copied, setCopied] = useState(false);
  const [annexUrl, setAnnexUrl] = useState(null);

  const shareUrl = `${window.location.origin}/q/${quotation.quote_number}`;
  const docMeta = DOC_META[quotation.document_type] || DOC_META.quotation;

  useEffect(() => {
    if (!quotation?.id) return;
    supabase.from("technical_annexes").select("annex_number").eq("quotation_id", quotation.id).maybeSingle()
      .then(({ data }) => {
        if (data?.annex_number) setAnnexUrl(`${window.location.origin}/a/${data.annex_number}`);
      });
  }, [quotation?.id]);

  const message = buildWhatsAppMessage(lang, {
    docMeta,
    quoteNumber: quotation.quote_number,
    clientName,
    projectName,
    currency: quotation.currency || "USD",
    grandTotal,
    deliveryTime: quotation.delivery_time,
    incoterm: quotation.incoterm ? `${quotation.incoterm}${quotation.incoterm_location ? ` ${quotation.incoterm_location}` : ""}` : null,
    validUntil: quotation.valid_until || null,
    shareUrl,
    annexUrl,
    formatMoney,
  });

  const handleCopy = () => {
    navigator.clipboard.writeText(message).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleOpenWhatsApp = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank");
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-[#25D366]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
            </svg>
            <span className="font-semibold text-gray-800">Share via WhatsApp</span>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 transition">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Public link */}
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">Customer link</p>
            <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <svg className="w-4 h-4 text-gray-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
              </svg>
              <span className="text-xs text-gray-600 truncate flex-1">{shareUrl}</span>
            </div>
          </div>

          {/* Language toggle */}
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">Message language</p>
            <div className="flex gap-2">
              {[["en", "English"], ["es", "Español"], ["both", "Both"]].map(([v, label]) => (
                <button
                  key={v}
                  onClick={() => setLang(v)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                    lang === v
                      ? "bg-[#25D366] text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Message preview */}
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">Message preview</p>
            <pre className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-3 text-xs text-gray-700 whitespace-pre-wrap font-sans max-h-52 overflow-y-auto">
              {message}
            </pre>
          </div>

          {/* Actions */}
          <div className="flex gap-2 pt-1">
            <button
              onClick={handleCopy}
              className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition"
            >
              {copied ? (
                <>
                  <svg className="w-4 h-4 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Copied!
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  Copy
                </>
              )}
            </button>
            <button
              onClick={handleOpenWhatsApp}
              className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#25D366] text-white text-sm font-semibold hover:bg-[#1ebe5d] transition"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
              Open WhatsApp
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function QuotationPDF({
  quotation,
  items,
  clientName: clientNameProp,
  projectName: projectNameProp,
  totalAmount,
  commissionPct = 0,
  showCommission = false,
  discountType = "percentage",
  discountValue = 0,
  payments = [],
  onClose,
  standalone = false,
  readOnly = false,
}) {
  const printRef = useRef(null);
  const navigate = useNavigate();
  const [showWhatsApp, setShowWhatsApp] = useState(false);
  const [clientDetailsByName, setClientDetails] = useState(null);
  // the client as it is saved now (the quotation only keeps the name it had when it was written)
  const [fresh, setFresh] = useState(null);
  useEffect(() => {
    if (!quotation?.id) { setFresh(null); return; }
    let cancelled = false;
    fetchFreshDocContext(supabase, quotation.id).then(f => { if (!cancelled) setFresh(f); }).catch(() => {});
    return () => { cancelled = true; };
  }, [quotation?.id]);
  const clientName = fresh?.clientName || clientNameProp;
  const projectName = fresh?.projectName || projectNameProp;
  const clientDetails = fresh?.clientDetails || clientDetailsByName;

  useEffect(() => {
    if (!clientName) { setClientDetails(null); return; }
    let cancelled = false;
    supabase.from("clients").select("*").eq("company_name", clientName).maybeSingle().then(({ data }) => {
      if (!cancelled) setClientDetails(data || null);
    });
    return () => { cancelled = true; };
  }, [clientName]);

  const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const currency = quotation.currency || "USD";
  const docMeta = DOC_META[quotation.document_type] || DOC_META.invoice;

  const formatMoney = (amount) =>
    new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount || 0);

  const commissionAmount = totalAmount * (commissionPct / 100);
  const discountAmount = discountType === "fixed" ? discountValue : totalAmount * (discountValue / 100);
  const grandTotal = totalAmount + commissionAmount - discountAmount;
  const showPayments = (quotation.document_type === "proforma" || quotation.document_type === "invoice") && payments.length > 0;
  const totalPaid = payments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
  const balanceDue = Math.max(grandTotal - totalPaid, 0);

  const handleDownloadPDF = async () => {
    const el = printRef.current;
    if (!el) return;

    const prevMinH = el.style.minHeight;
    el.style.minHeight = "auto";
    await new Promise(r => setTimeout(r, 50));

    const scale = 1.5;
    const canvas = await html2canvas(el, { scale, useCORS: true, backgroundColor: "#ffffff" });

    // Measure unbreakable blocks (table rows + tagged sections) in canvas pixels,
    // while the DOM is still in the same layout state as the capture
    const elTop = el.getBoundingClientRect().top;
    const blocks = [...el.querySelectorAll("tbody tr, .pdf-block")].map(b => {
      const r = b.getBoundingClientRect();
      return { top: (r.top - elTop) * scale, bottom: (r.bottom - elTop) * scale };
    });

    el.style.minHeight = prevMinH;

    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pdfW = pdf.internal.pageSize.getWidth();
    const pdfPageH = pdf.internal.pageSize.getHeight();
    const pxPerMm = canvas.width / pdfW;
    const topM = 8, botM = 8; // vertical page margins (mm) so content never touches the edge
    const fullHpx = pdfPageH * pxPerMm;
    const topMpx = topM * pxPerMm;
    const botMpx = botM * pxPerMm;

    // Compute cut positions that never slice through a block: if the natural cut
    // lands inside a row/section, move the cut up to that block's top edge.
    // Page 1 keeps the design's own padding; pages 2+ reserve a top margin.
    const cuts = [];
    let cursor = 0;
    let cap = fullHpx - botMpx; // first page capacity
    while (cursor + cap < canvas.height) {
      let cut = cursor + cap;
      const straddling = blocks.filter(b => b.top < cut && b.bottom > cut && b.top > cursor);
      if (straddling.length) {
        const minTop = Math.min(...straddling.map(b => b.top));
        // Only pull the cut up if it doesn't create a mostly-empty page
        // (a block taller than a page can't be protected)
        if (minTop > cursor + cap * 0.25) cut = minTop;
      }
      cuts.push(cut);
      cursor = cut;
      cap = fullHpx - topMpx - botMpx; // subsequent pages
    }

    // Slice the canvas at the computed cuts, one JPEG per page
    const pageEnds = [...cuts, canvas.height];
    let prev = 0;
    pageEnds.forEach((end, i) => {
      const sliceH = Math.ceil(end - prev);
      if (sliceH <= 0) return;
      // window.document: a local JSX variable named `document` shadows the global here
      const tmp = window.document.createElement("canvas");
      tmp.width = canvas.width;
      tmp.height = sliceH;
      const ctx = tmp.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, tmp.width, tmp.height);
      ctx.drawImage(canvas, 0, prev, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
      const img = tmp.toDataURL("image/jpeg", 0.85);
      if (i > 0) pdf.addPage();
      pdf.addImage(img, "JPEG", 0, i === 0 ? 0 : topM, pdfW, (sliceH * pdfW) / canvas.width);
      prev = end;
    });

    // the file is named after what the document is: Quotation_ / Proforma_ / Invoice_
    const filePrefix = { quotation: "Quotation", proforma: "Proforma", invoice: "Invoice" }[quotation.document_type] || "Quotation";
    pdf.save(`${filePrefix}_${quotation.quote_number || "draft"}_${clientName?.replace(/\s+/g, "_") || "client"}.pdf`);
  };

  const [excelBusy, setExcelBusy] = useState(null); // "all" | "ready" | null
  const downloadExcel = async (readyOnly) => {
    setExcelBusy(readyOnly ? "ready" : "all");
    try {
      // always print what is saved now: document, items, payments and the client's current details
      const ctx = quotation?.id ? await fetchFreshDocContext(supabase, quotation.id) : null;
      const doc = ctx?.quotation || quotation;
      if (!clientHasContactData(ctx?.clientDetails || clientDetails) &&
          !window.confirm(`La ficha de "${ctx?.clientName ?? clientName}" no tiene dirección, NIT ni datos de contacto guardados, así que el Excel saldrá sin ellos.\n\nSi ya los escribiste en Clients y no se guardaron, ejecuta la migración 2026-12-01_supabase-clients-fields.sql.\n\n¿Exportar de todos modos?`)) return;
      const freshItems = ctx ? await fetchFreshQuotationItems(supabase, quotation.id) : items;
      const freshPayments = ctx ? await fetchFreshPayments(supabase, quotation.id) : payments;
      const extras = await fetchStaffQuotationExtras(supabase, { quotation: doc, items: freshItems });
      await exportQuotationExcel({
        quotation: doc, items: extras.items, payments: freshPayments,
        clientName: ctx?.clientName ?? clientName, clientDetails: ctx?.clientDetails || clientDetails, projectName: ctx?.projectName ?? projectName,
        readyNumbers: extras.readyNumbers, readyOnly,
        commissionPct: ctx ? doc.commission_pct : commissionPct, showCommission: ctx ? doc.show_commission : showCommission,
        discountType: ctx ? doc.discount_type : discountType, discountValue: ctx ? doc.discount_value : discountValue,
      });
    } catch (e) { window.alert("Could not generate the Excel: " + (e.message || e)); }
    finally { setExcelBusy(null); }
  };

  // Customs commercial invoice: no photos, one row per product with supplier / refs / colour / brand / marking / packing
  const downloadCustoms = async (readyOnly) => {
    setExcelBusy(readyOnly ? "customs-ready" : "customs");
    try {
      // always print what is saved now: document, items, the client's current name/details and production state
      const ctx = quotation?.id ? await fetchFreshDocContext(supabase, quotation.id) : null;
      const doc = ctx?.quotation || quotation;
      if (!clientHasContactData(ctx?.clientDetails || clientDetails) &&
          !window.confirm(`La ficha de "${ctx?.clientName ?? clientName}" no tiene dirección, NIT ni datos de contacto guardados, así que el Excel saldrá sin ellos.\n\nSi ya los escribiste en Clients y no se guardaron, ejecuta la migración 2026-12-01_supabase-clients-fields.sql.\n\n¿Exportar de todos modos?`)) return;
      const freshItems = ctx ? await fetchFreshQuotationItems(supabase, quotation.id) : items;
      const extras = await fetchCustomsExtras(supabase, freshItems);
      const isReady = readyOnly ? await fetchReadiness(supabase, doc) : null;
      await exportCustomsInvoiceExcel({
        quotation: doc, items: extras.items, supplierNames: extras.supplierNames, orderLines: extras.orderLines,
        clientName: ctx?.clientName ?? clientName, clientDetails: ctx?.clientDetails || clientDetails, projectName: ctx?.projectName ?? projectName,
        commissionPct: ctx ? doc.commission_pct : commissionPct, showCommission: ctx ? doc.show_commission : showCommission,
        discountType: ctx ? doc.discount_type : discountType, discountValue: ctx ? doc.discount_value : discountValue,
        isReady, readyOnly,
      });
    } catch (e) { window.alert("Could not generate the customs invoice: " + (e.message || e)); }
    finally { setExcelBusy(null); }
  };

  const handlePrint = () => {
    const el = printRef.current;
    if (!el) return;
    const win = window.open("", "_blank");
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${docMeta.title} ${quotation.quote_number || ""} · ${clientName || ""}</title><style>
      * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; font-size: 13px; color: #1a1a1a; }
      img { max-width: 100%; }
      @page { size: letter; margin: 0.5in; }
      tr, .pdf-block { page-break-inside: avoid; break-inside: avoid; }
      thead { display: table-header-group; }
    </style></head><body>${el.outerHTML}</body></html>`);
    win.document.close();
    win.onload = () => { win.print(); };
  };

  const actionBar = (
    <div className="flex items-center gap-3 mb-4 no-print flex-wrap">
      {!readOnly && onClose && (
        <button
          onClick={onClose}
          className="px-4 py-2 bg-white text-darkblack-700 rounded-lg text-sm font-medium hover:bg-bgray-100 transition shadow"
        >
          ← Back to Form
        </button>
      )}
      <button
        onClick={handlePrint}
        className="px-4 py-2 bg-white text-darkblack-700 rounded-lg text-sm font-medium hover:bg-bgray-100 transition shadow flex items-center gap-1.5"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
        </svg>
        Print
      </button>
      <button
        onClick={handleDownloadPDF}
        className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 transition shadow flex items-center gap-1.5"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
        </svg>
        Download PDF
      </button>
      {!readOnly && (
        <button
          onClick={() => downloadExcel(false)}
          disabled={!!excelBusy}
          className="px-4 py-2 bg-white text-darkblack-700 rounded-lg text-sm font-semibold hover:bg-bgray-100 transition shadow flex items-center gap-1.5 disabled:opacity-60"
        >
          {excelBusy === "all" ? "Generating…" : "Download Excel"}
        </button>
      )}
      {!readOnly && quotation?.track_id && quotation.document_type !== "quotation" && (
        <button
          onClick={() => downloadExcel(true)}
          disabled={!!excelBusy}
          title="Only the items already finished in production, with the balance for those"
          className="px-4 py-2 bg-white text-darkblack-700 rounded-lg text-sm font-semibold hover:bg-bgray-100 transition shadow flex items-center gap-1.5 disabled:opacity-60"
        >
          {excelBusy === "ready" ? "Generating…" : "Excel · ready items only"}
        </button>
      )}
      {!readOnly && quotation?.document_type !== "quotation" && (
        <button
          onClick={() => downloadCustoms(false)}
          disabled={!!excelBusy}
          title="Excel without photos for customs: supplier, refs, description, colour, brand, marking, packing, quantity, unit price and total"
          className="px-4 py-2 bg-white text-darkblack-700 rounded-lg text-sm font-semibold hover:bg-bgray-100 transition shadow flex items-center gap-1.5 disabled:opacity-60"
        >
          {excelBusy === "customs" ? "Generating…" : "Customs invoice (Excel)"}
        </button>
      )}
      {!readOnly && quotation?.track_id && quotation?.document_type !== "quotation" && (
        <button
          onClick={() => downloadCustoms(true)}
          disabled={!!excelBusy}
          title="Customs invoice with only the items already finished in production, totals for those"
          className="px-4 py-2 bg-white text-darkblack-700 rounded-lg text-sm font-semibold hover:bg-bgray-100 transition shadow flex items-center gap-1.5 disabled:opacity-60"
        >
          {excelBusy === "customs-ready" ? "Generating…" : "Customs invoice · ready items only"}
        </button>
      )}
      {!readOnly && (
        <button
          onClick={() => setShowWhatsApp(true)}
          className="px-4 py-2 bg-[#25D366] text-white rounded-lg text-sm font-semibold hover:bg-[#1ebe5d] transition shadow flex items-center gap-1.5"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
          </svg>
          Share via WhatsApp
        </button>
      )}
      {!readOnly && quotation?.id && (
        <button
          onClick={() => navigate(`/quotations/${quotation.id}/annex`, { state: { from: window.location.pathname + window.location.search } })}
          className="px-4 py-2 bg-white border border-bgray-200 text-darkblack-700 rounded-lg text-sm font-semibold hover:border-primary hover:text-primary transition shadow flex items-center gap-1.5"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          Technical Annex
        </button>
      )}
    </div>
  );

  const showMoq = quotation.document_type === "quotation" && items.some(it => it.moq);

  const document = (
    <div
      ref={printRef}
      id="quotation-pdf"
      style={{
        width: "794px",
        minHeight: "1123px",
        backgroundColor: "#ffffff",
        fontFamily: "Arial, Helvetica, sans-serif",
        fontSize: "13px",
        color: "#1a1a1a",
        padding: "48px 48px 60px",
        boxSizing: "border-box",
        boxShadow: "0 4px 40px rgba(0,0,0,0.3)",
      }}
    >
      {/* ── Header ── */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "32px" }}>
        <div style={{ width: "200px" }}>
          <img
            src="/images/interasia-logo.png"
            alt="Interasia Logo"
            style={{ width: "180px", objectFit: "contain" }}
            onError={e => {
              e.target.style.display = "none";
              e.target.nextSibling.style.display = "block";
            }}
          />
          <div style={{ display: "none", textAlign: "left" }}>
            <div style={{ fontSize: "18px", fontWeight: "900", color: "#1e3a5f" }}>INTERASIA SAS</div>
            <div style={{ fontSize: "13px", fontWeight: "700", color: "#c9922a" }}>(HONG KONG)</div>
            <div style={{ fontSize: "13px", fontWeight: "700", color: "#1e3a5f" }}>TRADE COMPANY</div>
          </div>
        </div>

        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: "28px", fontWeight: "900", color: "#1a1a1a", letterSpacing: "-0.5px", marginBottom: "8px" }}>
            {docMeta.title}
          </div>
          <div style={{ fontSize: "12px", fontWeight: "700", color: "#1e3a5f", marginBottom: "4px" }}>
            {COMPANY_INFO.name}
          </div>
          <div style={{ fontSize: "11px", color: "#555" }}>Phone: {COMPANY_INFO.phone}</div>
          <div style={{ fontSize: "11px", color: "#555" }}>Mobile: {COMPANY_INFO.mobile}</div>
          <div style={{ fontSize: "11px", color: "#555" }}>{COMPANY_INFO.website}</div>
        </div>
      </div>

      {/* ── Bill To + Invoice Meta ── */}
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "28px", gap: "24px" }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: "10px", color: "#888", textTransform: "uppercase", letterSpacing: "1px", marginBottom: "6px" }}>
            BILL TO
          </div>
          <div style={{ fontWeight: "700", fontSize: "14px", color: "#1a1a1a", marginBottom: "2px" }}>
            {clientName?.toUpperCase() || "CLIENT NAME"}
          </div>
          {clientDetails?.rut_nit && (
            <div style={{ fontSize: "11px", color: "#555" }}>RUT/NIT: {clientDetails.rut_nit}</div>
          )}
          {clientDetails?.contact_person && (
            <div style={{ fontSize: "11px", color: "#555" }}>Attn: {clientDetails.contact_person}</div>
          )}
          {clientDetails?.address && (
            <div style={{ fontSize: "11px", color: "#555" }}>
              {[clientDetails.address, clientDetails.city, clientDetails.country].filter(Boolean).join(", ")}
            </div>
          )}
          {clientDetails?.phone && (
            <div style={{ fontSize: "11px", color: "#555" }}>Tel: {clientDetails.phone}</div>
          )}
          {clientDetails?.email && (
            <div style={{ fontSize: "11px", color: "#555" }}>{clientDetails.email}</div>
          )}
        </div>

        <div style={{
          backgroundColor: "#f7f8fa",
          border: "1px solid #e0e4ea",
          borderRadius: "8px",
          padding: "16px 20px",
          minWidth: "220px",
        }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
            <tbody>
              <tr>
                <td style={{ color: "#777", paddingBottom: "4px", paddingRight: "16px" }}>{docMeta.refLabel}:</td>
                <td style={{ fontWeight: "700", color: "#1a1a1a", paddingBottom: "4px" }}>{quotation.quote_number || "DRAFT"}</td>
              </tr>
              <tr>
                <td style={{ color: "#777", paddingBottom: "4px" }}>Invoice Date:</td>
                <td style={{ fontWeight: "600", color: "#1a1a1a", paddingBottom: "4px" }}>{today}</td>
              </tr>
              {quotation.document_type === "quotation" && quotation.valid_until && (
                <tr>
                  <td style={{ color: "#777", paddingBottom: "4px" }}>Valid Until:</td>
                  <td style={{ fontWeight: "600", color: "#c9922a", paddingBottom: "4px" }}>{formatDateLong(quotation.valid_until)}</td>
                </tr>
              )}
              {quotation.type === "product" && quotation.incoterm && (
                <tr>
                  <td style={{ color: "#777", paddingBottom: "4px" }}>Incoterm:</td>
                  <td style={{ fontWeight: "600", color: "#1a1a1a", paddingBottom: "4px" }}>
                    {quotation.incoterm}{quotation.incoterm_location ? ` ${quotation.incoterm_location}` : ""}
                  </td>
                </tr>
              )}
              {quotation.type === "product" && quotation.delivery_time && (
                <tr>
                  <td style={{ color: "#777", paddingBottom: "4px" }}>Delivery Time:</td>
                  <td style={{ fontWeight: "600", color: "#1a1a1a", paddingBottom: "4px" }}>{quotation.delivery_time}</td>
                </tr>
              )}
              <tr>
                <td style={{ color: "#777" }}>{docMeta.amountLabel} ({currency}):</td>
                <td style={{ fontWeight: "900", fontSize: "14px", color: "#1a1a1a" }}>
                  ${formatMoney(grandTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Items Table ── */}
      <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: "24px" }}>
        <thead>
          <tr style={{ backgroundColor: "#1e3a5f" }}>
            <th style={{ padding: "10px 12px", textAlign: "left", color: "#fff", fontSize: "12px", fontWeight: "700", width: "50px" }}>#</th>
            <th style={{ padding: "10px 12px", textAlign: "left", color: "#fff", fontSize: "12px", fontWeight: "700", width: "70px" }}>Image</th>
            <th style={{ padding: "10px 12px", textAlign: "left", color: "#fff", fontSize: "12px", fontWeight: "700" }}>Description</th>
            <th style={{ padding: "10px 12px", textAlign: "center", color: "#fff", fontSize: "12px", fontWeight: "700", width: "60px" }}>Qty</th>
            {showMoq && <th style={{ padding: "10px 12px", textAlign: "center", color: "#fff", fontSize: "12px", fontWeight: "700", width: "60px" }}>MOQ</th>}
            <th style={{ padding: "10px 12px", textAlign: "right", color: "#fff", fontSize: "12px", fontWeight: "700", width: "90px" }}>Price</th>
            <th style={{ padding: "10px 12px", textAlign: "right", color: "#fff", fontSize: "12px", fontWeight: "700", width: "100px" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const basePrice = parseFloat(item.price) || 0;
            const qty = parseInt(item.quantity) || 1;
            const options = item.selectedOptions || [];
            const optionsExtra = item.all_inclusive ? 0 : options.reduce((s, o) => s + (parseFloat(o.extra_price) || 0), 0);
            const price = basePrice + optionsExtra;
            const amount = price * qty;
            const tiers = item.priceTiers || [];
            const hasTiers = tiers.length > 0;
            return (
              <tr
                key={item.tempId || idx}
                style={{ backgroundColor: idx % 2 === 0 ? "#ffffff" : "#f9fafb", borderBottom: "1px solid #e8eaed" }}
              >
                <td style={{ padding: "12px", fontSize: "12px", color: "#555", verticalAlign: "top" }}>
                  {item.item_number || (idx + 1)}
                </td>
                <td style={{ padding: "8px 12px", verticalAlign: "top" }}>
                  {item.picturePreview || item.picture_url ? (
                    <img
                      src={item.picturePreview || item.picture_url}
                      alt=""
                      style={{ width: "50px", height: "50px", objectFit: "cover", borderRadius: "4px", border: "1px solid #e0e4ea" }}
                      crossOrigin="anonymous"
                    />
                  ) : (
                    <div style={{
                      width: "50px", height: "50px", backgroundColor: "#f0f2f5",
                      borderRadius: "4px", border: "1px solid #e0e4ea",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: "10px", color: "#aaa"
                    }}>
                      No img
                    </div>
                  )}
                </td>
                <td style={{ padding: "12px", fontSize: "12px", color: "#1a1a1a", verticalAlign: "top" }}>
                  <div style={{ fontWeight: "700" }}>{item.description || "—"}</div>
                  {options.length > 0 && (
                    <div style={{ marginTop: "6px", borderTop: "1px dashed #e0e4ea", paddingTop: "6px" }}>
                      {item.all_inclusive && (
                        <span style={{ display: "inline-block", fontSize: "10px", fontWeight: "700", color: "#1e3a5f", backgroundColor: "#eef2f7", borderRadius: "4px", padding: "2px 6px", marginBottom: "4px" }}>
                          ALL-INCLUSIVE PRICE
                        </span>
                      )}
                      {options.map((o, oi) => (
                        <div key={o.catalog_item_option_id || oi} style={{ fontSize: "11px", color: "#555", display: "flex", alignItems: "center", gap: "6px" }}>
                          <span style={{ textTransform: "uppercase", fontSize: "9px", color: "#999" }}>{o.option_type}:</span>
                          <span>{o.label}</span>
                          {!item.all_inclusive && parseFloat(o.extra_price) > 0 && (
                            <span style={{ color: "#999" }}>(+${formatMoney(o.extra_price)})</span>
                          )}
                          {o.option_type === "logo" && clientDetails?.logo_url && (
                            <img src={clientDetails.logo_url} alt="" crossOrigin="anonymous" style={{ height: "16px", maxWidth: "50px", objectFit: "contain" }} />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {hasTiers && (
                    <div style={{ marginTop: "6px", borderTop: "1px dashed #e0e4ea", paddingTop: "6px" }}>
                      <div style={{ fontSize: "10px", color: "#999", fontWeight: "600", marginBottom: "2px", textTransform: "uppercase" }}>
                        Price by Quantity
                      </div>
                      {tiers.map((t, ti) => {
                        const isRangeTier = t.max_qty != null && t.max_qty !== t.min_qty;
                        const qtyLabel = isRangeTier ? `${t.min_qty}${t.max_qty ? `–${t.max_qty}` : "+"} pcs` : `${t.min_qty} pcs`;
                        return (
                          <div key={t.tempId || t.id || ti} style={{ fontSize: "11px", color: "#555" }}>
                            {qtyLabel}: <span style={{ fontWeight: "700", color: "#1a1a1a" }}>${formatMoney(t.price)}</span>
                            {t.notes && <span style={{ color: "#999" }}> · {t.notes}</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </td>
                <td style={{ padding: "12px", fontSize: "12px", color: "#1a1a1a", textAlign: "center", verticalAlign: "top" }}>
                  {qty}
                </td>
                {showMoq && (
                  <td style={{ padding: "12px", fontSize: "12px", color: "#555", textAlign: "center", verticalAlign: "top" }}>
                    {item.moq || "—"}
                  </td>
                )}
                <td style={{ padding: "12px", fontSize: "12px", color: "#1a1a1a", textAlign: "right", verticalAlign: "top" }}>
                  {hasTiers ? <span style={{ fontSize: "11px", color: "#999" }}>See tiers</span> : `$${formatMoney(price)}`}
                </td>
                <td style={{ padding: "12px", fontSize: "12px", color: "#1a1a1a", textAlign: "right", verticalAlign: "top", fontWeight: "700" }}>
                  {hasTiers ? <span style={{ fontSize: "11px", color: "#999", fontWeight: "400" }}>—</span> : `$${formatMoney(amount)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* ── Terms/Bank (left) + Totals/Payment Status (right) ── */}
      <div className="pdf-block" style={{ display: "flex", justifyContent: "space-between", gap: "24px", marginBottom: "28px", alignItems: "flex-start" }}>
        {/* Left column */}
        <div style={{ flex: 1, minWidth: 0 }}>
          {(quotation.notes || quotation.negotiation_term) && (
            <div style={{ marginBottom: "16px" }}>
              <div style={{ fontSize: "11px", color: "#888", textTransform: "uppercase", letterSpacing: "1px", marginBottom: "8px", fontWeight: "700" }}>
                Notes / Terms
              </div>
              {quotation.negotiation_term && (
                <div style={{ fontSize: "12px", color: "#1a1a1a", marginBottom: "4px" }}>
                  <strong>Negotiation Terms:</strong> {quotation.negotiation_term}
                </div>
              )}
              {quotation.notes && (
                <div style={{ fontSize: "12px", color: "#555", whiteSpace: "pre-wrap" }}>{quotation.notes}</div>
              )}
            </div>
          )}

          <div style={{
            backgroundColor: "#f7f8fa",
            border: "1px solid #e0e4ea",
            borderRadius: "8px",
            padding: "14px 16px",
            fontSize: "11px",
          }}>
            <div style={{ fontWeight: "700", fontSize: "12px", color: "#1a1a1a", marginBottom: "8px" }}>Bank Details:</div>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <div><span style={{ color: "#777" }}>Company Name: </span><span style={{ fontWeight: "600" }}>{BANK_DETAILS.company}</span></div>
              <div><span style={{ color: "#777" }}>Address: </span><span>{BANK_DETAILS.address}</span></div>
              <div><span style={{ color: "#777" }}>Account Number: </span><span style={{ fontWeight: "600", fontFamily: "monospace" }}>{BANK_DETAILS.accountNumber}</span></div>
              <div><span style={{ color: "#777" }}>Bank Name: </span><span style={{ fontWeight: "600" }}>{BANK_DETAILS.bankName}</span></div>
              <div><span style={{ color: "#777" }}>Bank Address: </span><span>{BANK_DETAILS.bankAddress}</span></div>
              <div><span style={{ color: "#777" }}>Bank Code: </span><span style={{ fontWeight: "600" }}>{BANK_DETAILS.bankCode}</span></div>
              <div><span style={{ color: "#777" }}>SWIFT Code: </span><span style={{ fontWeight: "600", fontFamily: "monospace" }}>{BANK_DETAILS.swift}</span></div>
            </div>
          </div>
        </div>

        {/* Right column */}
        <div style={{ minWidth: "260px", flexShrink: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #e8eaed", fontSize: "13px" }}>
            <span style={{ color: "#555" }}>Subtotal:</span>
            <span style={{ fontWeight: "600" }}>{currency} {formatMoney(totalAmount)}</span>
          </div>
          {showCommission && commissionPct > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #e8eaed", fontSize: "13px" }}>
              <span style={{ color: "#555" }}>Commission ({commissionPct}%):</span>
              <span style={{ fontWeight: "600" }}>{currency} {formatMoney(commissionAmount)}</span>
            </div>
          )}
          {discountAmount > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #e8eaed", fontSize: "13px" }}>
              <span style={{ color: "#555" }}>Discount ({discountType === "percentage" ? `${discountValue}%` : `${currency} ${formatMoney(discountValue)}`}):</span>
              <span style={{ fontWeight: "600", color: "#c0392b" }}>-{currency} {formatMoney(discountAmount)}</span>
            </div>
          )}
          <div style={{
            display: "flex", justifyContent: "space-between",
            padding: "12px 16px",
            backgroundColor: "#1e3a5f",
            borderRadius: "6px",
            marginTop: "8px",
          }}>
            <span style={{ color: "#fff", fontWeight: "700", fontSize: "14px" }}>{docMeta.amountLabel} ({currency}):</span>
            <span style={{ color: "#c9922a", fontWeight: "900", fontSize: "16px" }}>${formatMoney(grandTotal)}</span>
          </div>

          {showPayments && (
            <div style={{ marginTop: "16px", border: "1px solid #e0e4ea", borderRadius: "8px", overflow: "hidden" }}>
              <div style={{ padding: "10px 16px", backgroundColor: "#f7f8fa", fontSize: "11px", fontWeight: "700", color: "#1e3a5f", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                Payment Status
              </div>
              <div style={{ padding: "12px 16px" }}>
                {payments.map((p, i) => (
                  <div key={p.id || i} style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "#555", marginBottom: "4px" }}>
                    <span>{formatDateLong(p.payment_date)}{p.method ? ` · ${p.method}` : ""}</span>
                    <span style={{ fontWeight: "600", color: "#1a1a1a" }}>{p.currency} {formatMoney(p.amount)}</span>
                  </div>
                ))}
                <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0 0", marginTop: "6px", borderTop: "1px solid #e8eaed", fontSize: "13px" }}>
                  <span style={{ color: "#16a34a", fontWeight: "700" }}>Paid:</span>
                  <span style={{ fontWeight: "700", color: "#16a34a" }}>{currency} {formatMoney(totalPaid)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0 0", fontSize: "13px" }}>
                  <span style={{ color: balanceDue > 0.004 ? "#c9922a" : "#16a34a", fontWeight: "700" }}>Balance Due:</span>
                  <span style={{ fontWeight: "900", color: balanceDue > 0.004 ? "#c9922a" : "#16a34a" }}>{currency} {formatMoney(balanceDue)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div style={{ textAlign: "center", marginTop: "32px", paddingTop: "16px", borderTop: "1px solid #e8eaed" }}>
        <div style={{ fontSize: "10px", color: "#aaa" }}>
          Generated by Ygri CRM · {COMPANY_INFO.website}
        </div>
      </div>
    </div>
  );

  if (standalone) {
    return (
      <div className="min-h-screen bg-gray-100 flex flex-col items-center py-8 px-4">
        {actionBar}
        {document}
        {showWhatsApp && (
          <WhatsAppModal
            onClose={() => setShowWhatsApp(false)}
            quotation={quotation}
            clientName={clientName}
            projectName={projectName}
            grandTotal={grandTotal}
            formatMoney={formatMoney}
          />
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/95 flex flex-col items-center z-[9999] overflow-y-auto py-6">
      {actionBar}
      {document}
      {showWhatsApp && (
        <WhatsAppModal
          onClose={() => setShowWhatsApp(false)}
          quotation={quotation}
          clientName={clientName}
          projectName={projectName}
          grandTotal={grandTotal}
          formatMoney={formatMoney}
        />
      )}
    </div>
  );
}
