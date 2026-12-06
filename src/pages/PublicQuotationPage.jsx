import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../supabaseClient";
import QuotationPDF from "../components/QuotationPDF";

export default function PublicQuotationPage() {
  const { quoteNumber } = useParams();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    async function load() {
      setLoading(true);

      const { data: quotation, error } = await supabase
        .from("quotations")
        .select("*, quotation_items(*)")
        .eq("quote_number", quoteNumber)
        .single();

      if (error || !quotation) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      let clientName = quotation.client_name || "";
      let projectName = quotation.project_name || "";

      // Fallback: fetch from tracks view for older records that predate the column
      if ((!clientName || !projectName) && quotation.track_id) {
        const { data: track } = await supabase
          .from("v_tracks_overview")
          .select("client_name, track_name")
          .eq("track_id", quotation.track_id)
          .single();
        if (track) {
          clientName = clientName || track.client_name || "";
          projectName = projectName || track.track_name || "";
        }
      }

      const itemIds = (quotation.quotation_items || []).map(it => it.id);
      let tiersByItem = {};
      if (itemIds.length > 0) {
        const { data: tiersData } = await supabase
          .from("quotation_item_price_tiers")
          .select("quotation_item_id, min_qty, max_qty, price, notes")
          .in("quotation_item_id", itemIds)
          .order("min_qty");
        (tiersData || []).forEach(t => {
          if (!tiersByItem[t.quotation_item_id]) tiersByItem[t.quotation_item_id] = [];
          tiersByItem[t.quotation_item_id].push(t);
        });
      }

      const items = (quotation.quotation_items || []).map(it => ({
        ...it,
        tempId: it.id,
        picturePreview: it.picture_url || "",
        priceTiers: tiersByItem[it.id] || [],
      }));

      // total_amount is stored WITH the commission already added and the discount already
      // subtracted (subtotal x (1 + pct) - discount). QuotationPDF expects the subtotal and
      // re-applies both itself, so back them out — passing the stored total as-is made the
      // PDF apply them a second time.
      const commissionPct = parseFloat(quotation.commission_pct) || 0;
      const discountType = quotation.discount_type || "percentage";
      const discountValue = parseFloat(quotation.discount_value) || 0;
      const grandTotal = Number(quotation.total_amount || 0);
      const totalAmount = discountType === "fixed"
        ? (grandTotal + discountValue) / (1 + commissionPct / 100)
        : grandTotal / (1 + commissionPct / 100 - discountValue / 100);

      let payments = [];
      if (quotation.document_type === "proforma" || quotation.document_type === "invoice") {
        const { data: paymentsData } = await supabase
          .from("quotation_payments")
          .select("*")
          .eq("quotation_id", quotation.id)
          .order("payment_date");
        payments = paymentsData || [];
      }

      setData({ quotation, items, clientName, projectName, totalAmount, grandTotal, commissionPct, discountType, discountValue, payments });
      setLoading(false);
    }

    load();
  }, [quoteNumber]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="text-center">
          <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-gray-500 text-sm">Loading quotation…</p>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow p-10 text-center max-w-sm">
          <div className="text-5xl mb-4">📄</div>
          <h1 className="text-xl font-bold text-gray-800 mb-2">Quotation not found</h1>
          <p className="text-gray-500 text-sm">
            The quotation <strong>{quoteNumber}</strong> does not exist or is no longer available.
          </p>
        </div>
      </div>
    );
  }

  return (
    <QuotationPDF
      quotation={data.quotation}
      items={data.items}
      clientName={data.clientName}
      projectName={data.projectName}
      totalAmount={data.totalAmount}
      commissionPct={data.commissionPct}
      showCommission={data.quotation.show_commission || false}
      discountType={data.discountType}
      discountValue={data.discountValue}
      payments={data.payments}
      standalone={true}
      readOnly={true}
    />
  );
}
