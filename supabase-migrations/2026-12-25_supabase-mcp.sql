-- Ygri MCP server (api/mcp.js): personal access tokens for external agents (ChatGPT, Hermes,
-- Claude, n8n…) and the approval queue for sensitive actions. See docs/mcp/README.md.
-- Additive and idempotent: safe to run more than once.

-- ============================================================
-- Tokens. Only the SHA-256 hash is stored; the token itself is shown once when created.
-- scope: read  = only read tools
--        write = read + write; "sensitive" tools wait for approval in Ygri
--        full  = everything runs directly, including sensitive tools
-- ============================================================
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name          text NOT NULL,
  token_hash    text NOT NULL UNIQUE,
  token_prefix  text NOT NULL,
  scope         text NOT NULL DEFAULT 'write' CHECK (scope IN ('read', 'write', 'full')),
  toolsets      text[],               -- null = every toolset; otherwise only these (e.g. {tasks,clients})
  last_used_at  timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mcp_tokens_user_idx ON mcp_tokens(user_id);

ALTER TABLE mcp_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own mcp tokens select" ON mcp_tokens;
CREATE POLICY "own mcp tokens select" ON mcp_tokens FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "own mcp tokens insert" ON mcp_tokens;
CREATE POLICY "own mcp tokens insert" ON mcp_tokens FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role <> 'inspector'));
DROP POLICY IF EXISTS "own mcp tokens update" ON mcp_tokens;
CREATE POLICY "own mcp tokens update" ON mcp_tokens FOR UPDATE TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "own mcp tokens delete" ON mcp_tokens;
CREATE POLICY "own mcp tokens delete" ON mcp_tokens FOR DELETE TO authenticated USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_tokens TO authenticated;

-- The MCP endpoint has no user session yet when a request arrives, so it resolves the bearer
-- token through this function (callable with the anon key). It returns nothing for an unknown,
-- revoked or expired token, and never returns the hash.
CREATE OR REPLACE FUNCTION mcp_resolve_token(p_hash text)
RETURNS TABLE(token_id uuid, user_id uuid, token_name text, scope text, toolsets text[], email text, full_name text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  RETURN QUERY
  SELECT t.id, t.user_id, t.name, t.scope, t.toolsets, u.email::text, p.full_name, p.role::text
  FROM mcp_tokens t
  JOIN auth.users u ON u.id = t.user_id
  LEFT JOIN profiles p ON p.id = t.user_id
  WHERE t.token_hash = p_hash
    AND t.revoked_at IS NULL
    AND (t.expires_at IS NULL OR t.expires_at > now())
    AND coalesce(p.role::text, 'staff') <> 'inspector';

  UPDATE mcp_tokens SET last_used_at = now()
  WHERE token_hash = p_hash AND (last_used_at IS NULL OR last_used_at < now() - interval '5 minutes');
END;
$$;
REVOKE ALL ON FUNCTION mcp_resolve_token(text) FROM public;
GRANT EXECUTE ON FUNCTION mcp_resolve_token(text) TO anon, authenticated;

-- ============================================================
-- Approval queue: a "sensitive" tool called with a write-scope token is stored here instead of
-- running. The owner approves or rejects it in Ygri (Settings → Agents / MCP); approving runs it
-- through api/mcp-approve.js with that user's own session.
-- ============================================================
CREATE TABLE IF NOT EXISTS mcp_pending_actions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token_id     uuid REFERENCES mcp_tokens(id) ON DELETE SET NULL,
  token_name   text,
  tool         text NOT NULL,
  arguments    jsonb NOT NULL DEFAULT '{}',
  summary      text,
  reason       text,                 -- why the agent wants to do it (optional, from the agent)
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'failed', 'expired')),
  result       jsonb,
  error        text,
  decided_at   timestamptz,
  executed_at  timestamptz,
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '7 days',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mcp_pending_actions_user_status_idx ON mcp_pending_actions(user_id, status);

ALTER TABLE mcp_pending_actions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own mcp pending select" ON mcp_pending_actions;
CREATE POLICY "own mcp pending select" ON mcp_pending_actions FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "own mcp pending insert" ON mcp_pending_actions;
CREATE POLICY "own mcp pending insert" ON mcp_pending_actions FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "own mcp pending update" ON mcp_pending_actions;
CREATE POLICY "own mcp pending update" ON mcp_pending_actions FOR UPDATE TO authenticated USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE ON mcp_pending_actions TO authenticated;
