import React, { useEffect, useState } from "react";
import { sileo } from "sileo";
import { supabase } from "../supabaseClient";
import { previewMoveToProject, moveInvoiceToNewProject } from "../lib/moveInvoiceToProject";

// Staff: move this proforma/invoice, with everything that depends on it, into a NEW project. The project's other
// invoices are not touched.
const inputCls = "w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary";
const money = (n) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function MoveToProjectModal({ quotationId, onClose, onDone }) {
  const [pv, setPv] = useState(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [copyStage, setCopyStage] = useState(true);
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    previewMoveToProject(supabase, quotationId)
      .then(p => { setPv(p); setName((p.quotation.purpose || "").trim() || `${p.project.name} · ${p.quotation.quote_number}`); })
      .catch(e => setError(e.message || "No se pudo preparar el movimiento."));
  }, [quotationId]);

  async function submit() {
    setBusy(true); setError("");
    try {
      const r = await moveInvoiceToNewProject(supabase, { quotationId, projectName: name, copyStage, publish });
      sileo.success({ title: `Proyecto creado: ${r.projectName}`, description: `${pv.quotation.quote_number} ya está en el proyecto nuevo.` });
      onDone?.(r);
    } catch (e) { setError(e.message || "No se pudo mover."); }
    finally { setBusy(false); }
  }

  const prod = pv?.production;
  const Row = ({ children }) => <li className="text-sm text-bgray-700 dark:text-bgray-200">{children}</li>;
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white dark:bg-darkblack-600 rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between px-5 py-4 border-b border-bgray-200 dark:border-darkblack-400">
          <div>
            <h3 className="font-bold text-darkblack-700 dark:text-white">Mover {pv?.quotation.quote_number || ""} a un proyecto nuevo</h3>
            <p className="text-xs text-bgray-500 mt-0.5">Se crea el proyecto y se le pasa esta {pv?.quotation.document_type === "invoice" ? "factura" : "proforma"} con todo lo que depende de ella. Las demás facturas del proyecto no se tocan.</p>
          </div>
          <button onClick={onClose} className="text-bgray-400 hover:text-bgray-600 text-xl leading-none">×</button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!pv && !error && <p className="text-sm text-bgray-400 text-center py-6">Cargando…</p>}
          {pv && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-bgray-500 mb-1 uppercase tracking-wide">Nombre del proyecto nuevo</label>
                <input className={inputCls} value={name} onChange={e => setName(e.target.value)} autoFocus />
                <p className="text-[11px] text-bgray-400 mt-1">Sale de “{pv.project.name}”, mismo cliente y mismo flujo de trabajo.</p>
              </div>

              <div className="rounded-xl bg-bgray-50 dark:bg-darkblack-500 p-4">
                <p className="text-xs font-bold text-darkblack-700 dark:text-white mb-2">Se mueve con la factura</p>
                <ul className="space-y-1 list-disc pl-5">
                  <Row>{pv.items} ítem(s) con sus opciones y escalas de precio</Row>
                  <Row>Pagos del cliente: {pv.payments.count} {pv.payments.count > 0 && <>(USD {money(pv.payments.total)})</>}</Row>
                  <Row>Packing list: {pv.hasPacking ? "sí" : "no tiene"} · Anexo técnico: {pv.hasAnnex ? "sí" : "no tiene"}</Row>
                  <Row>Documentos del embarque: {pv.documents} · Comentarios de esta factura: {pv.messages}</Row>
                  <Row>
                    Producción: {prod.wholePOs.length} orden(es) de compra completa(s) (con sus pagos al proveedor y fotos)
                    {prod.splitPOs.length > 0 && <>; {prod.splitPOs.length} orden(es) se dividen: los productos de esta factura pasan a una orden nueva del mismo proveedor</>}
                    {prod.movedItems === 0 && " — ninguno"}
                  </Row>
                </ul>
                {prod.splitPOs.length > 0 && <p className="text-[11px] text-bgray-500 mt-2">En las órdenes que se dividen, los pagos al proveedor y las fotos se quedan en la orden original (son de toda la orden).</p>}
              </div>

              {prod.partialItems > 0 && (
                <p className="text-xs px-3 py-2 rounded-lg bg-blue-50 text-blue-800 border border-blue-200">
                  {prod.partialItems} producto(s) están en las dos facturas, cada una con su cantidad: en producción se divide su cantidad (lo de esta factura pasa al proyecto nuevo y el resto se queda). Su marca de “listo” y sus fechas se copian a las dos partes.
                </p>
              )}
              {prod.sharedItems > 0 && (
                <p className="text-xs px-3 py-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                  {prod.sharedItems} producto(s) están en las dos facturas pero sin cantidad registrada en producción; se quedan en el proyecto actual.
                </p>
              )}
              {pv.isOrderQuotation && (
                <p className="text-xs px-3 py-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">Esta es la cotización del pedido del cliente: el pedido quedará ligado al proyecto nuevo.</p>
              )}
              {pv.productionLinkMissing && (
                <p className="text-xs px-3 py-2 rounded-lg bg-red-50 text-red-700 border border-red-200">Falta ejecutar en Supabase la migración 2026-11-30 (producción por factura). Sin ella no se puede mover.</p>
              )}

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm text-darkblack-700 dark:text-white cursor-pointer"><input type="checkbox" checked={copyStage} onChange={e => setCopyStage(e.target.checked)} /> Que el proyecto nuevo quede en la misma etapa que el actual</label>
                <label className="flex items-center gap-2 text-sm text-darkblack-700 dark:text-white cursor-pointer"><input type="checkbox" checked={publish} onChange={e => setPublish(e.target.checked)} /> Mostrar el proyecto nuevo al cliente ahora (si no, queda oculto hasta que lo publiques)</label>
              </div>
            </>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-bgray-200 dark:border-darkblack-400">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-bgray-300 text-bgray-600 hover:bg-bgray-100">Cancelar</button>
          <button onClick={submit} disabled={busy || !pv || pv.productionLinkMissing || !name.trim()} className="px-4 py-2 text-sm font-semibold rounded-lg bg-primary text-white disabled:opacity-50">
            {busy ? "Moviendo…" : "Mover a proyecto nuevo"}
          </button>
        </div>
      </div>
    </div>
  );
}
