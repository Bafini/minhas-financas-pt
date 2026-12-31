-- PROPOSAL ONLY. Not deployed. Test with two synthetic accounts and RLS before production.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_partner_id(_user_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN requester_id = _user_id THEN target_id ELSE requester_id END
 FROM public.partnerships
 WHERE auth.uid() = _user_id AND status = 'accepted' AND (requester_id = _user_id OR target_id = _user_id)
 ORDER BY created_at ASC, id ASC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.get_partner_permission(_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN requester_id = _user_id THEN 'full' ELSE permission_level END
 FROM public.partnerships
 WHERE auth.uid() = _user_id AND status = 'accepted' AND (requester_id = _user_id OR target_id = _user_id)
 ORDER BY created_at ASC, id ASC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.is_partnership_member(_viewer_id uuid, _profile_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS (SELECT 1 FROM public.partnerships WHERE auth.uid() = _viewer_id AND status = 'accepted'
 AND ((requester_id = _viewer_id AND target_id = _profile_user_id) OR (target_id = _viewer_id AND requester_id = _profile_user_id)))
$$;
-- Email lookup intentionally unchanged: design a privacy-preserving invitation flow first.
COMMIT;
