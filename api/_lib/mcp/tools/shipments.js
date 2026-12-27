// Shipments and samples sent to clients, with carrier tracking (17Track).
// Mirrors ProjectShipmentsSection.jsx / ShipmentsPage.jsx (same payload, defaults, 17Track mapping)
// and api/17track.js (same 17Track API calls, made directly from the server).
import { S, ToolError, must, clampLimit, assertDate, resolveProject, isUuid } from "../helpers.js";

const TOOLSET = "shipments";
const STATUSES = ["pending", "in_transit", "customs", "delivered", "exception"];
const KINDS = ["shipment", "sample"];
const CARRIERS = ["DHL Express", "FedEx", "UPS", "TNT", "SF Express", "ZTO Express", "YTO Express", "STO Express", "Yunda Express", "Deppon", "JD Logistics", "Cainiao", "J&T Express", "4PX", "YANWEN", "YunExpress", "China EMS", "China Post", "Maersk", "COSCO", "MSC", "Other"];
const FIELDS = "id, track_id, tracking_number, carrier, carrier_param, description, status, status_detail, origin, destination, estimated_delivery, kind, show_to_client, created_at, updated_at";

const TRACK17_KEY = process.env.TRACK17_API_KEY;
const TRACK17_BASE = "https://api.17track.net/track/v2.4";

// ---- 17Track helpers: twins of ProjectShipmentsSection.jsx ----
function get17TrackCode(carrier) {
  if (!carrier) return null;
  const c = carrier.toLowerCase();
  if (c.includes("dhl")) return 100001;
  if (c.includes("ups")) return 100002;
  if (c.includes("fedex")) return 100003;
  if (c.includes("tnt")) return 100004;
  if (c.includes("maersk")) return 100768;
  if (c.includes("sf")) return 100012;
  if (c.includes("zto")) return 190175;
  if (c.includes("yto")) return 190157;
  if (c.includes("sto")) return 190324;
  if (c.includes("yunda")) return 191197;
  if (c.includes("deppon")) return 190174;
  if (c.includes("jd")) return 191121;
  if (c.includes("cainiao")) return 190271;
  if (c.includes("j&t")) return 100295;
  if (c.includes("4px")) return 190094;
  if (c.includes("yanwen")) return 190012;
  if (c.includes("yunex")) return 190008;
  if (c.includes("china ems") || c.includes("ems")) return 3013;
  if (c.includes("china post")) return 3011;
  return null;
}
const needsPhoneParam = (carrier) => ["zto", "sf express", "jd log", "jd express"].some((k) => (carrier || "").toLowerCase().includes(k));
function buildTrackItem(number, carrier, carrierParam) {
  const code = get17TrackCode(carrier);
  const item = code ? { number, carrier: code } : { number };
  if (carrierParam && needsPhoneParam(carrier)) item.phone_number_last_4 = carrierParam;
  return item;
}
function map17Status(status) {
  if (!status) return null;
  const s = status.toLowerCase().replace(/_/g, "");
  if (s === "delivered") return "delivered";
  if (s.startsWith("intransitcustoms") || s === "intransitcustomsprocessing") return "customs";
  if (["intransit", "intransitpickedup", "intransitdeparture", "intransitarrival", "outfordelivery", "availableforpickup"].some((x) => s.startsWith(x))) return "in_transit";
  if (["exception", "expired", "deliveryfailure", "nopickup", "returning", "returned", "lost", "damageed"].some((x) => s.startsWith(x))) return "exception";
  if (s === "inforeceived" || s === "notfound") return "pending";
  return null;
}
async function call17Track(action, items) {
  const res = await fetch(`${TRACK17_BASE}/${action === "register" ? "register" : "gettrackinfo"}`, {
    method: "POST",
    headers: { "17token": TRACK17_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(items),
  });
  if (!res.ok) throw new Error(`17Track error ${res.status}`);
  return res.json();
}

async function loadShipment(supabase, { shipment_id, tracking_number }) {
  if (shipment_id) {
    if (!isUuid(shipment_id)) throw new ToolError("shipment_id must be a uuid — use list_shipments to find it, or pass tracking_number.");
    const row = must(await supabase.from("shipments").select(`${FIELDS}, tracks(name)`).eq("id", shipment_id).maybeSingle(), "load shipment");
    if (!row) throw new ToolError(`No shipment with id ${shipment_id}.`);
    return row;
  }
  if (!tracking_number) throw new ToolError("Pass shipment_id or tracking_number.");
  const rows = must(await supabase.from("shipments").select(`${FIELDS}, tracks(name)`).eq("tracking_number", tracking_number.trim()), "load shipment") || [];
  if (!rows.length) throw new ToolError(`No shipment with tracking number ${tracking_number}.`);
  if (rows.length > 1) throw new ToolError(`Tracking number ${tracking_number} is on more than one shipment — pass shipment_id.`, { candidates: rows.map((r) => ({ id: r.id, project: r.tracks?.name })) });
  return rows[0];
}

const shape = (r) => ({
  shipment_id: r.id,
  track_id: r.track_id,
  project: r.tracks?.name ?? undefined,
  kind: r.kind,
  tracking_number: r.tracking_number,
  carrier: r.carrier,
  description: r.description,
  status: r.status,
  status_detail: r.status_detail,
  origin: r.origin,
  destination: r.destination,
  estimated_delivery: r.estimated_delivery,
  visible_to_client: r.show_to_client !== false,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

const shipmentRef = { shipment_id: S.str("Shipment id (from list_shipments)"), tracking_number: S.str("Tracking number — used when shipment_id is not known") };

const tools = [
  {
    name: "list_shipments",
    toolset: TOOLSET,
    access: "read",
    title: "Listar envíos",
    description: "List shipments and samples, newest first — all of them, or for one project, filtered by status (pending, in_transit, customs, delivered, exception) or kind (shipment / sample). Use not_delivered=true for everything still on the way. Returns shipment_id, project, carrier, tracking number, status, latest detail and ETA.",
    inputSchema: S.obj({
      ...S.project(),
      status: S.enum(STATUSES, "Only this status"),
      not_delivered: S.bool("Only shipments that are not delivered yet"),
      kind: S.enum(KINDS, "shipment = goods, sample = samples"),
      limit: S.limit(30, 100),
    }),
    handler: async (args, { supabase }) => {
      let q = supabase.from("shipments").select(`${FIELDS}, tracks(name)`).order("created_at", { ascending: false });
      if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        q = q.eq("track_id", p.id);
      }
      if (args.status) q = q.eq("status", args.status);
      if (args.not_delivered) q = q.neq("status", "delivered");
      if (args.kind) q = q.eq("kind", args.kind);
      const rows = must(await q.limit(clampLimit(args.limit, 30, 100)), "list shipments") || [];
      return { shipments: rows.map(shape) };
    },
  },
  {
    name: "get_shipment",
    toolset: TOOLSET,
    access: "read",
    title: "Ver envío",
    description: "One shipment by id or tracking number: project, carrier, status, latest tracking detail, origin/destination, ETA and whether the client sees it. Call refresh_shipment_tracking first if the user wants the latest carrier status.",
    inputSchema: S.obj(shipmentRef),
    handler: async (args, { supabase }) => shape(await loadShipment(supabase, args)),
  },
  {
    name: "create_shipment",
    toolset: TOOLSET,
    access: "write",
    title: "Registrar envío",
    description: "Register a shipment or sample for a project, as the 'New Shipment' form does, and register the tracking number with 17Track. It is created HIDDEN from the client portal; publish it with set_shipment_client_visibility. Leave unknown fields empty — never guess carrier, dates or status. ZTO / SF Express / JD need the last 4 digits of the recipient phone in carrier_param for tracking.",
    inputSchema: S.obj({
      ...S.project(),
      tracking_number: S.str("Tracking / waybill / container number"),
      carrier: S.str(`Carrier, one of: ${CARRIERS.join(", ")} (default DHL Express)`),
      carrier_param: S.str("Last 4 digits of the recipient phone (only ZTO, SF Express, JD)"),
      kind: S.enum(KINDS, "shipment (default) or sample"),
      description: S.str("What is in it"),
      status: S.enum(STATUSES, "Default pending"),
      status_detail: S.str("Latest status detail"),
      origin: S.str("Origin"),
      destination: S.str("Destination"),
      estimated_delivery: S.date("Estimated delivery, YYYY-MM-DD"),
    }, ["tracking_number"]),
    summarize: (a) => `Registrar envío ${a.tracking_number} (${a.carrier || "DHL Express"}) en ${a.project_name || a.track_id}`,
    handler: async (args, { supabase }) => {
      const p = await resolveProject(supabase, args);
      const tracking = (args.tracking_number || "").trim();
      if (!tracking) throw new ToolError("tracking_number is required.");
      const payload = {
        tracking_number: tracking,
        carrier: (args.carrier || "").trim() || "DHL Express",
        ...(args.carrier_param?.trim() ? { carrier_param: args.carrier_param.trim() } : {}),
        description: (args.description || "").trim(),
        status: args.status || "pending",
        status_detail: (args.status_detail || "").trim(),
        origin: (args.origin || "").trim(),
        destination: (args.destination || "").trim(),
        estimated_delivery: assertDate(args.estimated_delivery, "estimated_delivery"),
        kind: args.kind || "shipment",
        show_to_client: false,
        track_id: p.id,
      };
      const row = must(await supabase.from("shipments").insert([payload]).select(FIELDS).single(), "create shipment");
      let registered = null;
      if (TRACK17_KEY) {
        try {
          await call17Track("register", [buildTrackItem(payload.tracking_number, payload.carrier, payload.carrier_param)]);
          registered = true;
        } catch {
          registered = false; // best effort, as in the UI
        }
      }
      return { ...shape(row), project: p.name, registered_with_17track: registered };
    },
  },
  {
    name: "update_shipment",
    toolset: TOOLSET,
    access: "write",
    title: "Editar envío",
    description: "Edit a shipment's fields (tracking number, carrier, kind, description, status, detail, origin, destination, ETA). Only the fields you send change. Client visibility is changed with set_shipment_client_visibility.",
    inputSchema: S.obj({
      ...shipmentRef,
      new_tracking_number: S.str("Replace the tracking number"),
      carrier: S.str("Carrier"),
      carrier_param: S.str("Last 4 digits of recipient phone (ZTO, SF Express, JD)"),
      kind: S.enum(KINDS, "shipment or sample"),
      description: S.str("What is in it"),
      status: S.enum(STATUSES, "Status"),
      status_detail: S.str("Latest status detail"),
      origin: S.str("Origin"),
      destination: S.str("Destination"),
      estimated_delivery: S.date("Estimated delivery, YYYY-MM-DD (null clears it)"),
    }),
    summarize: (a) => `Editar envío ${a.tracking_number || a.shipment_id}`,
    handler: async (args, { supabase }) => {
      const s = await loadShipment(supabase, args);
      const patch = {};
      if (args.new_tracking_number !== undefined) patch.tracking_number = String(args.new_tracking_number).trim();
      for (const f of ["carrier", "carrier_param", "description", "status_detail", "origin", "destination"]) if (args[f] !== undefined) patch[f] = (args[f] ?? "").toString().trim();
      if (args.kind !== undefined) patch.kind = args.kind;
      if (args.status !== undefined) patch.status = args.status;
      if (args.estimated_delivery !== undefined) patch.estimated_delivery = assertDate(args.estimated_delivery, "estimated_delivery");
      if (!Object.keys(patch).length) throw new ToolError("Nothing to update.");
      const row = must(await supabase.from("shipments").update(patch).eq("id", s.id).select(FIELDS).single(), "update shipment");
      return shape(row);
    },
  },
  {
    name: "set_shipment_client_visibility",
    toolset: TOOLSET,
    access: "sensitive",
    title: "Mostrar/ocultar envío al cliente",
    description: "Show or hide a shipment in the client portal (the 'Visible to the client' checkbox). The client sees it only if the project is visible too.",
    inputSchema: S.obj({ ...shipmentRef, visible: S.bool("true = the client sees it") }, ["visible"]),
    summarize: (a) => `${a.visible ? "Mostrar" : "Ocultar"} envío ${a.tracking_number || a.shipment_id} al cliente`,
    handler: async (args, { supabase }) => {
      const s = await loadShipment(supabase, args);
      const row = must(await supabase.from("shipments").update({ show_to_client: !!args.visible }).eq("id", s.id).select(FIELDS).single(), "change visibility");
      return shape(row);
    },
  },
  {
    name: "delete_shipment",
    toolset: TOOLSET,
    access: "sensitive",
    destructive: true,
    title: "Eliminar envío",
    description: "Delete a shipment record permanently (as the trash button). Only when the user explicitly asks.",
    inputSchema: S.obj(shipmentRef),
    summarize: (a) => `Eliminar envío ${a.tracking_number || a.shipment_id}`,
    handler: async (args, { supabase }) => {
      const s = await loadShipment(supabase, args);
      must(await supabase.from("shipments").delete().eq("id", s.id), "delete shipment");
      return { deleted: true, shipment_id: s.id, tracking_number: s.tracking_number };
    },
  },
];

if (TRACK17_KEY) {
  tools.push({
    name: "refresh_shipment_tracking",
    toolset: TOOLSET,
    access: "write",
    title: "Actualizar rastreo",
    description: "Ask 17Track for the carrier's latest status of a shipment and save it (status, latest event detail, ETA or delivery date, origin/destination when empty) — the 'Refresh tracking' button. Use refresh_all=true to refresh every shipment that is not delivered yet (max 40).",
    inputSchema: S.obj({ ...shipmentRef, refresh_all: S.bool("Refresh all shipments not yet delivered") }),
    handler: async (args, { supabase }) => {
      const list = args.refresh_all
        ? must(await supabase.from("shipments").select(`${FIELDS}, tracks(name)`).neq("status", "delivered").order("created_at", { ascending: false }).limit(40), "list shipments") || []
        : [await loadShipment(supabase, args)];
      const results = [];
      for (const shipment of list) {
        try {
          const item = buildTrackItem(shipment.tracking_number, shipment.carrier, shipment.carrier_param);
          await call17Track("register", [item]).catch(() => {});
          const data = await call17Track("gettrackinfo", [item]);
          const accepted = data?.data?.accepted?.[0];
          if (!accepted) throw new Error("Tracking number not found in 17Track");
          const info = accepted.track_info;
          const mapped = map17Status(info?.latest_status?.status);
          const ev = info?.latest_event;
          const delivered = mapped === "delivered";
          const eventDate = ev?.time_raw?.date;
          const eventTime = ev?.time_raw?.time?.slice(0, 5);
          const transitDays = info?.time_metrics?.days_of_transit_done;
          const parts = [];
          if (ev?.description) parts.push(ev.description);
          if (delivered && eventTime) parts.push(`at ${eventTime}`);
          if (ev?.location) parts.push(`— ${ev.location}`);
          if (delivered && transitDays) parts.push(`(${transitDays}d transit)`);
          const detail = parts.join(" ");
          const update = {
            ...(mapped && { status: mapped }),
            ...(detail && { status_detail: detail }),
            ...(delivered && eventDate && { estimated_delivery: eventDate }),
            ...(!delivered && info?.time_metrics?.estimated_delivery_date?.from && { estimated_delivery: info.time_metrics.estimated_delivery_date.from }),
            ...(info?.shipping_info?.shipper_address?.country && !shipment.origin && { origin: info.shipping_info.shipper_address.country }),
            ...(info?.shipping_info?.recipient_address?.city && !shipment.destination && { destination: info.shipping_info.recipient_address.city }),
            updated_at: new Date().toISOString(),
          };
          const row = must(await supabase.from("shipments").update(update).eq("id", shipment.id).select(FIELDS).single(), "save tracking");
          results.push({ ...shape(row), project: shipment.tracks?.name, refreshed: true });
        } catch (e) {
          results.push({ shipment_id: shipment.id, tracking_number: shipment.tracking_number, refreshed: false, error: e.message });
        }
      }
      return args.refresh_all ? { refreshed: results.filter((r) => r.refreshed).length, results } : results[0];
    },
  });
}

export { tools };
