// Regenerates docs/mcp/tools.md (the tool catalog served to agents as ygri://tools) from the
// live MCP registry. Run after adding or changing tools: node scripts/gen-mcp-docs.mjs
import { writeFile } from "node:fs/promises";
import { ALL_TOOLS, TOOLSETS } from "../api/_lib/mcp/registry.js";

const ACCESS = { read: "lectura", write: "escritura", sensitive: "**sensible** (aprobación)" };

function params(schema) {
  const props = schema?.properties || {};
  const req = new Set(schema?.required || []);
  const names = Object.keys(props);
  if (!names.length) return "—";
  return names
    .map((n) => {
      const p = props[n];
      const type = p.enum ? p.enum.join(" \\| ") : Array.isArray(p.type) ? p.type.join("/") : p.type || "any";
      return `\`${n}\`${req.has(n) ? "*" : ""} (${type})`;
    })
    .join(", ");
}

let out = `# Catálogo de herramientas de Ygri MCP

Generado desde \`api/_lib/mcp/registry.js\` con \`node scripts/gen-mcp-docs.mjs\` — no editar a mano.
${ALL_TOOLS.length} herramientas. \`*\` = parámetro obligatorio. Las **sensibles** esperan aprobación con tokens de escritura.

`;

for (const [set, label] of Object.entries(TOOLSETS)) {
  const list = ALL_TOOLS.filter((t) => t.toolset === set);
  if (!list.length) continue;
  out += `## ${set} — ${label}\n\n`;
  for (const t of list) {
    out += `### \`${t.name}\` — ${t.title}\n${ACCESS[t.access]}${t.destructive ? ", borra datos" : ""}\n\n${t.description}\n\nParámetros: ${params(t.inputSchema)}\n\n`;
  }
}

await writeFile(new URL("../docs/mcp/tools.md", import.meta.url), out);
console.log(`docs/mcp/tools.md: ${ALL_TOOLS.length} tools`);
