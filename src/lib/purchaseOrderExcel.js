import { COMPANY } from "./companyInfo";
import { loadLogo, rowHeight, safeName, download } from "./packingListExcel";
import { loadPhotos } from "./quotationExcel";

// Purchase order to a supplier as an Excel workbook (same look as the client's quotation Excel, with product photos).
// Everything is read from the database when the button is pressed, so it always prints what is saved now.
// ExcelJS is loaded on demand.

const NAVY = "FF1E3A5F", GOLD = "FFC9922A", LIGHT = "FFEEF2F7", ZEBRA = "FFF9FAFB", LINE = "FFE0E4EA", GREY = "FF6B7280", WHITE = "FFFFFFFF";
const GREEN = "FF16A34A";
const FONT = "Calibri";

export async function fetchPurchaseOrderForExport(supabase, poId) {
  const { data: po } = await supabase.from("purchase_orders").select("*").eq("id", poId).single();
  if (!po) throw new Error("No se encontró la orden de compra.");
  const [{ data: items }, { data: payments }, supplier, quotation, track] = await Promise.all([
    supabase.from("purchase_order_items").select("*").eq("purchase_order_id", poId).order("sort_order"),
    supabase.from("purchase_order_payments").select("*").eq("purchase_order_id", poId).order("payment_date"),
    po.supplier_id ? supabase.from("suppliers").select("*").eq("id", po.supplier_id).maybeSingle().then(r => r.data) : null,
    po.quotation_id ? supabase.from("quotations").select("quote_number").eq("id", po.quotation_id).maybeSingle().then(r => r.data) : null,
    po.track_id ? supabase.from("tracks").select("name").eq("id", po.track_id).maybeSingle().then(r => r.data) : null,
  ]);
  return { po, items: items || [], payments: payments || [], supplier: supplier || null, quoteNumber: quotation?.quote_number || null, projectName: track?.name || null };
}

export async function buildPurchaseOrderWorkbook(ExcelJS, { po, items = [], payments = [], supplier, quoteNumber, projectName, logo = null, photos = [] }) {
  const currency = po?.currency || "USD";
  const price = (it) => parseFloat(it.price) || 0;
  const qty = (it) => parseInt(it.quantity) || 1;
  const total = items.reduce((s, it) => s + price(it) * qty(it), 0);
  const paid = payments.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
  const balance = Math.max(total - paid, 0);
  const money = `"${currency} "#,##0.00`;

  const wb = new ExcelJS.Workbook();
  wb.creator = "Ygri CRM"; wb.company = COMPANY.name; wb.created = new Date();
  const ws = wb.addWorksheet("Purchase Order", {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
  });
  const cols = [{ w: 13 }, { w: 12 }, { w: 50 }, { w: 9 }, { w: 16 }, { w: 18 }];
  ws.columns = cols.map(c => ({ width: c.w }));
  const N = cols.length, QTY = 4, PRICE = 5, AMT = 6;
  const merge = (r, c1, c2) => { if (c2 > c1) ws.mergeCells(r, c1, r, c2); return ws.getCell(r, c1); };
  const fill = (cell, argb) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb } }; };
  const thin = { style: "thin", color: { argb: LINE } };

  // ---- header
  if (logo) {
    const id = wb.addImage({ base64: logo.data, extension: "png" });
    const w = 190, h = Math.round((w * logo.h) / logo.w);
    ws.addImage(id, { tl: { col: 0.1, row: 0.25 }, ext: { width: w, height: h } });
  } else {
    const c = merge(1, 1, 2); c.value = "INTERASIA SAS"; c.font = { name: FONT, bold: true, size: 18, color: { argb: NAVY } };
  }
  for (let r = 1; r <= 5; r++) ws.getRow(r).height = 20;
  const title = merge(1, 3, N); title.value = "PURCHASE ORDER";
  title.font = { name: FONT, bold: true, size: 22, color: { argb: NAVY } }; title.alignment = { horizontal: "right", vertical: "middle" };
  ws.getRow(1).height = 36;
  [[2, COMPANY.name, true], [3, COMPANY.address, false], [4, `Phone: ${COMPANY.phone}   ·   Mobile: ${COMPANY.mobile}`, false], [5, COMPANY.website, false]].forEach(([r, text, bold]) => {
    const c = merge(r, 3, N); c.value = text;
    c.font = { name: FONT, size: bold ? 10 : 9, bold, color: { argb: bold ? NAVY : GREY } }; c.alignment = { horizontal: "right", vertical: "middle" };
  });
  ws.getRow(6).height = 5; for (let c = 1; c <= N; c++) fill(ws.getCell(6, c), NAVY);
  ws.getRow(7).height = 3; for (let c = 1; c <= N; c++) fill(ws.getCell(7, c), GOLD);
  ws.getRow(8).height = 10;

  // ---- supplier (left) + PO data (right)
  const s = supplier || {};
  const left = [
    ["SUPPLIER", "label"],
    [(s.name || "SUPPLIER").toUpperCase(), "name"],
    [s.sales_person ? `Attn: ${s.sales_person}` : null, "text"],
    [s.address || null, "text"],
    [s.email || null, "text"],
    [s.wechat_or_whatsapp ? `WeChat / WhatsApp: ${s.wechat_or_whatsapp}` : null, "text"],
    [s.website || null, "text"],
    [projectName ? `For project: ${projectName}` : null, "text"],
  ].filter(([v], i) => i < 2 || v);
  const created = po?.created_at ? new Date(po.created_at) : new Date();
  const right = [
    ["PO Number", po?.po_number || "DRAFT"],
    ...(quoteNumber ? [["Client Ref", quoteNumber]] : []),
    ["Date", created.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })],
    ["Currency", currency],
  ];
  const top = 9, rows = Math.max(left.length, right.length);
  for (let i = 0; i < rows; i++) {
    const r = top + i;
    if (left[i]) {
      const c = merge(r, 1, 3); c.value = left[i][0];
      c.font = left[i][1] === "label" ? { name: FONT, bold: true, size: 9, color: { argb: GREY } } : left[i][1] === "name" ? { name: FONT, bold: true, size: 12, color: { argb: NAVY } } : { name: FONT, size: 10 };
    }
    if (right[i]) {
      const l = merge(r, 4, 5); l.value = right[i][0]; l.font = { name: FONT, bold: true, size: 10, color: { argb: GREY } }; fill(l, LIGHT);
      const v = ws.getCell(r, 6); v.value = right[i][1]; v.font = { name: FONT, size: 10, bold: right[i][0] === "PO Number" }; fill(v, LIGHT);
      v.alignment = { horizontal: "right" };
    }
    ws.getRow(r).height = 18;
  }
  const headerRow = top + rows + 1;
  ws.getRow(headerRow - 1).height = 8;

  // ---- table
  const hr = ws.getRow(headerRow); hr.height = 28;
  ["#", "Image", "Description", "Qty", `Price (${currency})`, `Amount (${currency})`].forEach((label, i) => {
    const cell = hr.getCell(i + 1); cell.value = label;
    cell.font = { name: FONT, bold: true, size: 10, color: { argb: WHITE } }; fill(cell, NAVY);
    cell.alignment = { horizontal: i >= 3 ? "right" : i === 1 ? "center" : "left", vertical: "middle", indent: i === 0 || i === 2 ? 1 : 0 };
    cell.border = { top: thin, bottom: thin };
  });
  ws.views = [{ state: "frozen", ySplit: headerRow, showGridLines: false }];

  let r = headerRow + 1;
  const firstData = r;
  items.forEach((it, idx) => {
    const row = ws.getRow(r);
    row.getCell(1).value = it.item_number || idx + 1;
    row.getCell(3).value = it.description || "—";
    row.getCell(QTY).value = qty(it); row.getCell(QTY).numFmt = "#,##0";
    row.getCell(PRICE).value = price(it); row.getCell(PRICE).numFmt = money;
    row.getCell(AMT).value = { formula: `${ws.getCell(r, QTY).address}*${ws.getCell(r, PRICE).address}`, result: qty(it) * price(it) }; row.getCell(AMT).numFmt = money;
    row.height = Math.max(rowHeight(it.description, 56), photos[idx] ? 64 : 24);
    for (let c = 1; c <= N; c++) {
      const cell = row.getCell(c);
      cell.font = { name: FONT, size: 10, bold: c === 3 || c === AMT, color: { argb: "FF1A1A1A" } };
      cell.alignment = { vertical: "middle", wrapText: c === 3, horizontal: c >= QTY ? "right" : "left", indent: c === 1 || c === 3 ? 1 : 0 };
      cell.border = { bottom: thin };
      if (idx % 2) fill(cell, ZEBRA);
    }
    const p = photos[idx];
    if (p) {
      const id = wb.addImage({ base64: p.data, extension: "jpeg" });
      const side = 56, k = Math.min(side / p.w, side / p.h);
      const w = Math.round(p.w * k), h = Math.round(p.h * k);
      const colPx = cols[1].w * 7 + 5, rowPx = (row.height * 96) / 72;
      ws.addImage(id, { tl: { col: 1 + Math.max(0, (colPx - w) / 2) / colPx, row: r - 1 + Math.max(0, (rowPx - h) / 2) / rowPx }, ext: { width: w, height: h } });
    }
    r++;
  });
  const lastData = r - 1;

  // ---- totals + payments
  r += 1;
  const line = (label, value, { formula, strong = false, color = "FF1A1A1A" } = {}) => {
    const l = merge(r, 4, 5); l.value = label; l.alignment = { horizontal: "right", vertical: "middle" };
    l.font = { name: FONT, bold: true, size: strong ? 11 : 10, color: { argb: strong ? WHITE : GREY } };
    const v = ws.getCell(r, AMT); v.value = formula ? { formula, result: value } : value; v.numFmt = money; v.alignment = { horizontal: "right", vertical: "middle" };
    v.font = { name: FONT, bold: true, size: strong ? 11 : 10, color: { argb: strong ? WHITE : color } };
    if (strong) { fill(l, NAVY); fill(v, NAVY); }
    ws.getRow(r).height = 22; r++;
  };
  line(`TOTAL (${currency})`, total, { formula: items.length ? `SUM(${ws.getCell(firstData, AMT).address}:${ws.getCell(lastData, AMT).address})` : null, strong: true });
  if (payments.length) {
    r += 1;
    const h = merge(r, 1, N); h.value = "PAYMENTS TO THE SUPPLIER"; h.font = { name: FONT, bold: true, size: 9, color: { argb: GREY } }; r++;
    payments.forEach(p => {
      const d = merge(r, 1, 4); d.value = [p.payment_date, p.method, p.reference].filter(Boolean).join(" · "); d.font = { name: FONT, size: 10 };
      const v = merge(r, 5, AMT); v.value = parseFloat(p.amount) || 0; v.numFmt = `"${p.currency || currency} "#,##0.00`; v.alignment = { horizontal: "right" }; v.font = { name: FONT, size: 10, bold: true };
      for (let c = 1; c <= N; c++) ws.getCell(r, c).border = { bottom: thin };
      r++;
    });
    line("Paid", paid, { color: GREEN });
    line("Balance owed", balance, { color: balance > 0.004 ? GOLD : GREEN });
  }

  const filename = `${safeName(po?.po_number || "PO")}_${safeName(s.name || "supplier")}.xlsx`;
  return { wb, filename, total, paid, balance };
}

export async function exportPurchaseOrderExcel(supabase, poId) {
  const data = await fetchPurchaseOrderForExport(supabase, poId);
  const ExcelJS = (await import("exceljs")).default;
  const [logo, photos] = await Promise.all([loadLogo(), loadPhotos(data.items.map(i => i.picture_url))]);
  const { wb, filename } = await buildPurchaseOrderWorkbook(ExcelJS, { ...data, logo, photos });
  download(await wb.xlsx.writeBuffer(), filename);
}
