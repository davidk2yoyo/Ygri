import { fuzzySearch } from "../../ai/textMatch.js";
import { searchSuppliersByText } from "../../ai/context/supplierContext.js";
import { ToolError, must, patchFrom, clampLimit, resolveSupplier, resolveClient, S } from "../helpers.js";
import { PROFILE_SECTIONS, SECTION_BY_KEY, SECTION_FIELDS, RATING_CRITERIA, overallRating, sectionFilled } from "../../../../src/lib/supplierProfile.js";

// Suppliers (toolset "suppliers"). Mirrors:
//   src/pages/SuppliersPage.jsx            — supplier insert/update/delete (raw, EMPTY_SUPPLIER fields)
//   src/components/SupplierProductsTab.jsx — "products" = what was quoted from them (quotation_items)
//   src/components/SupplierPriceTiersTab.jsx — supplier_price_tiers CRUD
//   src/components/SupplierProfileTab.jsx  — hoja de vida: supplier_profile_sections (+visible), supplier_profile_shares
// supplier_products (catalog registered per supplier) has no UI writer yet; the Copilot reads it.
// supplier_documents belong to the documents toolset.

const SUPPLIER_FIELDS = ["name", "address", "city", "state", "country", "email", "sales_person", "wechat_or_whatsapp", "website", "tags"];
const supplierFieldSchema = {
  name: S.str("Supplier company name (required on create)"),
  sales_person: S.str("Contact / sales person"),
  email: S.str("Email"),
  wechat_or_whatsapp: S.str("WeChat or WhatsApp number"),
  website: S.str("Website"),
  address: S.str("Address"),
  city: S.str("City"),
  state: S.str("Province / state"),
  country: S.str("Country (English name, e.g. China)"),
  tags: S.arr({ type: "string" }, "Product/category tags. Replaces the whole list."),
};
const SECTION_KEYS = PROFILE_SECTIONS.map((s) => s.key);

const compactSupplier = (s) => ({
  id: s.id,
  name: s.name,
  contact: s.sales_person || null,
  email: s.email || null,
  wechat_or_whatsapp: s.wechat_or_whatsapp || null,
  location: [s.city, s.state, s.country].filter(Boolean).join(", ") || null,
  tags: s.tags || [],
});

// SupplierProductsTab: dedupe quotation_items by catalog item (or item_number+description), keep the latest.
async function quotedProducts(supabase, supplierId) {
  const rows = must(
    await supabase
      .from("quotation_items")
      .select("id, item_number, description, picture_url, supplier_price, supplier_currency, moq, catalog_item_id, quotations(created_at)")
      .eq("supplier_id", supplierId)
      .not("description", "is", null)
      .neq("description", ""),
    "load quoted products"
  ) || [];
  const grouped = new Map();
  for (const qi of rows) {
    const key = qi.catalog_item_id ? `cat::${qi.catalog_item_id}` : `raw::${qi.item_number || ""}::${qi.description}`;
    const ex = grouped.get(key);
    const date = qi.quotations?.created_at || "";
    if (!ex) grouped.set(key, { ...qi, times_quoted: 1, last_quoted_at: date });
    else if (date > (ex.last_quoted_at || "")) grouped.set(key, { ...qi, times_quoted: ex.times_quoted + 1, last_quoted_at: date });
    else ex.times_quoted += 1;
  }
  return [...grouped.values()]
    .sort((a, b) => (a.description || "").localeCompare(b.description || ""))
    .map((p) => ({
      item_number: p.item_number || null,
      description: p.description,
      catalog_item_id: p.catalog_item_id || null,
      last_supplier_price: p.supplier_price != null ? Number(p.supplier_price) : null,
      supplier_currency: p.supplier_currency || null,
      moq: p.moq || null,
      times_quoted: p.times_quoted,
      last_quoted_at: p.last_quoted_at || null,
      picture_url: p.picture_url || null,
    }));
}

function describeSection(key, row) {
  const def = SECTION_BY_KEY[key];
  return {
    section: key,
    label: def?.label,
    filled: sectionFilled(row),
    visible_to_clients: !!row?.visible,
    body: row?.body || null,
    data: row?.data || {},
    files: row?.files || [],
    ...(key === "calificacion" && row ? { overall_rating: overallRating(row.data) } : {}),
    updated_at: row?.updated_at || null,
  };
}

export const tools = [
  {
    name: "search_suppliers",
    toolset: "suppliers",
    access: "read",
    title: "Buscar proveedores",
    description:
      "Find suppliers by name (accent/typo tolerant), contact, email, city/country, tag, or by a product they have quoted (e.g. 'safety glasses' finds suppliers whose quotation items match). Returns supplier ids; call get_supplier next. Always search before create_supplier.",
    inputSchema: S.obj({ query: S.str("Name, contact, city, tag or product keyword"), limit: S.limit(10, 50) }, ["query"]),
    handler: async ({ query, limit }, { supabase }) => {
      const cap = clampLimit(limit, 10, 50);
      const [base, all] = await Promise.all([
        searchSuppliersByText(supabase, query),
        supabase.from("suppliers").select("id, name, sales_person, email, wechat_or_whatsapp, city, state, country, tags").limit(2000),
      ]);
      const rows = all.data || [];
      const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
      const q = query.toLowerCase().trim();
      const byOther = rows.filter((s) => [s.sales_person, s.email, s.city, s.country, s.wechat_or_whatsapp].some((f) => f?.toLowerCase().includes(q)) || (s.tags || []).some((t) => t.toLowerCase().includes(q)));
      const seen = new Set();
      const out = [];
      for (const s of [...base, ...byOther]) {
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        out.push({ ...compactSupplier(byId[s.id] || s), ...(s.matched_via ? { matched_product: s.matched_via } : {}) });
        if (out.length >= cap) break;
      }
      return { count: out.length, suppliers: out };
    },
  },
  {
    name: "list_suppliers",
    toolset: "suppliers",
    access: "read",
    title: "Listar proveedores",
    description: "List suppliers alphabetically, optionally filtered by country, city or tag, with paging (offset).",
    inputSchema: S.obj({ country: S.str("Exact country"), city: S.str("City (partial)"), tag: S.str("Tag the supplier must have"), limit: S.limit(50, 200), offset: S.int("Rows to skip (paging)", { minimum: 0 }) }),
    handler: async ({ country, city, tag, limit, offset = 0 }, { supabase }) => {
      const cap = clampLimit(limit, 50, 200);
      let q = supabase.from("suppliers").select("id, name, sales_person, email, wechat_or_whatsapp, city, state, country, tags", { count: "exact" }).order("name");
      if (country) q = q.ilike("country", country);
      if (city) q = q.ilike("city", `%${city}%`);
      if (tag) q = q.contains("tags", [tag]);
      const { data, error, count } = await q.range(offset, offset + cap - 1);
      if (error) throw new ToolError(`Database error (list suppliers): ${error.message}`);
      return { total: count ?? null, offset, returned: data.length, suppliers: data.map(compactSupplier) };
    },
  },
  {
    name: "get_supplier",
    toolset: "suppliers",
    access: "read",
    title: "Ficha del proveedor",
    description:
      "Full supplier sheet: contact fields, products quoted from them (last supplier price/currency/MOQ), registered products, price tiers, purchase orders (number, status, project), clients that work with them, profile (hoja de vida) section summary and recent email threads. Pass supplier_id or supplier_name.",
    inputSchema: S.obj({ ...S.supplier(), products_limit: S.limit(30, 200) }),
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args, "*");
      const [products, registered, tiers, pos, sections, clientIds, emails] = await Promise.all([
        quotedProducts(supabase, s.id),
        supabase.from("supplier_products").select("id, name, description, price, currency, unit, min_order_qty, tags").eq("supplier_id", s.id).order("name"),
        supabase.from("supplier_price_tiers").select("*").eq("supplier_id", s.id).order("min_qty"),
        supabase.from("purchase_orders").select("id, po_number, status, currency, track_id, created_at, tracks(name)").eq("supplier_id", s.id).order("created_at", { ascending: false }).limit(20),
        supabase.from("supplier_profile_sections").select("section, body, data, files, visible, updated_at").eq("supplier_id", s.id),
        supabase.rpc("supplier_client_ids", { p_supplier_id: s.id }),
        supabase.from("email_threads").select("id, subject, needs_response, priority, last_received_at").eq("supplier_id", s.id).order("last_received_at", { ascending: false }).limit(5),
      ]);
      const ids = [...new Set((clientIds.data || []).map((r) => r.client_id))];
      const clients = ids.length ? (await supabase.from("clients").select("id, company_name").in("id", ids).order("company_name")).data || [] : [];
      const secRows = Object.fromEntries((sections.data || []).map((r) => [r.section, r]));
      return {
        supplier: {
          id: s.id,
          name: s.name,
          sales_person: s.sales_person || null,
          email: s.email || null,
          wechat_or_whatsapp: s.wechat_or_whatsapp || null,
          website: s.website || null,
          address: s.address || null,
          city: s.city || null,
          state: s.state || null,
          country: s.country || null,
          tags: s.tags || [],
          last_email_at: s.last_email_at || null,
        },
        quoted_products: { total: products.length, items: products.slice(0, clampLimit(args.products_limit, 30, 200)) },
        registered_products: registered.data || [],
        price_tiers: tiers.data || [],
        purchase_orders: (pos.data || []).map((p) => ({ purchase_order_id: p.id, po_number: p.po_number, status: p.status, currency: p.currency, track_id: p.track_id, project: p.tracks?.name || null, created_at: p.created_at })),
        clients_working_with_them: clients.map((c) => ({ client_id: c.id, company_name: c.company_name })),
        profile_sections: SECTION_KEYS.map((k) => ({ section: k, label: SECTION_BY_KEY[k].label, filled: sectionFilled(secRows[k]), visible_to_clients: !!secRows[k]?.visible, ...(k === "calificacion" && secRows[k] ? { overall_rating: overallRating(secRows[k].data) } : {}) })),
        recent_email_threads: emails.data || [],
      };
    },
  },
  {
    name: "create_supplier",
    toolset: "suppliers",
    access: "write",
    title: "Crear proveedor",
    description: "Create a supplier. Call search_suppliers first; if a likely duplicate exists it is still created but possible_duplicates is returned — tell the user. Returns supplier_id.",
    inputSchema: S.obj(supplierFieldSchema, ["name"]),
    summarize: (a) => `Crear proveedor ${a.name}`,
    handler: async (args, { supabase }) => {
      const name = (args.name || "").trim();
      if (!name) throw new ToolError("name is required.");
      const all = must(await supabase.from("suppliers").select("id, name").limit(2000), "search duplicates") || [];
      const duplicates = fuzzySearch(name, all, { key: "name", limit: 5 });
      const data = must(await supabase.from("suppliers").insert({ ...patchFrom(args, SUPPLIER_FIELDS), name }).select("id, name").single(), "create supplier");
      return { supplier_id: data.id, name: data.name, ...(duplicates.length ? { possible_duplicates: duplicates } : {}) };
    },
  },
  {
    name: "update_supplier",
    toolset: "suppliers",
    access: "write",
    title: "Actualizar proveedor",
    description: "Update a supplier's contact fields. Send only what changes; null clears a field; tags replaces the whole list.",
    inputSchema: S.obj({ ...S.supplier(), ...supplierFieldSchema }),
    summarize: (a) => `Actualizar proveedor ${a.supplier_name || a.supplier_id}`,
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args, "*");
      // supplier_name is only the lookup key; `name` renames.
      const patch = patchFrom(args, SUPPLIER_FIELDS);
      if (patch.name === "" || patch.name === null) throw new ToolError("name cannot be empty.");
      if (!Object.keys(patch).length) throw new ToolError("No fields to update were provided.");
      must(await supabase.from("suppliers").update(patch).eq("id", s.id).select("id").single(), "update supplier");
      return { supplier_id: s.id, name: patch.name || s.name, before: Object.fromEntries(Object.keys(patch).map((k) => [k, s[k] ?? null])), after: patch };
    },
  },
  {
    name: "delete_supplier",
    toolset: "suppliers",
    access: "sensitive",
    destructive: true,
    title: "Eliminar proveedor",
    description: "Permanently delete a supplier (as the Delete button in Suppliers). Fails if purchase orders or other records still reference it. Only when the user explicitly asks.",
    inputSchema: S.obj({ ...S.supplier() }),
    summarize: (a) => `Eliminar proveedor ${a.supplier_name || a.supplier_id}`,
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const { error } = await supabase.from("suppliers").delete().eq("id", s.id);
      if (error) throw new ToolError(`Could not delete ${s.name}: ${error.message}. It is probably still referenced by purchase orders or quotation items.`);
      return { deleted: true, supplier_id: s.id, name: s.name };
    },
  },
  {
    name: "list_supplier_products",
    toolset: "suppliers",
    access: "read",
    title: "Productos de un proveedor",
    description:
      "What a supplier sells: (1) quoted_products — every product ever quoted from them in Ygri (deduplicated, with the latest supplier price, currency, MOQ and how many times quoted), and (2) registered_products — the supplier's own product list (supplier_products, editable with save_supplier_product). Optional text filter.",
    inputSchema: S.obj({ ...S.supplier(), query: S.str("Filter by item number or description") }),
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const [quoted, reg] = await Promise.all([quotedProducts(supabase, s.id), supabase.from("supplier_products").select("*").eq("supplier_id", s.id).order("name")]);
      const q = (args.query || "").toLowerCase();
      const f = (t) => !q || (t || "").toLowerCase().includes(q);
      return {
        supplier_id: s.id,
        supplier: s.name,
        quoted_products: quoted.filter((p) => f(p.description) || f(p.item_number)),
        registered_products: (reg.data || []).filter((p) => f(p.name) || f(p.description)).map((p) => ({ id: p.id, name: p.name, description: p.description, specifications: p.specifications, price: p.price, currency: p.currency, unit: p.unit, min_order_qty: p.min_order_qty, tags: p.tags || [], image_url: p.image_url })),
      };
    },
  },
  {
    name: "save_supplier_product",
    toolset: "suppliers",
    access: "write",
    title: "Guardar producto del proveedor",
    description: "Create (omit product_id) or update a product in the supplier's own product list (supplier_products): name, description, specifications, price, currency, unit, MOQ, tags, image. This is the supplier's offer, not the client catalog (see create_catalog_item).",
    inputSchema: S.obj({
      ...S.supplier(),
      product_id: S.str("Existing supplier product id to update; omit to create"),
      name: S.str("Product name (required on create)"),
      description: S.str("Description"),
      specifications: S.str("Technical specifications"),
      price: S.num("Supplier unit price"),
      currency: S.str("Currency of the price, e.g. USD, CNY (default USD)"),
      unit: S.str("Unit, e.g. pcs, set, m"),
      min_order_qty: S.num("Minimum order quantity"),
      tags: S.arr({ type: "string" }, "Tags (replaces the list)"),
      image_url: S.str("Public image URL"),
    }),
    summarize: (a) => `${a.product_id ? "Actualizar" : "Crear"} producto ${a.name || ""} del proveedor ${a.supplier_name || a.supplier_id || ""}`,
    handler: async (args, { supabase }) => {
      const fields = ["name", "description", "specifications", "price", "currency", "unit", "min_order_qty", "tags", "image_url"];
      if (args.product_id) {
        const existing = must(await supabase.from("supplier_products").select("id, supplier_id, name").eq("id", args.product_id).maybeSingle(), "load product");
        if (!existing) throw new ToolError("Supplier product not found. Use list_supplier_products.");
        const patch = patchFrom(args, fields);
        if (!Object.keys(patch).length) throw new ToolError("No fields to update were provided.");
        const data = must(await supabase.from("supplier_products").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", existing.id).select("*").single(), "update product");
        return { product_id: data.id, name: data.name, updated: Object.keys(patch) };
      }
      const s = await resolveSupplier(supabase, args);
      if (!args.name?.trim()) throw new ToolError("name is required to create a supplier product.");
      const data = must(await supabase.from("supplier_products").insert({ supplier_id: s.id, ...patchFrom(args, fields) }).select("id, name").single(), "create product");
      return { product_id: data.id, name: data.name, supplier: s.name, created: true };
    },
  },
  {
    name: "delete_supplier_product",
    toolset: "suppliers",
    access: "sensitive",
    destructive: true,
    title: "Eliminar producto del proveedor",
    description: "Delete one product from a supplier's own product list (supplier_products). Does not touch quotations or the catalog.",
    inputSchema: S.obj({ product_id: S.str("Supplier product id") }, ["product_id"]),
    summarize: (a) => `Eliminar producto de proveedor ${a.product_id}`,
    handler: async ({ product_id }, { supabase }) => {
      const row = must(await supabase.from("supplier_products").select("id, name").eq("id", product_id).maybeSingle(), "load product");
      if (!row) throw new ToolError("Supplier product not found.");
      must(await supabase.from("supplier_products").delete().eq("id", product_id), "delete product");
      return { deleted: true, product_id, name: row.name };
    },
  },
  {
    name: "list_supplier_price_tiers",
    toolset: "suppliers",
    access: "read",
    title: "Escalas de precio del proveedor",
    description: "The supplier's quantity price tiers (description, min/max qty, price, currency, notes), as in the supplier's Price Tiers tab.",
    inputSchema: S.obj({ ...S.supplier() }),
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const rows = must(await supabase.from("supplier_price_tiers").select("*").eq("supplier_id", s.id).order("min_qty"), "load price tiers") || [];
      return { supplier_id: s.id, supplier: s.name, tiers: rows.map((t) => ({ id: t.id, description: t.description, min_qty: t.min_qty, max_qty: t.max_qty, price: t.price, currency: t.currency, notes: t.notes })) };
    },
  },
  {
    name: "save_supplier_price_tier",
    toolset: "suppliers",
    access: "write",
    title: "Guardar escala de precio del proveedor",
    description: "Create (omit tier_id) or update a supplier price tier. description and price are required on create; min_qty defaults to 1; max_qty empty = no upper limit.",
    inputSchema: S.obj({
      ...S.supplier(),
      tier_id: S.str("Existing tier id to update; omit to create"),
      description: S.str("Product / what the tier is for"),
      min_qty: S.int("Minimum quantity", { minimum: 1 }),
      max_qty: S.int("Maximum quantity (omit/null = and above)"),
      price: S.num("Unit price at this quantity"),
      currency: S.str("Currency (default USD)"),
      notes: S.str("Notes"),
    }),
    summarize: (a) => `${a.tier_id ? "Actualizar" : "Crear"} escala de precio ${a.description || ""}`,
    handler: async (args, { supabase }) => {
      const fields = ["description", "min_qty", "max_qty", "price", "currency", "notes"];
      if (args.tier_id) {
        const patch = patchFrom(args, fields);
        if (!Object.keys(patch).length) throw new ToolError("No fields to update were provided.");
        const data = must(await supabase.from("supplier_price_tiers").update(patch).eq("id", args.tier_id).select("id").maybeSingle(), "update price tier");
        if (!data) throw new ToolError("Price tier not found.");
        return { tier_id: data.id, updated: Object.keys(patch) };
      }
      const s = await resolveSupplier(supabase, args);
      if (!args.description?.trim() || args.price == null) throw new ToolError("description and price are required.");
      const row = { supplier_id: s.id, description: args.description.trim(), min_qty: args.min_qty || 1, max_qty: args.max_qty ?? null, price: args.price, currency: args.currency || "USD", notes: args.notes || "" };
      const data = must(await supabase.from("supplier_price_tiers").insert(row).select("id").single(), "create price tier");
      return { tier_id: data.id, supplier: s.name, created: true };
    },
  },
  {
    name: "delete_supplier_price_tier",
    toolset: "suppliers",
    access: "sensitive",
    destructive: true,
    title: "Eliminar escala de precio",
    description: "Delete one supplier price tier.",
    inputSchema: S.obj({ tier_id: S.str("Price tier id") }, ["tier_id"]),
    summarize: (a) => `Eliminar escala de precio ${a.tier_id}`,
    handler: async ({ tier_id }, { supabase }) => {
      must(await supabase.from("supplier_price_tiers").delete().eq("id", tier_id), "delete price tier");
      return { deleted: true, tier_id };
    },
  },
  {
    name: "get_supplier_profile",
    toolset: "suppliers",
    access: "read",
    title: "Hoja de vida del proveedor",
    description:
      "The supplier's profile ('hoja de vida') shown to clients in the portal: each section (proveedor, cumplimiento, empaques, etiquetado, garantias, produccion, calificacion, factura, lista_precios) with its free text, structured data, files, whether it is visible to clients, plus which clients see it (automatic audience = clients with a PO or order line with this supplier; extra_shares = clients it was shared with explicitly). Pass include_field_definitions=true to get the structured field keys you can fill with update_supplier_profile_section.",
    inputSchema: S.obj({ ...S.supplier(), section: S.enum(SECTION_KEYS, "Only this section"), include_field_definitions: S.bool("Also return the structured field definitions per section") }),
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const [rows, ids, shares] = await Promise.all([
        supabase.from("supplier_profile_sections").select("*").eq("supplier_id", s.id),
        supabase.rpc("supplier_client_ids", { p_supplier_id: s.id }),
        supabase.from("supplier_profile_shares").select("client_id, sections, clients(company_name)").eq("supplier_id", s.id),
      ]);
      const byKey = Object.fromEntries((rows.data || []).map((r) => [r.section, r]));
      const keys = args.section ? [args.section] : SECTION_KEYS;
      const audienceIds = [...new Set((ids.data || []).map((r) => r.client_id))];
      const audience = audienceIds.length ? (await supabase.from("clients").select("company_name").in("id", audienceIds).order("company_name")).data || [] : [];
      return {
        supplier_id: s.id,
        supplier: s.name,
        sections: keys.map((k) => ({ ...describeSection(k, byKey[k]), ...(args.include_field_definitions ? { field_definitions: SECTION_FIELDS[k] || [], ...(k === "calificacion" ? { rating_criteria: RATING_CRITERIA } : {}) } : {}) })),
        automatic_audience: audience.map((c) => c.company_name),
        extra_shares: (shares.data || []).map((r) => ({ client_id: r.client_id, company_name: r.clients?.company_name, sections: r.sections })),
      };
    },
  },
  {
    name: "update_supplier_profile_section",
    toolset: "suppliers",
    access: "write",
    title: "Editar sección de la hoja de vida",
    description:
      "Fill or edit one section of a supplier's profile. body = free 'Details' text; data = structured values merged into the existing ones (keys from get_supplier_profile include_field_definitions; calificacion uses 1–5 per criterion: quality, delivery, communication, compliance, price, packaging, aftersales, flexibility; factura uses {invoicing:'factura'|'no_factura'|'ambos'}). Does NOT change visibility — use set_supplier_profile_visibility for that.",
    inputSchema: S.obj(
      {
        ...S.supplier(),
        section: S.enum(SECTION_KEYS, "Section key"),
        body: S.str("Free text 'Details' (null clears)"),
        data: { type: "object", description: "Structured values to merge (set a key to null to clear it)", additionalProperties: true },
        replace_data: S.bool("Replace all structured data instead of merging"),
      },
      ["section"]
    ),
    summarize: (a) => `Editar hoja de vida (${a.section}) de ${a.supplier_name || a.supplier_id}`,
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const current = must(await supabase.from("supplier_profile_sections").select("*").eq("supplier_id", s.id).eq("section", args.section).maybeSingle(), "load section");
      if (args.body === undefined && args.data === undefined) throw new ToolError("Send body and/or data.");
      let data = current?.data || {};
      if (args.data !== undefined) {
        data = args.replace_data ? { ...(args.data || {}) } : { ...data, ...(args.data || {}) };
        for (const [k, v] of Object.entries(data)) if (v === null) delete data[k];
      }
      const body = args.body !== undefined ? (args.body || "").trim() || null : current?.body ?? null;
      must(
        await supabase.from("supplier_profile_sections").upsert({ supplier_id: s.id, section: args.section, body, data, files: current?.files || [], updated_at: new Date().toISOString() }),
        "save section"
      );
      return { supplier: s.name, section: args.section, saved: true, visible_to_clients: !!current?.visible, filled: sectionFilled({ body, data, files: current?.files || [] }) };
    },
  },
  {
    name: "set_supplier_profile_visibility",
    toolset: "suppliers",
    access: "sensitive",
    title: "Mostrar/ocultar sección a los clientes",
    description:
      "Turn a profile section's 'visible to this supplier's clients' switch on or off. When on, every client that works with the supplier (purchase order or order line) sees it in their portal. An empty section cannot be published. lista_precios is only shown to portal users with price permission.",
    inputSchema: S.obj({ ...S.supplier(), section: S.enum(SECTION_KEYS, "Section key"), visible: S.bool("true = show to clients") }, ["section", "visible"]),
    summarize: (a) => `${a.visible ? "Mostrar" : "Ocultar"} la sección ${a.section} de ${a.supplier_name || a.supplier_id} a los clientes`,
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const current = must(await supabase.from("supplier_profile_sections").select("*").eq("supplier_id", s.id).eq("section", args.section).maybeSingle(), "load section");
      if (args.visible && !sectionFilled(current)) throw new ToolError(`The section ${args.section} is empty — fill it with update_supplier_profile_section before publishing it.`);
      must(
        await supabase.from("supplier_profile_sections").upsert({ supplier_id: s.id, section: args.section, body: current?.body ?? null, data: current?.data || {}, files: current?.files || [], visible: !!args.visible, updated_at: new Date().toISOString() }),
        "save visibility"
      );
      return { supplier: s.name, section: args.section, visible_to_clients: !!args.visible };
    },
  },
  {
    name: "share_supplier_profile",
    toolset: "suppliers",
    access: "sensitive",
    title: "Compartir hoja de vida con un cliente",
    description:
      "Show chosen profile sections of a supplier to one specific client even if that client has never ordered from them (supplier_profile_shares). sections replaces the client's current list; an empty list removes the share.",
    inputSchema: S.obj({ ...S.supplier(), ...S.client(), sections: S.arr({ type: "string", enum: SECTION_KEYS }, "Sections this client may see; [] removes the share") }, ["sections"]),
    summarize: (a) => `Compartir hoja de vida de ${a.supplier_name || a.supplier_id} con ${a.client_name || a.client_id}: ${(a.sections || []).join(", ") || "(quitar)"}`,
    handler: async (args, { supabase }) => {
      const s = await resolveSupplier(supabase, args);
      const c = await resolveClient(supabase, args);
      const bad = (args.sections || []).filter((k) => !SECTION_KEYS.includes(k));
      if (bad.length) throw new ToolError(`Unknown sections: ${bad.join(", ")}`);
      if (!args.sections?.length) {
        must(await supabase.from("supplier_profile_shares").delete().eq("supplier_id", s.id).eq("client_id", c.id), "remove share");
        return { supplier: s.name, client: c.company_name, shared_sections: [], removed: true };
      }
      must(await supabase.from("supplier_profile_shares").upsert({ supplier_id: s.id, client_id: c.id, sections: args.sections, updated_at: new Date().toISOString() }), "save share");
      return { supplier: s.name, client: c.company_name, shared_sections: args.sections };
    },
  },
];

