// Every MCP tool, from every domain module. A tool definition:
//   {
//     name:        "create_task"                     — unique, snake_case
//     toolset:     "tasks"                           — group; tokens/URLs can limit to some toolsets
//     access:      "read" | "write" | "sensitive"    — sensitive = waits for approval on write-scope tokens
//     title:       "Crear tarea"                     — human label (Spanish, shown in clients' UIs)
//     description: "…"                               — what the AGENT reads to decide when to call it
//     inputSchema: { type: "object", … }             — JSON Schema
//     destructive: true                              — optional: deletes or overwrites data
//     summarize:   (args) => "…"                     — optional: one line for the approval queue
//     describe:    async (args, ctx) => "…"         — optional: like summarize but may query (names, before → after); wins over summarize
//     needsApproval: async (args, ctx) => bool       — optional, write tools: queue THIS call for
//                                                      approval (e.g. the client can already see it)
//     handler:     async (args, ctx) => data         — ctx = { supabase, user, token, origin }
//   }
import { tools as general } from "./tools/general.js";
import { tools as tasks } from "./tools/tasks.js";
import { tools as clients } from "./tools/clients.js";
import { tools as suppliers } from "./tools/suppliers.js";
import { tools as catalog } from "./tools/catalog.js";
import { tools as projects } from "./tools/projects.js";
import { tools as shipments } from "./tools/shipments.js";
import { tools as inspections } from "./tools/inspections.js";
import { tools as emails } from "./tools/emails.js";
import { tools as sales } from "./tools/sales.js";
import { tools as payments } from "./tools/payments.js";
import { tools as purchasing } from "./tools/purchasing.js";
import { tools as production } from "./tools/production.js";
import { tools as packing } from "./tools/packing.js";
import { tools as orders } from "./tools/orders.js";
import { tools as warranties } from "./tools/warranties.js";
import { tools as cases } from "./tools/cases.js";
import { tools as documents } from "./tools/documents.js";

export const TOOLSETS = {
  general: "Guía, búsqueda global, equipo, tablero del día y aprobaciones",
  tasks: "Tareas, seguimientos (hitos/fechas), comentarios del proyecto y agenda",
  clients: "Clientes: fichas, contactos, saldo y usuarios del portal",
  suppliers: "Proveedores: fichas, productos, hoja de vida y documentos",
  catalog: "Catálogo de productos, opciones e historial de precios",
  projects: "Proyectos (tracks), etapas del flujo y visibilidad al cliente",
  shipments: "Envíos y rastreo",
  inspections: "Reportes de inspección",
  emails: "Hilos de correo analizados (entrada desde n8n)",
  sales: "Cotizaciones, proformas y facturas",
  payments: "Pagos de clientes y a proveedores, cartera y cuentas por pagar",
  purchasing: "Órdenes de compra a proveedores",
  production: "Producción: ítems listos, fechas estimadas, faltantes",
  packing: "Listas de empaque",
  orders: "Pedidos de clientes (portal y cargados por el equipo)",
  warranties: "Garantías: reclamos y reglas",
  cases: "Atención al cliente: consultas, aprobaciones, fichas técnicas",
  documents: "Documentos y archivos de clientes y proveedores",
};

export const ALL_TOOLS = [
  ...general, ...tasks, ...clients, ...suppliers, ...catalog, ...projects, ...shipments, ...inspections, ...emails,
  ...sales, ...payments, ...purchasing, ...production, ...packing, ...orders, ...warranties, ...cases, ...documents,
];

const byName = new Map();
for (const t of ALL_TOOLS) {
  if (byName.has(t.name)) throw new Error(`Duplicate MCP tool name: ${t.name}`);
  if (!TOOLSETS[t.toolset]) throw new Error(`Tool ${t.name} has unknown toolset ${t.toolset}`);
  if (!["read", "write", "sensitive"].includes(t.access)) throw new Error(`Tool ${t.name} has invalid access ${t.access}`);
  byName.set(t.name, t);
}

export const getTool = (name) => byName.get(name);

// The tools a given token may see. general is always included (guide, whoami, approvals).
export function toolsFor(token, requestedToolsets = null) {
  const allowedSets = new Set(Object.keys(TOOLSETS));
  const restrict = (list) => {
    if (!list?.length) return;
    const keep = new Set([...list, "general"]);
    for (const s of [...allowedSets]) if (!keep.has(s)) allowedSets.delete(s);
  };
  restrict(token?.toolsets);
  restrict(requestedToolsets);
  return ALL_TOOLS.filter((t) => allowedSets.has(t.toolset) && (token?.scope !== "read" || t.access === "read"));
}
