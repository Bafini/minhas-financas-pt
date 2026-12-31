-- Tested on staging only. Requires the matching UI. Run once in one transaction.
BEGIN;
-- Apply once to an empty partnerships table. Review existing associations separately.
lock table public.partnerships in access exclusive mode;
do $$ begin
 if exists(select from public.partnerships) then raise exception 'Review existing partnerships before migration'; end if;
end $$;
alter table public.partnerships add column requester_email text not null;
revoke all on public.partnerships from public, anon, authenticated;
grant select, delete, insert(requester_id,target_email,target_id,status,permission_level), update(status)
 on public.partnerships to authenticated;

alter policy "Users can insert partnerships" on public.partnerships to authenticated
 with check (requester_id=auth.uid() and target_id<>auth.uid() and status='pending' and permission_level in ('read','full'));
alter policy "Users can update relevant partnerships" on public.partnerships to authenticated
 using ((status='pending' and target_id=auth.uid()) or (status='accepted' and auth.uid() in (target_id,requester_id)))
 with check (auth.uid() in (target_id,requester_id) and status in ('accepted','rejected','dissolved'));
alter policy "Users can delete own partnerships" on public.partnerships to authenticated
 using (status='pending' and requester_id=auth.uid());

create schema if not exists partnership_private;
revoke all on schema partnership_private from public, anon, authenticated;
create function partnership_private.guard_invitation() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sender text;
begin
 if actor is null then raise insufficient_privilege; end if;
 if tg_op='INSERT' then
   if new.requester_id is distinct from actor or new.status is distinct from 'pending'
      or new.target_id is null or new.target_id=actor or new.permission_level not in ('read','full')
   then raise insufficient_privilege; end if;
   new.target_email:=lower(btrim(new.target_email));
   -- Serialize competing invitations in a consistent participant order.
   perform pg_advisory_xact_lock(hashtextextended(least(new.requester_id,new.target_id)::text,17));
   perform pg_advisory_xact_lock(hashtextextended(greatest(new.requester_id,new.target_id)::text,17));
   if exists(select from public.partnerships where status in ('pending','accepted')
     and (requester_id in (new.requester_id,new.target_id) or target_id in (new.requester_id,new.target_id)))
   then raise exception 'User already has an active or pending partnership'; end if;
 else
   if (old.id,old.requester_id,old.target_id,old.target_email,old.requester_email,old.permission_level,old.created_at)
     is distinct from (new.id,new.requester_id,new.target_id,new.target_email,new.requester_email,new.permission_level,new.created_at)
   then raise insufficient_privilege; end if;
   new.updated_at:=now();
   if old.status='accepted' and new.status='dissolved' and actor in (old.target_id,old.requester_id) then return new; end if;
   if old.status<>'pending' or actor is distinct from old.target_id or new.status not in ('accepted','rejected')
   then raise insufficient_privilege; end if;
   if new.status='rejected' then return new; end if;
 end if;
 select lower(email) into sender from auth.users where id=new.requester_id and email_confirmed_at is not null and deleted_at is null;
 if sender is null or not exists(select from auth.users where id=new.target_id and lower(email)=new.target_email
    and email_confirmed_at is not null and deleted_at is null) then raise insufficient_privilege; end if;
 if tg_op='UPDATE' and sender is distinct from old.requester_email then raise insufficient_privilege; end if;
 new.requester_email:=sender;
 return new;
end $$;
revoke all on function partnership_private.guard_invitation() from public,anon,authenticated;
drop trigger validate_partnership_limit_trigger on public.partnerships;
create trigger guard_invitation before insert or update on public.partnerships
 for each row execute function partnership_private.guard_invitation();

CREATE OR REPLACE FUNCTION public.get_partner_id(_user_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN requester_id = _user_id THEN target_id ELSE requester_id END
 FROM public.partnerships
 WHERE auth.uid() = _user_id AND status = 'accepted' AND (requester_id = _user_id OR target_id = _user_id)
 ORDER BY created_at ASC, id ASC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.get_partner_permission(_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN requester_id = _user_id THEN 'full' ELSE permission_level END
 FROM public.partnerships
 WHERE auth.uid() = _user_id AND status = 'accepted' AND (requester_id = _user_id OR target_id = _user_id)
 ORDER BY created_at ASC, id ASC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.is_partnership_member(_viewer_id uuid, _profile_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS (SELECT 1 FROM public.partnerships WHERE auth.uid() = _viewer_id AND status = 'accepted'
 AND ((requester_id = _viewer_id AND target_id = _profile_user_id) OR (target_id = _viewer_id AND requester_id = _profile_user_id)))
$$;
COMMIT;
