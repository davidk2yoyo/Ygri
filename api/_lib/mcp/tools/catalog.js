import { fuzzySearch } from "../../ai/textMatch.js";
import { ToolError, must, patchFrom, clampLimit, isUuid, round2, S } from "../helpers.js";
import { resolveOrCreateCatalogItem } from "../../../../src/lib/catalogItems.js";

// Catalog (toolset "catalog"): the company's product master (catalog_items) that quotation lines
// link to. Mirrors src/pages/ItemsPage.jsx (catalog tab, product modal: options + price history via
// v_catalog_item_price_history) and src/lib/catalogItems.js (dedup by item_number / description —
// the single choke point that keeps one catalog row per product). Merged duplicates are inactive
// rows with merged_into_id pointing at the surviving item.

const OPTION_TYPES = ["packaging", "box_type", "color", "logo", "other"];

async function loadItem(supabase, { catalog_item_id, item_number }) {
  let item = null;
  if (catalog_item_id) {
    if (!isUuid(catalog_item_id)) throw new ToolError("catalog_item_id must be an id from search_catalog.");
    item = must(await supabase.from("catalog_items").select("*").eq("id", catalog_item_id).maybeSingle(), "load catalog item");
  } else if (item_number?.trim()) {
    item = must(await supabase.from("catalog_items").select("*").ilike("item_number", item_number.trim()).eq("is_active", true).limit(1).maybeSingle(), "load catalog item");
  } else {
    throw new ToolError("Pass catalog_item_id or item_number (use search_catalog to find it).");
  }
  if (!item) throw new ToolError("Catalog item not found. Use search_catalog.");
  if (!item.is_active && item.merged_into_id) {
    const target = must(await supabase.from("catalog_items").select("*").eq("id", item.merged_into_id).maybeSingle(), "load merged item");
    if (target) return { ...target, _merged_from: item.id };
  }
  return item;
}

export const tools = [
  {
    name: "search_catalog",
    toolset: "catalog",
    access: "read",
    title: "Buscar en el catálogo",
    description:
      "Search the product catalog (active items only) by item number / SKU or description (accent and typo tolerant). Returns catalog_item_id, item number, description, default price and how many quotation lines used it. Call get_catalog_item for options, price history and suppliers.",
    inputSchema: S.obj({ query: S.str("Item number or words of the description"), limit: S.limit(15, 50) }, ["query"]),
    handler: async ({ query, limit }, { supabase }) => {
      const cap = clampLimit(limit, 15, 50);
      const rows = must(await supabase.from("catalog_items").select("id, item_number, description, picture_url, default_price, quotation_items(id)").eq("is_active", true).limit(5000), "search catalog") || [];
      const q = query.trim().toLowerCase();
      const exactNum = rows.filter((r) => (r.item_number || "").trim().toLowerCase() === q);
      const numLike = rows.filter((r) => (r.item_number || "").toLowerCase().includes(q));
      const byDesc = fuzzySearch(query, rows, { key: "description", limit: cap });
      const seen = new Set();
      const out = [...exactNum, ...numLike, ...byDesc].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true))).slice(0, cap);
      return {
        count: out.length,
        items: out.map((r) => ({ catalog_item_id: r.id, item_number: r.item_number || null, description: r.description, default_price: r.default_price != null ? Number(r.default_price) : null, times_used: (r.quotation_items || []).length, picture_url: r.picture_url || null })),
      };
    },
  },
  {
    name: "get_catalog_item",
    toolset: "catalog",
    access: "read",
    title: "Detalle de producto del catálogo",
    description:
      "One catalog product: fields, options (packaging/box/color/logo extras with extra price), price history (client price, supplier price, currency, document number/type and date of each time it was quoted or invoiced), the suppliers that supplied it with their latest supplier price/currency/MOQ, and the latest quantity price tiers. Use this before quoting a product to reuse past prices. Pass catalog_item_id or item_number.",
    inputSchema: S.obj({ catalog_item_id: S.str("Catalog item id"), item_number: S.str("Exact item number / SKU"), history_limit: S.limit(20, 100) }),
    handler: async (args, { supabase }) => {
      const item = await loadItem(supabase, args);
      const [options, history, lines] = await Promise.all([
        supabase.from("catalog_item_options").select("id, option_type, label, extra_price, sort_order").eq("catalog_item_id", item.id).order("sort_order"),
        supabase.from("v_catalog_item_price_history").select("*").eq("catalog_item_id", item.id).limit(clampLimit(args.history_limit, 20, 100)),
        supabase.from("quotation_items").select("id, supplier_id, supplier_price, supplier_currency, moq, quotation_id, created_at, suppliers(name)").eq("catalog_item_id", item.id).order("created_at", { ascending: false }).limit(200),
      ]);
      const bySupplier = new Map();
      for (const l of lines.data || []) {
        if (!l.supplier_id || bySupplier.has(l.supplier_id)) continue;
        bySupplier.set(l.supplier_id, { supplier_id: l.supplier_id, supplier: l.suppliers?.name || null, latest_supplier_price: l.supplier_price != null ? Number(l.supplier_price) : null, supplier_currency: l.supplier_currency || null, moq: l.moq || null, last_seen: l.created_at });
      }
      const lineIds = (lines.data || []).map((l) => l.id);
      let tiers = [];
      if (lineIds.length) {
        const t = must(await supabase.from("quotation_item_price_tiers").select("quotation_item_id, min_qty, max_qty, price, supplier_price, currency, notes").in("quotation_item_id", lineIds.slice(0, 100)).order("min_qty"), "load price tiers") || [];
        // The newest quotation line that has tiers is the current price ladder.
        const newest = lineIds.find((id) => t.some((x) => x.quotation_item_id === id));
        tiers = t.filter((x) => x.quotation_item_id === newest).map(({ quotation_item_id, ...rest }) => rest);
      }
      return {
        item: {
          catalog_item_id: item.id,
          item_number: item.item_number || null,
          description: item.description,
          default_price: item.default_price != null ? Number(item.default_price) : null,
          picture_url: item.picture_url || null,
          ...(item._merged_from ? { note: `Requested item ${item._merged_from} was merged into this one.` } : {}),
        },
        options: (options.data || []).map((o) => ({ option_id: o.id, option_type: o.option_type, label: o.label, extra_price: Number(o.extra_price) || 0 })),
        price_history: (history.data || []).map((h) => ({ quote_number: h.quote_number, document_type: h.document_type, date: h.quoted_at, currency: h.currency, client_price: h.price != null ? Number(h.price) : null, supplier_price: h.supplier_price != null ? Number(h.supplier_price) : null, quantity: h.quantity })),
        suppliers: [...bySupplier.values()],
        latest_price_tiers: tiers.map((t) => ({ ...t, price: round2(t.price) })),
      };
    },
  },
  {
    name: "create_catalog_item",
    toolset: "catalog",
    access: "write",
    title: "Crear producto en el catálogo",
    description:
      "Add a product to the catalog, deduplicated exactly like a quotation save: if an active item with the same item number exists (or, without item number, the same description) the existing one is returned instead of creating a duplicate (already_existed=true). Returns catalog_item_id to use on quotation lines.",
    inputSchema: S.obj({ item_number: S.str("Item number / SKU / model (strongly recommended)"), description: S.str("Product description"), default_price: S.num("Default client unit price"), picture_url: S.str("Public image URL") }, ["description"]),
    summarize: (a) => `Crear producto ${a.item_number || ""} ${a.description}`,
    handler: async (args, { supabase }) => {
      const description = (args.description || "").trim();
      if (!description) throw new ToolError("description is required.");
      const num = (args.item_number || "").trim();
      let before = null;
      if (num) before = must(await supabase.from("catalog_items").select("id").ilike("item_number", num).eq("is_active", true).limit(1).maybeSingle(), "check existing");
      else before = must(await supabase.from("catalog_items").select("id").is("item_number", null).ilike("description", description).eq("is_active", true).limit(1).maybeSingle(), "check existing");
      const row = before
        ? must(await supabase.from("catalog_items").select("*").eq("id", before.id).single(), "load existing")
        : await resolveOrCreateCatalogItem(supabase, { item_number: num || null, description, picture_url: args.picture_url || null, default_price: args.default_price ?? null });
      return { catalog_item_id: row.id, item_number: row.item_number || null, description: row.description, default_price: row.default_price, already_existed: !!before };
    },
  },
  {
    name: "update_catalog_item",
    toolset: "catalog",
    access: "write",
    title: "Actualizar producto del catálogo",
    description:
      "Edit a catalog product's item number, description, default price or picture. Changing the item number fails if another active product already uses it (item numbers are unique). Does not change existing quotation lines.",
    inputSchema: S.obj({ catalog_item_id: S.str("Catalog item id"), item_number: S.str("New item number"), description: S.str("New description"), default_price: S.num("New default client price"), picture_url: S.str("New public image URL") }, ["catalog_item_id"]),
    summarize: (a) => `Actualizar producto del catálogo ${a.catalog_item_id}`,
    handler: async (args, { supabase }) => {
      const item = await loadItem(supabase, { catalog_item_id: args.catalog_item_id });
      const patch = patchFrom(args, ["item_number", "description", "default_price", "picture_url"]);
      if (patch.description === "" || patch.description === null) throw new ToolError("description cannot be empty.");
      if (patch.item_number === "") patch.item_number = null;
      if (!Object.keys(patch).length) throw new ToolError("No fields to update were provided.");
      const { error } = await supabase.from("catalog_items").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", item.id);
      if (error) {
        if (error.code === "23505") throw new ToolError(`Another active catalog item already has item number "${patch.item_number}". Use search_catalog to find it.`);
        throw new ToolError(`Database error (update catalog item): ${error.message}`);
      }
      return { catalog_item_id: item.id, before: Object.fromEntries(Object.keys(patch).map((k) => [k, item[k] ?? null])), after: patch };
    },
  },
  {
    name: "add_catalog_option",
    toolset: "catalog",
    access: "write",
    title: "Agregar opción a un producto",
    description:
      "Add a selectable option to a catalog product (option_type packaging, box_type, color, logo or other) with an extra unit price (0 if none). Quotation lines can then pick it; its extra price is added to the line unless the line is all-inclusive.",
    inputSchema: S.obj({ catalog_item_id: S.str("Catalog item id"), option_type: S.enum(OPTION_TYPES, "Kind of option"), label: S.str("Option label, e.g. 'Caja individual de color'"), extra_price: S.num("Extra unit price (default 0)") }, ["catalog_item_id", "option_type", "label"]),
    summarize: (a) => `Agregar opción ${a.label} al producto ${a.catalog_item_id}`,
    handler: async (args, { supabase }) => {
      const item = await loadItem(supabase, { catalog_item_id: args.catalog_item_id });
      if (!args.label?.trim()) throw new ToolError("label is required.");
      const existing = must(await supabase.from("catalog_item_options").select("id").eq("catalog_item_id", item.id), "count options") || [];
      const data = must(
        await supabase.from("catalog_item_options").insert({ catalog_item_id: item.id, option_type: args.option_type, label: args.label.trim(), extra_price: parseFloat(args.extra_price) || 0, sort_order: existing.length }).select("id").single(),
        "add option"
      );
      return { option_id: data.id, catalog_item_id: item.id, option_type: args.option_type, label: args.label.trim(), extra_price: parseFloat(args.extra_price) || 0 };
    },
  },
  {
    name: "delete_catalog_option",
    toolset: "catalog",
    access: "sensitive",
    destructive: true,
    title: "Eliminar opción de un producto",
    description: "Remove an option from a catalog product. Quotation lines that already used it keep their copy of the option.",
    inputSchema: S.obj({ option_id: S.str("Option id from get_catalog_item") }, ["option_id"]),
    summarize: (a) => `Eliminar opción de catálogo ${a.option_id}`,
    handler: async ({ option_id }, { supabase }) => {
      const row = must(await supabase.from("catalog_item_options").select("id, label").eq("id", option_id).maybeSingle(), "load option");
      if (!row) throw new ToolError("Option not found.");
      must(await supabase.from("catalog_item_options").delete().eq("id", option_id), "delete option");
      return { deleted: true, option_id, label: row.label };
    },
  },
];
