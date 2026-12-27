import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

// The agent documentation lives in docs/mcp/ (bundled with the function via vercel.json
// "includeFiles"). agent-guide.md is the main guide; domains/<toolset>.md hold per-area detail.
const DOCS_DIR = path.join(process.cwd(), "docs", "mcp");

export async function readDoc(file) {
  try {
    return await readFile(path.join(DOCS_DIR, file), "utf8");
  } catch {
    return null;
  }
}

export async function listDomainDocs() {
  try {
    return (await readdir(path.join(DOCS_DIR, "domains"))).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  } catch {
    return [];
  }
}
