import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { sileo } from "sileo";
import { supabase } from "../supabaseClient";
import { createProjectActivity } from "../lib/projectActivity";
import { resolveOrCreateCatalogItem } from "../lib/catalogItems";
import QuotationPDF from "./QuotationPDF";
import AIQuotationImporter from "./AIQuotationImporter";
import QuotationItemImporter from "./QuotationItemImporter";
import SplitInvoiceModal from "./SplitInvoiceModal";
import MoveToProjectModal from "./MoveToProjectModal";
import QuotationPaymentsSection from "./QuotationPaymentsSection";
import AIClientScanner from "./AIClientScanner";
import ConversationTab from "./conversation/ConversationTab";
import CatalogPickerModal from "./CatalogPickerModal";

const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"];
const CURRENCIES = ["USD", "COP", "EUR", "CNY", "HKD"];

const emptyItem = () => ({
  tempId: Math.random().toString(36).slice(2),
  catalog_item_id: null,
  item_number: "",
  description: "",
  picture_url: "",
  price: "",
  quantity: 1,
  moq: "",
  supplier_id: null,
  supplier_price: "",
  supplier_currency: "",
  supplier_exchange_rate: "",
  priceTiers: [],
  pictureFile: null,
  picturePreview: "",
  selectedOptions: [],
  availableOptions: [],
  all_inclusive: false,
  expanded: true,
  addingOption: false,
  draftType: "packaging",
  draftLabel: "",
  draftPrice: "",
  saveToCatalog: true,
});

export default function QuotationForm({ trackId, clientName, projectName, onClose, onSaved, onSplit, onMoved, quotationId }) {
  const navigate = useNavigate();
  const [documentType, setDocumentType] = useState("quotation");
  const [type, setType] = useState("product");
  const [currency, setCurrency] = useState("USD");
  const [incoterm, setIncoterm] = useState("");
  const [incotermLocation, setIncotermLocation] = useState("");
  const [deliveryTime, setDeliveryTime] = useState("");
  const [supplierExchangeRate, setSupplierExchangeRate] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [negotiationTerm, setNegotiationTerm] = useState("");
  const [depositPct, setDepositPct] = useState("");
  const [notes, setNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [commissionPct, setCommissionPct] = useState(0);
  const [showCommission, setShowCommission] = useState(false);
  const [discountType, setDiscountType] = useState("percentage");
  const [discountValue, setDiscountValue] = useState(0);
  const [items, setItems] = useState([emptyItem()]);
  const [groupBySupplier, setGroupBySupplier] = useState(() => {
    try { return localStorage.getItem("ygri.quoteGroupBySupplier") === "1"; } catch { return false; }
  });
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [suppliers, setSuppliers] = useState([]);
  const [catalogItems, setCatalogItems] = useState([]);
  const [catalogModalIdx, setCatalogModalIdx] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [showSupplierScanner, setShowSupplierScanner] = useState(false);
  const [supplierItemIndex, setSupplierItemIndex] = useState(null);
  const [showCatalogDropdown, setShowCatalogDropdown] = useState(null);
  const [showDescCatalogDropdown, setShowDescCatalogDropdown] = useState(null);
  const [showPDF, setShowPDF] = useState(false);
  const [showAIImporter, setShowAIImporter] = useState(false);
  const [showQuoteImporter, setShowQuoteImporter] = useState(false);
  const [showSplit, setShowSplit] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const [togglingVisible, setTogglingVisible] = useState(false);
  const [splitFromNumber, setSplitFromNumber] = useState("");
  const [savedQuotation, setSavedQuotation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [quoteNumber, setQuoteNumber] = useState("");
  const [purpose, setPurpose] = useState("");
  const fileRefs = useRef({});
  const [dragOver, setDragOver] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  const [supplierSearches, setSupplierSearches] = useState({});
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(null);
  const [supplierProductsCache, setSupplierProductsCache] = useState({});
  const [showProductPicker, setShowProductPicker] = useState(null);
  const [payments, setPayments] = useState([]);
  const [payingSupplierId, setPayingSupplierId] = useState(null);

  // New supplier form state
  const [newSupplier, setNewSupplier] = useState({
    name: "", address: "", email: "", sales_person: "", wechat_or_whatsapp: "", website: ""
  });

  useEffect(() => {
    loadInitialData();
  }, [trackId, quotationId]);

  const loadInitialData = async () => {
    setLoading(true);
    // Reset form state before loading
    setSavedQuotation(null);
    setQuoteNumber("");
    setPurpose("");
    setDocumentType("quotation");
    setType("product");
    setCurrency("USD");
    setIncoterm("");
    setIncotermLocation("");
    setDeliveryTime("");
    setSupplierExchangeRate("");
    setValidUntil("");
    setNegotiationTerm("");
    setNotes("");
    setInternalNotes("");
    setCommissionPct(0);
    setShowCommission(false);
    setDiscountType("percentage");
    setDiscountValue(0);
    setItems([emptyItem()]);
    setPayments([]);
    try {
      // Load suppliers
      const { data: suppData } = await supabase.from("suppliers").select("*").order("name");
      setSuppliers(suppData || []);

      // Load catalog items
      const { data: catData } = await supabase.from("catalog_items").select("*").eq("is_active", true).order("description");
      setCatalogItems(catData || []);

      // Only load if a specific quotation ID is provided — null means new blank form
      let quotData = null;
      if (quotationId) {
        const { data } = await supabase
          .from("quotations")
          .select("*, quotation_items(*)")
          .eq("id", quotationId)
          .single();
        quotData = data;
      }

      if (quotData) {
        setSavedQuotation(quotData);
        setQuoteNumber(quotData.quote_number || "");
        if (quotData.split_from_id) {
          supabase.from("quotations").select("quote_number").eq("id", quotData.split_from_id).single().then(({ data }) => setSplitFromNumber(data?.quote_number || ""));
        } else setSplitFromNumber("");
        setPurpose(quotData.purpose || "");
        setDocumentType(quotData.document_type || "quotation");
        setType(quotData.type || "product");
        setCurrency(quotData.currency || "USD");
        setIncoterm(quotData.incoterm || "");
        setIncotermLocation(quotData.incoterm_location || "");
        setDeliveryTime(quotData.delivery_time || "");
        setSupplierExchangeRate(quotData.supplier_exchange_rate?.toString() || "");
        setValidUntil(quotData.valid_until || "");
        setNegotiationTerm(quotData.negotiation_term || "");
        setDepositPct(quotData.deposit_pct != null ? String(quotData.deposit_pct) : "");
        setNotes(quotData.notes || "");
        setInternalNotes(quotData.internal_notes || "");
        setCommissionPct(parseFloat(quotData.commission_pct) || 0);
        setShowCommission(quotData.show_commission || false);
        setDiscountType(quotData.discount_type || "percentage");
        setDiscountValue(parseFloat(quotData.discount_value) || 0);

        if (quotData.document_type === "proforma" || quotData.document_type === "invoice") {
          const { data: paymentsData } = await supabase
            .from("quotation_payments")
            .select("*")
            .eq("quotation_id", quotData.id)
            .order("payment_date");
          setPayments(paymentsData || []);
        }

        if (quotData.quotation_items?.length > 0) {
          // Load per-item price tiers for this quotation
          const itemIds = quotData.quotation_items.map(qi => qi.id);
          const { data: tiersData } = await supabase
            .from("quotation_item_price_tiers")
            .select("*")
            .in("quotation_item_id", itemIds)
            .order("min_qty");
          const tiersByItem = {};
          (tiersData || []).forEach(t => {
            if (!tiersByItem[t.quotation_item_id]) tiersByItem[t.quotation_item_id] = [];
            const isRange = t.max_qty != null && t.max_qty !== t.min_qty;
            tiersByItem[t.quotation_item_id].push({
              tempId: t.id,
              min_qty: t.min_qty,
              max_qty: isRange ? t.max_qty : "",
              price: t.price,
              supplier_price: t.supplier_price ?? "",
              notes: t.notes || "",
              isRange,
            });
          });

          // Load chosen options per item, and the menu of available options per catalog product
          const { data: optionsData } = await supabase
            .from("quotation_item_options")
            .select("*")
            .in("quotation_item_id", itemIds)
            .order("sort_order");
          const optionsByItem = {};
          (optionsData || []).forEach(o => {
            if (!optionsByItem[o.quotation_item_id]) optionsByItem[o.quotation_item_id] = [];
            optionsByItem[o.quotation_item_id].push(o);
          });

          const catalogIds = [...new Set(quotData.quotation_items.map(qi => qi.catalog_item_id).filter(Boolean))];
          let availableByCatalogId = {};
          if (catalogIds.length > 0) {
            const { data: catOptions } = await supabase
              .from("catalog_item_options")
              .select("*")
              .in("catalog_item_id", catalogIds)
              .order("sort_order");
            (catOptions || []).forEach(o => {
              if (!availableByCatalogId[o.catalog_item_id]) availableByCatalogId[o.catalog_item_id] = [];
              availableByCatalogId[o.catalog_item_id].push(o);
            });
          }

          setItems(quotData.quotation_items.map(qi => ({
            ...emptyItem(),
            ...qi,
            tempId: qi.id,
            picturePreview: qi.picture_url || "",
            priceTiers: tiersByItem[qi.id] || [],
            selectedOptions: optionsByItem[qi.id] || [],
            availableOptions: availableByCatalogId[qi.catalog_item_id] || [],
            expanded: false,
          })));
          // Pre-cache supplier products for existing items
          const uniqueIds = [...new Set(quotData.quotation_items.map(qi => qi.supplier_id).filter(Boolean))];
          if (uniqueIds.length > 0) {
            uniqueIds.forEach(id => fetchSupplierProducts(id));
          }
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const totalAmount = items.reduce((sum, it) => {
    const p = parseFloat(it.price) || 0;
    const q = parseInt(it.quantity) || 1;
    const optionsExtra = it.all_inclusive
      ? 0
      : (it.selectedOptions || []).reduce((s, o) => s + (parseFloat(o.extra_price) || 0), 0);
    return sum + (p + optionsExtra) * q;
  }, 0);

  const commissionAmount = totalAmount * (parseFloat(commissionPct) || 0) / 100;
  const discountAmount = discountType === "fixed"
    ? (parseFloat(discountValue) || 0)
    : totalAmount * (parseFloat(discountValue) || 0) / 100;
  const grandTotal = totalAmount + commissionAmount - discountAmount;

  // Each item can be in its own supplier currency with its own exchange
  // rate (per-item supplier_exchange_rate) — the quotation-level
  // supplierExchangeRate is only a fallback default for items that haven't
  // set their own, not a single rate forced on every foreign-currency item.
  const itemExchangeRate = (it) => parseFloat(it.supplier_exchange_rate) || parseFloat(supplierExchangeRate) || 0;

  const totalCostAmount = (() => {
    if (type !== "product") return 0;
    return items.reduce((sum, it) => {
      const supplierPriceRaw = parseFloat(it.supplier_price) || 0;
      if (!supplierPriceRaw) return sum;
      const isFx = it.supplier_currency && it.supplier_currency !== currency;
      const rate = itemExchangeRate(it);
      const supplierPriceInDocCurrency = isFx && rate > 0 ? supplierPriceRaw / rate : supplierPriceRaw;
      return sum + (supplierPriceInDocCurrency * (parseInt(it.quantity) || 1));
    }, 0);
  })();

  const totalMarginAmount = totalAmount - totalCostAmount;
  const totalMarginPct = totalAmount > 0 ? (totalMarginAmount / totalAmount * 100) : 0;

  const costBySupplier = (() => {
    if (type !== "product") return [];
    const map = {};
    items.forEach(it => {
      const supplierPriceRaw = parseFloat(it.supplier_price) || 0;
      if (!supplierPriceRaw) return;
      const isFx = it.supplier_currency && it.supplier_currency !== currency;
      const rate = itemExchangeRate(it);
      const supplierPriceInDocCurrency = isFx && rate > 0 ? supplierPriceRaw / rate : supplierPriceRaw;
      const amount = supplierPriceInDocCurrency * (parseInt(it.quantity) || 1);
      const key = it.supplier_id || "__none__";
      map[key] = (map[key] || 0) + amount;
    });
    return Object.entries(map)
      .map(([supplierId, amount]) => ({
        supplierId,
        name: supplierId === "__none__" ? "Sin proveedor" : (suppliers.find(s => s.id === supplierId)?.name || "Unknown supplier"),
        amount,
      }))
      .sort((a, b) => b.amount - a.amount);
  })();
  const marginColor = totalMarginPct >= 20 ? "text-green-600" : totalMarginPct >= 10 ? "text-amber-600" : "text-red-500";

  // ---------- Group items by supplier (view only: never changes the saved order) ----------
  const supplierName = (id) => (id ? (suppliers.find(s => s.id === id)?.name || "Unknown supplier") : "No supplier");
  // Same per-line value as totalAmount (base + options unless all-inclusive) × qty
  const itemSaleTotal = (it) => {
    const optionsExtra = it.all_inclusive ? 0 : (it.selectedOptions || []).reduce((s, o) => s + (parseFloat(o.extra_price) || 0), 0);
    return ((parseFloat(it.price) || 0) + optionsExtra) * (parseInt(it.quantity) || 1);
  };
  // Supplier cost in the document currency. A foreign-currency cost without an
  // exchange rate is flagged instead of being added as if it were the same currency.
  const itemCostInDoc = (it) => {
    const raw = parseFloat(it.supplier_price) || 0;
    if (!raw) return { cost: 0, known: false, missingRate: false };
    const isFx = it.supplier_currency && it.supplier_currency !== currency;
    const rate = itemExchangeRate(it);
    if (isFx && !(rate > 0)) return { cost: 0, known: false, missingRate: true };
    return { cost: (isFx ? raw / rate : raw) * (parseInt(it.quantity) || 1), known: true, missingRate: false };
  };
  // Groups in order of first appearance; items without a supplier go last
  const supplierGroupOrder = (list) => {
    const order = [];
    list.forEach(it => { const k = it.supplier_id || "__none__"; if (!order.includes(k)) order.push(k); });
    return [...order.filter(k => k !== "__none__"), ...order.filter(k => k === "__none__")];
  };
  const supplierGroups = supplierGroupOrder(items).map(key => {
    const entries = items.map((item, idx) => ({ item, idx })).filter(e => (e.item.supplier_id || "__none__") === key);
    let sale = 0, cost = 0, saleWithCost = 0, noCost = 0, missingRate = 0;
    entries.forEach(({ item }) => {
      const s = itemSaleTotal(item);
      const c = itemCostInDoc(item);
      sale += s;
      if (c.known) { cost += c.cost; saleWithCost += s; }
      else if (c.missingRate) missingRate++;
      else noCost++;
    });
    const marginPct = saleWithCost > 0 && cost > 0 ? ((saleWithCost - cost) / saleWithCost) * 100 : null;
    return { key, name: key === "__none__" ? "No supplier" : supplierName(key), entries, sale, cost, marginPct, noCost, missingRate };
  });
  const isGrouped = groupBySupplier && type === "product";
  const toggleGroupBySupplier = () => {
    setGroupBySupplier(v => {
      try { localStorage.setItem("ygri.quoteGroupBySupplier", v ? "0" : "1"); } catch { /* ignore */ }
      return !v;
    });
  };
  const toggleGroupCollapsed = (key) => setCollapsedGroups(prev => ({ ...prev, [key]: !prev[key] }));
  // Changes the real order (what the PDF shows) so items of the same supplier sit together
  const sortItemsBySupplier = () => {
    setItems(prev => {
      const order = supplierGroupOrder(prev);
      return order.flatMap(k => prev.filter(it => (it.supplier_id || "__none__") === k));
    });
    sileo.success({ title: "Items sorted by supplier", description: "Save the document to keep this order." });
  };
  const renderItemList = (renderItem) => {
    if (!isGrouped) return items.map(renderItem);
    return supplierGroups.map(g => {
      const collapsed = !!collapsedGroups[g.key];
      const mCls = g.marginPct == null ? "" : g.marginPct >= 20 ? "bg-green-100 text-green-700" : g.marginPct >= 10 ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-600";
      const fmt = (n) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return (
        <div key={g.key} className="space-y-3">
          <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 rounded-lg border ${g.key === "__none__" ? "border-amber-200 bg-amber-50 dark:bg-amber-900/10 dark:border-amber-800" : "border-primary/20 bg-primary/5"}`}>
            <button type="button" onClick={() => toggleGroupCollapsed(g.key)} className="flex items-center gap-2 min-w-0 text-left">
              <svg className={`w-4 h-4 shrink-0 text-bgray-500 transition-transform ${collapsed ? "-rotate-90" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
              <span className="text-sm font-bold text-darkblack-700 dark:text-white truncate">{g.name}</span>
              <span className="text-xs text-bgray-500 shrink-0">{g.entries.length} item{g.entries.length !== 1 ? "s" : ""}</span>
            </button>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 ml-auto text-xs">
              <span className="text-bgray-500">Sale <span className="font-semibold text-primary">{currency} {fmt(g.sale)}</span></span>
              {g.cost > 0 && <span className="text-bgray-500">Cost <span className="font-semibold text-darkblack-700 dark:text-white">{currency} {fmt(g.cost)}</span></span>}
              {g.marginPct != null && <span className={`font-bold px-1.5 py-0.5 rounded-full ${mCls}`} title="Margin on the items that have a supplier cost">{Math.round(g.marginPct)}%</span>}
              {g.noCost > 0 && g.key !== "__none__" && <span className="text-bgray-400">{g.noCost} without cost</span>}
              {g.missingRate > 0 && <span className="text-amber-600" title="Supplier cost in another currency with no exchange rate: not included in the cost">{g.missingRate} without exchange rate</span>}
              {g.key === "__none__" && <span className="text-amber-700 dark:text-amber-400">Assign a supplier before creating purchase orders</span>}
              {savedQuotation && g.key !== "__none__" && (
                <button
                  type="button"
                  onClick={() => goToSupplierPayment(g.key)}
                  disabled={payingSupplierId === g.key}
                  title="Open (or create) this supplier's purchase order for this document"
                  className="text-primary hover:underline font-semibold disabled:opacity-50 whitespace-nowrap"
                >
                  {payingSupplierId === g.key ? "Opening..." : "Purchase order →"}
                </button>
              )}
            </div>
          </div>
          {!collapsed && g.entries.map(({ item, idx }) => renderItem(item, idx))}
        </div>
      );
    });
  };

  // Jump to (or create) the Purchase Order for this supplier's items on this
  // quotation, so payments can be registered without duplicating that flow
  const goToSupplierPayment = async (supplierId) => {
    if (!savedQuotation) return;
    setPayingSupplierId(supplierId);
    try {
      const { data: existingPO, error: existingErr } = await supabase
        .from("purchase_orders")
        .select("id")
        .eq("quotation_id", savedQuotation.id)
        .eq("supplier_id", supplierId)
        .maybeSingle();
      if (existingErr) throw existingErr;
      if (existingPO) {
        navigate(`/purchase-orders/${existingPO.id}`, { state: { from: "/projects", activeTrackId: trackId } });
        return;
      }

      const { data: supplierItems, error: itemsErr } = await supabase
        .from("quotation_items")
        .select("*")
        .eq("quotation_id", savedQuotation.id)
        .eq("supplier_id", supplierId);
      if (itemsErr) throw itemsErr;
      if (!supplierItems?.length) {
        sileo.warning({ title: "No saved items found for this supplier — save the quotation first." });
        return;
      }

      const poCurrency = supplierItems[0]?.supplier_currency || currency;
      const { data: po, error: poErr } = await supabase.from("purchase_orders").insert({
        track_id: trackId,
        quotation_id: savedQuotation.id,
        supplier_id: supplierId,
        currency: poCurrency,
      }).select().single();
      if (poErr) throw poErr;

      const poItems = supplierItems.map((it, idx) => ({
        purchase_order_id: po.id,
        quotation_item_id: it.id,
        item_number: it.item_number,
        description: it.description,
        picture_url: it.picture_url,
        quantity: it.quantity,
        price: parseFloat(it.supplier_price) || 0,
        sort_order: idx,
      }));
      const { error: poItemsErr } = await supabase.from("purchase_order_items").insert(poItems);
      if (poItemsErr) throw poItemsErr;

      navigate(`/purchase-orders/${po.id}`, { state: { from: "/projects", activeTrackId: trackId } });
    } catch (e) {
      sileo.error({ title: "Could not open supplier payment", description: e.message });
    } finally {
      setPayingSupplierId(null);
    }
  };

  // ---------- Item helpers ----------
  const updateItem = (idx, field, value) => {
    setItems(prev => prev.map((it, i) => i === idx ? { ...it, [field]: value } : it));
  };

  const addItem = () => setItems(prev => [...prev, emptyItem()]);

  const removeItem = (idx) => setItems(prev => prev.filter((_, i) => i !== idx));

  const addItemTier = (idx) => {
    setItems(prev => prev.map((it, i) => i === idx ? {
      ...it,
      priceTiers: [...(it.priceTiers || []), {
        tempId: Math.random().toString(36).slice(2),
        min_qty: "",
        max_qty: "",
        price: "",
        supplier_price: "",
        notes: "",
        isRange: false,
      }],
    } : it));
  };

  const updateItemTier = (idx, tierIdx, field, value) => {
    setItems(prev => prev.map((it, i) => i === idx ? {
      ...it,
      priceTiers: (it.priceTiers || []).map((t, ti) => ti === tierIdx ? { ...t, [field]: value } : t),
    } : it));
  };

  const toggleItemTierRange = (idx, tierIdx) => {
    setItems(prev => prev.map((it, i) => i === idx ? {
      ...it,
      priceTiers: (it.priceTiers || []).map((t, ti) => ti === tierIdx ? { ...t, isRange: !t.isRange } : t),
    } : it));
  };

  const removeItemTier = (idx, tierIdx) => {
    setItems(prev => prev.map((it, i) => i === idx ? {
      ...it,
      priceTiers: (it.priceTiers || []).filter((_, ti) => ti !== tierIdx),
    } : it));
  };

  const toggleItemOption = (idx, option) => {
    setItems(prev => prev.map((it, i) => {
      if (i !== idx) return it;
      const isSelected = (it.selectedOptions || []).some(o =>
        (o.catalog_item_option_id || o.id) === option.id
      );
      const selectedOptions = isSelected
        ? it.selectedOptions.filter(o => (o.catalog_item_option_id || o.id) !== option.id)
        : [...(it.selectedOptions || []), {
            catalog_item_option_id: option.id,
            option_type: option.option_type,
            label: option.label,
            extra_price: option.extra_price,
            sort_order: (it.selectedOptions || []).length,
          }];
      return { ...it, selectedOptions };
    }));
  };

  const removeSelectedOption = (idx, key) => {
    setItems(prev => prev.map((it, i) => i !== idx ? it : {
      ...it,
      selectedOptions: (it.selectedOptions || []).filter(o => (o.catalog_item_option_id || o.id || o.tempOptId) !== key),
    }));
  };

  const addItemOption = async (idx) => {
    const it = items[idx];
    const label = (it.draftLabel || "").trim();
    if (!label) return;
    const extra = parseFloat(it.draftPrice) || 0;
    let catalogOptionId = null;
    let created = null;
    if (it.saveToCatalog && it.catalog_item_id) {
      const { data, error } = await supabase
        .from("catalog_item_options")
        .insert({
          catalog_item_id: it.catalog_item_id,
          option_type: it.draftType || "packaging",
          label,
          extra_price: extra,
          sort_order: (it.availableOptions || []).length,
        })
        .select()
        .single();
      if (!error && data) { created = data; catalogOptionId = data.id; }
    }
    setItems(prev => prev.map((row, i) => i !== idx ? row : {
      ...row,
      availableOptions: created ? [...(row.availableOptions || []), created] : row.availableOptions,
      selectedOptions: [...(row.selectedOptions || []), {
        catalog_item_option_id: catalogOptionId,
        tempOptId: catalogOptionId ? undefined : Math.random().toString(36).slice(2),
        option_type: it.draftType || "packaging",
        label,
        extra_price: extra,
        sort_order: (row.selectedOptions || []).length,
      }],
      draftLabel: "",
      draftPrice: "",
    }));
  };

  const moveItem = (idx, dir) => {
    setItems(prev => {
      const to = idx + dir;
      if (to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[to]] = [next[to], next[idx]];
      return next;
    });
  };

  const handleAIImport = (importedItems) => {
    setItems(prev => {
      const existing = prev.filter(it => it.description || it.item_number);
      return existing.length > 0 ? [...existing, ...importedItems] : importedItems;
    });
    setShowAIImporter(false);
  };

  // Appends items copied from another quotation — never replaces the
  // current ones (§ user: "sin modificar la cotización... sin modificar el
  // invoice existente con otros productos, solamente sea agregar").
  const handleQuoteImport = (importedItems) => {
    setItems(prev => {
      const existing = prev.filter(it => it.description || it.item_number);
      return [...existing, ...importedItems];
    });
    const uniqueIds = [...new Set(importedItems.map(it => it.supplier_id).filter(Boolean))];
    uniqueIds.forEach(id => fetchSupplierProducts(id));
    setShowQuoteImporter(false);
  };

  const handleItemPicture = async (idx, file) => {
    if (!file) return;
    const preview = URL.createObjectURL(file);
    updateItem(idx, "pictureFile", file);
    updateItem(idx, "picturePreview", preview);
  };

  const selectCatalogItem = async (idx, catItem) => {
    setItems(prev => prev.map((it, i) => i === idx ? {
      ...it,
      catalog_item_id: catItem.id,
      item_number: catItem.item_number || it.item_number,
      description: catItem.description,
      price: catItem.default_price?.toString() || it.price,
      picturePreview: catItem.picture_url || it.picturePreview,
      picture_url: catItem.picture_url || it.picture_url,
      availableOptions: [],
      selectedOptions: [],
    } : it));

    supabase.from("catalog_item_options").select("*").eq("catalog_item_id", catItem.id).order("sort_order")
      .then(({ data }) => {
        setItems(prev => prev.map((it, i) => i === idx ? { ...it, availableOptions: data || [] } : it));
      });
    setShowCatalogDropdown(null);

    // The catalog only stores number/description/price/photo. Pull supplier,
    // costs, MOQ and photo from the most recent quotation of this same item.
    const itemSelect = "picture_url, supplier_id, supplier_price, supplier_currency, supplier_exchange_rate, moq, price";
    let { data } = await supabase
      .from("quotation_items")
      .select(itemSelect)
      .eq("catalog_item_id", catItem.id)
      .order("id", { ascending: false })
      .limit(1);
    if (!data?.length) {
      // Older items may not be linked to the catalog — match by description
      ({ data } = await supabase
        .from("quotation_items")
        .select(itemSelect)
        .eq("description", catItem.description)
        .order("id", { ascending: false })
        .limit(1));
    }
    const last = data?.[0];
    if (!last) return;

    setItems(prev => prev.map((it, i) => i === idx ? {
      ...it,
      picture_url: it.picture_url || last.picture_url || "",
      picturePreview: it.picturePreview || last.picture_url || "",
      supplier_id: it.supplier_id || last.supplier_id || null,
      supplier_price: it.supplier_price || (last.supplier_price?.toString() ?? ""),
      supplier_currency: it.supplier_currency || (last.supplier_currency || ""),
      supplier_exchange_rate: it.supplier_exchange_rate || (last.supplier_exchange_rate?.toString() ?? ""),
      moq: it.moq || (last.moq?.toString() ?? ""),
      price: it.price || (last.price?.toString() ?? ""),
    } : it));
    if (last.supplier_id) fetchSupplierProducts(last.supplier_id);
  };

  // ---------- Supplier helpers ----------
  const openSupplierModal = (idx) => {
    setSupplierItemIndex(idx);
    setNewSupplier({ name: "", address: "", email: "", sales_person: "", wechat_or_whatsapp: "", website: "" });
    setShowSupplierModal(true);
  };

  const fetchSupplierProducts = async (supplierId) => {
    if (!supplierId || supplierProductsCache[supplierId] !== undefined) return;
    const { data } = await supabase
      .from("quotation_items")
      .select("id, item_number, description, picture_url, supplier_price, supplier_currency, moq, catalog_item_id, quotations(created_at)")
      .eq("supplier_id", supplierId)
      .not("description", "is", null)
      .neq("description", "");

    // Deduplicate by catalog_item_id or item_number+description, keep most recent
    const grouped = new Map();
    (data || []).forEach(qi => {
      const key = qi.catalog_item_id
        ? `cat::${qi.catalog_item_id}`
        : `raw::${qi.item_number || ""}::${qi.description}`;
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, qi);
      } else {
        const existDate = existing.quotations?.created_at || "";
        const newDate = qi.quotations?.created_at || "";
        if (newDate > existDate) grouped.set(key, qi);
      }
    });

    const products = [...grouped.values()].map(qi => ({
      id: qi.id,
      item_number: qi.item_number || "",
      name: qi.description,
      price: qi.supplier_price,
      currency: qi.supplier_currency,
      min_order_qty: qi.moq,
      picture_url: qi.picture_url || "",
      catalog_item_id: qi.catalog_item_id || null,
    }));

    setSupplierProductsCache(p => ({ ...p, [supplierId]: products }));
  };

  const withTimeout = (promise, ms = 15000) =>
    Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("Request timed out. Check your connection or try again.")), ms))
    ]);

  const saveNewSupplier = async () => {
    if (!newSupplier.name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await withTimeout(
        supabase.from("suppliers").insert(newSupplier).select().single()
      );
      if (error) throw error;
      setSuppliers(prev => [...prev, data]);
      if (supplierItemIndex !== null) {
        updateItem(supplierItemIndex, "supplier_id", data.id);
      }
      setShowSupplierModal(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // ---------- Upload picture to storage ----------
  const uploadItemPicture = async (file, itemKey) => {
    const ext = file.name.split(".").pop();
    const path = `quotation-items/${itemKey}-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("quotation-images").upload(path, file, { upsert: true });
    if (error) throw error;
    const { data } = supabase.storage.from("quotation-images").getPublicUrl(path);
    return data.publicUrl;
  };

  // ---------- Save quotation ----------
  // Publish / hide this document for the client portal (the document nobody could publish before: split ones start hidden).
  const toggleClientVisibility = async () => {
    if (!savedQuotation) return;
    const next = savedQuotation.show_to_client === false;   // currently hidden -> publish
    if (next && !window.confirm(`Publish ${quoteNumber} to the client? They will see it, with its total, payments and balance, in their portal.`)) return;
    setTogglingVisible(true);
    try {
      const { error: e } = await supabase.from("quotations").update({ show_to_client: next }).eq("id", savedQuotation.id);
      if (e) throw e;
      setSavedQuotation(prev => ({ ...prev, show_to_client: next }));
      onSaved?.(savedQuotation.total_amount, currency);
      if (next && trackId) {
        const { data: t } = await supabase.from("tracks").select("show_to_client").eq("id", trackId).maybeSingle();
        if (t && t.show_to_client === false) sileo.warning({ title: "The project itself is hidden from the client", description: "They won't see this document until you show the project too." });
        else sileo.success({ title: `${quoteNumber} is now visible to the client` });
      } else sileo.success({ title: `${quoteNumber} hidden from the client` });
    } catch (e) {
      sileo.error({ title: "Could not change visibility", description: e.message });
    } finally { setTogglingVisible(false); }
  };

  const handleSave = async () => {
    if (items.length === 0) { setError("Add at least one item."); return; }
    setBusy(true);
    setError("");
    const timeoutId = setTimeout(() => {
      setBusy(false);
      setError("Save is taking too long. Check your internet connection and try again.");
    }, 30000);
    try {
      // 1. Upsert quotation header
      const quotPayload = {
        track_id: trackId,
        purpose: purpose.trim() || null,
        type,
        currency,
        incoterm: type === "product" ? incoterm : null,
        incoterm_location: type === "product" ? incotermLocation : null,
        delivery_time: type === "product" ? deliveryTime : null,
        negotiation_term: negotiationTerm,
        deposit_pct: depositPct !== "" ? parseFloat(depositPct) || 0 : null,
        notes,
        internal_notes: internalNotes,
        commission_pct: parseFloat(commissionPct) || 0,
        show_commission: showCommission,
        discount_type: discountType,
        discount_value: parseFloat(discountValue) || 0,
        total_amount: grandTotal,
        document_type: documentType,
        client_name: clientName || null,
        project_name: projectName || null,
        valid_until: documentType === "quotation" ? (validUntil || null) : null,
        supplier_exchange_rate: type === "product" ? (parseFloat(supplierExchangeRate) || null) : null,
      };

      let quotId;
      const isNewQuotation = !savedQuotation;
      const previousTotal = savedQuotation?.total_amount;
      const previousDocType = savedQuotation?.document_type;
      if (savedQuotation) {
        const { data, error } = await supabase
          .from("quotations")
          .update(quotPayload)
          .eq("id", savedQuotation.id)
          .select()
          .single();
        if (error) throw error;
        quotId = data.id;
        setSavedQuotation(data);
        setQuoteNumber(data.quote_number);
      } else {
        const { data, error } = await supabase
          .from("quotations")
          .insert(quotPayload)
          .select()
          .single();
        if (error) throw error;
        quotId = data.id;
        setSavedQuotation(data);
        setQuoteNumber(data.quote_number);
      }

      // 2. Prepare new rows first (uploads + catalog) — existing items in the DB
      // are NOT touched until the new rows are ready and inserted, so a failure
      // here can never lose data
      const itemsToInsert = await Promise.all(items.map(async (it, idx) => {
        let pictureUrl = it.picture_url || "";

        // Upload new picture if selected
        if (it.pictureFile) {
          pictureUrl = await uploadItemPicture(it.pictureFile, `item-${idx}`);
        }

        // Resolve to an existing catalog item (by item_number, or by
        // description when there's no item_number) before ever creating a
        // new one — this is the single choke point that prevents the same
        // product from accumulating duplicate catalog_items rows/IDs.
        let catalogId = it.catalog_item_id;
        if (!catalogId && it.description.trim()) {
          const catData = await resolveOrCreateCatalogItem(supabase, {
            item_number: it.item_number,
            description: it.description,
            picture_url: pictureUrl,
            default_price: parseFloat(it.price) || null,
          }, catalogItems);
          if (catData) {
            catalogId = catData.id;
            if (!catalogItems.some(c => c.id === catData.id)) {
              setCatalogItems(prev => [...prev, catData]);
            }
          }
        } else if (catalogId && pictureUrl) {
          // Backfill the catalog photo when it was replaced here or missing there
          const cat = catalogItems.find(c => c.id === catalogId);
          if (it.pictureFile || (cat && !cat.picture_url)) {
            await supabase.from("catalog_items")
              .update({ picture_url: pictureUrl })
              .eq("id", catalogId);
            setCatalogItems(prev => prev.map(c => c.id === catalogId ? { ...c, picture_url: pictureUrl } : c));
          }
        }

        return {
          quotation_id: quotId,
          catalog_item_id: catalogId,
          item_number: it.item_number,
          description: it.description,
          picture_url: pictureUrl,
          price: parseFloat(it.price) || 0,
          quantity: parseInt(it.quantity) || 1,
          supplier_id: type === "product" ? it.supplier_id : null,
          supplier_price: type === "product" ? (parseFloat(it.supplier_price) || null) : null,
          supplier_currency: type === "product" ? (it.supplier_currency || null) : null,
          supplier_exchange_rate: type === "product" && it.supplier_currency && it.supplier_currency !== currency
            ? (itemExchangeRate(it) || null)
            : null,
          moq: documentType === "quotation" ? (parseInt(it.moq) || null) : null,
          all_inclusive: !!it.all_inclusive,
          client_ref: it.client_ref || null,
          client_order_line_id: it.client_order_line_id || null,
          sort_order: idx,
        };
      }));

      // Skip fully blank rows; if nothing valid remains, keep the existing items
      const validItems = itemsToInsert.filter(r =>
        r.description?.trim() || r.item_number?.trim() || (r.price || 0) > 0
      );

      if (validItems.length > 0) {
        // 3. Insert-then-delete (not delete-then-insert): snapshot the old row ids,
        // insert the new rows, and only remove the old ones once the insert succeeded
        const { data: oldRows, error: oldErr } = await supabase
          .from("quotation_items")
          .select("id")
          .eq("quotation_id", quotId);
        if (oldErr) throw oldErr;

        const { data: insertedRows, error: itemsError } = await supabase
          .from("quotation_items")
          .insert(validItems)
          .select("id, sort_order");
        if (itemsError) throw itemsError;

        if (oldRows?.length) {
          const { error: delErr } = await supabase
            .from("quotation_items")
            .delete()
            .in("id", oldRows.map(r => r.id));
          if (delErr) {
            // Roll back the rows we just inserted so the quotation isn't duplicated
            await supabase.from("quotation_items").delete().in("id", (insertedRows || []).map(r => r.id));
            throw new Error("Could not replace existing items — save aborted: " + delErr.message);
          }
        }

        // 4. Re-create price tiers against the freshly inserted item ids
        // (old items — and their cascade-linked tiers — were just deleted above)
        if (documentType === "quotation") {
          const tierRows = [];
          (insertedRows || []).forEach(row => {
            const originalItem = items[row.sort_order];
            (originalItem?.priceTiers || []).forEach(t => {
              if (t.price === "" || t.price == null) return;
              const minQty = parseInt(t.min_qty) || 1;
              tierRows.push({
                quotation_item_id: row.id,
                min_qty: minQty,
                max_qty: t.isRange ? (t.max_qty ? parseInt(t.max_qty) : null) : minQty,
                price: parseFloat(t.price) || 0,
                supplier_price: t.supplier_price !== "" && t.supplier_price != null ? parseFloat(t.supplier_price) : null,
                currency: currency,
                notes: t.notes || null,
              });
            });
          });
          if (tierRows.length > 0) {
            const { error: tiersError } = await supabase.from("quotation_item_price_tiers").insert(tierRows);
            if (tiersError) throw tiersError;
          }
        }

        // 5. Re-create selected options against the freshly inserted item ids
        // (old items — and their cascade-linked options — were just deleted above)
        const optionRows = [];
        (insertedRows || []).forEach(row => {
          const originalItem = items[row.sort_order];
          (originalItem?.selectedOptions || []).forEach((o, oi) => {
            optionRows.push({
              quotation_item_id: row.id,
              catalog_item_option_id: o.catalog_item_option_id || null,
              option_type: o.option_type,
              label: o.label,
              extra_price: parseFloat(o.extra_price) || 0,
              sort_order: oi,
            });
          });
        });
        if (optionRows.length > 0) {
          const { error: optionsError } = await supabase.from("quotation_item_options").insert(optionRows);
          if (optionsError) throw optionsError;
        }
      }

      // Invalidate supplier product cache so picker reflects the new items
      const affectedSuppliers = [...new Set(itemsToInsert.filter(it => it.supplier_id).map(it => it.supplier_id))];
      if (affectedSuppliers.length > 0) {
        setSupplierProductsCache(p => {
          const updated = { ...p };
          affectedSuppliers.forEach(id => delete updated[id]);
          return updated;
        });
      }

      if (trackId) {
        const { data: { session } } = await supabase.auth.getSession();
        const userId = session?.user?.id || null;

        if (isNewQuotation) {
          createProjectActivity(trackId, "quotation_created", {
            quote_number: quoteNumber, currency, total: grandTotal,
          }, { quotationId: quotId, userId });
        } else {
          if (previousDocType && previousDocType !== documentType) {
            const docLabel = (key) => DOC_STEPS.find(s => s.key === key)?.label || key;
            createProjectActivity(trackId, "quotation_promoted", {
              quote_number: quoteNumber, from: docLabel(previousDocType), to: docLabel(documentType),
            }, { quotationId: quotId, userId });
          }
          if (previousTotal != null && Math.abs(previousTotal - grandTotal) > 0.004) {
            createProjectActivity(trackId, "quotation_updated", {
              quote_number: quoteNumber, currency, from_total: previousTotal, to_total: grandTotal,
            }, { quotationId: quotId, userId });
          }
        }
      }

      if (onSaved) onSaved(grandTotal, currency);
    } catch (e) {
      setError(e.message);
    } finally {
      clearTimeout(timeoutId);
      setBusy(false);
    }
  };

  if (loading) return (
    <div className="flex items-center justify-center py-12">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
    </div>
  );

  // ---------- PDF preview modal ----------
  if (showPDF && savedQuotation) {
    return (
      <QuotationPDF
        quotation={{ ...savedQuotation, type, currency, incoterm, incoterm_location: incotermLocation, delivery_time: deliveryTime, negotiation_term: negotiationTerm, notes, quote_number: quoteNumber, document_type: documentType, valid_until: validUntil || null }}
        items={items}
        clientName={clientName}
        projectName={projectName}
        totalAmount={totalAmount}
        commissionPct={parseFloat(commissionPct) || 0}
        showCommission={showCommission}
        discountType={discountType}
        discountValue={parseFloat(discountValue) || 0}
        payments={payments}
        onClose={() => setShowPDF(false)}
      />
    );
  }

  const DOC_STEPS = [
    { key: "quotation", label: "Quotation", short: "Quote" },
    { key: "proforma",  label: "Proforma Invoice", short: "Proforma" },
    { key: "invoice",   label: "Commercial Invoice", short: "Invoice" },
  ];
  const currentStepIdx = DOC_STEPS.findIndex(s => s.key === documentType);

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold text-darkblack-700 dark:text-white">
            {savedQuotation ? `${DOC_STEPS[currentStepIdx].label} ${quoteNumber}` : "New Quotation"}
          </h3>
          <div className="flex items-center gap-2 mt-0.5">
            <p className="text-xs text-bgray-500">{projectName} · {clientName}</p>
            {splitFromNumber && <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">Split from {splitFromNumber}</span>}
            {savedQuotation && (
              <button onClick={toggleClientVisibility} disabled={togglingVisible}
                title={savedQuotation.show_to_client === false ? "Hidden from the client: click to publish it to their portal" : "Visible to the client: click to hide it"}
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border transition disabled:opacity-60 ${savedQuotation.show_to_client === false
                  ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100" : "bg-green-50 text-green-700 border-green-200 hover:bg-green-100"}`}>
                {savedQuotation.show_to_client === false ? "Hidden from client · click to publish" : "Visible to client"}
              </button>
            )}
            <input
              type="text"
              value={purpose}
              onChange={e => setPurpose(e.target.value)}
              placeholder="Label (e.g. Samples, Additional order...)"
              className="text-xs text-bgray-600 dark:text-bgray-300 bg-transparent border-b border-dashed border-bgray-300 dark:border-darkblack-400 focus:outline-none focus:border-primary w-48 pb-0.5 placeholder-bgray-300"
            />
          </div>
        </div>
        <div className="flex gap-2 flex-wrap justify-end">
          {savedQuotation && (
            <>
              <button
                onClick={() => navigate(`/quotations/${savedQuotation.id}/annex`, { state: { from: "/projects", activeTrackId: trackId } })}
                title="Technical Annex"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-bgray-200 text-darkblack-700 rounded-lg text-sm font-medium hover:border-primary hover:text-primary transition whitespace-nowrap"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                Annex
              </button>
              <button
                onClick={() => navigate(`/quotations/${savedQuotation.id}/packing-list`, { state: { from: "/projects", activeTrackId: trackId } })}
                title="Packing List"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-bgray-200 text-darkblack-700 rounded-lg text-sm font-medium hover:border-primary hover:text-primary transition whitespace-nowrap"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375C2.754 3.75 2.25 4.254 2.25 4.875v1.5c0 .621.504 1.125 1.125 1.125z" />
                </svg>
                Packing List
              </button>
              {type === "product" && (
                <button
                  onClick={() => navigate(`/purchase-orders/new?quotationId=${savedQuotation.id}`, { state: { from: "/projects", activeTrackId: trackId } })}
                  title="Purchase Order"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-bgray-200 text-darkblack-700 rounded-lg text-sm font-medium hover:border-primary hover:text-primary transition whitespace-nowrap"
                >
                  <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 2.25a.75.75 0 01.75.75v.756a49.106 49.106 0 019.152 1 .75.75 0 01-.152 1.485h-1.918l2.474 10.124a.75.75 0 01-.375.84A6.723 6.723 0 0115.75 18a6.723 6.723 0 01-3.181-.795.75.75 0 01-.375-.84l2.474-10.124H9.75v13.5h4.5a.75.75 0 010 1.5H4.75a.75.75 0 010-1.5h4.5V5.75H6.5L8.974 15.87a.75.75 0 01-.375.84A6.723 6.723 0 015.418 17.5a6.723 6.723 0 01-3.181-.795.75.75 0 01-.375-.84L4.336 5.741H2.418a.75.75 0 01-.152-1.485 49.107 49.107 0 019.152-1V3a.75.75 0 01.75-.75z" />
                  </svg>
                  Purchase Order
                </button>
              )}
              <button
                onClick={() => setShowPDF(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-navy-600 text-white rounded-lg text-sm font-medium hover:bg-navy-700 transition"
                style={{ backgroundColor: "#1e3a5f" }}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
                Preview PDF
              </button>
            </>
          )}
          <button
            onClick={handleSave}
            disabled={busy}
            className="flex items-center gap-1.5 px-4 py-1.5 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition"
          >
            {busy ? (
              <span className="animate-spin rounded-full h-4 w-4 border-b-2 border-white inline-block"></span>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            )}
            {busy ? "Saving..." : savedQuotation ? "Update" : "Save"}
          </button>
        </div>
      </div>

      {/* Document type stepper */}
      <div className="flex items-center gap-1">
        {DOC_STEPS.map((step, i) => {
          const isDone = i < currentStepIdx;
          const isActive = i === currentStepIdx;
          return (
            <React.Fragment key={step.key}>
              <button
                onClick={() => setDocumentType(step.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                  isActive
                    ? "bg-primary text-white shadow"
                    : isDone
                    ? "bg-green-100 text-green-700 hover:bg-green-200"
                    : "bg-bgray-100 dark:bg-darkblack-500 text-bgray-400 dark:text-bgray-400 hover:bg-bgray-200"
                }`}
              >
                {isDone && (
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                  </svg>
                )}
                {step.short}
              </button>
              {i < DOC_STEPS.length - 1 && (
                <svg className="w-3 h-3 text-bgray-300 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              )}
            </React.Fragment>
          );
        })}
        {currentStepIdx < DOC_STEPS.length - 1 && (
          <button
            onClick={() => setDocumentType(DOC_STEPS[currentStepIdx + 1].key)}
            className="ml-2 flex items-center gap-1 px-3 py-1.5 bg-darkblack-700 dark:bg-white text-white dark:text-darkblack-700 rounded-full text-xs font-semibold hover:opacity-80 transition"
          >
            Promote to {DOC_STEPS[currentStepIdx + 1].short}
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm">{error}</div>
      )}

      {/* Type + Currency */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Type</label>
          <div className="flex rounded-lg border border-bgray-300 dark:border-darkblack-400 overflow-hidden">
            {["product", "service"].map(t => (
              <button
                key={t}
                onClick={() => setType(t)}
                className={`flex-1 py-2 text-sm font-medium capitalize transition ${
                  type === t
                    ? "bg-primary text-white"
                    : "bg-white dark:bg-darkblack-600 text-bgray-600 dark:text-bgray-300 hover:bg-bgray-50 dark:hover:bg-darkblack-500"
                }`}
              >
                {t === "product" ? "📦 Product" : "🔧 Service"}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Currency</label>
          <div className="flex rounded-lg border border-bgray-300 dark:border-darkblack-400 overflow-hidden">
            {CURRENCIES.map(c => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className={`flex-1 py-2 text-sm font-medium transition ${
                  currency === c
                    ? "bg-primary text-white"
                    : "bg-white dark:bg-darkblack-600 text-bgray-600 dark:text-bgray-300 hover:bg-bgray-50 dark:hover:bg-darkblack-500"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Product-only fields */}
      {type === "product" && (
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Incoterm</label>
            <select
              value={incoterm}
              onChange={e => setIncoterm(e.target.value)}
              className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary"
            >
              <option value="">Select...</option>
              {INCOTERMS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">
              Location / Port
            </label>
            <input
              type="text"
              value={incotermLocation}
              onChange={e => setIncotermLocation(e.target.value)}
              placeholder={incoterm === "EXW" ? "e.g. Guangzhou Factory" : "e.g. Shanghai Port"}
              className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Delivery Time</label>
            <input
              type="text"
              value={deliveryTime}
              onChange={e => setDeliveryTime(e.target.value)}
              placeholder="e.g. 30-45 days after deposit"
              className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
            />
          </div>
        </div>
      )}

      {/* Offer validity — quotation only */}
      {documentType === "quotation" && (
        <div className="max-w-xs">
          <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">
            Offer Valid Until
          </label>
          <input
            type="date"
            value={validUntil}
            onChange={e => setValidUntil(e.target.value)}
            className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary"
          />
        </div>
      )}

      {/* Supplier exchange rate — product type only */}
      {type === "product" && (
        <div className="max-w-sm">
          <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">
            Default Supplier Exchange Rate
          </label>
          <div className="flex items-center gap-2">
            <span className="text-sm text-bgray-500 dark:text-bgray-400 whitespace-nowrap">1 {currency} =</span>
            <input
              type="number"
              min="0"
              step="0.0001"
              value={supplierExchangeRate}
              onChange={e => setSupplierExchangeRate(e.target.value)}
              onWheel={e => e.target.blur()}
              placeholder="e.g. 7.25"
              className="w-32 px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
            />
            <span className="text-xs text-bgray-400 dark:text-bgray-500">supplier currency units</span>
          </div>
          <p className="text-xs text-bgray-400 dark:text-bgray-500 mt-1">
            Used only when an item in a foreign currency doesn't have its own exchange rate set (each item's "Supplier Cost" section below has its own rate field, for quotations that mix suppliers in different currencies).
          </p>
        </div>
      )}

      {/* Shared: Negotiation Term */}
      <div>
        <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Negotiation Term</label>
        <input
          type="text"
          value={negotiationTerm}
          onChange={e => setNegotiationTerm(e.target.value)}
          placeholder="e.g. 30% deposit, 70% before shipment"
          className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
        />
      </div>

      {/* Deposit % — drives the client portal's "balance for items already ready in
          production" figure: once an item is ready, the client owes the non-deposit
          share of it, since the deposit already covers that portion of the whole order. */}
      <div className="max-w-xs">
        <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Deposit %</label>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            max="100"
            step="1"
            value={depositPct}
            onChange={e => setDepositPct(e.target.value)}
            onWheel={e => e.target.blur()}
            placeholder="e.g. 30"
            className="w-24 px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
          />
          <span className="text-xs text-bgray-400 dark:text-bgray-500">% paid upfront — leave blank if this order has no deposit structure</span>
        </div>
      </div>

      {/* Line Items */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3 flex-wrap">
            <h4 className="text-sm font-bold text-darkblack-700 dark:text-white uppercase tracking-wide">Items</h4>
            {type === "product" && items.length > 1 && (
              <>
                <label className="flex items-center gap-1.5 text-xs text-bgray-600 dark:text-bgray-300 cursor-pointer select-none" title="Show the items in sections by supplier, with sale, cost and margin per supplier. View only: the document order doesn't change.">
                  <input type="checkbox" checked={groupBySupplier} onChange={toggleGroupBySupplier} className="accent-primary" />
                  Group by supplier
                </label>
                <button
                  type="button"
                  onClick={sortItemsBySupplier}
                  title="Reorder the items so each supplier's items are together (this is the order the PDF shows). Save to keep it."
                  className="text-xs text-bgray-500 hover:text-primary font-semibold transition"
                >
                  Sort by supplier
                </button>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowAIImporter(true)}
              className="flex items-center gap-1.5 text-sm border border-bgray-200 dark:border-darkblack-400 text-bgray-600 dark:text-bgray-300 hover:border-primary hover:text-primary font-semibold rounded-lg px-4 py-2 transition"
            >
              Import with AI
            </button>
            <button
              onClick={() => setShowQuoteImporter(true)}
              title="Copy items from another quotation — the source is never changed"
              className="flex items-center gap-1.5 text-sm border border-bgray-200 dark:border-darkblack-400 text-bgray-600 dark:text-bgray-300 hover:border-primary hover:text-primary font-semibold rounded-lg px-4 py-2 transition"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4M16 17H4m0 0l4 4m-4-4l4-4" />
              </svg>
              From Another Quote
            </button>
            {savedQuotation && (documentType === "proforma" || documentType === "invoice") && (
              <button
                onClick={() => setShowSplit(true)}
                title="Move some lines or quantities to a new invoice in this project (hidden from the client until you publish it)"
                className="flex items-center gap-1.5 text-sm border border-bgray-200 dark:border-darkblack-400 text-bgray-600 dark:text-bgray-300 hover:border-primary hover:text-primary font-semibold rounded-lg px-4 py-2 transition"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 4H6a2 2 0 00-2 2v12a2 2 0 002 2h2m8-16h2a2 2 0 012 2v12a2 2 0 01-2 2h-2M12 3v18" />
                </svg>
                Split
              </button>
            )}
            {savedQuotation && (documentType === "proforma" || documentType === "invoice") && (
              <button
                onClick={() => setShowMove(true)}
                title="Create a new project and move this invoice into it, with its production, packing list, payments and documents"
                className="flex items-center gap-1.5 text-sm border border-bgray-200 dark:border-darkblack-400 text-bgray-600 dark:text-bgray-300 hover:border-primary hover:text-primary font-semibold rounded-lg px-4 py-2 transition"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7zM12 11v6m0 0l-2.5-2.5M12 17l2.5-2.5" />
                </svg>
                Move to new project
              </button>
            )}
            <button
              onClick={addItem}
              className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-semibold transition"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add Item
            </button>
          </div>
        </div>

        <div className="space-y-4">
          {renderItemList((item, idx) => (
            <div key={item.tempId} className="border border-bgray-200 dark:border-darkblack-400 rounded-xl p-4 bg-bgray-50 dark:bg-darkblack-500 relative">
              {/* Compact row: always visible. Expand for the full editor. */}
              {(() => {
                const basePrice = parseFloat(item.price) || 0;
                const optExtra = item.all_inclusive ? 0 : (item.selectedOptions || []).reduce((s, o) => s + (parseFloat(o.extra_price) || 0), 0);
                const unit = basePrice + optExtra;
                const sc = item.supplier_currency || "";
                const fx = sc && sc !== currency;
                const rate = itemExchangeRate(item);
                const costRaw = parseFloat(item.supplier_price) || 0;
                const cost = fx && rate > 0 ? costRaw / rate : costRaw;
                const mPct = unit > 0 && cost > 0 && (!fx || rate > 0) ? ((unit - cost) / unit) * 100 : null;
                const mCls = mPct == null ? "" : mPct >= 20 ? "bg-green-100 text-green-700" : mPct >= 10 ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-600";
                const optCount = (item.selectedOptions || []).length;
                return (
                  <div className={`flex items-center gap-2 ${item.expanded ? "mb-3 pb-3 border-b border-bgray-200 dark:border-darkblack-400" : ""}`}>
                    <button
                      type="button"
                      onClick={() => updateItem(idx, "expanded", !item.expanded)}
                      title={item.expanded ? "Collapse" : "Expand"}
                      className="p-1 rounded text-bgray-500 hover:text-primary hover:bg-bgray-100 dark:hover:bg-darkblack-400 transition shrink-0"
                    >
                      <svg className={`w-4 h-4 transition-transform ${item.expanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    {(item.picturePreview || item.picture_url) ? (
                      <img src={item.picturePreview || item.picture_url} alt="" className="w-9 h-9 rounded-md object-cover border border-bgray-200 shrink-0" />
                    ) : (
                      <div className="w-9 h-9 rounded-md bg-bgray-100 dark:bg-darkblack-400 shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => updateItem(idx, "expanded", !item.expanded)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <span className="block text-[11px] font-mono text-bgray-500 truncate">{item.item_number || "No item #"}</span>
                      <span className="block text-sm text-darkblack-700 dark:text-white truncate">{item.description || <span className="text-bgray-400">New item — click to edit</span>}</span>
                    </button>
                    {!isGrouped && type === "product" && item.supplier_id && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-bgray-100 dark:bg-darkblack-400 text-bgray-600 dark:text-bgray-300 shrink-0 max-w-[140px] truncate" title={`Supplier: ${supplierName(item.supplier_id)}`}>
                        {supplierName(item.supplier_id)}
                      </span>
                    )}
                    {optCount > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 shrink-0">{optCount} opt.</span>
                    )}
                    <input
                      type="number"
                      min="1"
                      value={item.quantity}
                      onChange={e => updateItem(idx, "quantity", e.target.value)}
                      onWheel={e => e.target.blur()}
                      title="Qty"
                      className="w-16 px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm text-center bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white shrink-0"
                    />
                    <div className="relative w-24 shrink-0">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-bgray-400">$</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.price}
                        onChange={e => updateItem(idx, "price", e.target.value)}
                        onWheel={e => e.target.blur()}
                        title={`Price (${currency})`}
                        placeholder="0.00"
                        className="w-full pl-5 pr-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm text-right font-semibold bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                      />
                    </div>
                    <div className="w-24 text-right shrink-0" title="Unit price incl. options × qty">
                      <div className="text-xs font-semibold text-primary">{currency} {(unit * (parseInt(item.quantity) || 1)).toLocaleString("en-US", { minimumFractionDigits: 2 })}</div>
                      {optExtra > 0 && <div className="text-[10px] text-bgray-400">= {unit.toLocaleString("en-US", { minimumFractionDigits: 2 })} ea</div>}
                    </div>
                    {mPct != null && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${mCls}`} title="Margin">{Math.round(mPct)}%</span>
                    )}
                    <div className="flex items-center gap-0.5 shrink-0">
                      {/* Reordering is hidden while grouped: "up" inside a supplier section wouldn't match the real (PDF) order */}
                      {!isGrouped && (
                        <>
                          <button onClick={() => moveItem(idx, -1)} disabled={idx === 0} title="Move up" className="p-1 rounded text-bgray-400 hover:text-primary hover:bg-bgray-100 dark:hover:bg-darkblack-400 disabled:opacity-25 disabled:pointer-events-none transition">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                          </button>
                          <button onClick={() => moveItem(idx, 1)} disabled={idx === items.length - 1} title="Move down" className="p-1 rounded text-bgray-400 hover:text-primary hover:bg-bgray-100 dark:hover:bg-darkblack-400 disabled:opacity-25 disabled:pointer-events-none transition">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                          </button>
                        </>
                      )}
                      {items.length > 1 && (
                        <button onClick={() => removeItem(idx)} title="Remove item" className="p-1 rounded text-bgray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition">
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
              {item.expanded && (
              <div className="grid grid-cols-12 gap-3">
                {/* Picture */}
                <div className="col-span-2">
                  <label className="block text-xs text-bgray-500 mb-1">Picture</label>
                  <div
                    tabIndex={0}
                    onClick={() => fileRefs.current[idx]?.click()}
                    onDragOver={e => { e.preventDefault(); setDragOver(idx); }}
                    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(null); }}
                    onDrop={e => {
                      e.preventDefault();
                      setDragOver(null);
                      const file = e.dataTransfer.files[0];
                      if (file?.type.startsWith("image/")) handleItemPicture(idx, file);
                    }}
                    onPaste={e => {
                      const item = Array.from(e.clipboardData?.items || []).find(it => it.type.startsWith("image/"));
                      if (item) { e.preventDefault(); handleItemPicture(idx, item.getAsFile()); }
                    }}
                    className={`w-full h-20 border-2 border-dashed rounded-lg flex flex-col items-center justify-center cursor-pointer transition overflow-hidden outline-none focus:border-primary ${
                      dragOver === idx
                        ? "border-primary bg-primary/10 scale-[1.02]"
                        : "border-bgray-300 dark:border-darkblack-400 hover:border-primary"
                    }`}
                  >
                    {item.picturePreview ? (
                      <div className="relative w-full h-full group/img">
                        <img src={item.picturePreview} alt="" className="w-full h-full object-cover rounded-lg" />
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); setPreviewImage(item.picturePreview); }}
                          className="absolute top-1 right-1 p-1 bg-black/50 rounded-md opacity-0 group-hover/img:opacity-100 transition-opacity"
                        >
                          <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
                          </svg>
                        </button>
                      </div>
                    ) : dragOver === idx ? (
                      <span className="text-xs text-primary font-semibold">Drop image here</span>
                    ) : (
                      <svg className="w-6 h-6 text-bgray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                    )}
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    ref={el => fileRefs.current[idx] = el}
                    onChange={e => handleItemPicture(idx, e.target.files[0])}
                  />
                </div>

                {/* Fields */}
                <div className="col-span-10 space-y-2">
                  {/* Item # with catalog search dropdown */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="relative">
                      <label className="block text-xs text-bgray-500 mb-1">Item #</label>
                      <div className="relative flex gap-1">
                        <input
                          type="text"
                          value={item.item_number}
                          onChange={e => {
                            updateItem(idx, "item_number", e.target.value);
                            setShowCatalogDropdown(idx);
                          }}
                          onFocus={() => setShowCatalogDropdown(idx)}
                          onBlur={() => setTimeout(() => setShowCatalogDropdown(null), 150)}
                          placeholder="SKU / Ref or search..."
                          className="flex-1 min-w-0 px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
                        />
                        <button
                          type="button"
                          onClick={() => setCatalogModalIdx(idx)}
                          title="Abrir catálogo"
                          className="shrink-0 px-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-bgray-500 hover:text-primary hover:border-primary transition"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
                          </svg>
                        </button>
                        {showCatalogDropdown === idx && (
                          <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white dark:bg-darkblack-500 border border-bgray-200 dark:border-darkblack-400 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                            {catalogItems
                              .filter(c =>
                                (c.item_number || "").toLowerCase().includes(item.item_number.toLowerCase()) ||
                                c.description.toLowerCase().includes(item.item_number.toLowerCase())
                              )
                              .map(c => (
                                <button
                                  key={c.id}
                                  onMouseDown={() => selectCatalogItem(idx, c)}
                                  className="w-full text-left px-3 py-2 hover:bg-bgray-50 dark:hover:bg-darkblack-400 text-sm flex items-center gap-2"
                                >
                                  {c.picture_url && <img src={c.picture_url} alt="" className="w-6 h-6 rounded object-cover shrink-0" />}
                                  <div className="flex-1 min-w-0">
                                    {c.item_number && <span className="font-mono text-xs text-bgray-500 mr-2">{c.item_number}</span>}
                                    <span className="truncate">{c.description}</span>
                                  </div>
                                  {c.default_price && <span className="ml-auto text-xs text-bgray-400 shrink-0">${c.default_price}</span>}
                                </button>
                              ))}
                            {catalogItems.filter(c =>
                              (c.item_number || "").toLowerCase().includes(item.item_number.toLowerCase()) ||
                              c.description.toLowerCase().includes(item.item_number.toLowerCase())
                            ).length === 0 && (
                              <p className="px-3 py-2 text-xs text-bgray-400">No matches — new item will be saved to catalog</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs text-bgray-500 mb-1">Qty</label>
                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={e => updateItem(idx, "quantity", e.target.value)}
                        onWheel={e => e.target.blur()}
                        className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary"
                      />
                    </div>
                  </div>

                  {/* Description — full width textarea with catalog search dropdown */}
                  <div className="relative">
                    <label className="block text-xs text-bgray-500 mb-1">Description</label>
                    <textarea
                      rows={4}
                      value={item.description}
                      onChange={e => {
                        updateItem(idx, "description", e.target.value);
                        setShowDescCatalogDropdown(idx);
                      }}
                      onFocus={() => setShowDescCatalogDropdown(idx)}
                      onBlur={() => setTimeout(() => setShowDescCatalogDropdown(null), 150)}
                      placeholder="Product / service description"
                      className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400 resize-y"
                    />
                    {showDescCatalogDropdown === idx && item.description.trim().length >= 2 && !item.catalog_item_id && (
                      <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white dark:bg-darkblack-500 border border-bgray-200 dark:border-darkblack-400 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                        {catalogItems
                          .filter(c => c.description.toLowerCase().includes(item.description.trim().toLowerCase()))
                          .slice(0, 8)
                          .map(c => (
                            <button
                              key={c.id}
                              onMouseDown={() => selectCatalogItem(idx, c)}
                              className="w-full text-left px-3 py-2 hover:bg-bgray-50 dark:hover:bg-darkblack-400 text-sm flex items-center gap-2"
                            >
                              {c.picture_url && <img src={c.picture_url} alt="" className="w-6 h-6 rounded object-cover shrink-0" />}
                              <div className="flex-1 min-w-0">
                                {c.item_number && <span className="font-mono text-xs text-bgray-500 mr-2">{c.item_number}</span>}
                                <span className="truncate">{c.description}</span>
                              </div>
                              {c.default_price && <span className="ml-auto text-xs text-bgray-400 shrink-0">${c.default_price}</span>}
                            </button>
                          ))}
                        {catalogItems.filter(c => c.description.toLowerCase().includes(item.description.trim().toLowerCase())).length === 0 && (
                          <p className="px-3 py-2 text-xs text-bgray-400">No matches — new item will be saved to catalog</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Price + MOQ row */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-bgray-500 mb-1">Price ({currency})</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.price}
                        onChange={e => updateItem(idx, "price", e.target.value)}
                        onWheel={e => e.target.blur()}
                        placeholder="0.00"
                        className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
                      />
                    </div>
                    {documentType === "quotation" && (
                      <div>
                        <label className="block text-xs text-bgray-500 mb-1">MOQ</label>
                        <input
                          type="number"
                          min="1"
                          value={item.moq || ""}
                          onChange={e => updateItem(idx, "moq", e.target.value)}
                          onWheel={e => e.target.blur()}
                          placeholder="e.g. 50"
                          className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
                        />
                      </div>
                    )}
                  </div>

                  {/* Options (packaging/box/color/logo): catalog choices toggle on/off, ad-hoc ones can be added inline */}
                  {(() => {
                    const availIds = new Set((item.availableOptions || []).map(o => o.id));
                    const adHoc = (item.selectedOptions || []).filter(s => !availIds.has(s.catalog_item_option_id));
                    return (
                      <div className="bg-bgray-50 dark:bg-darkblack-500 rounded-lg p-3">
                        <div className="flex items-center justify-between mb-2">
                          <label className="block text-xs font-semibold text-bgray-500 uppercase tracking-wide">Options</label>
                          <label className="flex items-center gap-1.5 text-xs text-bgray-500 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={!!item.all_inclusive}
                              onChange={e => updateItem(idx, "all_inclusive", e.target.checked)}
                            />
                            Todo incluido (extras don't add to price)
                          </label>
                        </div>
                        <div className="flex flex-wrap gap-1.5 items-center">
                          {(item.availableOptions || []).map(o => {
                            const isSelected = (item.selectedOptions || []).some(s => (s.catalog_item_option_id || s.id) === o.id);
                            return (
                              <button
                                type="button"
                                key={o.id}
                                onClick={() => toggleItemOption(idx, o)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs border transition ${
                                  isSelected
                                    ? "bg-primary text-white border-primary"
                                    : "bg-white dark:bg-darkblack-600 text-bgray-600 dark:text-bgray-300 border-bgray-300 dark:border-darkblack-400 hover:border-primary"
                                }`}
                              >
                                <span className="uppercase text-[10px] opacity-70 mr-1">{o.option_type}</span>
                                {o.label}
                                {!item.all_inclusive && o.extra_price > 0 && ` (+$${Number(o.extra_price).toFixed(2)})`}
                              </button>
                            );
                          })}
                          {adHoc.map(o => (
                            <span key={o.tempOptId || o.id} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1.5 rounded-lg text-xs bg-primary text-white border border-primary">
                              <span><span className="uppercase text-[10px] opacity-70 mr-1">{o.option_type}</span>{o.label}{!item.all_inclusive && o.extra_price > 0 && ` (+$${Number(o.extra_price).toFixed(2)})`}</span>
                              <button type="button" onClick={() => removeSelectedOption(idx, o.catalog_item_option_id || o.id || o.tempOptId)} className="p-0.5 rounded hover:bg-white/20">
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" /></svg>
                              </button>
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => updateItem(idx, "addingOption", !item.addingOption)}
                            className="px-2.5 py-1.5 rounded-lg text-xs border border-dashed border-primary/50 text-primary hover:bg-primary/5 font-semibold transition"
                          >
                            + Add option
                          </button>
                        </div>
                        {item.addingOption && (
                          <div className="mt-2 p-2.5 rounded-lg bg-primary/5 border border-primary/20">
                            <div className="flex flex-wrap gap-2 items-center">
                              <select
                                value={item.draftType}
                                onChange={e => updateItem(idx, "draftType", e.target.value)}
                                className="px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                              >
                                <option value="packaging">Packaging</option>
                                <option value="box_type">Box type</option>
                                <option value="color">Color</option>
                                <option value="logo">Logo</option>
                                <option value="other">Other</option>
                              </select>
                              <input
                                type="text"
                                value={item.draftLabel}
                                onChange={e => updateItem(idx, "draftLabel", e.target.value)}
                                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addItemOption(idx); } }}
                                placeholder="e.g. Reinforced export box"
                                className="flex-1 min-w-[160px] px-2.5 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                              />
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.draftPrice}
                                onChange={e => updateItem(idx, "draftPrice", e.target.value)}
                                onWheel={e => e.target.blur()}
                                placeholder="+ price"
                                className="w-24 px-2.5 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={() => addItemOption(idx)}
                                disabled={!(item.draftLabel || "").trim()}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-50 transition"
                              >
                                Add
                              </button>
                            </div>
                            <label className={`flex items-center gap-1.5 mt-2 text-[11px] ${item.catalog_item_id ? "text-bgray-600 cursor-pointer" : "text-bgray-400"}`}>
                              <input
                                type="checkbox"
                                disabled={!item.catalog_item_id}
                                checked={!!item.saveToCatalog && !!item.catalog_item_id}
                                onChange={e => updateItem(idx, "saveToCatalog", e.target.checked)}
                              />
                              {item.catalog_item_id
                                ? "Save to this product's catalog (reusable in future quotes)"
                                : "Pick a catalog product to save options for reuse — this one applies to this quote only"}
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Price Tiers — quotations only, editable per item, saved with this quotation */}
                  {documentType === "quotation" && (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="block text-xs text-bgray-500">Price Tiers by Quantity (Optional)</label>
                        <button
                          type="button"
                          onClick={() => addItemTier(idx)}
                          className="text-xs text-primary hover:underline font-medium"
                        >
                          + Add tier
                        </button>
                      </div>
                      {(item.priceTiers || []).length > 0 && (
                        <div className="space-y-2">
                          {item.priceTiers.map((tier, tIdx) => (
                            <div key={tier.tempId} className="flex flex-wrap items-center gap-2 bg-bgray-50 dark:bg-darkblack-500 border border-bgray-200 dark:border-darkblack-400 rounded-lg p-2">
                              {!tier.isRange ? (
                                <input
                                  type="number"
                                  min="1"
                                  placeholder="Qty"
                                  value={tier.min_qty}
                                  onChange={e => updateItemTier(idx, tIdx, "min_qty", e.target.value)}
                                  onWheel={e => e.target.blur()}
                                  className="w-20 px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                                />
                              ) : (
                                <>
                                  <input
                                    type="number"
                                    min="1"
                                    placeholder="Min qty"
                                    value={tier.min_qty}
                                    onChange={e => updateItemTier(idx, tIdx, "min_qty", e.target.value)}
                                    onWheel={e => e.target.blur()}
                                    className="w-20 px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                                  />
                                  <span className="text-bgray-400 text-xs shrink-0">–</span>
                                  <input
                                    type="number"
                                    min="1"
                                    placeholder="Max (∞)"
                                    value={tier.max_qty}
                                    onChange={e => updateItemTier(idx, tIdx, "max_qty", e.target.value)}
                                    onWheel={e => e.target.blur()}
                                    className="w-20 px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                                  />
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleItemTierRange(idx, tIdx)}
                                className="text-[10px] text-bgray-400 hover:text-primary underline shrink-0"
                              >
                                {tier.isRange ? "use exact qty" : "use range"}
                              </button>
                              <span className="text-bgray-400 text-xs shrink-0">@</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                placeholder="Client price"
                                value={tier.price}
                                onChange={e => updateItemTier(idx, tIdx, "price", e.target.value)}
                                onWheel={e => e.target.blur()}
                                title={`Client price (${currency})`}
                                className="w-24 px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                              />
                              <span className="text-bgray-400 text-xs shrink-0">{currency}</span>
                              {type === "product" && (
                                <>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder="Supplier cost"
                                    value={tier.supplier_price}
                                    onChange={e => updateItemTier(idx, tIdx, "supplier_price", e.target.value)}
                                    onWheel={e => e.target.blur()}
                                    title="Supplier cost — internal only, never shown in PDF"
                                    className="w-24 px-2 py-1.5 border border-amber-200 dark:border-amber-700/50 rounded text-xs bg-amber-50 dark:bg-amber-900/10 text-darkblack-700 dark:text-white"
                                  />
                                  <span className="text-amber-600 text-[10px] shrink-0">Internal</span>
                                </>
                              )}
                              <input
                                type="text"
                                placeholder="Notes (optional)"
                                value={tier.notes}
                                onChange={e => updateItemTier(idx, tIdx, "notes", e.target.value)}
                                className="flex-1 min-w-[100px] px-2 py-1.5 border border-bgray-300 dark:border-darkblack-400 rounded text-xs bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={() => removeItemTier(idx, tIdx)}
                                className="text-bgray-400 hover:text-red-500 shrink-0"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Supplier Cost — internal only, never shown in PDF */}
                  {type === "product" && (() => {
                    const supplierCurr = item.supplier_currency || "";
                    const isFx = supplierCurr && supplierCurr !== currency;
                    const rate = itemExchangeRate(item);
                    const supplierPriceRaw = parseFloat(item.supplier_price) || 0;
                    const supplierPriceInDocCurrency = isFx && rate > 0
                      ? supplierPriceRaw / rate
                      : supplierPriceRaw;
                    return (
                      <div>
                        <label className="block text-xs text-bgray-500 mb-1 flex items-center gap-1 flex-wrap">
                          Supplier Cost
                          {/* Currency picker */}
                          <select
                            value={supplierCurr || currency}
                            onChange={e => updateItem(idx, "supplier_currency", e.target.value === currency ? "" : e.target.value)}
                            className="px-1.5 py-0.5 border border-amber-200 rounded text-xs bg-amber-50 dark:bg-amber-900/10 text-darkblack-700 dark:text-white focus:ring-1 focus:ring-amber-400 cursor-pointer"
                          >
                            {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-amber-100 text-amber-700 text-xs rounded-full font-medium">
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 4.411m0 0L21 21" />
                            </svg>
                            Internal
                          </span>
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.supplier_price}
                            onChange={e => updateItem(idx, "supplier_price", e.target.value)}
                            onWheel={e => e.target.blur()}
                            placeholder="0.00"
                            className="flex-1 min-w-0 px-3 py-2 border border-amber-200 dark:border-amber-700/50 rounded-lg text-sm bg-amber-50 dark:bg-amber-900/10 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-amber-400 placeholder-bgray-400"
                          />
                          {isFx && (
                            <input
                              type="number"
                              min="0"
                              step="0.0001"
                              value={item.supplier_exchange_rate}
                              onChange={e => updateItem(idx, "supplier_exchange_rate", e.target.value)}
                              onWheel={e => e.target.blur()}
                              placeholder={`1 ${currency} = ?`}
                              title={`Exchange rate for this item's ${supplierCurr} cost — 1 ${currency} = X ${supplierCurr}`}
                              className="w-28 shrink-0 px-2 py-2 border border-amber-200 dark:border-amber-700/50 rounded-lg text-sm bg-amber-50 dark:bg-amber-900/10 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-amber-400 placeholder-bgray-400"
                            />
                          )}
                        </div>
                        {/* Converted cost display */}
                        {isFx && supplierPriceRaw > 0 && (
                          rate > 0 ? (
                            <p className="text-xs text-bgray-400 mt-1">
                              = {currency} {supplierPriceInDocCurrency.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                          ) : (
                            <p className="text-xs text-red-500 mt-1">
                              Falta el tipo de cambio — este costo NO se está convirtiendo a {currency}
                            </p>
                          )
                        )}
                      </div>
                    );
                  })()}

                  {/* Subtotal + margin display */}
                  {(() => {
                    const supplierCurr = item.supplier_currency || "";
                    const isFx = type === "product" && supplierCurr && supplierCurr !== currency;
                    const rate = itemExchangeRate(item);
                    const supplierPriceRaw = parseFloat(item.supplier_price) || 0;
                    const supplierPriceInDocCurrency = isFx && rate > 0
                      ? supplierPriceRaw / rate
                      : supplierPriceRaw;
                    const qty = parseInt(item.quantity) || 1;
                    const optExtraSub = item.all_inclusive ? 0 : (item.selectedOptions || []).reduce((sm, o) => sm + (parseFloat(o.extra_price) || 0), 0);
                    const clientTotal = ((parseFloat(item.price) || 0) + optExtraSub) * qty;
                    const supplierTotal = supplierPriceInDocCurrency * qty;
                    const marginAmt = clientTotal - supplierTotal;
                    const marginPct = clientTotal > 0 ? (marginAmt / clientTotal * 100) : 0;
                    const marginColor = marginPct >= 20 ? "text-green-600" : marginPct >= 10 ? "text-amber-600" : "text-red-500";
                    const showMargin = type === "product" && supplierPriceRaw > 0 && item.price &&
                      (!isFx || (isFx && rate > 0));
                    return (
                      <div className={`flex flex-col justify-end gap-0.5 ${type === "product" ? "" : "col-span-1"}`}>
                        <p className="text-sm font-semibold text-darkblack-700 dark:text-white">
                          Subtotal: <span className="text-primary">{currency} {clientTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
                        </p>
                        {showMargin && (
                          <>
                            <p className="text-xs text-bgray-500 dark:text-bgray-400">
                              Cost: {currency} {supplierTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                            </p>
                            <p className={`text-xs font-medium ${marginColor}`}>
                              Margin: {currency} {marginAmt.toLocaleString("en-US", { minimumFractionDigits: 2 })} ({marginPct.toFixed(1)}%)
                            </p>
                          </>
                        )}
                      </div>
                    );
                  })()}

                  {/* Supplier — product only, hidden badge */}
                  {type === "product" && (
                    <div className="col-span-2">
                      <label className="block text-xs text-bgray-500 mb-1 flex items-center gap-1">
                        Supplier
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-amber-100 text-amber-700 text-xs rounded-full font-medium">
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 4.411m0 0L21 21" />
                          </svg>
                          Hidden from client
                        </span>
                      </label>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          {(() => {
                            const selectedName = item.supplier_id ? suppliers.find(s => s.id === item.supplier_id)?.name ?? "" : "";
                            const inputVal = showSupplierDropdown === idx
                              ? (supplierSearches[item.tempId] ?? selectedName)
                              : selectedName;
                            const filterText = showSupplierDropdown === idx ? (supplierSearches[item.tempId] ?? "") : "";
                            const filtered = suppliers.filter(s => s.name.toLowerCase().includes(filterText.toLowerCase()));
                            return (
                              <>
                                <input
                                  type="text"
                                  value={inputVal}
                                  onChange={e => {
                                    setSupplierSearches(p => ({ ...p, [item.tempId]: e.target.value }));
                                    updateItem(idx, "supplier_id", null);
                                    setShowSupplierDropdown(idx);
                                  }}
                                  onFocus={() => {
                                    setSupplierSearches(p => ({ ...p, [item.tempId]: selectedName }));
                                    setShowSupplierDropdown(idx);
                                  }}
                                  onBlur={() => setTimeout(() => setShowSupplierDropdown(null), 150)}
                                  placeholder="Search supplier..."
                                  className="w-full px-3 py-2 pr-7 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
                                />
                                {item.supplier_id ? (
                                  <button
                                    type="button"
                                    onMouseDown={() => { updateItem(idx, "supplier_id", null); setSupplierSearches(p => ({ ...p, [item.tempId]: "" })); }}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-bgray-400 hover:text-red-500 transition"
                                  >
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                  </button>
                                ) : (
                                  <svg className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-bgray-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                  </svg>
                                )}
                                {showSupplierDropdown === idx && (
                                  <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white dark:bg-darkblack-500 border border-bgray-200 dark:border-darkblack-400 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                    {filtered.map(s => (
                                      <button
                                        key={s.id}
                                        onMouseDown={() => {
                                          updateItem(idx, "supplier_id", s.id);
                                          setSupplierSearches(p => ({ ...p, [item.tempId]: s.name }));
                                          setShowSupplierDropdown(null);
                                          fetchSupplierProducts(s.id);
                                        }}
                                        className={`w-full text-left px-3 py-2 text-sm hover:bg-bgray-50 dark:hover:bg-darkblack-400 transition ${
                                          item.supplier_id === s.id ? "font-semibold text-primary" : "text-darkblack-700 dark:text-white"
                                        }`}
                                      >
                                        {s.name}
                                      </button>
                                    ))}
                                    {filtered.length === 0 && (
                                      <p className="px-3 py-2 text-xs text-bgray-400">No suppliers found</p>
                                    )}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                        <button
                          onClick={() => openSupplierModal(idx)}
                          className="px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm text-bgray-600 dark:text-bgray-300 hover:bg-bgray-100 dark:hover:bg-darkblack-500 transition whitespace-nowrap"
                        >
                          + New
                        </button>
                      </div>

                      {/* Supplier product picker */}
                      {item.supplier_id && (() => {
                        const prods = supplierProductsCache[item.supplier_id];
                        if (!prods || prods.length === 0) return null;
                        return (
                          <div className="relative mt-1.5">
                            <button
                              type="button"
                              onClick={() => setShowProductPicker(showProductPicker === idx ? null : idx)}
                              className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-medium transition"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                              </svg>
                              Pick from {prods.length} product{prods.length !== 1 ? "s" : ""} in this supplier's catalog
                            </button>
                            {showProductPicker === idx && (
                              <div className="absolute z-30 top-full left-0 mt-1 bg-white dark:bg-darkblack-500 border border-bgray-200 dark:border-darkblack-400 rounded-xl shadow-xl w-80 max-h-64 overflow-y-auto">
                                {prods.map(p => (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onMouseDown={() => {
                                      setItems(prev => prev.map((it, i) => i === idx ? {
                                        ...it,
                                        item_number: p.item_number || it.item_number,
                                        description: p.name,
                                        supplier_price: p.price?.toString() || it.supplier_price,
                                        supplier_currency: p.currency && p.currency !== currency ? p.currency : it.supplier_currency,
                                        moq: p.min_order_qty?.toString() || it.moq,
                                        picture_url: p.picture_url || it.picture_url,
                                        picturePreview: p.picture_url || it.picturePreview,
                                        catalog_item_id: p.catalog_item_id || it.catalog_item_id,
                                      } : it));
                                      setShowProductPicker(null);
                                    }}
                                    className="w-full text-left px-3 py-2.5 hover:bg-bgray-50 dark:hover:bg-darkblack-400 transition border-b border-bgray-100 dark:border-darkblack-400 last:border-0"
                                  >
                                    <div className="flex items-start gap-2">
                                      {p.picture_url && <img src={p.picture_url} alt="" className="w-8 h-8 rounded object-cover shrink-0 mt-0.5" />}
                                      <div className="min-w-0">
                                        {p.item_number && (
                                          <p className="text-xs font-mono text-bgray-400 mb-0.5">{p.item_number}</p>
                                        )}
                                        <div className="text-sm font-medium text-darkblack-700 dark:text-white line-clamp-2">{p.name}</div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-3 mt-0.5">
                                      {p.price != null && (
                                        <span className="text-xs text-amber-600 font-medium">{p.currency} {Number(p.price).toLocaleString()}</span>
                                      )}
                                      {p.min_order_qty && (
                                        <span className="text-xs text-bgray-400">MOQ: {p.min_order_qty}</span>
                                      )}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
              )}
            </div>
          ))}
        </div>

        {/* Add item at the bottom — saves scrolling back up */}
        <button
          onClick={addItem}
          className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 border-2 border-dashed border-bgray-300 dark:border-darkblack-400 rounded-xl text-sm font-semibold text-bgray-500 dark:text-bgray-400 hover:border-primary hover:text-primary transition"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Item
        </button>
      </div>

      {/* Notes */}
      <div>
        <label className="block text-xs font-semibold text-bgray-600 dark:text-bgray-300 mb-1.5 uppercase tracking-wide">Notes / Terms</label>
        <textarea
          value={notes}
          onChange={e => setNotes(e.target.value)}
          rows={3}
          placeholder="Additional notes, terms, or conditions..."
          className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400 resize-none"
        />
      </div>

      {/* Internal Notes — never printed on the client-facing PDF */}
      <div>
        <label className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1.5 uppercase tracking-wide">
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
          Internal Notes (not visible to client)
        </label>
        <textarea
          value={internalNotes}
          onChange={e => setInternalNotes(e.target.value)}
          rows={3}
          placeholder="Team-only notes — pricing context, negotiation history, reminders..."
          className="w-full px-3 py-2 border border-amber-200 dark:border-amber-900/50 rounded-lg text-sm bg-amber-50/50 dark:bg-amber-900/10 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-amber-400 placeholder-amber-700/40 dark:placeholder-amber-400/30 resize-none"
        />
      </div>

      {/* Commission */}
      <div className="border border-bgray-200 dark:border-darkblack-400 rounded-xl p-4 bg-bgray-50 dark:bg-darkblack-500">
        <div className="flex items-center justify-between mb-3">
          <label className="text-xs font-semibold text-bgray-600 dark:text-bgray-300 uppercase tracking-wide">Commission</label>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <span className="text-xs text-bgray-500 dark:text-bgray-400">Show in invoice</span>
            <div
              onClick={() => setShowCommission(v => !v)}
              className={`relative w-9 h-5 rounded-full transition-colors ${showCommission ? "bg-primary" : "bg-bgray-300 dark:bg-darkblack-400"}`}
            >
              <div className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${showCommission ? "translate-x-4" : "translate-x-0"}`} />
            </div>
          </label>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 flex-1 max-w-[180px]">
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={commissionPct}
              onChange={e => setCommissionPct(e.target.value)}
              onWheel={e => e.target.blur()}
              placeholder="0"
              className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary"
            />
            <span className="text-sm font-semibold text-bgray-600 dark:text-bgray-300">%</span>
          </div>
          {commissionPct > 0 && (
            <div className="text-sm text-bgray-600 dark:text-bgray-300">
              = <span className="font-semibold text-darkblack-700 dark:text-white">
                {currency} {commissionAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Discount */}
      <div className="border border-bgray-200 dark:border-darkblack-400 rounded-xl p-4 bg-bgray-50 dark:bg-darkblack-500">
        <div className="flex items-center justify-between mb-3">
          <label className="text-xs font-semibold text-bgray-600 dark:text-bgray-300 uppercase tracking-wide">Discount</label>
          <div className="flex items-center rounded-lg border border-bgray-300 dark:border-darkblack-400 overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setDiscountType("percentage")}
              className={`px-2.5 py-1 font-semibold transition ${discountType === "percentage" ? "bg-primary text-white" : "bg-white dark:bg-darkblack-600 text-bgray-500 dark:text-bgray-300"}`}
            >
              %
            </button>
            <button
              type="button"
              onClick={() => setDiscountType("fixed")}
              className={`px-2.5 py-1 font-semibold transition ${discountType === "fixed" ? "bg-primary text-white" : "bg-white dark:bg-darkblack-600 text-bgray-500 dark:text-bgray-300"}`}
            >
              {currency}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 flex-1 max-w-[180px]">
            <input
              type="number"
              min="0"
              max={discountType === "percentage" ? 100 : undefined}
              step={discountType === "percentage" ? "0.5" : "0.01"}
              value={discountValue}
              onChange={e => setDiscountValue(e.target.value)}
              onWheel={e => e.target.blur()}
              placeholder="0"
              className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary"
            />
            <span className="text-sm font-semibold text-bgray-600 dark:text-bgray-300">{discountType === "percentage" ? "%" : currency}</span>
          </div>
          {discountAmount > 0 && (
            <div className="text-sm text-bgray-600 dark:text-bgray-300">
              = <span className="font-semibold text-red-500">
                -{currency} {discountAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Supplier Costs — internal only, readable card */}
      {type === "product" && totalCostAmount > 0 && (
        <div className="bg-white dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-bold text-darkblack-700 dark:text-white flex items-center gap-1.5">
              🏭 Supplier Costs
              <span className="text-[10px] font-medium text-amber-600 bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 rounded-full">Internal</span>
            </h4>
            <span className="text-base font-bold text-darkblack-700 dark:text-white">
              {currency} {totalCostAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </span>
          </div>
          {costBySupplier.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-bgray-100 dark:border-darkblack-500">
              {costBySupplier.map(s => (
                <div key={s.supplierId} className="flex items-center justify-between gap-3">
                  <span className="text-sm text-bgray-600 dark:text-bgray-300 truncate">{s.name}</span>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-sm font-semibold text-darkblack-700 dark:text-white">
                      {currency} {s.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                    </span>
                    {savedQuotation && s.supplierId !== "__none__" && (
                      <button
                        onClick={() => goToSupplierPayment(s.supplierId)}
                        disabled={payingSupplierId === s.supplierId}
                        className="flex items-center gap-1 text-xs text-primary hover:underline font-medium disabled:opacity-50 whitespace-nowrap"
                      >
                        {payingSupplierId === s.supplierId ? "Opening..." : "💳 Register Payment"}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {totalMarginAmount > 0 && (
            <p className={`text-xs font-semibold mt-3 pt-3 border-t border-bgray-100 dark:border-darkblack-500 ${marginColor}`}>
              Margin: {currency} {totalMarginAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })} ({totalMarginPct.toFixed(1)}%)
            </p>
          )}
        </div>
      )}

      {/* Total */}
      <div className="flex justify-end">
        <div className="bg-darkblack-700 dark:bg-darkblack-400 rounded-xl px-6 py-4 text-right">
          {(commissionPct > 0 || discountAmount > 0) && (
            <p className="text-xs text-bgray-400 mb-1">
              Subtotal: {currency} {totalAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {commissionPct > 0 && <>{" · "}Commission ({commissionPct}%): {currency} {commissionAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>}
              {discountAmount > 0 && <>{" · "}Discount ({discountType === "percentage" ? `${discountValue}%` : `${currency} ${parseFloat(discountValue).toLocaleString("en-US")}`}): -{currency} {discountAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>}
            </p>
          )}
          <p className="text-xs text-bgray-300 uppercase tracking-wider mb-1">Total Amount</p>
          <p className="text-2xl font-bold text-white">
            {currency} {grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </p>
        </div>
      </div>

      {/* Client Payments — proforma/invoice only */}
      {savedQuotation && (documentType === "proforma" || documentType === "invoice") && (
        <QuotationPaymentsSection
          quotationId={savedQuotation.id}
          trackId={savedQuotation.track_id || trackId}
          currency={currency}
          grandTotal={grandTotal}
          payments={payments}
          setPayments={setPayments}
        />
      )}

      {/* Activity & Comments — auto-logged changes (created, promoted, price
          updates) plus team comments, tagged to this quotation and also
          visible in the project's full Conversation tab */}
      {savedQuotation && trackId && (
        <div className="border border-bgray-200 dark:border-darkblack-400 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-bgray-100 dark:border-darkblack-400 bg-bgray-50 dark:bg-darkblack-500">
            <p className="text-xs font-semibold text-bgray-600 dark:text-bgray-300 uppercase tracking-wide">💬 Activity & Comments</p>
          </div>
          <div className="h-96">
            <ConversationTab trackId={trackId} quotationId={savedQuotation.id} compact />
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {previewImage && (
        <div
          className="fixed inset-0 bg-black/90 flex items-center justify-center z-[200] p-4"
          onClick={() => setPreviewImage(null)}
        >
          <button
            className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full transition"
            onClick={() => setPreviewImage(null)}
          >
            <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <img
            src={previewImage}
            alt="Preview"
            className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
            onClick={e => e.stopPropagation()}
          />
        </div>
      )}

      {/* New Supplier Modal */}
      {showAIImporter && (
        <AIQuotationImporter
          currency={currency}
          suppliers={suppliers}
          supabase={supabase}
          onSupplierCreated={(newSup) => setSuppliers(prev => [...prev, newSup])}
          onImport={handleAIImport}
          onClose={() => setShowAIImporter(false)}
        />
      )}

      {showQuoteImporter && (
        <QuotationItemImporter
          currentQuotationId={savedQuotation?.id || quotationId}
          onImport={handleQuoteImport}
          onClose={() => setShowQuoteImporter(false)}
        />
      )}

      {showMove && savedQuotation && (
        <MoveToProjectModal
          quotationId={savedQuotation.id}
          onClose={() => setShowMove(false)}
          onDone={() => { setShowMove(false); if (onMoved) onMoved(); else onClose?.(); }}
        />
      )}

      {showSplit && savedQuotation && (
        <SplitInvoiceModal
          quotationId={savedQuotation.id}
          onClose={() => setShowSplit(false)}
          onDone={(r) => {
            setShowSplit(false);
            if (onSplit) onSplit(r.created); else loadInitialData();
          }}
        />
      )}

      {showSupplierScanner && (
        <AIClientScanner
          onFill={(data) => {
            setNewSupplier(prev => ({
              ...prev,
              name: data.company_name || prev.name,
              sales_person: data.contact_person || prev.sales_person,
              email: data.email || prev.email,
              wechat_or_whatsapp: data.phone || prev.wechat_or_whatsapp,
              website: data.website || prev.website,
              address: [data.address, data.country].filter(Boolean).join(", ") || prev.address,
            }));
            setShowSupplierScanner(false);
          }}
          onClose={() => setShowSupplierScanner(false)}
        />
      )}

      {showSupplierModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100]">
          <div className="bg-white dark:bg-darkblack-600 rounded-2xl shadow-2xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-bold text-darkblack-700 dark:text-white">New Supplier</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowSupplierScanner(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-bgray-200 text-darkblack-700 rounded-lg text-xs font-medium hover:border-primary hover:text-primary transition"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                  Scan with AI
                </button>
                <button onClick={() => setShowSupplierModal(false)} className="text-bgray-400 hover:text-bgray-600 transition">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="space-y-3">
              {[
                { field: "name", label: "Company Name *", placeholder: "Supplier Co. Ltd" },
                { field: "address", label: "Address", placeholder: "City, Country" },
                { field: "email", label: "Email", placeholder: "contact@supplier.com" },
                { field: "sales_person", label: "Sales Person", placeholder: "Full name" },
                { field: "wechat_or_whatsapp", label: "WeChat / WhatsApp", placeholder: "+86 123 456 7890" },
                { field: "website", label: "Website", placeholder: "www.supplier.com" },
              ].map(({ field, label, placeholder }) => (
                <div key={field}>
                  <label className="block text-xs text-bgray-500 mb-1">{label}</label>
                  <input
                    type="text"
                    value={newSupplier[field]}
                    onChange={e => setNewSupplier(p => ({ ...p, [field]: e.target.value }))}
                    placeholder={placeholder}
                    className="w-full px-3 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm bg-white dark:bg-darkblack-600 text-darkblack-700 dark:text-white focus:ring-2 focus:ring-primary placeholder-bgray-400"
                  />
                </div>
              ))}
            </div>
            <div className="flex gap-3 mt-5">
              <button
                onClick={() => setShowSupplierModal(false)}
                className="flex-1 py-2 border border-bgray-300 dark:border-darkblack-400 rounded-lg text-sm text-bgray-600 dark:text-bgray-300 hover:bg-bgray-50 dark:hover:bg-darkblack-500 transition"
              >
                Cancel
              </button>
              <button
                onClick={saveNewSupplier}
                disabled={!newSupplier.name.trim() || busy}
                className="flex-1 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition"
              >
                {busy ? "Saving..." : "Save Supplier"}
              </button>
            </div>
          </div>
        </div>
      )}

      <CatalogPickerModal
        open={catalogModalIdx !== null}
        onClose={() => setCatalogModalIdx(null)}
        catalogItems={catalogItems}
        suppliers={suppliers}
        onSelect={catItem => selectCatalogItem(catalogModalIdx, catItem)}
      />
    </div>
  );
}
