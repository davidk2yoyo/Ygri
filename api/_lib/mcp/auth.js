import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// Turns an MCP personal access token (mcp_tokens) into a Supabase client that acts AS that
// user — never as service_role — so every tool is bound by the same RLS as the Ygri UI and
// rows it creates carry the real user (created_by, user_id, …).
//
// Two ways to get a user session, in order:
//   1. SUPABASE_JWT_SECRET set → sign a short-lived user JWT locally (HS256). Fast, no network.
//   2. SUPABASE_SERVICE_ROLE_KEY set → mint a real session through the Auth admin API
//      (generateLink + verifyOtp; no email is sent). Cached per warm instance until near expiry.

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const JWT_SECRET = process.env.SUPABASE_JWT_SECRET;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

// Bearer header first; ?key= in the URL only for clients that can't send headers (e.g. a
// ChatGPT connector set to "No authentication") — see docs/mcp/README.md for the trade-off.
export function extractToken(req) {
  const h = req.headers?.authorization || req.headers?.Authorization;
  if (h?.startsWith("Bearer ")) return h.slice(7).trim();
  const x = req.headers?.["x-ygri-key"];
  if (x) return String(x).trim();
  const q = req.query?.key ?? new URL(req.url || "/", "http://x").searchParams.get("key");
  return q ? String(q).trim() : null;
}

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

function signUserJwt(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload = { sub: user.user_id, role: "authenticated", aud: "authenticated", email: user.email, iat: now, exp: now + 3600, iss: `${SUPABASE_URL}/auth/v1` };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(data).digest();
  return `${data}.${b64url(sig)}`;
}

const sessionCache = new Map(); // user_id → { access_token, expires_at (ms) }

async function sessionViaAdmin(user) {
  const cached = sessionCache.get(user.user_id);
  if (cached && cached.expires_at - Date.now() > 120_000) return cached.access_token;

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email });
  if (linkErr || !link?.properties?.hashed_token) throw new AuthError(`Could not open a session for this token's user: ${linkErr?.message || "no link"}`, 500);

  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: verified, error: vErr } = await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
  if (vErr || !verified?.session) throw new AuthError(`Could not open a session for this token's user: ${vErr?.message || "no session"}`, 500);

  const s = verified.session;
  sessionCache.set(user.user_id, { access_token: s.access_token, expires_at: (s.expires_at || 0) * 1000 });
  return s.access_token;
}

async function accessTokenFor(user) {
  if (JWT_SECRET) return signUserJwt(user);
  if (SERVICE_ROLE_KEY) return sessionViaAdmin(user);
  throw new AuthError("The MCP server needs SUPABASE_JWT_SECRET (preferred) or SUPABASE_SERVICE_ROLE_KEY in the server environment.", 500);
}

const tokenCache = new Map(); // hash → { user, at }

// Returns { token, user, supabase } or throws AuthError.
export async function authenticateMcp(req) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new AuthError("VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not configured on the server", 500);
  const raw = extractToken(req);
  if (!raw) throw new AuthError("Missing token. Send 'Authorization: Bearer ygri_…' (create one in Ygri → Settings → Agents / MCP).");

  const hash = sha256(raw);
  let entry = tokenCache.get(hash);
  if (!entry || Date.now() - entry.at > 60_000) {
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await anon.rpc("mcp_resolve_token", { p_hash: hash });
    if (error) throw new AuthError(`Token check failed: ${error.message}`, 500);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      tokenCache.delete(hash);
      throw new AuthError("Invalid, revoked or expired token.");
    }
    entry = { user: row, at: Date.now() };
    tokenCache.set(hash, entry);
  }

  const user = entry.user;
  const accessToken = await accessTokenFor(user);
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    supabase,
    user: {
      id: user.user_id,
      email: user.email,
      fullName: user.full_name,
      role: user.role || "staff",
    },
    token: { id: user.token_id, name: user.token_name, scope: user.scope, toolsets: user.toolsets || null },
  };
}
