-- A silent session refresh is not a new proof of identity: only real sign-in methods count
-- towards the "signed in within the last 10 minutes" rule for replacing data.
CREATE OR REPLACE FUNCTION backup_private.auth_age_seconds() RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT extract(epoch FROM now()) - max((a.value ->> 'timestamp')::numeric)
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array' THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END) a
  WHERE jsonb_typeof(a.value) = 'object' AND (a.value ->> 'timestamp') ~ '^[0-9]+$'
    AND coalesce(a.value ->> 'method', '') NOT IN ('', 'token_refresh', 'anonymous')
$$;
REVOKE ALL ON FUNCTION backup_private.auth_age_seconds() FROM PUBLIC, anon, authenticated, service_role;