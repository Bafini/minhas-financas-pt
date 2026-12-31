BEGIN;
-- Requires enforce_partnership_consent and the matching email-only client.
revoke execute on function public.find_user_id_by_email(text) from public, anon, authenticated;
revoke insert(target_id) on public.partnerships from authenticated;
revoke maintain, references, trigger, truncate on table
 public.audit_logs, public.bank_update_dates, public.budgets, public.card_expense_subcategories,
 public.categories, public.event_labels, public.fuel_cards, public.import_rows, public.import_rules,
 public.imports, public.profiles, public.recurring_rules, public.saved_filters, public.subcategories,
 public.telegram_bot_state, public.telegram_user_links, public.transactions
 from public, anon, authenticated;

create or replace function partnership_private.guard_invitation() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sender text;
begin
 if actor is null then raise insufficient_privilege; end if;
 if tg_op='INSERT' then
   new.target_email:=lower(btrim(new.target_email));
   new.target_id:=(select id from auth.users where lower(email)=new.target_email
     and email_confirmed_at is not null and deleted_at is null and not is_anonymous);
   if new.requester_id is distinct from actor or new.status is distinct from 'pending'
      or new.target_id is null or new.target_id=actor or new.permission_level not in ('read','full')
   then raise insufficient_privilege; end if;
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
COMMIT;
