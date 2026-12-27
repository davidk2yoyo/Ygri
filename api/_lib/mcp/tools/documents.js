// Documents and files. Mirrors src/pages/ClientDocumentsPage.jsx, src/components/ShipmentDocumentsSection.jsx
// (client_documents in the public "client-documents" bucket, path <client_id>/<uuid>.<ext>, events in
// client_document_events), src/components/SupplierDocumentsTab.jsx (supplier_documents in the
// "supplier-documents" bucket, path <supplier_id>/<timestamp>.<ext>) and the project conversation
// attachments (message_attachments, "crm-files" bucket) shown in FilesPage.
// The portal shows a client document only when show_to_client is true (and, with audience
// 'commercial', only to the client's users allowed to see prices).
import crypto from "node:crypto";
import { ToolError, S, must, isUuid, clampLimit, resolveClient, resolveProject, resolveSupplier, assertDate } from "../helpers.js";

const MAX_BYTES = 10 * 1024 * 1024;
const CLIENT_DOC_TYPES = ["packing_list", "invoice", "proforma", "quotation", "bl", "certificate", "client_order", "other"];
const SUPPLIER_DOC_TYPES = ["catalog", "quotation", "contract", "certificate", "product_sheet", "other"];
const SUPPLIER_DOC_STATUSES = ["pending", "approved", "rejected", "expired"];
const actorOf = (ctx) => ctx.user.email || "Staff"; // the UI logs the staff e-mail

// = guessType in ClientDocumentsPage.jsx
export function guessType(name) {
  const n = (name || "").toLowerCase();
  if (/packing/.test(n)) return "packing_list";
  if (/proforma/.test(n)) return "proforma";
  if (/invoice|factura/.test(n)) return "invoice";
  if (/\bbl\b|bill.?of.?lading|b\/l/.test(n)) return "bl";
  if (/cert/.test(n)) return "certificate";
  if (/quot|cotiz/.test(n)) return "quotation";
  return "other";
}

// "https://…/storage/v1/object/public/<bucket>/<path>" → { bucket, path }
export function storagePathFromUrl(url) {
  const m = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/([^?]+)/.exec(url || "");
  return m ? { bucket: m[1], path: decodeURIComponent(m[2]) } : null;
}

const MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword", csv: "text/csv", txt: "text/plain", zip: "application/zip", mp4: "video/mp4" };

// Bytes of the file to store: base64 content or a URL to download. Enforces the size limit.
async function fileBytes({ content_base64, source_url, file_name }) {
  let buf;
  let contentType = null;
  if (content_base64) {
    const b64 = String(content_base64).replace(/^data:[^;]+;base64,/, "");
    if (b64.length > MAX_BYTES * 1.4) throw new ToolError("The file is larger than 10 MB. Upload it in Ygri instead.");
    buf = Buffer.from(b64, "base64");
  } else if (source_url) {
    let res;
    try {
      res = await fetch(source_url);
    } catch (e) {
      throw new ToolError(`Could not download ${source_url}: ${e.message}`);
    }
    if (!res.ok) throw new ToolError(`Could not download ${source_url}: HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_BYTES) throw new ToolError("The file is larger than 10 MB. Upload it in Ygri instead.");
    buf = Buffer.from(await res.arrayBuffer());
    contentType = res.headers.get("content-type");
  } else throw new ToolError("Send the file as content_base64 or source_url.");
  if (buf.length > MAX_BYTES) throw new ToolError("The file is larger than 10 MB. Upload it in Ygri instead.");
  if (!buf.length) throw new ToolError("The file is empty.");
  const ext = ((file_name || "").split(".").pop() || "bin").toLowerCase();
  return { buf, ext, contentType: contentType?.split(";")[0] || MIME[ext] || "application/octet-stream" };
}

async function signedOrPublic(supabase, url, expiresIn) {
  const loc = storagePathFromUrl(url);
  if (!loc) return { url, kind: "stored_url" };
  const { data } = await supabase.storage.from(loc.bucket).createSignedUrl(loc.path, expiresIn);
  if (data?.signedUrl) return { url: data.signedUrl, kind: "signed", expires_in_seconds: expiresIn, permanent_url: url };
  return { url, kind: "public" };
}

async function resolveFolder(supabase, clientId, { folder_id, folder_name }) {
  if (!folder_id && !folder_name) return null;
  const folders = must(await supabase.from("client_document_folders").select("*").eq("client_id", clientId), "folders") || [];
  const f = folder_id ? folders.find((x) => x.id === folder_id) : folders.find((x) => x.name.trim().toLowerCase() === folder_name.trim().toLowerCase());
  if (!f) throw new ToolError(`No folder "${folder_id || folder_name}" for this client. Use list_client_folders (or create_client_folder).`);
  return f;
}

async function loadClientDoc(supabase, id) {
  if (!isUuid(id)) throw new ToolError("document_id must be a client document id (from list_client_documents).");
  const d = must(await supabase.from("client_documents").select("*").eq("id", id).maybeSingle(), "load document");
  if (!d) throw new ToolError(`No client document with id ${id}.`);
  return d;
}

const logEvents = (supabase, clientId, ctx, rows) =>
  supabase.from("client_document_events").insert((Array.isArray(rows) ? rows : [rows]).map((r) => ({ client_id: clientId, actor_type: "staff", actor_name: actorOf(ctx), ...r })));

const docOut = (d) => ({
  id: d.id, name: d.name, document_type: d.document_type, file_name: d.file_name, file_size: d.file_size, file_url: d.file_url,
  show_to_client: d.show_to_client, audience: d.audience, folder_id: d.folder_id, track_id: d.track_id, shipment_id: d.shipment_id,
  quotation_id: d.quotation_id, reference_number: d.reference_number, notes: d.notes, uploaded_by: `${d.uploaded_by_type || "staff"}: ${d.uploaded_by_name || ""}`, created_at: d.created_at,
});

const uploadProps = {
  file_name: S.str("File name with extension, e.g. 'BL-123.pdf'"),
  content_base64: S.str("File content, base64 (max 10 MB)"),
  source_url: S.str("Or: a URL the server downloads the file from (max 10 MB)"),
};

export const tools = [
  {
    name: "list_client_documents",
    toolset: "documents",
    access: "read",
    title: "Listar documentos del cliente",
    description:
      "List a client's documents (BL, certificates, packing lists, invoices, the client's own order files, …), newest first, with show_to_client (whether the client sees it in the portal). Filter by project, shipment, sales document (quotation_id), folder, type. Pass a project alone to list that project's documents. Use get_document_link to get a download link.",
    inputSchema: S.obj({
      ...S.client(), ...S.project(),
      shipment_id: S.str("Shipment id"),
      quotation_id: S.str("Quotation/proforma/invoice id"),
      folder_id: S.str("Folder id"), folder_name: S.str("Folder name"),
      document_type: S.enum(CLIENT_DOC_TYPES, "Type"),
      visible_only: S.bool("Only documents the client can see"),
      uploaded_by_client: S.bool("Only files the client uploaded"),
      limit: S.limit(50, 300),
    }),
    async handler(args, { supabase }) {
      let clientId = null;
      let q = supabase.from("client_documents").select("*").order("created_at", { ascending: false }).limit(clampLimit(args.limit, 50, 300));
      if (args.client_id || args.client_name) {
        clientId = (await resolveClient(supabase, args)).id;
        q = q.eq("client_id", clientId);
      }
      if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        clientId = clientId || p.client_id;
        q = q.eq("track_id", p.id);
      }
      if (!clientId && !args.shipment_id && !args.quotation_id) throw new ToolError("Pass a client, a project, a shipment_id or a quotation_id.");
      if (args.shipment_id) q = q.eq("shipment_id", args.shipment_id);
      if (args.quotation_id) q = q.eq("quotation_id", args.quotation_id);
      if (args.folder_id || args.folder_name) {
        if (!clientId) throw new ToolError("A folder filter needs the client.");
        q = q.eq("folder_id", (await resolveFolder(supabase, clientId, args)).id);
      }
      if (args.document_type) q = q.eq("document_type", args.document_type);
      if (args.visible_only) q = q.eq("show_to_client", true);
      if (args.uploaded_by_client) q = q.eq("uploaded_by_type", "client");
      const rows = must(await q, "list documents") || [];
      return { count: rows.length, documents: rows.map(docOut) };
    },
  },
  {
    name: "list_client_folders",
    toolset: "documents",
    access: "read",
    title: "Carpetas de documentos del cliente",
    description: "A client's document folders (tree via parent_id), each with show_to_client and linked project, plus how many documents are in each.",
    inputSchema: S.obj(S.client()),
    async handler(args, { supabase }) {
      const client = await resolveClient(supabase, args);
      const [folders, docs] = await Promise.all([
        supabase.from("client_document_folders").select("id, name, parent_id, track_id, show_to_client, created_at").eq("client_id", client.id).order("name").then((r) => must(r, "folders")),
        supabase.from("client_documents").select("folder_id").eq("client_id", client.id).then((r) => must(r, "documents")),
      ]);
      const count = {};
      (docs || []).forEach((d) => { count[d.folder_id || "none"] = (count[d.folder_id || "none"] || 0) + 1; });
      return { client: client.company_name, folders: (folders || []).map((f) => ({ ...f, documents: count[f.id] || 0 })), documents_without_folder: count.none || 0 };
    },
  },
  {
    name: "get_document_link",
    toolset: "documents",
    access: "read",
    title: "Enlace de descarga de un documento",
    description: "A download link for a client document, supplier document or project file: a signed temporary URL when possible, otherwise the stored public URL. Share it only with whoever should have the file.",
    inputSchema: S.obj({
      document_id: S.str("Document id"),
      kind: S.enum(["client", "supplier", "project_file"], "Which list the id comes from: list_client_documents (client), list_supplier_documents (supplier), list_project_files (project_file). Default client"),
      expires_in_seconds: S.int("Signed link lifetime (default 3600, max 604800)"),
    }, ["document_id"]),
    async handler(args, { supabase }) {
      const expires = Math.min(Math.max(parseInt(args.expires_in_seconds) || 3600, 60), 604800);
      const kind = args.kind || "client";
      if (kind === "project_file") {
        const f = must(await supabase.from("message_attachments").select("id, file_path, file_name").eq("id", args.document_id).maybeSingle(), "load file");
        if (!f) throw new ToolError("No project file with that id.");
        const { data } = await supabase.storage.from("crm-files").createSignedUrl(f.file_path, expires);
        const link = data?.signedUrl ? { url: data.signedUrl, kind: "signed", expires_in_seconds: expires } : { url: supabase.storage.from("crm-files").getPublicUrl(f.file_path).data.publicUrl, kind: "public" };
        return { name: f.file_name, ...link };
      }
      const table = kind === "supplier" ? "supplier_documents" : "client_documents";
      const d = must(await supabase.from(table).select("id, name, file_name, file_url").eq("id", args.document_id).maybeSingle(), "load document");
      if (!d) throw new ToolError(`No ${kind} document with id ${args.document_id}.`);
      return { name: d.name, file_name: d.file_name, ...(await signedOrPublic(supabase, d.file_url, expires)) };
    },
  },
  {
    name: "add_client_document",
    toolset: "documents",
    access: "write",
    title: "Subir documento del cliente",
    description:
      "Store a file in a client's documents (e.g. a BL, certificate, invoice PDF the supplier sent), optionally linked to a project, shipment, sales document and folder. The file comes as content_base64 or source_url (max 10 MB). It is created HIDDEN from the client (show_to_client false) — publish it with set_client_document_visibility. Type is guessed from the file name unless given.",
    inputSchema: S.obj({
      ...S.client(), ...S.project(), ...uploadProps,
      name: S.str("Display name (default: file name without extension)"),
      document_type: S.enum(CLIENT_DOC_TYPES, "Type (default: guessed from the file name)"),
      shipment_id: S.str("Shipment id"), quotation_id: S.str("Proforma/invoice id"),
      folder_id: S.str("Folder id"), folder_name: S.str("Folder name"),
      reference_number: S.str("Reference number (BL number, invoice number, …)"), notes: S.str("Notes"),
    }, ["file_name"]),
    async handler(args, ctx) {
      const { supabase } = ctx;
      let client = null;
      let trackId = null;
      if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        trackId = p.id;
        if (!(args.client_id || args.client_name)) client = { id: p.client_id };
        else if (p.client_id !== (client = await resolveClient(supabase, args)).id) throw new ToolError("That project belongs to another client.");
      } else client = await resolveClient(supabase, args);
      if (!client?.id) throw new ToolError("This project has no client.");
      const folder = await resolveFolder(supabase, client.id, args);
      const { buf, ext, contentType } = await fileBytes(args);
      const path = `${client.id}/${crypto.randomUUID()}.${ext}`;
      const up = await supabase.storage.from("client-documents").upload(path, buf, { contentType });
      if (up.error) throw new ToolError(`Upload failed: ${up.error.message}`);
      const url = supabase.storage.from("client-documents").getPublicUrl(path).data.publicUrl;
      const base = (args.name || args.file_name.replace(/\.[^.]+$/, "")).trim();
      const { data, error } = await supabase.from("client_documents").insert({
        client_id: client.id, name: base, document_type: args.document_type || guessType(args.file_name), file_url: url, file_name: args.file_name, file_size: buf.length,
        folder_id: folder?.id || null, track_id: trackId || folder?.track_id || null, shipment_id: args.shipment_id || null, quotation_id: args.quotation_id || null,
        reference_number: args.reference_number?.trim() || null, notes: args.notes?.trim() || null,
        show_to_client: false, uploaded_by_type: "staff", uploaded_by_name: actorOf(ctx),
      }).select().single();
      if (error) {
        await supabase.storage.from("client-documents").remove([path]);
        throw new ToolError(`Database error (save document): ${error.message}`);
      }
      await logEvents(supabase, client.id, ctx, { document_id: data.id, folder_id: folder?.id || null, subject: base, kind: "uploaded", details: { file_name: args.file_name } });
      return { ok: true, document_id: data.id, name: base, document_type: data.document_type, show_to_client: false, file_url: url, ...(folder?.show_to_client ? { note: "The folder is visible to the client but this file was created hidden; publish it with set_client_document_visibility if it should be seen." } : {}) };
    },
  },
  {
    name: "set_client_document_visibility",
    toolset: "documents",
    access: "sensitive",
    title: "Mostrar/ocultar documento al cliente",
    description: "Show or hide one or more client documents in the client portal, and optionally set the audience inside the client company: 'all' (everyone with access to Documents) or 'commercial' (only users allowed to see prices).",
    inputSchema: S.obj({ document_ids: S.arr({ type: "string" }, "Client document ids"), visible: S.bool("true = the client sees them"), audience: S.enum(["all", "commercial"], "Who inside the client company may open them") }, ["document_ids"]),
    summarize: (a) => `${a.visible === false ? "Ocultar" : a.visible ? "Mostrar al cliente" : "Cambiar audiencia de"} ${a.document_ids?.length || 0} documento(s)`,
    async handler(args, ctx) {
      const { supabase } = ctx;
      if (args.visible === undefined && !args.audience) throw new ToolError("Pass visible and/or audience.");
      const out = [];
      for (const id of args.document_ids || []) {
        const d = await loadClientDoc(supabase, id);
        const patch = {};
        if (args.visible !== undefined) patch.show_to_client = !!args.visible;
        if (args.audience) patch.audience = args.audience;
        must(await supabase.from("client_documents").update(patch).eq("id", d.id), "update visibility");
        if (args.visible !== undefined && !!args.visible !== !!d.show_to_client) await logEvents(supabase, d.client_id, ctx, { document_id: d.id, folder_id: d.folder_id, subject: d.name, kind: args.visible ? "shown" : "hidden" });
        out.push({ id: d.id, name: d.name, ...patch });
      }
      return { ok: true, documents: out };
    },
  },
  {
    name: "update_client_document",
    toolset: "documents",
    access: "write",
    title: "Editar / mover documento del cliente",
    description: "Rename a client document, change its type, reference, notes, or move it to another folder / project / shipment / sales document. Pass null in a link field (folder_id, track_id, shipment_id, quotation_id) to clear it. Visibility is changed with set_client_document_visibility.",
    inputSchema: S.obj({
      document_id: S.str("Client document id"),
      name: S.str("New name"), document_type: S.enum(CLIENT_DOC_TYPES, "Type"), reference_number: S.str("Reference"), notes: S.str("Notes"),
      folder_id: { type: ["string", "null"], description: "Folder id (null = no folder)" }, folder_name: S.str("Folder name (instead of folder_id)"),
      track_id: { type: ["string", "null"], description: "Project id (null = none)" }, project_name: S.str("Project name (instead of track_id)"),
      shipment_id: { type: ["string", "null"], description: "Shipment id (null = none)" },
      quotation_id: { type: ["string", "null"], description: "Proforma/invoice id (null = none)" },
    }, ["document_id"]),
    async handler(args, ctx) {
      const { supabase } = ctx;
      const d = await loadClientDoc(supabase, args.document_id);
      const patch = {};
      if (args.name !== undefined) {
        if (!args.name?.trim()) throw new ToolError("The name can't be empty.");
        patch.name = args.name.trim();
      }
      if (args.document_type) patch.document_type = args.document_type;
      if (args.reference_number !== undefined) patch.reference_number = args.reference_number?.trim() || null;
      if (args.notes !== undefined) patch.notes = args.notes?.trim() || null;
      let newFolder;
      if (args.folder_id === null) patch.folder_id = null;
      else if (args.folder_id || args.folder_name) {
        newFolder = await resolveFolder(supabase, d.client_id, args);
        patch.folder_id = newFolder.id;
      }
      if (args.track_id === null) patch.track_id = null;
      else if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        if (p.client_id !== d.client_id) throw new ToolError("That project belongs to another client.");
        patch.track_id = p.id;
      }
      if (args.shipment_id !== undefined) patch.shipment_id = args.shipment_id || null;
      if (args.quotation_id !== undefined) patch.quotation_id = args.quotation_id || null;
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      must(await supabase.from("client_documents").update(patch).eq("id", d.id), "update document");
      const name = patch.name || d.name;
      const evs = [{ document_id: d.id, folder_id: patch.folder_id !== undefined ? patch.folder_id : d.folder_id, subject: name, kind: "edited" }];
      if (patch.folder_id !== undefined && (d.folder_id || null) !== patch.folder_id) {
        const { data: old } = d.folder_id ? await supabase.from("client_document_folders").select("name").eq("id", d.folder_id).maybeSingle() : { data: null };
        evs.push({ document_id: d.id, folder_id: patch.folder_id, subject: name, kind: "moved", details: { from: old?.name || "No folder", to: newFolder?.name || "No folder" } });
      }
      await logEvents(supabase, d.client_id, ctx, evs);
      return { ok: true, document_id: d.id, changed: Object.keys(patch) };
    },
  },
  {
    name: "delete_client_document",
    toolset: "documents",
    access: "sensitive",
    destructive: true,
    title: "Borrar documento del cliente",
    description: "Delete client documents and their stored files (cannot be undone).",
    inputSchema: S.obj({ document_ids: S.arr({ type: "string" }, "Client document ids") }, ["document_ids"]),
    summarize: (a) => `BORRAR ${a.document_ids?.length || 0} documento(s) del cliente`,
    async handler(args, ctx) {
      const { supabase } = ctx;
      const docs = [];
      for (const id of args.document_ids || []) docs.push(await loadClientDoc(supabase, id));
      if (!docs.length) throw new ToolError("No documents given.");
      must(await supabase.from("client_documents").delete().in("id", docs.map((d) => d.id)), "delete documents");
      const paths = docs.map((d) => d.file_url?.split("/client-documents/")[1]).filter(Boolean);
      if (paths.length) await supabase.storage.from("client-documents").remove(paths);
      const byClient = {};
      docs.forEach((d) => (byClient[d.client_id] ||= []).push({ folder_id: d.folder_id, subject: d.name, kind: "deleted" }));
      for (const [cid, rows] of Object.entries(byClient)) await logEvents(supabase, cid, ctx, rows);
      return { ok: true, deleted: docs.map((d) => d.name) };
    },
  },
  {
    name: "create_client_folder",
    toolset: "documents",
    access: "write",
    title: "Crear carpeta de documentos",
    description: "Create a document folder for a client (optionally inside another folder and linked to a project). Created hidden from the client.",
    inputSchema: S.obj({ ...S.client(), ...S.project(), name: S.str("Folder name"), parent_folder_id: S.str("Parent folder id (optional)") }, ["name"]),
    async handler(args, ctx) {
      const { supabase } = ctx;
      const client = await resolveClient(supabase, args);
      if (!args.name?.trim()) throw new ToolError("The folder name is required.");
      let trackId = null;
      if (args.track_id || args.project_name) {
        const p = await resolveProject(supabase, args);
        if (p.client_id !== client.id) throw new ToolError("That project belongs to another client.");
        trackId = p.id;
      }
      if (args.parent_folder_id) await resolveFolder(supabase, client.id, { folder_id: args.parent_folder_id });
      const f = must(await supabase.from("client_document_folders").insert({ name: args.name.trim(), parent_id: args.parent_folder_id || null, track_id: trackId, show_to_client: false, client_id: client.id, created_by_name: actorOf(ctx) }).select().single(), "create folder");
      await logEvents(supabase, client.id, ctx, { folder_id: f.id, subject: f.name, kind: "folder_created" });
      return { ok: true, folder_id: f.id, name: f.name, show_to_client: false };
    },
  },
  {
    name: "list_supplier_documents",
    toolset: "documents",
    access: "read",
    title: "Documentos del proveedor",
    description: "A supplier's documents (catalogs, quotations, contracts, certificates, product sheets) with status (pending/approved/rejected/expired), validity date, amount and linked quotation. Internal — suppliers have no portal.",
    inputSchema: S.obj({ ...S.supplier(), document_type: S.enum(SUPPLIER_DOC_TYPES, "Type"), status: S.enum(SUPPLIER_DOC_STATUSES, "Status"), limit: S.limit(50, 300) }),
    async handler(args, { supabase }) {
      const s = await resolveSupplier(supabase, args);
      let q = supabase.from("supplier_documents").select("id, name, document_type, status, file_name, file_size, file_url, validity_date, amount, reference_number, notes, quotation_id, created_at").eq("supplier_id", s.id).order("created_at", { ascending: false }).limit(clampLimit(args.limit, 50, 300));
      if (args.document_type) q = q.eq("document_type", args.document_type);
      if (args.status) q = q.eq("status", args.status);
      const rows = must(await q, "list supplier documents") || [];
      return { supplier: s.name, count: rows.length, documents: rows };
    },
  },
  {
    name: "add_supplier_document",
    toolset: "documents",
    access: "write",
    title: "Subir documento del proveedor",
    description: "Store a supplier document (catalog, quotation, contract, certificate, product sheet) from content_base64 or source_url (max 10 MB), with optional validity date, amount, reference and linked quotation. Status defaults to pending.",
    inputSchema: S.obj({
      ...S.supplier(), ...uploadProps,
      name: S.str("Display name (default: file name)"),
      document_type: S.enum(SUPPLIER_DOC_TYPES, "Type (default other)"),
      status: S.enum(SUPPLIER_DOC_STATUSES, "Status (default pending)"),
      quotation_id: S.str("Related quotation id"), validity_date: S.date("Valid until"), amount: S.num("Amount"),
      reference_number: S.str("Reference"), notes: S.str("Notes"),
    }, ["file_name"]),
    async handler(args, { supabase }) {
      const s = await resolveSupplier(supabase, args);
      assertDate(args.validity_date, "validity_date");
      const { buf, ext, contentType } = await fileBytes(args);
      const path = `${s.id}/${Date.now()}.${ext}`;
      const up = await supabase.storage.from("supplier-documents").upload(path, buf, { contentType });
      if (up.error) throw new ToolError(`Upload failed: ${up.error.message}`);
      const url = supabase.storage.from("supplier-documents").getPublicUrl(path).data.publicUrl;
      const { data, error } = await supabase.from("supplier_documents").insert({
        supplier_id: s.id, name: (args.name || args.file_name.replace(/\.[^.]+$/, "")).trim(), document_type: args.document_type || "other",
        quotation_id: args.quotation_id || null, notes: args.notes?.trim() || null, file_url: url, file_name: args.file_name, file_size: buf.length,
        validity_date: args.validity_date || null, amount: args.amount ?? null, reference_number: args.reference_number?.trim() || null, status: args.status || "pending",
      }).select("id, name").single();
      if (error) {
        await supabase.storage.from("supplier-documents").remove([path]);
        throw new ToolError(`Database error (save supplier document): ${error.message}`);
      }
      return { ok: true, document_id: data.id, name: data.name, supplier: s.name };
    },
  },
  {
    name: "update_supplier_document",
    toolset: "documents",
    access: "write",
    title: "Editar documento del proveedor",
    description: "Change a supplier document's name, type, status (pending/approved/rejected/expired), validity date, amount, reference, notes or linked quotation.",
    inputSchema: S.obj({
      document_id: S.str("Supplier document id"),
      name: S.str("Name"), document_type: S.enum(SUPPLIER_DOC_TYPES, "Type"), status: S.enum(SUPPLIER_DOC_STATUSES, "Status"),
      validity_date: S.date("Valid until"), amount: S.num("Amount"), reference_number: S.str("Reference"), notes: S.str("Notes"), quotation_id: S.str("Related quotation id"),
    }, ["document_id"]),
    async handler(args, { supabase }) {
      assertDate(args.validity_date, "validity_date");
      const patch = {};
      for (const k of ["name", "document_type", "status", "validity_date", "amount", "reference_number", "notes", "quotation_id"]) if (args[k] !== undefined) patch[k] = typeof args[k] === "string" ? args[k].trim() || null : args[k];
      if (patch.name === null) throw new ToolError("The name can't be empty.");
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      const r = must(await supabase.from("supplier_documents").update(patch).eq("id", args.document_id).select("id, name"), "update supplier document");
      if (!r?.length) throw new ToolError("Supplier document not found.");
      return { ok: true, document_id: r[0].id, changed: Object.keys(patch) };
    },
  },
  {
    name: "list_project_files",
    toolset: "documents",
    access: "read",
    title: "Archivos del proyecto (conversación)",
    description: "Files attached to messages in a project's internal conversation (photos, PDFs the team shared), newest first. Use get_document_link with kind project_file to download one.",
    inputSchema: S.obj({ ...S.project(), limit: S.limit(50, 300) }),
    async handler(args, { supabase }) {
      const p = await resolveProject(supabase, args);
      const rows = must(await supabase.from("message_attachments").select("id, file_name, file_size, created_at, project_messages!inner(track_id, body, user_id)").eq("project_messages.track_id", p.id).order("created_at", { ascending: false }).limit(clampLimit(args.limit, 50, 300)), "list files") || [];
      return { project: p.name, count: rows.length, files: rows.map((f) => ({ id: f.id, file_name: f.file_name, file_size: f.file_size, created_at: f.created_at, message: (f.project_messages?.body || "").replace(/<[^>]+>/g, "").slice(0, 120) || null })) };
    },
  },
];
