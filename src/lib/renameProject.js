// Rename a project. The name is internal (the client sees it as their order's title in the portal), so it is also
// copied to the project's quotations/invoices, which keep a text copy of it for their own lists.
export async function renameProject(supabase, trackId, newName) {
  const name = String(newName || "").trim();
  if (!name) throw new Error("El nombre no puede estar vacío.");
  const { error } = await supabase.from("tracks").update({ name }).eq("id", trackId);
  if (error) throw error;
  await supabase.from("quotations").update({ project_name: name }).eq("track_id", trackId);   // best effort
  return name;
}
